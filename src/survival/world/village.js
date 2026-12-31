// Phase 04.2N FROSTWOOD VILLAGE: an abandoned rural settlement on the flat
// snowfield south-west of B-01. Built ONLY from existing optimized production
// GLBs. Pure data; every object is grounded on the terrain at build time.
import { cellAt } from './config.js';
import { heightAt, hash2 } from './terrain.js';
import { VILLAGE } from './layout.js';

const { x:VX, z:VZ } = VILLAGE;
// Local frame: +X east, +Z south (world axes, no rotation).
const P=(ex,ez)=>({ x:VX+ex, z:VZ+ez });

// ---------- the 11 residential buildings ----------
// Deliberately NOT a grid: each home has its own orientation, setback and yard,
// clustered around a winding lane. Fronts face the lane or a driveway.
const HOMES=[
  // --- 3 brown houses ---
  { id:'house', ex:-46, ez:-26, yaw:0.52,  scale:1.00, yard:'garden' },
  { id:'house', ex:-14, ez:-40, yaw:-0.28, scale:0.96, yard:'driveway' },
  { id:'house', ex:34,  ez:-33, yaw:1.34,  scale:1.04, yard:'garden' },
  // --- 3 red brick houses ---
  { id:'houseRed', ex:-52, ez:8,   yaw:1.92, scale:1.02, yard:'driveway' },
  { id:'houseRed', ex:2,   ez:14,  yaw:-0.62, scale:0.98, yard:'garden' },
  { id:'houseRed', ex:48,  ez:6,   yaw:2.44, scale:1.00, yard:'driveway' },
  // --- 3 blue wooden houses ---
  { id:'houseBlue', ex:-30, ez:38,  yaw:0.14, scale:1.03, yard:'garden' },
  { id:'houseBlue', ex:22,  ez:42,  yaw:-1.16, scale:0.97, yard:'driveway' },
  { id:'houseBlue', ex:58,  ez:36,  yaw:0.86,  scale:1.01, yard:'garden' },
  // --- 2 snowy log cabins (the old mill end of the village) ---
  { id:'cabin', ex:-68, ez:-4,  yaw:1.62, scale:1.42, yard:'driveway' },
  { id:'cabin', ex:-64, ez:30,  yaw:0.72, scale:1.34, yard:'garden' },
];

// Footprint half-extents per asset (metres, from the asset manifest).
const FOOT={ house:[8.1272,8.1272], houseRed:[7.7808,6.4031], houseBlue:[6.7789,8],
  cabin:[4.2963,4.4283] };

export const VILLAGE_HOMES=Object.freeze(HOMES.map((h,i)=>{
  const pos=P(h.ex,h.ez);
  const [fw,fh]=FOOT[h.id];
  return {
    ...h,
    x:+pos.x.toFixed(2), z:+pos.z.toFixed(2), y:+heightAt(pos.x,pos.z).toFixed(2),
    halfW:+(fw*h.scale/2).toFixed(2), halfD:+(fh*h.scale/2).toFixed(2),
    village:VILLAGE.id, index:i,
  };
}));

// ---------- the winding village lane ----------
// Enters from the road join, curves through the houses and loops at the centre.
export const VILLAGE_LANE=Object.freeze((()=>{
  const start=VILLAGE.roadJoin;
  const key=[
    P(-6,-58), P(-10,-38), P(-18,-18), P(-22,4), P(-14,22), P(4,32),
    P(26,30), P(44,16), P(46,-6), P(30,-24), P(8,-30), P(-2,-18), P(2,0),
  ];
  // Catmull-Rom sampling for a natural, evenly-spaced winding lane.
  const pts=[{ x:+start.x.toFixed(2), z:+start.z.toFixed(2) }];
  const chain=[{ x:start.x, z:start.z }, ...key];
  for(let i=0;i<chain.length-1;i++) {
    const a=chain[Math.max(0,i-1)], b=chain[i], c=chain[i+1], d=chain[Math.min(chain.length-1,i+2)];
    const steps=Math.max(2,Math.ceil(Math.hypot(c.x-b.x,c.z-b.z)/7));
    for(let s=0;s<steps;s++) {
      const t=s/steps, t2=t*t, t3=t2*t;
      const f=k=>0.5*((2*b[k])+(-a[k]+c[k])*t+(2*a[k]-5*b[k]+4*c[k]-d[k])*t2+(-a[k]+3*b[k]-3*c[k]+d[k])*t3);
      pts.push({ x:+f('x').toFixed(2), z:+f('z').toFixed(2) });
    }
  }
  return pts;
})());

