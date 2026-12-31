// FrostHoops — basketball mini-game system.
// Owns the three permanent courts, the session state machine
// (Idle → Approach → Menu → Ready → Aiming → Throwing → Flight → Result →
// Recovery → Finished/Exit), drag aiming, ball physics, LOFI's scripted
// animations + procedural poses, the basketball camera, HUD/menus, scoring,
// progression records, FX and audio. All tuning lives in hoops-config.js.
import {
  HOOPS_COURTS, HOOPS_HOOP, HOOPS_BALL, HOOPS_SHOT, HOOPS_MODES, HOOPS_RULES,
  HOOPS_CAMERA, HOOPS_TIMING, HOOPS_LIMITS, HOOPS_COLORS, HOOPS_STATES,
  HOOPS_STORAGE, HOOPS_FX, HOOPS_PHYSICS, hoopOriginFor, hoopFacing, shotSpotFor, aimFromDrag,
} from './hoops-config.js';
import {
  buildHoopWorld, createBallState, launchBall, stepBall, previewTrajectory,
  recoveryReason, isScore, shotDistance, assistLaunch,
} from './hoops-physics.js';
import { createHoopsAssets } from './hoops-assets.js';
import { createHoopsAudio } from './hoops-audio.js';
import { createHoopsFx } from './hoops-fx.js';
import { createHoopsPose, heldBallLocal } from './hoops-pose.js';
import { buildCourtMeshes, buildCourtSkirts } from './hoops-court.js';
import { heightAt } from '../world/terrain.js';
import { setHoopsCourts } from '../navigation/map-data.js';

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = t => t * t * (3 - 2 * t);

function turnToward(current, target, dt, rate) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return current + d * (1 - Math.exp(-rate * dt));
}

const PREVIEW_SAMPLES = 128;
const ballScratch = { x: 0, y: 0, z: 0 };

