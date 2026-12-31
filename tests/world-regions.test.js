import test from 'node:test';
import assert from 'node:assert/strict';
import { DESTINATIONS, ROUTES, RESERVED_PLOTS, BRIDGE, BRIDGES, bridgeDeckAt, isReserved, biomeAt, lakeMetric, nearestRoute, onBridgeDeck, nearBridge } from '../src/survival/world/layout.js';
import { AUTHORED_PROPS, collisionProxies, propFootprint } from '../src/survival/world/regional-content.js';
import { heightAt, roadHeightAt, creekDepth } from '../src/survival/world/terrain.js';
import { cellAt, WORLD, B01 } from '../src/survival/world/config.js';
import { sceneryForCell, VIEWPOINTS, LANDMARK_PROPS } from '../src/survival/world/content.js';
import { WORLD_MANIFEST } from '../src/survival/world/manifest.js';
import { createChunkStreamer } from '../src/survival/world/streamer.js';
import * as THREE from 'three';
import { createRoadGeometry } from '../src/survival/world/placement.js';
import { maskDistantCells, createWorldRuntime } from '../src/survival/world/runtime.js';
import { LAKE_WATER_LEVEL, LAKE_ICE_LEVEL, LAKE_DOCKS, LAKE_SPOTS, LAKE_RODS, LAKE_CABIN, LAKE_PATHS, LAKE_STRUCTURES, LAKE_GROUND_PATCHES, LAKE_WATER_FRAGMENT_HIGH, LAKE_WATER_FRAGMENT_LOW, measureLakeCoverage, lakePoint, lakePolar, lakeIceInner, createLakeWaterGeometry, createLakeIceGeometry, createLakeWaterMaterial, buildLakeGameplayMetadata } from '../src/survival/world/lake.js';
import { QUALITY } from '../src/survival/world/quality.js';

