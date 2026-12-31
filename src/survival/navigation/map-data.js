// Phase 04.2K navigation core: shared cartography for the Mini Map and the
// Full World Map. Everything here is derived from the live world data modules
// (config/terrain/layout/regional-content/lake), so the map can never drift
// from the real geography. Pure data and Canvas 2D only: no Three.js, no
// additional GLB loads, no second 3D scene, no network requests.
import { WORLD } from '../world/config.js';
import { heightAt } from '../world/terrain.js';
import {
  DESTINATIONS, LAKE_SHAPE, BRIDGES, ROUTES, RESERVED_PLOTS, lakeMetric, biomeAt,
} from '../world/layout.js';
import { VEHICLE_ICON_SPECS, drawVehicleIcon } from './vehicle-icons.js';
import { VEHICLE_PLACEMENTS, VEHICLE_TYPES } from '../vehicle/vehicle-config.js';
import { FROST_STATIONS } from '../frostlaunch/frost-config.js';
import { HOOPS_COURTS } from '../basketball/hoops-config.js';
// regional-content.js authors 1210 props and costs ~720 ms to import. It is
// loaded lazily by initMapCartography() so it never blocks Survival entry.
// LAKE_WATER_LEVEL is used only by the fallback elevation renderer, so a plain
// constant avoids importing the whole lake module on the critical path.
const LAKE_WATER_LEVEL=-8.78;

// ---------- Palette (dark tactical survival cartography) ----------
export const MAP_PALETTE = Object.freeze({
  frame:'#0b1319', frameEdge:'#263741', accent:'#5fd7e8', accentDim:'#2f8fa0',
  terrainDeep:'#12181d', terrainMid:'#1a2229', terrainHigh:'#2b353d', terrainPeak:'#3c4750',
  contour:'#46545e', contourFaint:'#333f48', snow:'#232c33',
  forest:'#22382a', forestEdge:'#2d4a35', vegetation:'#33543c',
  water:'#0e3a46', waterDeep:'#0a2b36', shore:'#3f8c9a', ice:'#31505a', iceEdge:'#6d9aa6',
  road:'#c2a878', roadDim:'#8d7a58', roadEdge:'#4a3f2e',
  building:'#8d7a63', buildingRoof:'#c0a985', buildingEdge:'#d8c9a8',
  regionText:'#f2f8fb', regionSub:'#9fb4c0',
  landmark:'#e8a33d', landmarkDark:'#402b0d',
  player:'#39e6f5', playerDark:'#052229',
  waypoint:'#ffc24d', grid:'#2a353d', reserved:'#1b1f24',
  label:'#cfe3ec', labelShadow:'rgba(2,8,12,0.85)',
});

export const MAP_EXTENT = Object.freeze({
  min:WORLD.min, max:WORLD.max, size:WORLD.size,
  centre:(WORLD.min+WORLD.max)/2,
});
// Fraction of the short viewport axis the 4000 m world occupies at zoom 1.
// Comfortably under 1 so the whole world is always fully visible, with a clean
// margin inside the map frame.
export const WORLD_FIT_MARGIN = 0.86;

// World metres -> normalised 0..1 map space. North is world -Z, so it maps to
// the top of the canvas (v = 0). Proportions are exactly 1:1 in world metres.
export function worldToMap(x,z) {
  return { u:(x-MAP_EXTENT.min)/MAP_EXTENT.size, v:(z-MAP_EXTENT.min)/MAP_EXTENT.size };
}
export function mapToWorld(u,v) {
  return { x:MAP_EXTENT.min+u*MAP_EXTENT.size, z:MAP_EXTENT.min+v*MAP_EXTENT.size };
}
export const formatDistance = metres => metres>=1000
  ? `${(metres/1000).toFixed(metres>=10000?1:2)} km`
  : `${Math.round(metres)} m`;

// Compass bearing from north (-Z), clockwise, degrees 0..360.
export function bearingDegrees(dx,dz) {
  const deg=Math.atan2(dx,-dz)*180/Math.PI;
  return (deg+360)%360;
}
// Camera heading: the direction the development camera looks along the ground.
export function headingFromCamera(position,target) {
  const dx=target.x-position.x,dz=target.z-position.z;
  if(!Number.isFinite(dx)||!Number.isFinite(dz)||(dx===0&&dz===0)) return 0;
  return bearingDegrees(dx,dz);
}
export const compassLabel=deg=>['N','NE','E','SE','S','SW','W','NW'][Math.round(((deg%360)+360)%360/45)%8];

// ---------- Landmark + marker system ----------
// Categories are the render contract; future enemies/vehicles/loot/missions/
// events plug in by adding a category entry, not by editing the renderers.
export const MARKER_CATEGORIES = Object.freeze({
  region:{ label:'Region', color:MAP_PALETTE.regionText, shape:'diamond', priority:1 },
  base:{ label:'Survivor base', color:MAP_PALETTE.accent, shape:'shield', priority:6 },
  town:{ label:'Settlement', color:MAP_PALETTE.buildingRoof, shape:'houses', priority:4 },
  forest:{ label:'Forest', color:MAP_PALETTE.vegetation, shape:'trees', priority:2 },
  lake:{ label:'Lake', color:MAP_PALETTE.water, shape:'wave', priority:4 },
  fishing:{ label:'Fishing', color:MAP_PALETTE.accent, shape:'hook', priority:5 },
  military:{ label:'Military', color:MAP_PALETTE.landmark, shape:'shield', priority:5 },
  peaks:{ label:'Peaks', color:MAP_PALETTE.terrainPeak, shape:'peak', priority:3 },
  roadside:{ label:'Roadside', color:MAP_PALETTE.road, shape:'fuel', priority:4 },
  radio:{ label:'Radio', color:MAP_PALETTE.accent, shape:'tower', priority:5 },
  bridge:{ label:'Bridge', color:MAP_PALETTE.road, shape:'bridge', priority:3 },
  crash:{ label:'Aircraft wreck', color:'#e0563f', shape:'plane', priority:9 },
  bunker:{ label:'Bunker', color:MAP_PALETTE.landmark, shape:'bunker', priority:3 },
  gas:{ label:'Gas station', color:MAP_PALETTE.landmark, shape:'fuel', priority:3 },
  tower:{ label:'Radio tower', color:MAP_PALETTE.accent, shape:'tower', priority:3 },
  // Reserved for later phases; nothing feeds these yet.
  enemy:{ label:'Enemy', color:'#e0563f', shape:'diamond', priority:8 },
  // Vehicles are live runtime entities, not authored landmarks: they feed from
  // VEHICLE_PLACEMENTS and move with the parked vehicle.
  vehicle:{ label:'Vehicle', color:'#e8b168', shape:'suv', priority:10 },
  // FrostLaunch stations are live runtime entities with their own cyan icon.
  frostlaunch:{ label:'FrostLaunch', color:'#38e6ff', shape:'frost', priority:11 },
  // FrostHoops courts: amber ball-on-pad icon, visible at every zoom level.
  hoops:{ label:'FrostHoops', color:'#ffc24d', shape:'hoops', priority:10 },
  loot:{ label:'Loot', color:'#9ad44f', shape:'diamond', priority:6 },
  mission:{ label:'Mission', color:MAP_PALETTE.waypoint, shape:'diamond', priority:9 },
  event:{ label:'Event', color:'#c07bec', shape:'diamond', priority:8 },
});

const REGION_ICONS={
  base:'base', town:'town', forest:'forest', lake:'lake', military:'military',
  peaks:'peaks', roadside:'roadside', radio:'radio',
};

// The eight developed destinations, in world order, with real coordinates.
export const MAP_REGIONS = Object.freeze(Object.entries(DESTINATIONS).map(([id,d])=>({
  id, name:d.name, kind:d.kind, category:REGION_ICONS[d.kind]||'region',
  x:d.x, z:d.z, radius:d.radius, elevation:d.elevation, purpose:d.purpose,
  short:d.name.replace(/^(B-01 |Abandoned |Frozen |Crystal |Military )/,''),
})));

