import { B01,WORLD } from './config.js';
import { DESTINATIONS, LAKE_SHAPE, POND, pondMetric, CHECKPOINT, checkpointPadMetric, rampLocal, bridgeDeckAt, onBridgeDeck, onAnyBridgeDeck, BRIDGE, BRIDGES, BRIDGE_GEOMETRY, nearestRoute, lakeMetric } from './layout.js';
const smooth=t=>{ t=Math.max(0,Math.min(1,t)); return t*t*(3-2*t); };
const gauss=(dx,dz,rx,rz)=>Math.exp(-(dx*dx)/(rx*rx)-(dz*dz)/(rz*rz));
export function hash2(x,z,seed=0) {
  let h=Math.imul(x|0,374761393)+Math.imul(z|0,668265263)+Math.imul(seed|0,1442695041);
  h=Math.imul(h^(h>>>13),1274126177); return ((h^(h>>>16))>>>0)/4294967296;
}
export function valueNoise(x,z,seed=0) {
  const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz,sx=fx*fx*(3-2*fx),sz=fz*fz*(3-2*fz);
  const a=hash2(ix,iz,seed),b=hash2(ix+1,iz,seed),c=hash2(ix,iz+1,seed),d=hash2(ix+1,iz+1,seed);
  return a+(b-a)*sx+(c-a)*sz+(a-b-c+d)*sx*sz;
}
export const fbm=(x,z)=>valueNoise(x,z,11)*.55+valueNoise(x*2.1,z*2.1,23)*.28+valueNoise(x*4.3,z*4.3,37)*.17;
// Shared absolute-coordinate surface query. The B-01 test basin stays gentle
// for roads/actors; outer hills and the frozen lake shape the wider 4 km bowl.
function rawHeight(x,z) {
  const dx=x-B01.x,dz=z-B01.z,d=Math.hypot(dx,dz);
  const near=(Math.sin(dx/23)*Math.cos(dz/29)*.55+Math.sin((dx-dz)/13)*.24)*smooth((d-48)/55);
  const rise=smooth((d-230)/320);
  const ridge=(fbm(x/310+4,z/310+9)-.42)*24;
  // West escarpment rises just beyond the test area; its inner tail gives the
  // B-01 basin readable elevation change without steep road grades.
  const westRidge=46*gauss(x+1730,z-880,160,470)+32*gauss(x+1610,z-1650,190,260);
  const northWall=52*gauss(x+1500,z-1980,540,165)+46*gauss(x-300,z-1980,800,210);
  const southRidge=42*gauss(x-1450,z+1960,560,200)+36*gauss(x-150,z+1980,450,190);
  const eastHills=30*gauss(x-1130,z+1030,300,440)+24*gauss(x-1600,z+1380,280,280);
  // Frozen Lake region: a broad ice basin outside the current test area.
  const lake=Math.min(1,gauss(x-420,z+390,225,170)*1.12);
  // Broad wooded snowbanks give the test basin depth without flattening
  // roads or changing the authored settlement clearings into steep slopes.
  const snowbanks=5*gauss(x+1330,z-1080,52,64)+8*gauss(x+1465,z-1425,70,80)+5*gauss(x+1055,z-1375,58,72);
  const peaks=195*gauss(x+250,z+1450,280,280)+80*gauss(x+500,z+950,220,190)+100*gauss(x-260,z+1150,200,250);
  const radioHill=42*gauss(x+1210,z+480,160,170);
  const rolling=8*Math.sin(x/240)*Math.sin(z/210)*smooth((d-350)/250);
  return peaks+radioHill+rolling+snowbanks+near+ridge*rise+westRidge*(.6+.4*rise)+northWall*(.5+.5*rise)+southRidge*(.5+.5*rise)+eastHills*(.65+.35*rise)-2.8*lake;
}
export const BASIN_OFFSET=rawHeight(B01.x,B01.z);
let pointGrades=new WeakMap();
const groundPads=[];
export function registerGroundPads(pads) {
  for(const p of pads)groundPads.push({...p,y:formedHeight(p.x,p.z)});
  pointGrades=new WeakMap();
}
const ungraded=(x,z)=>rawHeight(x,z)-BASIN_OFFSET;