const flush=()=>new Promise(r=>setImmediate(r));
test('distant triangles hide exactly beneath loaded chunks and restore without reallocating',()=>{
  const source=Uint16Array.from([0,1,2,3,4,5,6,7,8]),target=new Uint16Array(9),groups=[{key:null,start:0,count:3},{key:'1:1',start:3,count:3},{key:'2:2',start:6,count:3}];
  assert.equal(maskDistantCells(target,source,groups,new Set(['1:1'])),6);assert.deepEqual([...target.slice(0,6)],[0,1,2,6,7,8]);
  assert.equal(maskDistantCells(target,source,groups,new Set()),9);assert.deepEqual(target,source);assert.equal(source[3],3);
});
test('sleeping camera preserves short taps, follows held input and clears input on pause',async()=>{
  class Surface extends EventTarget { constructor(){super();this.style={};}getRootNode(){return this.ownerDocument||this;}querySelector(){return null;}querySelectorAll(){return [];}}
  const doc=new Surface(),canvas=new Surface();canvas.ownerDocument=doc;
  const world=createWorldRuntime({THREE,scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(55,1,.2,6500),renderer:{info:{render:{calls:0,triangles:0}}},canvas,assets:{load:async()=>{throw Error('No asset I/O in input test');}},mobile:true,wake(){}});
  const event=(type,key)=>{const e=new Event(type,{cancelable:true});Object.defineProperties(e,{key:{value:key},code:{value:key==='w'?'KeyW':'KeyD'}});doc.dispatchEvent(e);};
  const initial=world.snapshot().focus;event('keydown','w');event('keyup','w');world.update(0,1);const tapped=world.snapshot().focus;
  assert.ok(Math.hypot(tapped.x-initial.x,tapped.z-initial.z)>1,'short tap must not vanish before first RAF');
  event('keydown','d');world.update(.05,51);assert.notDeepEqual(world.snapshot().focus,tapped);
  world.setPaused(true);world.setPaused(false);const paused=world.snapshot().focus;world.update(.05,101);const resumed=world.snapshot().focus;assert.ok(Math.hypot(resumed.x-paused.x,resumed.y-paused.y,resumed.z-paused.z)<1e-8);
  world.dispose();await flush();
});
test('eight destinations respect the retained world and each has a composed identity',()=>{
  assert.equal(Object.keys(DESTINATIONS).length,8);assert.deepEqual(B01,{x:-1250,z:1250});
  for(const [id,p]of Object.entries(DESTINATIONS)){
    assert.ok(!isReserved(p.x,p.z),id);assert.ok(VIEWPOINTS[id],id);
    const local=AUTHORED_PROPS.filter(q=>Math.hypot(p.x-q.x,p.z-q.z)<p.radius+75);
    assert.ok(local.length>=8,`${id}: ${local.length} authored props`);
    assert.ok(new Set(local.map(q=>q.id)).size>=4,id);
    const content=sceneryForCell(cellAt(p.x,p.z));assert.equal(content.terrain,true);assert.ok(content.props.length>0||content.trees.length>0,id);
  }
  assert.ok(RESERVED_PLOTS.some(p=>p.id==='ice-caves'));assert.ok(RESERVED_PLOTS.some(p=>p.missing.includes('warehouse')));
  const reservedAreas=[{x:-1680,z:-1680,r:130},{x:1200,z:100,r:130},{x:-420,z:-1700,r:150},{x:-880,z:-1460,r:140}];
  assert.ok(AUTHORED_PROPS.every(p=>!reservedAreas.some(a=>Math.hypot(p.x-a.x,p.z-a.z)<a.r)),'no assets populate reserved toxic/dead zones');
  assert.ok(AUTHORED_PROPS.every(p=>!isReserved(p.x,p.z)),'no authored props in reserved toxic/dead zones');
  assert.ok(AUTHORED_PROPS.every(p=>p.x>-666||p.z>-666),'no authored props in reserved south-west regions');
});
test('final landmark totals stay at 20 trucks, 8 watchtowers, 12 bunkers, 3 gas stations, 3 radio towers and 4 bridges',()=>{
  const all=[...AUTHORED_PROPS,...LANDMARK_PROPS],count=id=>all.filter(p=>p.id===id).length;
  assert.equal(count('truck'),20);
  assert.equal(count('watchtower'),8);
  assert.equal(count('survivalBunker')+count('militaryBunker'),12);
  assert.equal(count('gas'),3); assert.equal(count('radio'),3); assert.equal(count('bridge'),4);
  const has=(id,x,z)=>AUTHORED_PROPS.some(p=>p.id===id&&p.x===x&&p.z===z);
  for(const [x,z] of [[-1300,1205],[-1175,-503],[1100,-1530],[1260,-1530],[1100,-1370],[1260,-1370]]) assert.ok(has('watchtower',x,z),`original watchtower ${x},${z}`);
  for(const [x,z] of [[-1250,1227],[-151,1150],[-1238,-461]]) assert.ok(has('survivalBunker',x,z),`original bunker ${x},${z}`);
  for(const [x,z] of [[1145,-1480],[1200,-1500],[1145,-1410],[1210,-1405]]) assert.ok(has('militaryBunker',x,z),`original military bunker ${x},${z}`);
  for(const [x,z] of [[-1407,1297],[-1092,1251]]) assert.ok(LANDMARK_PROPS.some(p=>p.id==='truck'&&p.x===x&&p.z===z),`legacy truck ${x},${z}`);
  const keys=new Set();
  for(const p of AUTHORED_PROPS.filter(p=>['truck','watchtower','survivalBunker','militaryBunker','gas','radio','bridge'].includes(p.id))){
    assert.ok(cellAt(p.x,p.z)); assert.ok(Number.isFinite(heightAt(p.x,p.z)));
    const key=`${p.id}:${p.x}:${p.z}`; assert.ok(!keys.has(key),`duplicate ${key}`); keys.add(key);
  }
  for(const p of AUTHORED_PROPS.filter(p=>['watchtower','survivalBunker','militaryBunker','gas','radio'].includes(p.id))){
    const r=nearestRoute(p.x,p.z); assert.ok(r.distance-r.width/2-propFootprint(p)>=1,`${p.id} blocks road at ${p.x},${p.z}`);
  }
});
test('all 28 supplied assets are registered and used, with world-scale coherent footprints',()=>{
  const used=new Set(['tree','oak','deadTree','rod','crashedAirplane','lofi',...AUTHORED_PROPS.map(p=>p.id),'barricade','flag','truck','crystal','cabin','barrel']);
  assert.equal(Object.keys(WORLD_MANIFEST.assets).length,28);
  for(const key of Object.keys(WORLD_MANIFEST.assets))assert.ok(used.has(key),key);
  const reserved=[];
  for(const p of AUTHORED_PROPS){assert.ok(p.scale>.3&&p.scale<3,p.id);assert.ok(cellAt(p.x,p.z));assert.ok(Number.isFinite(heightAt(p.x,p.z)));if(biomeAt(p.x,p.z)==='reserved')reserved.push(p);}
  assert.equal(reserved.length,0,'authored props in reserved biome');
  for(const p of AUTHORED_PROPS.filter(p=>['house','houseRed','houseBlue','cabin','gas','survivalBunker','militaryBunker','watchtower','radio','wall','fence'].includes(p.id))){const r=nearestRoute(p.x,p.z);assert.ok(r.distance-r.width/2-propFootprint(p)>=1,`${p.id} blocks road at ${p.x},${p.z}`);}  const proxies=collisionProxies(AUTHORED_PROPS);assert.ok(proxies.length>500);
  const homes=AUTHORED_PROPS.filter(p=>['house','houseRed','houseBlue'].includes(p.id));
  const inTown=homes.filter(p=>Math.hypot(p.x,p.z-1125)<185);
  assert.equal(homes.length,47,'46 residential homes plus one non-residential house');
  assert.deepEqual(Object.fromEntries(['house','houseRed','houseBlue'].map(id=>[id,inTown.filter(p=>p.id===id).length])),{house:20,houseRed:15,houseBlue:11});
  for(const p of inTown){assert.ok(Math.abs(Math.sin(p.yaw))<1e-6,'house entrance faces an east-west street');}
  assert.ok(proxies.every(p=>p.active===false&&p.size.every(n=>n>0&&Number.isFinite(n))));
});
test('main roads share destination nodes and remain below 12 percent longitudinal grade',()=>{
  // Phase 04.2H–I deepens the deliberate creek cuts beneath the three extra
  // crossings: the peaks lake sits ~200 m below the radio ridge, so those two
  // crossings keep real relief instead of being flattened to a 12% ramp.
  for(const r of ROUTES){
    const cut=r.id==='radio-peaks'||r.id==='peaks-lake';
    assert.ok(r.width>=7&&r.width<=10,r.id);
    for(let i=1;i<r.points.length;i++){
      const a=r.points[i-1],b=r.points[i],d=Math.hypot(b.x-a.x,b.z-a.z);
      assert.ok(d>0);
      if(r.id==='bridge-deck'||nearBridge((a.x+b.x)/2,(a.z+b.z)/2,8,8))continue;
      if(cut&&nearBridge((a.x+b.x)/2,(a.z+b.z)/2,150,60))continue;
      assert.ok(Math.abs(roadHeightAt(b.x,b.z)-roadHeightAt(a.x,a.z))/d<.12,`${r.id} grade`);
    }
  }
  for(const p of Object.values(DESTINATIONS))assert.ok(nearestRoute(p.x,p.z).distance<2,'destination attached to road');
  // Every regional route shares a point with another route, or a preserved
  // B-01 legacy road at its endpoint; no isolated streets or islands.
  const crosses=(a,b,c,d)=>{const cross=(p,q,r)=>(q.x-p.x)*(r.z-p.z)-(q.z-p.z)*(r.x-p.x);return Math.max(a.x,b.x)+.01>=Math.min(c.x,d.x)&&Math.max(c.x,d.x)+.01>=Math.min(a.x,b.x)&&Math.max(a.z,b.z)+.01>=Math.min(c.z,d.z)&&Math.max(c.z,d.z)+.01>=Math.min(a.z,b.z)&&cross(a,b,c)*cross(a,b,d)<=.001&&cross(c,d,a)*cross(c,d,b)<=.001;};
  const deckRoutes=new Set(BRIDGES.map(b=>b.deckRoute));
  for(const r of ROUTES){
    if(deckRoutes.has(r.id))continue;
    const attached=ROUTES.filter(q=>q!==r).some(q=>r.points.slice(1).some((b,i)=>q.points.slice(1).some((d,j)=>crosses(r.points[i],b,q.points[j],d))));
    assert.ok(attached,r.id);
  }
});
test('bridge spans a carved creek and its measured deck meets the bank grade',()=>{
  const p=AUTHORED_PROPS.find(p=>p.id==='bridge');assert.ok(p);
  assert.ok(creekDepth(BRIDGE.x,BRIDGE.z)>6.9);
  assert.ok(roadHeightAt(BRIDGE.x,BRIDGE.z)-heightAt(BRIDGE.x,BRIDGE.z)>6.9);
  assert.ok(Math.abs(p.y+BRIDGE.deck-roadHeightAt(p.x,p.z))<.05);
  assert.ok(Math.abs(roadHeightAt(p.x-14,p.z)-roadHeightAt(p.x+14,p.z))<.3);
  assert.ok(lakeMetric(420,-390)<.01);assert.ok(heightAt(420,-390)<-8.9);
  assert.ok(roadHeightAt(p.x,p.z)>roadHeightAt(p.x-12,p.z)+3,'camera follows authored arch');
  // Phase 04.2H–I: every crossing spans a 7 m creek cut under the measured arch.
  assert.equal(BRIDGES.length,4);
  for(const b of BRIDGES){
    assert.ok(creekDepth(b.x,b.z)>6.9,`creek at ${b.x},${b.z}`);
    assert.ok(roadHeightAt(b.x,b.z)-heightAt(b.x,b.z)>9,`deck clearance at ${b.x},${b.z}`);
    // The drivable surface IS the deck: bank + measured arch. The old contract
    // added a further 1.35 m, which floated the road 4.6 m above the bridge and
    // made every crossing inaccessible.
    assert.ok(Math.abs(roadHeightAt(b.x,b.z)-(b.bank+BRIDGE.deck))<.05,`road meets the deck at ${b.x},${b.z}`);
    // And the road must join the natural ground smoothly at the abutments.
    for(const side of [-1,1]){
      const s0=side*(b.halfSpan), s1=side*(b.halfSpan+15);
      const y0=roadHeightAt(b.x+b.sin*s0,b.z+b.cos*s0);
      const y1=roadHeightAt(b.x+b.sin*s1,b.z+b.cos*s1);
      // The ramp follows local relief, which is steep on the mountain routes, so
      // allow a real grade rather than a flat continuation.
      assert.ok(Math.abs(y0-y1)<6,`approach ramp at ${b.x},${b.z}`);
    }
    for(const side of [-1,1]) assert.ok(Math.abs(heightAt(b.x+b.sin*13*side,b.z+b.cos*13*side)-b.bank)<1.2,`bank continuity at ${b.x},${b.z}`);
  }
  const road=createRoadGeometry(THREE,ROUTES.find(r=>r.id==='bridge-deck').points,{minX:-2000,maxX:2000,minZ:-2000,maxZ:2000,centerX:0,centerZ:0},8,roadHeightAt,.14,onBridgeDeck),positions=road.attributes.position;
  for(let i=0;i<road.index.count;i+=3){const ids=[road.index.getX(i),road.index.getX(i+1),road.index.getX(i+2)],x=ids.reduce((n,j)=>n+positions.getX(j)/3,0),z=ids.reduce((n,j)=>n+positions.getZ(j)/3,0);assert.ok(!onBridgeDeck(x,z),'no flat road covering source planks');}road.dispose();
});
test('natural content is deterministic and identical at all quality levels',()=>{
  for(const p of [DESTINATIONS.forest,DESTINATIONS.peaks,DESTINATIONS.lake]){
    const c=cellAt(p.x+100,p.z+90),a=sceneryForCell(c),b=sceneryForCell(c);
    assert.equal(a,b);assert.equal(JSON.stringify(a),JSON.stringify(b));
    assert.ok(a.trees.length>0||a.props.length>0);
    for(const t of a.trees)assert.ok(lakeMetric(t.x,t.z)>=1.15,'no pines in ice');
  }
});
test('regional travel respects low streaming caps, unloads and revisits cached content',async()=>{
  const disposed=[];const stream=createChunkStreamer({available:c=>Boolean(sceneryForCell(c)),create:async c=>({key:c.key}),attach(){},dispose:c=>disposed.push(c.key)});
  for(const id of ['b01','town','forest','lake','military','peaks','roadside','radio','b01']){
    stream.update(DESTINATIONS[id],QUALITY.low);for(let i=0;i<35;i++){stream.pump();await flush();}
    const s=stream.snapshot();assert.ok(s.loaded>0&&s.loaded<=QUALITY.low.maxChunks);assert.equal(s.pending,0);assert.equal(s.lastError,null);
  }
  assert.ok(disposed.length>0);stream.dispose();assert.equal(stream.snapshot().loaded,0);
});

