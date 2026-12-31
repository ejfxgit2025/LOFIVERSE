import { cellAt } from './config.js';
import { heightAt, gridHeightAt, hash2 } from './terrain.js';
import { polygonBounds, terrainPolygons } from './surface-polygons.js';
import { LAKE_SHAPE, lakeMetric } from './layout.js';
import { WORLD_MANIFEST } from './manifest.js';

// 04.2J Frozen Lake: tuned open-water / shore-ice boundary, docks, fishing
// spots, cabin yard, GPU water geometry and future gameplay metadata. This
// module is pure data and deterministic geometry; gameplay systems are not
// wired here.
export const LAKE_WATER_LEVEL=-8.78;
export const LAKE_ICE_LEVEL=-8.70;
export const LAKE_DEPTH_SPAN=2.0;

const TAU=Math.PI*2;
const polarLobe=(t,c,w)=>Math.exp(-((Math.sin((t-c)/2))**2)/w);
// Tuned against the formed terrain basin: 30.4% shore ice / 69.6% open water.
// A wide open cove at ~2.07 rad keeps both docks and all four shore casts in
// open water; four smaller coves frame the shoreline fishing spots.
const SPOT_ANGLES=[1.711,2.409,2.583,2.688];
export function lakeIceInner(angle) {
  let v=.65+.024*Math.sin(3*angle+.6)+.017*Math.cos(5*angle-.4)+.009*Math.sin(8*angle+1.7);
  v+=.46*polarLobe(angle,2.07,.044);
  for(const c of SPOT_ANGLES) v+=.33*polarLobe(angle,c,.008);
  return v;
}
export function lakePoint(angle,metric) {
  return { x:LAKE_SHAPE.x+Math.cos(angle)*LAKE_SHAPE.rx*metric, z:LAKE_SHAPE.z+Math.sin(angle)*LAKE_SHAPE.rz*metric };
}
export function lakePolar(x,z) {
  const dx=(x-LAKE_SHAPE.x)/LAKE_SHAPE.rx,dz=(z-LAKE_SHAPE.z)/LAKE_SHAPE.rz;
  return { angle:Math.atan2(dz,dx), metric:Math.hypot(dx,dz) };
}
export function lakeIceBoundaryAt(x,z) {
  const p=lakePolar(x,z);
  return p.metric>=lakeIceInner(p.angle);
}

let coverageCache=null;
export function measureLakeCoverage() {
  if(coverageCache) return coverageCache;
  let open=0,ice=0;
  for(let a=0;a<TAU;a+=.008) {
    const inner=lakeIceInner(a);
    for(let m=0;m<1.35;m+=.016) {
      const p=lakePoint(a,m);
      if(heightAt(p.x,p.z)>=LAKE_ICE_LEVEL) continue;
      if(m<inner) open++; else ice++;
    }
  }
  coverageCache=Object.freeze({openWater:open/(open+ice),shoreIce:ice/(open+ice)});
  return coverageCache;
}

// ---------- Rod placement from the verified normalized GLB axes ----------
// The optimized rod model spans local base (-0.615,+0.134) to tip
// (+0.802,-0.279) in XZ; its height is 1.65 m. Solve the prop yaw so the pole
// leans from the supplied holder base toward the desired cast direction.
const ROD_BASE={x:-.615,z:.134};
const ROD_HORIZONTAL={x:1.417,z:-.413};
const ROD_YAW_OFFSET=Math.atan2(ROD_HORIZONTAL.z,ROD_HORIZONTAL.x);
export function lakeRodPlacement(baseX,baseZ,dirX,dirZ,scale=1) {
  const len=Math.hypot(dirX,dirZ)||1;
  const yaw=ROD_YAW_OFFSET-Math.atan2(dirZ/len,dirX/len);
  // Three Y rotation: local +X maps to (cos yaw, -sin yaw).
  const c=Math.cos(yaw),s=Math.sin(yaw),ox=ROD_BASE.x*scale,oz=ROD_BASE.z*scale;
  return { x:baseX-(ox*c+oz*s), z:baseZ-(-ox*s+oz*c), yaw, scale };
}
export function lakeRodTip(baseX,baseY,baseZ,dirX,dirZ,scale=1) {
  const p=lakeRodPlacement(baseX,baseZ,dirX,dirZ,scale);
  const c=Math.cos(p.yaw),s=Math.sin(p.yaw);
  return { x:p.x+ROD_BASE.x*scale*c+ROD_BASE.z*scale*s+.5*ROD_HORIZONTAL.x*scale*c,
    y:baseY+1.0*scale,
    z:p.z-(ROD_BASE.x*scale*s-ROD_BASE.z*scale*c)+.5*ROD_HORIZONTAL.z*scale*s };
}

