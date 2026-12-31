// FrostLaunch — travel system integration.
// Owns the four stations, the ten-state launch state machine, destination
// selection (drag-and-release), trajectory preview, flight, camera, LOFI pose
// hand-off, FX and audio. All gameplay tuning lives in frost-config.js.
import {
  FROST_STATIONS, FROST_BALANCE, FROST_LIMITS, FROST_TIMING, FROST_CAMERA,
  FROST_BOARD, FROST_LAUNCHER, FROST_COLORS, FROST_STATES,
} from './frost-config.js';
import {
  samplePlan, planPitch, createFlightPlan, validateLanding, findSafeLanding,
  pointOverlapsSolid,
} from './frost-trajectory.js';
import { createFrostAssets } from './frost-assets.js';
import { createFrostAudio } from './frost-audio.js';
import { createFrostFx } from './frost-fx.js';
import { createFrostPose } from './frost-pose.js';
import { compassLabel, bearingDegrees, setFrostStations } from '../navigation/map-data.js';
import { heightAt } from '../world/terrain.js';
import { lakeMetric, pondMetric } from '../world/layout.js';

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = t => t * t * (3 - 2 * t);

function turnToward(current, target, dt, rate) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  const k = 1 - Math.exp(-rate * dt);
  return current + d * k;
}

const PREVIEW_SAMPLES = 30;
const _fp = { x: 0, y: 0, z: 0 };