// ---------- central gathering area ----------
// A small square where the lane loops, with a sign, lights and a bench ring.
const C=VILLAGE_LANE[Math.floor(VILLAGE_LANE.length*0.62)] || P(0,0);
export const VILLAGE_SQUARE=Object.freeze({ x:+C.x.toFixed(2), z:+C.z.toFixed(2), radius:13 });

// ---------- driveways, gardens and pedestrian paths ----------
function line(from,to,steps=4) {
  const out=[];
  for(let i=0;i<=steps;i++) {
    const t=i/steps;
    out.push({ x:+(from.x+(to.x-from.x)*t).toFixed(2), z:+(from.z+(to.z-from.z)*t).toFixed(2) });
  }
  return out;
}
function nearestOnLane(x,z) {
  let best=VILLAGE_LANE[0], bd=Infinity;
  for(const p of VILLAGE_LANE){ const d=Math.hypot(p.x-x,p.z-z); if(d<bd){bd=d;best=p;} }
  return best;
}
export const VILLAGE_PATHS=Object.freeze([
  // Driveway from each home's front to the lane.
  ...VILLAGE_HOMES.map(h=>{
    const fwd={ x:Math.sin(h.yaw), z:Math.cos(h.yaw) };
    const front={ x:h.x+fwd.x*(h.halfD+1.6), z:h.z+fwd.z*(h.halfD+1.6) };
    return line(front,nearestOnLane(front.x,front.z),3);
  }),
  // Footpaths around the square.
  line(P(-2,-18),VILLAGE_SQUARE,3),
  line(P(26,30),VILLAGE_SQUARE,4),
]);

// ---------- props ----------
const PROP_PLAN=[
  // The abandoned truck, pulled off the lane near the entrance.
  { id:'truck', ex:-24, ez:-52, yaw:0.9, scale:1 },
  // The survival bunker: the village's last refuge, on the high side.
  { id:'survivalBunker', ex:6, ez:-16, yaw:0.35, scale:1.15 },

  // Signs at the entrance and by the square.
  { id:'sign', ex:-12, ez:-60, yaw:0.2, scale:1.1 },
  { id:'sign', ex:2, ez:2, yaw:2.6, scale:1 },

  // Streetlights along the lane and around the square.
  { id:'streetlight', ex:-16, ez:-44, yaw:1.1, scale:1 },
  { id:'streetlight', ex:-20, ez:10, yaw:2.2, scale:1 },
  { id:'streetlight', ex:22, ez:26, yaw:0.4, scale:.96 },
  { id:'streetlight', ex:40, ez:-2, yaw:1.7, scale:.94 },
  { id:'streetlight', ex:2, ez:-10, yaw:0, scale:1 },

  // Partial fences: garden boundaries that break off where they were abandoned.
  { id:'fence', ex:-58, ez:-34, yaw:0.52, scale:1 },
  { id:'fence', ex:-55.4, ez:-32.7, yaw:0.52, scale:1 },
  { id:'fence', ex:-50.8, ez:-31.4, yaw:0.52, scale:1 },
  { id:'fence', ex:-40.3, ez:-22.4, yaw:0.52, scale:1 },
  { id:'fence', ex:26, ez:-40, yaw:-0.28, scale:1 },
  { id:'fence', ex:28.7, ez:-40.8, yaw:-0.28, scale:1 },
  { id:'fence', ex:-40, ez:30, yaw:0.14, scale:1 },
  { id:'fence', ex:-37.3, ez:30.4, yaw:0.14, scale:1 },
  { id:'fence', ex:12, ez:50, yaw:-1.16, scale:1 },
  { id:'fence', ex:12.7, ez:47.3, yaw:-1.16, scale:1 },

  // Barrels scattered by the yards and the square.
  { id:'barrel', ex:-44, ez:-22, yaw:0.3, scale:.95 },
  { id:'barrel', ex:-43.1, ez:-20.8, yaw:1.7, scale:.9 },
  { id:'barrel', ex:-16, ez:-14, yaw:2.4, scale:1 },
  { id:'barrel', ex:30, ez:4, yaw:0.8, scale:.94 },
  { id:'barrel', ex:31, ez:5.1, yaw:2.1, scale:.88 },
  { id:'barrel', ex:4, ez:36, yaw:1.2, scale:.96 },
  { id:'barrel', ex:-62, ez:20, yaw:0.5, scale:.9 },
];

