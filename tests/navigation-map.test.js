import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  MAP_EXTENT, MAP_PALETTE, MAP_REGIONS, MAP_LANDMARKS, MAP_FISHING, MAP_BUILDINGS,
  MAP_ROADS, MAP_RESERVED, MAP_PATHS, MAP_FOREST_PATCHES, MAP_LAKE_SHORE, MAP_DATA_SUMMARY,
  MARKER_CATEGORIES, worldToMap, mapToWorld, headingFromCamera, bearingDegrees,
  compassLabel, formatDistance, waypointInfo, markerVisibleTier, layoutLabels,
  elevationRaster, lakeOutline, MAP_ZOOM_LEVELS,
  setVehicleMarkers, readVehicleMarkers,
} from '../src/survival/navigation/map-data.js';
import { createWaypointStore, waypointReadout } from '../src/survival/navigation/map-views.js';
import { initMapCartography } from '../src/survival/navigation/map-data.js';

// Cartography is deferred off the game's critical path, so tests await it here.
await initMapCartography();
import { DESTINATIONS, BRIDGES, ROUTES, LAKE_SHAPE, lakeMetric } from '../src/survival/world/layout.js';
import { LAKE_DOCKS, LAKE_SPOTS, LAKE_CABIN } from '../src/survival/world/lake.js';
import { AUTHORED_PROPS } from '../src/survival/world/regional-content.js';
import { WORLD, B01 } from '../src/survival/world/config.js';

test('map extent matches the real 4000 m world and is square', () => {
  assert.equal(MAP_EXTENT.size, WORLD.size);
  assert.equal(MAP_EXTENT.min, WORLD.min);
  assert.equal(MAP_EXTENT.max, WORLD.max);
});

test('world <-> map projection is exact, square and north-up', () => {
  const corners = [[-2000,-2000],[2000,-2000],[-2000,2000],[2000,2000]];
  for (const [x,z] of corners) {
    const p = worldToMap(x,z), back = mapToWorld(p.u,p.v);
    assert.ok(Math.abs(back.x-x)<1e-9 && Math.abs(back.z-z)<1e-9);
    assert.ok(p.u>=-1e-9 && p.u<=1+1e-9 && p.v>=-1e-9 && p.v<=1+1e-9);
  }
  // North is world -Z and must sit at the top of the map (v = 0).
  assert.ok(worldToMap(0,-2000).v < worldToMap(0,2000).v);
  // Equal world distances give equal map distances (no stretch).
  const a=worldToMap(-1000,0), b=worldToMap(0,0), c=worldToMap(0,1000);
  assert.ok(Math.abs((b.u-a.u)-(c.v-b.v))<1e-9);
});

test('the real land perimeter is preserved: 4000 m across both axes', () => {
  const left=worldToMap(-2000,0), right=worldToMap(2000,0);
  const top=worldToMap(0,-2000), bottom=worldToMap(0,2000);
  assert.ok(Math.abs(right.u-left.u-1)<1e-9 && Math.abs(bottom.v-top.v-1)<1e-9);
});

test('all eight developed regions appear with their live world coordinates', () => {
  assert.equal(MAP_REGIONS.length, 8);
  assert.equal(MAP_REGIONS.length, Object.keys(DESTINATIONS).length);
  const ids = new Set(MAP_REGIONS.map(r=>r.id));
  for (const [id, dest] of Object.entries(DESTINATIONS)) {
    assert.ok(ids.has(id), `missing region ${id}`);
    const region = MAP_REGIONS.find(r=>r.id===id);
    assert.equal(region.x, dest.x);
    assert.equal(region.z, dest.z);
    assert.equal(region.name, dest.name);
    assert.ok(region.category);
  }
  for (const expected of ['b01','town','forest','lake','military','peaks','roadside','radio']) {
    assert.ok(ids.has(expected));
  }
});

test('roads come from the real route table with real widths', () => {
  const expected = ROUTES.reduce((n,r)=>n+Math.max(0,r.points.length-1),0);
  assert.equal(MAP_ROADS.length, expected);
  assert.ok(MAP_ROADS.length > 100);
  for (const seg of MAP_ROADS.slice(0,40)) {
    assert.ok(Number.isFinite(seg.a.x) && Number.isFinite(seg.b.z));
    assert.ok(seg.width>0 && seg.width<20);
  }
});