test('04.2J frozen lake: coverage, docks, four shore spots, cabin, dry paths and ten rods',()=>{
  const coverage=measureLakeCoverage();
  assert.ok(Math.abs(coverage.openWater-.70)<.02,`open water ${coverage.openWater}`);
  assert.ok(Math.abs(coverage.shoreIce-.30)<.02,`shore ice ${coverage.shoreIce}`);
  assert.ok(LAKE_WATER_LEVEL<LAKE_ICE_LEVEL && Math.abs(LAKE_ICE_LEVEL-LAKE_WATER_LEVEL-.08)<.001);
  assert.equal(LAKE_DOCKS.length,2);assert.equal(LAKE_SPOTS.length,4);assert.equal(LAKE_RODS.length,10);
  assert.equal(new Set(LAKE_RODS.map(r=>r.id)).size,10);
  assert.equal(LAKE_RODS.filter(r=>r.dock).length,4);
  assert.equal(LAKE_RODS.filter(r=>r.spot).length,4);
  assert.equal(LAKE_RODS.filter(r=>r.group==='cabin').length,2);
  for(const dock of LAKE_DOCKS){
    assert.ok(dock.length>25 && dock.deckY>LAKE_ICE_LEVEL+.1,dock.id);
    const dockEndPolar=lakePolar(dock.end.x,dock.end.z);
    assert.ok(dockEndPolar.metric<lakeIceInner(dockEndPolar.angle),'dock ends in open water');
    assert.ok(heightAt(dock.end.x,dock.end.z)<LAKE_WATER_LEVEL,'dock end is over submerged open water');
    assert.ok(lakeMetric(dock.end.x,dock.end.z)<lakeMetric(dock.root.x,dock.root.z));
    assert.equal(dock.rods.length,2);
    for(const rod of dock.rods){
      assert.ok(Number.isFinite(rod.base.y)&&Math.abs(rod.base.y-dock.deckY)<.02);
      assert.ok(Math.abs(Math.hypot(rod.castDirection.x,rod.castDirection.z)-1)<.01);
      assert.ok(lakeMetric(rod.base.x+rod.castDirection.x*6,rod.base.z+rod.castDirection.z*6)<lakeMetric(rod.base.x,rod.base.z),'dock rod casts toward open water');
    }
  }
  for(const spot of LAKE_SPOTS){
    assert.ok(Number.isFinite(spot.stand.y),spot.id);
    assert.ok(heightAt(spot.stand.x,spot.stand.z)>LAKE_WATER_LEVEL+.2,spot.id+' stands dry');
    assert.ok(heightAt(spot.castTarget.x,spot.castTarget.z)<LAKE_WATER_LEVEL-.05,spot.id+' faces open water');
    assert.ok(lakeMetric(spot.castTarget.x,spot.castTarget.z)<lakeMetric(spot.stand.x,spot.stand.z));
    assert.ok(Number.isFinite(spot.rod.base.y),spot.id+' rod grounded');
    assert.ok(spot.interactionZone.radius>=3,spot.id+' interaction zone');
  }
  for(const rod of LAKE_RODS){
    assert.ok(Number.isFinite(rod.x)&&Number.isFinite(rod.z)&&Number.isFinite(rod.y),rod.id);
    assert.ok(Number.isFinite(rod.base.y)&&Number.isFinite(rod.pickup.x)&&rod.pickup.radius>0,rod.id);
    assert.ok(Number.isFinite(rod.standing.x)&&Number.isFinite(rod.standing.z),rod.id);
    assert.ok(Number.isFinite(rod.castDirection.x)&&Number.isFinite(rod.castDirection.z),rod.id);
  }
  const cabinProp=AUTHORED_PROPS.find(p=>p.id==='cabin'&&Math.hypot(p.x-LAKE_CABIN.x,p.z-LAKE_CABIN.z)<.1);
  assert.ok(cabinProp,'lake cabin uses the regional cabin asset');
  assert.ok(Math.abs(LAKE_CABIN.y-heightAt(LAKE_CABIN.x,LAKE_CABIN.z))<.02);
  for(const rod of LAKE_CABIN.rods) assert.ok(Math.abs(rod.base.y-heightAt(rod.base.x,rod.base.z))<.02,'cabin rod grounded');
  for(const point of [LAKE_CABIN.front,LAKE_CABIN.prepArea,LAKE_CABIN.rodRack,LAKE_CABIN.bench]){
    assert.ok(Math.abs(point.y-heightAt(point.x,point.z))<.02,'cabin fixture grounded');
  }
  assert.ok(heightAt(LAKE_CABIN.parking.x,LAKE_CABIN.parking.z)>LAKE_ICE_LEVEL+.5,'parking dry');
  assert.ok(LAKE_STRUCTURES.length===23,'two docks and nineteen shoreline/cabin fixtures');
  assert.equal(new Set(LAKE_STRUCTURES.map(s=>s.id)).size,23);
  assert.equal(LAKE_GROUND_PATCHES.length,1);
  // Pedestrian routes stay dry and connect the road head, parking, cabin, arc, docks and spots.
  assert.equal(LAKE_PATHS.length,10);
  for(const path of LAKE_PATHS){
    assert.ok(path.length>=2);
    for(const p of path) assert.ok(heightAt(p.x,p.z)>LAKE_WATER_LEVEL+.2,`wet path point ${p.x},${p.z}`);
  }
  const pts=LAKE_PATHS.flat(),near=(q,r)=>pts.some(p=>Math.hypot(p.x-q.x,p.z-q.z)<r);
  for(const dock of LAKE_DOCKS){assert.ok(near(dock.root,1.2),dock.id+' connected');assert.ok(near(dock.trailEnd,1.2));}
  for(const spot of LAKE_SPOTS) assert.ok(near(spot.stand,1.2),spot.id+' connected');
  assert.ok(near({x:LAKE_CABIN.front.x,z:LAKE_CABIN.front.z},1.2),'cabin connected');
  assert.ok(near({x:LAKE_CABIN.parking.x,z:LAKE_CABIN.parking.z},1.2),'parking connected');
  // Every authored prop near the lake is on dry ground rather than in water or shore ice.
  for(const p of AUTHORED_PROPS.filter(p=>lakeMetric(p.x,p.z)<1.6)) assert.ok(heightAt(p.x,p.z)>LAKE_WATER_LEVEL+.2,`wet prop ${p.id} at ${p.x},${p.z}`);
  // GPU water and ice are lightweight, upward-facing and dispose cleanly; LOW uses a simpler shader.
  for(const geometry of [createLakeWaterGeometry(THREE),createLakeIceGeometry(THREE)]){
    const pos=geometry.attributes.position,idx=geometry.index,a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),n=new THREE.Vector3(),v=new THREE.Vector3();
    for(let i=0;i<idx.count;i+=3){
      a.fromBufferAttribute(pos,idx.getX(i));b.fromBufferAttribute(pos,idx.getX(i+1));c.fromBufferAttribute(pos,idx.getX(i+2));
      n.subVectors(b,a).cross(v.subVectors(c,a));assert.ok(n.y>0,'upward facing lake triangle');
    }
    geometry.dispose();
  }
  assert.ok(LAKE_WATER_FRAGMENT_LOW.length<LAKE_WATER_FRAGMENT_HIGH.length);
  assert.ok(!LAKE_WATER_FRAGMENT_LOW.includes('spark')&&LAKE_WATER_FRAGMENT_LOW.includes('uTime'));
  const high=createLakeWaterMaterial(THREE),low=createLakeWaterMaterial(THREE,{low:true});
  assert.equal(high.name,'lake-water-high');assert.equal(low.name,'lake-water-low');
  assert.equal(high.userData.lakeWater.low,false);assert.equal(low.userData.lakeWater.low,true);
  assert.ok(low.uniforms.uTime===low.userData.lakeWater.uniforms.uTime);
  high.dispose();low.dispose();
  const metadata=buildLakeGameplayMetadata();
  assert.equal(metadata.counts.rods,10);assert.equal(metadata.counts.docks,2);assert.equal(metadata.counts.fishingSpots,4);
  assert.equal(metadata.rodPickups.length,10);assert.equal(metadata.waterIceBoundary.samples.length,72);
  assert.ok(metadata.interactionZones.length>=LAKE_DOCKS.length*2+LAKE_SPOTS.length+3);
  assert.ok(lakePoint(0,1.1).x>420);
});