// Ground furniture must clear the rendered triangles, including mobile and
// far terrain, not only the analytic height at its pivot. No alpha/depth or
// back-face overrides: the existing wood and rod materials are already opaque.
function footprint(x,z,yaw,halfW,halfD){
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const poly=[[-halfW,-halfD],[halfW,-halfD],[halfW,halfD],[-halfW,halfD]].map(([lx,lz])=>({x:x+lx*c+lz*s,z:z-lx*s+lz*c}));
  return {poly,bounds:polygonBounds(poly)};
}
function groundSupport(x,z,yaw,halfW,halfD){
  const mask=footprint(x,z,yaw,halfW,halfD),b=mask.bounds;
  // A local query grid uses world-aligned terrain cells, even across chunks.
  let top=heightAt(x,z);
  for(const segments of [8,16,32]){
    const step=125/segments,minX=-2000+Math.floor((b.minX+2000)/step)*step,minZ=-2000+Math.floor((b.minZ+2000)/step)*step;
    const count=Math.ceil(Math.max(b.maxX-minX,b.maxZ-minZ)/step)+1;
    const c={minX,minZ,maxX:minX+count*step,maxZ:minZ+count*step};
    for(const p of terrainPolygons(mask.poly,c,count))for(const v of p)top=Math.max(top,gridHeightAt(v.x,v.z,segments));
  }
  return top;
}
// ---------- Docks ----------
const DOCK_DEFS=[
  { id:'dock-01', name:'Pine Point Dock', root:{x:259.6,z:-247.8}, end:{x:290,z:-253},
    width:3.2, rodStations:[10.8,20.8], benchS:4.2, seed:41 },
  { id:'dock-02', name:'Cove Dock', root:{x:285.5,z:-211}, end:{x:314,z:-225},
    width:3.2, rodStations:[11.4,21.8], benchS:4.2, seed:73 },
];
function makeDock(def) {
  const dx=def.end.x-def.root.x,dz=def.end.z-def.root.z,length=Math.hypot(dx,dz);
  const dir={x:dx/length,z:dz/length};
  let lateral={x:dir.z,z:-dir.x};
  // Choose the perpendicular side facing the open lake / center.
  const mid={x:def.root.x+dx*.5,z:def.root.z+dz*.5};
  if(lateral.x*(LAKE_SHAPE.x-mid.x)+lateral.z*(LAKE_SHAPE.z-mid.z)<0){lateral.x=-lateral.x;lateral.z=-lateral.z;}
  const yaw=Math.atan2(dir.x,dir.z);
  const deckStart=-1.165,deckEnd=-1+Math.ceil((length+1)/.375-1)*.375+.165;
  const midS=(deckStart+deckEnd)/2;
  const deckY=Math.ceil((groundSupport(def.root.x+dir.x*midS,def.root.z+dir.z*midS,yaw,(def.width-.05)/2,(deckEnd-deckStart)/2)+.05)*100)/100;
  const at=(l,s)=>({x:def.root.x+lateral.x*l+dir.x*s,z:def.root.z+lateral.z*l+dir.z*s});
  const rods=def.rodStations.map((s,i)=>{
    const holder=at(def.width/2-.95,s),stand=at(.15,s);
    const placement=lakeRodPlacement(holder.x,holder.z,lateral.x,lateral.z,1);
    return { id:`rod-${def.id}-${i===0?'a':'b'}`,group:def.id,dock:def.id,spot:null,
      x:placement.x,z:placement.z,y:deckY,yaw:placement.yaw,scale:1,holder:true,
      base:{x:holder.x,y:deckY,z:holder.z},
      pickup:{x:holder.x,y:deckY,z:holder.z,radius:1.25},
      castDirection:{x:lateral.x,z:lateral.z},standing:{x:stand.x,y:deckY,z:stand.z,station:s} };
  });
  const benchAt=at(-def.width/2+.85,def.benchS);
  const bench={ type:'bench',id:`${def.id}-bench`,x:benchAt.x,z:benchAt.z,y:deckY,
    yaw:Math.atan2(lateral.x,lateral.z),name:'Dock bench' };
  const trailEnd=at(0,-1.7);
  return { id:def.id,name:def.name,root:{x:def.root.x,y:deckY,z:def.root.z},
    end:{x:def.end.x,y:deckY,z:def.end.z},deckY,width:def.width,length,dir,lateral,yaw,
    deckStart,deckEnd,seed:def.seed,rodStations:[...def.rodStations],rods,bench,trailEnd,
    access:{root:{x:def.root.x,y:deckY,z:def.root.z},end:{x:def.end.x,y:deckY,z:def.end.z}},
    interactionZones:[
      {id:`${def.id}-landing`,type:'dock-access',x:def.root.x,z:def.root.z,y:deckY,radius:2.8},
      {id:`${def.id}-end`,type:'dock-access',x:def.end.x,z:def.end.z,y:deckY,radius:2.6},
    ] };
}
export const LAKE_DOCKS=Object.freeze(DOCK_DEFS.map(makeDock));

// ---------- Shoreline fishing spots ----------
const SPOT_DEFS=[
  { id:'north-channel',name:'North Channel',angle:SPOT_ANGLES[0],side:-1 },
  { id:'south-bay',name:'South Bay',angle:SPOT_ANGLES[1],side:1 },
  { id:'willow-point',name:'Willow Point',angle:SPOT_ANGLES[2],side:-1 },
  { id:'frozen-reach',name:'Frozen Reach',angle:SPOT_ANGLES[3],side:1 },
];
function makeSpot(def,index) {
  const a=def.angle;
  let stand=null;
  for(let m=.94;m<=1.30;m+=.001) {
    const p=lakePoint(a,m),h=heightAt(p.x,p.z);
    if(h>=LAKE_WATER_LEVEL+.22){stand={x:p.x,z:p.z,y:h,metric:m};break;}
  }
  if(!stand) throw Error(`No dry stand for fishing spot ${def.id}`);
  const dx=LAKE_SHAPE.x-stand.x,dz=LAKE_SHAPE.z-stand.z,len=Math.hypot(dx,dz);
  const ux=dx/len,uz=dz/len;
  let target=null;
  for(let d=5;d<=24;d+=.25) {
    const x=stand.x+ux*d,z=stand.z+uz*d,h=heightAt(x,z);
    if(h<LAKE_WATER_LEVEL-.55) {
      const pol=lakePolar(x,z);
      if(pol.metric<lakeIceInner(pol.angle)-.015){target={x,z,y:h,metric:pol.metric,angle:pol.angle};break;}
    }
  }
  if(!target) throw Error(`No open cast target for fishing spot ${def.id}`);
  const castDir={x:ux,z:uz},perp={x:-uz,z:ux},side=def.side;
  const holder={x:stand.x+perp.x*side*.85,z:stand.z+perp.z*side*.85};
  holder.y=groundSupport(holder.x,holder.z,Math.atan2(ux,uz),.3,.3)+.025;
  const lx=target.x-holder.x,lz=target.z-holder.z,ll=Math.hypot(lx,lz);
  const lean={x:lx/ll,z:lz/ll};
  const placement=lakeRodPlacement(holder.x,holder.z,lean.x,lean.z,1);
  const bench={x:stand.x-ux*1.55+perp.x*side*.15,z:stand.z-uz*1.55+perp.z*side*.15};
  bench.y=heightAt(bench.x,bench.z);
  bench.yaw=Math.atan2(ux,uz);
  const trailEnd={x:stand.x-ux*2.55+perp.x*side*.35,z:stand.z-uz*2.55+perp.z*side*.35};
  const rod={ id:`rod-spot-${def.id}`,group:'shore',dock:null,spot:def.id,
    x:placement.x,z:placement.z,y:holder.y,yaw:placement.yaw,scale:1,holder:true,
    base:{x:holder.x,y:holder.y,z:holder.z},
    pickup:{x:holder.x,y:holder.y,z:holder.z,radius:1.25},
    castDirection:castDir,target:{x:target.x,y:target.y,z:target.z},
    standing:{x:stand.x,y:stand.y,z:stand.z} };
  return { id:def.id,name:def.name,index,angle:a,side,
    stand:{x:stand.x,y:stand.y,z:stand.z,metric:stand.metric},
    castDirection:castDir,castTarget:{x:target.x,y:target.y,z:target.z,metric:target.metric,distance:Math.hypot(target.x-stand.x,target.z-stand.z)},
    rodBase:{x:holder.x,y:holder.y,z:holder.z},rod,rodHolder:{...holder,yaw:Math.atan2(lean.x,lean.z)},
    bench:{...bench,y:bench.y},castPad:{x:stand.x,z:stand.z,yaw:Math.atan2(ux,uz)},
    trailEnd,accessPath:def.accessPath||`shore-trail-${def.id}`,
    interactionZone:{id:`spot-${def.id}`,type:'fishing-spot',x:stand.x,z:stand.z,y:stand.y,radius:3.2} };
}
const SPOT_PATHS=['shore-trail-north-channel','shore-trail-south-bay','shore-trail-willow-point','shore-trail-frozen-reach'];
export const LAKE_SPOTS=Object.freeze(SPOT_DEFS.map((d,i)=>makeSpot({...d,accessPath:SPOT_PATHS[i]},i)));