test('all four bridges appear at their authored crossings', () => {
  const bridges = MAP_LANDMARKS.filter(l=>l.category==='bridge');
  assert.equal(bridges.length, BRIDGES.length);
  for (const b of BRIDGES) {
    assert.ok(bridges.some(m=>Math.abs(m.x-b.x)<1e-6 && Math.abs(m.z-b.z)<1e-6), `bridge at ${b.x},${b.z}`);
  }
});

test('landmark icons are read from actual authored placements, never invented', () => {
  assert.ok(MAP_LANDMARKS.length > 0);
  for (const landmark of MAP_LANDMARKS) {
    assert.ok(MARKER_CATEGORIES[landmark.category], `unknown category ${landmark.category}`);
    const matchesProp = AUTHORED_PROPS.some(p=>Math.abs(p.x-landmark.x)<1e-6 && Math.abs(p.z-landmark.z)<1e-6);
    const matchesBridge = BRIDGES.some(b=>Math.abs(b.x-landmark.x)<1e-6 && Math.abs(b.z-landmark.z)<1e-6);
    assert.ok(matchesProp||matchesBridge, `${landmark.id} not backed by world data`);
    assert.ok(Number.isFinite(landmark.y));
  }
  // Every required landmark family is represented.
  for (const category of ['gas','tower','bunker','bridge']) {
    assert.ok(MAP_LANDMARKS.some(l=>l.category===category), `missing ${category} markers`);
  }
});

test('lake shoreline and every fishing location are rendered from live lake data', () => {
  assert.equal(MAP_LAKE_SHORE.length, 96);
  for (const p of MAP_LAKE_SHORE) assert.ok(Math.abs(lakeMetric(p.x,p.z)-1)<.06, 'shore point on the real shoreline');
  // The Frozen Lake locations, plus Pinewood Pond's dock and two shore spots
  // synced in by the later regions.
  assert.equal(MAP_FISHING.length, LAKE_DOCKS.length + LAKE_SPOTS.length + 1 + 3);
  for (const dock of LAKE_DOCKS) assert.ok(MAP_FISHING.some(f=>f.id===`dock-${dock.id}`));
  for (const spot of LAKE_SPOTS) assert.ok(MAP_FISHING.some(f=>f.id===`spot-${spot.id}`));
  assert.ok(MAP_FISHING.some(f=>f.kind==='cabin' && Math.abs(f.x-LAKE_CABIN.x)<1e-6));
  // The pond's own fishing markers exist and sit on the pond.
  for (const id of ['pond-dock','pond-spot-west','pond-spot-south']) {
    assert.ok(MAP_FISHING.some(f=>f.id===id), `pond fishing marker ${id}`);
  }
  // The deep-water ring is strictly inside the shoreline.
  const deep = lakeOutline(.62);
  for (let i=0;i<deep.length;i++) assert.ok(lakeMetric(deep[i].x,deep[i].z) < lakeMetric(MAP_LAKE_SHORE[i].x,MAP_LAKE_SHORE[i].z));
});

test('building footprints use real asset dimensions and placements', () => {
  assert.ok(MAP_BUILDINGS.length > 20, 'town buildings are drawn');
  for (const b of MAP_BUILDINGS.slice(0,20)) {
    assert.ok(b.w>0 && b.h>0);
    assert.ok(Number.isFinite(b.x) && Number.isFinite(b.z) && Number.isFinite(b.yaw));
    assert.ok(AUTHORED_PROPS.some(p=>Math.abs(p.x-b.x)<1e-6 && Math.abs(p.z-b.z)<1e-6), 'footprint backed by authored prop');
  }
});

test('forests are vegetation areas, not individual tree markers', () => {
  assert.ok(MAP_FOREST_PATCHES.length > 50);
  assert.ok(MAP_FOREST_PATCHES.length < 1000, 'forest is not one marker per tree');
  for (const patch of MAP_FOREST_PATCHES.slice(0,50)) {
    assert.ok(patch.size>0);
    assert.ok(patch.density>0 && patch.density<=1);
    assert.ok(lakeMetric(patch.x,patch.z) > 1.2, 'no forest patches inside the lake');
  }
});