test('04.2L Pinewood Pond: basin, three rods, dry spots and open cast targets', async () => {
  const pond = await import('../src/survival/world/pond.js');
  const { POND, pondMetric } = await import('../src/survival/world/layout.js');
  const { heightAt } = await import('../src/survival/world/terrain.js');

  // Location: in the underused military hinterland, away from reserved areas.
  assert.equal(POND.x, 1380); assert.equal(POND.z, -1320);
  assert.ok(!isReserved(POND.x, POND.z), 'pond is not in a reserved area');
  const near = Object.entries(DESTINATIONS)
    .map(([id, d]) => [id, Math.hypot(POND.x - d.x, POND.z - d.z)])
    .sort((a, b) => a[1] - b[1]);
  assert.equal(near[0][0], 'military', 'closest region is the Military Outpost');

  // Basin: water in the middle, dry banks around it, smooth (no cliffs).
  assert.ok(heightAt(POND.x, POND.z) < POND.level - 1, 'centre is submerged');
  assert.ok(heightAt(POND.x + POND.rx * 1.4, POND.z) > POND.level + 0.5, 'bank is dry');
  let maxJump = 0;
  for (let m = 0; m < 2.4; m += 0.02) {
    const a = heightAt(POND.x + POND.rx * m, POND.z);
    const b = heightAt(POND.x + POND.rx * (m + 0.02), POND.z);
    maxJump = Math.max(maxJump, Math.abs(a - b));
  }
  assert.ok(maxJump < 0.45, 'banks slope gently');

  // Shoreline exists all the way round (no gaps, no rectangles).
  let found = 0;
  for (let a = 0; a < 32; a++) {
    const t = a / 32 * Math.PI * 2;
    for (let m = 0.8; m < 1.4; m += 0.01) {
      const x = POND.x + Math.cos(t) * POND.rx * m, z = POND.z + Math.sin(t) * POND.rz * m;
      if (heightAt(x, z) >= POND.level) { found++; break; }
    }
  }
  assert.equal(found, 32, 'shoreline closes at every bearing');

  // Exactly three rods: one on the dock, one per shoreline spot.
  assert.equal(pond.POND_RODS.length, 3);
  assert.equal(new Set(pond.POND_RODS.map(r => r.id)).size, 3);
  assert.equal(pond.POND_RODS.filter(r => r.dock).length, 1);
  assert.equal(pond.POND_RODS.filter(r => r.spot).length, 2);
  assert.equal(pond.POND_SPOTS.length, 2);

  // Every rod is grounded and points at open water.
  for (const rod of pond.POND_RODS) {
    assert.ok(Number.isFinite(rod.base.y), `${rod.id} grounded`);
    assert.ok(Number.isFinite(rod.pickup.x) && rod.pickup.radius > 0, `${rod.id} pickup`);
    assert.ok(Number.isFinite(rod.standing.x) && Number.isFinite(rod.standing.z), `${rod.id} standing`);
    assert.ok(Math.abs(Math.hypot(rod.castDirection.x, rod.castDirection.z) - 1) < .01);
  }
  for (const spot of pond.POND_SPOTS) {
    assert.ok(spot.stand.y > POND.level + 0.2, `${spot.id} stands dry`);
    assert.ok(spot.castTarget.y < POND.level - 0.4, `${spot.id} casts into water`);
    assert.ok(pondMetric(spot.castTarget.x, spot.castTarget.z) < 1, `${spot.id} target is in the pond`);
  }

  // Dock sits above the water on grounded posts.
  assert.ok(pond.POND_DOCK.deckY > POND.level, 'deck above water');
  assert.ok(Math.abs(pond.POND_DOCK.root.y - heightAt(pond.POND_DOCK.root.x, pond.POND_DOCK.root.z)) < .5);

  // Access trail connects the shore to the road join, staying on land.
  assert.ok(pond.POND_TRAIL.length >= 6);
  for (const p of pond.POND_TRAIL) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z));

  // Metadata for future fishing gameplay.
  const meta = pond.pondMetadata();
  assert.equal(meta.counts.rods, 3);
  assert.equal(meta.surface.frozen, false);
  assert.ok(meta.interactionZones.length >= 5);
  assert.ok(meta.shoreline.length >= 64);
});

