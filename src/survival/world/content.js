import { B01, WORLD, cell, hasTestTerrain } from './config.js';
import { hash2, valueNoise, fbm, heightAt, lakeDepth } from './terrain.js';
import { ROUTES, DESTINATIONS, BRIDGE, nearestRoute, destinationAt } from './layout.js';
import { authoredForCell, naturalForCell, collisionProxies, frostArmoryForCell, inFrostArmoryFootprint } from './regional-content.js';
import { pondPropsForCell, pondTrailsForCell, pondAppliesToCell, inPondFootprint } from './pond.js';
import { checkpointPropsForCell, checkpointSceneryForCell, checkpointTrailsForCell, inCheckpointFootprint } from './checkpoint.js';
import { villagePropsForCell, villagePathsForCell, inVillageFootprint } from './village.js';
import { crashDebrisForCell, crashPatchesForCell, inCrashFootprint } from './crash-sites.js';
import { WORLD_MANIFEST } from './manifest.js';
import { inHoopsFootprint } from '../basketball/hoops-config.js';

// Legacy B-01 compositions plus the lazy, connected eight-destination world.
// Coordinates are absolute metres; toxic/dead/cave reservations remain empty.
export const ASSET_KEYS = Object.freeze(Object.keys(WORLD_MANIFEST.assets));
const round=(v,d=2)=>Math.round(v*10**d)/10**d;
export { hash2, valueNoise, fbm };

// ---------- Roads ----------------------------------------------------------
// Winding access road with branches toward the frozen lake and west ridge.
export const ROADS = Object.freeze([
  Object.freeze([{x:-1560,z:1320},{x:-1470,z:1328},{x:-1390,z:1304},{x:-1320,z:1268},{x:-1250,z:1250},{x:-1170,z:1206},{x:-1100,z:1142},{x:-1030,z:1104},{x:-960,z:1120}]),
  Object.freeze([{x:-1250,z:1250},{x:-1218,z:1324},{x:-1165,z:1372},{x:-1070,z:1400},{x:-985,z:1450},{x:-930,z:1510}]),
  Object.freeze([{x:-1170,z:1206},{x:-1185,z:1138},{x:-1250,z:1076},{x:-1340,z:1020},{x:-1420,z:982}]),
  ...ROUTES.map(r=>r.points),
]);
const ROAD_WIDTH=8;
export function roadDistance(x,z) {
  let best=nearestRoute(x,z).distance;
  for (const road of ROADS.slice(0,3)) for (let i=1;i<road.length;i++) {
    const a=road[i-1],b=road[i],vx=b.x-a.x,vz=b.z-a.z,t=Math.max(0,Math.min(1,((x-a.x)*vx+(z-a.z)*vz)/(vx*vx+vz*vz)));
    best=Math.min(best,Math.hypot(x-(a.x+vx*t),z-(a.z+vz*t)));
  }
  return best;
}
export const roadClearance=(x,z)=>roadDistance(x,z)-ROAD_WIDTH/2-1.2;