// Landmark icons read from the actual authored prop placements.
const LANDMARK_LAYOUT={
  gas:{category:'gas',label:'Gas station'}, radio:{category:'tower',label:'Radio tower'},
  watchtower:{category:'tower',label:'Watchtower'}, militaryBunker:{category:'bunker',label:'Bunker'},
  survivalBunker:{category:'bunker',label:'Survivor shelter'},
  // Bridge decks are not scenery props here: the route layout is authoritative
  // for crossings, so they are added once from BRIDGES below.
};
const LANDMARK_MIN_DISTANCE=120;
// Route-derived landmarks need no world props and are available immediately.
function readBridgeLandmarks() {
  return BRIDGES.map((b,i)=>({ id:`bridge-${i}`, category:'bridge', label:'Bridge',
    x:b.x, z:b.z, y:heightAt(b.x,b.z), priority:MARKER_CATEGORIES.bridge.priority }));
}
const PROP_LANDMARK_MIN=120;
function readPropLandmarks(AUTHORED_PROPS) {
  const out=[];
  const seen=new Set();
  for(const p of AUTHORED_PROPS) {
    const layout=LANDMARK_LAYOUT[p.id];
    if(!layout) continue;
    const key=`${layout.category}`;
    if(seen.has(`${key}:${Math.round(p.x/400)}:${Math.round(p.z/400)}`)) continue;
    if(out.some(q=>q.category===layout.category&&Math.hypot(q.x-p.x,q.z-p.z)<LANDMARK_MIN_DISTANCE)) {
      seen.add(`${key}:${Math.round(p.x/400)}:${Math.round(p.z/400)}`);
      continue;
    }
    out.push({ id:`${layout.category}-${out.length}`, category:layout.category, label:layout.label,
      x:p.x, z:p.z, y:heightAt(p.x,p.z), priority:MARKER_CATEGORIES[layout.category].priority });
    seen.add(`${key}:${Math.round(p.x/400)}:${Math.round(p.z/400)}`);
  }
  return out;
}
// Live landmark list: bridges always, prop-derived ones once cartography is ready.
export let MAP_LANDMARKS=Object.freeze(readBridgeLandmarks());

// ---------- Live vehicle markers ----------
// Vehicles are runtime entities: they exist only while the world is streaming,
// they move when driven, and their position must be read fresh every frame
// rather than baked into the static cartography. This registry is the single
// seam the map uses; the vehicle system feeds it from VEHICLE_PLACEMENTS, so any
// future placement appears automatically with no map changes.
// Descriptors are available before models/gameplay initialize. Runtime owners
// replace these feeds with live bodies/status without adding a second marker.
let vehicleMarkers=()=>VEHICLE_PLACEMENTS.map(p=>({
  ...p, name:VEHICLE_TYPES[p.type]?.name,
  detail:VEHICLE_TYPES[p.type]?.free?'FREE':'',
}));
function uniqueWorldMarkers(list) {
  if(!Array.isArray(list)) return [];
  const byId=new Map();
  for(const m of list) {
    if(!m||!Number.isFinite(m.x)||!Number.isFinite(m.z)) continue;
    byId.set(m.id||`${m.type||m.station||m.court||''}:${m.x}:${m.z}`,m);
  }
  return [...byId.values()];
}
export function setVehicleMarkers(list) {
  // Accept the live provider so positions are read at draw time, not cached.
  vehicleMarkers=typeof list==='function'?list:()=>list||[];
}
// Nearest named place to a live world position, used by the selection card so
// a driven and re-parked vehicle reports where it is now, not where it spawned.
export function locationAt(x,z) {
  if(!Number.isFinite(x)||!Number.isFinite(z)) return 'Open Snowfields';
  const spots=[
    ...MAP_REGIONS.map(r=>({ name:r.name, x:r.x, z:r.z, radius:r.radius||100 })),
    MAP_VILLAGE, MAP_CHECKPOINT, MAP_POND,
  ];
  let best=spots[0], bestD=Infinity;
  for(const spot of spots) {
    const d=Math.hypot(x-spot.x,z-spot.z);
    if(d<bestD) { bestD=d; best=spot; }
  }
  if(!best) return 'Open Snowfields';
  const reach=Math.max((best.radius||100)*1.6,220);
  return bestD<=reach?best.name:'Open Snowfields';
}

export function readVehicleMarkers() {
  try {
    const out=vehicleMarkers();
    if(!Array.isArray(out)) return [];
    // Normalise into the marker contract the renderers already understand.
    // Each vehicle carries its registry type id so the maps can draw the
    // matching silhouette and filter by vehicle type.
    return uniqueWorldMarkers(out).map(v=>{
      const typeId=v.type&&VEHICLE_ICON_SPECS[v.type]?v.type:null;
      const spec=typeId?VEHICLE_ICON_SPECS[typeId]:null;
      const name=v.name||spec?.name||'Vehicle';
      return {
        id:v.id,
        category:'vehicle',
        shape:typeId||'suv',
        type:typeId,
        color:spec?.color||MARKER_CATEGORIES.vehicle.color,
        // The selection panel and search read `label`; vehicles read as
        // "Defender — FREE" so the price is visible without opening the marker.
        label:v.detail?`${name} — ${v.detail}`:name,
        name,
        detail:v.detail||'',
        sub:v.detail||'',
        location:locationAt(v.x,v.z),
        occupied:Boolean(v.occupied),
        x:v.x, z:v.z, y:v.y??0,
        priority:MARKER_CATEGORIES.vehicle.priority,
      };
    });
  } catch { return []; }
}

// ---------- Live FrostLaunch station markers ----------
// Same seam as vehicles: all stations stay authoritative in world space,
// independent of scene streaming or model loading.
let frostStationMarkers=()=>FROST_STATIONS;
export function setFrostStations(list) {
  frostStationMarkers=typeof list==='function'?list:()=>list||[];
}
export function readFrostStations() {
  try {
    const out=frostStationMarkers();
    if(!Array.isArray(out)) return [];
    return uniqueWorldMarkers(out).map(s=>({
      id:s.id,
      category:'frostlaunch',
      kind:'landmark',
      shape:'frost',
      color:MARKER_CATEGORIES.frostlaunch.color,
      label:`${s.station||s.name||'FrostLaunch'} · FrostLaunch`,
      name:s.station||s.name||'FrostLaunch',
      sub:s.status==='cooldown'?`FrostLaunch station · Recharging ${Math.ceil(s.cooldown||0)}s`:'FrostLaunch station · Ready',
      detail:'FrostLaunch station',
      status:s.status||'ready',
      cooldown:s.cooldown||0,
      stationId:s.stationId||s.id,
      x:s.x, z:s.z, y:s.y??0,
      priority:MARKER_CATEGORIES.frostlaunch.priority,
    }));
  } catch { return []; }
}

// ---------- Live FrostHoops court markers ----------
// Same seam as vehicles/FrostLaunch: the FrostHoops system feeds a provider so
// the three courts stay authoritative in world space.
let hoopsCourtMarkers=()=>HOOPS_COURTS;
export function setHoopsCourts(list) {
  hoopsCourtMarkers=typeof list==='function'?list:()=>list||[];
}
export function readHoopsCourts() {
  try {
    const out=hoopsCourtMarkers();
    if(!Array.isArray(out)) return [];
    return uniqueWorldMarkers(out).map(c=>({
      id:c.id,
      category:'hoops',
      kind:'landmark',
      shape:'hoops',
      color:MARKER_CATEGORIES.hoops.color,
      label:`${c.court||c.name||'FrostHoops'} · FrostHoops`,
      name:c.court||c.name||'FrostHoops',
      sub:`Basketball court · ${c.difficulty||'OPEN'}`,
      detail:'FrostHoops court',
      difficulty:c.difficulty||'',
      courtId:c.courtId||c.id,
      x:c.x, z:c.z, y:c.y??0,
      priority:MARKER_CATEGORIES.hoops.priority,
    }));
  } catch { return []; }
}