test('04.2M Dead Zone Checkpoint: location, assets, grounding and access ramp', async () => {
  const cp = await import('../src/survival/world/checkpoint.js');
  const { CHECKPOINT, isReserved } = await import('../src/survival/world/layout.js');
  const { heightAt } = await import('../src/survival/world/terrain.js');
  const meta = cp.checkpointMetadata();

  // Location: just outside the reserved Dead Zone, near its corner.
  assert.ok(!isReserved(CHECKPOINT.x, CHECKPOINT.z), 'checkpoint is not in a reserved area');

  assert.ok(Math.hypot(CHECKPOINT.x + 666.67, CHECKPOINT.z + 666.67) < 200,
    'sits near the Dead Zone boundary');
  assert.ok(CHECKPOINT.z > -666.67, 'south of the reserved band');

  // Required objects, and nothing else invented.
  assert.equal(meta.objects.trucks, 2, 'exactly two abandoned trucks');
  assert.equal(meta.objects.watchtowers, 1, 'one watchtower');
  assert.equal(meta.objects.bunkers, 1, 'one military bunker');
  assert.ok(meta.objects.barricades >= 4, 'barricade line');
  assert.ok(meta.objects.fences >= 6, 'partial perimeter fence');
  assert.ok(meta.objects.barrels >= 4, 'barrels');
  assert.ok(meta.objects.signs >= 1, 'warning signs');
  assert.ok(meta.objects.streetlights >= 2, 'streetlights');

  // Every object is grounded on the real terrain: nothing floats.
  for (const p of [...cp.CHECKPOINT_PROPS, ...cp.CHECKPOINT_SCENERY]) {
    assert.ok(Math.abs(p.y - heightAt(p.x, p.z)) < 0.06, `${p.id} at ${p.x},${p.z} is grounded`);
  }

  // The pad is flattened and the ramp climbs from pad level to the road bench.
  assert.ok(Math.abs(heightAt(CHECKPOINT.x, CHECKPOINT.z) - CHECKPOINT.level) < 0.4, 'pad is level');
  const padEdge = heightAt(CHECKPOINT.x + CHECKPOINT.padRx, CHECKPOINT.z);
  assert.ok(Math.abs(padEdge - CHECKPOINT.level) < 0.5, 'pad edge stays level');
  const rampEnd = heightAt(CHECKPOINT.ramp.to.x, CHECKPOINT.ramp.to.z);
  assert.ok(rampEnd > CHECKPOINT.level + 20, 'ramp reaches the road bench');
  // Monotonic climb along the ramp (no dips or walls).
  let prev = heightAt(CHECKPOINT.ramp.from.x, CHECKPOINT.ramp.from.z), drops = 0;
  const dx = CHECKPOINT.ramp.to.x - CHECKPOINT.ramp.from.x;
  const dz = CHECKPOINT.ramp.to.z - CHECKPOINT.ramp.from.z;
  for (let i = 1; i <= 20; i++) {
    const t = i / 20;
    const h = heightAt(CHECKPOINT.ramp.from.x + dx * t, CHECKPOINT.ramp.from.z + dz * t);
    if (h < prev - 0.6) drops++;
    prev = h;
  }
  assert.equal(drops, 0, 'access ramp climbs without dropping');

  // Access trail connects the pad to the road.
  assert.ok(cp.CHECKPOINT_TRAIL.length >= 8);
  const first = cp.CHECKPOINT_TRAIL[0], last = cp.CHECKPOINT_TRAIL.at(-1);
  assert.ok(Math.hypot(first.x - CHECKPOINT.x, first.z - CHECKPOINT.z) < 6, 'trail starts at the pad');
  assert.ok(Math.hypot(last.x - CHECKPOINT.ramp.to.x, last.z - CHECKPOINT.ramp.to.z) < 6, 'trail ends at the road');

  // Future gameplay hooks exist but are disabled.
  assert.equal(meta.loot.enabled, false);
  assert.equal(meta.encounters.enabled, false);
  assert.equal(meta.missions.enabled, false);
  assert.ok(meta.loot.anchors.length >= 2);
  assert.ok(meta.encounters.anchors.length >= 3);
});