// ---------- Landmarks and reserved anchors --------------------------------
export const LAKE={ x:420,z:-390 };
export const BASE_SITE={ x:B01.x,z:B01.z,radius:42 };
// Where a player stands at each landmark when using the inspection shortcuts.
export const VIEWPOINTS=Object.freeze({
  b01:{ x:-1190,z:1238, offset:[24,15,29] },
  cabins:{ x:-1390,z:1150, offset:[28,17,34] }, roadside:{ x:-1425,z:1298, offset:[25,17,32] },
  lake:{ x:270,z:-250 }, pond:{ x:1362,z:-1300, offset:[26,17,34] },
  checkpoint:{ x:-806,z:-604, offset:[38,24,46] },
  village:{ x:-890,z:1180, offset:[52,32,64] },
  crashFrozen:{ x:-1192,z:1284, offset:[34,20,40] },
  crashLost:{ x:1268,z:1292, offset:[34,20,40] }, forest:{ x:-1350,z:1100, offset:[20,11,25] }, crystals:{ x:-1096,z:1040, offset:[18,12,24] },
  truck:{ x:-1097,z:1256, offset:[16,10,20] }, flag:{ x:-1290,z:1378, offset:[22,14,28] }, crossing:{ x:-1185,z:1130, offset:[24,13,32] },
  forestTrail:{ x:-1280,z:1170 },bridge:{x:BRIDGE.x,z:BRIDGE.z,offset:[20,12,28]},
  ...Object.fromEntries(Object.entries(DESTINATIONS).map(([id,p])=>[id,{...p,offset:id==='lake'?[-110,60,100]:id==='town'?[50,30,62]:id==='radio'?[50,40,65]:id==='military'?[125,85,140]:id==='roadside'?[75,44,90]:id==='peaks'?[100,90,125]:[36,23,45]}])),
});
// Retained provisional region anchors. Developed destinations above provide
// the current authored centers; cave/dead/toxic areas remain reservations.
export const REGION_ANCHORS=Object.freeze({
  'b01':{x:B01.x,z:B01.z},'frozen-city':{x:420,z:-390},'dead-forest':{x:-420,z:-1700},
  'frozen-lake':{x:LAKE.x,z:LAKE.z},'military-outpost':{x:1180,z:-1680},
  'crystal-mountains':{x:-1100,z:-1250},'abandoned-highway':{x:1400,z:1580},
  'toxic-wasteland':{x:1200,z:100},'dead-zone':{x:-1680,z:-1680},'ice-caves':{x:-880,z:-1460},
});

// Small inhabited-scale compositions, only in the B-01 test cells. The cabin
// porch/steps face local +Z (confirmed against the supplied preview); rotate
// that axis toward each courtyard. These legacy placements remain unchanged.
export const SETTLEMENTS=Object.freeze([
  {name:'Pine Hollow',kind:'forest',court:{x:-1390,z:1153},cabins:[[-1403,1139,1.4],[-1377,1138,1.5],[-1395,1170,1.32]]},
  {name:'Ridge Road',kind:'roadside',court:{x:-1425,z:1298},cabins:[[-1438,1290,1.45],[-1416,1280,1.35]]},
  {name:'Crossing Refuge',kind:'settlement',court:{x:-1175,z:1245},cabins:[[-1190,1242,1.5],[-1160,1244,1.38]]},
  {name:'Flag Supply Post',kind:'staging',court:{x:-1295,z:1380},cabins:[[-1306,1388,1.3]]},
]);
const cabinProps=SETTLEMENTS.flatMap(s=>s.cabins.map(([x,z,scale])=>({id:'cabin',x,z,scale,yaw:Math.atan2(s.court.x-x,s.court.z-z)})));
// Paths stop at the porch rather than crossing the model footprint.
export const SETTLEMENT_PATHS=Object.freeze([
  ...SETTLEMENTS.flatMap(s=>s.cabins.map(([x,z])=>{const dx=s.court.x-x,dz=s.court.z-z,d=Math.hypot(dx,dz);return [{x:x+dx/d*3.4,z:z+dz/d*3.4},s.court];})),
  [{x:-1390,z:1153},{x:-1386,z:1165},{x:-1385,z:trailZ(-1385)}],
  [{x:-1425,z:1298},{x:-1422,z:1306},{x:-1415,z:1311.5}],
  [{x:-1175,z:1245},{x:-1182,z:1232},{x:-1186,z:1218},{x:-1180,z:1211.5}],
  [{x:-1295,z:1380},{x:-1260,z:1352},{x:-1218,z:1324}],
  [{x:-1175,z:1245},{x:-1140,z:1260},{x:-1092,z:1256}],
]);
export function pathDistance(x,z) {
  let d=Infinity;
  for(const path of SETTLEMENT_PATHS) for(let i=1;i<path.length;i++) {
    const a=path[i-1],b=path[i],dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz)));
    d=Math.min(d,Math.hypot(x-a.x-dx*t,z-a.z-dz*t));
  }
  return d;
}