export let MAP_FISHING=Object.freeze([]);
let EXTRA_FISHING=[];
export function registerMapFishing(list) {
  EXTRA_FISHING=(list||[]).filter(f=>Number.isFinite(f.x)&&Number.isFinite(f.z));
  if(cartographyResolved) {
    MAP_FISHING=Object.freeze([...MAP_FISHING,...EXTRA_FISHING]);
    clearLayerCache();
  }
  return EXTRA_FISHING.length;
}
function buildFishing(lake) {
  const { LAKE_DOCKS=[], LAKE_SPOTS=[], LAKE_CABIN }=lake;
  const out=[
    ...LAKE_DOCKS.map(d=>({ id:`dock-${d.id}`, category:'fishing', label:d.name, kind:'dock',
      x:d.end.x, z:d.end.z, y:d.deckY, length:d.length, rods:d.rods.length })),
    ...LAKE_SPOTS.map(s=>({ id:`spot-${s.id}`, category:'fishing', label:s.name, kind:'spot',
      x:s.stand.x, z:s.stand.z, y:s.stand.y, rods:1 })),
  ];
  if(LAKE_CABIN) out.push({ id:'cabin-fishing-cabin', category:'fishing', label:'Fishing cabin', kind:'cabin',
    x:LAKE_CABIN.x, z:LAKE_CABIN.z, y:LAKE_CABIN.y, rods:LAKE_CABIN.rods.length });
  return out;
}

export const MAP_RESERVED=Object.freeze(RESERVED_PLOTS.map(p=>({
  id:p.id, x:p.x, z:p.z, rx:p.rx, rz:p.rz, missing:p.missing,
})));

// Zoom-dependent visibility ladder used by both maps.
export const MAP_ZOOM_LEVELS=Object.freeze([0.55,0.8,1.15,1.6,2.2,3.2,4.6,6.6]);
export function markerVisibleTier(category,scale) {
  const tier=scale>=4.6?3:scale>=2.2?2:scale>=1.15?1:0;
  switch(category){
    case 'region': return tier>=0;
    case 'base': case 'lake': case 'fishing': case 'town': return tier>=0;
    case 'military': case 'radio': case 'peaks': case 'roadside': case 'forest': return tier>=1||true;
    case 'bridge': case 'bunker': case 'gas': case 'tower': return tier>=1;
    // Vehicles are actionable destinations, so they stay visible at every zoom
    // level - exactly like the base marker. Filtering them out at low zoom is
    // what made the Defender invisible on the world map.
    case 'vehicle': return tier>=0;
    case 'frostlaunch': return tier>=0;
    case 'hoops': return tier>=0;
    default: return tier>=2;
  }
}

// ---------- Geometry helpers ----------
function buildRoadSegments() {
  const out=[];
  for(const route of ROUTES) {
    for(let i=1;i<route.points.length;i++) {
      const a=route.points[i-1],b=route.points[i];
      if(!Number.isFinite(a.x)||!Number.isFinite(b.x)) continue;
      out.push({ a, b, width:route.width, id:route.id });
    }
  }
  return out;
}
export const MAP_ROADS=Object.freeze(buildRoadSegments());
// Road hierarchy for cartographic line weight. Derived from the authored route
// ids only, so main routes stay main routes and town grid streets stay local.
export const ROAD_TIER=Object.freeze({
  'base-town':'main', 'town-stop':'main', 'peaks-military':'main', 'lake-town':'main', 'lake-stop':'main',
  'radio-peaks':'secondary', 'peaks-lake':'secondary', 'forest-radio':'secondary', 'base-forest':'secondary',
  'forest-bridge':'secondary', 'bridge-town':'secondary', 'bridge-deck':'secondary',
  'creek-2-deck':'secondary', 'creek-3-deck':'secondary', 'town-commercial':'street',
  'stop-forecourt':'street',
});
export const roadTierOf=id=>ROAD_TIER[id]||(/^town-(ns|ew)-/.test(id)?'street':'secondary');
export const ROAD_WIDTHS=Object.freeze({ main:1, secondary:0.72, street:0.5 });
// Cartography state, declared before any helper that reads it.
let cartographyPromise=null;
let cartographyResolved=false;
export const cartographyReady=()=>Boolean(cartographyPromise&&cartographyResolved);

export let MAP_PATHS=Object.freeze([]);
export let MAP_COURTS=Object.freeze([]);
// Region-authored trails registered before/after cartography init.
let EXTRA_PATHS=[];
export function registerMapPaths(list) {
  EXTRA_PATHS=(list||[]).filter(p=>Array.isArray(p?.points)&&p.points.length>1);
  // If cartography already resolved, append immediately.
  // typeof guard: this helper is defined above the cartography flags.
  if(cartographyResolved) {
    MAP_PATHS=Object.freeze([...MAP_PATHS,...EXTRA_PATHS]);
    clearLayerCache();
  }
  return EXTRA_PATHS.length;
}



// Forest regions: derived from the same biome rules used for placement, so
// forests appear as vegetation areas, never as individual tree markers.
const FOREST_CELL=125;
function buildForestPatches() {
  const patches=[];
  for(let x=MAP_EXTENT.min;x<MAP_EXTENT.max;x+=FOREST_CELL) {
    for(let z=MAP_EXTENT.min;z<MAP_EXTENT.max;z+=FOREST_CELL) {
      const cx=x+FOREST_CELL/2,cz=z+FOREST_CELL/2;
      const biome=biomeAt(cx,cz);
      if(biome!=='forest'&&biome!=='peaks') continue;
      if(lakeMetric(cx,cz)<1.3) continue;
      patches.push({ x:cx, z:cz, biome, density:biome==='forest'?1:.35, size:FOREST_CELL });
    }
  }
  return patches;
}
export const MAP_FOREST_PATCHES=Object.freeze(buildForestPatches());

export function lakeOutline(metric, samples=96) {
  const pts=[];
  for(let i=0;i<samples;i++) {
    const a=i/samples*Math.PI*2;
    const r=1+.035*Math.sin(a*5)+.022*Math.cos(a*9+.7);
    pts.push({ x:LAKE_SHAPE.x+Math.cos(a)*LAKE_SHAPE.rx*metric*r,
      z:LAKE_SHAPE.z+Math.sin(a)*LAKE_SHAPE.rz*metric*r });
  }
  return pts;
}
export const MAP_LAKE_SHORE=Object.freeze(lakeOutline(1));
export const MAP_LAKE_DEEP=Object.freeze(lakeOutline(.62));

// ---------- Pinewood Pond (Phase 04.2L) ----------
// Small freshwater pond added to the military hinterland.
export const MAP_POND=Object.freeze({
  id:'pinewood-pond', name:'Pinewood Pond', category:'fishing',
  x:1380, z:-1320,
  radius:30,
  shoreline:Object.freeze(Array.from({length:72},(_,i)=>{
    const a=i/72*Math.PI*2;
    const r=1+0.085*Math.sin(a*3+0.7)+0.05*Math.cos(a*5-1.2);
    return { x:1380+Math.cos(a)*30*r, z:-1320+Math.sin(a)*22.5*r };
  })),
});

// ---------- Dead Zone Checkpoint (Phase 04.2M) ----------
// Abandoned quarantine checkpoint on the shelf just south of the Dead Zone.
export const MAP_CHECKPOINT=Object.freeze({
  id:'dead-zone-checkpoint', name:'Dead Zone Checkpoint', category:'bunker',
  x:-800, z:-580, radius:46,
  entrance:{ x:-816, z:-489 },
  trail:Object.freeze(Array.from({length:11},(_,i)=>{
    const t=i/10, wob=Math.sin(t*Math.PI)*2.6;
    return { x:+(-800+(-16)*t+wob*0.7).toFixed(1), z:+(-580+91*t).toFixed(1) };
  })),
});

