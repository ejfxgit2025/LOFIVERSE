// Phase 04.2L Pinewood Pond: a small, fully unfrozen freshwater fishing pond.
// Reuses the existing wood geometry helpers, the lake water shader family and
// the optimized fishing-rod GLB. Pure data + lightweight geometry only; no new
// dependencies, no extra render passes.
import { cellAt } from './config.js';
import { heightAt, hash2 } from './terrain.js';
import { POND, pondMetric } from './layout.js';

// Re-exported so the runtime can import pond world data from one module.
export { POND };
import { lakeRodPlacement, createLakeWaterMaterial } from './lake.js';

export const POND_WATER_LEVEL=POND.level;
export const POND_DEPTH_SPAN=2.4;
export const POND_SEGMENTS=72;

// ---------- shoreline & water geometry ----------
export function pondPoint(angle,metric=1) {
  const a=Math.atan2(Math.sin(angle),Math.cos(angle));
  const r=1+0.085*Math.sin(a*3+0.7)+0.05*Math.cos(a*5-1.2);
  return { x:POND.x+Math.cos(a)*POND.rx*metric*r, z:POND.z+Math.sin(a)*POND.rz*metric*r };
}
export const POND_SHORE=Object.freeze(Array.from({length:POND_SEGMENTS},(_,i)=>pondPoint(i/POND_SEGMENTS*Math.PI*2,1)));