// Vehicle-only barrier rings around every court. These live outside the world
// collider index on purpose: LOFI, FrostLaunch and projectiles never see them,
// only the shared vehicle-body collision query does. Circle segments overlap
// slightly so no hull can slip between two adjacent shapes.
export const HOOPS_VEHICLE_BARRIERS = (() => {
  const out = [];
  const spacing = 2.2, radius = 1.35, margin = 3.0;
  for (const def of HOOPS_COURTS) {
    const f = hoopFacing(def), ax = -f.z, az = f.x;
    const sMin = -3 - margin, sMax = def.pad.rz * 2 + margin, uMax = def.pad.rx + margin;
    const seen = new Set();
    const add = (s, u) => {
      const x = def.x + f.x * s + ax * u;
      const z = def.z + f.z * s + az * u;
      const key = `${x.toFixed(2)}:${z.toFixed(2)}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ x, z, r: radius, y: -10000, h: 20000, standable: false, vehicleOnly: true, court: def.id });
    };
    const stepsU = Math.max(1, Math.ceil((uMax * 2) / spacing));
    for (let i = 0; i <= stepsU; i++) {
      const u = -uMax + (uMax * 2) * i / stepsU;
      add(sMin, u); add(sMax, u);
    }
    const stepsS = Math.max(1, Math.ceil((sMax - sMin) / spacing));
    for (let i = 1; i < stepsS; i++) {
      const s = sMin + (sMax - sMin) * i / stepsS;
      add(s, -uMax); add(s, uMax);
    }
  }
  return Object.freeze(out);
})();


// ---------- device persistence (records only; no currency) ----------
function loadRecords() {
  try {
    const raw = globalThis.localStorage?.getItem?.(HOOPS_STORAGE.key);
    if (!raw) return { best: {}, stats: { baskets: 0, games: 0, bestCombo: 0 } };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') throw new Error('bad save');
    return {
      best: parsed.best && typeof parsed.best === 'object' ? parsed.best : {},
      stats: {
        baskets: Number(parsed.stats?.baskets) || 0,
        games: Number(parsed.stats?.games) || 0,
        bestCombo: Number(parsed.stats?.bestCombo) || 0,
      },
    };
  } catch {
    return { best: {}, stats: { baskets: 0, games: 0, bestCombo: 0 } };
  }
}
function saveRecords(records) {
  try { globalThis.localStorage?.setItem?.(HOOPS_STORAGE.key, JSON.stringify(records)); } catch { /* ignore */ }
}

export function createHoopsSystem({
  THREE, scene, camera, canvas, doc = globalThis.document, mobile = false,
  quality = () => 'high',
  player: getPlayer = () => null,
  world: getWorld = () => null,
  vehicles: getVehicles = () => null,
  mapOpen: getMapOpen = () => false,
  onBusyChange = () => {},
  assetProvider = null,
} = {}) {
  const qualityName = () => {
    try { const q = quality(); return typeof q === 'string' ? q : (q?.name || 'high'); } catch { return 'high'; }
  };
  const root = doc?.querySelector?.('#survival') || null;

  // DOM (created in index.html; queried once).
  const promptEl = doc?.querySelector?.('#hoops-prompt') || null;
  const promptTitle = doc?.querySelector?.('#hoops-prompt-title') || null;
  const promptLabel = doc?.querySelector?.('#hoops-prompt-label') || null;
  const playBtn = doc?.querySelector?.('#hoops-play') || null;
  const hudEl = doc?.querySelector?.('#hoops-hud') || null;
  const hudMode = doc?.querySelector?.('#hoops-hud-mode') || null;
  const hudScore = doc?.querySelector?.('#hoops-hud-score') || null;
  const hudTime = doc?.querySelector?.('#hoops-hud-time') || null;
  const hudCombo = doc?.querySelector?.('#hoops-hud-combo') || null;
  const hudFeedback = doc?.querySelector?.('#hoops-hud-feedback') || null;
  const distanceEl = doc?.querySelector?.('#hoops-distance') || null;
  const distanceControls = doc?.querySelector?.('#hoops-distance-controls') || null;
  const powerEl = doc?.querySelector?.('#hoops-power') || null;
  const powerFill = doc?.querySelector?.('#hoops-power-fill') || null;
  const menuEl = doc?.querySelector?.('#hoops-menu') || null;
  const menuTitle = doc?.querySelector?.('#hoops-menu-title') || null;
  const menuBest = doc?.querySelector?.('#hoops-menu-best') || null;
  const resultsEl = doc?.querySelector?.('#hoops-results') || null;
  const resScore = doc?.querySelector?.('#hoops-results-score') || null;
  const resDetail = doc?.querySelector?.('#hoops-results-detail') || null;
  const resBest = doc?.querySelector?.('#hoops-results-best') || null;
  const cancelBtn = doc?.querySelector?.('#hoops-cancel') || null;
  const exitBtn = doc?.querySelector?.('#hoops-exit') || null;

  const audio = createHoopsAudio();
  const assets = assetProvider || createHoopsAssets({ THREE,runWork:fn=>stage(fn) });
  let fx = null;
  let pose = null;

  // ---------- module state ----------
  let prepared = false;
  let preparePromise = null;
  let prepareError=null,retryAt=0;
  const staticColliders=new Map();
  let active = false;
  let disposed = false;
  let busy = false;
  let state = HOOPS_STATES.IDLE;
  let time = 0;
  let seq = null;             // per-session scratch
  let court = null;           // court owning the current session
  let world = null;           // hoop collider world for the session court
  let courtY = 0;
  const aim = { yaw: 0, speed: 0, loft: 0, power: 0, steer: 0, active: false };
  let mode = null;            // 'practice' | 'challenge'
  let score = 0, combo = 0, maxCombo = 0, baskets = 0, threeMade = 0;
  let timeLeft = 0, timerRunning = false, expired = false, buzzed = false;
  let lastTickSecond = -1;
  let records = loadRecords();
  let discovered = new Set();

  // Courts scene data (built once at prepare; static while inactive).
  const hoops = [];           // { def, root, world, rimY, collider }
  let ballMesh = null;
  let ball = null;            // physics state during flight
  let ballHold = true;        // ball attached to the hands
  const recoveryLerp = { active: false, t: 0, from: { x: 0, y: 0, z: 0 } };
  let courtGroup = null, skirtGroup = null, courtParts = [], skirtParts = [];
  let skirtGeometry = null, skirtMaterial = null;
  let physicsAccumulator = 0;
  let lastFrameMs = 0;
  let syntheticStep = false;
  const performanceSamples = [];


  // Camera rig (eased every frame while a session owns the camera).
  const camRig = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0, fov: HOOPS_CAMERA.fov.walk };
  let _v3 = null;

  // Trajectory preview (shared buffers, updated in place).
  let preview = null, previewPositions = null;
  const previewResult = { points: null, count: 0, scored: false, scoredIndex: -1 };

  // Drag state.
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
  // Custom distance-based court detach/reattach culling was removed for the
  // three FrostHoops courts. They stay attached and visible after lazy
  // preparation; normal Three.js frustum culling handles off-screen draws.
  function initialize(){
    if(disposed||!W()?.addCollider)return;
    for(const def of HOOPS_COURTS){
      if(staticColliders.has(def.id))continue;
      const f=hoopFacing(def),ground=heightAt(def.x+f.x*def.pad.rz,def.z+f.z*def.pad.rz);
      const hoopWorld=buildHoopWorld({x:def.x,y:ground+HOOPS_HOOP.rimLocal.y,z:def.z,yaw:def.yaw});
      staticColliders.set(def.id,W().addCollider({id:`hoops-collider-${def.id}`,x:hoopWorld.pole.x,z:hoopWorld.pole.z,r:.55,y:ground,h:HOOPS_HOOP.rimLocal.y,standable:false}));
    }
  }
  function requestPreparation(force=false){if(force)retryAt=0;if(!prepared&&!preparePromise&&performance.now()>=retryAt)void prepare();}
  const vehicleOccupied = () => {
    const v = V();
    return Boolean(v?.occupied || v?.driving);
  };

  // ---------- helpers ----------
  function nearestCourt(range) {
    const p = P()?.state?.position || P()?.position;
    if (!p) return null;
    let best = null, bestD = range;
    for (const def of HOOPS_COURTS) {
      // Distance to the court PAD, not the rim: shooters stand 3-9 m out.
      const f = hoopFacing(def);
      const cx = def.x + f.x * def.pad.rz, cz = def.z + f.z * def.pad.rz;
      const radius = Math.max(def.pad.rx, def.pad.rz) + 2.5;
      const inside = Math.hypot(p.x - cx, p.z - cz) - radius;
      if (inside < bestD) { bestD = Math.max(0, inside); best = def; }
    }
    return best ? { court: best, distance: bestD } : null;
  }

  function cameraSafeY(x, z, y) {
    let cy = y;
    const ground = heightAt(x, z);
    if (Number.isFinite(ground)) cy = Math.max(cy, ground + 1.1);
    const shapes = W()?.collidersNear?.(x, z, 2.2);
    if (shapes && shapes.length) {
      for (const sh of shapes) {
        if (!sh || sh.vehicleOnly) continue;
        const base = sh.y ?? ground ?? 0;
        const top = base + (sh.h ?? 3);
        const dx = sh.x !== undefined ? x - sh.x : 0;
        const dz = sh.z !== undefined ? z - sh.z : 0;
        const reach = (sh.r || Math.max(sh.halfW || 0, sh.halfD || 0)) + 0.5;
        if (dx * dx + dz * dz > reach * reach) continue;
        if (cy < top + 0.6 && cy > base - 0.5) cy = top + 0.6;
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
    camRig.fov = camera.fov || HOOPS_CAMERA.fov.walk;
  }

  // World position of the held ball (or the pose-derived hand anchor).
  // Carried slightly on the shooting-hand side so it stays visible from the
  // rear third-person camera instead of hiding behind the torso.
  const EMPTY_WEIGHTS = {};
  function heldBallWorld(out) {
    const p = P();
    if (pose?.handAnchor(out)) {
      const yaw = p?.state?.facing || 0;
      const s = Math.sin(yaw), c = Math.cos(yaw);
      out.x += s * (HOOPS_BALL.radius + 0.08) + c * 0.32;
      out.z += c * (HOOPS_BALL.radius + 0.08) - s * 0.32;
      return out;
    }
    const local = heldBallLocal(pose ? pose.weights : EMPTY_WEIGHTS, aim.power);
    const yaw = p?.state?.facing ?? 0;
    const s = Math.sin(yaw), c = Math.cos(yaw);
    const pos = p?.state?.position || { x: 0, y: 0, z: 0 };
    out.x = pos.x + local.z * s + local.x * c;
    out.y = pos.y + local.y;
    out.z = pos.z + local.z * c - local.x * s;
    return out;
  }

  function rimY() { return court ? court.rimY : HOOPS_HOOP.rimLocal.y; }

  // ---------- construction ----------
  function buildCourts() {
    if (courtGroup) return;
    const heights = {};
    for (const def of HOOPS_COURTS) {
      // Pad centre height: the terrain ground pad (registered by
      // regional-content) makes this area perfectly flat.
      const f = hoopFacing(def);
      const cx = def.x + f.x * def.pad.rz, cz = def.z + f.z * def.pad.rz;
      let h = heightAt(cx, cz);
      if (!Number.isFinite(h)) h = heightAt(def.x, def.z);
      heights[def.id] = h;
    }
    const built = buildCourtMeshes(THREE, heights);
    courtGroup = built.group;
    courtParts = built.meshes;
    scene.add(courtGroup);
    const skirts = buildCourtSkirts(THREE, heights);
    skirtGroup = skirts.group;
    skirtParts = skirts.parts;
    skirtGeometry = skirts.geometry; skirtMaterial = skirts.material;
    scene.add(skirtGroup);
    for (const part of courtParts) {
      const def = part.court;
      // Court defs are frozen; computed per-court data lives on the instance.
      hoops.push({
        def,
        heights,
        groundY: heights[def.id],
        rimY: heights[def.id] + HOOPS_HOOP.rimLocal.y,
        origin: hoopOriginFor(def, heights[def.id] + HOOPS_HOOP.rimLocal.y),
      });
    }
  }

  function disposeCourts() {
    for (const h of hoops) {
      // Descriptor colliders live through optional load failures and retries.
      if (h.root) scene.remove(h.root);
      h.net?.geometry.dispose(); h.net?.material.dispose();
    }
    if (courtGroup) {
      scene.remove(courtGroup);
      for (const part of courtParts) {
        part.geometry.dispose();
        part.material.dispose();
        part.texture.dispose();
      }
      courtParts = []; courtGroup = null;
    }
    if (skirtGroup) {
      scene.remove(skirtGroup);
      skirtParts = [];
      skirtGeometry?.dispose(); skirtMaterial?.dispose();
      skirtGeometry = null; skirtMaterial = null;
      skirtGroup = null;
    }
    hoops.length = 0;
  }

  function buildPreview() {
    if (preview) return;
    const group = new THREE.Group();
    group.name = 'hoops-trajectory';
    group.visible = false;
    previewPositions = new Float32Array((PREVIEW_SAMPLES + 1) * 3);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(previewPositions, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: HOOPS_COLORS.path, transparent: true, opacity: 0.55,
      depthWrite: false, depthTest: false, blending: THREE.NormalBlending,
    });
    const line = new THREE.Line(lineGeo, lineMat);
    line.frustumCulled = false;
    line.renderOrder = 20;
    group.add(line);
    // Round, clearly readable dots (alpha-tested sprite) spaced along the arc.
    // Depth-tested off so the aiming aid stays readable over the net and rim.
    const dotTex = makeDotTexture();
    const dotsMat = new THREE.PointsMaterial({
      color: HOOPS_COLORS.path, size: 0.11, sizeAttenuation: true,
      map: dotTex, alphaTest: 0.4, transparent: false,
      depthWrite: false, depthTest: false,
    });
    const dots = new THREE.Points(lineGeo, dotsMat);
    dots.frustumCulled = false;
    dots.renderOrder = 21;
    group.add(dots);
    scene.add(group);
    preview = { group, lineGeo, lineMat, dotsMat, dotTex };
  }

  function makeDotTexture() {
    const size = 64;
    const c = doc?.createElement?.('canvas');
    if (!c) return null;
    c.width = size; c.height = size;
    const g = c.getContext?.('2d');
    if (!g) return null;
    const r = size / 2;
    g.clearRect(0, 0, size, size);
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(r, r, r - 2, 0, Math.PI * 2); g.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function disposePreview() {
    if (!preview) return;
    scene.remove(preview.group);
    preview.lineGeo.dispose();
    preview.lineMat.dispose();
    preview.dotsMat.dispose();
    preview.dotTex?.dispose?.();
    preview = null; previewPositions = null;
  }

  function prepare() {
    if(disposed)return Promise.resolve(false);
    if (prepared) return Promise.resolve(true);
    if (preparePromise) return preparePromise;
    const perform = async () => {
      try {
        prepareError=null;initialize();
        if (!_v3) _v3 = new THREE.Vector3();
        await stage(()=>{buildCourts();courtGroup.visible=false;skirtGroup.visible=false;});
        await stage(()=>{buildPreview();if(!fx)fx=createHoopsFx({THREE,scene,quality});});
        await assets.preload();
        if (disposed) return false;

        // One hoop instance per court, one shared ball instance.
        for (const h of hoops) {
          const hoopRoot = await assets.instantiateHoop();
          if (disposed) return false;
          hoopRoot.name = `hoops-rim-${h.def.id}`;
          hoopRoot.position.set(h.origin.x, h.origin.y, h.origin.z);
          hoopRoot.rotation.y = h.def.yaw;
          hoopRoot.visible=false;scene.add(hoopRoot);
          h.root = hoopRoot;
          // Lightweight flexing net overlay, shown only during a swish; the
          // supplied model and all its PBR materials remain untouched.
          const netGeo = new THREE.BufferGeometry();
          netGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12*6), 3));
          const netMat = new THREE.LineBasicMaterial({ color: 0xc6d6df, transparent: true, opacity: 0.65 });
          const netMesh = new THREE.LineSegments(netGeo, netMat);
          netMesh.position.set(HOOPS_HOOP.rimLocal.x, HOOPS_HOOP.rimLocal.y, 0);
          netMesh.visible = false; hoopRoot.add(netMesh);
          h.net = { mesh: netMesh, geometry: netGeo, material: netMat, kick: -100 };
          h.world = buildHoopWorld({ x: h.def.x, y: h.rimY, z: h.def.z, yaw: h.def.yaw });
          // One static collider per hoop (pole + base) so LOFI cannot walk
          // through the stand. Courts are otherwise fully static while inactive.
          h.collider=staticColliders.get(h.def.id)||null;
        }
        if (ballMesh) { scene.remove(ballMesh); }
        const nextBall=await assets.instantiateBall();
        if (disposed) return false;
        ballMesh=nextBall;
        ballMesh.name = 'hoops-ball';
        ballMesh.visible = false;
        scene.add(ballMesh);

        if (!pose) {
          const p = P();
          if (p) pose = createHoopsPose({ THREE, player: p });
        }

        // Map icons for both maps (minimap + full map read the same seam).
        setHoopsCourts(() => hoops.map(h => ({
          id: h.def.id, courtId: h.def.id, court: h.def.court,
          x: h.def.x, z: h.def.z, y: h.groundY,
          difficulty: h.def.difficulty,
        })));

        if(W()?.prepareTextures){
          await W().prepareTextures(courtGroup);
          for(const h of hoops)await W().prepareTextures(h.root);
          await W().prepareTextures(ballMesh);
        }
        if(disposed)return false;
        prepared = true;courtGroup.visible=true;skirtGroup.visible=true;
        for(const h of hoops)h.root.visible=true;
        updateCourtStreaming();
        return true;
      } catch (err) {
        if(!disposed)console.warn?.('[FrostHoops] prepare failed:',err);
        disposeCourts();
        prepared=false;prepareError=String(err.message||err);retryAt=performance.now()+5000;
        return false;
      }
    };
    preparePromise=(W()?.prepareOptional?W().prepareOptional(perform):perform()).catch(()=>false).finally(()=>{preparePromise=null;});
    return preparePromise;
  }

  let ballScratchRef = ballScratch; // kept for symmetry with other scratch state

  // ---------- HUD / menus ----------
  function hidePrompt() {
    if (promptEl) { promptEl.classList.remove('is-visible'); promptEl.hidden = true; }
    if (playBtn) playBtn.disabled = true;
  }
  function showPrompt(def) {
    if (promptEl && promptEl.hidden !== false) {
      if (promptTitle) promptTitle.textContent = 'FROSTHOOPS';
      if (promptLabel) promptLabel.textContent = `${def.court.toUpperCase()} · ${def.difficulty}`;
      promptEl.hidden = false;
      promptEl.classList.add('is-visible');
    }
    if(promptLabel){const label=!prepared?(prepareError?'EQUIPMENT UNAVAILABLE · E TO RETRY':'LOADING FROSTHOOPS…'):`${def.court.toUpperCase()} · ${def.difficulty}`;if(promptLabel.textContent!==label)promptLabel.textContent=label;}
    if (playBtn) playBtn.disabled = !prepared&&!prepareError;
  }

  function setHud(show) {
    if (!hudEl) return;
    hudEl.hidden = !show;
    hudEl.classList.toggle('is-visible', Boolean(show));
  }
  let hudKey = '';
  function updateHud() {
    if (!hudEl || hudEl.hidden) return;
    const t = mode === HOOPS_MODES.CHALLENGE ? Math.max(0, Math.ceil(timeLeft)) : null;
    const key = `${mode}|${score}|${t}|${combo}|${baskets}`;
    if (key === hudKey) return;
    hudKey = key;
    if (hudMode) hudMode.textContent = mode === HOOPS_MODES.CHALLENGE ? 'CHALLENGE · 60S' : 'PRACTICE';
    if (hudScore) hudScore.textContent = mode === HOOPS_MODES.CHALLENGE ? `${score} PTS` : `${baskets} BASKETS`;
    if (hudTime) {
      hudTime.textContent = t === null ? '∞' : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
      hudTime.classList.toggle('is-low', t !== null && t <= 10);
    }
    if (hudCombo) {
      hudCombo.textContent = mode === HOOPS_MODES.CHALLENGE && combo > 1 ? `COMBO ×${combo}` : '';
    }
  }
  let feedbackTimer = null;
  function showFeedback(text, good) {
    if (!hudFeedback) return;
    hudFeedback.textContent = text;
    hudFeedback.classList.toggle('is-good', Boolean(good));
    hudFeedback.classList.toggle('is-bad', !good && text !== '');
    hudFeedback.classList.add('is-visible');
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => hudFeedback?.classList.remove('is-visible'), 1400);
  }

  function setPower(show, fraction) {
    if (!powerEl) return;
    powerEl.hidden = !show;
    powerEl.classList.toggle('is-visible', Boolean(show));
    if (show && powerFill) {
      powerFill.style.width = `${Math.round(clamp01(fraction) * 100)}%`;
    }
  }

  function showMenu(def) {
    if (!menuEl) return;
    if (menuTitle) menuTitle.textContent = `${def.court.toUpperCase()} · ${def.difficulty}`;
    const best = records.best[def.id];
    if (menuBest) menuBest.textContent = best ? `PERSONAL BEST · ${best} PTS` : 'NO CHALLENGE RECORD YET';
    menuEl.hidden = false;
    menuEl.classList.add('is-visible');
  }
  function hideMenu() {
    if (!menuEl) return;
    menuEl.classList.remove('is-visible');
    menuEl.hidden = true;
  }

  function showResults() {
    if (!resultsEl) return;
    const def = court?.def;
    const prevBest = records.best[def.id] || 0;
    const isRecord = mode === HOOPS_MODES.CHALLENGE && score > prevBest;
    if (resScore) resScore.textContent = mode === HOOPS_MODES.CHALLENGE ? `${score} PTS` : `${baskets} BASKETS`;
    if (resDetail) {
      resDetail.textContent = mode === HOOPS_MODES.CHALLENGE
        ? `${baskets} BASKETS · ${threeMade} LONG · BEST COMBO ×${maxCombo}`
        : `SESSION BASKETS · BEST COMBO ×${maxCombo}`;
    }
    if (resBest) {
      resBest.textContent = isRecord ? 'NEW PERSONAL BEST!' : `PERSONAL BEST · ${Math.max(prevBest, score)} PTS`;
      resBest.classList.toggle('is-record', isRecord);
    }
    resultsEl.hidden = false;
    resultsEl.classList.add('is-visible');
  }
  function hideResults() {
    if (!resultsEl) return;
    resultsEl.classList.remove('is-visible');
    resultsEl.hidden = true;
  }

  // ---------- trajectory preview ----------
  // The dotted arc is the exact assisted shot the ball will fly (same launch
  // values, same fixed-step integrator). It is coloured by the simulated
  // outcome: green when the prediction scores, white when it misses. Nothing
  // is forced — the colour only reports what the physics just computed.
  function updatePreviewGeometry() {
    if (!preview || !previewPositions) return;
    if (!aim.active || !world) { preview.group.visible = false; return; }
    releasePoint(ballScratch);
    const start = ballScratch;
    // 1/60 s spacing at the preview resolution keeps the net descent smooth.
    const result = previewTrajectory(
      launchValues(start), world, courtY, PREVIEW_SAMPLES, 1 / 60,
    );
    previewResult.points = result.points;
    previewResult.count = result.count;
    previewResult.scored = result.scored;
    previewResult.scoredIndex = result.scoredIndex;
    const n = Math.min(result.count, PREVIEW_SAMPLES + 1);
    // Sub-sample the arc evenly so dot spacing stays readable on long shots.
    const maxDots = qualityName() === 'low' ? 34 : 48;
    const stride = Math.max(1, Math.ceil(n / maxDots));
    let out = 0;
    for (let i = 0; i < n; i += stride) {
      previewPositions[out * 3] = result.points[i * 3];
      previewPositions[out * 3 + 1] = result.points[i * 3 + 1] + 0.04;
      previewPositions[out * 3 + 2] = result.points[i * 3 + 2];
      out++;
    }
    // Always finish on the last simulated sample (through the net / on the floor).
    if (n > 0 && (n - 1) % stride !== 0) {
      const i = n - 1;
      previewPositions[out * 3] = result.points[i * 3];
      previewPositions[out * 3 + 1] = result.points[i * 3 + 1] + 0.04;
      previewPositions[out * 3 + 2] = result.points[i * 3 + 2];
      out++;
    }
    preview.lineGeo.setDrawRange(0, out);
    preview.lineGeo.attributes.position.needsUpdate = true;
    preview.lineGeo.computeBoundingSphere();
    const hex = result.scored ? HOOPS_COLORS.valid : 0xffffff;
    preview.lineMat.color.setHex(hex);
    preview.dotsMat.color.setHex(hex);
    preview.lineMat.opacity = result.scored ? 0.7 : 0.6;
    preview.group.visible = true;
  }

  // ---------- aim input ----------
  function dragSpanPx() {
    const w = globalThis.innerWidth || doc?.documentElement?.clientWidth || 800;
    const h = globalThis.innerHeight || doc?.documentElement?.clientHeight || 600;
    return Math.max(200, Math.min(w, h) * 0.72);
  }

  function beginAim() {
    if (state !== HOOPS_STATES.READY || !court || expired) return;
    const p = P();
    if (!p) return;
    state = HOOPS_STATES.AIMING;
    audio.unlock();
    const dx = court.def.x - p.state.position.x, dz = court.def.z - p.state.position.z;
    const baseYaw = Math.atan2(dx, dz);
    aim.yaw = baseYaw; aim.speed = HOOPS_SHOT.speedMin; aim.loft = HOOPS_SHOT.loftMin;
    aim.power = 0; aim.steer = 0; aim.active = true;
    drag = { id: null, sx: 0, sy: 0, span: dragSpanPx(), baseYaw };
    setPower(true, 0);
    updatePreviewGeometry();
  }

  function applyDrag(dxPx, dyPx) {
    if (!drag || !court) return;
    const r = aimFromDrag(dxPx, dyPx, drag.span, drag.baseYaw);
    aim.yaw = r.yaw; aim.speed = r.speed; aim.loft = r.loft;
    aim.power = r.power; aim.steer = r.steer;
    setPower(true, r.power);
    if (pose) pose.setAimPower(r.power);
    updatePreviewGeometry();
  }

  function cancelAim() {
    if (state !== HOOPS_STATES.AIMING) return;
    aim.active = false;
    const pointerId = drag?.id;
    drag = null;
    if (pointerId != null) { try { canvas.releasePointerCapture?.(pointerId); } catch {} }
    if (preview) preview.group.visible = false;
    setPower(false, 0);
    if (pose) pose.setAimPower(0);
    state = HOOPS_STATES.READY;
  }

  function shoot() {
    if (state !== HOOPS_STATES.AIMING || !court || !world) return;
    state = HOOPS_STATES.THROWING;
    seq.throwT = 0;
    seq.released = false;
    seq.jumped = false;
    seq.swished = false;
    seq.judged = false;
    seq.releaseDistance = 0;
    // Freeze the launch point NOW, while the on-screen preview still matches
    // it, and glide the held ball to it during the windup.
    seq.releasePos = releasePoint({ x: 0, y: 0, z: 0 });
    audio.release();
    // The launch happens at the release pose moment with the last aim values.
  }

  // The launch point IS the held ball: the preview and the real shot both
  // start where the ball visibly is, so there is never a snap or teleport at
  // release.
  function releasePoint(out) { return heldBallWorld(out); }

  // Canonical launch values: raw aim blended toward the make solution for the
  // court's assist. Both the preview and releaseBall call this, so the arc
  // shown is exactly the arc flown.
  function launchValues(from) {
    return assistLaunch(
      { x: from.x, y: from.y, z: from.z, yaw: aim.yaw, speed: aim.speed, loft: aim.loft },
      world.rim, court?.def?.assist || 0,
    );
  }

  function releaseBall() {
    const p = P();
    if (!p || !court) return;
    const start = seq.releasePos || releasePoint(ballScratch);
    physicsAccumulator = 0;
    if (!ball) ball = createBallState(start);
    launchBall(ball, launchValues(start));
    seq.releaseDistance = shotDistance(ball, world.rim);
    seq.releasePos = null;
    ballHold = false;
    aim.active = false;
    if (preview) preview.group.visible = false;
    setPower(false, 0);
    if (pose) { pose.setAimPower(0); pose.setWeight('aim', 0); }
  }

  // ---------- session lifecycle ----------
  function beginSession(def) {
    const p = P();
    if (!p || !prepared || disposed || busy) return false;
    if (vehicleOccupied()) return false;
    audio.unlock();
    court = hoops.find(h => h.def.id === def.id);
    if (!court) return false;
    audio.confirm();
    world = court.world;
    courtY = court.groundY;
    busy = true;
    state = HOOPS_STATES.APPROACH;
    mode = null; score = 0; combo = 0; maxCombo = 0; baskets = 0; threeMade = 0;
    timeLeft = 0; timerRunning = false; expired = false; buzzed = false;
    lastTickSecond = -1;
    ball = null; ballHold = false;
    recoveryLerp.active = false;
    seq = {
      t: 0, throwT: 0, released: false, resultT: 0,
      savedCamera: { yaw: p.cam.yaw, pitch: p.cam.pitch, distance: p.cam.distance, fov: camera.fov },
      approach: null, camOff: { x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0 },
      heldFrom: { x: 0, y: 0, z: 0 },
    };
    syncCamRigToCamera();
    const pp = p.state.position;
    seq.camOff.x = camera.position.x - pp.x;
    seq.camOff.y = camera.position.y - pp.y;
    seq.camOff.z = camera.position.z - pp.z;
    seq.camOff.lx = _v3.x * 8; seq.camOff.ly = _v3.y * 8; seq.camOff.lz = _v3.z * 8;

    hidePrompt(); hideMenu(); hideResults();
    if (preview) preview.group.visible = false;
    setPower(false, 0);

    p.setScripted(true);
    if (pose) pose.reset();
    if (ballMesh) ballMesh.visible = false;

    const spot = shotSpotFor(def);
    seq.approach = { x: spot.x, z: spot.z, yaw: spot.yaw };
    if (!discovered.has(def.id)) {
      discovered.add(def.id);
      audio.discover();
    }
    root?.classList.add('state-hoops');
    onBusyChange(true);
    return true;
  }

  function chooseMode(m) {
    if (state !== HOOPS_STATES.MENU || !court) return;
    mode = m;
    hideMenu();
    score = 0; combo = 0; maxCombo = 0; baskets = 0; threeMade = 0;
    expired = false; buzzed = false;
    if (m === HOOPS_MODES.CHALLENGE) {
      timeLeft = HOOPS_RULES.challengeSeconds;
      timerRunning = true;
    } else {
      timeLeft = 0;
      timerRunning = false;
    }
    hudKey = '';
    setHud(true);
    state = HOOPS_STATES.RECOVERY;
    ballHold = false;
    const p = P();
    seq.pickup = true; seq.recoveryT = 0;
    seq.recoveryFrom = { x: p.state.position.x + Math.sin(p.state.facing)*0.5, y: courtY + HOOPS_BALL.radius, z: p.state.position.z + Math.cos(p.state.facing)*0.5 };
    if (ballMesh) { ballMesh.visible = true; ballMesh.position.set(seq.recoveryFrom.x, seq.recoveryFrom.y, seq.recoveryFrom.z); }
    audio.unlock();
    if (p) p.playClip('crouch', { timeScale: 1 });
  }

  function finishSessionRecords() {
    if (mode !== HOOPS_MODES.CHALLENGE) return { record: false };
    const def = court.def;
    const prev = records.best[def.id] || 0;
    const record = score > prev;
    if (record) records.best[def.id] = score;
    records.stats.games += 1;
    records.stats.baskets += baskets;
    records.stats.bestCombo = Math.max(records.stats.bestCombo, maxCombo);
    saveRecords(records);
    return { record };
  }

  function exitSession({ cancelled = false } = {}) {
    const p = P();
    // Released shots always resolve; exit just stops new input and restores.
    cancelAim();
    hideMenu(); hideResults(); setHud(false); setPower(false, 0);
    if (preview) preview.group.visible = false;
    if (ballMesh) ballMesh.visible = false;
    ball = null; ballHold = false;
    recoveryLerp.active = false;
    if (pose) pose.reset();
    if (cancelBtn) cancelBtn.hidden = true;
    if (exitBtn) exitBtn.hidden = true;
    if (distanceControls) distanceControls.hidden = true;
    buttonKey = '';
    if (drag?.id != null) { try { canvas.releasePointerCapture?.(drag.id); } catch {} }
    if (feedbackTimer) clearTimeout(feedbackTimer);
    hudFeedback?.classList.remove('is-visible');
    if (p?.scripted) {
      // Hand control back where the player stands; camera eases from here.
      const pos = p.state.position;
      p.cam.yaw = seq?.savedCamera?.yaw ?? p.state.facing + Math.PI;
      p.cam.pitch = seq?.savedCamera?.pitch ?? 0.22;
      p.cam.distance = seq?.savedCamera?.distance ?? 5;
      p.cam.current.x = camera.position.x; p.cam.current.y = camera.position.y; p.cam.current.z = camera.position.z;
      p.cam.target.x = pos.x; p.cam.target.y = pos.y + 1.2; p.cam.target.z = pos.z;
      p.object.position.set(pos.x, pos.y, pos.z);
      p.object.rotation.set(0, p.state.facing, 0, 'YXZ');
      p.setScripted(false);
    }
    camera.fov = seq?.savedCamera?.fov ?? HOOPS_CAMERA.fov.walk;
    camera.updateProjectionMatrix();
    camRig.fov = HOOPS_CAMERA.fov.walk;
    busy = false;
    state = HOOPS_STATES.IDLE;
    if (cancelled && court) {
      // Cancelled challenge: no records, no partial saves. Practice never saves.
    }
    court = null; world = null; seq = null; drag = null; mode = null;
    root?.classList.remove('state-hoops');
    onBusyChange(false);
  }

  function finishChallenge() {
    if (state === HOOPS_STATES.FINISHED) return;
    timerRunning = false;
    ballHold = false;
    if (ballMesh) ballMesh.visible = false;
    if (pose) { pose.setWeight('hold', 0); pose.setWeight('aim', 0); }
    const { record } = finishSessionRecords();
    state = HOOPS_STATES.FINISHED;
    showResults();
    if (!seq.rewarded) {
      seq.rewarded = true;
      doc?.dispatchEvent?.(new CustomEvent('lofiverse:hoops-complete', { detail: { courtId: court.def.id, baskets, score, runId:seq.rewardId } }));
    }
    if (resBest && record) { resBest.textContent = 'NEW PERSONAL BEST!'; resBest.classList.add('is-record'); }
    audio.complete();
    if (record) fx?.recordBurst(court.def.x, rimY() + 0.5, court.def.z);
    const p = P();
    if (p) p.playClip('idle', { timeScale: 1 });
  }

  // ---------- scoring ----------
  function onScore(dist) {
    baskets++;
    if (court.net) court.net.kick = time;
    const isThree = dist >= court.def.threeDistance;
    const points = isThree ? HOOPS_RULES.longPoints : HOOPS_RULES.basketPoints;
    if (isThree) threeMade++;
    if (mode === HOOPS_MODES.CHALLENGE) {
      combo++;
      maxCombo = Math.max(maxCombo, combo);
      const bonus = Math.min(HOOPS_RULES.comboMaxBonus, (combo - 1) * HOOPS_RULES.comboStepBonus);
      score += points + bonus;
      audio.score();
      if (combo > 1) audio.combo(combo);
      showFeedback(isThree ? `SWISH! +${points + bonus} · 3PT${combo > 1 ? ` · COMBO ×${combo}` : ''}` : `BUCKET! +${points + bonus}${combo > 1 ? ` · COMBO ×${combo}` : ''}`, true);
    } else {
      audio.score();
      showFeedback(isThree ? 'SWISH! 3PT' : 'BUCKET!', true);
    }
    fx?.scoreBurst(world.rim.x, world.rim.y + 0.6, world.rim.z);
  }

  function onMiss(reason) {
    if (mode === HOOPS_MODES.CHALLENGE && HOOPS_RULES.missResetsCombo) combo = 0;
    showFeedback(reason === 'cancel' ? '' : 'MISS', false);
  }

  // ---------- per-state steps ----------
  function followCamWithOffset(dt, ease) {
    const p = P();
    if (!p) return;
    const pp = p.state.position;
    moveCamera(dt,
      pp.x + seq.camOff.x, cameraSafeY(pp.x + seq.camOff.x, pp.z + seq.camOff.z, pp.y + seq.camOff.y), pp.z + seq.camOff.z,
      pp.x + seq.camOff.lx, pp.y + seq.camOff.ly, pp.z + seq.camOff.lz,
      ease, HOOPS_CAMERA.fov.walk, 4);
  }

  function stepApproach(dt) {
    seq.t += dt;
    const p = P();
    const pos = p.state.position;
    const target = seq.approach;
    const dx = target.x - pos.x, dz = target.z - pos.z;
    const d = Math.hypot(dx, dz);
    const speed = 3.4;
    if (seq.t > HOOPS_TIMING.approach.maxTime) { exitSession({ cancelled: true }); return; }
    if (d > HOOPS_TIMING.approach.stopDistance) {
      const step = Math.min(speed * dt, d);
      pos.x += (dx / d) * step;
      pos.z += (dz / d) * step;
      pos.y = heightAt(pos.x, pos.z);
      if (!Number.isFinite(pos.y)) pos.y = court.groundY;
      p.state.facing = turnToward(p.state.facing, Math.atan2(dx, dz), dt, 12);
      p.playClip('walk', { timeScale: 0.98 });
    } else {
      // Square up to the rim.
      const rx = court.def.x - pos.x, rz = court.def.z - pos.z;
      p.state.facing = turnToward(p.state.facing, Math.atan2(rx, rz), dt, 12);
      p.playClip('idle', { timeScale: 1 });
      if (seq.t > 0.35 || Math.abs(rx) + Math.abs(rz) < 0.2) {
        state = HOOPS_STATES.MENU;
        seq.t = 0;
        showMenu(court.def);
      }
    }
    followCamWithOffset(dt, 9);
  }

  function menuCamera(dt) {
    const p = P();
    const pos = p.state.position;
    const C = HOOPS_CAMERA.menu;
    const backX = -Math.sin(p.state.facing), backZ = -Math.cos(p.state.facing);
    moveCamera(dt,
      pos.x + backX * C.back, cameraSafeY(pos.x + backX * C.back, pos.z + backZ * C.back, pos.y + C.height), pos.z + backZ * C.back,
      (pos.x + court.def.x) / 2, courtY + 2.4, (pos.z + court.def.z) / 2,
      C.ease, HOOPS_CAMERA.fov.menu, 3.5);
  }

  function readyCamera(dt) {
    const p = P();
    const pos = p.state.position;
    const C = HOOPS_CAMERA.aim;
    const backX = -Math.sin(p.state.facing), backZ = -Math.cos(p.state.facing);
    // Shoulder offset reveals the held ball and separates the arc from the rim.
    const px = pos.x + backX * C.back + Math.cos(p.state.facing)*1.05;
    const pz = pos.z + backZ * C.back - Math.sin(p.state.facing)*1.05;
    moveCamera(dt,
      px, cameraSafeY(px, pz, pos.y + C.height), pz,
      lerp(pos.x, court.def.x, 0.55), lerp(pos.y + 1.4, rimY(), 0.45), lerp(pos.z, court.def.z, 0.55),
      C.ease, HOOPS_CAMERA.fov.aim, 3.5);
  }

  function stepReady(dt) {
    const p = P();
    if (seq.reposition) {
      const pos = p.state.position, target = seq.reposition;
      const d = Math.hypot(target.x-pos.x, target.z-pos.z);
      const k = d > 0 ? Math.min(1, dt*2/d) : 1;
      pos.x = lerp(pos.x,target.x,k); pos.z = lerp(pos.z,target.z,k);
      if (d < 0.02) seq.reposition = null;
    }
    const rx = court.def.x - p.state.position.x, rz = court.def.z - p.state.position.z;
    if (distanceEl) distanceEl.textContent = `${Math.hypot(rx,rz).toFixed(1)} m`;
    p.state.facing = turnToward(p.state.facing, Math.atan2(rx, rz), dt, 6);
    if (pose) {
      pose.setWeight('hold', Math.min(1, pose.getWeight('hold') + dt * 3));
      pose.setWeight('aim', Math.max(0, pose.getWeight('aim') - dt * 3));
    }
    p.playClip('idle', { timeScale: 1 });
    readyCamera(dt);
  }

  function stepAiming(dt) {
    const p = P();
    // Face where the shot will go (aim.yaw is the shot direction).
    p.state.facing = turnToward(p.state.facing, aim.yaw, dt, 8);
    if (pose) {
      pose.setWeight('hold', Math.max(0, pose.getWeight('hold') - dt * 4));
      pose.setWeight('aim', Math.min(1, pose.getWeight('aim') + dt * 5));
    }
    p.playClip('crouch', { timeScale: 0.8 });
    readyCamera(dt);
    if (preview?.group?.visible) {
      preview.dotsMat.size = previewResult.scored ? 0.14 : 0.115;
    }
  }

  function stepThrowing(dt) {
    seq.throwT += dt;
    const p = P();
    const frac = clamp01(seq.throwT / HOOPS_TIMING.throwing);
    if (pose) {
      if (frac < HOOPS_TIMING.releaseAt) {
        pose.setWeight('aim', 1);
        pose.setAimPower(Math.min(1, 0.7 + frac));
      } else {
        pose.setWeight('aim', Math.max(0, 1 - (frac - HOOPS_TIMING.releaseAt) * 6));
        pose.setWeight('release', Math.min(1, (frac - HOOPS_TIMING.releaseAt) * 8));
      }
    }
    if (frac < 0.45) {
      p.playClip('crouch', { timeScale: 1.4 });
    } else if (!seq.jumped) {
      seq.jumped = true;
      p.playClip('jump', { timeScale: 1.15 });
    }
    if (!seq.released && frac >= HOOPS_TIMING.releaseAt) {
      seq.released = true;
      releaseBall();
    }
    readyCamera(dt);
    if (frac >= 1) {
      state = HOOPS_STATES.FLIGHT;
      seq.flightT = 0;
      seq.jumped = false;
      if (pose) {
        // Follow-through, then release weight fades in the flight step.
        pose.setWeight('release', 0.9);
      }
    }
  }

  function flightCamera(dt) {
    const p = P();
    const C = HOOPS_CAMERA.flight;
    const pos = p.state.position;
    const backX = -Math.sin(p.state.facing), backZ = -Math.cos(p.state.facing);
    // Subtle shot following: the look target eases toward the ball.
    const lookX = lerp(pos.x, ball ? ball.px : pos.x, C.follow);
    const lookZ = lerp(pos.z, ball ? ball.pz : pos.z, C.follow);
    const lookY = ball ? lerp(pos.y + 1.4, ball.py, C.follow * 0.6) : pos.y + 1.4;
    moveCamera(dt,
      pos.x + backX * C.back, cameraSafeY(pos.x + backX * C.back, pos.z + backZ * C.back, pos.y + C.height), pos.z + backZ * C.back,
      lookX, lookY, lookZ, C.ease, HOOPS_CAMERA.fov.flight, 4);
  }

  function stepFlight(dt) {
    seq.flightT += dt;
    const p = P();
    if (pose) pose.setWeight('release', Math.max(0, pose.getWeight('release') - dt * 1.2));
    if (p.state.grounded) p.playClip('idle', { timeScale: 1 });

    physicsAccumulator += dt;
    let contact = false;
    while (physicsAccumulator + 1e-9 >= HOOPS_PHYSICS.fixedStep) {
      stepBall(ball, HOOPS_PHYSICS.fixedStep, world, courtY);
      contact ||= ball.contactFlag;
      physicsAccumulator -= HOOPS_PHYSICS.fixedStep;
    }
    ball.contactFlag = contact;
    ballMesh.visible = true;
    ballMesh.position.set(ball.px, ball.py, ball.pz);
    ballMesh.rotation.set(ball.spinX, ball.spinY, ball.spinZ, 'YXZ');

    // Contact audio.
    if (ball.contactFlag) {
      const s = clamp01(ball.lastContactSpeed / 8);
      if (ball.lastContact === 'rim') audio.rim(0.4 + s * 0.6);
      else if (ball.lastContact === 'board') audio.board(0.4 + s * 0.6);
      else if (ball.lastContact === 'ground') { audio.bounce(0.3 + s * 0.7); fx?.snowPuff(ball.px, courtY + 0.05, ball.pz, 0.5 + s); }
    }
    if (ball.inNet && !seq.swished) {
      seq.swished = true;
      audio.swish();
    }

    // Scoring: exactly once per flight, judged from the release distance.
    if (ball.scored && !seq.judged) {
      seq.judged = true;
      onScore(seq.releaseDistance);
    }

    // Timer expiry mid-flight: released shots always resolve (handled by the
    // normal flight -> result -> finished flow); no new shots can begin.

    flightCamera(dt);

    // Recovery conditions.
    const reason = expired && (seq.afterBuzz || 0) >= HOOPS_RULES.resolveAfterBuzz ? 'buzzer' : recoveryReason(ball, world, courtY);
    if (reason) {
      seq.lastMiss = !ball.scored;
      state = HOOPS_STATES.RESULT;
      seq.resultT = 0;
      seq.recoveryFrom = { x: ball.px, y: ball.py, z: ball.pz };
      if (!ball.scored) onMiss(reason);
      ballMesh.visible = false;
    }
  }

  function stepResult(dt) {
    seq.resultT += dt;
    const p = P();
    const rx = court.def.x - p.state.position.x, rz = court.def.z - p.state.position.z;
    p.state.facing = turnToward(p.state.facing, Math.atan2(rx, rz), dt, 5);
    if (seq.lastMiss) {
      if (pose) pose.setWeight('reaction', Math.min(1, pose.getWeight('reaction') + dt * 4));
      p.playClip('idle', { timeScale: 1 });
    }
    readyCamera(dt);
    if (seq.resultT >= HOOPS_TIMING.resultPause) {
      if (pose) pose.setWeight('reaction', 0);
      if (expired || (mode === HOOPS_MODES.CHALLENGE && timeLeft <= 0)) {
        finishChallenge();
        return;
      }
      state = HOOPS_STATES.RECOVERY;
      seq.recoveryT = 0;
    }
  }

  function stepRecovery(dt) {
    seq.recoveryT += dt;
    const p = P();
    const frac = clamp01(seq.recoveryT / HOOPS_TIMING.recovery);
    const s = smooth(frac);
    heldBallWorld(ballScratch);
    ballMesh.visible = true;
    ballMesh.position.set(
      lerp(seq.recoveryFrom.x, ballScratch.x, s),
      lerp(seq.recoveryFrom.y, ballScratch.y, s) + Math.sin(Math.PI * s) * 0.35,
      lerp(seq.recoveryFrom.z, ballScratch.z, s),
    );
    if (pose) {
      pose.setWeight('hold', Math.min(1, pose.getWeight('hold') + dt * 3));
    }
    p.playClip(seq.pickup && frac < 0.6 ? 'crouch' : 'idle', { timeScale: 1 });
    readyCamera(dt);
    if (frac >= 1) {
      seq.pickup = false;
      ball = null;
      ballHold = true;
      ballMesh.visible = true;
      if (mode === HOOPS_MODES.CHALLENGE && timerRunning) {
        state = HOOPS_STATES.READY;
      } else if (mode === HOOPS_MODES.CHALLENGE) {
        finishChallenge();
      } else {
        state = HOOPS_STATES.READY;
      }
    }
  }

  function stepFinished(dt) {
    const p = P();
    const rx = court.def.x - p.state.position.x, rz = court.def.z - p.state.position.z;
    p.state.facing = turnToward(p.state.facing, Math.atan2(rx, rz), dt, 4);
    if (pose) {
      pose.setWeight('celebrate', score > 0 ? Math.min(1, pose.getWeight('celebrate') + dt * 3) : 0);
    }
    p.playClip('idle', { timeScale: 1 });
    menuCamera(dt);
  }

  function stepSequence(dt, clockDt = dt) {
    const p = P();
    if (!p) { exitSession({ cancelled: true }); return; }
    if (expired && state === HOOPS_STATES.FLIGHT) seq.afterBuzz = (seq.afterBuzz || 0) + clockDt;
    switch (state) {
      case HOOPS_STATES.APPROACH: stepApproach(dt); break;
      case HOOPS_STATES.MENU: menuCamera(dt); break;
      case HOOPS_STATES.READY: stepReady(dt); break;
      case HOOPS_STATES.AIMING: stepAiming(dt); break;
      case HOOPS_STATES.THROWING: stepThrowing(dt); break;
      case HOOPS_STATES.FLIGHT: stepFlight(dt); break;
      case HOOPS_STATES.RESULT: stepResult(dt); break;
      case HOOPS_STATES.RECOVERY: stepRecovery(dt); break;
      case HOOPS_STATES.FINISHED: stepFinished(dt); break;
      default: break;
    }
    if (!busy || !seq) return;
    // Advance LOFI's mixer while the controller is scripted, then poses.
    pose?.clear();
    p.update(dt, {});
    if (pose) pose.update(time);
    // Held ball visual follows the pose anchor; during the windup it glides
    // from the live anchor to the frozen release point so the launch is
    // seamless (no snap, no disappearing ball).
    if (ballHold && ballMesh?.visible) {
      heldBallWorld(ballScratch);
      let bx = ballScratch.x, by = ballScratch.y, bz = ballScratch.z;
      if (state === HOOPS_STATES.THROWING && !seq.released && seq.releasePos) {
        const f = smooth(clamp01(seq.throwT / (HOOPS_TIMING.throwing * HOOPS_TIMING.releaseAt)));
        bx = lerp(bx, seq.releasePos.x, f); by = lerp(by, seq.releasePos.y, f); bz = lerp(bz, seq.releasePos.z, f);
      }
      ballMesh.position.set(bx, by, bz);
      const yaw = p.state.facing;
      ballMesh.rotation.set(0, yaw, 0, 'YXZ');
    }
    // Challenge clock.
    if (mode === HOOPS_MODES.CHALLENGE && timerRunning) {
      const before = timeLeft;
      timeLeft = Math.max(0, timeLeft - clockDt);
      const second = Math.ceil(timeLeft);
      if (second !== lastTickSecond) {
        lastTickSecond = second;
        if (second <= 5 && second > 0) audio.tick();
      }
      if (timeLeft <= 0 && before > 0) {
        timerRunning = false;
        expired = true;
        audio.buzzer();
        buzzed = true;
        if (state === HOOPS_STATES.AIMING) cancelAim();
        if (state === HOOPS_STATES.READY || state === HOOPS_STATES.MENU || (state === HOOPS_STATES.THROWING && !seq.released)) {
          finishChallenge();
        }
      }
    }
    // Idle-session fail-safe.
    seq.idle = (seq.idle || 0) + (state === HOOPS_STATES.READY ? dt : 0);
    if (state !== HOOPS_STATES.READY) seq.idle = 0;
    if (seq.idle > HOOPS_LIMITS.aimTimeout) exitSession({ cancelled: true });
  }

  // Permanent descriptors/map markers, lazily built scene instances. Geometry
  // and PBR textures stay in the shared cache. All three courts remain attached
  // and visible; Three.js frustum culling handles off-screen draws.
  function updateCourtStreaming() {
    for (const h of hoops) {
      if (h.root) {
        h.detached = false;
        if (!h.root.parent) scene.add(h.root);
        h.root.visible = true;
      }
      const surface = courtParts.find(p => p.court.id === h.def.id)?.mesh;
      const skirt = skirtParts.find(p => p.court.id === h.def.id)?.mesh;
      if (surface) surface.visible = true;
      if (skirt) skirt.visible = true;
      if (h.net) {
        const t = time-h.net.kick, moving = t >= 0 && t < 1.4;
        h.net.mesh.visible = moving;
        if (moving) {
          const positions = h.net.geometry.attributes.position;
          const sway = Math.sin(t*19)*Math.exp(-t*3)*0.10;
          for (let i=0; i<12; i++) {
            const a = i*Math.PI/6;
            positions.setXYZ(i*2, Math.cos(a)*0.30, 0, Math.sin(a)*0.30);
            positions.setXYZ(i*2+1, Math.cos(a+0.25)*0.21+sway, -0.42+Math.abs(sway)*0.5, Math.sin(a+0.25)*0.21);
          }
          positions.needsUpdate = true;
          h.net.geometry.computeBoundingSphere();
        }
      }
    }
  }

  // ---------- non-busy frame ----------
  function updateNonBusy(dt) {
    const p = P();
    if (!p) { hidePrompt(); return; }
    const blocked = Boolean(getMapOpen()) || Boolean(p.scripted) || vehicleOccupied();
    const near = blocked ? null : nearestCourt(HOOPS_LIMITS.interactRange);
    if (near) showPrompt(near.court);
    else hidePrompt();
  }

  function update(dtRaw) {
    if (disposed || !active) return;
    if(!prepared){
      initialize();
      const blocked=getMapOpen()||P()?.scripted||vehicleOccupied();
      if(!blocked&&nearestCourt(180))requestPreparation();
      const near=!blocked&&nearestCourt(HOOPS_LIMITS.interactRange);
      if(near)showPrompt(near.court);else hidePrompt();
      return;
    }
    // Never let a vehicle drive and a FrostHoops session run at the same time.
    if (busy && vehicleOccupied()) exitSession({ cancelled: true });
    // Caller suspends updates on visibility/orientation loss. Do not slow the
    // 60-second challenge on ordinary long frames; bound catch-up to 250 ms.
    const dt = Math.min(Math.max(dtRaw || 0, 0), 0.25);
    if (!syntheticStep) {
      lastFrameMs = Math.max(0, dtRaw || 0) * 1000;
      performanceSamples.push(lastFrameMs);
      if (performanceSamples.length > 180) performanceSamples.shift();
    }
    time += dt;
    pumpAutoDrag();
    updateCourtStreaming();
    // Phase 6: distant idle courts pause their cosmetic particle updates.
    if (fx && (busy || nearestCourt(250))) fx.update(dt);
    if (busy) {
      syncSessionButtons();
      stepSequence(dt, Math.max(0, dtRaw || 0));
      updateHud();
    } else {
      updateNonBusy(dt);
    }
  }

  // Touch/desktop cancel + exit buttons: cancel only while aiming, exit while
  // an active session can still be left cleanly.
  let buttonKey = '';
  function syncSessionButtons() {
    const key = `${state}|${drag ? 1 : 0}`;
    if (key === buttonKey) return;
    buttonKey = key;
    const aiming = state === HOOPS_STATES.AIMING;
    if (distanceControls) distanceControls.hidden = state !== HOOPS_STATES.READY;
    const live = state === HOOPS_STATES.READY || state === HOOPS_STATES.AIMING
      || state === HOOPS_STATES.FLIGHT || state === HOOPS_STATES.RESULT
      || state === HOOPS_STATES.RECOVERY;
    if (cancelBtn) cancelBtn.hidden = !aiming;
    if (exitBtn) exitBtn.hidden = !live;
  }

  // ---------- interaction ----------
  // Test-only auto-drag driver (armed by the playtest harness via a DEV-only
  // URL flag). Plays a list of pointer gestures through the REAL canvas
  // handlers so a harness can reproduce drags: a full gesture is
  // {sx,sy,dx,dy,steps,hold,every,release}; extra kinds are {moves:[[x,y]...]}
  // (absolute pointermove while AIMING) and {up:true} (release). Normal play
  // never arms it.
  let autoDrag = null;
  let autoDragQueue = null;
  let parkedDrag = null;
  function firePointer(type, x, y, pointerType) {
    const PE = globalThis.PointerEvent;
    if (!PE || !canvas) return false;
    canvas.dispatchEvent(new PE(type, {
      bubbles: true, cancelable: true, composed: true,
      pointerId: 7, pointerType, isPrimary: true,
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' ? 0 : 1,
      clientX: x, clientY: y,
    }));
    return true;
  }
  function armAutoDrag(cfg = {}) {
    autoDragQueue = Array.isArray(cfg.gestures) ? cfg.gestures.slice() : [cfg];
    autoDrag = null;
    return true;
  }
  function pumpAutoDrag() {
    if (!autoDrag && autoDragQueue?.length) {
      const g = autoDragQueue[0];
      if (g.up) {                                   // release-only gesture
        const at = parkedDrag || { x: g.x || 0, y: g.y || 0, pointerType: g.pointerType || 'mouse' };
        firePointer('pointerup', at.x, at.y, at.pointerType || 'mouse');
        parkedDrag = null;
        autoDragQueue.shift();
        return;
      }
      if (g.moves) {
        if (state !== HOOPS_STATES.AIMING) return;
        autoDrag = { ...g, idx: 0, t: 0, phase: 'moves' };
      } else {
        if (state !== HOOPS_STATES.READY || !court) return;   // press waits for READY
        autoDrag = { ...g, t: 0, step: 0, phase: 'press' };
      }
    }
    const s = autoDrag;
    if (!s) return;
    if (++s.t < (s.every || 1)) return;
    s.t = 0;
    if (s.phase === 'press') {
      if (state !== HOOPS_STATES.READY || !court) return;
      firePointer('pointerdown', s.sx, s.sy, s.pointerType || 'mouse');
      s.phase = 'drag';
      return;
    }
    if (s.phase === 'drag') {
      if (state !== HOOPS_STATES.AIMING) { autoDrag = null; autoDragQueue?.shift(); return; }
      s.step++;
      const px = s.sx + (s.dx || 0) * s.step / s.steps;
      const py = s.sy + (s.dy || 0) * s.step / s.steps;
      firePointer('pointermove', px, py, s.pointerType || 'mouse');
      parkedDrag = { x: px, y: py, pointerType: s.pointerType || 'mouse' };
      if (s.step >= s.steps) {
        if (s.release === false) {
          parkedDrag = { x: px, y: py, pointerType: s.pointerType || 'mouse' };
        } else {
          firePointer('pointerup', px, py, s.pointerType || 'mouse');
          parkedDrag = null;
        }
        autoDrag = null;
        autoDragQueue?.shift();
      }
      return;
    }
    // phase 'moves': absolute pointermove while AIMING
    if (state !== HOOPS_STATES.AIMING) { autoDrag = null; autoDragQueue?.shift(); return; }
    const [mx, my] = s.moves[s.idx];
    firePointer('pointermove', mx, my, s.pointerType || 'mouse');
    parkedDrag = { x: mx, y: my, pointerType: s.pointerType || 'mouse' };
    if (++s.idx >= s.moves.length) { autoDrag = null; autoDragQueue?.shift(); }
  }

  function interact() {
    if (!active || disposed || busy) return false;
    if (getMapOpen()) return false;
    if (vehicleOccupied()) return false;
    const p = P();
    if (!p || p.scripted) return false;
    const near = nearestCourt(HOOPS_LIMITS.interactRange);
    if (!near) return false;
    if(!prepared){requestPreparation(true);showPrompt(near.court);return true;}
    const def=near.court,radius=Math.max(def.pad.rx,def.pad.rz)*2+4;
    if(W()?.isAreaReady&&!W().isAreaReady(def.x,def.z,radius)){
      W().prefetchArea?.(def.x,def.z);showPrompt(def);
      if(promptLabel)promptLabel.textContent='LOADING SAFE COURT…';return true;
    }
    return beginSession(near.court);
  }

  // ---------- pointer / key input ----------
  function onPointerDown(e) {
    if (!active || disposed || !busy) return;
    if (state !== HOOPS_STATES.READY || getMapOpen()) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    const tgt = e.target;
    if (tgt?.closest?.('button, a, input, #hoops-menu, #hoops-results, #hoops-hud, #hoops-cancel, #hoops-exit, #hoops-play')) return;
    audio.unlock();
    e.preventDefault?.();
    beginAim();
    if (drag) {
      drag.id = e.pointerId;
      drag.sx = e.clientX; drag.sy = e.clientY;
      try { canvas.setPointerCapture?.(e.pointerId); } catch { /* unsupported */ }
    }
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (state !== HOOPS_STATES.AIMING) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    e.preventDefault?.();
    applyDrag(dx, dy);
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    if (e.type === 'pointercancel') { cancelAim(); return; }
    if (state !== HOOPS_STATES.AIMING) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    applyDrag(dx, dy);
    try { canvas.releasePointerCapture?.(e.pointerId); } catch { /* unsupported */ }
    if (Math.hypot(dx, dy) < HOOPS_SHOT.minDragPx || aim.power <= 0.02) { cancelAim(); return; }
    drag = null;
    shoot();
  }

  function onKeyDown(e) {
    if (!active || disposed || !busy) return;
    const code = e.code || e.key;
    if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(code)) {
      e.preventDefault?.(); e.stopPropagation?.();
      if (state === HOOPS_STATES.READY && code !== 'Space') beginAim();
      if (state === HOOPS_STATES.AIMING && drag?.id === null) {
        if (code === 'Space') { if (aim.power > 0.02) { drag = null; shoot(); } }
        else {
          const power = clamp01(aim.power + (code === 'ArrowUp' ? 0.05 : code === 'ArrowDown' ? -0.05 : 0));
          const steer = clamp(aim.steer + (code === 'ArrowRight' ? 0.08 : code === 'ArrowLeft' ? -0.08 : 0), -1, 1);
          applyDrag(steer*drag.span*0.6, -power*drag.span);
        }
      }
      return;
    }
    if (code === 'Escape' || code === 'Esc') {
      e.preventDefault?.();
      e.stopPropagation?.();
      if (state === HOOPS_STATES.AIMING) cancelAim();
      else exitSession({ cancelled: true });
    }
  }

  function bindButton(el, fn) {
    if (!el) return;
    on(el, 'click', e => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      audio.unlock();
      fn(e);
    });
    // Touch: respond on touchstart too so the gesture cannot be lost to the
    // canvas pointer handlers underneath.
    on(el, 'touchstart', e => { e.stopPropagation(); }, { passive: true });
  }

  on(canvas, 'pointerdown', onPointerDown, { passive: false });
  on(canvas, 'pointermove', onPointerMove, { passive: false });
  on(canvas, 'pointerup', onPointerUp);
  on(canvas, 'pointercancel', onPointerUp);
  on(doc, 'keydown', onKeyDown, true);
  bindButton(playBtn, () => interact());
  bindButton(doc?.querySelector?.('#hoops-mode-practice'), () => chooseMode(HOOPS_MODES.PRACTICE));
  bindButton(doc?.querySelector?.('#hoops-mode-challenge'), () => chooseMode(HOOPS_MODES.CHALLENGE));
  bindButton(doc?.querySelector?.('#hoops-mode-exit'), () => exitSession({ cancelled: true }));
  bindButton(doc?.querySelector?.('#hoops-replay'), () => {
    if (state !== HOOPS_STATES.FINISHED) return;
    hideResults();
    seq.rewarded = false;
    seq.rewardId=globalThis.crypto?.randomUUID?.()||`${court.def.id}:${time}:${Date.now()}`;
    if (pose) pose.reset();
    score = 0; combo = 0; maxCombo = 0; baskets = 0; threeMade = 0;
    timeLeft = HOOPS_RULES.challengeSeconds;
    timerRunning = true; expired = false; buzzed = false; lastTickSecond = -1;
    hudKey = '';
    ball = null; ballHold = true;
    if (ballMesh) ballMesh.visible = true;
    state = HOOPS_STATES.READY;
    audio.unlock();
  });
  bindButton(doc?.querySelector?.('#hoops-finish-exit'), () => exitSession({ cancelled: true }));
  function changeDistance(delta) {
    if (state !== HOOPS_STATES.READY || !court) return;
    const pos = P().state.position;
    const current = seq.reposition ? Math.hypot(seq.reposition.x-court.def.x,seq.reposition.z-court.def.z) : Math.hypot(pos.x-court.def.x,pos.z-court.def.z);
    seq.reposition = shotSpotFor(court.def, current+delta);
  }
  bindButton(doc?.querySelector?.('#hoops-closer'), () => changeDistance(-0.5));
  bindButton(doc?.querySelector?.('#hoops-farther'), () => changeDistance(0.5));
  bindButton(cancelBtn, () => cancelAim());
  bindButton(exitBtn, () => exitSession({ cancelled: true }));

  let gestureUnlocked = false;
  const onFirstGesture = () => {
    if (gestureUnlocked) return;
    gestureUnlocked = true;
    audio.unlock();
  };
  on(doc, 'pointerdown', onFirstGesture, true);
  on(doc, 'keydown', onFirstGesture, true);
  const onBlur = () => {
    if (state === HOOPS_STATES.AIMING) cancelAim();
  };
  on(globalThis, 'blur', onBlur);
  on(globalThis, 'resize', onBlur);
  on(canvas, 'lostpointercapture', () => { if (drag) cancelAim(); });
  on(doc, 'visibilitychange', () => { if (doc?.hidden) onBlur(); });

  // ---------- lifecycle ----------
  function setActive(value) {
    const next = Boolean(value);
    if (next === active) return;
    if (!next) {
      if (busy) exitSession({ cancelled: true });
      hidePrompt(); hideMenu(); hideResults();
      setHud(false); setPower(false, 0);
      if (preview) preview.group.visible = false;
      active = false;
      return;
    }
    active = true;
  }

  function setMapOpen(open) {
    if (!open) return;
    if (busy && state === HOOPS_STATES.AIMING) cancelAim();
    hidePrompt();
  }

  function snapshot() {
    return {
      active, prepared, busy, state,loading:Boolean(preparePromise),prepareError,
      courts: HOOPS_COURTS.length,
      court: court?.def?.id || null,
      mode,
      score, combo, maxCombo, baskets,
      timeLeft: mode === HOOPS_MODES.CHALLENGE ? +timeLeft.toFixed(1) : null,
      expired,
      aim: aim.active ? { yaw: +aim.yaw.toFixed(2), speed: +aim.speed.toFixed(1), loft: +aim.loft.toFixed(2), power: +aim.power.toFixed(2) } : null,
      ball: ball ? {
        x: +ball.px.toFixed(2), y: +ball.py.toFixed(2), z: +ball.pz.toFixed(2),
        scored: ball.scored, grounded: ball.grounded, flightTime: +ball.flightTime.toFixed(2),
      } : null,
      ballHeld: ballHold,
      heldBall: ballMesh ? { visible: ballMesh.visible, x: +ballMesh.position.x.toFixed(2), y: +ballMesh.position.y.toFixed(2), z: +ballMesh.position.z.toFixed(2) } : null,
      prompt: Boolean(promptEl && !promptEl.hidden),
      menu: Boolean(menuEl && !menuEl.hidden),
      results: Boolean(resultsEl && !resultsEl.hidden),
      best: { ...records.best },
      pose: pose ? pose.snapshot() : null,
      fov: +camera.fov.toFixed(1),
      streamedCourts: hoops.filter(h => h.root?.parent).map(h => h.def.id),
      preview: preview?.group?.visible ? {
        points: preview.lineGeo.drawRange.count,
        predicted: previewResult.scored,
        color: `#${preview.dotsMat.color.getHexString()}`,
      } : null,
      autoDragArmed: Boolean(autoDragQueue?.length || autoDrag),
      shotDistance: court && P() ? +Math.hypot(P().state.position.x - court.def.x, P().state.position.z - court.def.z).toFixed(2) : null,
      performance: { samples: performanceSamples.length, frameMs: +lastFrameMs.toFixed(1), meanFrameMs: performanceSamples.length ? +(performanceSamples.reduce((a,b)=>a+b,0)/performanceSamples.length).toFixed(1) : 0 },
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (busy) exitSession({ cancelled: true });
    for (const off of offs.splice(0)) { try { off(); } catch { /* noop */ } }
    hidePrompt(); hideMenu(); hideResults();
    setHud(false); setPower(false, 0);
    root?.classList.remove('state-hoops');
    setHoopsCourts([]);
    if (ballMesh) { scene.remove(ballMesh); ballMesh = null; }
    disposeCourts();
    for(const collider of staticColliders.values())W()?.removeCollider?.(collider);staticColliders.clear();
    disposePreview();
    if (fx) { try { fx.dispose(); } catch { /* noop */ } fx = null; }
    try { assets.dispose(); } catch { /* noop */ }
    try { audio.dispose(); } catch { /* noop */ }
    pose = null;
  }

  return {
    initialize,prepare, update, interact, setActive, setMapOpen, snapshot, dispose,
    get active() { return active; },
    get prepared() { return prepared; },
    get busy() { return busy; },
    get state() { return state; },
    get courts() { return hoops.length; },
    // Test-only seams (harmless in production).
    _debug: {
      get ball() { return ball; },
      get world() { return world; },
      get court() { return court?.def || null; },
      step: milliseconds => {
        syntheticStep = true;
        try { for (let ms=0; ms<Math.min(180000,Math.max(0,milliseconds)); ms+=1000/60) update(1/60); }
        finally { syntheticStep = false; }
      },
      startAim: beginAim,
      applyDrag,
      release: () => { if (state === HOOPS_STATES.AIMING) shoot(); },
      armAutoDrag,
      // Test-only: dispatch real pointer events through the live handlers so a
      // harness can reproduce an actual drag (down -> moves -> up).
      drag: ({ sx, sy, dx, dy, steps = 12, release = true, pointerType = 'mouse' } = {}) => {
        const PE = globalThis.PointerEvent;
        if (!PE || !canvas) return null;
        const fire = (type, x, y) => canvas.dispatchEvent(new PE(type, {
          bubbles: true, cancelable: true, composed: true,
          pointerId: 7, pointerType, isPrimary: true,
          button: type === 'pointermove' ? -1 : 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x, clientY: y,
        }));
        fire('pointerdown', sx, sy);
        for (let i = 1; i <= steps; i++) fire('pointermove', sx + dx * i / steps, sy + dy * i / steps);
        if (release) fire('pointerup', sx + dx, sy + dy);
        return { state, aim: { yaw: aim.yaw, speed: aim.speed, loft: aim.loft, power: aim.power, active: aim.active } };
      },
    },
  };
}