// ---------- Frostwood Village (Phase 04.2N) ----------
// Abandoned rural village on the snowfield south-west of B-01.
export const MAP_VILLAGE=Object.freeze({
  id:'frostwood-village', name:'Frostwood Village', category:'town',
  x:-890, z:1180, radius:78,
  roadJoin:{ x:-911, z:1106 },
  square:{ x:-849.28, z:1200.34, radius:13 },
  lane:Object.freeze([
    [-911,1106],[-896,1122],[-900,1142],[-908,1162],[-912,1184],[-904,1202],
    [-886,1212],[-864,1210],[-846,1196],[-844,1174],[-860,1156],[-882,1150],[-892,1152],
  ].map(([x,z])=>({ x, z }))),
  // 11 residences with their real asset footprints.
  homes:Object.freeze([
    { kind:'house',     x:-936, z:1154, yaw:0.52,  w:8.13, d:8.13 },
    { kind:'house',     x:-904, z:1140, yaw:-0.28, w:7.80, d:7.80 },
    { kind:'house',     x:-856, z:1147, yaw:1.34,  w:8.45, d:8.45 },
    { kind:'houseRed',  x:-942, z:1188, yaw:1.92,  w:7.94, d:6.53 },
    { kind:'houseRed',  x:-888, z:1194, yaw:-0.62, w:7.62, d:6.27 },
    { kind:'houseRed',  x:-842, z:1186, yaw:2.44,  w:7.78, d:6.40 },
    { kind:'houseBlue', x:-920, z:1218, yaw:0.14,  w:6.98, d:8.24 },
    { kind:'houseBlue', x:-868, z:1222, yaw:-1.16, w:6.58, d:7.76 },
    { kind:'houseBlue', x:-832, z:1216, yaw:0.86,  w:6.85, d:8.08 },
    { kind:'cabin',     x:-958, z:1176, yaw:1.62,  w:6.10, d:6.29 },
    { kind:'cabin',     x:-954, z:1210, yaw:0.72,  w:5.76, d:5.93 },
  ]),
});

// ---------- Aircraft crash sites (Phase 04.2O) ----------
// Two downed aircraft, both using the supplied crashed-airplane GLB.
export const MAP_CRASH_SITES=Object.freeze([
  { id:'frozen-crash-site', name:'Frozen Crash Site', category:'crash',
    x:-1192, z:1284, radius:30, yaw:0.72, span:21.5 },
  { id:'lost-flight-wreck', name:'Lost Flight Wreck', category:'crash',
    x:1268, z:1292, radius:30, yaw:3.94, span:21.5 },
]);

// ---------- Building footprints ----------
// Uses the real authored prop placements plus a small curated set of small
// structures, each with the real asset footprint dimensions.
export let MAP_BUILDINGS=Object.freeze([]);
// Extra structures authored by the later region modules (pond cabin, checkpoint
// bunker/watchtower, village residences). They are plain data so the map can draw
// their real footprints without importing those modules on the critical path.
let EXTRA_BUILDINGS=[];
export function registerMapBuildings(list) {
  EXTRA_BUILDINGS=(list||[]).filter(b=>Number.isFinite(b.x)&&Number.isFinite(b.z)
    &&Number.isFinite(b.w)&&Number.isFinite(b.h));
  return EXTRA_BUILDINGS.length;
}
function buildBuildings(AUTHORED_PROPS) {
  const out=[];
  const isBuilding=id=>['house','houseRed','houseBlue','survivalBunker','militaryBunker','gas','cabin'].includes(id);
  const DIMS={ house:[8.1272,8.1272,1], houseRed:[7.7808,6.4031,1], houseBlue:[6.7789,8,1],
    survivalBunker:[6.9241,6.9241,1.55], militaryBunker:[6.1438,7.1514,1], gas:[15.9542,18,1],
    cabin:[4.2963,4.4283,1.45] };
  for(const p of AUTHORED_PROPS) {
    if(!isBuilding(p.id)) continue;
    const [dx,dz]=DIMS[p.id]||[6,6];
    const scale=p.id==='cabin'?1:p.scale;
    out.push({ id:`${p.id}-${out.length}`, kind:p.id, x:p.x, z:p.z,
      w:dx*scale, h:dz*scale, yaw:p.yaw||0 });
  }
  // Region-authored structures join the same footprint list.
  for(const b of EXTRA_BUILDINGS) {
    out.push({ id:b.id||`${b.kind}-extra-${out.length}`, kind:b.kind, x:b.x, z:b.z,
      w:b.w, h:b.h, yaw:b.yaw||0 });
  }
  return out;
}

// ---------- Later-region content sync ----------
// The pond, checkpoint, village and crash sites defined above contribute real
// structures, trails and fishing spots. They are folded into the same map layer
// lists so both maps draw them with no extra module loading.
(function syncLaterRegions() {
  // --- structures (footprints + recognisable kinds) ---
  const structures=[];
  // Pinewood Pond cabin.
  if(typeof MAP_POND==='object'&&MAP_POND) {
    structures.push({ id:'pond-cabin', kind:'cabin', x:219, z:-262, w:6.23, h:6.42, yaw:0.6 });
  }
  // Dead Zone Checkpoint: the bunker and the watchtower.
  structures.push({ id:'cp-bunker', kind:'militaryBunker', x:-804, z:-599, w:7.68, h:8.94, yaw:0.12 });
  structures.push({ id:'cp-tower', kind:'watchtower', x:-782, z:-584, w:6.83, h:6.83, yaw:0.35 });
  // Frostwood Village: all eleven residences.
  for(const h of MAP_VILLAGE.homes) {
    structures.push({ id:`village-${h.kind}-${structures.length}`, kind:h.kind,
      x:h.x, z:h.z, w:h.w, h:h.d, yaw:h.yaw });
  }
  registerMapBuildings(structures);

  // --- trails: pond footpath, checkpoint haul road, village lane ---
  const trails=[];
  trails.push({ kind:'pond', points:[[1380,-1341],[1390,-1373],[1394,-1411]].map(([x,z])=>({x,z})) });
  if(MAP_CHECKPOINT?.trail?.length) trails.push({ kind:'checkpoint', points:MAP_CHECKPOINT.trail.map(p=>({ ...p })) });
  if(MAP_VILLAGE?.lane?.length) trails.push({ kind:'village', points:MAP_VILLAGE.lane.map(p=>({ ...p })) });
  registerMapPaths(trails);

  // --- fishing spots around the pond ---
  registerMapFishing([
    { id:'pond-dock', category:'fishing', label:'Pinewood Dock', kind:'dock',
      x:1363, z:-1320, y:23.0, rods:1 },
    { id:'pond-spot-west', category:'fishing', label:'West Bank', kind:'spot',
      x:1369, z:-1299, y:22.7, rods:1 },
    { id:'pond-spot-south', category:'fishing', label:'South Bank', kind:'spot',
      x:1368, z:-1343, y:23.0, rods:1 },
  ]);
})();

// ---------- Deferred cartography initialisation ----------
// Authoring 1210 props costs ~720 ms, so it is loaded AFTER Survival starts
// rendering. Roads, regions, bridges, lake and fishing are available instantly;
// buildings, prop landmarks and regional paths attach when this resolves.


export function initMapCartography() {
  if(cartographyPromise) return cartographyPromise;
  cartographyPromise=Promise.all([
    import('../world/regional-content.js'),
    import('../world/lake.js'),
  ]).then(([mod,lakeMod])=>{
    const props=mod.AUTHORED_PROPS||[];
    MAP_FISHING=Object.freeze([...buildFishing(lakeMod),...EXTRA_FISHING]);
    const propLandmarks=readPropLandmarks(props);
    MAP_LANDMARKS=Object.freeze([...propLandmarks,...readBridgeLandmarks()]);
    MAP_BUILDINGS=Object.freeze(buildBuildings(props));
    MAP_PATHS=Object.freeze([
      ...(mod.REGIONAL_PATHS||[]).map(p=>({ kind:'regional', points:p })),
      ...((lakeMod.LAKE_PATHS)||[]).map(p=>({ kind:'lake', points:p })),
      ...EXTRA_PATHS,
    ]);
    MAP_COURTS=Object.freeze((mod.COURTS||[]).map(c=>({ ...c })));
    cartographyResolved=true;
    // Any cached layer was built without buildings/paths: drop it.
    clearLayerCache();
    return { props:props.length, buildings:MAP_BUILDINGS.length, landmarks:MAP_LANDMARKS.length, fishing:MAP_FISHING.length };
  }).catch(()=>{ cartographyResolved=true; return { props:0,buildings:0,landmarks:MAP_LANDMARKS.length }; });
  return cartographyPromise;
}

// ---------- Elevation raster + contours (built once, shared by both maps) ----------
export const MAP_RASTER_SIZE=256;
function buildElevationRaster(size=MAP_RASTER_SIZE) {
  const values=new Float32Array(size*size);
  let min=Infinity,max=-Infinity;
  for(let y=0;y<size;y++) {
    const wz=MAP_EXTENT.min+(y+.5)/size*MAP_EXTENT.size;
    for(let x=0;x<size;x++) {
      const wx=MAP_EXTENT.min+(x+.5)/size*MAP_EXTENT.size;
      const h=heightAt(wx,wz);
      values[y*size+x]=h;
      if(h<min)min=h; if(h>max)max=h;
    }
  }
  return { size, values, min, max };
}