export function createFrostSystem({
  THREE, scene, camera, canvas, doc = globalThis.document, mobile = false,
  quality = () => 'high',
  player: getPlayer = () => null,
  vehicles: getVehicles = () => null,
  world: getWorld = () => null,
  mapOpen: getMapOpen = () => false,
  onBusyChange = () => {},assetProvider=null,onComplete=()=>{},
} = {}) {
  const root = doc?.querySelector?.('#survival') || null;

  // DOM (created in index.html; queried once).
  const promptEl = doc?.querySelector?.('#frost-prompt') || null;
  const promptTitle = doc?.querySelector?.('#frost-prompt-title') || null;
  const promptLabel = doc?.querySelector?.('#frost-prompt-label') || null;
  const useBtn = doc?.querySelector?.('#frost-use') || null;
  const hudEl = doc?.querySelector?.('#frost-hud') || null;
  const hudTitle = doc?.querySelector?.('#frost-hud-title') || null;
  const hudDetail = doc?.querySelector?.('#frost-hud-detail') || null;
  const selectEl = doc?.querySelector?.('#frost-select') || null;
  const selDistance = doc?.querySelector?.('#frost-select-distance') || null;
  const selTime = doc?.querySelector?.('#frost-select-time') || null;
  const selDir = doc?.querySelector?.('#frost-select-direction') || null;
  const selStatus = doc?.querySelector?.('#frost-select-status') || null;
  const selArrow = doc?.querySelector?.('#frost-select-arrow') || null;
  const cancelBtn = doc?.querySelector?.('#frost-cancel') || null;

  const audio = createFrostAudio();
  const assets = assetProvider||createFrostAssets({ THREE,runWork:fn=>stage(fn) });
  let fx = null;
  let pose = null;

  // ---------- module state ----------
  const stations = [];
  const stationVisuals = [];
  let stationsBuilt = false;
  let prepared = false;
  let preparePromise = null;
  let prepareError=null,retryAt=0;
  let active = false;
  let disposed = false;
  let busy = false;
  let state = FROST_STATES.IDLE;
  let time = 0;

  let station = null;        // station owning the current sequence
  let activeStation = null;  // station with live charge/launch FX
  let lastStation = null;
  let cooldownStation = null;
  let globalCooldownUntil = 0;

  let seq = null;
  let plan = null;
  const aim = { dirX: 0, dirZ: 1, distance: 0 };
  let countdownLast = -1;

  let board = null;
  let boardMaterials = null;
  let anchor = null;

  let promptVisible = false;
  let promptStation = null;
  let promptKey = '';
  let hudVisible = false;
  let hudKey = '';
  let audioStationId = null;
  let discoverStationId = null;

  // Camera rig state (eased every frame while a sequence owns the camera).
  const camRig = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: FROST_CAMERA.fov.walk };
  let _v3 = null, _q3 = null;
  let context = null;
  let preview = null;
  let previewPositions = null;
  const _frLead = { x: 0, z: 0 };
  const previewPlanRef = { plan: null };

  // Drag state for destination selection.
  let drag = null;

  const offs = [];
  function on(target, type, fn, opts) {
    if (!target?.addEventListener) return;
    target.addEventListener(type, fn, opts);
    offs.push(() => target.removeEventListener(type, fn, opts));
  }

  const W = () => { try { return getWorld(); } catch { return null; } };
  const P = () => { try { return getPlayer(); } catch { return null; } };
  const V = () => { try { return getVehicles(); } catch { return null; } };
  function stage(fn){const task=()=>{if(disposed)throw Error('disposed');return fn();};return W()?.runStreamWork?W().runStreamWork(task):Promise.resolve().then(task);}
  // Phase 5: distant inactive station hierarchies leave the scene graph; state,
  // colliders and descriptions persist and they reattach with hysteresis.
  function updateStationDetach() {
    const p=P();if(!p?.position)return;
    for(const st of stations){
      const d=Math.hypot(st.x-p.position.x,st.z-p.position.z);
      if(!st.detached&&d>450){st.root.removeFromParent();st.detached=true;}
      else if(st.detached&&d<380){scene.add(st.root);st.detached=false;}
    }
  }
  function initialize(){if(disposed)return;buildStations();ensureColliders();}
  function requestPreparation(force=false){if(force)retryAt=0;if(!prepared&&!preparePromise&&performance.now()>=retryAt)void prepare();}

  // ---------- helpers ----------
  const cooldownLeft = (st) => {
    let rem = Math.max(0, globalCooldownUntil - time);
    if (st && st.cooldownUntil) rem = Math.max(rem, st.cooldownUntil - time);
    return rem;
  };

  function nearestStation(range) {
    const p = P()?.state?.position || P()?.position;
    if (!p) return null;
    let best = null, bestD = range;
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const dx = p.x - st.x, dz = p.z - st.z;
      const d = Math.hypot(dx, dz);
      if (d < bestD) { bestD = d; best = st; }
    }
    return best ? { station: best, distance: bestD } : null;
  }

  function cameraSafeY(x, z, y) {
    let cy = y;
    const ground = heightAt(x, z);
    if (Number.isFinite(ground)) cy = Math.max(cy, ground + 1.35);
    const shapes = W()?.collidersNear?.(x, z, 2.6);
    if (shapes && shapes.length) {
      for (let i = 0; i < shapes.length; i++) {
        const sh = shapes[i];
        if (!sh || !pointOverlapsSolid(sh, x, z, 0.65)) continue;
        const base = sh.y ?? ground;
        const top = base + (sh.h ?? 3);
        if (cy < top + 0.75 && cy > base - 0.6) cy = top + 0.75;
      }
    }
    return cy;
  }

  function moveCamera(dt, px, py, pz, tx, ty, tz, ease, fov, fovEase = 5) {
    const k = 1 - Math.exp(-ease * dt);
    camRig.x += (px - camRig.x) * k;
    camRig.y += (py - camRig.y) * k;
    camRig.z += (pz - camRig.z) * k;
    camRig.tx += (tx - camRig.tx) * k;
    camRig.ty += (ty - camRig.ty) * k;
    camRig.tz += (tz - camRig.tz) * k;
    const fk = 1 - Math.exp(-fovEase * dt);
    camRig.fov += (fov - camRig.fov) * fk;
    camera.position.set(camRig.x, camRig.y, camRig.z);
    camera.lookAt(camRig.tx, camRig.ty, camRig.tz);
    if (Math.abs(camera.fov - camRig.fov) > 0.01) {
      camera.fov = camRig.fov;
      camera.updateProjectionMatrix();
    }
  }

  function syncCamRigToCamera() {
    camera.getWorldDirection(_v3);
    camRig.x = camera.position.x; camRig.y = camera.position.y; camRig.z = camera.position.z;
    camRig.tx = camera.position.x + _v3.x * 8;
    camRig.ty = camera.position.y + _v3.y * 8;
    camRig.tz = camera.position.z + _v3.z * 8;
    camRig.fov = camera.fov || FROST_CAMERA.fov.walk;
  }

  // ---------- station construction / assets ----------
  function buildStations() {
    if (stationsBuilt) return;
    stationsBuilt = true;
    for (let i = 0; i < FROST_STATIONS.length; i++) {
      const def = FROST_STATIONS[i];
      const ground = heightAt(def.x, def.z);
      const outX = Math.sin(def.yaw), outZ = Math.cos(def.yaw);
      const standX = def.x + outX * FROST_LIMITS.standoffDistance;
      const standZ = def.z + outZ * FROST_LIMITS.standoffDistance;
      const st = {
        id: def.id, station: def.station, x: def.x, z: def.z, yaw: def.yaw,
        index: i, ground: Number.isFinite(ground) ? ground : 0,
        standoff: {
          x: standX, z: standZ,
          y: heightAt(standX, standZ),
        },
        root: new THREE.Group(),
        materials: [],
        collider: null,
        cooldownUntil: 0,
        fx: null,
      };
      if (!Number.isFinite(st.standoff.y)) st.standoff.y = st.ground;
      st.root.name = `frost-station-${def.id}`;
      st.root.visible=false;
      st.root.position.set(def.x, st.ground, def.z);
      st.root.rotation.y = def.yaw;
      scene.add(st.root);
      stations.push(st);
      stationVisuals.push({ mode: 'idle', charge: 0, proximity: 0 });
    }
  }

  function ensureColliders() {
    const w = W();
    if (!w?.addCollider) return;
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      if (st.collider) continue;
      st.collider = w.addCollider({
        id: `frost-collider-${st.id}`,
        x: st.x, z: st.z, r: FROST_LAUNCHER.radius,
        y: st.ground, h: FROST_LAUNCHER.height, standable: false,
      });
    }
  }

  function removeColliders() {
    const w = W();
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      if (st.collider && w?.removeCollider) {
        try { w.removeCollider(st.collider); } catch { /* runtime gone */ }
      }
      st.collider = null;
    }
  }

  function buildPreview() {
    if (preview) return;
    const group = new THREE.Group();
    group.name = 'frost-trajectory-preview';
    group.visible = false;

    previewPositions = new Float32Array((PREVIEW_SAMPLES + 1) * 3);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(previewPositions, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: FROST_COLORS.path, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const line = new THREE.Line(lineGeo, lineMat);
    line.frustumCulled = false;
    group.add(line);

    const dotsMat = new THREE.PointsMaterial({
      color: FROST_COLORS.path, size: 0.34, sizeAttenuation: true,
      transparent: true, opacity: 0.9, depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const dots = new THREE.Points(lineGeo, dotsMat);
    dots.frustumCulled = false;
    group.add(dots);

    const flat = (geo) => geo.rotateX(-Math.PI / 2);
    const startRingMat = new THREE.MeshBasicMaterial({
      color: FROST_COLORS.cyan, transparent: true, opacity: 0.8,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const startRing = new THREE.Mesh(flat(new THREE.RingGeometry(0.62, 0.8, 32)), startRingMat);
    startRing.position.y = 0.08;
    group.add(startRing);

    const landRingMat = new THREE.MeshBasicMaterial({
      color: FROST_COLORS.valid, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const landingRing = new THREE.Mesh(flat(new THREE.RingGeometry(1.08, 1.32, 40)), landRingMat);
    group.add(landingRing);
    const landDiscMat = new THREE.MeshBasicMaterial({
      color: FROST_COLORS.valid, transparent: true, opacity: 0.12,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const landingDisc = new THREE.Mesh(flat(new THREE.CircleGeometry(1.08, 32)), landDiscMat);
    group.add(landingDisc);

    const arrowGeo = new THREE.BufferGeometry();
    arrowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 1.65, 0.46, 0, 0.55, 0, 0, 0.95, -0.46, 0, 0.55,
    ]), 3));
    arrowGeo.setIndex([0, 1, 2, 0, 2, 3]);
    arrowGeo.computeVertexNormals();
    const arrowMat = new THREE.MeshBasicMaterial({
      color: FROST_COLORS.valid, transparent: true, opacity: 0.9,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const arrow = new THREE.Mesh(arrowGeo, arrowMat);
    group.add(arrow);

    scene.add(group);
    preview = {
      group, line, dots, lineGeo, lineMat, dotsMat,
      startRing, startRingMat, landingRing, landingDisc, landRingMat, landDiscMat,
      arrow, arrowMat,
    };
  }

  function disposePreview() {
    if (!preview) return;
    scene.remove(preview.group);
    preview.lineGeo.dispose();
    preview.lineMat.dispose(); preview.dotsMat.dispose();
    preview.startRing.geometry.dispose(); preview.startRingMat.dispose();
    preview.landingRing.geometry.dispose(); preview.landingDisc.geometry.dispose();
    preview.landRingMat.dispose(); preview.landDiscMat.dispose();
    preview.arrow.geometry.dispose(); preview.arrowMat.dispose();
    preview = null; previewPositions = null; previewPlanRef.plan = null;
  }

  function prepare() {
    if(disposed)return Promise.resolve(false);
    if (prepared) return Promise.resolve(true);
    if (preparePromise) return preparePromise;
    const perform = async () => {
      const built=[];
      try {
        prepareError=null;
        if (!_v3) { _v3 = new THREE.Vector3(); _q3 = new THREE.Quaternion(); }
        context = {
          heightAt,
          isWater(x, z) {
            if (lakeMetric(x, z) < 0.88) return true;
            if (pondMetric(x, z) < 0.82) return true;
            return false;
          },
          probeSolids(x, z, r) {
            const w = W();
            return w?.probeSolidsNear ? w.probeSolidsNear(x, z, r) : [];
          },
        };
        initialize();
        await stage(()=>{buildPreview();if(!fx)fx=createFrostFx({THREE,scene,quality});});
        await assets.preload();
        if (disposed) return false;

        // Launcher instances (shared geometry/textures; cloned emissive materials).
        for(const st of stations)built.push(await assets.instantiateLauncher());
        if (disposed) {
          for (const inst of built) for (const m of inst.materials) m.dispose();
          return false;
        }
        for (let i = 0; i < stations.length; i++) {
          const st = stations[i];
          const inst = built[i];
          inst.root.name = `frost-launcher-${st.id}`;
          st.materials = inst.materials;
          st.root.add(inst.root);inst.attached=true;
          await stage(()=>fx.buildStation(st));
        }

        // Single hoverboard instance reused for every launch.
        const hb = await assets.instantiateHoverboard();
        if (disposed) {
          for (const m of hb.materials) m.dispose();
          return false;
        }
        board = hb.root;
        boardMaterials = hb.materials;
        board.name = 'frost-hoverboard';
        board.rotation.order = 'YXZ';
        board.visible = false;
        board.position.set(0, -60, 0);
        anchor = new THREE.Object3D();
        anchor.name = 'frost-rider-anchor';
        anchor.position.set(0, FROST_BOARD.footHeight, 0);
        anchor.rotation.y = FROST_BOARD.riderYaw;
        board.add(anchor);
        scene.add(board);
        fx.attachBoard(board);
        fx.setThrusterLevel(0);

        const p = P();
        if (p) pose = createFrostPose({ THREE, player: p });

        ensureColliders();
        setFrostStations(() => stations.map(st => {
          const rem = cooldownLeft(st);
          return {
            id: st.id, stationId: st.id, station: st.station,
            x: st.x, z: st.z, y: st.ground,
            status: rem > 0 ? 'cooldown' : 'ready', cooldown: rem,
          };
        }));

        if(W()?.prepareTextures){await W().prepareTextures(board);for(const st of stations)await W().prepareTextures(st.root);}
        if(disposed)return false;
        prepared = true;
        for(const st of stations)st.root.visible=true;
        return true;
      } catch (err) {
        if(!disposed)console.warn?.('[FrostLaunch] prepare failed:',err);
        for(const inst of built)if(!inst.attached)for(const material of inst.materials)material.dispose();
        removeColliders();cleanupStations();fx?.dispose();fx=null;
        prepared=false;prepareError=String(err.message||err);retryAt=performance.now()+5000;
        if(!disposed)initialize();
        return false;
      }
    };
    preparePromise=(W()?.prepareOptional?W().prepareOptional(perform):perform()).catch(()=>false).finally(()=>{preparePromise=null;});
    return preparePromise;
  }

  function cleanupStations() {
    for (const st of stations) {
      if (st.root) scene.remove(st.root);
      if (st.materials) for (const m of st.materials) { try { m.dispose(); } catch { /* noop */ } }
      st.materials = [];
      st.fx = null;
    }
    stations.length = 0;
    stationVisuals.length = 0;
    stationsBuilt = false;
    if (board) scene.remove(board);
    board = null; anchor = null;
    if (boardMaterials) for (const m of boardMaterials) { try { m.dispose(); } catch { /* noop */ } }
    boardMaterials = null;
    pose = null;
  }

  // ---------- prompt / HUD / selection UI ----------
  function hidePrompt() {
    if (!promptVisible && !promptKey) return;
    promptVisible = false; promptStation = null; promptKey = '';
    if (promptEl) {
      promptEl.classList.remove('is-visible');
      promptEl.hidden = true;
    }
    if (useBtn) useBtn.disabled = true;
  }

  function showPrompt(st) {
    const rem = cooldownLeft(st);
    const ready = prepared && rem <= 0;
    const label = !prepared?(prepareError?'EQUIPMENT UNAVAILABLE · E TO RETRY':'LOADING FROSTLAUNCH…'):ready ? 'FROSTLAUNCH · READY' : `RECHARGING · ${Math.ceil(rem)}S`;
    const key = `${st.id}|${label}`;
    if (key !== promptKey) {
      promptKey = key;
      if (promptTitle) promptTitle.textContent = (st.station || 'FrostLaunch').toUpperCase();
      if (promptLabel) promptLabel.textContent = label;
      if (promptEl) {
        promptEl.classList.toggle('is-cooldown', !ready);
        promptEl.hidden = false;
        promptEl.classList.add('is-visible');
      }
      if (useBtn) useBtn.disabled = !ready&&!prepareError;
    }
    promptVisible = true;
    promptStation = st;
  }

  function setHud(show, title, detail) {
    if (hudEl) {
      if (show !== hudVisible) {
        hudVisible = show;
        hudEl.hidden = !show;
        hudEl.classList.toggle('is-visible', show);
      }
    } else hudVisible = show;
    if (!show) return;
    const key = `${title}|${detail}`;
    if (key === hudKey) return;
    hudKey = key;
    if (hudTitle) hudTitle.textContent = title;
    if (hudDetail) hudDetail.textContent = detail;
  }

  function setSelectionText(distance, flight, heading, status, valid) {
    if (selDistance) selDistance.textContent = distance;
    if (selTime) selTime.textContent = flight;
    if (selDir) selDir.textContent = heading;
    if (selStatus) {
      selStatus.textContent = status;
      selStatus.classList.toggle('is-valid', Boolean(valid));
      selStatus.classList.toggle('is-invalid', !valid);
    }
    if (selectEl) {
      selectEl.classList.toggle('is-valid', Boolean(valid));
      selectEl.classList.toggle('is-invalid', !valid);
    }
  }

  function showSelectionUI() {
    if (!selectEl) return;
    selectEl.hidden = false;
    selectEl.classList.add('is-visible');
  }
  function hideSelectionUI() {
    if (!selectEl) return;
    selectEl.classList.remove('is-visible');
    selectEl.hidden = true;
  }

  function updateSelectionHud() {
    if (!plan) {
      setSelectionText('0 M', '—', '—', 'DRAG TO AIM', false);
      return;
    }
    const dist = `${Math.round(plan.distance)} M`;
    const dur = `${plan.duration.toFixed(1)} S`;
    const bearing = bearingDegrees(plan.dx, plan.dz);
    const heading = `${compassLabel(bearing)} · ${Math.round(bearing)}°`;
    const valid = Boolean(plan.valid);
    setSelectionText(dist, dur, heading, plan.reason || 'DRAG TO AIM', valid);
    if (selArrow) selArrow.style.transform = `rotate(${Math.round(bearing)}deg)`;
    if (preview) {
      const hex = valid ? FROST_COLORS.valid : FROST_COLORS.invalid;
      preview.lineMat.color.setHex(hex);
      preview.dotsMat.color.setHex(hex);
      preview.landRingMat.color.setHex(hex);
      preview.landDiscMat.color.setHex(hex);
      preview.arrowMat.color.setHex(hex);
    }
  }

  // ---------- trajectory / preview ----------
  function rebuildPreviewGeometry() {
    if (!preview || !previewPositions) return;
    if (!plan) {
      preview.group.visible = false;
      previewPlanRef.plan = null;
      return;
    }
    const N = PREVIEW_SAMPLES;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      samplePlan(plan, u, _fp);
      const base = i * 3;
      previewPositions[base] = _fp.x;
      previewPositions[base + 1] = _fp.y + 0.14 + (u === 0 ? 0.2 : 0);
      previewPositions[base + 2] = _fp.z;
    }
    preview.lineGeo.attributes.position.needsUpdate = true;
    preview.lineGeo.computeBoundingSphere();

    const endY = Number.isFinite(plan.endY) ? plan.endY : plan.startY;
    preview.startRing.position.set(plan.startX, plan.startY + 0.12, plan.startZ);
    preview.landingRing.position.set(plan.endX, endY + 0.1, plan.endZ);
    preview.landingDisc.position.set(plan.endX, endY + 0.08, plan.endZ);
    preview.arrow.position.set(plan.endX, endY + 0.14, plan.endZ);
    preview.arrow.rotation.y = Math.atan2(plan.dx, plan.dz);
    preview.group.visible = true;
    previewPlanRef.plan = plan;
  }

  function updatePreviewVisual() {
    if (!preview || !preview.group.visible || !plan) return;
    const pulse = 1 + Math.sin(time * 3.6) * 0.045;
    preview.landingRing.scale.setScalar(pulse);
    preview.landingDisc.scale.setScalar(pulse);
    preview.startRing.scale.setScalar(1 + Math.sin(time * 2.8) * 0.06);
    preview.arrow.material.opacity = 0.75 + Math.sin(time * 4.2) * 0.2;
  }

  function recomputePlan() {
    if (!station) return;
    const st = station;
    plan = createFlightPlan({
      start: { x: st.standoff.x, z: st.standoff.z },
      dirX: aim.dirX, dirZ: aim.dirZ, distance: aim.distance,
      context,
    });
    rebuildPreviewGeometry();
    updateSelectionHud();
  }

  // ---------- selection input ----------
  function dragSpanPx() {
    const w = globalThis.innerWidth || doc?.documentElement?.clientWidth || 800;
    const h = globalThis.innerHeight || doc?.documentElement?.clientHeight || 600;
    return Math.max(180, Math.min(w, h) * 0.72);
  }

  function aimFromDrag(dxPx, dyPx) {
    // Screen up = camera forward projected on the ground; right = screen right.
    camera.getWorldDirection(_v3);
    let fx2 = _v3.x, fz2 = _v3.z;
    const fl = Math.hypot(fx2, fz2);
    if (fl < 1e-4) { fx2 = Math.sin(station.yaw); fz2 = Math.cos(station.yaw); }
    else { fx2 /= fl; fz2 /= fl; }
    const rx = -fz2, rz = fx2;
    const forwardPx = -dyPx;
    const rightPx = dxPx;
    let ax = fx2 * forwardPx + rx * rightPx;
    let az = fz2 * forwardPx + rz * rightPx;
    const al = Math.hypot(ax, az);
    if (al < 1e-4) { ax = fx2; az = fz2; }
    else { ax /= al; az /= al; }
    const len = Math.hypot(dxPx, dyPx);
    const span = drag?.span || dragSpanPx();
    const distance = clamp((len / span) * FROST_BALANCE.maxDistance, 0, FROST_BALANCE.maxDistance);
    aim.dirX = ax; aim.dirZ = az; aim.distance = distance;
    recomputePlan();
  }

  function onPointerDown(e) {
    if (!active || disposed || state !== FROST_STATES.SELECTING || getMapOpen()) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    if (drag) return;
    const tgt = e.target;
    if (tgt?.closest?.('button, a, input, .frost-select, #frost-select, #frost-cancel, #frost-use')) return;
    audio.unlock();
    e.preventDefault?.();
    drag = {
      id: e.pointerId, sx: e.clientX, sy: e.clientY,
      moved: false, span: dragSpanPx(),
    };
    try { canvas.setPointerCapture?.(e.pointerId); } catch { /* unsupported */ }
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id || state !== FROST_STATES.SELECTING) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 8) return;
    drag.moved = true;
    e.preventDefault?.();
    aimFromDrag(dx, dy);
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (e.type === 'pointercancel') {
      drag = null;
      return;
    }
    if (state !== FROST_STATES.SELECTING) { drag = null; return; }
    const d = drag;
    drag = null;
    try { canvas.releasePointerCapture?.(e.pointerId); } catch { /* unsupported */ }
    if (!d.moved) return; // no accidental launch on a tap
    // Apply the release position so the plan always matches where the finger lifted.
    aimFromDrag(e.clientX - d.sx, e.clientY - d.sy);
    if (plan?.valid) {
      enterCharging();
    } else {
      // Invalid release never launches; keep selection open with the reason shown.
      audio.stopCharge();
    }
  }

  function onKeyDown(e) {
    if (!active || disposed) return;
    const code = e.code || e.key;
    if (import.meta.env.DEV && state === FROST_STATES.SELECTING && (code === 'KeyI' || code === 'KeyT')) {
      const dx = code === 'KeyI' ? 40 : 300;
      const cx = (globalThis.innerWidth || 1282) * 0.5;
      const cy = (globalThis.innerHeight || 722) * 0.5;
      canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pointerId: 77, pointerType: 'mouse', button: 0 }));
      canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: cx + dx, clientY: cy, pointerId: 77, pointerType: 'mouse', button: 0 }));
      canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: cx + dx, clientY: cy, pointerId: 77, pointerType: 'mouse', button: 0 }));
      return;
    }
    if ((code === 'Escape' || code === 'Esc') && busy && state === FROST_STATES.SELECTING) {
      e.preventDefault?.();
      e.stopPropagation?.();
      drag = null;
      cancelSelection();
    }
  }

  // ---------- state transitions ----------
  function setRootBusy(on) {
    root?.classList.toggle('state-frostlaunch', Boolean(on));
  }

  function enterApproach() {
    state = FROST_STATES.APPROACH;
    setRootBusy(true);
    onBusyChange(true);
  }

  function beginSequence(st) {
    const p = P();
    if (!p || !prepared || disposed) return false;
    audio.unlock();
    station = st;
    activeStation = null;
    busy = true;
    seq = {
      t: 0, flightT: 0, lastCheck: 0,
      approachPhase: 0,
      approachSign: 1,
      boardIdle: false,
      deployPlayed: false,
      poseApplied: false,
      retractPlayed: false,
      retractDone: false,
      landing: null,
      recovery: null,
      controlsRestored: false,
      boardQuat: false,
      camOff: { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0 },
    };
    syncCamRigToCamera();
    const pp = p.state.position;
    camera.getWorldDirection(_v3);
    seq.camOff.x = camera.position.x - pp.x;
    seq.camOff.y = camera.position.y - pp.y;
    seq.camOff.z = camera.position.z - pp.z;
    seq.camOff.lx = _v3.x * 8; seq.camOff.ly = _v3.y * 8; seq.camOff.lz = _v3.z * 8;

    hidePrompt();
    hideSelectionUI();
    if (preview) preview.group.visible = false;
    plan = null;
    drag = null;
    audio.stopIdle();
    audioStationId = null;

    if (board) {
      board.visible = false;
      board.scale.set(1, 1, 1);
      board.position.set(st.x, st.ground + FROST_LAUNCHER.padHeight, st.z);
      board.rotation.set(0, st.yaw, 0, 'YXZ');
    }
    if (fx) fx.setThrusterLevel(0);

    p.setScripted(true);
    if (pose) pose.reset();

    const dx = pp.x - st.x, dz = pp.z - st.z;
    const r = Math.hypot(dx, dz);
    seq.approachPhase = r > FROST_LIMITS.standoffDistance + 0.06 ? 1 : 2;
    enterApproach();
    return true;
  }

  function enterBoarding() {
    state = FROST_STATES.BOARDING;
    seq.t = 0;
    seq.boardIdle = false;
    const p = P();
    if (p) p.playClip('reachDoor', { timeScale: 1 });
  }

  function enterSelecting() {
    state = FROST_STATES.SELECTING;
    seq.t = 0;
    drag = null;
    aim.dirX = Math.sin(station.yaw);
    aim.dirZ = Math.cos(station.yaw);
    aim.distance = FROST_BALANCE.minDistance;
    recomputePlan();
    showSelectionUI();
    updateSelectionHud();
    audio.select();
    const p = P();
    if (p) p.playClip('idle', { timeScale: 1 });
  }

  function enterCharging() {
    if (!station || !plan?.valid) return false;
    state = FROST_STATES.CHARGING;
    seq.t = 0;
    seq.deployPlayed = false;
    seq.retractPlayed = false;
    seq.retractDone = false;
    drag = null;
    hideSelectionUI();
    if (preview) preview.group.visible = false;
    audio.startCharge();
    const w = W();
    w?.prefetchArea?.(plan.endX, plan.endZ);
    const p = P();
    if (p) p.playClip('idle', { timeScale: 1 });
    return true;
  }

  function enterLaunching() {
    state = FROST_STATES.LAUNCHING;
    seq.flightT = 0;
    seq.lastCheck = 0;
    seq.recovery = null;
    audio.stopCharge();
    audio.launch();
    fx?.triggerLaunchBurst(station);
    const st = station;
    fx?.snowBurst(st.standoff.x, st.standoff.y + 0.06, st.standoff.z, 26, 1.05, plan.dx, plan.dz, 1.1);
    fx?.setThrusterLevel(1);
    const p = P();
    if (p) p.playClip('idle', { timeScale: 1 });
    if (pose) pose.setWeight(1);
  }

  function checkMidAirSafe(u) {
    if (!plan || !context) return;
    const rec = seq.recovery;
    const tx = plan.endX + (rec?.active ? rec.dX : 0);
    const tz = plan.endZ + (rec?.active ? rec.dZ : 0);
    const res = validateLanding(tx, tz, context);
    if (res.ok) return;
    if (rec?.active) return; // already diverting to a validated safe spot
    const safe = findSafeLanding(tx, tz, context, plan.startX, plan.startZ);
    if (!Number.isFinite(safe.x) || !Number.isFinite(safe.z)) return;
    if (safe.ground === null || safe.ground === undefined || !Number.isFinite(safe.ground)) return;
    seq.recovery = {
      active: true, u0: Math.max(0.55, u),
      dX: safe.x - plan.endX,
      dZ: safe.z - plan.endZ,
      dY: safe.ground - plan.endY,
      targetX: safe.x, targetZ: safe.z, targetY: safe.ground,
    };
  }

  function actualEnd(planRef, rec) {
    return {
      x: planRef.endX + (rec?.active ? rec.dX : 0),
      z: planRef.endZ + (rec?.active ? rec.dZ : 0),
      y: planRef.endY + (rec?.active ? rec.dY : 0),
    };
  }

  function touchdown() {
    const p = P();
    const end = actualEnd(plan, seq.recovery);
    const groundNow = heightAt(end.x, end.z);
    const landY = Number.isFinite(groundNow) ? groundNow : end.y;
    const yaw = Math.atan2(plan.dx, plan.dz);
    const landing = {
      x: end.x, z: end.z, y: landY, yaw,
      dirX: plan.dx, dirZ: plan.dz,
      stepX: end.x, stepZ: end.z, stepY: landY,
      deckY: landY + FROST_BOARD.footHeight,
    };
    // Step-off point just to the right of the board (inside the validated disc).
    const rx = -plan.dz, rz = plan.dx;
    const sx = end.x + rx * 0.95 + plan.dx * 0.2;
    const sz = end.z + rz * 0.95 + plan.dz * 0.2;
    const sy = heightAt(sx, sz);
    if (Number.isFinite(sy)) {
      landing.stepX = sx; landing.stepZ = sz; landing.stepY = sy;
    }
    seq.landing = landing;

    if (board) {
      board.visible = true;
      board.scale.set(1, 1, 1);
      board.position.set(end.x, landY + 0.015, end.z);
      board.rotation.set(0, yaw, 0, 'YXZ');
      board.updateMatrixWorld(true);
      anchor.getWorldPosition(_v3);
    } else {
      _v3.x = end.x; _v3.y = landY + FROST_BOARD.footHeight; _v3.z = end.z;
    }
    if (p) {
      p.state.position.x = _v3.x;
      p.state.position.y = _v3.y;
      p.state.position.z = _v3.z;
      p.state.facing = yaw + FROST_BOARD.riderYaw;
      p.playClip('idle', { timeScale: 1 });
    }
    seq.boardQuat = false;
    state = FROST_STATES.RECOVERY;
    seq.t = 0;
    seq.retractPlayed = false;
    seq.retractDone = false;
    audio.stopGlide();
    audio.land();
    fx?.setThrusterLevel(0);
    fx?.clearTrail();
    fx?.snowBurst(end.x, landY + 0.05, end.z, 18, 0.8, plan.dx, plan.dz, 0.65);

    // 30 s cooldown after landing (applies to all FrostLaunch stations).
    const until = time + FROST_BALANCE.cooldown;
    globalCooldownUntil = until;
    for (const st of stations) st.cooldownUntil = until;
    // Snap the landing camera to its framing on the touchdown frame so the
    // recovery ease starts from the correct relative shot.
    {
      const px = end.x - plan.dx * FROST_CAMERA.land.back;
      const pz = end.z - plan.dz * FROST_CAMERA.land.back;
      const py = cameraSafeY(px, pz, landY + FROST_CAMERA.land.height);
      moveCamera(0.016, px, py, pz, end.x + plan.dx * 2, landY + 1.15, end.z + plan.dz * 2, 9, FROST_CAMERA.fov.land, 6);
    }
    lastStation = station;
    if (pose) pose.setWeight(0.85);
  }

  function finishRecovery() {
    const p = P();
    if(seq&&!seq.rewarded){seq.rewarded=true;onComplete({stationId:lastStation?.def?.id||lastStation?.id||'launcher',runId:globalThis.crypto?.randomUUID?.()||String(time)});}
    if (pose) pose.reset();
    if (board) {
      board.visible = false;
      board.scale.set(1, 1, 1);
      board.position.set(0, -60, 0);
    }
    fx?.setThrusterLevel(0);
    fx?.clearTrail();
    fx?.clearSnow();
    hideSelectionUI();
    if (p && p.scripted) {
      const pos = p.state.position;
      const yawFinal = seq?.landing?.yaw ?? p.state.facing;
      p.cam.yaw = yawFinal + Math.PI;
      p.cam.pitch = 0.22;
      p.cam.distance = 5.0;
      p.cam.current.x = camRig.x; p.cam.current.y = camRig.y; p.cam.current.z = camRig.z;
      p.cam.target.x = pos.x; p.cam.target.y = pos.y + 1.2; p.cam.target.z = pos.z;
      p.object.position.set(pos.x, pos.y, pos.z);
      p.object.rotation.set(0, yawFinal, 0, 'YXZ');
      p.setScripted(false);
    }
    camera.fov = FROST_CAMERA.fov.walk;
    camera.updateProjectionMatrix();
    camRig.fov = FROST_CAMERA.fov.walk;
    busy = false;
    state = FROST_STATES.COOLDOWN;
    cooldownStation = lastStation;
    activeStation = null;
    drag = null;
    plan = null;
    seq = null;
    W()?.clearPrefetch?.();
    setRootBusy(false);
    onBusyChange(false);
    audio.stopAllLoops();
  }

  function releaseToWalk(p, camY, facing) {
    if (!p) return;
    p.state.facing = facing;
    p.cam.yaw = camY;
    p.cam.pitch = 0.22;
    p.cam.distance = 5.0;
    // Keep the current camera transform so the everyday camera eases back
    // instead of snapping when control is handed back.
    p.cam.current.x = camera.position.x; p.cam.current.y = camera.position.y; p.cam.current.z = camera.position.z;
    p.cam.target.x = camRig.tx; p.cam.target.y = camRig.ty; p.cam.target.z = camRig.tz;
    p.object.position.set(p.state.position.x, p.state.position.y, p.state.position.z);
    p.object.rotation.set(0, facing, 0, 'YXZ');
    camera.fov = FROST_CAMERA.fov.walk;
    camera.updateProjectionMatrix();
    camRig.fov = FROST_CAMERA.fov.walk;
    p.setScripted(false);
  }

  function cancelSelection() {
    if (state !== FROST_STATES.SELECTING || !busy) return;
    const p = P();
    const st = station;
    hideSelectionUI();
    if (preview) preview.group.visible = false;
    plan = null;
    drag = null;
    if (pose) pose.reset();
    if (p) {
      if (st) {
        p.state.position.x = st.standoff.x;
        p.state.position.y = st.standoff.y;
        p.state.position.z = st.standoff.z;
      }
      releaseToWalk(p, p.state.facing + Math.PI, p.state.facing);
    }
    busy = false;
    state = FROST_STATES.IDLE;
    station = null; activeStation = null; seq = null;
    if (board) { board.visible = false; board.scale.set(1, 1, 1); }
    setRootBusy(false);
    onBusyChange(false);
    audio.stopAllLoops();
  }

  function abortSequence() {
    if (!busy) { setRootBusy(false); return; }
    const p = P();
    const st = station || lastStation;
    hideSelectionUI();
    if (preview) preview.group.visible = false;
    plan = null;
    drag = null;
    if (pose) pose.reset();
    if (p?.scripted) {
      if (st) {
        p.state.position.x = st.standoff.x;
        p.state.position.y = st.standoff.y;
        p.state.position.z = st.standoff.z;
        p.state.facing = st.yaw;
      }
      releaseToWalk(p, p.state.facing + Math.PI, p.state.facing);
    }
    if (board) {
      board.visible = false; board.scale.set(1, 1, 1);
      board.position.set(0, -60, 0);
      board.rotation.set(0, 0, 0, 'YXZ');
    }
    fx?.setThrusterLevel(0);
    fx?.clearTrail();
    fx?.clearSnow();
    W()?.clearPrefetch?.();
    busy = false;
    station = null; activeStation = null; seq = null;
    state = cooldownLeft() > 0 ? FROST_STATES.COOLDOWN : FROST_STATES.IDLE;
    setRootBusy(false);
    onBusyChange(false);
    audio.stopAllLoops();
  }

  // ---------- per-state step ----------
  function followCamWithOffset(dt, ease) {
    const p = P();
    if (!p) return;
    const pp = p.state.position;
    const px = pp.x + seq.camOff.x, py = pp.y + seq.camOff.y, pz = pp.z + seq.camOff.z;
    const tx = pp.x + seq.camOff.lx, ty = pp.y + seq.camOff.ly, tz = pp.z + seq.camOff.lz;
    moveCamera(dt, px, cameraSafeY(px, pz, py), pz, tx, ty, tz, ease, FROST_CAMERA.fov.walk, 4);
  }

  function stepApproach(dt) {
    seq.t += dt;
    const p = P();
    const st = station;
    const pos = p.state.position;
    const stand = st.standoff;
    let dx = pos.x - st.x, dz = pos.z - st.z;
    let r = Math.hypot(dx, dz) || 1e-4;
    const speed = 3.4;
    const standR = FROST_LIMITS.standoffDistance;

    if (seq.approachPhase === 1) {
      const step = Math.min(speed * dt, Math.abs(r - standR));
      const nr = r > standR ? Math.max(standR, r - step) : Math.min(standR, r + step);
      const ux = dx / r, uz = dz / r;
      pos.x = st.x + ux * nr;
      pos.z = st.z + uz * nr;
      pos.y = heightAt(pos.x, pos.z);
      if (!Number.isFinite(pos.y)) pos.y = st.ground;
      const moveSign = r > standR ? 1 : -1;
      p.state.facing = turnToward(p.state.facing, Math.atan2(ux * moveSign, uz * moveSign), dt, 12);
      p.playClip('walk', { timeScale: 0.98 });
      if (Math.abs(nr - standR) <= speed * dt + 0.001) {
        seq.approachPhase = 2;
      }
    } else if (seq.approachPhase === 2) {
      const ang = Math.atan2(dx, dz);
      let delta = st.yaw - ang;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const maxStep = (speed * dt) / standR;
      if (Math.abs(delta) <= maxStep + 1e-4) {
        pos.x = stand.x; pos.y = stand.y; pos.z = stand.z;
        const outX = Math.sin(st.yaw), outZ = Math.cos(st.yaw);
        p.state.facing = turnToward(p.state.facing, Math.atan2(outX, outZ), dt, 12);
        p.playClip('walk', { timeScale: 0.9 });
        seq.approachPhase = 0;
      } else {
        const sign = delta >= 0 ? 1 : -1;
        seq.approachSign = sign;
        const a2 = ang + sign * maxStep;
        pos.x = st.x + Math.sin(a2) * standR;
        pos.z = st.z + Math.cos(a2) * standR;
        pos.y = heightAt(pos.x, pos.z);
        if (!Number.isFinite(pos.y)) pos.y = st.ground;
        // Tangent direction of travel around the station ring.
        const tx = Math.cos(a2) * sign, tz = -Math.sin(a2) * sign;
        p.state.facing = turnToward(p.state.facing, Math.atan2(tx, tz), dt, 12);
        p.playClip('walk', { timeScale: 0.98 });
      }
    }

    followCamWithOffset(dt, 9);
    if (seq.approachPhase === 0 || seq.t > FROST_TIMING.approach.maxTime) {
      pos.x = stand.x; pos.z = stand.z; pos.y = stand.y;
      enterBoarding();
    }
  }

  function stepBoarding(dt) {
    seq.t += dt;
    const p = P();
    const st = station;
    const dur = FROST_TIMING.boarding;
    const frac = clamp01(seq.t / dur);
    p.state.facing = turnToward(p.state.facing, st.yaw + Math.PI, dt, 9);
    if (!seq.boardIdle && frac >= 0.55) {
      seq.boardIdle = true;
      p.playClip('idle', { timeScale: 1 });
    }
    followCamWithOffset(dt, 7.5);
    if (frac >= 1) enterSelecting();
  }

  function stepSelecting(dt) {
    seq.t += dt;
    const p = P();
    const st = station;
    const aimYaw = Math.atan2(aim.dirX, aim.dirZ);
    p.state.facing = turnToward(p.state.facing, aimYaw, dt, 6);
    if (pose && pose.getWeight() > 0.002) pose.setWeight(Math.max(0, pose.getWeight() - dt * 3));
    const outX = Math.sin(st.yaw), outZ = Math.cos(st.yaw);
    const c = FROST_CAMERA.selection;
    const px = st.standoff.x - outX * c.distance;
    const pz = st.standoff.z - outZ * c.distance;
    const py = cameraSafeY(px, pz, st.standoff.y + c.height);
    const tx = st.standoff.x + outX * 5.5;
    const ty = st.standoff.y + 0.85;
    const tz = st.standoff.z + outZ * 5.5;
    moveCamera(dt, px, py, pz, tx, ty, tz, c.ease, FROST_CAMERA.fov.selection, 3.5);
    updatePreviewVisual();
  }

  function stepCharging(dt) {
    seq.t += dt;
    const p = P();
    const st = station;
    const pos = p.state.position;
    const stand = st.standoff;
    const frac = clamp01(seq.t / FROST_TIMING.charging);
    const ds = FROST_TIMING.boardDeployStart;
    const de = FROST_TIMING.boardDeployEnd;
    const ss = FROST_TIMING.stanceStart;
    const aimYaw = Math.atan2(aim.dirX, aim.dirZ);
    const hoverBase = stand.y + 0.16 + Math.sin(time * 3.2) * 0.025;

    if (!seq.deployPlayed && frac >= ds) {
      seq.deployPlayed = true;
      audio.deploy();
      if (board) {
        board.visible = true;
        board.scale.set(1, 1, 1);
      }
    }

    if (frac < ss) {
      pos.x = stand.x; pos.y = stand.y; pos.z = stand.z;
      p.state.facing = turnToward(p.state.facing, aimYaw, dt, 8);
      if (frac >= ds) p.playClip('idle', { timeScale: 1 });
      if (board && seq.deployPlayed) {
        const pr = clamp01((frac - ds) / Math.max(0.001, de - ds));
        const s = smooth(pr);
        const padY = st.ground + FROST_LAUNCHER.padHeight;
        const bx = lerp(st.x, stand.x, s);
        const bz = lerp(st.z, stand.z, s);
        const by = lerp(padY, hoverBase, s) + Math.sin(Math.PI * s) * 0.55;
        board.visible = true;
        board.position.set(bx, by, bz);
        board.rotation.set(-0.05 * Math.sin(Math.PI * s), st.yaw, 0.07 * Math.sin(Math.PI * s), 'YXZ');
      }
      if (pose) pose.setWeight(0.3 * clamp01((frac - ds) / Math.max(0.001, de - ds)));
    } else {
      const sp = clamp01((frac - ss) / Math.max(0.001, 1 - ss));
      const s = smooth(sp);
      if (board) {
        board.visible = true;
        board.position.set(stand.x, hoverBase, stand.z);
        board.rotation.set(0, aimYaw, 0, 'YXZ');
        board.updateMatrixWorld(true);
        anchor.getWorldPosition(_v3);
      } else {
        _v3.set(stand.x, hoverBase + FROST_BOARD.footHeight, stand.z);
      }
      pos.x = _v3.x;
      pos.y = lerp(stand.y, _v3.y, s);
      pos.z = _v3.z;
      p.state.facing = aimYaw + FROST_BOARD.riderYaw * s;
      p.playClip('idle', { timeScale: 1 });
      if (pose) pose.setWeight(0.3 + 0.7 * s);
      seq.boardQuat = false;
    }

    const deployLevel = frac >= ds ? 0.35 + 0.65 * clamp01((frac - ds) / Math.max(0.001, 1 - ds)) : 0;
    fx?.setThrusterLevel(deployLevel);

    const e = clamp01(frac * frac);
    const outX = Math.sin(st.yaw), outZ = Math.cos(st.yaw);
    const dist = lerp(FROST_CAMERA.selection.distance, 9.6, e);
    const px = st.standoff.x - outX * dist;
    const pz = st.standoff.z - outZ * dist;
    const py = cameraSafeY(px, pz, st.standoff.y + lerp(FROST_CAMERA.selection.height, 6.6, e));
    const tx = st.standoff.x + outX * 5.5;
    const ty = st.standoff.y + 0.9;
    const tz = st.standoff.z + outZ * 5.5;
    const fov = lerp(FROST_CAMERA.fov.selection, FROST_CAMERA.fov.launch, e * e);
    moveCamera(dt, px, py, pz, tx, ty, tz, FROST_CAMERA.selection.ease * 1.3, fov, 4.5);

    if (frac >= 1) {
      if(W()?.isAreaReady&&!W().isAreaReady(plan.endX,plan.endZ,12)){
        W().prefetchArea?.(plan.endX,plan.endZ);seq.waitingTerrain=true;return;
      }
      seq.waitingTerrain=false;enterLaunching();
    }
  }

  function stepFlight(dt) {
    const end=actualEnd(plan,seq.recovery);
    if(seq.flightT+dt>=plan.duration&&W()?.isAreaReady&&!W().isAreaReady(end.x,end.z,12)){
      seq.waitingTerrain=true;W().prefetchArea?.(end.x,end.z);return;
    }
    seq.waitingTerrain=false;
    seq.flightT += dt;
    const p = P();
    const T = plan.duration;
    const launchEnd = FROST_TIMING.launching;
    const landStart = Math.max(launchEnd + 0.05, T - FROST_TIMING.landing);

    if (state === FROST_STATES.LAUNCHING && seq.flightT >= launchEnd) {
      state = FROST_STATES.GLIDING;
      audio.startGlide();
      p.playClip('idle', { timeScale: 1 });
      if (pose) pose.setWeight(1);
    }
    if (state === FROST_STATES.GLIDING && seq.flightT >= landStart) {
      state = FROST_STATES.LANDING;
      // Stay attached in the riding stance until actual deck touchdown.
      p.playClip('idle', { timeScale: 1 });
      if (pose) pose.setWeight(1.0);
    }
    if (state === FROST_STATES.LANDING && seq.flightT >= T) {
      touchdown();
      return;
    }

    const u = clamp01(seq.flightT / T);
    if (u > 0.5 && seq.flightT - seq.lastCheck > 0.22) {
      seq.lastCheck = seq.flightT;
      checkMidAirSafe(u);
    }

    samplePlan(plan, u, _fp);
    const rec = seq.recovery;
    if (rec?.active) {
      const t = clamp01((u - rec.u0) / Math.max(0.0001, 1 - rec.u0));
      const s = smooth(t);
      _fp.x += rec.dX * s;
      _fp.y += rec.dY * s;
      _fp.z += rec.dZ * s;
    }

    const yaw = Math.atan2(plan.dx, plan.dz);
    let pitch = planPitch(plan, u);
    if (u > 0.94) pitch *= Math.max(0, 1 - (u - 0.94) / 0.06);
    pitch = clamp(pitch, -FROST_BOARD.pitchMax, FROST_BOARD.pitchMax);
    pitch *= smooth(clamp01(seq.flightT / FROST_TIMING.launching));
    let roll = 0;
    if (state === FROST_STATES.GLIDING) roll = Math.sin(u * Math.PI * 2 + 0.6) * 0.055;
    roll = clamp(roll, -FROST_BOARD.bankMax, FROST_BOARD.bankMax);
    const bob = state === FROST_STATES.LANDING ? 0 : Math.sin(time * 4.6) * 0.035 * (1 - u);
    const deployLift = (0.16 + Math.sin(time * 3.2) * 0.025)
      * (1 - smooth(clamp01(seq.flightT / FROST_TIMING.launching)));
    const by = _fp.y + bob + deployLift;

    if (board) {
      board.visible = true;
      board.position.set(_fp.x, by, _fp.z);
      board.rotation.set(-pitch, yaw, roll, 'YXZ');
      board.updateMatrixWorld(true);
      anchor.getWorldPosition(_v3);
      anchor.getWorldQuaternion(_q3);
    } else {
      _v3.set(_fp.x, by + FROST_BOARD.footHeight, _fp.z);
      _q3.set(0, 0, 0, 1);
    }
    p.state.position.x = _v3.x;
    p.state.position.y = _v3.y;
    p.state.position.z = _v3.z;
    p.state.facing = yaw + FROST_BOARD.riderYaw;
    seq.boardQuat = Boolean(board);

    const thrust = state === FROST_STATES.LAUNCHING ? 1 : state === FROST_STATES.GLIDING ? 0.9 : 0.35;
    fx?.setThrusterLevel(thrust);
    const trailOn = (state === FROST_STATES.LAUNCHING && seq.flightT > 0.08) || state === FROST_STATES.GLIDING;
    fx?.updateTrail(dt, trailOn, _fp.x, by, _fp.z, yaw, trailOn);

    let back, height, ahead, ease, fov, sideX = 0, sideZ = 0;
    if (state === FROST_STATES.LAUNCHING) {
      const L = FROST_CAMERA.launch;
      back = L.back; height = L.height; ahead = 6.2; ease = L.ease; fov = FROST_CAMERA.fov.launch;
      const k = 1 - clamp01(seq.flightT / FROST_TIMING.launching);
      sideX = -plan.dz * L.side * k;
      sideZ = plan.dx * L.side * k;
    } else if (state === FROST_STATES.GLIDING) {
      const C = FROST_CAMERA.chase;
      back = C.distance; height = C.height; ahead = C.lookAhead; ease = C.ease; fov = FROST_CAMERA.fov.glide;
    } else {
      const La = FROST_CAMERA.land;
      back = La.back; height = La.height; ahead = 2.0; ease = La.ease; fov = FROST_CAMERA.fov.land;
    }
    const px = _fp.x - plan.dx * back + sideX;
    const pz = _fp.z - plan.dz * back + sideZ;
    const py = cameraSafeY(px, pz, by + height);
    const tx = _fp.x + plan.dx * ahead;
    const ty = by + 1.15;
    const tz = _fp.z + plan.dz * ahead;
    moveCamera(dt, px, py, pz, tx, ty, tz, ease, fov, 5.0);
  }

  function stepRecovery(dt) {
    seq.t += dt;
    const p = P();
    const R = FROST_TIMING.recovery;
    const frac = seq.t / R.total;
    const land = seq.landing;
    const pos = p.state.position;

    const sp = clamp01(frac / R.stepOff);
    const s = smooth(sp);
    pos.x = lerp(land.x, land.stepX, s);
    pos.z = lerp(land.z, land.stepZ, s);
    pos.y = lerp(land.deckY, land.stepY, s) + Math.sin(Math.PI * sp) * 0.09;
    p.state.facing = land.yaw + FROST_BOARD.riderYaw * (1 - s);
    if (sp < 0.98) p.playClip('walk', { timeScale: 1.35 });
    else p.playClip('idle', { timeScale: 1 });
    if (pose) pose.setWeight(lerp(0.85, 0, clamp01(frac / Math.max(0.001, R.stepOff * 0.9))));

    const retractStart = R.stepOff;
    if (frac >= retractStart && !seq.retractPlayed) {
      seq.retractPlayed = true;
      audio.retract();
      fx?.snowBurst(land.x, land.y + 0.03, land.z, 8, 0.45, 0, 0, 0.7);
    }
    if (board && board.visible && frac >= retractStart) {
      const rt = clamp01((frac - retractStart) / Math.max(0.001, R.boardRetract));
      board.position.y = land.y + 0.015 - rt * 0.72;
      const sc = 1 - rt * 0.94;
      board.scale.set(sc, sc, sc);
      board.rotation.set(0, land.yaw, 0, 'YXZ');
      fx?.setThrusterLevel((1 - rt) * 0.25);
      if (rt >= 1) {
        board.visible = false;
        board.scale.set(1, 1, 1);
        fx?.setThrusterLevel(0);
        seq.retractDone = true;
      }
    }

    // Camera: landing frame eases into the everyday third-person framing.
    const yawFinal = land.yaw;
    const backX = -Math.sin(yawFinal), backZ = -Math.cos(yawFinal);
    const defBack = 5.0 * Math.cos(0.22);
    const defUp = 1.20 + 5.0 * Math.sin(0.22);
    const k = clamp01(frac / Math.max(0.001, R.controlsAt));
    const e = smooth(k);
    const back = lerp(FROST_CAMERA.land.back, defBack, e);
    const hgt = lerp(FROST_CAMERA.land.height, defUp, e);
    const px = pos.x + backX * back;
    const pz = pos.z + backZ * back;
    const py = cameraSafeY(px, pz, pos.y + hgt);
    const tx = pos.x, ty = pos.y + 1.2, tz = pos.z;
    const ease = FROST_CAMERA.land.ease * (1 - e) + FROST_CAMERA.restore.ease * e;
    moveCamera(dt, px, py, pz, tx, ty, tz, ease, FROST_CAMERA.fov.walk, 4.5);

    if (frac >= R.controlsAt && !seq.controlsRestored) {
      seq.controlsRestored = true;
      finishRecovery();
    }
  }

  function stepSequence(dt) {
    const p = P();
    if (!p) { abortSequence(); return; }
    switch (state) {
      case FROST_STATES.APPROACH: stepApproach(dt); break;
      case FROST_STATES.BOARDING: stepBoarding(dt); break;
      case FROST_STATES.SELECTING: stepSelecting(dt); break;
      case FROST_STATES.CHARGING: stepCharging(dt); break;
      case FROST_STATES.LAUNCHING:
      case FROST_STATES.GLIDING:
      case FROST_STATES.LANDING: stepFlight(dt); break;
      case FROST_STATES.RECOVERY: stepRecovery(dt); break;
      default: break;
    }
    if (!busy || !seq) return; // sequence finished this frame
    // Remove last frame's layer BEFORE the mixer evaluates sparse tracks.
    pose?.restore();
    p.update(dt, {});
    if (seq.boardQuat && _q3) {
      p.object.quaternion.copy(_q3);
    }
    if (pose) pose.update(time);
  }

  // ---------- per-frame station visuals / prompt / HUD ----------
  function refreshStationVisuals(dt) {
    if (!fx) return;
    const p = P();
    const pos = p?.state?.position;
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const v = stationVisuals[i];
      // Phase 6: distant idle stations keep their last rendered state; only the
      // active/charged station and nearby ones animate at full rate.
      if (!busy && st !== station && pos && Math.hypot(pos.x - st.x, pos.z - st.z) > 250) {
        if (v.mode !== 'off') { v.mode = 'off'; v.charge = 0; fx.updateStation(st, time, dt, v); }
        continue;
      }
      let mode = 'idle', charge = 0, proximity = 0;
      if (pos) {
        const d = Math.hypot(pos.x - st.x, pos.z - st.z);
        proximity = clamp01(1 - d / 7.5);
      }
      if (cooldownLeft(st) > 0) {
        mode = 'cooldown';
      } else if (st === station && busy && (state === FROST_STATES.CHARGING || state === FROST_STATES.LAUNCHING)) {
        if (state === FROST_STATES.CHARGING) {
          mode = 'charge';
          const frac = clamp01(seq.t / FROST_TIMING.charging);
          charge = clamp01((frac - FROST_TIMING.chargeRings) / Math.max(0.001, 1 - FROST_TIMING.chargeRings));
        } else {
          mode = 'launch';
          charge = 1;
        }
      } else if (proximity > 0.08) {
        mode = 'near';
      }
      v.mode = mode; v.charge = charge; v.proximity = proximity;
      fx.updateStation(st, time, dt, v);
    }
  }

  function updateNonBusy(dt) {
    const p = P();
    if (!p) { hidePrompt(); setHud(false); return; }
    if (state === FROST_STATES.COOLDOWN && cooldownLeft() <= 0) {
      state = FROST_STATES.IDLE;
      cooldownStation = null;
    }
    const veh = V();
    const blocked = Boolean(getMapOpen()) ||
      Boolean(veh?.driving) || Boolean(veh?.sequencing?.()) ||
      Boolean(p.scripted);

    const near = nearestStation(FROST_LIMITS.stationInteractRange);
    if (!blocked && near) {
      showPrompt(near.station);
    } else {
      hidePrompt();
    }

    // Proximity audio for a ready station.
    if (!blocked) {
      const listen = nearestStation(6.8);
      const ready = listen && cooldownLeft(listen.station) <= 0 ? listen.station : null;
      const id = ready ? ready.id : null;
      if (id !== audioStationId) {
        audio.stopIdle();
        audioStationId = id;
        if (ready) {
          audio.startIdle();
          if (discoverStationId !== id) {
            discoverStationId = id;
            audio.discover();
          }
        }
      }
      if (discoverStationId) {
        const ds = stations.find(s => s.id === discoverStationId);
        if (ds && Math.hypot(p.state.position.x - ds.x, p.state.position.z - ds.z) > 9.5) {
          discoverStationId = null;
        }
      }
    } else {
      if (audioStationId) { audio.stopIdle(); audioStationId = null; }
    }

    // Cooldown readout (HUD) while the landing cooldown is running.
    if (state === FROST_STATES.COOLDOWN && cooldownLeft() > 0) {
      const rem = Math.ceil(cooldownLeft());
      if (rem !== countdownLast) countdownLast = rem;
      setHud(true, 'FROSTLAUNCH STATION', `RECHARGING · ${rem} S`);
    } else {
      setHud(false);
    }
  }

  function updateSequenceHud() {
    if (!busy) return;
    let title = 'FROSTLAUNCH', detail = '';
    switch (state) {
      case FROST_STATES.APPROACH: title = 'FROSTLAUNCH'; detail = 'APPROACHING LAUNCHER'; break;
      case FROST_STATES.BOARDING: title = 'FROSTLAUNCH'; detail = 'BOARDING'; break;
      case FROST_STATES.SELECTING: setHud(false); return;
      case FROST_STATES.CHARGING: {
        const frac = clamp01(seq.t / FROST_TIMING.charging);
        title = 'CHARGING'; detail = `${Math.round(frac * 100)}%`;
        break;
      }
      case FROST_STATES.LAUNCHING: title = 'LAUNCH'; detail = `${Math.round(plan.distance)} M`; break;
      case FROST_STATES.GLIDING: {
        const u = clamp01(seq.flightT / plan.duration);
        const remain = Math.max(0, Math.round(plan.distance * (1 - u)));
        const secs = Math.max(0, plan.duration - seq.flightT);
        title = 'GLIDING'; detail = `${remain} M · ${secs.toFixed(1)} S`;
        break;
      }
      case FROST_STATES.LANDING: {
        const secs = Math.max(0, plan.duration - seq.flightT);
        title = 'DESCENDING'; detail = `${secs.toFixed(1)} S`;
        break;
      }
      case FROST_STATES.RECOVERY: title = 'TOUCHDOWN'; detail = 'STEPPING OFF'; break;
      default: break;
    }
    if(seq?.waitingTerrain)detail='LOADING SAFE DESTINATION…';
    setHud(true, title, detail);
  }

  function update(dtRaw) {
    if (disposed || !active) return;
    if(!prepared){
      initialize();
      const blocked=getMapOpen()||V()?.driving||P()?.scripted;
      if(!blocked&&nearestStation(160))requestPreparation();
      const near=!blocked&&nearestStation(FROST_LIMITS.stationInteractRange);
      if(near)showPrompt(near.station);else hidePrompt();
      return;
    }
    if(!busy)updateStationDetach();
    const dt = Math.min(Math.max(dtRaw || 0, 0), 0.05);
    time += dt;
    ensureColliders();
    if (fx) {
      refreshStationVisuals(dt);
      // Phase 6: global burst/idle particle updates pause while the player is
      // far from every station and no session is running.
      if (busy || station || nearestStation(250)) fx.update(dt);
    }
    if (busy) {
      if(plan?.valid&&state!==FROST_STATES.SELECTING){const end=actualEnd(plan,seq.recovery);W()?.prefetchArea?.(end.x,end.z);}
      if(station)W()?.keepAreaReady?.(station.x,station.z);
      stepSequence(dt);
      if (busy) updateSequenceHud();
    } else {
      updateNonBusy(dt);
    }
  }

  // ---------- interaction ----------
  function interact() {
    if (!active || disposed || busy) return false;
    if (getMapOpen()) return false;
    const veh = V();
    if (veh?.driving || veh?.sequencing?.()) return false;
    const p = P();
    if (!p || p.scripted) return false;
    if(!prepared){const near=nearestStation(FROST_LIMITS.stationInteractRange);if(!near)return false;requestPreparation(true);showPrompt(near.station);return true;}
    if (!promptVisible || !promptStation) return false;
    if(W()?.isAreaReady&&!W().isAreaReady(promptStation.x,promptStation.z,8)){W().prefetchArea?.(promptStation.x,promptStation.z);if(promptLabel)promptLabel.textContent='LOADING SAFE TERRAIN…';return true;}
    if (cooldownLeft(promptStation) > 0) return false;
    audio.unlock();
    return beginSequence(promptStation);
  }

  function interactFromGesture(e) {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    interact();
  }

  function setActive(value) {
    const next = Boolean(value);
    if (next === active) return;
    if (!next) {
      if (busy) abortSequence();
      hidePrompt();
      hideSelectionUI();
      if (preview) preview.group.visible = false;
      setHud(false);
      audio.stopAllLoops();
      audio.stopIdle();
      audioStationId = null;
      discoverStationId = null;
      drag = null;
      active = false;
      return;
    }
    active = true;
    if (prepared) ensureColliders();
  }

  function setMapOpen(open) {
    if (!open) return;
    if (busy && state === FROST_STATES.SELECTING) {
      drag = null;
      cancelSelection();
    }
    hidePrompt();
  }

  // ---------- lifecycle / listeners ----------
  on(canvas, 'pointerdown', onPointerDown, { passive: false });
  on(canvas, 'pointermove', onPointerMove, { passive: false });
  on(canvas, 'pointerup', onPointerUp);
  on(canvas, 'pointercancel', onPointerUp);
  on(doc, 'keydown', onKeyDown, true);
  on(cancelBtn, 'click', (e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    cancelSelection();
  });
  on(useBtn, 'click', interactFromGesture);
  // Unlock WebAudio on the first user gesture anywhere in the document.
  let gestureUnlocked = false;
  const onFirstGesture = () => {
    if (gestureUnlocked) return;
    gestureUnlocked = true;
    audio.unlock();
  };
  on(doc, 'pointerdown', onFirstGesture, true);
  on(doc, 'keydown', onFirstGesture, true);
  const onBlur = () => { drag = null; };
  on(globalThis, 'blur', onBlur);

  // Streaming focus lead: keep the station centred during approach/selection
  // and look along the flight direction in the air. The runtime adds this to
  // the player's position when it decides which world chunks to stream.
  function streamLead() {
    if (!busy || !station) return null;
    const p = P()?.state?.position;
    if (!p) return null;
    if (state === FROST_STATES.LAUNCHING || state === FROST_STATES.GLIDING || state === FROST_STATES.LANDING) {
      _frLead.x = plan.dx * 40;
      _frLead.z = plan.dz * 40;
      return _frLead;
    }
    if (state === FROST_STATES.RECOVERY && seq?.landing) {
      _frLead.x = seq.landing.x - p.x;
      _frLead.z = seq.landing.z - p.z;
      return _frLead;
    }
    _frLead.x = station.x - p.x;
    _frLead.z = station.z - p.z;
    return _frLead;
  }

  function snapshot() {
    const rem = cooldownLeft();
    return {
      active, prepared, busy, state,loading:Boolean(preparePromise),prepareError,waitingTerrain:Boolean(seq?.waitingTerrain),
      stations: stations.length,
      station: station?.id || null,
      prompt: promptVisible,
      promptStation: promptStation?.id || null,
      hud: hudVisible,
      plan: plan ? {
        valid: plan.valid, reason: plan.reason, distance: Math.round(plan.distance),
        duration: +plan.duration.toFixed(2),
        dirX: +plan.dx.toFixed(3), dirZ: +plan.dz.toFixed(3),
      } : null,
      flightT: seq ? +seq.flightT.toFixed(2) : 0,
      recovery: seq?.recovery?.active ? {
        x: +seq.recovery.targetX.toFixed(1), z: +seq.recovery.targetZ.toFixed(1),
      } : null,
      cooldown: +rem.toFixed(1),
      pose: pose ? pose.snapshot() : null,
      boardVisible: Boolean(board?.visible),
      fov: +camera.fov.toFixed(1),
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (active || busy) {
      try { setActive(false); } catch { /* noop */ }
    }
    if (busy) abortSequence();
    for (const off of offs.splice(0)) { try { off(); } catch { /* noop */ } }
    hidePrompt(); hideSelectionUI(); setHud(false);
    setRootBusy(false);
    setFrostStations([]);
    removeColliders();
    disposePreview();
    cleanupStations();
    if (fx) { try { fx.dispose(); } catch { /* noop */ } fx = null; }
    try { assets.dispose(); } catch { /* noop */ }
    try { audio.dispose(); } catch { /* noop */ }
  }

  return {
    initialize,prepare, update, interact, setActive, setMapOpen, snapshot, dispose, streamLead,
    get active() { return active; },
    get prepared() { return prepared; },
    get busy() { return busy; },
    get state() { return state; },
    get stations() { return stations; },
    cooldownLeft: () => cooldownLeft(),
    cancel: cancelSelection,
  };
}
