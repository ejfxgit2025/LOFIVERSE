// Phase 04.2M DEAD ZONE CHECKPOINT: an abandoned quarantine checkpoint on the
// flat shelf just south of the Dead Zone boundary, built ONLY from the existing
// optimized production GLBs. Pure data; the runtime instantiates the props
// through the same pipeline as every other regional prop.
import { cellAt } from './config.js';
import { heightAt, hash2 } from './terrain.js';
import { CHECKPOINT } from './layout.js';

const { x:CX, z:CZ } = CHECKPOINT;
// Local frame: +Z points north (toward the Dead Zone / road), +X east.
const P=(ex,ez)=>({ x:CX+ex, z:CZ+ez });

// ---------- the checkpoint plan ----------
// Layout intent, from the ramp mouth northward:
//   ramp landing -> gate + barricade chicane -> vehicle yard -> perimeter ->
//   watchtower overlooking the dead zone -> bunker dug into the south bank.
// Every object is grounded on the terrain surface at build time.
const PLAN=[
  // --- entrance: a barricade chicane at the gate ---
  { id:'barricade', ex:-7, ez:30, yaw:0.08, scale:1.05, note:'gate-left' },
  { id:'barricade', ex:7, ez:30, yaw:-0.06, scale:1.05, note:'gate-right' },
  { id:'sign',      ex:0,  ez:33, yaw:Math.PI, scale:1.15, note:'checkpoint-sign' },
  { id:'barricade', ex:0,  ez:24, yaw:1.57, scale:0.92, note:'inner-chicane' },
  { id:'barricade', ex:-13, ez:21, yaw:0.42, scale:0.86, note:'left-wing' },
  { id:'barricade', ex:13, ez:21, yaw:-0.44, scale:0.86, note:'right-wing' },

  // --- abandoned vehicle yard ---
  { id:'truck', ex:-11, ez:9,  yaw:1.28, scale:1, note:'truck-a' },
  { id:'truck', ex:10,  ez:3,  yaw:2.62, scale:1, note:'truck-b' },
  // Fuel drums stacked by the yard, left where the last shift dropped them.
  { id:'barrel', ex:-17, ez:14, yaw:0.4,  scale:1 },
  { id:'barrel', ex:-16.1, ez:15.3, yaw:1.9, scale:.96 },
  { id:'barrel', ex:-17.4, ez:16.2, yaw:3.1, scale:.92 },
  { id:'barrel', ex:17,  ez:12, yaw:0.9,  scale:1 },
  { id:'barrel', ex:16.2, ez:13.4, yaw:2.4, scale:.95 },

  // --- perimeter: partial fence line, deliberately breached ---
  { id:'fence', ex:-22, ez:26, yaw:0,     scale:1 },
  { id:'fence', ex:-19, ez:26, yaw:0,     scale:1 },
  { id:'fence', ex:-16, ez:26, yaw:0,     scale:1 },
  { id:'fence', ex:16,  ez:26, yaw:0,     scale:1 },
  { id:'fence', ex:19,  ez:26, yaw:0,     scale:1 },
  { id:'fence', ex:22,  ez:26, yaw:0,     scale:1 },
  { id:'fence', ex:-24, ez:18, yaw:1.57,  scale:1 },
  { id:'fence', ex:-24, ez:15, yaw:1.57,  scale:1 },
  { id:'fence', ex:24,  ez:18, yaw:1.57,  scale:1 },
  { id:'fence', ex:24,  ez:15, yaw:1.57,  scale:1 },
  // Deliberate gap on the north side: the containment line failed here.
  { id:'wall',  ex:-10, ez:22, yaw:0.15,  scale:1 },
  { id:'wall',  ex:10,  ez:22, yaw:-0.15, scale:1 },

  // --- the watchtower, looking into the dead zone ---
  { id:'watchtower', ex:18, ez:-4, yaw:0.35, scale:1 },

  // --- the bunker, set into the south bank ---
  { id:'militaryBunker', ex:-4, ez:-19, yaw:0.12, scale:1.25 },
  { id:'barricade', ex:-13, ez:-14, yaw:1.22, scale:.9 },
  { id:'barricade', ex:6,   ez:-14, yaw:1.94, scale:.9 },
  { id:'barrel', ex:3, ez:-15, yaw:1.2, scale:.98 },
  { id:'barrel', ex:4.1, ez:-15.6, yaw:2.7, scale:.9 },

  // --- streetlights: the checkpoint's power never came back ---
  { id:'streetlight', ex:-14, ez:29, yaw:0.2, scale:1 },
  { id:'streetlight', ex:14,  ez:29, yaw:-0.2, scale:1 },
  { id:'streetlight', ex:-20, ez:4,  yaw:1.4, scale:.95 },

  // --- quarantine signage scattered through the site ---
  { id:'sign', ex:-9, ez:19, yaw:2.3, scale:1 },
  { id:'sign', ex:12, ez:-9, yaw:0.7, scale:.95 },
];