let elevationCache=null;
export function elevationRaster() {
  if(!elevationCache) elevationCache=buildElevationRaster();
  return elevationCache;
}

// Quantised hillshade + contour image, drawn once into an offscreen canvas and
// reused by every viewport (mini map and full map) at every zoom level.
export function renderTerrainLayer(ctx,width,height,{contours=true}={}) {
  if(width<2||height<2) return;
  // The raster costs ~550 ms to sample (65k heightAt calls). It is only reached
  // when the baked artwork is unavailable, and never on the critical path.
  const raster=elevationRaster(),{size,values,min,max}=raster;
  const span=max-min||1;
  const image=ctx.createImageData(width,height);
  const data=image.data;
  const P=MAP_PALETTE;
  const hex=h=>[parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];
  const deep=hex(P.terrainDeep),mid=hex(P.terrainMid),high=hex(P.terrainHigh),peak=hex(P.terrainPeak);
  const sample=(fx,fy)=>values[Math.min(size-1,Math.max(0,Math.round(fy*size)))*size+Math.min(size-1,Math.max(0,Math.round(fx*size)))];
  const lerp=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
  for(let y=0;y<height;y++) {
    const fy=y/height;
    for(let x=0;x<width;x++) {
      const fx=x/width;
      const h=sample(fx,fy);
      const n=(h-min)/span;
      let col=n<.42?lerp(deep,mid,n/.42):n<.74?lerp(mid,high,(n-.42)/.32):lerp(high,peak,(n-.74)/.26);
      // Hillshade from the north-west. Samples take one raster texel step in
      // each direction (not a fraction of the output size) so relief stays
      // smooth instead of banding into horizontal lines.
      const texel=1/size;
      const dx=sample(fx+texel,fy)-sample(fx-texel,fy);
      const dy=sample(fx,fy+texel)-sample(fx,fy-texel);
      const shade=1+Math.max(-.34,Math.min(.34,(-dx*.55-dy*.55)/12));
      const lake=lakeMetric(MAP_EXTENT.min+(fx)*MAP_EXTENT.size,MAP_EXTENT.min+(fy)*MAP_EXTENT.size);
      // Smooth water mask: deep inside the shore reads as full water, fading to
      // terrain across the shelf so the shoreline is not a pixel staircase.
      const water=Math.max(0,Math.min(1,(1.10-lake)/.26));
      const o=(y*width+x)*4;
      if(water>0.01) {
        const w=hex(P.water),wd=hex(P.waterDeep);
        const t=Math.max(0,Math.min(1,(lake<.62?(.62-lake)/.55:.0)));
        const wc=lerp(w,wd,t*.8);
        if(water>=.999){ data[o]=wc[0]; data[o+1]=wc[1]; data[o+2]=wc[2]; }
        else {
          data[o]=Math.round(col[0]*(1-water)+wc[0]*water);
          data[o+1]=Math.min(255,Math.round(col[1]*(1-water)+wc[1]*water));
          data[o+2]=Math.min(255,Math.round(col[2]*(1-water)+wc[2]*water));
        }
      } else {
        data[o]=Math.min(255,Math.round(col[0]*shade));
        data[o+1]=Math.min(255,Math.round(col[1]*shade));
        data[o+2]=Math.min(255,Math.round(col[2]*shade));
      }
      data[o+3]=255;
    }
  }
  ctx.putImageData(image,0,0);
  if(contours) drawContours(ctx,width,height,{size,values,min,span});
}

function drawContours(ctx,width,height,{size,values,min,span}) {
  // Contours are traced on the real elevation raster (not a re-sampled grid),
  // so banding follows genuine relief instead of the screen grid.
  const interval=25;
  const levels=Math.max(1,Math.floor(span/interval));
  if(levels<1) return;
  const buckets=new Map();
  const cellW=width/(size-1),cellH=height/(size-1);
  const at=(ix,iy)=>(values[iy*size+ix]-min)/interval;
  // Marching squares over the raster, emitting one segment per crossed cell.
  for(let iy=0;iy<size-1;iy++) {
    for(let ix=0;ix<size-1;ix++) {
      const a=at(ix,iy),b=at(ix+1,iy),c=at(ix+1,iy+1),d=at(ix,iy+1);
      const lo=Math.min(a,b,c,d),hi=Math.max(a,b,c,d);
      for(let level=Math.ceil(lo);level<=hi;level++) {
        if(!Number.isInteger(level/4)) continue;
        const pts=[];
        const edge=(v0,v1,x0,y0,x1,y1)=>{
          if((v0<level)===(v1<level)) return null;
          const t=(level-v0)/(v1-v0);
          return [x0+(x1-x0)*t,y0+(y1-y0)*t];
        };
        const x0=ix*cellW,y0=iy*cellH,x1=x0+cellW,y1=y0+cellH;
        for(const p of [edge(a,b,x0,y0,x1,y0),edge(b,c,x1,y0,x1,y1),edge(c,d,x1,y1,x0,y1),edge(d,a,x0,y1,x0,y0)]) if(p) pts.push(p);
        if(pts.length<2) continue;
        const key=level;
        if(!buckets.has(key)) buckets.set(key,[]);
        buckets.get(key).push(pts[0][0],pts[0][1],pts[1][0],pts[1][1]);
      }
    }
  }
  ctx.lineWidth=Math.max(.5,Math.round(width/900*10)/10);
  ctx.strokeStyle=MAP_PALETTE.contourFaint;
  ctx.globalAlpha=.5;
  ctx.beginPath();
  for(const [,points] of buckets) {
    for(let i=0;i<points.length;i+=4) {
      ctx.moveTo(points[i],points[i+1]); ctx.lineTo(points[i+2],points[i+3]);
    }
  }
  ctx.stroke();
  ctx.globalAlpha=1;
}

// ---------- Region + reserved-area fills ----------
export function drawRegionBands(ctx,width,height) {
  ctx.save();
  ctx.globalAlpha=.30;
  for(const region of MAP_REGIONS) {
    const p=worldToMap(region.x,region.z);
    const r=region.radius/MAP_EXTENT.size;
    const g=ctx.createRadialGradient(p.u*width,p.v*height,0,p.u*width,p.v*height,r*width*1.5);
    g.addColorStop(0,'rgba(150,180,196,0.20)');
    g.addColorStop(1,'rgba(150,180,196,0)');
    ctx.fillStyle=g;
    ctx.beginPath(); ctx.arc(p.u*width,p.v*height,r*width*1.5,0,Math.PI*2); ctx.fill();
  }
  ctx.restore();
}

export function drawReservedAreas(ctx,width,height) {
  ctx.save();
  ctx.fillStyle=MAP_PALETTE.reserved;
  ctx.globalAlpha=.55;
  for(const spot of MAP_RESERVED) {
    const p=worldToMap(spot.x,spot.z);
    const w=spot.rx*2/MAP_EXTENT.size*width,h=spot.rz*2/MAP_EXTENT.size*height;
    ctx.fillRect(p.u*width-w/2,p.v*height-h/2,w,h);
  }
  ctx.restore();
}

// ---------- Forest (vegetation areas) ----------
export function drawForests(ctx,width,height,scale=1) {
  // Vegetation is drawn as soft organic areas whose density follows the real
  // forest biome. Patch centres are jittered by a deterministic hash and the
  // discs are wide and overlapping, so the result reads as continuous woodland
  // rather than a lattice of 125 m cells.
  ctx.save();
  for(const patch of MAP_FOREST_PATCHES) {
    // Deterministic jitter keeps the layer cached and reproducible.
    const h1=((Math.sin(patch.x*12.9898+patch.z*78.233)*43758.5453)%1+1)%1;
    const h2=((Math.sin(patch.x*39.3468+patch.z*11.1352)*24634.6345)%1+1)%1;
    const jx=(h1-.5)*patch.size*0.55, jz=(h2-.5)*patch.size*0.55;
    const p=worldToMap(patch.x+jx,patch.z+jz);
    const r=patch.size/MAP_EXTENT.size*width*(patch.density>.5?1.15:.7);
    const cx=p.u*width,cy=p.v*height;
    const g=ctx.createRadialGradient(cx,cy,0,cx,cy,r);
    const a=patch.density>.5?.30:.15;
    g.addColorStop(0,`rgba(46,82,56,${a})`);
    g.addColorStop(.55,`rgba(42,75,51,${a*.55})`);
    g.addColorStop(1,'rgba(42,75,51,0)');
    ctx.fillStyle=g;
    ctx.beginPath(); ctx.arc(cx,cy,r,0,Math.PI*2); ctx.fill();
  }
  ctx.restore();
}