// The road bench height at the ramp's far end. Computed from the raw landform
// (rawHeight + destination pads) so it never recurses into formedHeight.
let rampEndResolved=false;
function resolveRampEnd() {
  if(rampEndResolved) return;
  rampEndResolved=true;
  const { from, to }=CHECKPOINT.ramp;
  const dx=to.x-from.x, dz=to.z-from.z, L=Math.hypot(dx,dz)||1;
  const ex=from.x+(dx/L)*(L+6), ez=from.z+(dz/L)*(L+6);
  let nh=ungraded(ex,ez);
  for(const p of Object.values(DESTINATIONS)) {
    const d=Math.hypot(ex-p.x,ez-p.z), radius=p.kind==='forest'?24:p.kind==='base'?38:p.radius;
    if(d<radius*1.55) { const a=1-smooth((d-radius)/(radius*.55)); nh=nh*(1-a)+p.elevation*a; }
  }
  CHECKPOINT.ramp.endY=Math.round(nh*10)/10;
}
resolveRampEnd();
function formedHeight(x,z) {
  let h=ungraded(x,z);
  // Broad developed pads blend into the natural landform; no floating slabs.
  for(const p of Object.values(DESTINATIONS)) {
    const d=Math.hypot(x-p.x,z-p.z),radius=p.kind==='forest'?24:p.kind==='base'?38:p.radius;
    if(d<radius*1.55) { const a=1-smooth((d-radius)/(radius*.55)); h=h*(1-a)+p.elevation*a; }
  }
  for(const p of groundPads){const d=Math.hypot(x-p.x,z-p.z);if(d<p.radius+5){const a=1-smooth((d-p.radius)/5);h=h*(1-a)+p.y*a;}}
  const m=lakeMetric(x,z),blend=1-smooth((m-.96)/.40);
  if(blend>0){
    h=h*(1-blend)+LAKE_SHAPE.level*blend;
    // 04.2J open-water basin: a broad central depth with a shallow shore shelf
    // so the animated lake reads as real water while docks stay grounded at
    // the natural bank height.
    const shelf=1-smooth((m-.995)/.095);
    if(shelf>0){
      const deep=1-smooth((m-.15)/.80);
      h-=blend*shelf*(.5+1.8*deep);
    }
  }
  // 04.2L Pinewood Pond: a shallow natural bowl with gently sloping banks.
  // The bank height is the natural terrain sampled just outside the rim, so the
  // pond sits in the landform instead of punching a flat plateau into it.
  const pm=pondMetric(x,z);
  if(pm<2.2){
    // Bank reference: the natural height at the rim (metric 1), sampled once.
    const rimX=POND.x+(x-POND.x)/Math.max(pm,1e-6);
    const rimZ=POND.z+(z-POND.z)/Math.max(pm,1e-6);
    const bankY=Math.min(h+0.4, Math.max(h, POND.level+1.6));
    if(pm<1.28){
      // Inside the bowl: shelf -> shallow centre, always below the water line.
      const deep=1-smooth(pm/0.80);
      const basinY=POND.level-(0.55+1.85*deep);
      const toBank=smooth(Math.max(0,pm-0.86)/0.42);   // 0 in water -> 1 at rim
      const target=basinY*(1-toBank)+bankY*toBank;
      const w=1-smooth((pm-1.12)/0.16);                // fade out past the rim
      h=h*(1-w)+target*w;
    } else {
      // Outside: ease the natural ground to the bank so banks slope gently.
      const t=smooth((pm-1.28)/0.92);                  // 0 at rim -> 1 far out
      h=bankY*(1-t)+h*t;
    }
  }
  // 04.2M Dead Zone Checkpoint: flatten the parade ground and cut a graded
  // access ramp up to the road bench. Only the pad footprint and a narrow ramp
  // corridor are modified; the surrounding landform is untouched.
  const cpm=checkpointPadMetric(x,z);
  if(cpm<1.75){
    if(cpm<=1.0) {
      // Flat pad.
      h=CHECKPOINT.level;
    } else {
      const t=smooth((cpm-1.0)/0.75);
      h=CHECKPOINT.level*(1-t)+h*t;
    }
  }
  {
    // Ramp: interpolate from the pad level up to the road bench. `h` here is the
    // natural terrain (before the ramp), so the far end target is the natural
    // height just beyond the corridor - no recursion into formedHeight.
    const { s, t, L, width, ux, uz }=rampLocal(x,z);
    if(s>-4&&s<L+12&&Math.abs(t)<width*0.95){
      const toY=CHECKPOINT.ramp.endY;
      const k=Math.max(0,Math.min(1,s/L));
      const rampY=CHECKPOINT.level+(toY-CHECKPOINT.level)*k;
      const edge=1-smooth((Math.abs(t)-width*0.4)/(width*0.55));
      const endFade=Math.min(smooth((s+4)/10),1-smooth((s-L)/12));
      const w=edge*Math.max(0,Math.min(1,endFade));
      h=h*(1-w)+rampY*w;
    }
  }
  // 04.2H–I crossings: the route corridor stays at bank grade right up to the
  // bridge abutment, then the authored arch spans the carved creek between.
// The corridor flattening must use an elevation that is already known. `bank`
  // is resolved below from this same bench, so fall back to the current bench
  // height when it is not yet set (no circular read of b.bank).
  for(const b of BRIDGES){
    const dx=x-b.x,dz=z-b.z,s=dx*b.sin+dz*b.cos,t=dx*b.cos-dz*b.sin;
    if(Math.abs(t)<b.reach+8&&Math.abs(s)<70){
      const e=Math.max(0,Math.abs(t)-b.reach),a=1-smooth(e/8);
      const bench=Number.isFinite(b.bank)?b.bank:h;
      h=h*(1-a)+bench*a;
    }
  }
  return h;
}
function grade(p) {if(Number.isFinite(p.elevation))return p.elevation;if(!pointGrades.has(p))pointGrades.set(p,formedHeight(p.x,p.z));return pointGrades.get(p);}
// The road corridor uses a continuous grade and shoulder blend. Short curved
// segments share endpoint elevations; both terrain and road ribbons query it.
export function roadSurfaceAt(x,z) {
  let h=formedHeight(x,z);const n=nearestRoute(x,z);
  if(n.a) {
    const roadY=grade(n.a)+(grade(n.b)-grade(n.a))*n.t,blendWidth=Math.min(70,12+Math.abs(h-roadY)*.6);
    if(n.distance<n.width/2+blendWidth+1){const a=1-smooth((n.distance-n.width/2-1)/blendWidth);h=h*(1-a)+roadY*a;}
    const bank=Math.exp(-(((n.distance-n.width/2-2)/1.2)**2));h+=.32*bank;
  }
  return h;
}
// One creek per bridge (04.2H–I). Each creek is a 7 m cut under the deck
// centre, 12 m wide, running perpendicular to the route for 190 m.
const CREEK_REACH=190,CREEK_HALF_WIDTH=6,CREEK_DEPTH=7;
// Resolve the ramp's far-end height from the natural landform (which is what
// the road bench sits on) the first time terrain is queried.
if(!rampEndResolved){
  rampEndResolved=true;
  const { from, to }=CHECKPOINT.ramp;
  const dx=to.x-from.x, dz=to.z-from.z, L=Math.hypot(dx,dz);
  const ux=dx/L, uz=dz/L;
  // Sample just past the corridor end so the ramp meets already-flat ground.
  const ex=from.x+ux*(L+6), ez=from.z+uz*(L+6);
  let nh=ungraded(ex,ez);
  for(const p of Object.values(DESTINATIONS)) {
    const d=Math.hypot(ex-p.x,ez-p.z),radius=p.kind==='forest'?24:p.kind==='base'?38:p.radius;
    if(d<radius*1.55) { const a=1-smooth((d-radius)/(radius*.55)); nh=nh*(1-a)+p.elevation*a; }
  }
  CHECKPOINT.ramp.endY=nh;
}
for(const b of BRIDGES){
  b.halfSpan=12;b.landing=2.35;b.halfWidth=BRIDGE_GEOMETRY.halfWidth;b.widthScale=BRIDGE_GEOMETRY.widthScale;b.sin=Math.sin(b.yaw);b.cos=Math.cos(b.yaw);
  // Bank elevation: the ground the ramps actually land on. Sampling the route
  // grade 46 m out overshot badly on the southern crossing (42 m bank over 24 m
  // terrain), which lifted the deck 18 m into the air. The abutment is the real
  // creek-free road surface just past the deck end.
  // Bank elevation comes from the authored ROUTE grade at the abutments, not raw
  // landform: these crossings sit on graded benches (the radio ridge is 42 m above
  // the raw hill), so the road surface is the true grade the ramps must meet.
  b.bank=Math.max(...[-1,1].map(side=>{
    const x=b.x+b.sin*side*(b.halfSpan+3);
    const z=b.z+b.cos*side*(b.halfSpan+3);
    const n=nearestRoute(x,z);
    if(!n.a) return ungraded(x,z);
    return grade(n.a)+(grade(n.b)-grade(n.a))*n.t;
  }));
}
export function creekDepthAt(b,x,z) {
  const dx=x-b.x,dz=z-b.z,s=dx*b.sin+dz*b.cos,t=dx*b.cos-dz*b.sin;
  // A gentle bend along each creek, pinned to the deck centre so the arch
  // always spans the deepest part of the cut.
  const wobble=b.phase?Math.sin(t/90)*7*(1-Math.exp(-((t/60)**2))):0;
  return CREEK_DEPTH*Math.exp(-(((s-wobble)/CREEK_HALF_WIDTH)**4))*Math.exp(-((t/b.reach)**8));
}
export function creekDepth(x,z) { let depth=0; for(const b of BRIDGES)depth=Math.max(depth,creekDepthAt(b,x,z)); return depth; }
// Phase 6: exact-key memo for terrain queries. Only bit-identical (x,z)
// arguments hit the cache, so collision and placement results are unchanged;
// repeated static queries (grids, shapes, parked colliders) stop recomputing
// the formed-height noise. The cache is small and cleared when full.
const heightMemo=new Map();
export function heightAt(x,z) {
  const key=x+','+z,memo=heightMemo.get(key);
  if(memo!==undefined)return memo;
  const value=roadSurfaceAt(x,z)-creekDepth(x,z);
  if(heightMemo.size>=8192)heightMemo.clear();
  heightMemo.set(key,value);
  return value;
}
export function clearHeightMemo(){heightMemo.clear();}
// Bridge approaches stay at the bank grade while the creek is below the deck.
// Every deck carries the same measured arch, raised 1.35 m relative to the
// road surface so it meets the banks at grade (deck landing 2.35 m).
export function roadHeightAt(x,z) {
  // Resolve the ramp's far-end height from the natural landform (which is what
// the road bench sits on) the first time terrain is queried.
if(!rampEndResolved){
  rampEndResolved=true;
  const { from, to }=CHECKPOINT.ramp;
  const dx=to.x-from.x, dz=to.z-from.z, L=Math.hypot(dx,dz);
  const ux=dx/L, uz=dz/L;
  // Sample just past the corridor end so the ramp meets already-flat ground.
  const ex=from.x+ux*(L+6), ez=from.z+uz*(L+6);
  let nh=ungraded(ex,ez);
  for(const p of Object.values(DESTINATIONS)) {
    const d=Math.hypot(ex-p.x,ez-p.z),radius=p.kind==='forest'?24:p.kind==='base'?38:p.radius;
    if(d<radius*1.55) { const a=1-smooth((d-radius)/(radius*.55)); nh=nh*(1-a)+p.elevation*a; }
  }
  CHECKPOINT.ramp.endY=nh;
}
// On a bridge the drivable surface IS the deck. The deck mesh is placed with its
  // base at the bank elevation, and bridgeDeckAt() already returns the measured
  // arch height above that base - so the road must be exactly bank + arch.
  // Adding the old 1.35 m lift on top raised the road 4.6 m above the deck, which
  // made the road float over the bridge and the crossing inaccessible.
  for(const b of BRIDGES){
    const dx=x-b.x,dz=z-b.z,s=dx*b.sin+dz*b.cos,t=dx*b.cos-dz*b.sin;
    const along=Math.abs(s), across=Math.abs(t);
    // Widen the influence zone to cover the whole ramp so the blend reaches the
    // natural ground before the function stops applying.
    if(across<b.halfWidth&&along<b.halfSpan) return b.bank+bridgeDeckAt(s);
    if(across<b.halfWidth+4&&along<b.halfSpan+16&&along>=b.halfSpan){
      // Off the span, ramp from the deck end down to the natural ground over a
      // generous 15 m so the abutment is a smooth approach, not a step. The
      // deck end sits ~2.3 m above the bank, so blend with a smoothstep curve.
      const edge=b.bank+bridgeDeckAt(Math.sign(s)*b.halfSpan);
      // The approach must never dip into the creek bed: use the road bench
      // surface, which excludes the creek cut.
      const ground=roadSurfaceAt(x,z);
      const t=Math.min(1,(along-b.halfSpan)/15);
      const k=t*t*(3-2*t);
      return edge+(ground-edge)*k;
    }
  }
  return heightAt(x,z);
}
// Universal ground surface: the rendered terrain field, raised onto a bridge
// deck/approach wherever that road surface is higher than the creek-cut land.
// LOFI and every vehicle sample this so tyres, skis and tracks share one height.
export function surfaceHeightAt(x,z,segments=0) {
  const base=segments>0?gridHeightAt(x,z,segments):heightAt(x,z);
  const road=roadHeightAt(x,z);
  return road>base?road:base;
}
export const bridgeSurfaceAt=(x,z)=>roadSurfaceAt(x,z);
export const lakeDepth=(x,z)=>gauss(x-420,z+390,225,170);
export const lakeLift=(x,z)=>-2.8*gauss(x-420,z+390,225,170);
// Scenic mountain ring outside the 4 km playable bounds, authored for the
// distant terrain layer only. Not a collision or landing surface.
export function farHeight(x,z) {
  // Scenic mountain relief outside the authored 4 km bounds on top of the
  // shared basin height, so the distant mesh and streamed cells meet without
  // steps. Inside the bounds its extra term is zero.
  const a=Math.atan2(z,x),ring=Math.max(Math.abs(x),Math.abs(z));
  const peaks=.52+.30*Math.sin(a*5+.4)+.18*Math.sin(a*11+1.3);
  const raised=Math.max(0,(ring-1970)/520),up=Math.min(1,raised),bend=up*up*(3-2*up);
  return heightAt(x,z)+bend*(120+peaks*300)+Math.sin(x/210)*Math.cos(z/190)*16*bend;
}
// Exact barycentric query for the rendered grid, not just its smooth source.
// Roads use this per LOD so coarse triangles cannot swallow the surface strip.
export function gridHeightAt(x,z,segments) {
  const step=WORLD.chunkSize/segments,gx=(x-WORLD.min)/step,gz=(z-WORLD.min)/step;
  const ix=Math.floor(gx),iz=Math.floor(gz),u=gx-ix,v=gz-iz,x0=WORLD.min+ix*step,z0=WORLD.min+iz*step;
  const a=heightAt(x0,z0),b=heightAt(x0+step,z0);
  const d=heightAt(x0,z0+step),e=heightAt(x0+step,z0+step);
  return u+v<=1 ? a+(b-a)*u+(d-a)*v : e+(d-e)*(1-u)+(b-e)*(1-v);
}
export function createTerrainGeometry(THREE,c,segments) {
  const iterator=createTerrainGeometrySteps(THREE,c,segments);let step;do{step=iterator.next();}while(!step.done);return step.value;
}
export function* createTerrainGeometrySteps(THREE,c,segments) {
  const positions=[],colors=[],normals=[],uvs=[],indices=[];
  function vertex(x,z,drop=0) {
    const h=heightAt(x,z),dx=(heightAt(x+.25,z)-heightAt(x-.25,z))/.5,dz=(heightAt(x,z+.25)-heightAt(x,z-.25))/.5;
    const length=Math.hypot(dx,1,dz),patch=fbm(x/68+12,z/68+5);
    // Crisp blue-white snow with wind-packed cyan hollows and a faint warm sunlit tint.
    const shade=Math.max(0,Math.min(1,.50+(patch-.5)*.72+Math.sin(x/41-z/53)*.06));
    const slope=Math.min(1,Math.hypot(dx,dz)*.9);
    const r=.55+shade*.34-slope*.10, g=.71+shade*.24-slope*.10, b=.85+shade*.13-slope*.05;
    positions.push(x-c.centerX,h-drop,z-c.centerZ);
    colors.push(r,g,b); uvs.push(x/18,z/18);
    normals.push(-dx/length,1/length,-dz/length);
    return positions.length/3-1;
  }
  for (let z=0;z<=segments;z++) {
    for (let x=0;x<=segments;x++) vertex(c.minX+x*(c.maxX-c.minX)/segments,c.minZ+z*(c.maxZ-c.minZ)/segments);
    yield;
  }
  for (let z=0;z<segments;z++) for (let x=0;x<segments;x++) {
    const a=z*(segments+1)+x,b=a+1,d=a+segments+1,e=d+1;
    indices.push(a,d,b,b,d,e);
  }
  // Skirts seal T-junctions between different LOD grids. All tops sample the
  // same height/normal/colour function, so adjacent chunks share exact edges.
  const edges=[Array.from({length:segments+1},(_,i)=>i),Array.from({length:segments+1},(_,i)=>i*(segments+1)+segments),
    Array.from({length:segments+1},(_,i)=>(segments+1)*segments+segments-i),Array.from({length:segments+1},(_,i)=>(segments-i)*(segments+1))];
  for (const edge of edges) {
    const bottom=edge.map(index=>vertex(positions[index*3]+c.centerX,positions[index*3+2]+c.centerZ,10));
    // Skirt vertices keep the surface colour so the cut edge is not a dark seam.
    for (const d of bottom) { colors[d*3]=.66; colors[d*3+1]=.80; colors[d*3+2]=.92; }
    for (let i=0;i<segments;i++) indices.push(edge[i],edge[i+1],bottom[i],edge[i+1],bottom[i+1],bottom[i]);
    yield;
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  geometry.setIndex(indices); geometry.computeBoundingSphere(); return geometry;
}