// ---------- Fishing cabin yard (reuses the optimized cabin GLB) ----------
const cabinPos={x:219,z:-262};
const parking={id:'lake-parking',name:'Frozen Lake snow parking',x:203,z:-241,rx:8.5,rz:5.5,seed:7};
const cabinDirRaw={x:parking.x-cabinPos.x,z:parking.z-cabinPos.z};
const cabinLen=Math.hypot(cabinDirRaw.x,cabinDirRaw.z);
const cabinForward={x:cabinDirRaw.x/cabinLen,z:cabinDirRaw.z/cabinLen};
const cabinRight={x:cabinForward.z,z:-cabinForward.x};
const cabinYaw=Math.atan2(cabinForward.x,cabinForward.z);
const cabinScale=1.45;
const cabinDims=WORLD_MANIFEST.assets.cabin.dimensions;
const cabinHalfX=cabinDims.x*cabinScale/2,cabinHalfZ=cabinDims.z*cabinScale/2;
const cabinGround=heightAt(cabinPos.x,cabinPos.z);
const cabinAt=(right,forward)=>({x:cabinPos.x+cabinRight.x*right+cabinForward.x*forward,z:cabinPos.z+cabinRight.z*right+cabinForward.z*forward});
const rackYaw=Math.atan2(cabinRight.x,cabinRight.z);
const rackPos=cabinAt(cabinHalfX+.35,.35);
const prepPos=cabinAt(-(cabinHalfX+1.7),.4);
const cabinBenchPos=cabinAt(2.3,cabinHalfZ+1.0);
const cabinFront=cabinAt(0,cabinHalfZ+1.7);

function cabinRod(id,forwardOffset,fwdLean) {
  const base=cabinAt(cabinHalfX+.62,forwardOffset);
  const ground=groundSupport(base.x,base.z,rackYaw,.3,.3)+.025;
  const lean={x:cabinForward.x*fwdLean,z:cabinForward.z*fwdLean};
  const placement=lakeRodPlacement(base.x,base.z,lean.x,lean.z,1);
  return { id,group:'cabin',dock:null,spot:null,x:placement.x,z:placement.z,y:ground,
    yaw:placement.yaw,scale:1,holder:true,base:{x:base.x,y:ground,z:base.z},
    pickup:{x:base.x,y:ground,z:base.z,radius:1.25},castDirection:lean,
    standing:{x:base.x+cabinRight.x*.8,y:ground,z:base.z+cabinRight.z*.8} };
}
const cabinRods=[cabinRod('rod-cabin-a',-.55,1),cabinRod('rod-cabin-b',.42,-1)];

export const LAKE_CABIN=Object.freeze({
  id:'fishing-cabin',name:'Frozen Lake fishing cabin',x:cabinPos.x,z:cabinPos.z,y:cabinGround,
  yaw:cabinYaw,scale:cabinScale,front:{...cabinFront,y:heightAt(cabinFront.x,cabinFront.z)},
  parking:{...parking},prepArea:{x:prepPos.x,z:prepPos.z,y:heightAt(prepPos.x,prepPos.z),yaw:rackYaw,radius:2.9},
  rodRack:{x:rackPos.x,z:rackPos.z,y:heightAt(rackPos.x,rackPos.z),yaw:rackYaw,width:2.8,height:1.95},
  bench:{x:cabinBenchPos.x,z:cabinBenchPos.z,y:heightAt(cabinBenchPos.x,cabinBenchPos.z),yaw:cabinYaw},
  rods:cabinRods,
  pathLink:{from:{x:cabinFront.x,z:cabinFront.z},to:parking},
  interactionZones:[
    {id:'fishing-cabin-entry',type:'cabin',x:cabinPos.x+cabinForward.x*(cabinHalfZ+1.2),z:cabinPos.z+cabinForward.z*(cabinHalfZ+1.2),y:cabinGround,radius:3.4},
    {id:'fishing-cabin-prep',type:'prep-area',x:prepPos.x,z:prepPos.z,y:heightAt(prepPos.x,prepPos.z),radius:2.8},
    {id:'frozen-lake-parking',type:'parking',x:parking.x,z:parking.z,y:heightAt(parking.x,parking.z),radius:8.2},
  ],
});

