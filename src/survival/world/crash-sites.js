// Phase 04.2O: two crashed aircraft landmarks built from the single supplied
// optimized crashed-airplane GLB. Both sites reuse the same geometry, material
// and texture (one mid LOD + one lightweight far silhouette); only the placement,
// orientation and surrounding debris differ.
import { cellAt } from './config.js';
import { heightAt, hash2 } from './terrain.js';
import { WORLD_MANIFEST } from './manifest.js';

// Aircraft dimensions as delivered by the optimizer (metres, base at y = 0).
const AIR=WORLD_MANIFEST.assets.crashedAirplane.dimensions;
export const AIRCRAFT_SPAN=AIR;

// ---------- the two sites ----------
// Positions nudged a few metres from the requested coordinates to keep the
// fuselage clear of the road shoulders while staying in the same clearings.
export const CRASH_SITES=Object.freeze([
  {
    id:'frozen-crash-site',
    name:'Frozen Crash Site',
    code:'CRASH-01',
    hint:{ x:-1210, z:1266 },
    x:-1192, z:1284,
    // Nose-down into the snow, angled across the clearing near B-01.
    yaw:0.72, pitch:-0.10, roll:0.20,
    sink:0.35,                 // how far the hull settles into the snow
    scale:1,
    debris:{ barrels:5, barricades:3, boulders:7, trees:9, crystals:0 },
  },
  {
    id:'lost-flight-wreck',
    name:'Lost Flight Wreck',
    code:'CRASH-02',
    hint:{ x:1250, z:1270 },
    x:1268, z:1292,
    // Belly-landed and slewed the other way, tail toward the road.
    yaw:3.94, pitch:0.06, roll:-0.31,
    sink:0.45,
    scale:1,
    debris:{ barrels:4, barricades:4, boulders:9, trees:7, crystals:3 },
  },
]);

// ---------- grounding ----------
// The hull is 24 m long and 21 m wide, so a single-point height would leave it
// floating on one end. Sample the terrain under the airframe footprint and use
// the mean, then sink the model slightly so the snow swallows the edges.
function groundHeight(site) {
  const samples=[];
  const nx=Math.cos(site.yaw), nz=Math.sin(site.yaw);
  for(let a=-2;a<=2;a++) for(let b=-2;b<=2;b++) {
    const lx=a*AIR.x*0.22, lz=b*AIR.z*0.22;
    const x=site.x+lx*nz+lz*nx;
    const z=site.z-lx*nx+lz*nz;
    samples.push(heightAt(x,z));
  }
  samples.sort((p,q)=>p-q);
  // Use the median: a wingtip over a dip must not lift the whole aircraft.
  return samples[Math.floor(samples.length/2)];
}

export const CRASH_PLACEMENTS=Object.freeze(CRASH_SITES.map(site=>{
  const y=groundHeight(site)-site.sink;
  return {
    id:site.id, name:site.name, code:site.code,
    asset:'crashedAirplane',
    x:site.x, z:site.z, y:+y.toFixed(2),
    yaw:site.yaw, pitch:site.pitch, roll:site.roll, scale:site.scale,
    footprint:{ w:+(AIR.x*site.scale).toFixed(2), d:+(AIR.z*site.scale).toFixed(2) },
    hint:{ ...site.hint },
  };
}));

// ---------- debris fields ----------
// Deterministic rings of existing props: the aircraft's passage through the snow.
function buildDebris(site) {
  const out=[];
  const d=site.debris;
  const ring=(count,id,radMin,radMax,opts={})=>{
    for(let i=0;i<count;i++) {
      const a=(i/Math.max(1,count))*Math.PI*2 + hash2(i,site.x|0,11)*1.7;
      const r=radMin+(radMax-radMin)*hash2(i,site.z|0,17);
      // Elliptical scatter biased along the aircraft's travel direction.
      const ex=Math.cos(a)*r*1.5, ez=Math.sin(a)*r*0.9;
      const c=Math.cos(site.yaw), s=Math.sin(site.yaw);
      const x=site.x+ex*c+ez*s, z=site.z-ex*s+ez*c;
      out.push({
        id, x:+x.toFixed(2), z:+z.toFixed(2), y:+heightAt(x,z).toFixed(2),
        yaw:hash2(i,3,23)*6.28, scale:(opts.base??1)*(0.85+hash2(i,5,29)*0.3),
      });
    }
  };
  // Scattered cargo and fuel right behind the wreck.
  ring(d.barrels,'barrel',9,17,{ base:0.95 });
  // Broken barricades dragged along the skid path.
  ring(d.barricades,'barricade',14,26,{ base:0.95 });
  // Snow-covered rock and debris chunks.
  ring(d.boulders,'boulder',11,30,{ base:0.75 });
  if(d.crystals) ring(d.crystals,'crystal',12,20,{ base:0.7 });
  // A treeline torn open by the impact, thicker away from the fuselage.
  ring(d.trees,'tree',26,40,{ base:0.95 });
  return out;
}