test('reserved future regions are carried through without inventing content', () => {
  assert.ok(MAP_RESERVED.length >= 4);
  for (const spot of MAP_RESERVED) {
    assert.ok(spot.missing, 'reserved area states what is missing');
    assert.ok(spot.rx>0 && spot.rz>0);
  }
  // Marker categories for future systems are declared but produce no markers yet.
  for (const future of ['enemy','vehicle','loot','mission','event']) {
    assert.ok(MARKER_CATEGORIES[future], `reserved category ${future}`);
    assert.equal(MAP_LANDMARKS.filter(l=>l.category===future).length, 0);
  }
});

test('elevation raster is sampled from the real terrain height field', () => {
  const raster = elevationRaster();
  assert.equal(raster.size, 256);
  assert.ok(raster.max > raster.min);
  assert.equal(elevationRaster(), raster, 'raster is cached, not rebuilt');
  assert.ok(raster.values.length === raster.size*raster.size);
  for (const v of raster.values) assert.ok(Number.isFinite(v));
});

test('bearing, compass and distance helpers are geographically correct', () => {
  assert.ok(Math.abs(bearingDegrees(0,-1))<1e-9);        // north
  assert.ok(Math.abs(bearingDegrees(1,0)-90)<1e-9);      // east
  assert.ok(Math.abs(bearingDegrees(0,1)-180)<1e-9);     // south
  assert.ok(Math.abs(bearingDegrees(-1,0)-270)<1e-9);    // west
  assert.equal(compassLabel(0),'N');
  assert.equal(compassLabel(90),'E');
  assert.equal(compassLabel(180),'S');
  assert.equal(compassLabel(270),'W');
  assert.equal(compassLabel(359),'N');
  assert.equal(formatDistance(640),'640 m');
  assert.equal(formatDistance(1000),'1.00 km');
  assert.equal(formatDistance(12500),'12.5 km');
});

test('camera focus and heading drive the temporary position input', () => {
  // Looking from the camera toward the target is the heading direction.
  assert.ok(Math.abs(headingFromCamera({x:0,z:100},{x:0,z:0})-0)<1e-9);
  assert.ok(Math.abs(headingFromCamera({x:-100,z:0},{x:0,z:0})-90)<1e-9);
  assert.ok(Math.abs(headingFromCamera({x:0,z:-100},{x:0,z:0})-180)<1e-9);
  assert.ok(Math.abs(headingFromCamera({x:100,z:0},{x:0,z:0})-270)<1e-9);
  // Degenerate input must not produce NaN, which would break canvas transforms.
  assert.equal(headingFromCamera({x:5,z:5},{x:5,z:5}),0);
  assert.equal(headingFromCamera({x:0,z:0},{x:NaN,z:0}),0);
});

test('waypoint store clamps to the world and computes live distance', () => {
  let changes = 0;
  const store = createWaypointStore(()=>changes++);
  assert.equal(store.get(), null);
  const point = store.set(99999, -99999);
  assert.equal(point.x, MAP_EXTENT.max);
  assert.equal(point.z, MAP_EXTENT.min);
  assert.equal(changes, 1);
  const info = store.info({x:0,z:0});
  assert.ok(info.distance > 0);
  assert.ok(info.text.endsWith('km'));
  assert.ok(typeof info.compass === 'string');
  store.set(10,10);
  assert.equal(changes, 2);
  store.clear();
  assert.equal(store.get(), null);
  assert.equal(store.info({x:0,z:0}), null);
  assert.equal(changes, 3);
  // Clearing twice must not emit spurious changes.
  store.clear();
  assert.equal(changes, 3);
  // Non-finite input is rejected rather than corrupting the waypoint.
  assert.equal(store.set(NaN,0), null);
  assert.equal(store.get(), null);
});

test('waypoint readout reports metres and kilometres with a bearing', () => {
  const near = waypointReadout({x:0,z:0},{x:0,z:-400});
  assert.match(near, /400 m/);
  assert.match(near, /N 0°/);
  const far = waypointReadout({x:0,z:0},{x:2000,z:0});
  assert.match(far, /2\.00 km/);
  assert.match(far, /E 90°/);
  assert.equal(waypointReadout({x:0,z:0},null),'NO WAYPOINT');
});

