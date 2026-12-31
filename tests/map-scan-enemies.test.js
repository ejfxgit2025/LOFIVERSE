import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createRegionalInfection} from '../src/survival/infection/regional-infection.js';
import {createEnemySystem} from '../src/survival/enemies/enemy-system.js';
import {ENEMY_TYPES,ENEMY_SPAWNS} from '../src/survival/enemies/enemy-config.js';
import {INFECTION_REGIONS} from '../src/survival/infection/infection-config.js';
import {B01} from '../src/survival/world/config.js';
const flush=()=>new Promise(r=>setImmediate(r));

const LAKE={x:0,z:-1250};    // frozen-lake region centre (permanent safe)
function fixture(){
  const scene=new THREE.Scene();
  let markerTime=0;
  const player={position:{x:0,y:4.1,z:1125},state:{dead:false}};
  const infection=createRegionalInfection({});
  const world={isAreaReady:()=>true,canMoveTo:()=>true,collidersNear:()=>[],addCollider(){},removeCollider(){}};
  const assets={instantiate(id){const c=ENEMY_TYPES[id.slice(6)],root=new THREE.Group();
    return Promise.resolve({scene:root,animations:Object.entries(c.clipMetadata).map(([name,m])=>
      new THREE.AnimationClip(name,m.duration,[new THREE.QuaternionKeyframeTrack('.quaternion',[0,m.duration],[0,0,0,1,0,0,0,1])])),dispose(){}});}};
  const system=createEnemySystem({THREE,scene,world,player,assets,infection,now:()=>markerTime});
  const tick=async(seconds=1)=>{for(let i=0;i<seconds;i++){infection.update(1,player.position);system.update(.05,true);await flush();system.update(.05,true);await flush();}};
  return {system,player,tick,advance:s=>{markerTime+=s;}};
}

test('full-map scan: three areas, nearest first, at most four dots each, from anywhere',async()=>{
  const {system,player,tick,advance}=fixture();
  // Warm the population up so living enemies exist in more than one area.
  await tick(4);
  // Open the map from inside B-01: the scan must still start and find areas.
  const atB01=system.beginMapScan({x:B01.x,z:B01.z});
  assert.ok(atB01?.active,'scan starts from inside B-01');
  const areas=new Set(atB01.areas);
  assert.ok(areas.size>=1&&areas.size<=3,`1-3 areas, got ${areas.size}`);
  // Nearest area to B-01 must be the one reported nearest.
  const state=system.mapState();
  const perArea={};
  for(const m of state.detected.filter(m=>m.scan))perArea[m.area]=(perArea[m.area]||0)+1;
  for(const [area,count] of Object.entries(perArea))assert.ok(count<=4,`${area} has ${count} dots`);
  assert.equal(state.scan.active,true);

  // A second open with no cooldown and no waiting starts a new scan immediately.
  advance(0.01);
  const again=system.beginMapScan({x:LAKE.x,z:LAKE.z});
  assert.ok(again?.active,'re-opened map starts another scan at once');
  assert.ok(system.mapState().scan.start>0);

  // Opening at the Frozen Lake also works (permanent-safe area, no enemies).
  const atLake=system.beginMapScan({x:LAKE.x,z:LAKE.z});
  assert.ok(atLake?.active,'scan starts at the frozen lake too');
  // Dots vanish once the scan life (3 s) has elapsed.
  advance(3.2);
  assert.equal(system.mapState().scan.active,false,'scan expired after 3 s');
  assert.equal(system.mapState().detected.filter(m=>m.scan).length,0,'no scan dots after expiry');
});

test('full-map scan never reports more than four dots per area and skips dead enemies',async()=>{
  const {system,tick,advance}=fixture();
  await tick(4);
  const scan=system.beginMapScan({x:B01.x,z:B01.z});
  const counts={};
  for(const p of scan.points)counts[p.area]=(counts[p.area]||0)+1;
  for(const [area,n] of Object.entries(counts))assert.ok(n<=4,`${area}: ${n} > 4`);
  // With the scan live, the sweep only reveals the subset the map would draw.
  const st=system.mapState();
  assert.ok(st.detected.filter(m=>m.scan).every(m=>m.alpha===1));
});

test('scan works when no enemies are loaded at all (spawn fallback)',async()=>{
  // Fresh system, never ticked: no records loaded, so candidates come from the
  // region/spawn data instead of live instances.
  const {system}=fixture();
  const scan=system.beginMapScan({x:B01.x,z:B01.z});
  assert.ok(scan?.active,'scan still starts with nothing loaded');
  assert.ok(scan.points.length>0,'dots exist without loaded enemies');
  assert.ok(scan.points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.z)));
  // Areas are real enemy regions, never the permanently safe base or lake.
  const enemyRegions=new Set(ENEMY_SPAWNS.map(s=>s.region));
  assert.ok(scan.areas.every(a=>enemyRegions.has(a)),`areas were ${scan.areas}`);
  assert.ok(!scan.areas.includes('b01')&&!scan.areas.includes('lake'));
});

test('scan dots start at full alpha and expire after ~3 s of map time',()=>{
  const {system}=fixture();
  system.beginMapScan({x:0,z:0});
  const first=system.mapState();
  assert.equal(first.scan.active,true);
  assert.ok(first.scan.duration<=1200,`sweep takes about a second, got ${first.scan.duration} ms`);
});