// One flat water disc plus a shallow-to-deep depth ramp. Two rings of blending
// keep the turquoise shallows reading naturally into the deeper centre.
export function createPondWaterGeometry(THREE) {
  const rings=[0.18,0.36,0.54,0.70,0.84,0.94,1.02];
  const positions=[POND.x,POND_WATER_LEVEL,POND.z];
  const depths=[1];
  const indices=[];
  for(const m of rings) for(let i=0;i<POND_SEGMENTS;i++) {
    const p=pondPoint(i/POND_SEGMENTS*Math.PI*2,m);
    positions.push(p.x,POND_WATER_LEVEL,p.z);
    depths.push(Math.max(0,Math.min(1,(POND_WATER_LEVEL-heightAt(p.x,p.z))/POND_DEPTH_SPAN)));
  }
  for(let i=0;i<POND_SEGMENTS;i++) indices.push(0,1+(i+1)%POND_SEGMENTS,1+i);
  for(let r=0;r<rings.length-1;r++) for(let i=0;i<POND_SEGMENTS;i++) {
    const a=1+r*POND_SEGMENTS+i,b=1+r*POND_SEGMENTS+(i+1)%POND_SEGMENTS;
    const d=a+POND_SEGMENTS,e=b+POND_SEGMENTS;
    indices.push(a,b,d,b,e,d);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('aDepth',new THREE.Float32BufferAttribute(depths,1));
  g.setIndex(indices); g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

// ---------- dock ----------
// One small wooden dock reaching from the west bank into open water.
const DOCK_DEF={ root:{x:0,z:0}, angle:Math.PI, length:11.5, width:2.6 };
const dockRootDeg=Math.PI;      // westward from centre => east bank points inward
function buildDock() {
  // Root sits on the shore at the chosen bearing; the deck runs inward.
  const shore=pondPoint(DOCK_DEF.angle,1.02);
  const inward={ x:(POND.x-shore.x), z:(POND.z-shore.z) };
  const len=Math.hypot(inward.x,inward.z);
  const dir={ x:inward.x/len, z:inward.z/len };
  const lateral={ x:dir.z, z:-dir.x };
  const root={ x:shore.x, z:shore.z, y:heightAt(shore.x,shore.z) };
  const end={ x:root.x+dir.x*DOCK_DEF.length, z:root.z+dir.z*DOCK_DEF.length };
  const deckY=POND_WATER_LEVEL+0.62;
  const at=(l,s)=>({ x:root.x+lateral.x*l+dir.x*s, z:root.z+lateral.z*l+dir.z*s });
  const yaw=Math.atan2(dir.x,dir.z);
  const rodStation=7.4;
  const holder=at(DOCK_DEF.width/2-0.95,rodStation);
  const stand=at(0.1,rodStation);
  const placement=lakeRodPlacement(holder.x,holder.z,-lateral.x,-lateral.z,1);
  return {
    id:'pinewood-dock', name:'Pinewood dock',
    root,end,deckY,width:DOCK_DEF.width,length:DOCK_DEF.length,dir,lateral,yaw,
    rodStation,
    rod:{ id:'rod-pond-dock', group:'pond', dock:'pinewood-dock', spot:null,
      x:placement.x, z:placement.z, y:deckY, yaw:placement.yaw, scale:1, holder:true,
      base:{ x:holder.x, y:deckY, z:holder.z },
      pickup:{ x:holder.x, y:deckY, z:holder.z, radius:1.25 },
      castDirection:{ x:-lateral.x, z:-lateral.z },
      standing:{ x:stand.x, y:deckY, z:stand.z, station:rodStation } },
    access:[
      { id:'pinewood-dock-landing', type:'dock-access', x:root.x, z:root.z, y:root.y, radius:2.6 },
      { id:'pinewood-dock-end', type:'dock-access', x:end.x, z:end.z, y:deckY, radius:2.4 },
    ],
  };
}
export const POND_DOCK=Object.freeze(buildDock());
export { createLakeWaterMaterial };



// Deterministic painted-wood tone, matching the Frozen Lake structures.
const srgb=(r,g,b)=>[Math.pow(r/255,2.2),Math.pow(g/255,2.2),Math.pow(b/255,2.2)];
const WOOD=srgb(104,84,64), WOOD_LIGHT=srgb(136,114,90), WOOD_DARK=srgb(66,54,42);
const SNOW=srgb(226,238,246);

// A small plank dock with grounded support posts. Built once; the mesh is shared
// by every chunk the pond touches (normally one).
export function buildPondDockGeometry(THREE, surface=heightAt) {
  const d=POND_DOCK, pos=[], col=[], idx=[];
  const push=(cx,cy,cz,sx,sy,sz,yaw,color,topColor=color)=>{
    const c=Math.cos(yaw),s=Math.sin(yaw),hx=sx/2,hy=sy/2,hz=sz/2;
    const corners=[[-hx,-hy,hz],[hx,-hy,hz],[hx,hy,hz],[-hx,hy,hz],[-hx,-hy,-hz],[hx,-hy,-hz],[hx,hy,-hz],[-hx,hy,-hz]];
    const faces=[[0,1,2,3,color],[5,4,7,6,color],[1,5,6,2,color],[4,0,3,7,color],[3,2,6,7,topColor],[4,5,1,0,color]];
    for(const f of faces) { const base=pos.length/3;
      for(let k=0;k<4;k++) { const v=corners[f[k]],lx=v[0],ly=v[1],lz=v[2];
        pos.push(cx+lx*c+lz*s,cy+ly,cz-lx*s+lz*c); col.push(...f[4]); }
      idx.push(base,base+1,base+2,base,base+2,base+3);
    }
  };
  const at=(l,s)=>({ x:d.root.x+d.lateral.x*l+d.dir.x*s, z:d.root.z+d.lateral.z*l+d.dir.z*s });
  // Deck planks.
  const step=0.36, plankW=0.32;
  for(let s=-0.4;s<d.length;s+=step) {
    const p=at(0,s), weather=hash2(Math.round(s*10),3,7);
    const top=weather<0.28?SNOW:WOOD_LIGHT;
    push(p.x,d.deckY-0.06,p.z,d.width-0.05,0.12,plankW,d.yaw,WOOD,top);
  }
  // Stringers.
  for(const l of [-d.width*0.34,d.width*0.34]) {
    const p=at(l,d.length/2-0.4);
    push(p.x,d.deckY-0.20,p.z,0.15,0.20,d.length+0.8,d.yaw,WOOD_DARK);
  }
  // Grounded posts: every post reaches real terrain, never specks in the water.
  const postL=d.width/2-0.14;
  for(let s=0.4;s<d.length;s+=2.7) for(const l of [postL,-postL]) {
    const p=at(l,s), ground=surface(p.x,p.z);
    const top=d.deckY+0.55, bottom=Math.min(POND_WATER_LEVEL-0.5,ground-0.5);
    push(p.x,(top+bottom)/2,p.z,0.16,top-bottom,0.16,d.yaw,WOOD_DARK);
    push(p.x,top+0.02,p.z,0.20,0.05,0.20,d.yaw,SNOW,SNOW);
  }
  // End rail + rod holder tray.
  const endL=at(0,d.length-0.12);
  push(endL.x,d.deckY+0.5,endL.z,d.width-0.3,0.10,0.09,Math.PI/2+d.yaw,WOOD_LIGHT);
  const holder=at(d.width/2-0.95,d.rodStation);
  push(holder.x,d.deckY+0.05,holder.z,0.48,0.07,0.55,d.yaw,WOOD_DARK);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}

// The PINEWOOD POND sign: two posts and a board.
export function buildPondSignGeometry(THREE) {
  const pos=[], col=[], idx=[];
  const push=(cx,cy,cz,sx,sy,sz,yaw,color,topColor=color)=>{
    const c=Math.cos(yaw),s=Math.sin(yaw),hx=sx/2,hy=sy/2,hz=sz/2;
    const corners=[[-hx,-hy,hz],[hx,-hy,hz],[hx,hy,hz],[-hx,hy,hz],[-hx,-hy,-hz],[hx,-hy,-hz],[hx,hy,-hz],[-hx,hy,-hz]];
    const faces=[[0,1,2,3,color],[5,4,7,6,color],[1,5,6,2,color],[4,0,3,7,color],[3,2,6,7,topColor],[4,5,1,0,color]];
    for(const f of faces) { const base=pos.length/3;
      for(let k=0;k<4;k++) { const v=corners[f[k]],lx=v[0],ly=v[1],lz=v[2];
        pos.push(cx+lx*c+lz*s,cy+ly,cz-lx*s+lz*c); col.push(...f[4]); }
      idx.push(base,base+1,base+2,base,base+2,base+3);
    }
  };
  const { x,y,z,yaw }=POND_SIGN;
  const c=Math.cos(yaw), s=Math.sin(yaw);
  const side=(l)=>({ x:x+l*c, z:z-l*s });
  for(const l of [-0.75,0.75]) { const p=side(l);
    push(p.x,y+0.85,p.z,0.11,1.7,0.11,yaw,WOOD_DARK);
    push(p.x,y+1.72,p.z,0.15,0.05,0.15,yaw,SNOW,SNOW);
  }
  // Board with a snow cap.
  push(x,y+1.45,z,1.95,0.62,0.10,yaw,WOOD_LIGHT);
  push(x,y+1.79,z,2.02,0.07,0.14,yaw,SNOW,SNOW);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}

// ---------- two shoreline fishing spots ----------
const SPOT_ANGLES=[Math.PI*0.62, Math.PI*1.38];
function buildSpot(index,angle) {
  const id=['pinewood-west-bank','pinewood-south-bank'][index];
  const name=['West Bank','South Bank'][index];
  // Dry standing point just outside the water line.
  let stand=null;
  for(let m=1.02;m<=1.35;m+=0.005) {
    const p=pondPoint(angle,m), h=heightAt(p.x,p.z);
    if(h>=POND_WATER_LEVEL+0.22) { stand={ ...p, y:h, metric:m }; break; }
  }
  if(!stand) throw Error(`No dry stand for pond spot ${id}`);
  const tx=POND.x-stand.x, tz=POND.z-stand.z;
  const tl=Math.hypot(tx,tz), ux=tx/tl, uz=tz/tl;
  // Cast toward open water: step in until the target is clearly submerged.
  let target=null;
  for(let d=4;d<=14;d+=0.25) {
    const x=stand.x+ux*d, z=stand.z+uz*d, h=heightAt(x,z);
    if(h<POND_WATER_LEVEL-0.5) { target={ x, z, y:h }; break; }
  }
  if(!target) throw Error(`No open cast target for pond spot ${id}`);
  const perp={ x:-uz, z:ux };
  const holder={ x:stand.x+perp.x*0.85, z:stand.z+perp.z*0.85 };
  holder.y=heightAt(holder.x,holder.z);
  const lx=target.x-holder.x, lz=target.z-holder.z, ll=Math.hypot(lx,lz);
  const lean={ x:lx/ll, z:lz/ll };
  const placement=lakeRodPlacement(holder.x,holder.z,lean.x,lean.z,1);
  const bench={ x:stand.x-ux*1.5+perp.x*0.2, z:stand.z-uz*1.5+perp.z*0.2 };
  bench.y=heightAt(bench.x,bench.z);
  bench.yaw=Math.atan2(ux,uz);
  return {
    id, name, index, angle,
    stand:{ x:stand.x, y:stand.y, z:stand.z, metric:stand.metric },
    castDirection:{ x:ux, z:uz },
    castTarget:{ x:target.x, y:target.y, z:target.z,
      distance:Math.hypot(target.x-stand.x,target.z-stand.z) },
    rod:{ id:`rod-pond-${id}`, group:'pond', dock:null, spot:id,
      x:placement.x, z:placement.z, y:holder.y, yaw:placement.yaw, scale:1, holder:true,
      base:{ x:holder.x, y:holder.y, z:holder.z },
      pickup:{ x:holder.x, y:holder.y, z:holder.z, radius:1.25 },
      castDirection:{ x:ux, z:uz },
      target:{ x:target.x, y:target.y, z:target.z },
      standing:{ x:stand.x, y:stand.y, z:stand.z } },
    rodHolder:{ ...holder, yaw:Math.atan2(lean.x,lean.z) },
    bench:{ ...bench },
    interactionZone:{ id:`pond-spot-${id}`, type:'fishing-spot',
      x:stand.x, z:stand.z, y:stand.y, radius:3.0 },
  };
}
export const POND_SPOTS=Object.freeze(SPOT_ANGLES.map((a,i)=>buildSpot(i,a)));

// ---------- the fishing sign ----------
const signAngle=Math.PI*1.06;
const signPos=pondPoint(signAngle,1.30);
export const POND_SIGN=Object.freeze({
  id:'pinewood-sign', type:'fishing-sign', name:'PINEWOOD POND',
  x:signPos.x, z:signPos.z, y:heightAt(signPos.x,signPos.z),
  yaw:Math.atan2(POND.x-signPos.x,POND.z-signPos.z),
});

// ---------- exactly three rods ----------
export const POND_RODS=Object.freeze([POND_DOCK.rod,...POND_SPOTS.map(s=>s.rod)]);

// ---------- access trail to the peaks-military road ----------
function buildTrail() {
  const pts=[];
  const from=POND.trail, to=pondPoint(Math.PI*1.02,1.35);
  const steps=9;
  for(let i=0;i<=steps;i++) {
    const t=i/steps;
    // Gentle S-curve so it reads as a natural footpath, not a straight line.
    const wob=Math.sin(t*Math.PI)*3.2;
    const x=from.x+(to.x-from.x)*t+wob*0.6;
    const z=from.z+(to.z-from.z)*t+wob;
    pts.push({ x:+x.toFixed(2), z:+z.toFixed(2) });
  }
  return pts;
}
export const POND_TRAIL=Object.freeze(buildTrail());

// Navigation: the landmark, its shoreline and its access trail. Exported as
// plain data so the shared map can draw them without touching chunk code.
export const POND_NAV=Object.freeze({
  id:POND.id, name:POND.name, category:'fishing',
  x:POND.x, z:POND.z, y:POND.level,
  radius:Math.max(POND.rx,POND.rz),
  shoreline:POND_SHORE.map(p=>({ x:+p.x.toFixed(1), z:+p.z.toFixed(1) })),
  trail:POND_TRAIL.map(p=>({ ...p })),
  dockAt:{ x:POND_DOCK.end.x, z:POND_DOCK.end.z },
  spots:POND_SPOTS.map(s=>({ id:s.id, name:s.name, x:s.stand.x, z:s.stand.z })),
});

// ---------- scenery props (reuse existing optimized GLBs) ----------
export const POND_PROPS=Object.freeze((()=>{
  const out=[];
  // Mixed winter trees ringing the bank, deterministic and sparse.
  for(let i=0;i<14;i++) {
    const a=(i/14)*Math.PI*2 + 0.31;
    const m=1.42+hash2(i*7,3,11)*0.28;
    const p=pondPoint(a,m);
    const species=i%4===0?'oak':i%7===3?'deadTree':'tree';
    out.push({ id:species, x:p.x, z:p.z, yaw:hash2(i,5,17)*6.28, scale:0.85+hash2(i,9,23)*0.4 });
  }
  // Natural boulder scatter along the shoreline.
  for(let i=0;i<9;i++) {
    const a=(i/9)*Math.PI*2+1.1;
    const p=pondPoint(a,1.06+hash2(i,2,29)*0.10);
    out.push({ id:'boulder', x:p.x, z:p.z, yaw:hash2(i,4,31)*6.28, scale:0.55+hash2(i,6,37)*0.5 });
  }
  return out;
})());

// ---------- chunk attachment ----------
function chunkKey(x,z) { const c=cellAt(x,z); if(!c) throw Error('Pond element outside world'); return c.key; }
const pondCells=new Set();
for(const p of [...POND_SHORE,...POND_PROPS,...POND_TRAIL]) pondCells.add(chunkKey(p.x,p.z));

export function pondAppliesToCell(c) { return pondCells.has(c.key); }
// The pond's geometry belongs to whichever chunks it touches.
export const POND_DOCK_APPLIES=c=>pondCells.has(c.key);
// True inside the water body plus a small margin: used to thin scattered
// scenery so nothing floats in or clips the pond.
export const inPondFootprint=(x,z)=>pondMetric(x,z)<1.18;
export function pondPropsForCell(c) { return pondAppliesToCell(c)?POND_PROPS.filter(p=>chunkKey(p.x,p.z)===c.key):[]; }
export function pondTrailsForCell(c) { return pondAppliesToCell(c)?[POND_TRAIL]:[]; }

// ---------- future gameplay metadata (no mechanics wired) ----------
export function buildPondMetadata() {
  const zones=[
    ...POND_DOCK.access,
    ...POND_SPOTS.map(s=>s.interactionZone),
    { id:'pinewood-sign-zone', type:'sign', x:POND_SIGN.x, z:POND_SIGN.z, y:POND_SIGN.y, radius:2.4 },
  ];
  return {
    version:1,
    id:POND.id, name:POND.name,
    surface:{ waterLevel:POND_WATER_LEVEL, depthSpan:POND_DEPTH_SPAN, frozen:false },
    centre:{ x:POND.x, z:POND.z },
    extents:{ x:POND.rx*2, z:POND.rz*2 },
    shoreline:POND_SHORE.map(p=>({ x:+p.x.toFixed(2), z:+p.z.toFixed(2) })),
    dock:{ id:POND_DOCK.id, name:POND_DOCK.name, root:POND_DOCK.root, end:POND_DOCK.end,
      deckY:POND_DOCK.deckY, width:POND_DOCK.width, length:POND_DOCK.length,
      rodStation:POND_DOCK.rodStation, access:POND_DOCK.access },
    fishingSpots:POND_SPOTS.map(s=>({ id:s.id, name:s.name, stand:s.stand,
      castDirection:s.castDirection, castTarget:s.castTarget, rodBase:s.rod.base,
      rodId:s.rod.id, bench:s.bench, interactionZone:s.interactionZone })),
    sign:{ id:POND_SIGN.id, text:POND_SIGN.name, x:POND_SIGN.x, z:POND_SIGN.z, y:POND_SIGN.y },
    rodPickups:POND_RODS.map(r=>({ id:r.id, group:r.group, dock:r.dock, spot:r.spot,
      holder:r.holder, base:r.base, pickup:r.pickup, yaw:r.yaw, scale:r.scale,
      castDirection:r.castDirection })),
    trail:{ points:POND_TRAIL, roadJoin:{ x:POND.trail.x, z:POND.trail.z } },
    interactionZones:zones,
    counts:{ rods:POND_RODS.length, spots:POND_SPOTS.length, docks:1 },
  };
}
let metaCache=null;
export function pondMetadata() { if(!metaCache) metaCache=buildPondMetadata(); return metaCache; }