test('waypointInfo matches the world distance in metres', () => {
  const info = waypointInfo({x:0,z:0},{x:300,z:400});
  assert.ok(Math.abs(info.distance-500)<1e-9);
});

test('zoom levels gate marker categories without dropping the core ones', () => {
  const min = MAP_ZOOM_LEVELS[0], max = MAP_ZOOM_LEVELS.at(-1);
  for (const category of ['region','base','lake','fishing','town']) {
    assert.ok(markerVisibleTier(category,min), `${category} visible when zoomed out`);
  }
  // Fine detail appears only when zoomed in.
  assert.ok(!markerVisibleTier('gas',min*.5));
  assert.ok(markerVisibleTier('gas',max));
  assert.ok(MAP_ZOOM_LEVELS.every((v,i,a)=>i===0||v>a[i-1]), 'zoom ladder increases');
});

test('label decluttering rejects overlapping labels and keeps priority order', () => {
  const measure = (text)=>text.length*6;
  const items = [
    { x:100, y:100, text:'B-01 Survivor Base', category:'base', priority:30 },
    { x:104, y:102, text:'Watchtower', category:'region', priority:5 },
    { x:400, y:300, text:'Abandoned Town', category:'town', priority:20 },
  ];
  const labels = layoutLabels(items, { measure, scale:2.4, width:800, height:600 });
  assert.ok(labels.length < items.length, 'overlapping label dropped');
  assert.equal(labels[0].text, 'B-01 Survivor Base', 'higher priority survives');
  assert.ok(labels.every(l=>l.box && l.size));
  // Off-screen labels are never laid out.
  const off = layoutLabels([{ x:-500, y:-500, text:'X', category:'region', priority:1 }],
    { measure, scale:2.4, width:800, height:600 });
  assert.equal(off.length, 0);
});

test('map palette is the dark tactical survival palette, not a pale debug map', () => {
  const luminance = hex => {
    const r=parseInt(hex.slice(1,3),16), g=parseInt(hex.slice(3,5),16), b=parseInt(hex.slice(5,7),16);
    return (r*0.2126+g*0.7152+b*0.0722)/255;
  };
  // Terrain stays dark so the map reads against bright snow gameplay.
  for (const key of ['terrainDeep','terrainMid','terrainHigh','frame']) {
    assert.ok(luminance(MAP_PALETTE[key]) < 0.3, `${key} is dark`);
  }
  // Required accents are distinguishable from the terrain.
  assert.ok(luminance(MAP_PALETTE.regionText) > 0.85, 'region text is high-contrast white');
  assert.ok(luminance(MAP_PALETTE.road) > 0.5, 'roads are a light warm tone');
  assert.ok(luminance(MAP_PALETTE.player) > 0.5, 'player indicator is bright cyan');
  const teal = MAP_PALETTE.water.toLowerCase();
  assert.ok(teal !== '#ffffff' && MAP_PALETTE.water !== MAP_PALETTE.terrainMid);
  // Nothing in the terrain ramp is near-white.
  for (const key of ['terrainDeep','terrainMid','terrainHigh','terrainPeak','snow']) {
    assert.ok(luminance(MAP_PALETTE[key]) < 0.35, `${key} is not washed out`);
  }
});

test('shared data summary reports the connected cartography', () => {
  assert.equal(MAP_DATA_SUMMARY.regions, 8);
  assert.equal(MAP_DATA_SUMMARY.bridges, 4);
  assert.equal(MAP_DATA_SUMMARY.fishing, 10);
  assert.equal(MAP_DATA_SUMMARY.extent, 4000);
  assert.ok(MAP_DATA_SUMMARY.landmarks > 20);
  // Lake + town props, plus the pond cabin, checkpoint structures and the
  // eleven Frostwood residences.
  assert.ok(MAP_DATA_SUMMARY.buildings >= 93);
  assert.deepEqual(MAP_DATA_SUMMARY.reservedCategories, ['enemy','vehicle','loot','mission','event']);
});

