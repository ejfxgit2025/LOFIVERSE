// Phase 04.5B: vehicle system.
//
// Owns the placed vehicles, the driving state machine and the driving input.
// It sits beside the walking controller rather than replacing it: when the player
// is on foot the vehicle layer is idle, and while driving the walking controller
// is suspended and only its transforms are used to seat LOFI.
//
// Entry/exit here are functional state transitions (door opens, player is placed
// in the seat with the vehicle's own interior as reference, camera swaps to the
// chase rig). Polished hand-on-handle animations are the next slice.

import { VEHICLE_PLACEMENTS, typeFor } from './vehicle-config.js';
import { ITEM_PRICES } from '../../player/economy.js';
import { survivalAssets } from '../asset-cache.js';
import { VEHICLE_MEMORY, shouldReleaseVehicleModel, vehicleModelLevel } from './vehicle-memory.js';
import { setVehicleMarkers } from '../navigation/map-data.js';
import { createVehicleBody } from './vehicle-body.js';
import { createChaseCamera } from './chase-camera.js';
import { createTitanArcade } from './titan-arcade.js';
import { HOOPS_VEHICLE_BARRIERS } from '../basketball/hoops-system.js';

const DEG = Math.PI / 180;

export function createVehicleSystem({ THREE, scene, camera, doc = document,
  surfaceY, surfaceKindAt, collidersNear, platformAt, mobile = false,
  addCollider, removeCollider, quality = () => 'high', assetCache = survivalAssets,
  resourceNow = () => performance.now(),canMoveTo=()=>true,brakingScale=()=>1,canUseVehicle=id=>id==='frost' }) {
  // Downloads and shared GPU/decoded-image ownership live in the common cache.
  // Each attached vehicle holds its own lease, so another copy can unload safely.
  const vehicles = [];
  let occupied = null;                 // the vehicle in use
  let chase = null;
  let disposed = false;
  // Phase 04.5: Titan-exclusive arcade shooting controller, created lazily the
  // first time the Titan is streamed in and reused for every later drive.
  let arcade = null;
  let arcadeHooks = null;
  // True while the map / menus / debug camera suspend gameplay HUD & firing.
  let hudSuspended = false;

  function ensureArcade(type) {
    if (arcade || disposed) return arcade;
    const titanType = type || typeFor('titan');
    if (!titanType?.shooting?.enabled) return null;
    arcade = createTitanArcade({
      THREE, scene, camera, doc, surfaceY, collidersNear, quality, type: titanType,
    });
    arcade?.setHooks?.(arcadeHooks);
    return arcade;
  }

  // Driving input, kept in the same shape the walking input uses so a future
  // touch layer only has to write these fields.
  const drive = {
    throttle: 0, brake: 0, steer: 0,
    handbrake: false, fire: false,
  };

  // UI
  const prompt = doc?.querySelector('#vehicle-prompt');
  const promptLabel = doc?.querySelector('#vehicle-prompt-label');
  const promptKey = doc?.querySelector?.('#vehicle-prompt-key') || prompt?.querySelector?.('.vehicle-prompt-key');
  // Compact driving HUD and the mobile ENTER button.
  const hud = doc?.querySelector('#drive-hud');
  const hudSpeed = doc?.querySelector('#drive-speed');
  const hudGear = doc?.querySelector('#drive-gear');
  const hudCamera = doc?.querySelector('#drive-camera');
  const hudCameraLabel = doc?.querySelector('#drive-camera-label');
  const touchEnter = doc?.querySelector('#touch-enter');
  let lastHudSpeed = -1, lastHudGear = '';
  // Framing follows the real viewport, including browser toolbar changes.
  function applyViewport() {
    if (!chase) return;
    const w = doc?.defaultView?.innerWidth || globalThis.innerWidth || 0;
    const h = doc?.defaultView?.innerHeight || globalThis.innerHeight || 0;
    chase.setViewport?.(w, h);
  }
  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('resize', applyViewport);
    globalThis.addEventListener('orientationchange', applyViewport);
  }

  function syncCameraHud() {
    if (!hudCamera) return;
    const preset = chase?.getPreset?.() || { id: 'normal', label: 'Normal' };
    if (hudCameraLabel) hudCameraLabel.textContent = preset.label;
    hudCamera.dataset.view = preset.id;
    const tip = `Camera view: ${preset.label} (V)`;
    hudCamera.setAttribute('aria-label', tip);
    hudCamera.title = tip;
  }

  function changeCameraView() {
    if (!occupied || !chase || hudSuspended) return null;
    const preset = chase.cyclePreset?.() || null;
    if (preset) syncCameraHud();
    return preset;
  }

  function onCameraKeyDown(event) {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const isV = event.code === 'KeyV' || String(event.key || '').toLowerCase() === 'v';
    if (!isV) return;
    const el = event.target;
    const tag = el?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
    if (!occupied || !chase || hudSuspended) return;
    event.preventDefault();
    changeCameraView();
  }

  function onCameraButtonClick(event) {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    changeCameraView();
  }

  const onCameraButtonDown = () => hudCamera?.classList?.add('is-held');
  const onCameraButtonUp = () => hudCamera?.classList?.remove('is-held');
  hudCamera?.addEventListener?.('click', onCameraButtonClick);
  hudCamera?.addEventListener?.('pointerdown', onCameraButtonDown);
  hudCamera?.addEventListener?.('pointerup', onCameraButtonUp);
  hudCamera?.addEventListener?.('pointercancel', onCameraButtonUp);
  hudCamera?.addEventListener?.('pointerleave', onCameraButtonUp);
  doc?.addEventListener?.('keydown', onCameraKeyDown);

  // ---- ONE authoritative interaction state ----------------------------------
  // Every prompt in the game is derived from this single value, so ENTER and EXIT
  // can never both show, a desktop [E] hint can never appear on a touch device,
  // and there is exactly one visible action at any moment.
  //   'walking' | 'available' | 'locked' | 'entering' | 'driving' | 'exiting'
  let interactionState = 'walking';
  const VEHICLE_LOCK_MESSAGE = 'LOCKED — Purchase in Garage';
  const formatLg = value => `${Number(value || 0).toLocaleString('en-US')} LG`;
  function vehiclePromptDetails(entry) {
    const type = entry?.body?.type || {};
    const locked = !canUseVehicle(type.id);
    const price = ITEM_PRICES.vehicles?.[type.id] ?? type.price ?? 0;
    return {
      locked,
      name: type.name || type.label || type.id || 'Vehicle',
      priceText: formatLg(price),
      label: locked ? VEHICLE_LOCK_MESSAGE : 'DRIVE',
    };
  }
  const isTouchDevice = () => {
    try { return doc?.documentElement?.dataset?.deviceFamily === 'mobile-tablet'; }
    catch { return false; }
  };

  function setInteractionState(next) {
    if (interactionState === next) return;
    interactionState = next;
    applyInteractionState();
  }

  function applyInteractionState() {
    const touch = isTouchDevice();
    const showKeyboardPrompt = !touch;
    const details = promptTarget ? vehiclePromptDetails(promptTarget) : null;
    // Desktop owned: [E] DRIVE. Locked (desktop and touch): name, LG price and
    // the Garage lock note, with no unusable action key or touch button.
    let showPrompt = false, showKey = false, promptText = details?.label || 'DRIVE';
    if (interactionState === 'available' && details && !details.locked && showKeyboardPrompt) {
      showPrompt = true;
      showKey = true;
      promptText = 'DRIVE';
    } else if (interactionState === 'driving' && showKeyboardPrompt) {
      showPrompt = true;
      showKey = true;
      promptText = 'EXIT VEHICLE';
    } else if (interactionState === 'locked' && details?.locked) {
      showPrompt = true;
      showKey = false;
      promptText = `${details.name} · ${details.priceText} · ${details.label}`;
    }
    if (prompt) {
      prompt.classList.toggle('is-locked', interactionState === 'locked' && Boolean(details?.locked));
      if (showPrompt) {
        if (promptLabel) promptLabel.textContent = promptText;
        if (promptKey) promptKey.hidden = !showKey;
        prompt.hidden = false;
        prompt.classList.add('is-visible');
        prompt.removeAttribute('hidden');
      } else {
        if (promptKey) promptKey.hidden = true;
        prompt.hidden = true;
        prompt.classList.remove('is-visible');
        prompt.setAttribute('hidden', '');
      }
    } else if (promptLabel) {
      promptLabel.textContent = promptText;
      if (promptKey) promptKey.hidden = !showKey;
    }
    // The mobile DRIVE button exists only for an owned nearby vehicle, never
    // for a locked vehicle, while driving or mid-transition.
    touchEnter?.classList.toggle('is-visible',
      touch && interactionState === 'available' && Boolean(details && !details.locked));
    if (touchEnter && details && !details.locked) {
      touchEnter.setAttribute?.('aria-label', `Drive ${details.name}`);
    }
    // The Survival root carries the state so CSS can scope control sets.
    const root = doc?.querySelector?.('#survival');
    if (root) {
      root.classList.toggle('state-driving', interactionState === 'driving');
      root.classList.toggle('state-available', interactionState === 'available');
      root.classList.toggle('state-locked', interactionState === 'locked');
      root.classList.toggle('is-driving', occupied !== null);
      // Phase 04.5: the crosshair and touch FIRE button exist only while the
      // Titan is the occupied vehicle, and are removed in the same state change
      // that hands control back to walking (no lingering UI after exit).
      const arcadeOn = interactionState === 'driving'
        && occupied?.body?.type?.shooting?.enabled === true;
      root.classList.toggle('state-arcade', arcadeOn);
      root.classList.toggle('aim-suspended', arcadeOn && hudSuspended);
    }
  }

  // Kept for callers that just want the vehicle prompt refreshed.
  function showPrompt() { applyInteractionState(); }
  function hidePrompt() { applyInteractionState(); }

  // Speedometer: only the displayed integer is touched, so this is cheap.
  function updateHud(body) {
    if (!hud) return;
    if (!body) {
      if (!hud.hidden) hud.hidden = true;
      return;
    }
    if (hud.hidden) hud.hidden = false;
    const kmh = Math.round(Math.abs(body.state.speed) * 3.6);
    if (kmh !== lastHudSpeed) {
      lastHudSpeed = kmh;
      if (hudSpeed) hudSpeed.textContent = String(kmh);
    }
    const gear = body.state.speed < -0.4 ? 'R' : 'D';
    if (gear !== lastHudGear) {
      lastHudGear = gear;
      if (hudGear) {
        hudGear.textContent = gear;
        hudGear.classList.toggle('is-reverse', gear === 'R');
      }
    }
  }

  // ---------- loading ----------
  // One download shared by every placed vehicle; clones share geometry/material.
  // Deduplicated per type: simultaneous callers share one download.
  function loadAsset(type,entry) {
    const lease=assetCache.acquireURL(type.asset);entry.assetLease=lease;
    return lease.promise.then(gltf=>{
      if(disposed||entry.assetLease!==lease)return;
      entry.template=gltf.scene;
    });
  }

  function cloneTemplate(type,entry) {
    const mesh=entry.template?.clone(true);
    mesh?.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;o.frustumCulled=true;}});
    return mesh;
  }

  // Phase 5 distant inactive vehicles: the supplied far asset replaces the full
  // hierarchy beyond a distance / screen-size threshold. Only parked, unoccupied
  // vehicles switch, so driving animations, wheels and seating never change.
  function applyModelLevel(entry) {
    const body=entry.body;
    if(entry.level==='far'&&entry.farModel){
      if(entry.model?.parent===body.root)body.root.remove(entry.model);
      if(entry.farModel.parent!==body.root)body.root.add(entry.farModel);
      body.attachParts(null);
    } else if(entry.model){
      if(entry.farModel?.parent===body.root)body.root.remove(entry.farModel);
      if(entry.model.parent!==body.root)body.root.add(entry.model);
      body.attachParts(entry.model);
    }
  }
  function ensureFarModel(entry) {
    const type=entry.body.type;
    if(!type.farAsset||entry.farLease||entry.farFailed)return;
    const lease=assetCache.acquireURL(type.farAsset);entry.farLease=lease;
    lease.promise.then(gltf=>{
      if(disposed||entry.farLease!==lease)return;
      entry.farModel=gltf.scene.clone(true);
      entry.farModel.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;o.frustumCulled=true;}});
      if(entry.level==='far')applyModelLevel(entry);
    }).catch(()=>{if(entry.farLease===lease){entry.farFailed=true;entry.farLease.release();entry.farLease=null;}});
  }
  const _lodSphere=new THREE.Sphere(),_lodBox=new THREE.Box3();
  function updateModelLevels(player) {
    const cam=camera?.isCamera?camera:null;
    const tanHalf=Math.tan(((cam?.fov??55)*Math.PI/180)/2);
    const eye=cam?.position||{x:player.position.x,y:player.position.y+2,z:player.position.z+1};
    for(const entry of vehicles){
      if(!entry.loaded)continue;
      const type=entry.body.type;
      if(!type.farAsset){entry.level='near';continue;}
      if(entry.level==='far'&&!entry.farModel)ensureFarModel(entry);
      const occupiedHere=Boolean(occupied&&occupied.body===entry.body);
      const p=entry.body.position;
      const distance=Math.hypot(p.x-eye.x,(p.y+2)-(eye.y??0),p.z-eye.z);
      let screenFraction=1;
      if(entry.model){
        _lodBox.setFromObject(entry.model).getBoundingSphere(_lodSphere);
        screenFraction=_lodSphere.radius/Math.max(1,distance*tanHalf);
      }
      const level=vehicleModelLevel({distance,screenFraction,occupied:occupiedHere},entry.level??'near');
      if(level!==(entry.level??'near')){entry.level=level;applyModelLevel(entry);}
    }
  }

  // ---------- setup ----------
  function buildBody(placement, type, mesh) {
    const body = createVehicleBody({
      type, THREE, mesh, surfaceY,
      collidersNear: (x, z, r) => {
        const near = collidersNear?.(x, z, r) || [];
        const reach = r || 0;
        for (let i = 0; i < HOOPS_VEHICLE_BARRIERS.length; i++) {
          const b = HOOPS_VEHICLE_BARRIERS[i];
          const dx = b.x - x, dz = b.z - z, rr = reach + b.r;
          if (dx * dx + dz * dz <= rr * rr) near.push(b);
        }
        return near;
      },
      platformAt,canMoveTo,brakingScale,
    });
    body.setSurfaceSampler(surfaceKindAt);
    // Ground the vehicle on the terrain at its parking spot.
    body.place(placement.x, placement.z, placement.yaw);
    body.root.visible = false;              // shown once its asset arrives
    scene.add(body.root);
    return body;
  }

  // Parked and driven vehicles are solid compound boxes in the world index.
  // Shapes are registered before any model streams in and track the body's
  // resolved transform every frame, so LOFI and other vehicles collide with them.
  function registerBodyColliders(entry) {
    if (!addCollider) { entry.colliders = []; return; }
    const c = entry.body.type.collision;
    const boxes = c.boxes?.length
      ? c.boxes
      : [{ x: 0, z: 0, halfW: c.halfWidth, halfD: c.halfLength, y: 0, h: c.height }];
    const st = entry.body.state;
    entry.colliders = boxes.map((box, i) => {
      const shape = addCollider({
        id: `vehicle:${entry.placement.id}:${i}`, asset: 'vehicle', kind: 'box',
        x: st.x, z: st.z, y: st.y + (box.y || 0), h: box.h,
        halfW: box.halfW, halfD: box.halfD, yaw: st.yaw,
        standable: false, source: st, localBox: box,
      });
      return shape;
    }).filter(Boolean);
  }
  function syncVehicleColliders() {
    for (const v of vehicles) {
      if (!v.colliders?.length) continue;
      const st = v.body.state;
      // Phase 6: a vehicle whose resolved transform did not change cannot have
      // moved its colliders; skip the recompute until it actually moves.
      const last = v.colliderSync;
      if (last && last.x === st.x && last.z === st.z && last.y === st.y && last.yaw === st.yaw) continue;
      v.colliderSync = { x: st.x, z: st.z, y: st.y, yaw: st.yaw };
      const s = Math.sin(st.yaw), c = Math.cos(st.yaw);
      for (const sh of v.colliders) {
        const b = sh.localBox;
        sh.x = st.x + s * b.z + c * b.x;
        sh.z = st.z + c * b.z - s * b.x;
        sh.y = st.y + (b.y || 0);
        sh.yaw = st.yaw;
      }
    }
  }

  // Loads one vehicle's model on demand, then reveals its body.
  function ensureLoaded(entry) {
    if (entry.loaded || disposed) return Promise.resolve(entry);
    if (entry.loadPromise) return entry.loadPromise;
    const body = entry.body, type = body.type;
    const promise = (async () => {
      await loadAsset(type,entry);
      // The entry/body and this request must still belong to this system.
      // Other callers share this promise rather than attaching another clone.
      if (disposed || entry.loaded || entry.modelWanted===false || !vehicles.includes(entry)
        || entry.body !== body || body.type !== type
        || body.root.parent !== scene || entry.loadPromise !== promise) return entry;
      const mesh = cloneTemplate(type,entry);
      if (!mesh) return entry;
      body.root.add(mesh);
      entry.model=mesh;entry.level='near';entry.farModel=null;
      body.attachParts(mesh);
      body.root.visible = true;
      entry.loaded = true;
      // Warm the existing Titan projectile only after its model is attached.
      if (type.shooting?.enabled) ensureArcade(type)?.preload();
      return entry;
    })().finally(() => {
      // Clear failures too, so a later proximity/entry request can retry.
      if (entry.loadPromise === promise) entry.loadPromise = null;
      if(!entry.loaded){entry.assetLease?.release();entry.assetLease=null;entry.template=null;}
    });
    entry.loadPromise = promise;
    return promise;
  }

  async function prepare() {
    if (disposed) return;
    // Build every body up front (cheap - no geometry) so collision, prompts and
    // map markers exist immediately. Models stream in by proximity afterwards.
    for (const placement of VEHICLE_PLACEMENTS) {
      const type = typeFor(placement.type);
      if (!type) continue;
      const body = buildBody(placement, type, null);
      const entry = { placement, body, loaded: false, loadPromise: null };
      registerBodyColliders(entry);
      vehicles.push(entry);
    }
    syncVehicleColliders();
    // Feed the map a LIVE provider: it is called every frame the map draws, so a
    // vehicle that is driven and re-parked reports its new position with no
    // cache to invalidate. The occupied vehicle stays in the feed with an
    // `occupied` flag so both maps can outline it in cyan under the player arrow
    // while still tracking the exact vehicle that is being driven.
    setVehicleMarkers(() => vehicles.map((v) => ({
      id: v.placement.id,
      type: v.body.type.id,
      name: v.body.type.name,
      detail: v.body.type.free ? 'FREE' : '',
      occupied: Boolean(occupied && occupied.body === v.body),
      x: v.body.position.x,
      z: v.body.position.z,
      y: v.body.position.y,
    })));
  }

  // Demand-driven model loading. A vehicle's GLB is fetched only when the player
  // is close enough to see it, so sixteen vehicles cost one asset per TYPE that is
  // actually near - and duplicates share the same download.
  const LOAD_RADIUS = VEHICLE_MEMORY.loadRadius;
  const modelFrustum=THREE.Frustum?new THREE.Frustum():null;
  const modelProjection=THREE.Matrix4?new THREE.Matrix4():null;
  const modelSphere=THREE.Sphere?new THREE.Sphere():null;
  function releaseModel(entry){
    entry.modelWanted=false;
    if(entry.model)entry.body.root.remove(entry.model);
    if(entry.farModel)entry.body.root.remove(entry.farModel);
    entry.model=null;entry.farModel=null;entry.level='near';entry.modelSphere=null;
    entry.farLease?.release();entry.farLease=null;
    entry.body.attachParts(null);entry.body.root.visible=false;
    entry.loaded=false;entry.template=null;entry.assetLease?.release();entry.assetLease=null;
  }
  function releaseDistantModels(player){
    const time=resourceNow(),canCull=modelFrustum&&camera?.isCamera;
    if(canCull){camera.updateMatrixWorld();modelProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);modelFrustum.setFromProjectionMatrix(modelProjection);}
    for(const entry of vehicles){
      if(!entry.loaded&&!entry.loadPromise)continue;
      let visible=false;
      if(canCull){const p=entry.body.position;modelSphere.center.set(p.x,p.y+3,p.z);modelSphere.radius=24;visible=modelFrustum.intersectsSphere(modelSphere);}
      if(shouldReleaseVehicleModel(entry,player.position,time,{occupiedBody:occupied?.body,visible}))releaseModel(entry);
    }
  }
  // Set when E was pressed on an owned vehicle whose model was still loading.
  let pendingEntry = null;
  let loadCursor = 0;
  function streamNearbyModels(player) {
    const px = player.position.x, pz = player.position.z;
    // Load at most one model per frame to keep frame time flat.
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[loadCursor];
      loadCursor = (loadCursor + 1) % vehicles.length;
      if (!v || v.loaded) continue;
      const d = Math.hypot(v.body.position.x - px, v.body.position.z - pz);
      if (d > LOAD_RADIUS) continue;
      v.modelWanted=true;v.farSince=null;
      void ensureLoaded(v).catch(() => {});
      return;
    }
  }

  // ---------- queries ----------
  function nearestVehicle(x, z, range) {
    let best = null, bestD = Infinity;
    for (const v of vehicles) {
      const p = v.body.doorPoint();
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestD) { bestD = d; best = v; }
    }
    return bestD <= range ? best : null;
  }

  // The nearest vehicle the player can ACT on right now, using that vehicle's
  // own enter range. The prompt and the E key share this one query, so the
  // prompt can never appear at a distance where pressing E does nothing.
  function reachableVehicle(x, z) {
    const near = nearestVehicle(x, z, 3.6);
    if (!near) return null;
    const p = near.body.doorPoint();
    const d = Math.hypot(p.x - x, p.z - z);
    const range = near.body.type.interaction?.enterRange ?? 3.0;
    return d <= range ? near : null;
  }

  // ---------- enter / exit ----------
  // ---- instant entry / exit -------------------------------------------------
  // Entry and exit are immediate: pressing E puts LOFI in the seat and enables
  // driving on the next frame, with no door, climb or camera choreography to get
  // stuck in. Only a short dismount hop on exit gives the change some weight.

  let busy = false;

  // True when a person can stand at this point.
  function exitAreaClear(x, z) {
    if(!canMoveTo(x,z,1))return false;
    const near = collidersNear ? collidersNear(x, z, 3) : null;
    if (!near) return true;
    for (const sh of near) {
      if (sh.standable) continue;
      if (occupied && sh.source === occupied.body.state) continue;
      const dx = x - sh.x, dz = z - sh.z;
      if (sh.r !== undefined) { if (dx * dx + dz * dz < (sh.r + 0.5) ** 2) return false; }
      else if (sh.halfW !== undefined) {
        const cs = Math.cos(-(sh.yaw || 0)), sn = Math.sin(-(sh.yaw || 0));
        const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
        if (Math.abs(lx) < sh.halfW + 0.5 && Math.abs(lz) < sh.halfD + 0.5) return false;
      }
    }
    return true;
  }

  // A short hop as LOFI steps down, matching how tall the vehicle is.
  function startDismountHop(player, body) {
    const drop = Math.max(0.0, (body.type.seat?.position?.[1] || 0.8));
    // Taller vehicles get a slightly bigger hop; snowmobiles barely any.
    const scale = Math.min(1, drop);
    player.playDismount?.(scale);
  }

  function enter(entry, player) {
    if (busy || occupied || !entry || !canUseVehicle(entry.body.type.id)) return false;
    const { body, placement } = entry;
    // The model may still be streaming in; ask for it but do not block.
    if (!entry.loaded) void ensureLoaded(entry).catch(() => {});
    // Refuse only when the vehicle is not actually there yet to sit in.
    if (!entry.loaded) return false;

    occupied = { body, placement, player };
    body.state.occupied = true;
    body.setDoor(false);                 // doors are permanently closed
    promptTarget = null;                 // nothing is an entry prompt while driving
    // Every drive starts from a clean mechanical state: wheels centred, no
    // leftover spin or body tilt from the last time it was driven.
    body.resetMechanics?.();
    body.state.speed = 0;
    body.state.lateral = 0;

    // Seat LOFI exactly on the seat transform and lock the controller to it.
    const seat = body.type.seat;
    player.setSeated?.(true, body, seat, 'sitIdle');
    player.setCrouch(false);
    // Enclosed vehicles hide LOFI entirely so no geometry can clip the cabin.
    player.setVisible?.(body.type.concealRider !== true);

    chase = createChaseCamera({ THREE, camera, type: body.type, collidersNear, surfaceY });
    applyViewport();
    chase.snapTo(body);
    syncCameraHud();
    // Titan only: swap the chase camera into crosshair aim mode and switch on
    // the arcade shooting system. All other vehicles keep the approved camera.
    if (body.type.shooting?.enabled === true) {
      chase.setAimMode?.(true);
      ensureArcade(body.type)?.attach(body);
    }

    setInteractionState('driving');
    updateHud(body);
    // Notify play-mode as soon as the interior state is live so mouse/touch aim
    // can be attached in the same turn. play-mode.setDriving() is idempotent.
    onDrivingChanged?.(true);
    return true;
  }

  function exit(player) {
    if (!occupied) return false;
    const body = occupied.body;
    // Exiting always stops the vehicle immediately: no rolling on, no brake
    // pedal (which would become reverse), no frame where controls are locked.
    body.state.speed = 0;
    body.state.lateral = 0;
    body.resetMechanics?.();

    const spot = body.exitPoint(exitAreaClear);
    if (!spot) { showMessage('EXIT BLOCKED'); return false; }

    body.setDoor(false);
    body.state.occupied = false;
    // Stop every projectile, effect and input hook before the state change so
    // the crosshair, FIRE button and trail cannot outlive the drive by a frame.
    arcade?.detach();
    chase?.setAimMode?.(false);
    occupied = null;

    // Hand LOFI back to the walking controller beside the vehicle.
    player.setVisible?.(true);
    player.setSeated?.(false);
    player.spawn(spot.x, spot.z);
    const face = Math.atan2(body.position.x - spot.x, body.position.z - spot.z);
    player.state.facing = face;
    player.object.rotation.y = face;
    player.cam.yaw = face + Math.PI;
    startDismountHop(player, body);
    chase = null;

    setInteractionState('walking');
    updateHud(null);
    promptTarget = null;
    onDrivingChanged?.(false);
    return true;
  }

  // A short contextual message for blocked entry or exit.
  let messageTimer = 0;
  function showMessage(text) {
    if (promptLabel) promptLabel.textContent = text;
    if (prompt) { prompt.classList.add('is-visible'); prompt.removeAttribute('hidden'); }
    messageTimer = 1.6;
  }

  // ---------- per-frame ----------
  let promptTarget = null;
  // Notified when the system changes driving state on its own, so play-mode can
  // restore walking input and the walking camera.
  let onDrivingChanged = null;
  function setOnDrivingChanged(fn) { onDrivingChanged = fn; }

  function update(dt, { player, active }) {
    if (disposed || !vehicles.length) return null;

    // Clear the shared drive record only while on foot. During a drive the
    // input layer may write these fields from held/event input; wiping them
    // every frame made throttle pulse and the vehicle rock forward/back.
    if (!occupied) {
      drive.throttle = 0; drive.brake = 0; drive.steer = 0; drive.handbrake = false; drive.fire = false;
    }
    return null;
  }

  // Called after the input layer has filled `drive`.
  function simulate(dt, { player, drivingInput }) {
    if (disposed) return;
    if(player){releaseDistantModels(player);streamNearbyModels(player);updateModelLevels(player);}
    if (occupied) {
      if (interactionState !== 'driving') setInteractionState('driving');
      if (drivingInput) {
        drive.throttle = drivingInput.throttle || 0;
        drive.brake = drivingInput.brake || 0;
        drive.steer = drivingInput.steer || 0;
        drive.handbrake = Boolean(drivingInput.handbrake);
        drive.fire = Boolean(drivingInput.fire);
      }
      occupied.body.update(dt, drive);
      syncVehicleColliders();
      // Feed the authored seated clips from the actual vehicle state.
      {
        const b = occupied.body;
        const st = b.state;
        const owner = occupied.player;
        if (owner?.setVehicleClip) {
          let clip = 'sitIdle';
          if (Math.abs(st.steer) > 0.035) clip = st.steer > 0 ? 'sitLeft' : 'sitRight';
          else if (drive.throttle > 0.15) clip = 'sitAccel';
          else if (drive.brake > 0.15) clip = 'sitBrake';
          owner.setVehicleClip(clip);
        }
      }
      updateHud(occupied.body);
      chase?.update(dt, occupied.body);
      // After the camera has settled for this frame, advance the Titan's
      // projectiles/effects and consume the trigger. Firing is suppressed while
      // a map or menu has suspended gameplay.
      if (occupied.body.type.shooting?.enabled === true) {
        ensureArcade(occupied.body.type)?.update(dt, occupied.body, chase, {
          fire: Boolean(drive.fire),
          suspended: hudSuspended,
        });
      }
      return;
    }
    // Near models were streamed above, including while driving.
    // Honour an entry request that arrived before the model did.
    if (pendingEntry && player && !occupied) {
      const target = pendingEntry;
      pendingEntry = null;
      if (target.loaded && canUseVehicle(target.body.type.id)) enter(target, player);
    }
    // On foot: only the nearest vehicle needs a prompt check, using exactly the
    // same reach as the E key at that vehicle's own enter range. Ownership only
    // decides the prompt state; locked vehicles are still detected and shown.
    if (player) {
      const near = reachableVehicle(player.position.x, player.position.z);
      if (interactionState !== 'walking' && interactionState !== 'available' && interactionState !== 'locked') return;
      if (near) {
        const nextState = canUseVehicle(near.body.type.id) ? 'available' : 'locked';
        const changed = promptTarget !== near || interactionState !== nextState;
        promptTarget = near;
        if (interactionState !== nextState) setInteractionState(nextState);
        else if (changed) applyInteractionState();
      } else if (promptTarget || interactionState !== 'walking') {
        promptTarget = null;
        setInteractionState('walking');
      }
    }
    syncVehicleColliders();
  }

  // Interact (E). Enters or exits depending on the current state. Both are
  // immediate: pressing EXIT stops the Defender on the spot and puts LOFI beside
  // it in the same frame, with no brake-down phase and no input lock.
  function interact(player) {
    if (occupied) return exit(player);
    // The prompt and this check use the SAME query - distance to the driver
    // door at that vehicle's own enter range - so pressing E always works
    // whenever the prompt is showing. (The prompt briefly used a +0.4 m wider
    // radius, which is why E could do nothing at the outer edge.)
    const near = reachableVehicle(player.position.x, player.position.z);
    if (!near) return false;
    if (!canUseVehicle(near.body.type.id)) {
      if (promptTarget !== near || interactionState !== 'locked') {
        promptTarget = near;
        setInteractionState('locked');
      }
      applyInteractionState();
      return false;
    }
    // The player may reach a vehicle before its model finished streaming; make
    // sure it exists before animating him into it.
    if (!near.loaded) {
      near.modelWanted=true;
      void ensureLoaded(near).then(() => { if(!disposed&&near.loaded&&canUseVehicle(near.body.type.id))pendingEntry = near; }).catch(()=>{});
      return false;
    }
    return enter(near, player);
  }

  // Interaction range, taken from the vehicle type so both the prompt and the
  // E action stay in agreement per vehicle.
  function promptRange() {
    const first = vehicles[0];
    return first ? first.body.type.interaction.enterRange : 3.0;
  }

  // While driving, the world map tracks the vehicle, not the character.
  function mapActor() {
    if (!occupied) return null;
    const body = occupied.body;
    return {
      kind: 'vehicle',
      view: 'vehicle-chase',
      getFocus: () => ({ x: body.position.x, z: body.position.z }),
      getHeading: () => {
        const yaw = body.heading;
        if (!Number.isFinite(yaw)) return 0;
        const fx = Math.sin(yaw), fz = Math.cos(yaw);
        const deg = Math.atan2(fx, -fz) * 180 / Math.PI;
        return (deg + 360) % 360;
      },
    };
  }

  // Startup owns only the visible spawn neighborhood, not the entire fleet.
  function nearbyStartup(position,radius=90) {
    return vehicles.filter(v=>Math.hypot(v.body.position.x-position.x,v.body.position.z-position.z)<=radius);
  }
  async function prepareNearby(position,radius=90,prepareTextures=async()=>{}) {
    await Promise.all(nearbyStartup(position,radius).map(async entry=>{
      entry.modelWanted=true;
      await ensureLoaded(entry);
      if(disposed)return;
      if(!entry.loaded)throw new Error(`Vehicle unavailable: ${entry.placement.id}`);
      await prepareTextures(entry.body.root);
    }));
    if(!disposed)syncVehicleColliders();
  }
  function startupProgress(position,radius=90) {
    const nearby=nearbyStartup(position,radius);
    return {total:nearby.length,done:nearby.filter(v=>v.loaded).length};
  }
  function snapshot() {
    const promptInfo = promptTarget ? vehiclePromptDetails(promptTarget) : null;
    return {
      vehicles: vehicles.map((v) => v.body.snapshot()),
      occupied: occupied ? occupied.body.type.id : null,
      prompt: promptInfo ? (promptInfo.locked ? VEHICLE_LOCK_MESSAGE : 'DRIVE') : null,
      promptName: promptInfo?.name || null,
      promptPrice: promptInfo?.priceText || null,
      promptLocked: Boolean(promptInfo?.locked),
      drive: { ...drive },
      hudSuspended,
      shooting: arcade ? arcade.snapshot() : null,
      models:{loaded:vehicles.filter(v=>v.loaded).length,pending:vehicles.filter(v=>v.loadPromise).length,leases:vehicles.filter(v=>v.assetLease).length},
    };
  }

  function setHudSuspended(open) {
    hudSuspended = Boolean(open);
    if (hudSuspended) drive.fire = false;
    const root = doc?.querySelector?.('#survival');
    if (root) {
      const arcadeOn = interactionState === 'driving'
        && occupied?.body?.type?.shooting?.enabled === true;
      root.classList.toggle('aim-suspended', arcadeOn && hudSuspended);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const entry of vehicles) { entry.farLease?.release(); entry.farLease=null; entry.farModel=null; }
    globalThis.removeEventListener?.('resize',applyViewport);
    globalThis.removeEventListener?.('orientationchange',applyViewport);
    hudCamera?.removeEventListener?.('click', onCameraButtonClick);
    hudCamera?.removeEventListener?.('pointerdown', onCameraButtonDown);
    hudCamera?.removeEventListener?.('pointerup', onCameraButtonUp);
    hudCamera?.removeEventListener?.('pointercancel', onCameraButtonUp);
    hudCamera?.removeEventListener?.('pointerleave', onCameraButtonUp);
    doc?.removeEventListener?.('keydown', onCameraKeyDown);
    arcade?.detach();
    arcade?.dispose();
    arcade = null;
    arcadeHooks = null;
    for (const v of vehicles) {
      for (const sh of v.colliders || []) removeCollider?.(sh);
      releaseModel(v);
      v.body.dispose();
    }
    vehicles.length = 0;
    setInteractionState('walking'); updateHud(null);
    occupied = null;
    chase = null;
    hidePrompt();
  }

  function setTitanHooks(next) {
    arcadeHooks = { ...(arcadeHooks || {}), ...(next || {}) };
    arcade?.setHooks?.(arcadeHooks);
    return arcadeHooks;
  }

  return {
    prepare, prepareNearby, startupProgress, update, simulate, interact, enter, exit,
    mapActor, snapshot, dispose, setOnDrivingChanged, setHudSuspended, setTitanHooks,
    get vehicles() { return vehicles; },
    get occupied() { return occupied; },
    get arcade() { return arcade; },
    get driving() { return Boolean(occupied); },
    // True while an entry or exit animation owns the controls.
    sequencing: () => false,
    get drive() { return drive; },
    get chase() { return chase; },
    rotateCamera: (dx, dy, sens) => chase?.rotateCamera(dx, dy, sens),
    moveAim: (dx, dy, source) => arcade?.moveAim?.(dx, dy, source) || false,
    get aiming() {
      return Boolean(occupied?.body?.type?.shooting?.enabled === true && arcade?.active);
    },
    nearestVehicle,
    showExitPrompt: () => showPrompt('EXIT VEHICLE'),
    hidePrompt,
  };
}