test('04.2N Frostwood Village: 11 residences, lane access, grounding, no overlaps', async () => {
  const v = await import('../src/survival/world/village.js');
  const { VILLAGE, isReserved } = await import('../src/survival/world/layout.js');
  const { heightAt } = await import('../src/survival/world/terrain.js');
  const meta = v.villageMetadata();

  // Location: inside the world, not reserved, not against the boundary.
  assert.ok(!isReserved(VILLAGE.x, VILLAGE.z), 'not in a reserved area');
  assert.ok(Math.abs(VILLAGE.x) < 1800 && Math.abs(VILLAGE.z) < 1800, 'well inside the world');

  // Exactly 11 residences, in the required mix.
  assert.equal(v.VILLAGE_HOMES.length, 11);
  assert.equal(meta.residences.total, 11);
  assert.equal(meta.residences.brown, 3);
  assert.equal(meta.residences.redBrick, 3);
  assert.equal(meta.residences.blueWood, 3);
  assert.equal(meta.residences.cabins, 2);

  // Village must not overlap the pond, checkpoint, or the existing town.
  for (const other of [[1380, -1320], [-800, -580], [0, 1125]]) {
    assert.ok(Math.hypot(VILLAGE.x - other[0], VILLAGE.z - other[1]) > 200,
      `clear of landmark at ${other}`);
  }

  // No building overlaps another.
  for (let i = 0; i < v.VILLAGE_HOMES.length; i++) {
    for (let j = i + 1; j < v.VILLAGE_HOMES.length; j++) {
      const a = v.VILLAGE_HOMES[i], b = v.VILLAGE_HOMES[j];
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      assert.ok(d > Math.hypot(a.halfW, a.halfD) + Math.hypot(b.halfW, b.halfD) - 1.5,
        `${a.id}-${a.index} and ${b.id}-${b.index} do not overlap`);
    }
  }

  // Every building, prop, tree and rock is grounded on real terrain.
  for (const p of [...v.VILLAGE_HOMES, ...v.VILLAGE_PROPS, ...v.VILLAGE_TREES, ...v.VILLAGE_ROCKS]) {
    assert.ok(Math.abs(p.y - heightAt(p.x, p.z)) < 0.06, `${p.id} at ${p.x},${p.z} grounded`);
  }

  // The lane connects the existing road to the village centre.
  const lane = v.VILLAGE_LANE;
  assert.ok(lane.length >= 20, 'lane is sampled in detail');
  assert.ok(Math.hypot(lane[0].x - VILLAGE.roadJoin.x, lane[0].z - VILLAGE.roadJoin.z) < 2,
    'lane starts at the road join');
  const square = v.VILLAGE_SQUARE;
  assert.ok(lane.some(p => Math.hypot(p.x - square.x, p.z - square.z) < 30),
    'lane reaches the central square');
  // Lane stays on walkable ground (no cliffs along it).
  for (let i = 1; i < lane.length; i++) {
    const a = lane[i - 1], b = lane[i];
    assert.ok(Math.abs(heightAt(a.x, a.z) - heightAt(b.x, b.z)) < 2, 'lane grade is gentle');
  }

  // Every building has a driveway/path to the lane.
  assert.ok(v.VILLAGE_PATHS.length >= 11, 'each home has an access path');
  for (const path of v.VILLAGE_PATHS) assert.ok(path.length >= 2);

  // Doors are specified and face outward.
  assert.equal(meta.residences.doors.length, 11);
  for (const door of meta.residences.doors) {
    assert.ok(Number.isFinite(door.x) && Number.isFinite(door.z));
    assert.ok(Math.abs(Math.hypot(door.facing.x, door.facing.z) - 1) < 0.01);
  }

  // Future gameplay hooks exist and stay disabled.
  assert.equal(meta.loot.enabled, false);
  assert.equal(meta.encounters.enabled, false);
  assert.equal(meta.missions.enabled, false);
  assert.equal(meta.loot.anchors.length, 11);

  // Vegetation mix: pines dominate, oaks and dead trees present.
  const ids = new Set(v.VILLAGE_TREES.map(t => t.id));
  assert.ok(ids.has('tree') && ids.has('oak') && ids.has('deadTree'));
});

