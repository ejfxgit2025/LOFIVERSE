// Phase 04.2C–G master layout. Pure metre-coordinate data shared by terrain,
// content and inspection; no asset requests and no gameplay/save ownership.
export const DESTINATIONS=Object.freeze({
  b01:{name:'B-01 Survivor Base',x:-1250,z:1250,radius:76,elevation:0,kind:'base',purpose:'safe start and supplies'},
  town:{name:'Abandoned Town',x:0,z:1125,radius:185,elevation:4.1,kind:'town',purpose:'future encounters and exploration'},
  forest:{name:'Pine Forest',x:-1250,z:170,radius:60,elevation:7.2,kind:'forest',purpose:'gathering and hidden clearings'},
  lake:{name:'Frozen Lake',x:180,z:-220,radius:62,elevation:-6.1,kind:'lake',purpose:'future fishing and ice exploration'},
  military:{name:'Military Zone',x:1180,z:-1450,radius:130,elevation:21.8,kind:'military',purpose:'fictional supply yard and future encounters'},
  peaks:{name:'Frozen Peaks',x:-250,z:-1250,radius:68,elevation:110.6,kind:'peaks',purpose:'summit viewpoint and future cave approach'},
  roadside:{name:'Roadside Stop',x:1250,z:1250,radius:100,elevation:8.4,kind:'roadside',purpose:'future vehicle service stop'},
  radio:{name:'Radio Outpost',x:-1210,z:-480,radius:70,elevation:37.2,kind:'radio',purpose:'future signal/event destination'},
});
export const LAKE_SHAPE=Object.freeze({x:420,z:-390,rx:225,rz:170,level:-9});
// Phase 04.2L: PINEWOOD POND. A small unfrozen freshwater pond in the underused
// military hinterland, 92 m from the peaks-military road at 1394,-1411 and
// 239 m from the Military Outpost. The natural ground there is almost flat
// (25 m +/- 1.3 m), which the basin carves into a shallow bowl.
export const POND=Object.freeze({
  id:'pinewood-pond', name:'Pinewood Pond',
  x:1380, z:-1320,
  rx:30, rz:22.5,              // ~60 x 45 m
  level:22.4,                  // water surface, ~2.7 m below the banks
  bank:-999,                   // resolved from terrain at load
  trail:{ x:1394, z:-1411 },   // joins the peaks-military road here
});
// Normalised distance from the pond centre; 1 = shoreline.
export function pondMetric(x,z) {
  const dx=(x-POND.x)/POND.rx, dz=(z-POND.z)/POND.rz;
  // Irregular, natural shoreline: two low harmonics, never rectangular.
  const a=Math.atan2(dz,dx);
  const r=1 + 0.085*Math.sin(a*3+0.7) + 0.05*Math.cos(a*5-1.2);
  return Math.hypot(dx,dz)/r;
}
export const onPondWater=(x,z)=>pondMetric(x,z)<1;
// Phase 04.2M: DEAD ZONE CHECKPOINT. An abandoned quarantine checkpoint on the
// flat shelf just south of the Dead Zone boundary (reserved area starts at
// z = -666.67; the site sits 86 m clear of it). The natural ground here is a
// 4 m shelf and the nearest road runs along a 46 m bench, so a graded access
// ramp is cut into the slope to connect them - the same cutting technique the
// road corridors already use.
export const CHECKPOINT=({
  id:'dead-zone-checkpoint', name:'Dead Zone Checkpoint',
  x:-800, z:-580,
  padRx:46, padRz:34,          // flat parade ground
  level:4.5,
  // Graded access ramp up to the radio-peaks road bench. `endY` is the road
  // bench height, resolved once at module load (see below) so the terrain ramp
  // never has to call back into formedHeight.
  ramp:{ from:{ x:-800, z:-580 }, to:{ x:-816, z:-489 }, width:11, endY:46 },
});
// The ramp's end elevation is resolved once terrain is available, so only the
// top-level record is frozen.
// Phase 04.2N: FROSTWOOD VILLAGE. A rural settlement on the flat snowfield
// south-west of B-01, 77 m off the base-town road. The natural ground varies by
// only ~1.2 m over the whole footprint, so it needs no terrain carving - just a
// winding lane and gentle garden terracing.
export const VILLAGE=Object.freeze({
  id:'frostwood-village', name:'Frostwood Village',
  x:-890, z:1180,
  radius:78,              // village extent (~155 x 110 m footprint)
  roadJoin:{ x:-911, z:1106 },
  laneWidth:5.5,
});