// ---------- Accessible pedestrian paths (snow trails) ----------
function dryShorePoint(angle,minMetric=1.12) {
  for(let m=minMetric;m<=1.62;m+=.02){const p=lakePoint(angle,m);if(heightAt(p.x,p.z)>=LAKE_WATER_LEVEL+.22)return {x:p.x,z:p.z};}
  const p=lakePoint(angle,1.62);return {x:p.x,z:p.z};
}
const shoreArc=[];for(let a=1.66;a<=2.742;a+=.046) shoreArc.push(dryShorePoint(a));
const nearestArc=p=>shoreArc.reduce((best,q)=>Math.hypot(q.x-p.x,q.z-p.z)<Math.hypot(best.x-p.x,best.z-p.z)?q:best,shoreArc[0]);
const cleanPath=pts=>{const out=[];for(const p of pts){const q={x:+p.x.toFixed(2),z:+p.z.toFixed(2)};if(!out.length||Math.hypot(q.x-out.at(-1).x,q.z-out.at(-1).z)>.55)out.push(q);}return out;};
const lakePathsRaw=[];
lakePathsRaw.push([[180,-220],[190,-228],[198,-235],[parking.x,parking.z]]);
lakePathsRaw.push([[parking.x,parking.z],[210,-250],[cabinFront.x,cabinFront.z]]);
lakePathsRaw.push([[parking.x,parking.z],nearestArc({x:parking.x,z:parking.z})]);
lakePathsRaw.push(shoreArc);
for(const dock of LAKE_DOCKS) lakePathsRaw.push([nearestArc(dock.root),dock.trailEnd,dock.root]);
for(const spot of LAKE_SPOTS) lakePathsRaw.push([nearestArc(spot.stand),spot.trailEnd,spot.stand]);
export const LAKE_PATHS=Object.freeze(lakePathsRaw.map(list=>Object.freeze(cleanPath(list.map(p=>Array.isArray(p)?{x:p[0],z:p[1]}:p)))));

// Exactly ten rods: 2 + 2 on the docks, 4 at shoreline spots, 2 at the cabin.
export const LAKE_RODS=Object.freeze([
  ...LAKE_DOCKS.flatMap(d=>d.rods),
  ...LAKE_SPOTS.map(s=>s.rod),
  ...cabinRods,
]);

// ---------- Furniture and structures per chunk ----------
const mkStructure=(type,fields)=>{const c=cellAt(fields.x,fields.z);if(!c)throw Error('Lake structure outside world');return {type,...fields,cellKey:c.key};};
const structures=[];
for(const dock of LAKE_DOCKS) {
  const mid={x:(dock.root.x+dock.end.x)/2,z:(dock.root.z+dock.end.z)/2};
  const c=cellAt(mid.x,mid.z);
  structures.push({type:'dock',id:dock.id,cellKey:c.key,dock});
  structures.push(mkStructure('bench',{id:dock.bench.id,x:dock.bench.x,z:dock.bench.z,y:dock.bench.y,yaw:dock.bench.yaw}));
}
for(const spot of LAKE_SPOTS) {
  structures.push(mkStructure('cast-pad',{id:`${spot.id}-pad`,x:spot.stand.x,z:spot.stand.z,y:spot.stand.y,yaw:spot.castPad.yaw}));
  structures.push(mkStructure('rod-holder',{id:`${spot.id}-holder`,x:spot.rodHolder.x,z:spot.rodHolder.z,y:spot.rodHolder.y,yaw:spot.rodHolder.yaw}));
  structures.push(mkStructure('bench',{id:`${spot.id}-bench`,x:spot.bench.x,z:spot.bench.z,y:spot.bench.y,yaw:spot.bench.yaw}));
}
structures.push(mkStructure('rod-rack',{id:'cabin-rod-rack',x:LAKE_CABIN.rodRack.x,z:LAKE_CABIN.rodRack.z,y:LAKE_CABIN.rodRack.y,yaw:LAKE_CABIN.rodRack.yaw}));
structures.push(mkStructure('prep-table',{id:'cabin-prep-table',x:LAKE_CABIN.prepArea.x,z:LAKE_CABIN.prepArea.z,y:LAKE_CABIN.prepArea.y,yaw:LAKE_CABIN.prepArea.yaw}));
structures.push(mkStructure('bench',{id:'cabin-bench',x:LAKE_CABIN.bench.x,z:LAKE_CABIN.bench.z,y:LAKE_CABIN.bench.y,yaw:LAKE_CABIN.bench.yaw}));
const bollards=[[194.5,-235.8],[194.8,-246.2],[211.2,-235.5],[211.3,-245.8]];
for(let i=0;i<bollards.length;i++) structures.push(mkStructure('bollard',{id:`parking-post-${i+1}`,x:bollards[i][0],z:bollards[i][1],y:heightAt(bollards[i][0],bollards[i][1]),yaw:i*1.1}));
// Resolve only ground-bound furniture. Dock benches retain the shared deck
// elevation. The footprint is also kept free of raised snow-path overlays.
const fixtureSize={bench:[.88,.34],'cast-pad':[.86,.51],'rod-holder':[.30,.30],'rod-rack':[1.4,.22],'prep-table':[1.26,.46],bollard:[.13,.13]};
for(const s of structures){
  if(s.type==='dock'||s.id.startsWith('dock-'))continue;
  const [hw,hd]=fixtureSize[s.type];
  s.y=Math.max(s.y??-Infinity,groundSupport(s.x,s.z,s.yaw,hw,hd)+.025);
  if(s.type==='rod-holder'){
    const rod=LAKE_RODS.find(r=>r.spot&&`${r.spot}-holder`===s.id);
    if(rod){rod.y=s.y;rod.base.y=s.y;rod.pickup.y=s.y;}
  }
}
export const LAKE_STRUCTURES=Object.freeze(structures);
export const LAKE_SURFACE_MASKS=Object.freeze(structures.map(s=>{
  if(s.type==='dock'){
    const d=s.dock,mid=(d.deckStart+d.deckEnd)/2;
    return footprint(d.root.x+d.dir.x*mid,d.root.z+d.dir.z*mid,d.yaw,d.width/2,(d.deckEnd-d.deckStart)/2);
  }
  const [hw,hd]=fixtureSize[s.type];return footprint(s.x,s.z,s.yaw,hw,hd);
}));
const structureIndex=new Map();
for(const s of structures){if(!structureIndex.has(s.cellKey))structureIndex.set(s.cellKey,[]);structureIndex.get(s.cellKey).push(s);}
export function lakeStructuresForCell(c){return structureIndex.get(c.key)||[];}
export const LAKE_GROUND_PATCHES=Object.freeze([
  { id:parking.id,x:parking.x,z:parking.z,rx:parking.rx,rz:parking.rz,color:[.43,.51,.58],clearance:.05,seed:parking.seed },
]);