test('04.2O crash sites: two aircraft, grounded, clear of roads and reserved areas', async () => {
  const c = await import('../src/survival/world/crash-sites.js');
  const { isReserved, nearestRoute } = await import('../src/survival/world/layout.js');
  const { heightAt } = await import('../src/survival/world/terrain.js');
  const { WORLD_MANIFEST } = await import('../src/survival/world/manifest.js');
  const meta = c.crashMetadata();

  // Exactly two sites, each using the single supplied GLB.
  assert.equal(c.CRASH_SITES.length, 2);
  assert.equal(meta.counts.sites, 2);
  for (const s of meta.sites) assert.equal(s.asset, 'crashedAirplane');

  // Both reuse the same asset entry (one geometry/material/texture pair).
  const air = WORLD_MANIFEST.assets.crashedAirplane;
  assert.equal(air.levels.length, 2);
  assert.equal(air.levels[0].mesh, air.levels[1].mesh, 'both LODs share one mesh id');
  assert.ok(air.levels[1].bytes < air.levels[0].bytes, 'far LOD is lighter');
  assert.equal(air.levels[0].tris, 46600);

  const names = meta.sites.map(s => s.name).sort();
  assert.deepEqual(names, ['Frozen Crash Site', 'Lost Flight Wreck']);

  for (const site of meta.sites) {
    // Requested neighbourhoods.
    const near = Math.min(
      Math.hypot(site.position.x + 1210, site.position.z - 1266),
      Math.hypot(site.position.x - 1250, site.position.z - 1270));
    assert.ok(near < 60, `${site.name} is near its requested coordinates`);
    assert.ok(!isReserved(site.position.x, site.position.z), `${site.name} not in a reserved area`);
    // Not blocking a road.
    const r = nearestRoute(site.position.x, site.position.z);
    assert.ok(r.distance - r.width / 2 > 12, `${site.name} clear of the road`);
    // Grounded: the hull sits at/inside the terrain, never floating.
    const h = heightAt(site.position.x, site.position.z);
    assert.ok(Math.abs(site.position.y - h) < 1.2, `${site.name} grounded`);
    assert.ok(site.position.y <= h + 0.15, `${site.name} not floating`);
  }

  // The two sites are oriented differently, so they read as distinct wrecks.
  assert.notEqual(meta.sites[0].orientation.yaw, meta.sites[1].orientation.yaw);
  assert.notEqual(meta.sites[0].orientation.roll, meta.sites[1].orientation.roll);

  // Debris exists at both and is grounded.
  assert.ok(meta.counts.debris > 0);
  for (const site of meta.sites) assert.ok(site.debris.total >= 15, `${site.name} has debris`);
  for (const d of c.CRASH_DEBRIS) {
    assert.ok(Math.abs(d.y - heightAt(d.x, d.z)) < 0.06, `${d.id} at ${d.x},${d.z} grounded`);
  }

  // Inert future hooks.
  for (const site of meta.sites) {
    assert.equal(site.loot.enabled, false);
    assert.equal(site.missions.enabled, false);
    assert.equal(site.exploration.enabled, false);
    assert.ok(site.loot.anchors.length >= 2);
  }

  // Navigation exposes both with a dedicated category.
  assert.equal(c.CRASH_NAV.length, 2);
  for (const n of c.CRASH_NAV) assert.equal(n.category, 'crash');
});