// Deterministic per-prop placement on the real terrain surface.
export const CHECKPOINT_PROPS=Object.freeze(PLAN.map((p,i)=>{
  const pos=P(p.ex,p.ez);
  return {
    ...p,
    x:+pos.x.toFixed(2), z:+pos.z.toFixed(2),
    y:+heightAt(pos.x,pos.z).toFixed(2),
    yaw:+(p.yaw??hash2(i,3,11)*Math.PI*2).toFixed(3),
    scale:p.scale??1,
    checkpoint:CHECKPOINT.id,
  };
}));

// ---------- surrounding scenery (rock, deadfall, mixed winter vegetation) ----------
export const CHECKPOINT_SCENERY=Object.freeze((()=>{
  const out=[];
  // Snow-covered rocks along the pad rim.
  for(let i=0;i<10;i++) {
    const a=(i/10)*Math.PI*2+0.4;
    const rr=1.15+hash2(i,2,13)*0.35;
    const pos=P(Math.cos(a)*CHECKPOINT.padRx*rr, Math.sin(a)*CHECKPOINT.padRz*rr*0.95);
    out.push({ id:'boulder', x:+pos.x.toFixed(2), z:+pos.z.toFixed(2), y:+heightAt(pos.x,pos.z).toFixed(2),
      yaw:hash2(i,4,17)*6.28, scale:.6+hash2(i,6,19)*0.6 });
  }
  // Fallen deadfall and mixed trees outside the fence, thicker to the south.
  for(let i=0;i<16;i++) {
    const a=(i/16)*Math.PI*2+0.9;
    const rr=1.45+hash2(i,8,23)*0.5;
    const pos=P(Math.cos(a)*CHECKPOINT.padRx*rr, Math.sin(a)*CHECKPOINT.padRz*rr);
    const species=i%5===0?'oak':i%3===0?'deadTree':i%7===5?'fallen':'tree';
    out.push({ id:species, x:+pos.x.toFixed(2), z:+pos.z.toFixed(2), y:+heightAt(pos.x,pos.z).toFixed(2),
      yaw:hash2(i,9,29)*6.28, scale:.8+hash2(i,10,31)*0.5 });
  }
  return out;
})());

// ---------- access road / trail from the checkpoint up to the road ----------
const RAMP=CHECKPOINT.ramp;
export const CHECKPOINT_TRAIL=Object.freeze((()=>{
  const pts=[];
  const steps=10;
  for(let i=0;i<=steps;i++) {
    const t=i/steps;
    // Gentle lateral drift so it reads as a graded haul road, not a ruler line.
    const wob=Math.sin(t*Math.PI)*2.6;
    const x=RAMP.from.x+(RAMP.to.x-RAMP.from.x)*t+wob*0.7;
    const z=RAMP.from.z+(RAMP.to.z-RAMP.from.z)*t;
    pts.push({ x:+x.toFixed(2), z:+z.toFixed(2) });
  }
  return pts;
})());