// Distance to the nearest drivable route centreline, for tyre grip. Roads hold
// more grip than open snow; this is a cheap 2D segment test, no raycast.
export function routeDistance(x,z,routes) {
  let d=Infinity;
  for(const r of routes) {
    const path=r.points||r.path||r;
    for(let i=1;i<path.length;i++) {
      const a=path[i-1], b=path[i];
      const dx=b.x-a.x, dz=b.z-a.z;
      const len2=dx*dx+dz*dz||1;
      const t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/len2));
      const px=a.x+dx*t-x, pz=a.z+dz*t-z;
      d=Math.min(d,Math.hypot(px,pz));
    }
  }
  return d;
}

// ---------- Trees ----------------------------------------------------------
// Jittered grid filtered by low-frequency forest noise, with deliberate
// clearings, lake basin, road shoulders and prop zones kept open. Aim for
// 280 pines across the 500 m test region: dense groves, open snow.
export function scatterTrees() {
  const trees=[],step=8.8;
  // Enumerate the full 500 m test region. Each 125 m cell has its own grove
  // budget (varying deterministically) so density is spread across the whole
  // basin, not scan-order concentrated in the first rows.
  const candidates={};
  // Retain the authored 280-tree budget, but choose throughout each cell, not
  // the first scan rows. That old first-come rule produced artificial bands.
  const budgets=[[19,19,19,18],[20,17,17,19],[16,16,17,16],[16,17,18,16]];
  for (let gz=1024;gz<1458;gz+=step) for (let gx=-1458;gx<-1024;gx+=step) {
    const ix=Math.round(gx*17),iz=Math.round(gz*19);
    const jx=hash2(ix,iz,3),jz=hash2(ix,iz,7);
    const x=gx+(jx-.5)*step*1.25,z=gz+(jz-.5)*step*1.25;
    if (x<-1460||x>-1034||z<1030||z>1460) continue;
    if (!treeSiteAllowed(x,z)) continue;
    // Keep trees out of explicit prop footprints (small 3–4 m clearance).
    if (LANDMARK_PROPS.some(p=>{ const r=p.id==='cabin'?5.2:p.id==='truck'?5:p.id==='flag'?2.2:p.id==='crystal'?3.4:p.id==='barrel'?1:3.2; return Math.hypot(x-p.x,z-p.z)<r+2; })) continue;
    // Prefer visible clusters on the north/west rims and lighter rolling groves
    // inside the basin; the clearing and trail remain readable snow-negative space.
    const density=fbm(x/150+9,z/150+2);
    const clump=smooth(.25,.72,density);
    const scale=.66+hash2(ix,iz,41)*.56;
    const gx0=Math.floor((x+2000)/125),gz0=Math.floor((z+2000)/125),gk=`${gx0}:${gz0}`;
    (candidates[gk] ||= []).push({rank:((x-(-2000+(gx0+.5)*125))/65)**2+((z-(-2000+(gz0+.5)*125))/65)**2+hash2(ix,iz,17)*.65-clump*.35,tree:{ x:round(x),z:round(z),yaw:round(hash2(ix,iz,53)*Math.PI*2,3),scale:round(scale,2),level:hash2(ix,iz,61)<.4?'far':'mid' }});
  }
  for(const [key,list] of Object.entries(candidates)) {
    const [cx,cz]=key.split(':').map(Number),budget=budgets[cz-24][cx-4];
    trees.push(...list.sort((a,b)=>a.rank-b.rank).slice(0,budget).map(p=>p.tree));
  }
  return trees;
}
function treeSiteAllowed(x,z) {
  if (roadClearance(x,z)<2.2 || pathDistance(x,z)<3) return false;
  if (Math.hypot(x-BASE_SITE.x,z-BASE_SITE.z)<BASE_SITE.radius+3) return false;
  if (Math.hypot(x+1390,z-1150)<25) return false; // forest clearing
  if (Math.hypot(x+1280,z-1378)<44) return false; // flag overlook
  if (Math.hypot(x+1100,z-1040)<48) return false; // crystal grove
  if (Math.hypot(x+1120,z-1280)<36) return false; // truck wreck
  // Keep the forest trail winding through a lighter corridor.
  if (Math.abs(trailZ(x)-z)<5.5) return false;
  return true;
}
// A gentle footpath through the forest that avoids vehicle roads.
export function trailZ(x) { return 1180+Math.sin((x+1400)/62)*34+Math.sin((x+1360)/27)*7; }
export const TRAIL=Object.freeze(Array.from({length:64},(_,i)=>{ const x=-1455+i*7; return Object.freeze({x,z:round(trailZ(x))}); }));

