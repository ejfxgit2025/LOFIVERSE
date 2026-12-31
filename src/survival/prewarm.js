// Idle Survival prewarm. Everything here runs while the Survivor Base is on
// screen, so a PLAY click does not pay for module downloads, the three.js
// import, the scene chunk build or the map's cartography.
//
// Rules:
//  - Only the initial B-01 play area is prepared, never the whole world.
//  - Work is scheduled in small steps with idle callbacks so Base animation
//    never stutters.
//  - Constrained devices (mobile / save-data / low memory) prepare less.
import { preloadMapArt, initMapCartography } from './navigation/map-data.js';

let started=false;
let ready=null;
const parts={ module:false, three:false, map:false, terrain:false };
const listeners=new Set();

const emit=()=>{ for(const fn of listeners) { try { fn(snapshot()); } catch { /* listener is not ours */ } } };

export function snapshot() {
  return { started, parts:{ ...parts }, complete:Boolean(ready)&&Object.values(parts).every(Boolean) };
}
export function onPrewarmProgress(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// Yield to the browser so idle work never blocks a frame of Base animation.
function idle() {
  return new Promise(resolve => {
    if (typeof requestIdleCallback==='function') requestIdleCallback(()=>resolve(), { timeout:700 });
    else setTimeout(resolve, 16);
  });
}

// Constrained devices get a lighter pass: no terrain prewarm, cheaper map work.
function constrained() {
  try {
    if (document.documentElement.dataset.deviceFamily==='mobile-tablet') return true;
    const conn=navigator.connection;
    if (conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType||''))) return true;
    if (typeof navigator.deviceMemory==='number' && navigator.deviceMemory<=2) return true;
  } catch { /* ignore */ }
  return false;
}

// The scene module transitively imports the world runtime, terrain, content,
// regional content, lake, scenery, placement and streamer modules (~890 ms of
// parse/execute). Importing it here moves that cost off the PLAY click.
async function loadSceneModule() {
  const mod = await import('./scene.js');
  parts.module=true; emit();
  return mod;
}

// three.js itself (~95 ms) plus the GLB loader stack.
async function loadThree() {
  const { loadThreeFoundation } = await import('../engine/foundation.js');
  const THREE = await loadThreeFoundation();
  parts.three=true; emit();
  return { THREE, loadThreeFoundation };
}

// Navigation: baked artwork + deferred cartography. Independent of the 3D world.
async function loadMap() {
  await Promise.all([preloadMapArt().catch(()=>null), initMapCartography().catch(()=>null)]);
  parts.map=true; emit();
}

// Terrain: build the B-01 spawn chunk set (and only that) so the first frame has
// ground under it. The runtime streams the rest as the camera moves.
async function loadTerrain(THREE) {
  const [{ cell }, { createTerrainGeometry }] = await Promise.all([
    import('./world/config.js'),
    import('./world/terrain.js'),
  ]);
  const spawn=cell(4,24);           // B-01 lives in cell 4,24 (x -1500..-1375)
  const neighbours=[spawn,cell(5,24),cell(4,25),cell(5,25)];
  for (const c of neighbours) {
    createTerrainGeometry(THREE,c,16).dispose();
    await idle();
  }
  parts.terrain=true; emit();
}

export function prewarm({ force=false } = {}) {
  if (started) return ready;
  started=true;
  const light=constrained() && !force;
  ready=(async () => {
    // 1. Modules first: cheapest win, and everything else depends on them.
    await idle();
    const sceneMod=await loadSceneModule();
    await idle();
    const { THREE }=await loadThree();
    await idle();
    // 2. Map artwork in parallel with the rest (it is a network fetch).
    const mapPromise=loadMap();
    // 3. Terrain prewarm is the most CPU-expensive step; skip when constrained.
    if (!light) await loadTerrain(THREE);
    else parts.terrain=true;
    await mapPromise;
    emit();
    return { sceneMod, THREE, light };
  })().catch(error => {
    // A failed prewarm must never break entry: PLAY falls back to loading then.
    started=false; ready=null;
    for (const key of Object.keys(parts)) parts[key]=false;
    emit();
    throw error;
  });
  emit();
  return ready;
}

// Resolves with what prewarm prepared, or null when it did not finish in time.
export function prewarmResult() { return ready; }