// ---------- Lightweight painted-wood geometry ----------
const srgb=(r,g,b)=>[Math.pow(r/255,2.2),Math.pow(g/255,2.2),Math.pow(b/255,2.2)];
const WOOD_BASE=srgb(107,88,70),WOOD_LIGHT=srgb(140,118,95),WOOD_DARK=srgb(69,57,45);
const WOOD_PALE=srgb(166,146,123),SNOW=srgb(226,238,246),SNOW_SHADE=srgb(200,219,234);
const mixColor=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
class WoodGeometry {
  constructor(originX,originZ){this.ox=originX;this.oz=originZ;this.pos=[];this.col=[];this.idx=[];}
  box(cx,cy,cz,sx,sy,sz,yaw,color,topColor=color) {
    const c=Math.cos(yaw),s=Math.sin(yaw),hx=sx/2,hy=sy/2,hz=sz/2;
    const corners=[[-hx,-hy,hz],[hx,-hy,hz],[hx,hy,hz],[-hx,hy,hz],[-hx,-hy,-hz],[hx,-hy,-hz],[hx,hy,-hz],[-hx,hy,-hz]];
    const faces=[[0,1,2,3,color],[5,4,7,6,color],[1,5,6,2,color],[4,0,3,7,color],[3,2,6,7,topColor],[4,5,1,0,color]];
    for(const face of faces) {
      const col=face[4],base=this.pos.length/3;
      for(let k=0;k<4;k++) {
        const v=corners[face[k]],lx=v[0],ly=v[1],lz=v[2];
        const wx=cx+lx*c+lz*s,wz=cz-lx*s+lz*c;
        this.pos.push(wx-this.ox,cy+ly,wz-this.oz);
        this.col.push(col[0],col[1],col[2]);
      }
      this.idx.push(base,base+1,base+2,base,base+2,base+3);
    }
  }
  geometry(THREE) {
    if(!this.pos.length) return null;
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(this.pos,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(this.col,3));
    g.setIndex(this.idx);g.computeVertexNormals();g.computeBoundingSphere();return g;
  }
}
const woodTone=(seed,i)=>mixColor(WOOD_BASE,WOOD_LIGHT,.22+hash2(seed,i*3.1,17)*.56);
const snowTone=(wood,t)=>mixColor(wood,SNOW,t);

function buildDock(g,dock) {
  const {root,width,length,deckY,yaw,seed}=dock;
  const dir=dock.dir,lat=dock.lateral;
  const at=(l,s)=>({x:root.x+lat.x*l+dir.x*s,z:root.z+lat.z*l+dir.z*s});
  const startS=-1.0,step=.375,plankW=.33;
  for(let s=startS;s<length;s+=step) {
    const i=Math.round((s-startS)/step),p=at(0,s),r=hash2(seed+i,i*2.7,31);
    const wood=woodTone(seed,i),top=(r<.17||s>length-1.6)?snowTone(wood,.62+r*.25):wood;
    g.box(p.x,deckY-.07,p.z,width-.05,.14,plankW,yaw,wood,top);
  }
  const deckStart=dock.deckStart??-1.165,deckEnd=dock.deckEnd??length-.18;
  const stringerStart=deckStart-.06,stringerEnd=deckEnd+.06;
  for(const l of [-width*.34,width*.34]) {
    const p=at(l,(stringerStart+stringerEnd)/2);
    g.box(p.x,deckY-.23,p.z,.16,.22,stringerEnd-stringerStart,yaw,WOOD_DARK);
  }
  for(let s=-.4;s<length;s+=3.4) {
    const p=at(0,s);g.box(p.x,deckY-.23,p.z,width-.12,.16,.16,yaw,WOOD_DARK);
  }
  const postStations=[-.75];
  for(let s=1.4;s<length-1;s+=3.9) postStations.push(s);
  postStations.push(length-.18);
  const extra=[];
  for(const st of dock.rodStations){extra.push(st-1.15,st+1.15);}
  const allPosts=[...new Set([...postStations,...extra])].sort((a,b)=>a-b);
  const postL=width/2-.12;
  const addPost=(l,s,thick=.20,topExtra=0)=>{
    const p=at(l,s),ground=heightAt(p.x,p.z),bottom=Math.min(LAKE_WATER_LEVEL-.7,ground-.34);
    const top=deckY+1.0+topExtra,mid=(top+bottom)/2,h=top-bottom;
    g.box(p.x,mid,p.z,thick,h,thick,yaw,WOOD_DARK);
    g.box(p.x,top+.03,p.z,thick+.05,.06,thick+.05,yaw,SNOW,SNOW);
  };
  for(const s of allPosts){addPost(postL,s);addPost(-postL,s);}
  // Handrails along both sides; open casting bays on the lake-facing side.
  for(const side of [1,-1]) {
    const l=side*postL;
    for(let i=1;i<allPosts.length;i++) {
      const s0=allPosts[i-1],s1=allPosts[i];
      const blocked=side>0&&dock.rodStations.some(st=>s0>=st-1.15-1e-4&&s1<=st+1.15+1e-4);
      if(blocked) continue;
      const seg=s1-s0-.20;
      if(seg<=.02) continue;
      const mid=(s0+s1)/2,p=at(l,mid);
      g.box(p.x,deckY+.85,p.z,.09,.12,seg,yaw,WOOD_LIGHT,snowTone(WOOD_LIGHT,.72));
    }
  }
  for(const st of dock.rodStations) {
    const holder=at(width/2-.95,st);
    g.box(holder.x,deckY+.04,holder.z,.52,.08,.62,yaw,WOOD_DARK);
    for(const off of [-.14,.14]) {
      const p=at(width/2-.95,st+off);
      g.box(p.x,deckY+.22,p.z,.34,.30,.10,yaw,WOOD_LIGHT,snowTone(WOOD_LIGHT,.38));
    }
  }
  // A final rail across the far end, between the end posts.
  const endL=at(0,length-.18);
  g.box(endL.x,deckY+.85,endL.z,width-.3,.12,.09,yaw,WOOD_LIGHT,snowTone(WOOD_LIGHT,.6));
}