// ---------- chunk attachment ----------
const chunkOf=(x,z)=>{ const c=cellAt(x,z); if(!c) throw Error('Checkpoint element outside world'); return c.key; };
const cpCells=new Set();
for(const p of [...CHECKPOINT_PROPS,...CHECKPOINT_SCENERY,...CHECKPOINT_TRAIL]) cpCells.add(chunkOf(p.x,p.z));
export const checkpointAppliesToCell=c=>cpCells.has(c.key);
export const checkpointPropsForCell=c=>checkpointAppliesToCell(c)
  ? CHECKPOINT_PROPS.filter(p=>chunkOf(p.x,p.z)===c.key) : [];
export const checkpointSceneryForCell=c=>checkpointAppliesToCell(c)
  ? CHECKPOINT_SCENERY.filter(p=>chunkOf(p.x,p.z)===c.key) : [];
export const checkpointTrailsForCell=c=>checkpointAppliesToCell(c)?[CHECKPOINT_TRAIL]:[];

// True inside the pad, used to thin scattered natural scenery.
export function inCheckpointFootprint(x,z) {
  const dx=(x-CX)/(CHECKPOINT.padRx*1.25), dz=(z-CZ)/(CHECKPOINT.padRz*1.25);
  return Math.hypot(dx,dz)<1;
}

// ---------- navigation data ----------
export const CHECKPOINT_NAV=Object.freeze({
  id:CHECKPOINT.id, name:CHECKPOINT.name, category:'bunker',
  x:CX, z:CZ, y:CHECKPOINT.level,
  radius:Math.max(CHECKPOINT.padRx,CHECKPOINT.padRz),
  entrance:{ x:RAMP.to.x, z:RAMP.to.z },
  trail:CHECKPOINT_TRAIL.map(p=>({ ...p })),
  buildings:CHECKPOINT_PROPS.filter(p=>p.id==='militaryBunker'||p.id==='watchtower')
    .map(p=>({ kind:p.id, x:p.x, z:p.z, y:p.y, yaw:p.yaw, scale:p.scale })),
  vehicles:CHECKPOINT_PROPS.filter(p=>p.id==='truck')
    .map(p=>({ x:p.x, z:p.z, y:p.y, yaw:p.yaw })),
});

// ---------- future gameplay metadata (nothing implemented) ----------
export function buildCheckpointMetadata() {
  const count=id=>CHECKPOINT_PROPS.filter(p=>p.id===id).length;
  return {
    version:1,
    id:CHECKPOINT.id, name:CHECKPOINT.name,
    position:{ x:CX, z:CZ, y:CHECKPOINT.level },
    pad:{ rx:CHECKPOINT.padRx, rz:CHECKPOINT.padRz },
    ramp:{ ...CHECKPOINT.ramp, points:CHECKPOINT_TRAIL },
    // Story frame for future content: a quarantine line that failed.
    narrative:{ theme:'abandoned quarantine checkpoint', state:'overrun', era:'containment attempt' },
    // Hooks for later systems, intentionally empty of live content.
    loot:{ enabled:false, anchors:CHECKPOINT_PROPS.filter(p=>p.note==='truck-a'||p.note==='truck-b'||p.note==='inner-chicane').map(p=>({ id:p.note,x:p.x,z:p.z,y:p.y })) },
    encounters:{ enabled:false, anchors:[{ id:'gate', x:P(0,28).x, z:P(0,28).z },
      { id:'yard', x:P(0,6).x, z:P(0,6).z }, { id:'bunker', x:P(-4,-19).x, z:P(-4,-19).z }] },
    missions:{ enabled:false, anchors:[{ id:'checkpoint-sign', x:P(0,33).x, z:P(0,33).z }] },
    objects:{
      trucks:count('truck'), watchtowers:count('watchtower'), bunkers:count('militaryBunker'),
      barricades:count('barricade'), fences:count('fence'), walls:count('wall'),
      barrels:count('barrel'), signs:count('sign'), streetlights:count('streetlight'),
      total:CHECKPOINT_PROPS.length, scenery:CHECKPOINT_SCENERY.length,
    },
  };
}
let metaCache=null;
export function checkpointMetadata(){ if(!metaCache) metaCache=buildCheckpointMetadata(); return metaCache; }