// Signed distance factor from the checkpoint pad; 1 on the edge of the flat pad.
export function checkpointPadMetric(x,z) {
  const dx=(x-CHECKPOINT.x)/CHECKPOINT.padRx, dz=(z-CHECKPOINT.z)/CHECKPOINT.padRz;
  return Math.hypot(dx,dz);
}
// Ramp corridor: distance along/from the ramp axis.
export function rampLocal(x,z) {
  const { from, to, width }=CHECKPOINT.ramp;
  const dx=to.x-from.x, dz=to.z-from.z, L=Math.hypot(dx,dz);
  const ux=dx/L, uz=dz/L;
  const s=(x-from.x)*ux+(z-from.z)*uz;
  const t=(x-from.x)*(-uz)+(z-from.z)*ux;
  return { s, t, L, width, ux, uz };
}


// Shared bridge proportions and collision envelope. The supplied GLB is 15.84 m
// wide, nearly twice the 8 m road, so its width is scaled down while length,
// height and the measured deck arch are preserved. The narrowed deck matches
// the road width and still leaves a 7.4 m clear passage between the railings,
// enough for every vehicle (widest: Titan, 3.33 m) and LOFI.
export const BRIDGE_GEOMETRY=Object.freeze({
  widthScale:0.78,
  halfWidth:4.05,       // walk/drive surface half-width after scaling (deck top)
  railInner:3.70,       // inner face of each side railing
  railThickness:0.34,   // railing plank/thickness, outward from railInner
  railHeight:1.15,
  postHalfWidth:0.20,
  postHeight:3.10,
  postSpacing:3.0,
  segmentLength:2.0,
});
export const BRIDGE=Object.freeze({x:-750,z:480,length:28,deck:5.65936,landing:2.35,halfSpan:12,yaw:Math.PI/2,widthScale:BRIDGE_GEOMETRY.widthScale,halfWidth:BRIDGE_GEOMETRY.halfWidth});
// Measured upper deck samples from the decoded production mesh, including
// its normalization transform. Preserve the supplied arch; never flatten it.
const DECK_PROFILE=[[-12,2.3785],[-10,3.4549],[-8,4.4037],[-6,5.0457],[-4,5.4733],[-2,5.6621],[0,5.65936],[2,5.4656],[4,5.1594],[6,4.6262],[8,3.9386],[10,3.0059],[12,2.3136]];
export function bridgeDeckAt(localX){const x=Math.max(-12,Math.min(12,localX));let i=1;while(i<DECK_PROFILE.length-1&&x>DECK_PROFILE[i][0])i++;const[a,y]=DECK_PROFILE[i-1],[b,z]=DECK_PROFILE[i];return y+(z-y)*(x-a)/(b-a);}
export function onBridgeDeck(x,z) { for(const b of BRIDGES) { const dx=x-b.x,dz=z-b.z,s=dx*b.sin+dz*b.cos,t=dx*b.cos-dz*b.sin; if(Math.abs(t)<b.halfWidth&&Math.abs(s)<b.halfSpan) return true; } return false; }
// Phase 04.2H–I: the three additional creek crossings reuse the same supplied
// bridge model unchanged (scale 1, half-span 12 m). Their deck centres sit on
// their creek beds and their local +X axis runs along the route, so the same
// measured arch profile drives every deck. Creeks are carved 7 m under each
// centre, leaving banks at the route grade.
// Every bridge sits on a route that ACTUALLY crosses a carved creek. The set was
// re-audited: the old second bridge at (-250,-620) was 279 m from the nearest
// road - a bridge over nothing - and the fourth sat 25 m off its route so neither
// end met the road. Each entry now names the verified crossing.
// Four road bridges, each on a route that genuinely crosses a carved creek. The
// old second bridge at (-250,-620) was 279 m from the nearest road - a bridge over
// nothing - and two others shared a crossing 4 m apart so their decks fought.
export const BRIDGES=Object.freeze([
  // Deep creek directly under the bridge-deck route.
  {id:'bridge',x:-750,z:480,yaw:Math.PI/2,creek:0,phase:0,reach:34,deckRoute:'bridge-deck'},
  // The radio ridge crossing, where creek-2-deck/radio-peaks pass over 7 m of cut.
  {id:'bridge',x:-982,z:-500,yaw:Math.PI/2,creek:1,phase:0,reach:44,deckRoute:'creek-2-deck'},
  // The two creek-3-deck crossings, 38 m apart, each with its own deck.
  {id:'bridge',x:812,z:-1418,yaw:-.27,creek:2,phase:1,reach:44,deckRoute:'creek-3-deck'},
  {id:'bridge',x:848,z:-1408,yaw:-.27,creek:3,phase:0,reach:44,deckRoute:'creek-3-deck'},
]);
for(const b of BRIDGES){b.sin=Math.sin(b.yaw);b.cos=Math.cos(b.yaw);b.halfSpan=12;b.halfWidth=BRIDGE_GEOMETRY.halfWidth;b.widthScale=BRIDGE_GEOMETRY.widthScale;b.landing=2.35;}
export const onAnyBridgeDeck=(x,z)=>onBridgeDeck(x,z);
export function nearBridge(x,z,along=0,across=0){for(const b of BRIDGES){const dx=x-b.x,dz=z-b.z,s=dx*b.sin+dz*b.cos,t=dx*b.cos-dz*b.sin;if(Math.abs(s)<b.halfSpan+along&&Math.abs(t)<b.halfWidth+across)return b;}return null;}
export const RESERVED_PLOTS=Object.freeze([
  {id:'town-shops',x:-55,z:970,rx:45,rz:22,missing:'shop GLB'},
  {id:'town-warehouse',x:110,z:1260,rx:35,rz:24,missing:'warehouse GLB'},
  {id:'military-containers',x:1235,z:-1460,rx:22,rz:20,missing:'container and supply-crate GLBs'},
  {id:'lake-fishing-huts',x:220,z:-260,rx:24,rz:16,missing:'fishing-hut GLB'},
  {id:'ice-caves',x:-390,z:-1530,rx:45,rz:40,missing:'cave entrance/interior GLBs'},
]);
const points=values=>values.map(([x,z])=>({x,z}));