test('B-01 sits where the world says it does on the map', () => {
  const p = worldToMap(B01.x,B01.z);
  assert.ok(p.u > .15 && p.u < .25, 'B-01 in the west');
  assert.ok(p.v > .78 && p.v < .86, 'B-01 in the south');
  const lake = worldToMap(LAKE_SHAPE.x,LAKE_SHAPE.z);
  assert.ok(lake.u > p.u, 'lake is east of B-01');
  assert.ok(lake.v < p.v, 'lake is north of B-01');
});

// ---------- Phase 04.2K.1 refinements ----------
import { WORLD_FIT_MARGIN, MAP_FILTER_GROUPS, ALL_FILTER_IDS, matchesFilter, roadTierOf, ROAD_WIDTHS } from '../src/survival/navigation/map-data.js';
import { buildMapMarkers } from '../src/survival/navigation/map-fullmap.js';

test('world fits the whole viewport at zoom 1 for any aspect ratio', () => {
  assert.ok(WORLD_FIT_MARGIN>0 && WORLD_FIT_MARGIN<1, 'margin leaves the world fully visible');
  // The full-map fit formula: world screen size = shortAxis * margin.
  for (const [w,h] of [[1148,758],[818,370],[1920,900],[600,900],[1440,810]]) {
    const ppm=Math.min(w,h)*WORLD_FIT_MARGIN/4000;
    const worldPx=4000*ppm;
    assert.ok(worldPx<=Math.min(w,h)+1e-9, `world fits short axis at ${w}x${h}`);
    assert.ok(worldPx>=Math.min(w,h)*0.8, `world fills the short axis usefully at ${w}x${h}`);
    // It must also fit the long axis, or it would be cropped horizontally.
    assert.ok(worldPx<=Math.max(w,h)+1e-9);
  }
});

test('fit math does not distort: equal metres map to equal pixels', () => {
  const w=1148,h=758;
  const ppm=Math.min(w,h)*WORLD_FIT_MARGIN/4000;
  const dxPx=1000*ppm, dzPx=1000*ppm;
  assert.equal(dxPx,dzPx);
});

test('filter groups cover every marker category the map can emit', () => {
  const markers=buildMapMarkers();
  assert.ok(markers.length>30);
  for (const m of markers) {
    assert.ok(matchesFilter(m.category,ALL_FILTER_IDS), `${m.category} reachable with all filters on`);
  }
  // Every group is non-empty and disjoint from the others.
  const seen=new Set();
  for (const group of MAP_FILTER_GROUPS) {
    assert.ok(group.categories.length>0);
    for (const c of group.categories) {
      assert.ok(!seen.has(c), `${c} belongs to exactly one group`);
      seen.add(c);
    }
  }
  // Turning a filter off removes exactly its categories.
  const onlyFishing=new Set(['fishing']);
  for (const m of markers) {
    assert.equal(matchesFilter(m.category,onlyFishing), m.category==='fishing');
  }
});

test('search over real region and landmark names finds the right place', () => {
  const markers=buildMapMarkers();
  const find=(q)=>markers.filter(m=>m.label.toLowerCase().includes(q.toLowerCase()));
  assert.ok(find('Frozen Lake').some(m=>m.kind==='region'));
  assert.ok(find('military').some(m=>m.kind==='region'));
  assert.ok(find('gas').length>0);
  assert.ok(find('bridge').length>0);
  assert.ok(find('dock').length>0);
  // Region markers carry the authoritative names.
  const regions=markers.filter(m=>m.kind==='region');
  assert.equal(regions.length,8);
  for (const name of ['B-01 Survivor Base','Abandoned Town','Pine Forest','Frozen Lake','Military Zone','Frozen Peaks','Roadside Stop','Radio Outpost']) {
    assert.ok(regions.some(m=>m.label===name), `region ${name} present`);
  }
});