const localPoint=(x,z,yaw,lx,lz)=>{const c=Math.cos(yaw),s=Math.sin(yaw);return {x:x+lx*c+lz*s,z:z-lx*s+lz*c};};
function addBench(g,b,baseY,ground) {
  for(const sx of [-.72,.72])for(const sz of [-.18,.18]) {
    const p=localPoint(b.x,b.z,b.yaw,sx,sz);
    const bottom=ground?ground(p.x,p.z)-.06:baseY;
    const top=baseY+.46;
    g.box(p.x,(bottom+top)/2,p.z,.12,top-bottom,.12,b.yaw,WOOD_DARK);
  }
  for(const sz of [-.13,.13]) {
    const p=localPoint(b.x,b.z,b.yaw,0,sz);
    g.box(p.x,baseY+.49,p.z,1.7,.08,.24,b.yaw,WOOD_LIGHT,WOOD_LIGHT);
  }
  const snowSeat=localPoint(b.x,b.z,b.yaw,-.1,0);
  g.box(snowSeat.x,baseY+.545,snowSeat.z,1.52,.035,.38,b.yaw,SNOW,SNOW);
  for(const sx of [-.72,.72]) {
    const p=localPoint(b.x,b.z,b.yaw,sx,-.24);
    g.box(p.x,baseY+.75,p.z,.11,.62,.11,b.yaw,WOOD_DARK);
    const arm=localPoint(b.x,b.z,b.yaw,sx*.98,-.02);
    g.box(arm.x,baseY+.68,arm.z,.08,.07,.55,b.yaw,WOOD_LIGHT,snowTone(WOOD_LIGHT,.4));
  }
  for(const yy of [.79,.99]) {
    const p=localPoint(b.x,b.z,b.yaw,0,-.25);
    g.box(p.x,baseY+yy,p.z,1.6,.18,.07,b.yaw,WOOD_LIGHT,yy===.99?snowTone(WOOD_LIGHT,.7):WOOD_LIGHT);
  }
}
function addCastPad(g,s,baseY) {
  for(const [i,lz] of [-.36,-.05,.26].entries()) {
    const p=localPoint(s.x,s.z,s.yaw,0,lz),wood=woodTone(3+i,i);
    g.box(p.x,baseY+.055,p.z,1.68,.10,.28,s.yaw,wood,i===2?wood:snowTone(wood,.28));
  }
}
function addRodHolder(g,b,baseY) {
  g.box(b.x,baseY+.05,b.z,.58,.10,.48,b.yaw,WOOD_DARK);
  for(const lx of [-.17,.17]) {
    const p=localPoint(b.x,b.z,b.yaw,lx,.10);
    g.box(p.x,baseY+.30,p.z,.11,.56,.13,b.yaw,WOOD_LIGHT,snowTone(WOOD_LIGHT,.45));
  }
  const lip=localPoint(b.x,b.z,b.yaw,0,.24);
  g.box(lip.x,baseY+.17,lip.z,.48,.12,.09,b.yaw,WOOD_DARK);
}
function addRodRack(g,b,baseY) {
  for(const lx of [-1.15,1.15]) {
    const p=localPoint(b.x,b.z,b.yaw,lx,0);
    g.box(p.x,baseY+.98,p.z,.14,1.95,.14,b.yaw,WOOD_DARK);
    g.box(p.x,baseY+1.98,p.z,.19,.06,.19,b.yaw,SNOW,SNOW);
  }
  for(const yy of [.55,1.02,1.48]) {
    const p=localPoint(b.x,b.z,b.yaw,0,.12);
    g.box(p.x,baseY+yy,p.z,2.6,.11,.13,b.yaw,WOOD_LIGHT,yy===1.48?snowTone(WOOD_LIGHT,.68):WOOD_LIGHT);
  }
}
function addPrepTable(g,b,baseY) {
  for(const sx of [-1.02,1.02])for(const sz of [-.29,.29]) {
    const p=localPoint(b.x,b.z,b.yaw,sx,sz);
    g.box(p.x,baseY+.46,p.z,.13,.92,.13,b.yaw,WOOD_DARK);
  }
  for(const [i,sz] of [-.29,0,.29].entries()) {
    const p=localPoint(b.x,b.z,b.yaw,0,sz),wood=woodTone(19+i,i);
    g.box(p.x,baseY+.93,p.z,2.48,.10,.27,b.yaw,wood,i===1?snowTone(wood,.48):wood);
  }
  for(const sz of [-.27,.27]) {
    const p=localPoint(b.x,b.z,b.yaw,0,sz);
    g.box(p.x,baseY+.28,p.z,2.2,.07,.25,b.yaw,WOOD_DARK);
  }
  const board=localPoint(b.x,b.z,b.yaw,-.35,.06);
  g.box(board.x,baseY+1.02,board.z,.58,.05,.38,b.yaw,WOOD_PALE,SNOW);
  const crate=localPoint(b.x,b.z,b.yaw,.68,0);
  g.box(crate.x,baseY+.47,crate.z,.66,.34,.42,b.yaw,WOOD_BASE,WOOD_LIGHT);
  const snowStrip=localPoint(b.x,b.z,b.yaw,.55,.12);
  g.box(snowStrip.x,baseY+1.0,snowStrip.z,.42,.035,.16,b.yaw,SNOW,SNOW);
}
function addBollard(g,b,baseY) {
  g.box(b.x,baseY+.43,b.z,.16,.86,.16,b.yaw,WOOD_DARK);
  g.box(b.x,baseY+.89,b.z,.21,.06,.21,b.yaw,SNOW,SNOW);
}
export function buildLakeStructuresGeometry(THREE,c,list,surface) {
  if(!list?.length) return null;
  const g=new WoodGeometry(c.centerX,c.centerZ);
  for(const s of list) {
    if(s.type==='dock') buildDock(g,s.dock);
    else {
      const baseY=s.y!==undefined?s.y:surface(s.x,s.z);
      if(s.type==='bench') addBench(g,s,baseY,s.id.startsWith('dock-')?null:surface);
      else if(s.type==='cast-pad') addCastPad(g,s,baseY);
      else if(s.type==='rod-holder') addRodHolder(g,s,baseY);
      else if(s.type==='rod-rack') addRodRack(g,s,baseY);
      else if(s.type==='prep-table') addPrepTable(g,s,baseY);
      else if(s.type==='bollard') addBollard(g,s,baseY);
    }
  }
  return g.geometry(THREE);
}