// ---------- Roads, paths, bridges ----------
function strokePolyline(ctx,points,width,height) {
  ctx.beginPath();
  for(let i=0;i<points.length;i++) {
    const p=worldToMap(points[i].x,points[i].z);
    if(i===0) ctx.moveTo(p.u*width,p.v*height); else ctx.lineTo(p.u*width,p.v*height);
  }
  ctx.stroke();
}
export function drawRoads(ctx,width,height,scale=1) {
  ctx.save();
  ctx.lineCap='round'; ctx.lineJoin='round';
  // Draw by tier: main routes carry the heaviest weight, town streets the
  // lightest, so the network reads as a hierarchy rather than uniform noodles.
  for(const tier of ['street','secondary','main']) {
    const segs=MAP_ROADS.filter(s=>roadTierOf(s.id)===tier);
    if(!segs.length) continue;
    // Base weight scales with canvas size (never in world units, so a wide
    // viewport cannot fatten roads), then per tier.
    const px=Math.max(1.0,width/620)*(ROAD_WIDTHS[tier]||.7);
    ctx.strokeStyle=MAP_PALETTE.roadEdge;
    ctx.lineWidth=px+Math.max(1.5,px*.9);
    for(const seg of segs) strokePolyline(ctx,[seg.a,seg.b],width,height);
    ctx.strokeStyle=MAP_PALETTE.road;
    ctx.globalAlpha=tier==='street'?.8:.95;
    ctx.lineWidth=px;
    for(const seg of segs) strokePolyline(ctx,[seg.a,seg.b],width,height);
    ctx.globalAlpha=1;
  }
  // Snow footpaths and trails: dashed, clearly lighter than any road.
  ctx.strokeStyle=MAP_PALETTE.roadDim;
  ctx.globalAlpha=.7;
  ctx.lineWidth=Math.max(.7,width/620*.34);
  ctx.setLineDash([Math.max(2,width/300),Math.max(2,width/420)]);
  for(const path of MAP_PATHS) strokePolyline(ctx,path.points,width,height);
  ctx.globalAlpha=1;
  ctx.restore();
}

export function drawBridges(ctx,width,height,scale=1) {
  ctx.save();
  const px=Math.max(1.4,scale*2.2);
  for(const b of BRIDGES) {
    const p=worldToMap(b.x,b.z);
    const cx=p.u*width,cy=p.v*height;
    // The deck runs perpendicular to the creek; draw the real span.
    const ang=Math.atan2(Math.cos(b.yaw),Math.sin(b.yaw));
    const half=b.halfSpan/MAP_EXTENT.size*width;
    ctx.save();
    ctx.translate(cx,cy); ctx.rotate(ang);
    ctx.strokeStyle=MAP_PALETTE.roadEdge; ctx.lineWidth=px+2.4;
    ctx.beginPath(); ctx.moveTo(-half,0); ctx.lineTo(half,0); ctx.stroke();
    ctx.strokeStyle=MAP_PALETTE.buildingRoof; ctx.lineWidth=px;
    ctx.beginPath(); ctx.moveTo(-half,0); ctx.lineTo(half,0); ctx.stroke();
    if(scale>1.5) {
      ctx.strokeStyle=MAP_PALETTE.roadEdge; ctx.lineWidth=Math.max(.7,px*.3);
      for(const t of [-.5,0,.5]) { ctx.beginPath(); ctx.moveTo(half*t,-px); ctx.lineTo(half*t,px); ctx.stroke(); }
    }
    ctx.restore();
  }
  ctx.restore();
}

// ---------- Lake ----------
export function drawLake(ctx,width,height,scale=1) {
  // The elevation raster already paints the open water and its shore shelf;
  // this pass only adds the crisp cartographic shoreline stroke so the lake
  // reads as a distinct body of water rather than a pixel block.
  ctx.save();
  ctx.beginPath();
  MAP_LAKE_SHORE.forEach((p,i)=>{ const q=worldToMap(p.x,p.z); if(i===0)ctx.moveTo(q.u*width,q.v*height); else ctx.lineTo(q.u*width,q.v*height); });
  ctx.closePath();
  ctx.strokeStyle=MAP_PALETTE.shore;
  ctx.lineWidth=Math.max(1.3,scale*1.5);
  ctx.stroke();
  ctx.beginPath();
  MAP_LAKE_DEEP.forEach((p,i)=>{ const q=worldToMap(p.x,p.z); if(i===0)ctx.moveTo(q.u*width,q.v*height); else ctx.lineTo(q.u*width,q.v*height); });
  ctx.closePath();
  ctx.strokeStyle='rgba(63,140,154,0.30)';
  ctx.lineWidth=Math.max(.8,scale*.8);
  ctx.stroke();
  ctx.restore();
}

// ---------- Buildings ----------
export function drawBuildings(ctx,width,height,scale=1) {
  ctx.save();
  const minPx=1.6;
  for(const b of MAP_BUILDINGS) {
    const p=worldToMap(b.x,b.z);
    const w=Math.max(minPx,b.w/MAP_EXTENT.size*width);
    const h=Math.max(minPx,b.h/MAP_EXTENT.size*height);
    ctx.save();
    ctx.translate(p.u*width,p.v*height);
    ctx.rotate(-(b.yaw||0));
    ctx.fillStyle=MAP_PALETTE.building;
    ctx.fillRect(-w/2,-h/2,w,h);
    ctx.strokeStyle=MAP_PALETTE.buildingEdge;
    ctx.lineWidth=Math.max(.6,scale*.35);
    ctx.strokeRect(-w/2,-h/2,w,h);
    ctx.restore();
  }
  ctx.restore();
}