// ---------- Hand-authored landmark props --------------------------------
// Positions/yaw tuned to the normalized GLB bounds: truck is elongated on
// local Z; barricades span local X; flags are vertical banners; crystals splay.
export const LANDMARK_PROPS=Object.freeze([
  ...cabinProps,
  // Courtyard supplies, roadside wreck and temporary military supply staging.
  ...[[-1408,1143],[-1407,1145],[-1372,1140],[-1398,1166],[-1399,1164],[-1442,1294],[-1440,1295],[-1411,1282],[-1195,1247],[-1195,1249],[-1156,1248],[-1155,1246],[-1308,1381],[-1307,1379],[-1299,1359],[-1095,1254],[-1096,1256],[-1088,1249],[-1121,1239],[-1103,1282]].map(([x,z],i)=>({id:'barrel',x,z,yaw:(i*2.399)%6.28,scale:.94+(i%3)*.06})),
  {id:'truck',x:-1407,z:1297,yaw:1.1,scale:1},
  {id:'barricade',x:-1415,z:1305,yaw:.8,scale:1},
  {id:'barricade',x:-1180,z:1239,yaw:.3,scale:1},
  {id:'flag',x:-1426,z:1303,yaw:.6,scale:1.1},
  {id:'flag',x:-1181,z:1253,yaw:1.2,scale:1.15},
  // Roadside truck wreck, angled partly onto the shoulder but off the lane.
  { id:'truck', x:-1092,z:1251,yaw:2.26,scale:1 },
  { id:'barricade', x:-1101,z:1284,yaw:2.15,scale:1 },
  { id:'barricade', x:-1123,z:1237,yaw:1.06,scale:.94 },
  { id:'barricade', x:-1075,z:1238,yaw:3.46,scale:1.02 },
  { id:'barricade', x:-1132,z:1222,yaw:.58,scale:.9 },
  // Flag overlook, hill edge above the main road.
  { id:'flag', x:-1280,z:1378,yaw:.35,scale:1 },
  { id:'flag', x:-1272,z:1386,yaw:1.12,scale:.86 },
  { id:'flag', x:-1290,z:1367,yaw:2.0,scale:.74 },
  { id:'barricade', x:-1297,z:1357,yaw:.82,scale:.95 },
  // Ice crystal grove.
  { id:'crystal', x:-1100,z:1040,yaw:.2,scale:1 },
  { id:'crystal', x:-1082,z:1049,yaw:1.9,scale:.68 },
  { id:'crystal', x:-1116,z:1032,yaw:3.4,scale:.82 },
  { id:'crystal', x:-1088,z:1024,yaw:4.6,scale:.52 },
  { id:'crystal', x:-1110,z:1055,yaw:2.6,scale:.44 },
  // Barricade line on the lake approach.
  { id:'barricade', x:-1012,z:1146,yaw:.86,scale:1.08 },
  { id:'barricade', x:-1024,z:1171,yaw:.7,scale:1.02 },
  { id:'barricade', x:-1005,z:1178,yaw:1.02,scale:.92 },
]);
// Whole formations that should not receive scattered trees.
export function inProtectedZone(x,z,pad=0) {
  return roadClearance(x,z)<pad || Math.hypot(x-BASE_SITE.x,z-BASE_SITE.z)<BASE_SITE.radius+pad ||
    Math.hypot(x-LAKE.x,z-LAKE.z)<186+pad || Math.hypot(x+1280,z-1378)<40+pad ||
    Math.hypot(x+1100,z-1040)<38+pad || Math.hypot(x+1120,z-1280)<30+pad;
}