test('every marker can be selected with a name, category and coordinates', () => {
  for (const m of buildMapMarkers()) {
    assert.ok(m.id && m.label, 'marker has id and label');
    assert.ok(MARKER_CATEGORIES[m.category], `${m.category} is a known category`);
    assert.ok(Number.isFinite(m.x)&&Number.isFinite(m.z));
    assert.ok(m.kind);
  }
  // Ids are unique so selection and filters cannot collide.
  const ids=buildMapMarkers().map(m=>m.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('road hierarchy covers every road with a distinct weight', () => {
  for (const seg of MAP_ROADS) {
    const tier=roadTierOf(seg.id);
    assert.ok(['main','secondary','street'].includes(tier), `${seg.id} -> ${tier}`);
    assert.ok(ROAD_WIDTHS[tier]>0);
  }
  assert.ok(ROAD_WIDTHS.main>ROAD_WIDTHS.secondary);
  assert.ok(ROAD_WIDTHS.secondary>ROAD_WIDTHS.street);
  // Main highways are classified from the real route table.
  assert.equal(roadTierOf('base-town'),'main');
  assert.equal(roadTierOf('town-ns--120'),'street');
  assert.equal(roadTierOf('bridge-deck'),'secondary');
});

test('every later region appears on the maps with real footprints and trails', async () => {
  const v = await import('../src/survival/world/village.js');
  const cp = await import('../src/survival/world/checkpoint.js');
  const pond = await import('../src/survival/world/pond.js');
  const crash = await import('../src/survival/world/crash-sites.js');
  const { buildMapMarkers } = await import('../src/survival/navigation/map-fullmap.js');
  const labels = new Set(buildMapMarkers().map(m => m.label));

  // Named landmarks for every later region.
  for (const name of ['Pinewood Pond', 'Frostwood Village', 'Dead Zone Checkpoint',
    'Frozen Crash Site', 'Lost Flight Wreck', 'Pinewood Dock', 'West Bank', 'South Bank']) {
    assert.ok(labels.has(name), `map marker for ${name}`);
  }

  // Village residences are on the map with their real world footprints.
  for (const h of v.VILLAGE_HOMES) {
    const m = MAP_BUILDINGS.find(b => b.kind === h.id && Math.hypot(b.x - h.x, b.z - h.z) < 0.5);
    assert.ok(m, `village home ${h.kind}-${h.index} on the map`);
    assert.ok(Math.abs(m.w - h.halfW * 2) < 0.05 && Math.abs(m.h - h.halfD * 2) < 0.05,
      `village home ${h.index} footprint matches the world`);
  }

  // Checkpoint structures are on the map at their world positions.
  for (const p of cp.CHECKPOINT_PROPS.filter(x => x.id === 'militaryBunker' || x.id === 'watchtower')) {
    assert.ok(MAP_BUILDINGS.some(b => Math.hypot(b.x - p.x, b.z - p.z) < 0.6),
      `${p.id} on the map`);
  }

  // Trails for all three later regions join MAP_PATHS.
  const pathNear = (x, z, r) => MAP_PATHS.filter(p => p.points.some(q => Math.hypot(q.x - x, q.z - z) < r));
  assert.ok(pathNear(-890, 1180, 160).length > 0, 'village lane on the map');
  assert.ok(pathNear(-800, -520, 130).length > 0, 'checkpoint haul road on the map');
  assert.ok(pathNear(1380, -1300, 130).length > 0, 'pond footpath on the map');

  // Pond fishing markers sit on the pond, not somewhere else.
  for (const f of MAP_FISHING.filter(f => f.id.startsWith('pond-'))) {
    const dx = (f.x - 1380) / 30, dz = (f.z - (-1320)) / 22.5;
    assert.ok(Math.hypot(dx, dz) < 1.6, `${f.id} is at the pond`);
  }

  // Crash sites keep their own category so the Wrecks filter works.
  for (const site of crash.CRASH_NAV) {
    assert.ok(buildMapMarkers().some(m => m.id === site.id && m.category === 'crash'),
      `${site.name} has a crash marker`);
  }
});

// ---------- Map tracking + input handoff (regressions) ----------
// The map draws a COMPASS BEARING (0 = north = -Z, clockwise). The controller's
// state.facing is a MODEL ROTATION (forward is +Z at yaw 0). Passing the rotation
// straight through left north/south 180 deg out, so the marker arrow pointed
// backwards. This mirrors play-mode.mapActor().getHeading().
const facingToBearing=(yaw)=>bearingDegrees(Math.sin(yaw),Math.cos(yaw));

test('LOFI heading reaches the map as a compass bearing, not a model rotation', () => {
  // A travel direction: the controller sets facing = atan2(dx,dz).
  const dirs=[[0,-1,0,'north'],[1,-1,45,'north-east'],[1,0,90,'east'],[1,1,135,'south-east'],
    [0,1,180,'south'],[-1,1,225,'south-west'],[-1,0,270,'west'],[-1,-1,315,'north-west']];
  for(const [dx,dz,want,label] of dirs) {
    const facing=Math.atan2(dx,dz);              // what the controller stores
    const got=facingToBearing(facing);           // what the map receives
    let err=((got-want+540)%360)-180;
    assert.ok(Math.abs(err)<1e-6,`${label}: got ${got.toFixed(1)} want ${want}`);
    // The bug: passing the rotation through directly.
    const buggy=((facing*180/Math.PI)%360+360)%360;
    if(want===0||want===180) {
      assert.ok(Math.abs(((buggy-want+540)%360)-180)>90,
        `${label}: the unfixed rotation form must be wrong (otherwise the test proves nothing)`);
    }
  }
});

test('the map marker arrow points where LOFI is going', () => {
  // The indicator is drawn pointing up (-Y) and rotated clockwise by the heading,
  // so heading 0 must point up the canvas, which is world north (-Z).
  const screenDir=(bearing)=>{
    const r=bearing*Math.PI/180;
    return { x:Math.sin(r), y:-Math.cos(r) };   // canvas y grows downward
  };
  const north=screenDir(facingToBearing(Math.atan2(0,-1)));
  assert.ok(Math.abs(north.x)<1e-9&&north.y<-0.99,'north must point up the map');
  const east=screenDir(facingToBearing(Math.atan2(1,0)));
  assert.ok(east.x>0.99&&Math.abs(east.y)<1e-9,'east must point right');
  const south=screenDir(facingToBearing(Math.atan2(0,1)));
  assert.ok(Math.abs(south.x)<1e-9&&south.y>0.99,'south must point down');
  const west=screenDir(facingToBearing(Math.atan2(-1,0)));
  assert.ok(west.x<-0.99&&Math.abs(west.y)<1e-9,'west must point left');
});

test('map position is north-up and tracks the real world point', () => {
  // North (-Z) is the top of the map; east (+X) is the right edge.
  const n=worldToMap(0,-1000), s=worldToMap(0,1000);
  const e=worldToMap(1000,0), w=worldToMap(-1000,0);
  assert.ok(n.v<s.v,'north must sit above south');
  assert.ok(w.u<e.u,'west must sit left of east');
  // Exact round trip, so a marker lands where the player really is.
  for(const [x,z] of [[0,0],[1234,-1876],[-1999,1999],[1380,-1320]]) {
    const back=mapToWorld(worldToMap(x,z).u,worldToMap(x,z).v);
    assert.ok(Math.abs(back.x-x)<1e-6&&Math.abs(back.z-z)<1e-6,`round trip ${x},${z}`);
  }
});

test('opening the map notifies gameplay, closing notifies again', () => {
  // The map pauses gameplay input through its open listener. It used to fire only
  // on close, so opening the map left pointer lock, held keys and camera drag
  // active underneath the overlay. Both directions must notify.
  const src=readFileSync(new URL('../src/survival/navigation/map-system.js',import.meta.url),'utf8');
  const openBody=src.slice(src.indexOf('function openFull()'),src.indexOf('function closeFull(event=null)'));
  const closeBody=src.slice(src.indexOf('function closeFull(event=null)'),src.indexOf('function updateVisibility'));
  assert.ok(openBody.includes('openListener?.(true)'),'openFull must suspend gameplay input');
  assert.ok(closeBody.includes('openListener?.(false,event)'),'closeFull must restore input using the original closing gesture');
});

test('suspending input releases pointer lock and clears held movement', () => {
  // setEnabled(false) is what the map relies on; it must do all three things.
  const src=readFileSync(new URL('../src/survival/player/player-input.js',import.meta.url),'utf8');
  const setEnabled=src.slice(src.indexOf('setEnabled(v)'),src.indexOf('releasePointer()'));
  assert.ok(setEnabled.includes('clearAll()'),'held keys must be cleared');
  assert.ok(setEnabled.includes('exitPointerLock'),'pointer lock must be released');
});

// ---------- Phase 04.5C: vehicle markers on the maps ----------
test('vehicles are a first-class map category with an SUV icon', () => {
  assert.equal(MARKER_CATEGORIES.vehicle.shape, 'suv', 'vehicles use the SUV glyph');
  const group = MAP_FILTER_GROUPS.find(g => g.id === 'vehicles');
  assert.ok(group, 'a VEHICLES filter group exists');
  assert.equal(group.label, 'Vehicles');
  assert.ok(group.categories.includes('vehicle'));
  // The filter actually gates the category.
  assert.equal(matchesFilter('vehicle', new Set(['vehicles'])), true);
  assert.equal(matchesFilter('vehicle', new Set(['wrecks'])), false);
});

test('vehicle markers read live positions, not cached ones', () => {
  // The registry is a provider: calling it again must return the new position.
  let car = { id: 'd1', name: 'Defender', detail: 'FREE', x: -1236, z: 1244, y: 0 };
  setVehicleMarkers(() => [car]);
  let marks = readVehicleMarkers();
  assert.equal(marks.length, 1);
  assert.equal(marks[0].x, -1236);
  // Drive and park elsewhere.
  car = { ...car, x: -900, z: 1150 };
  marks = readVehicleMarkers();
  assert.equal(marks[0].x, -900, 'marker follows the parked vehicle');
  assert.equal(marks[0].z, 1150);
});

test('a vehicle marker reads "Defender - FREE"', () => {
  setVehicleMarkers(() => [{ id: 'd1', name: 'Defender', detail: 'FREE', x: 0, z: 0, y: 0 }]);
  const [m] = readVehicleMarkers();
  assert.ok(m.label.includes('Defender'), 'names the vehicle');
  assert.ok(m.label.includes('FREE'), 'shows the price');
  assert.equal(m.category, 'vehicle');
  assert.equal(m.shape, 'suv');
});

test('the occupied vehicle has no marker, and gets it back on exit', () => {
  const car = { id: 'd1', name: 'Defender', detail: 'FREE', x: -1236, z: 1244, y: 0 };
  let occupied = false;
  // Same provider shape the vehicle system installs.
  setVehicleMarkers(() => (occupied ? [] : [car]));
  assert.equal(readVehicleMarkers().length, 1, 'parked: marker visible');
  occupied = true;
  assert.equal(readVehicleMarkers().length, 0, 'driving: no separate marker');
  occupied = false;
  const back = readVehicleMarkers();
  assert.equal(back.length, 1, 'exited: marker restored');
  assert.equal(back[0].x, car.x, 'at the parked position');
});

test('vehicle markers accept a waypoint through the existing store', () => {
  setVehicleMarkers(() => [{ id: 'd1', name: 'Defender', detail: 'FREE', x: -1236, z: 1244, y: 0 }]);
  const [m] = readVehicleMarkers();
  const wp = createWaypointStore();
  const set = wp.set(m.x, m.z);
  assert.ok(set, 'waypoint accepted');
  assert.equal(set.x, -1236);
  assert.equal(set.z, 1244);
  // Inside the map extent, so it can always be navigated to.
  assert.ok(Math.abs(m.x) <= MAP_EXTENT.max && Math.abs(m.z) <= MAP_EXTENT.max);
});

test('future placements are supported through the same registry', () => {
  setVehicleMarkers(() => [
    { id: 'a', name: 'Defender', detail: 'FREE', x: -1236, z: 1244, y: 0 },
    { id: 'b', name: 'Defender', detail: 'FREE', x: 1380, z: -1320, y: 0 },
  ]);
  const marks = readVehicleMarkers();
  assert.equal(marks.length, 2, 'every registered vehicle appears');
  assert.equal(marks[1].x, 1380);
  // Malformed entries are ignored rather than breaking the map.
  setVehicleMarkers(() => [{ id: 'x', name: 'Bad', x: NaN, z: 0 }, null]);
  assert.equal(readVehicleMarkers().length, 0, 'invalid positions are dropped');
});