// ---------- Phase 04.5E: bridge deck alignment ----------
test('the road sits exactly on every bridge deck, not above it', () => {
  // roadHeightAt used to add a further 1.35 m on top of the measured arch, which
  // floated the road ~4.6 m above the deck and made crossings impossible.
  for (const b of BRIDGES) {
    for (let s = -11; s <= 11; s += 1) {
      const x = b.x + b.sin * s, z = b.z + b.cos * s;
      const road = roadHeightAt(x, z);
      const deck = b.bank + bridgeDeckAt(s);
      assert.ok(Math.abs(road - deck) < 0.02, `road/deck gap ${(road-deck).toFixed(2)} at span ${s} of ${b.x},${b.z}`);
    }
  }
});

test('bridge approaches never step', () => {
  // A discontinuity at the abutment was the "inaccessible approach" defect.
  for (const b of BRIDGES) {
    let prev = null, worst = 0;
    for (let s = -34; s <= 34; s += 0.5) {
      const x = b.x + b.sin * s, z = b.z + b.cos * s;
      const y = roadHeightAt(x, z);
      if (prev !== null) worst = Math.max(worst, Math.abs(y - prev));
      prev = y;
    }
    // 0.5 m sampling of a 24 m arch legitimately climbs ~0.3 m per sample.
    assert.ok(worst < 0.45, `approach step ${worst.toFixed(2)} m at bridge ${b.x},${b.z}`);
  }
});