// ---------- GPU surface geometry ----------
export function createLakeWaterGeometry(THREE) {
  const segments=160,rings=[.15,.30,.45,.60,.74,.86,.96,1.05,1.14,1.24,1.34];
  const positions=[LAKE_SHAPE.x,LAKE_WATER_LEVEL,LAKE_SHAPE.z],depths=[Math.max(0,Math.min(1,(LAKE_WATER_LEVEL-heightAt(LAKE_SHAPE.x,LAKE_SHAPE.z))/LAKE_DEPTH_SPAN))],indices=[];
  for(const m of rings) for(let i=0;i<segments;i++) {
    const p=lakePoint(i/segments*TAU,m);
    positions.push(p.x,LAKE_WATER_LEVEL,p.z);
    depths.push(Math.max(0,Math.min(1,(LAKE_WATER_LEVEL-heightAt(p.x,p.z))/LAKE_DEPTH_SPAN)));
  }
  for(let i=0;i<segments;i++) indices.push(0,1+(i+1)%segments,1+i);
  for(let r=0;r<rings.length-1;r++) for(let i=0;i<segments;i++) {
    const a=1+r*segments+i,b=1+r*segments+(i+1)%segments,d=a+segments,e=b+segments;
    indices.push(a,b,d,b,e,d);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('aDepth',new THREE.Float32BufferAttribute(depths,1));
  g.setIndex(indices);g.computeBoundingSphere();g.computeBoundingBox();return g;
}
export function createLakeIceGeometry(THREE) {
  const segments=192;
  const radii=[[-0.035,-.070],[-0.005,-.022],[0.025,0],[0.40,0],[0.75,0],[1.0,0]];
  const positions=[],uvs=[],indices=[];
  const shelf=[];
  for(let i=0;i<=segments;i++) {
    const a=i/segments*TAU,inner=lakeIceInner(a);
    let outer=inner+.02;
    for(let m=inner+.02;m<=1.36;m+=.015) {
      const p=lakePoint(a,m);
      if(heightAt(p.x,p.z)>=LAKE_ICE_LEVEL+.025){outer=m;break;}
      outer=m;
    }
    const hasShelf=outer>inner+.045;
    shelf.push({a,inner,outer,hasShelf});
  }
  for(let i=0;i<=segments;i++) {
    const s=shelf[i];
    for(let r=0;r<radii.length;r++) {
      const [offset,relY]=radii[r];
      let m,frac;
      if(r<=2){m=s.inner+offset;frac=0;}
      else {m=s.inner+.025+(s.outer-s.inner-.025)*(r-2)/(radii.length-3);frac=1;}
      if(r>2&&s.outer<=s.inner+.025) m=s.inner+.025+(r-2)*.004;
      const p=lakePoint(s.a,m);
      const y=s.hasShelf||r<=1?LAKE_ICE_LEVEL+relY:LAKE_WATER_LEVEL-.025-(r-2)*.003;
      positions.push(p.x,y,p.z);
      uvs.push((p.x-LAKE_SHAPE.x)/(2*LAKE_SHAPE.rx*.985)+.5,(p.z-LAKE_SHAPE.z)/(2*LAKE_SHAPE.rz*.985)+.5);
    }
  }
  const row=radii.length;
  for(let i=0;i<segments;i++) for(let r=0;r<row-1;r++) {
    const a=i*row+r,b=a+1,d=(i+1)*row+r,e=d+1;
    indices.push(a,d,b,b,d,e);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  g.setIndex(indices);g.computeVertexNormals();g.computeBoundingSphere();g.computeBoundingBox();return g;
}

export const LAKE_WATER_VERTEX=`
attribute float aDepth;
varying vec3 vWorld;
varying float vDepth;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vDepth = aDepth;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
export const LAKE_WATER_FRAGMENT_HIGH=`
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uFoam;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
varying vec3 vWorld;
varying float vDepth;
void main() {
  float d = clamp(vDepth, 0.0, 1.0);
  vec3 col = mix(uShallow, uDeep, smoothstep(0.03, 0.72, d));
  vec2 p = vWorld.xz;
  // Winter ripples: two long, low-amplitude swells whose phase is bent by the
  // other axis, plus a slow cross-swell. Even harmonics of the shared phase
  // break up the repeat without adding texture work or extra looks.
  float phase = p.x * 0.47 + uTime * 0.34 + sin(p.y * 0.19) * 2.3;
  float swell = sin(phase) * 0.54 + sin(phase * 2.0 + 1.7) * 0.14;
  float cross = sin(p.y * 0.31 - uTime * 0.23 + sin(p.x * 0.16) * 1.9) * 0.32;
  col += vec3(0.040, 0.092, 0.104) * (swell + cross) * (0.30 + 0.70 * d);
  // Wind-drift sheen replacing the hard sparkle grid, so nothing reads as a pattern.
  float drift = pow(max(0.0, swell * 0.5 + 0.5) * max(0.0, cross * 0.5 + 0.5), 3.0);
  col += vec3(0.38, 0.50, 0.52) * drift * 0.16 * d;
  float rim = 1.0 - smoothstep(0.0, 0.10, d);
  float foamWave = 0.58 + 0.07 * sin(uTime * 0.42 + phase * 0.6);
  col = mix(col, uFoam, rim * foamWave);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  float fogF = smoothstep(uFogNear, uFogFar, length(cameraPosition - vWorld));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, fogF);
}`;
export const LAKE_WATER_FRAGMENT_LOW=`
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uFoam;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
varying vec3 vWorld;
varying float vDepth;
void main() {
  float d = clamp(vDepth, 0.0, 1.0);
  vec3 col = mix(uShallow, uDeep, smoothstep(0.04, 0.78, d));
  vec2 p = vWorld.xz;
  float phase = p.x * 0.29 + uTime * 0.24 + sin(p.y * 0.15) * 1.6;
  float w = sin(phase) * 0.7 + sin(phase * 2.0 + 1.7) * 0.3;
  col += vec3(0.028, 0.062, 0.072) * w * (0.30 + 0.70 * d);
  float rim = 1.0 - smoothstep(0.0, 0.12, d);
  col = mix(col, uFoam, rim * 0.62);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  float fogF = smoothstep(uFogNear, uFogFar, length(cameraPosition - vWorld));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, fogF);
}`;
export function createLakeWaterMaterial(THREE,{low=false}={}) {
  const uniforms={
    uTime:{value:0},
    uDeep:{value:new THREE.Color(0x0b4767)},
    uShallow:{value:new THREE.Color(0x3fa7b6)},
    uFoam:{value:new THREE.Color(0xd8edf2)},
    uFogColor:{value:new THREE.Vector3(.659,.812,.910)},
    uFogNear:{value:140},
    uFogFar:{value:520},
  };
  const material=new THREE.ShaderMaterial({
    uniforms,vertexShader:LAKE_WATER_VERTEX,
    fragmentShader:low?LAKE_WATER_FRAGMENT_LOW:LAKE_WATER_FRAGMENT_HIGH,
    side:THREE.FrontSide,
  });
  material.name=low?'lake-water-low':'lake-water-high';
  material.userData.lakeWater={low,uniforms};
  return material;
}

// ---------- Future gameplay metadata only (no UI or runtime mechanics) ----------
export function buildLakeGameplayMetadata() {
  const coverage=measureLakeCoverage();
  const boundary=[];
  for(let i=0;i<72;i++) {
    const angle=i/72*TAU,inner=lakeIceInner(angle),p=lakePoint(angle,inner);
    boundary.push({angle:+angle.toFixed(4),innerMetric:+inner.toFixed(4),x:+p.x.toFixed(2),z:+p.z.toFixed(2)});
  }
  const zones=[
    ...LAKE_DOCKS.flatMap(d=>d.interactionZones),
    ...LAKE_SPOTS.map(s=>s.interactionZone),
    ...LAKE_CABIN.interactionZones,
  ];
  return {
    version:1,
    region:'frozen-lake',
    surface:{waterLevel:LAKE_WATER_LEVEL,iceLevel:LAKE_ICE_LEVEL,depthSpan:LAKE_DEPTH_SPAN},
    coverage:{openWater:+coverage.openWater.toFixed(3),shoreIce:+coverage.shoreIce.toFixed(3)},
    lake:{center:{x:LAKE_SHAPE.x,z:LAKE_SHAPE.z},radii:{x:LAKE_SHAPE.rx,z:LAKE_SHAPE.rz}},
    docks:LAKE_DOCKS.map(d=>({id:d.id,name:d.name,root:d.root,end:d.end,deckY:d.deckY,width:d.width,length:d.length,yaw:d.yaw,
      access:d.access,rodStations:d.rods.map(r=>({rodId:r.id,standing:r.standing,base:r.base,castDirection:r.castDirection})),
      interactionZones:d.interactionZones})),
    fishingSpots:LAKE_SPOTS.map(s=>({id:s.id,name:s.name,stand:s.stand,castDirection:s.castDirection,
      castTarget:s.castTarget,rodBase:s.rodBase,rodId:s.rod.id,bench:s.bench,accessPath:s.accessPath,
      interactionZone:s.interactionZone})),
    rodPickups:LAKE_RODS.map(r=>({id:r.id,group:r.group,dock:r.dock,spot:r.spot,holder:r.holder,
      base:r.base,pickup:r.pickup,yaw:r.yaw,scale:r.scale,castDirection:r.castDirection})),
    cabin:{id:LAKE_CABIN.id,x:LAKE_CABIN.x,y:LAKE_CABIN.y,z:LAKE_CABIN.z,yaw:LAKE_CABIN.yaw,scale:LAKE_CABIN.scale,
      front:LAKE_CABIN.front,parking:LAKE_CABIN.parking,prepArea:LAKE_CABIN.prepArea,rodRack:LAKE_CABIN.rodRack,
      bench:LAKE_CABIN.bench,pathLink:LAKE_CABIN.pathLink},
    waterIceBoundary:{samples:boundary,note:'open water inside innerMetric; shore ice between innerMetric and the terrain ice rim'},
    interactionZones:zones,
    counts:{rods:LAKE_RODS.length,docks:LAKE_DOCKS.length,fishingSpots:LAKE_SPOTS.length,structureMeshes:structureIndex.size},
  };
}
let metadataCache=null;
export function lakeGameplayMetadata(){if(!metadataCache)metadataCache=buildLakeGameplayMetadata();return metadataCache;}
export const LAKE_GAMEPLAY_METADATA=lakeGameplayMetadata();