// ---------- Marker + label rendering ----------
export function drawMarkerShape(ctx,shape,x,y,size,color,options={}) {
  // Vehicle silhouettes are keyed by the real registry type ids. They use a
  // cached Path2D per type, so this dispatch stays cheap on both maps.
  if (VEHICLE_ICON_SPECS[shape]) {
    if (drawVehicleIcon(ctx,shape,x,y,size,{ occupied:Boolean(options.occupied), color })) return;
  }
  ctx.save();
  ctx.translate(x,y);
  ctx.fillStyle=color;
  ctx.strokeStyle=MAP_PALETTE.landmarkDark;
  ctx.lineWidth=Math.max(1,size*.18);
  switch(shape) {
    // Phase 04.5C: SUV icon for parked vehicles. A body block, a cabin roof and
    // two wheels - drawn as filled paths so it stays legible at mini-map size.
    case 'suv': {
      const w=size*1.15, h=size*0.82;
      // body
      ctx.beginPath();
      ctx.moveTo(-w,-h*0.1);
      ctx.lineTo(-w,h*0.55);
      ctx.lineTo(w,h*0.55);
      ctx.lineTo(w,-h*0.05);
      ctx.lineTo(w*0.55,-h*0.05);
      ctx.lineTo(w*0.4,-h*0.8);
      ctx.lineTo(-w*0.42,-h*0.8);
      ctx.lineTo(-w*0.6,-h*0.05);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      // wheels: two discs below the sill
      for(const wx of [-w*0.52, w*0.52]) {
        ctx.beginPath(); ctx.arc(wx,h*0.62,size*0.26,0,Math.PI*2);
        ctx.fillStyle=MAP_PALETTE.landmarkDark; ctx.fill();
      }
      break;
    }
    case 'shield': {
      ctx.beginPath();
      ctx.moveTo(0,-size); ctx.lineTo(size*.85,-size*.4); ctx.lineTo(size*.85,size*.35);
      ctx.lineTo(0,size); ctx.lineTo(-size*.85,size*.35); ctx.lineTo(-size*.85,-size*.4);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      break;
    }
    case 'diamond': {
      ctx.beginPath();
      ctx.moveTo(0,-size); ctx.lineTo(size,0); ctx.lineTo(0,size); ctx.lineTo(-size,0);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      break;
    }
    // FrostLaunch: cyan hexagonal pad with a dark inner ring and launch chevron.
    case 'frost': {
      ctx.beginPath();
      for(let i=0;i<6;i++) {
        const a=Math.PI/6+i*Math.PI/3;
        const x=Math.cos(a)*size, y=Math.sin(a)*size;
        if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0,-size*.24); ctx.lineTo(size*.24,size*.04); ctx.lineTo(size*.1,size*.04);
      ctx.lineTo(size*.1,size*.32); ctx.lineTo(-size*.1,size*.32); ctx.lineTo(-size*.1,size*.04);
      ctx.lineTo(-size*.24,size*.04); ctx.closePath();
      ctx.fillStyle=MAP_PALETTE.landmarkDark; ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0,-size*.62); ctx.lineTo(size*.3,-size*.34);
      ctx.strokeStyle=MAP_PALETTE.landmarkDark; ctx.lineWidth=Math.max(1,size*.22); ctx.stroke();
      break;
    }
    // FrostHoops: amber pad with a basketball silhouette.
    case 'hoops': {
      ctx.beginPath();
      ctx.arc(0,0,size,0,Math.PI*2);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.arc(0,0,size*.62,0,Math.PI*2);
      ctx.strokeStyle=MAP_PALETTE.landmarkDark; ctx.lineWidth=Math.max(1,size*.14); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-size*.62,0); ctx.lineTo(size*.62,0);
      ctx.moveTo(0,-size*.62); ctx.lineTo(0,size*.62);
      ctx.stroke();
      break;
    }
    case 'peak': {
      ctx.beginPath();
      ctx.moveTo(-size,-size*.55); ctx.lineTo(0,-size); ctx.lineTo(size,-size*.55);
      ctx.lineTo(size*.45,size*.55); ctx.lineTo(-size*.45,size*.55); ctx.closePath();
      ctx.fill(); ctx.stroke();
      break;
    }
    case 'tower': {
      ctx.beginPath();
      ctx.moveTo(-size*.7,size*.8); ctx.lineTo(0,-size); ctx.lineTo(size*.7,size*.8);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-size*.4,size*.1); ctx.lineTo(size*.4,size*.1); ctx.stroke();
      break;
    }
    case 'fuel': {
      ctx.fillRect(-size*.7,-size*.8,size*1.1,size*1.6); ctx.strokeRect(-size*.7,-size*.8,size*1.1,size*1.6);
      ctx.fillRect(size*.45,-size*.35,size*.35,size*.9);
      break;
    }
    case 'bridge': {
      ctx.beginPath();
      ctx.moveTo(-size,size*.5); ctx.quadraticCurveTo(0,-size*.9,size,size*.5);
      ctx.lineWidth=Math.max(1.4,size*.42); ctx.strokeStyle=color; ctx.stroke();
      break;
    }
    case 'bunker': {
      ctx.beginPath();
      ctx.moveTo(-size,size*.6); ctx.lineTo(-size*.55,-size*.6); ctx.lineTo(size*.55,-size*.6); ctx.lineTo(size,size*.6);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      break;
    }
    case 'houses': {
      ctx.fillRect(-size*.9,-size*.15,size*1.8,size*.75);
      ctx.strokeRect(-size*.9,-size*.15,size*1.8,size*.75);
      ctx.beginPath();
      ctx.moveTo(-size,-size*.15); ctx.lineTo(0,-size*.95); ctx.lineTo(size,-size*.15);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      break;
    }
    case 'hook': {
      ctx.lineWidth=Math.max(1.3,size*.34); ctx.strokeStyle=color;
      ctx.beginPath(); ctx.moveTo(0,-size); ctx.lineTo(0,size*.3);
      ctx.arc(0,size*.3,size*.5,0,Math.PI,false); ctx.stroke();
      ctx.beginPath(); ctx.arc(0,-size,size*.28,0,Math.PI*2); ctx.fill();
      break;
    }
    case 'trees': {
      for(const off of [-.55,0,.55]) {
        ctx.beginPath();
        ctx.moveTo(off*size,-size*.95); ctx.lineTo(off*size+size*.42,size*.5); ctx.lineTo(off*size-size*.42,size*.5);
        ctx.closePath(); ctx.fill();
      }
      break;
    }
    case 'plane': {
      // Downed-aircraft silhouette: fuselage bar, swept wings, tail.
      ctx.fillRect(-size*1.15,-size*.20,size*2.3,size*.40);
      ctx.beginPath();
      ctx.moveTo(-size*.1,-size*.9); ctx.lineTo(size*.35,-size*.9);
      ctx.lineTo(size*.15,0); ctx.lineTo(-size*.35,0); ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-size*.2,size*.9); ctx.lineTo(size*.25,size*.9);
      ctx.lineTo(size*.1,0); ctx.lineTo(-size*.3,0); ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-size*1.15,-size*.55); ctx.lineTo(-size*.6,-size*.55);
      ctx.lineTo(-size*.6,size*.55); ctx.lineTo(-size*1.15,size*.55); ctx.closePath(); ctx.fill();
      break;
    }
    case 'wave': {
      ctx.lineWidth=Math.max(1.2,size*.32); ctx.strokeStyle=color;
      for(const off of [-.5,.5]) {
        ctx.beginPath();
        ctx.moveTo(-size,off*size);
        ctx.quadraticCurveTo(-size*.5,off*size-size*.6,0,off*size);
        ctx.quadraticCurveTo(size*.5,off*size+size*.6,size,off*size);
        ctx.stroke();
      }
      break;
    }
    default: {
      ctx.beginPath(); ctx.arc(0,0,size*.8,0,Math.PI*2); ctx.fill(); ctx.stroke();
    }
  }
  ctx.restore();
}

export function drawPlayerIndicator(ctx,x,y,heading,size=10,color=MAP_PALETTE.player) {
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(heading*Math.PI/180);
  ctx.beginPath();
  ctx.moveTo(0,-size*1.35);
  ctx.lineTo(size*.82,size*.95);
  ctx.lineTo(0,size*.45);
  ctx.lineTo(-size*.82,size*.95);
  ctx.closePath();
  ctx.fillStyle=color;
  ctx.strokeStyle=MAP_PALETTE.playerDark;
  ctx.lineWidth=Math.max(1,size*.22);
  ctx.fill(); ctx.stroke();
  ctx.restore();
}

export function drawWaypointMarker(ctx,x,y,size=8,color=MAP_PALETTE.waypoint) {
  ctx.save();
  ctx.translate(x,y);
  ctx.beginPath();
  ctx.moveTo(0,-size); ctx.lineTo(size,0); ctx.lineTo(0,size); ctx.lineTo(-size,0);
  ctx.closePath();
  ctx.fillStyle=color; ctx.strokeStyle=MAP_PALETTE.landmarkDark;
  ctx.lineWidth=1.4; ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.arc(0,0,size*.28,0,Math.PI*2); ctx.fillStyle=MAP_PALETTE.landmarkDark; ctx.fill();
  ctx.restore();
}

// Label decluttering: sort by priority, reject overlapping boxes, show only
// labels whose category is visible at this zoom.
export function layoutLabels(items,{ measure, scale=1, width=0, height=0 }) {
  const accepted=[];
  const boxes=[];
  const ordered=[...items].sort((a,b)=>b.priority-a.priority||a.y-b.y);
  for(const item of ordered) {
    if(item.x<-20||item.y<-20||item.x>width+20||item.y>height+20) continue;
    if(!markerVisibleTier(item.category,scale)&&!item.forceLabel) continue;
    const size=item.font||`700 ${Math.round(11*Math.max(1,Math.min(1.6,scale*.9)))}px 'Segoe UI', Arial, sans-serif`;
    const textW=measure(item.text,size);
    const fontSize=parseInt((size.match(/(\d+)px/)||[])[1]||'11',10);
    const box={ x:item.x-textW/2-4, y:item.y, w:textW+8, h:fontSize+4 };
    if(boxes.some(b=>!(box.x+box.w<b.x||box.x>b.x+b.w||box.y+box.h<b.y||box.y>b.y+b.h))) continue;
    boxes.push(box);
    accepted.push({ ...item, box, size });
  }
  return accepted;
}