// The road surface continues under an elevated deck; bridge decks themselves
// arrive through the road heights, which follow the measured arch.
export function deckSurfaceAt(x,z) {
  for(const b of BRIDGES){const dx=x-b.x,dz=z-b.z,s=dx*b.sin+dz*b.cos,t=dx*b.cos-dz*b.sin;if(Math.abs(t)<b.halfWidth&&Math.abs(s)<b.halfSpan)return b.bank+1.35+bridgeDeckAt(s);}
  return null;
}
// Smooth main-route curves sampled at <=18 m. Secondary town grids and the
// bridge approaches deliberately remain straight, with gentle corner bevels.
function curve(values) {
  const p=points(values),out=[];
  for(let i=0;i<p.length-1;i++) {
    const a=p[Math.max(0,i-1)],b=p[i],c=p[i+1],d=p[Math.min(p.length-1,i+2)],steps=Math.max(2,Math.ceil(Math.hypot(c.x-b.x,c.z-b.z)/18));
    for(let j=0;j<steps;j++) {const t=j/steps,t2=t*t,t3=t2*t;
      const f=k=>.5*((2*b[k])+(-a[k]+c[k])*t+(2*a[k]-5*b[k]+4*c[k]-d[k])*t2+(-a[k]+3*b[k]-3*c[k]+d[k])*t3);
      out.push({x:f('x'),z:f('z')});
    }
  }
  out.push(p.at(-1));return out;
}
const route=(id,values,width=9,bend=true)=>({id,width,points:Object.assign(bend?curve(values):points(values),{width,id})});
export const ROUTES=Object.freeze([
  route('base-town',[[-960,1120],[-780,1080],[-630,1120],[-380,1125],[-190,1125],[-150,1125]]),
  route('town-stop',[[150,1125],[220,1125],[440,1200],[690,1270],[980,1260],[1250,1250],[1570,1240],[1830,1360]]),
  route('base-forest',[[-1250,1250],[-1460,1150],[-1500,900],[-1420,650],[-1340,420],[-1250,170]],8),
  route('forest-radio',[[-1250,170],[-1390,-20],[-1400,-200],[-1300,-350],[-1210,-480]],7),
  route('radio-peaks',[[-1210,-480],[-950,-500],[-710,-500],[-590,-690],[-580,-940],[-420,-1070],[-130,-1070],[30,-1250],[-60,-1420],[-250,-1420],[-250,-1250]],8),
  route('peaks-military',[[30,-1250],[230,-1150],[470,-1240],[700,-1440],[930,-1530],[1180,-1450],[1460,-1400]],9),
  route('peaks-lake',[[-130,-1070],[-70,-850],[80,-680],[160,-640],[250,-620],[520,-610],[690,-480],[710,-230],[600,-90],[350,-80],[180,-220]],8),
  route('lake-town',[[180,-220],[50,-30],[-40,210],[-120,450],[-90,720],[0,920],[0,970]],9),
  route('lake-stop',[[600,-90],[610,150],[600,400],[620,600],[710,740],[850,850],[1050,1050],[1250,1250]],9),
  route('forest-bridge',[[-1250,170],[-1110,330],[-950,450],[-800,480],[-764,480]],8),
  route('bridge-deck',[[-800,480],[-764,480],[-762,480],[-738,480],[-736,480],[-700,480]],8,false),
  route('bridge-town',[[-736,480],[-600,480],[-360,560],[-120,450]],8),
  // Second to fourth creek crossings (04.2H–I): the road ribbons stop at the
  // bridge decks, which carry the authored arch between these endpoints.
  route('creek-2-deck',[[-992,-500],[-986,-500],[-974,-500],[-968,-500]],8,false),
  route('creek-3-deck',[[812,-1418],[816,-1416],[864,-1404],[868,-1402]],8,false),
  ...[-120,-60,0,60,120].map(x=>route(`town-ns-${x}`,[[x,970],[x,1280]],8,false)),
  ...[1065,1125,1185].map(z=>route(`town-ew-${z}`,[[-150,z],[150,z]],8,false)),
  route('town-commercial',[[-150,990],[150,990]],7,false),
  route('stop-forecourt',[[1190,1250],[1190,1195],[1280,1195],[1280,1250]],7,false),
]);
// Shared junction elevations and gentle arc-length profiles avoid following
// steep natural mountain faces. The terrain forms cuttings around these roads.
const PROFILES={
  'base-town':[[-960,1120,.8],[-150,1125,4.1]],
  'town-stop':[[150,1125,4.1],[1250,1250,8.4],[1830,1360,16]],
  'base-forest':[[-1250,1250,0],[-1250,170,7.2]],
  'forest-radio':[[-1250,170,7.2],[-1210,-480,37.2]],
  'radio-peaks':[[-1210,-480,37.2],[-130,-1070,70],[30,-1250,90],[-250,-1250,110.6]],
  'peaks-military':[[30,-1250,90],[1180,-1450,21.8],[1460,-1400,18]],
  'peaks-lake':[[-130,-1070,70],[250,-620,6],[600,-90,5],[180,-220,-6.1]],
  'lake-town':[[180,-220,-6.1],[-120,450,0],[0,970,4.1]],
  'lake-stop':[[600,-90,5],[1250,1250,8.4]],
  'forest-bridge':[[-1250,170,7.2],[-764,480,3.3]],
  'bridge-deck':[[-800,480,3.3],[-700,480,3.3]],
  'creek-main':[[-800,480,3.3],[-700,480,3.3]],
  'creek-2-deck':[[-992,-500,42.3],[-968,-500,42.3]],
  'creek-3-deck':[[812,-1418,18.8],[868,-1402,18.8]],
  'bridge-town':[[-736,480,3.3],[-120,450,0]],
};
for(const r of ROUTES){
  const p=r.points,station=[0];for(let i=1;i<p.length;i++)station[i]=station[i-1]+Math.hypot(p[i].x-p[i-1].x,p[i].z-p[i-1].z);
  const profile=PROFILES[r.id]||[[p[0].x,p[0].z,r.id==='stop-forecourt'?8.4:4.1],[p.at(-1).x,p.at(-1).z,r.id==='stop-forecourt'?8.4:4.1]];
  const controls=profile.map(([x,z,h])=>{let nearest=0,d=Infinity;for(let i=0;i<p.length;i++){const q=Math.hypot(x-p[i].x,z-p[i].z);if(q<d){d=q;nearest=i;}}return {s:station[nearest],h};});
  for(let i=0;i<p.length;i++){let j=1;while(j<controls.length-1&&station[i]>controls[j].s)j++;const a=controls[j-1],b=controls[j],t=Math.max(0,Math.min(1,(station[i]-a.s)/(b.s-a.s||1)));p[i].elevation=a.h+(b.h-a.h)*t;}
}
const routeBuckets=new Map();
for(const r of ROUTES)for(let i=1;i<r.points.length;i++){
  const a=r.points[i-1],b=r.points[i];
  for(let z=Math.floor((Math.min(a.z,b.z)-96)/125);z<=Math.floor((Math.max(a.z,b.z)+96)/125);z++)
    for(let x=Math.floor((Math.min(a.x,b.x)-96)/125);x<=Math.floor((Math.max(a.x,b.x)+96)/125);x++){
      const key=`${x}:${z}`;if(!routeBuckets.has(key))routeBuckets.set(key,[]);routeBuckets.get(key).push({a,b,width:r.width});
    }
}
export function nearestRoute(x,z) {
  let best={distance:Infinity,x,z,t:0,a:null,b:null,width:8};
  for(const {a,b,width} of routeBuckets.get(`${Math.floor(x/125)}:${Math.floor(z/125)}`)||[]) {
      const dx=b.x-a.x,dz=b.z-a.z;
      if(x<Math.min(a.x,b.x)-96||x>Math.max(a.x,b.x)+96||z<Math.min(a.z,b.z)-96||z>Math.max(a.z,b.z)+96)continue;
      const t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz))),px=a.x+t*dx,pz=a.z+t*dz,d=Math.hypot(x-px,z-pz);
      if(d<best.distance)best={distance:d,x:px,z:pz,t,a,b,width};
  }
  return best;
}
export const shoreRadius=angle=>1+.035*Math.sin(angle*5)+.022*Math.cos(angle*9+.7);
export const lakeMetric=(x,z)=>{const dx=(x-LAKE_SHAPE.x)/LAKE_SHAPE.rx,dz=(z-LAKE_SHAPE.z)/LAKE_SHAPE.rz;return Math.hypot(dx,dz)/shoreRadius(Math.atan2(dz,dx));};
export function isReserved(x,z) { return (x<-666.667&&z<-666.667)||(x>666.667&&z>-666.667&&z<666.667); }
export function biomeAt(x,z) {
  if(isReserved(x,z))return 'reserved';
  if(z<-720 && x<650)return 'peaks';
  if(z<-666 && x>666)return 'military';
  if(lakeMetric(x,z)<1.5)return 'lake';
  if(x<-666 && z<700)return 'forest';
  if(z>666&&x>666)return 'roadside';
  if(z>666&&x>-666)return 'town';
  return 'snowfield';
}
export function destinationAt(x,z) {
  let best=null,distance=Infinity;
  for(const [id,p]of Object.entries(DESTINATIONS)){const d=Math.hypot(x-p.x,z-p.z);if(d<Math.max(250,p.radius*1.5)&&d<distance){best={id,...p};distance=d;}}
  return best;
}