export const VILLAGE_PROPS=Object.freeze(PROP_PLAN.map((p,i)=>{
  const pos=P(p.ex,p.ez);
  return { ...p, x:+pos.x.toFixed(2), z:+pos.z.toFixed(2),
    y:+heightAt(pos.x,pos.z).toFixed(2), yaw:+(p.yaw??hash2(i,3,11)*6.28).toFixed(3),
    scale:p.scale??1, village:VILLAGE.id };
}));

// ---------- natural vegetation ring ----------
// Pines dominate, with reddish-brown oaks and bare dead trees mixed through,
// denser to the north where the village meets the treeline.
export const VILLAGE_TREES=Object.freeze((()=>{
  const out=[];
  for(let i=0;i<34;i++) {
    const a=(i/34)*Math.PI*2+0.37;
    // Keep the lane and the square clear.
    const rr=1.10+hash2(i,5,13)*0.62;
    const pos=P(Math.cos(a)*VILLAGE.radius*rr*1.05, Math.sin(a)*VILLAGE.radius*rr*0.72);
    const r=hash2(i,7,17);
    const species=r<0.62?'tree':r<0.86?'oak':'deadTree';
    out.push({ id:species, x:+pos.x.toFixed(2), z:+pos.z.toFixed(2),
      y:+heightAt(pos.x,pos.z).toFixed(2), yaw:hash2(i,9,19)*6.28,
      scale:0.8+hash2(i,11,23)*0.55 });
  }
  return out;
})());

// Snow-capped rocks in the yards and along the lane.
export const VILLAGE_ROCKS=Object.freeze((()=>{
  const out=[];
  for(let i=0;i<12;i++) {
    const a=(i/12)*Math.PI*2+1.1;
    const rr=0.55+hash2(i,3,29)*0.5;
    const pos=P(Math.cos(a)*VILLAGE.radius*rr, Math.sin(a)*VILLAGE.radius*rr*0.7);
    out.push({ id:'boulder', x:+pos.x.toFixed(2), z:+pos.z.toFixed(2),
      y:+heightAt(pos.x,pos.z).toFixed(2), yaw:hash2(i,4,31)*6.28,
      scale:0.5+hash2(i,6,37)*0.5 });
  }
  return out;
})());

// ---------- chunk attachment ----------
const chunkOf=(x,z)=>{ const c=cellAt(x,z); if(!c) throw Error('Village element outside world'); return c.key; };
const villageCells=new Set();
for(const p of [...VILLAGE_HOMES,...VILLAGE_PROPS,...VILLAGE_TREES,...VILLAGE_ROCKS,
  ...VILLAGE_LANE,...VILLAGE_PATHS.flat()]) villageCells.add(chunkOf(p.x,p.z));

export const villageAppliesToCell=c=>villageCells.has(c.key);
export const villagePropsForCell=c=>villageAppliesToCell(c)
  ? [...VILLAGE_HOMES,...VILLAGE_PROPS,...VILLAGE_TREES,...VILLAGE_ROCKS].filter(p=>chunkOf(p.x,p.z)===c.key)
  : [];