export const CRASH_DEBRIS=Object.freeze(CRASH_SITES.flatMap((site,i)=>
  buildDebris({ ...site, id:`${site.id}` }).map(p=>({ ...p, site:site.id }))
));

// Scorched-ground patches (reuse the lake ground-patch helper's descriptor shape).
export const CRASH_PATCHES=Object.freeze(CRASH_SITES.map(site=>({
  id:`${site.id}-ground`, x:site.x, z:site.z,
  rx:AIR.x*0.62, rz:AIR.z*0.55,
  color:[0.30,0.33,0.37], clearance:0.04, seed:site.x|0,
})));

// ---------- chunk attachment ----------
const chunkOf=(x,z)=>{ const c=cellAt(x,z); if(!c) throw Error('Crash element outside world'); return c.key; };
const crashCells=new Set();
for(const p of [...CRASH_PLACEMENTS,...CRASH_DEBRIS]) crashCells.add(chunkOf(p.x,p.z));
export const crashAppliesToCell=c=>crashCells.has(c.key);
export const crashAircraftForCell=c=>crashAppliesToCell(c)
  ? CRASH_PLACEMENTS.filter(p=>chunkOf(p.x,p.z)===c.key) : [];
export const crashDebrisForCell=c=>crashAppliesToCell(c)
  ? CRASH_DEBRIS.filter(p=>chunkOf(p.x,p.z)===c.key) : [];
export const crashPatchesForCell=c=>crashAppliesToCell(c)
  ? CRASH_PATCHES.filter(p=>chunkOf(p.x,p.z)===c.key) : [];

// Keep scattered natural scenery out of the hull footprint.
export function inCrashFootprint(x,z) {
  for(const p of CRASH_PLACEMENTS) {
    const dx=x-p.x, dz=z-p.z;
    const c=Math.cos(p.yaw), s=Math.sin(p.yaw);
    const lx=dx*c-dz*s, lz=dx*s+dz*c;
    if(Math.abs(lx)<p.footprint.d*0.42 && Math.abs(lz)<p.footprint.w*0.42) return true;
  }
  return false;
}

// ---------- navigation ----------
export const CRASH_NAV=Object.freeze(CRASH_PLACEMENTS.map(p=>({
  id:p.id, name:p.name, category:'crash',
  x:p.x, z:p.z, y:p.y,
  radius:34,
  yaw:p.yaw,
  span:p.footprint.w,
})));
export const crashNavById=id=>CRASH_NAV.find(n=>n.id===id)||null;

// ---------- future gameplay metadata (nothing implemented) ----------
export function buildCrashMetadata() {
  return {
    version:1,
    sites:CRASH_PLACEMENTS.map((p,i)=>{
      const site=CRASH_SITES[i];
      const debris=CRASH_DEBRIS.filter(d=>d.site===site.id);
      return {
        id:p.id, name:p.name, code:p.code,
        asset:p.asset,
        position:{ x:p.x, y:p.y, z:p.z },
        orientation:{ yaw:p.yaw, pitch:p.pitch, roll:p.roll },
        footprint:p.footprint,
        debris:{ total:debris.length,
          barrels:debris.filter(d=>d.id==='barrel').length,
          barricades:debris.filter(d=>d.id==='barricade').length,
          boulders:debris.filter(d=>d.id==='boulder').length,
          trees:debris.filter(d=>d.id==='tree').length,
          crystals:debris.filter(d=>d.id==='crystal').length },
        narrative:{ theme:'downed aircraft', state:'long abandoned', cargo:'unrecovered' },
        // Inert hooks for later systems.
        exploration:{ enabled:false, anchor:{ x:p.x, z:p.z, y:p.y } },
        loot:{ enabled:false, anchors:debris.filter(d=>d.id==='barrel'||d.id==='barricade')
          .slice(0,6).map((d,k)=>({ id:`${p.id}-loot-${k}`, x:d.x, z:d.z, y:d.y })) },
        missions:{ enabled:false, anchor:{ x:p.x, z:p.z, y:p.y } },
      };
    }),
    counts:{ sites:CRASH_PLACEMENTS.length, debris:CRASH_DEBRIS.length,
      aircraftTris:WORLD_MANIFEST.assets.crashedAirplane.levels.map(l=>l.tris) },
  };
}
let metaCache=null;
export function crashMetadata(){ if(!metaCache) metaCache=buildCrashMetadata(); return metaCache; }