// ---------- Chunk content resolver -----------------------------------------
export function buildWorldContent() {
  const trees=scatterTrees(),content={};
  for (let cz=24;cz<28;cz++) for (let cx=4;cx<8;cx++) {
    const c=cell(cx,cz);
    const own=(x,z)=>x>=c.minX&&x<c.maxX&&z>=c.minZ&&z<c.maxZ;
    content[c.key]={
      terrain:hasTestTerrain(c),
      roads:hasTestTerrain(c) ? ROADS.map(road=>sampleRoadInCell(road,c)).filter(Boolean) : [],
      trees:trees.filter(t=>own(t.x,t.z)),
      props:LANDMARK_PROPS.filter(p=>own(p.x,p.z)).map(p=>({...p})),
    };
  }
  return content;
}
// A sample is clipped to the cell's road segments during geometry creation.
function sampleRoadInCell(road,c) {
  const pad=ROAD_WIDTH+4;
  const hit=road.some((p,i)=>i&&Math.max(road[i-1].x,p.x)>=c.minX-pad&&Math.min(road[i-1].x,p.x)<=c.maxX+pad&&Math.max(road[i-1].z,p.z)>=c.minZ-pad&&Math.min(road[i-1].z,p.z)<=c.maxZ+pad);
  return hit ? road : null;
}
function ownLike(p,c){ return p.x>=c.minX-4&&p.x<=c.maxX+4; }
export const WORLD_CONTENT=Object.freeze(buildWorldContent());
export function contentForCell(c) { return WORLD_CONTENT[c.key] || null; }
// Fallback descriptor preserves compatibility when a test cell is requested
// without generated world content.
const resolved=new Map();
export function sceneryForCell(c) {
  if(!c||c.x<0||c.z<0||c.x>=WORLD.cells||c.z>=WORLD.cells)return null;
  if(!resolved.has(c.key)) {
    const legacy=WORLD_CONTENT[c.key],natural=naturalForCell(c);
    // Pinewood Pond reuses the real tree/prop pipeline: its trees and boulders
    // join the same instanced batches, and scattered natural props are thinned
    // inside the pond footprint so nothing floats in the water.
    // Scattered natural props (fallen logs, boulders) are dropped inside the
    // pond footprint so nothing floats in the water; the authored pond scenery
    // is added instead.
    const keepNatural=natural.props.filter(p=>!inPondFootprint(p.x,p.z)&&!inCheckpointFootprint(p.x,p.z)
      &&!inVillageFootprint(p.x,p.z)&&!inCrashFootprint(p.x,p.z)&&!inHoopsFootprint(p.x,p.z)&&!inFrostArmoryFootprint(p.x,p.z,2));
    const props=[...(legacy?.props||[]),...authoredForCell(c),...keepNatural,...pondPropsForCell(c),
      ...checkpointPropsForCell(c),...checkpointSceneryForCell(c),...villagePropsForCell(c),
      ...crashDebrisForCell(c)];
    resolved.set(c.key,{terrain:true,roads:ROADS.map(r=>sampleRoadInCell(r,c)).filter(Boolean),
      // Trees are thinned inside the pond and checkpoint clearings so neither
      // site is buried in natural scatter.
      trees:[...(legacy?.trees||[]),...natural.trees]
        .filter(t=>!inPondFootprint(t.x,t.z)&&!inCheckpointFootprint(t.x,t.z)
          &&!inVillageFootprint(t.x,t.z)&&!inCrashFootprint(t.x,t.z)&&!inHoopsFootprint(t.x,t.z,3)&&!inFrostArmoryFootprint(t.x,t.z,4)), 
      props,colliders:collisionProxies(props),frostArmory:frostArmoryForCell(c),
      pondTrails:[...pondTrailsForCell(c),...checkpointTrailsForCell(c),...villagePathsForCell(c)],
      crashPatches:crashPatchesForCell(c)});
  }
  return resolved.get(c.key);
}
export function hasScenery(c) { return Boolean(c&&c.x>=0&&c.z>=0&&c.x<WORLD.cells&&c.z<WORLD.cells); }
export { destinationAt };
export const regionHealth=(x,z)=>lakeDepth(x,z);
export { WORLD, B01, heightAt };
function smooth(a,b,t){t=Math.max(0,Math.min(1,(t-a)/(b-a)));return t*t*(3-2*t);}