export const villagePathsForCell=c=>villageAppliesToCell(c)
  ? [VILLAGE_LANE,...VILLAGE_PATHS.filter(path=>path.some(p=>chunkOf(p.x,p.z)===c.key))]
  : [];

// True inside the village footprint: used to thin scattered natural scenery.
export function inVillageFootprint(x,z) {
  const dx=(x-VX)/(VILLAGE.radius*1.15), dz=(z-VZ)/(VILLAGE.radius*0.8);
  return Math.hypot(dx,dz)<1;
}

// ---------- navigation ----------
export const VILLAGE_NAV=Object.freeze({
  id:VILLAGE.id, name:VILLAGE.name, category:'town',
  x:VX, z:VZ, y:heightAt(VX,VZ),
  radius:VILLAGE.radius,
  lane:VILLAGE_LANE.map(p=>({ ...p })),
  roadJoin:{ ...VILLAGE.roadJoin },
  square:{ ...VILLAGE_SQUARE },
  buildings:VILLAGE_HOMES.map(h=>({
    id:`${h.id}-${h.index}`, kind:h.id, x:h.x, z:h.z, y:h.y,
    yaw:h.yaw, halfW:h.halfW, halfD:h.halfD, scale:h.scale,
  })),
});

// ---------- future gameplay metadata (nothing implemented) ----------
export function buildVillageMetadata() {
  const count=id=>VILLAGE_HOMES.filter(h=>h.id===id).length;
  return {
    version:1,
    id:VILLAGE.id, name:VILLAGE.name,
    position:{ x:VX, z:VZ, y:heightAt(VX,VZ) },
    extent:{ radius:VILLAGE.radius },
    lane:VILLAGE_LANE.map(p=>({ ...p })),
    roadJoin:{ ...VILLAGE.roadJoin },
    square:{ ...VILLAGE_SQUARE },
    narrative:{ theme:'abandoned winter village', state:'evacuated', era:'outbreak night' },
    residences:{
      total:VILLAGE_HOMES.length,
      brown:count('house'), redBrick:count('houseRed'),
      blueWood:count('houseBlue'), cabins:count('cabin'),
      doors:VILLAGE_HOMES.map(h=>({
        id:`${h.id}-${h.index}-door`,
        x:+(h.x+Math.sin(h.yaw)*(h.halfD+0.6)).toFixed(2),
        z:+(h.z+Math.cos(h.yaw)*(h.halfD+0.6)).toFixed(2),
        y:h.y, facing:{ x:+Math.sin(h.yaw).toFixed(3), z:+Math.cos(h.yaw).toFixed(3) },
      })),
    },
    // Hooks for later systems, intentionally inert.
    loot:{ enabled:false, anchors:VILLAGE_HOMES.map((h,i)=>({
      id:`${h.id}-${i}-loot`, x:h.x, z:h.z, y:h.y, kind:h.id })) },
    encounters:{ enabled:false, anchors:[
      { id:'square', x:VILLAGE_SQUARE.x, z:VILLAGE_SQUARE.z, y:heightAt(VILLAGE_SQUARE.x,VILLAGE_SQUARE.z) },
      { id:'entrance', x:VILLAGE_LANE[0].x, z:VILLAGE_LANE[0].z, y:heightAt(VILLAGE_LANE[0].x,VILLAGE_LANE[0].z) },
    ] },
    missions:{ enabled:false, anchors:[
      { id:'bunker', x:P(6,-16).x, z:P(6,-16).z, y:heightAt(P(6,-16).x,P(6,-16).z) },
    ] },
    objects:{
      buildings:VILLAGE_HOMES.length,
      props:VILLAGE_PROPS.length, trees:VILLAGE_TREES.length, rocks:VILLAGE_ROCKS.length,
      lanePoints:VILLAGE_LANE.length, pathSegments:VILLAGE_PATHS.length,
    },
  };
}
let metaCache=null;
export function villageMetadata(){ if(!metaCache) metaCache=buildVillageMetadata(); return metaCache; }