// Drawing a full label pass used by both maps.
export function drawLabels(ctx,labels) {
  // Outlined text: a thin dark stroke keeps labels legible over satellite
  // artwork without the heavy rectangular plates that read as a web dashboard.
  ctx.save();
  ctx.textAlign='center'; ctx.textBaseline='top';
  ctx.lineJoin='round';
  ctx.miterLimit=2;
  for(const label of labels) {
    ctx.font=label.size;
    const x=label.box.x+label.box.w/2, y=label.box.y+3;
    ctx.lineWidth=label.outlineWidth||3;
    ctx.strokeStyle='rgba(4,10,15,0.72)';
    ctx.strokeText(label.text,x,y);
    ctx.fillStyle=label.color||MAP_PALETTE.label;
    ctx.fillText(label.text,x,y);
  }
  ctx.restore();
}

// ---------- Baked satellite artwork ----------
// The Phase 04.2K.2 texture is baked offline from the same world modules
// (scripts/bake-map.mjs) and served as compressed WebP. Loading it costs one
// request per variant and zero per-frame work; if it is unavailable the runtime
// cartography below still renders, so the map never goes blank.
export const MAP_ART=Object.freeze({
  full:{ src:'assets/map/world-satellite.webp', size:2048 },
  mini:{ src:'assets/map/world-satellite-mini.webp', size:1024 },
});
const artCache=new Map();
let artStarted=false;
const artWaiters=[];

function loadArt(kind) {
  const spec=MAP_ART[kind];
  if(artCache.has(kind)) return artCache.get(kind);
  const slot={ kind, image:null, ready:false, failed:false };
  artCache.set(kind,slot);
  if(typeof Image==='undefined') { slot.failed=true; return Promise.resolve(slot); }
  return new Promise(resolve=>{
    const img=new Image();
    img.decoding='async';
    img.onload=()=>{ slot.image=img; slot.ready=true; resolve(slot); };
    img.onerror=()=>{ slot.failed=true; resolve(slot); };
    // Root-relative so the build works under any hosting base.
    img.src=new URL(spec.src,document.baseURI).href;
  });
}
// Kick both variants off once; callers that need art immediately can await.
export function preloadMapArt() {
  if(artStarted) return Promise.all([artCache.get('full')||loadArt('full'),artCache.get('mini')||loadArt('mini')]);
  artStarted=true;
  return Promise.all([loadArt('full'),loadArt('mini')]);
}
export const mapArtReady=kind=>Boolean(artCache.get(kind)?.ready);
export const mapArtImage=kind=>artCache.get(kind)?.image||null;

// ---------- Shared static layer cache ----------
// One cached cartographic canvas per pixel size, shared by both maps. When the
// baked artwork is ready it IS the base layer (one drawImage per size, no world
// rasterisation), and vector overlays are composited over it. Otherwise the
// vector cartography below builds the base from world data.
const layerCache=new Map();
export const MAX_LAYER_CACHE=4;
// The cartographic layer is square (it is the square world). Rendering it at
// up to 1536 px keeps roads and shorelines crisp when the full map is shown at
// a wide aspect, while the cache still holds at most four sizes.
const MAX_LAYER_SIZE=1536;

export function staticLayerSize(requested) {
  return Math.max(256,Math.min(MAX_LAYER_SIZE,Math.round(requested)));
}
export function createStaticLayer(width,height,draw) {
  const canvas=typeof OffscreenCanvas!=='undefined'
    ? new OffscreenCanvas(width,height)
    : Object.assign(document.createElement('canvas'),{ width, height });
  const ctx=canvas.getContext('2d');
  draw(ctx,width,height);
  return canvas;
}

// Vector overlays that sit ON TOP of the baked artwork (or the fallback base).
function paintOverlays(ctx,w,h) {
  drawReservedAreas(ctx,w,h);
  drawRoads(ctx,w,h,3);
  drawBridges(ctx,w,h,3);
}

function paintFallbackBase(ctx,w,h) {
  ctx.fillStyle=MAP_PALETTE.snow; ctx.fillRect(0,0,w,h);
  renderTerrainLayer(ctx,w,h,{ contours:true });
  drawForests(ctx,w,h,3);
  drawLake(ctx,w,h,3);
  drawBuildings(ctx,w,h,3);
}

export function cachedStaticLayer(width,height=width,build) {
  // A square world needs one square layer: derive a single dimension from the
  // viewport so the cache key never fragments by aspect ratio.
  const dim=staticLayerSize(Math.max(width,height||0));
  const w=dim,h=dim;
  const key=`${dim}`;
  let layer=layerCache.get(key);
  if(!layer) {
    const art=mapArtImage('full');
    layer=createStaticLayer(w,h,(ctx,cw,ch)=>{
      if(art) {
        ctx.imageSmoothingEnabled=true;
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(art,0,0,cw,ch);
      } else {
        paintFallbackBase(ctx,cw,ch);
      }
      paintOverlays(ctx,cw,ch);
      (build||(()=>{}))(ctx,cw,ch);
    });
    layer.art=Boolean(art);
    layerCache.set(key,layer);
    while(layerCache.size>MAX_LAYER_CACHE) layerCache.delete(layerCache.keys().next().value);
  }
  return { key, canvas:layer, width:w, height:h, art:Boolean(layer.art) };
}
export function clearLayerCache() { layerCache.clear(); elevationCache=null; }

// ---------- Route planning helper (waypoints) ----------
export function waypointInfo(from,to) {
  if(!to||!Number.isFinite(to.x)||!Number.isFinite(to.z)) return null;
  const distance=Math.hypot(to.x-from.x,to.z-from.z);
  return { distance, text:formatDistance(distance), bearing:bearingDegrees(to.x-from.x,to.z-from.z),
    compass:compassLabel(bearingDegrees(to.x-from.x,to.z-from.z)) };
}

// Filter groups requested by the navigation UI. Each maps marker categories to
// a user-facing filter; no gameplay is implied by membership.
export const MAP_FILTER_GROUPS = Object.freeze([
  { id:'regions', label:'Regions', categories:['region','base','town','forest','lake','peaks','military','roadside','radio'] },
  { id:'services', label:'Services', categories:['gas','bunker'] },
  { id:'exploration', label:'Exploration', categories:['tower'] },
  { id:'fishing', label:'Fishing', categories:['fishing'] },
  { id:'infrastructure', label:'Infrastructure', categories:['bridge'] },
  { id:'wrecks', label:'Wrecks', categories:['crash'] },
  { id:'vehicles', label:'Vehicles', categories:['vehicle'] },
  { id:'frostlaunch', label:'FrostLaunch', categories:['frostlaunch'] },
  { id:'hoops', label:'FrostHoops', categories:['hoops'] },
]);
export const ALL_FILTER_IDS = Object.freeze(MAP_FILTER_GROUPS.map(g=>g.id));
export function matchesFilter(category, activeFilters) {
  if(!activeFilters) return true;
  // Accept an array or a Set so callers (and tests) cannot misuse the API.
  const has=activeFilters instanceof Set
    ? id=>activeFilters.has(id)
    : id=>activeFilters.includes(id);
  if(!MAP_FILTER_GROUPS.some(g=>has(g.id))) return true; // no filters = show all
  for(const group of MAP_FILTER_GROUPS) {
    if(!has(group.id)) continue;
    if(group.categories.includes(category)) return true;
  }
  return false;
}

// A live getter, because buildings/landmarks/fishing attach after the deferred
// cartography load.
export const MAP_DATA_SUMMARY=Object.freeze({
  get regions(){ return MAP_REGIONS.length; },
  get landmarks(){ return MAP_LANDMARKS.length; },
  get fishing(){ return MAP_FISHING.length; },
  get buildings(){ return MAP_BUILDINGS.length; },
  get roads(){ return MAP_ROADS.length; },
  get bridges(){ return BRIDGES.length; },
  get forestPatches(){ return MAP_FOREST_PATCHES.length; },
  get reserved(){ return MAP_RESERVED.length; },
  extent:MAP_EXTENT.size,
  reservedCategories:Object.freeze(['enemy','vehicle','loot','mission','event']),
});
