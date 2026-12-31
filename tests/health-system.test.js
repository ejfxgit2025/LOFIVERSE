import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {HEALTH_BOXES,healthBoxesForCell,AMMO_BOXES,COIN_BOXES,AUTHORED_PROPS,propFootprint,naturalForCell} from '../src/survival/world/regional-content.js';
import {cellAt,B01} from '../src/survival/world/config.js';
import {nearestRoute,lakeMetric,isReserved,RESERVED_PLOTS} from '../src/survival/world/layout.js';
import {surfaceHeightAt} from '../src/survival/world/terrain.js';
import {VEHICLE_PLACEMENTS} from '../src/survival/vehicle/vehicle-config.js';
import {FROST_STATIONS} from '../src/survival/frostlaunch/frost-config.js';
import {HOOPS_COURTS} from '../src/survival/basketball/hoops-config.js';
import {SURVIVAL_ASSETS} from '../src/survival/assets.js';
import {MAX_HEALTH,HEALTH_BOX_RESTORE,HEALTH_BOX_RESPAWN_MS,RESPAWN_DELAY_MS,HEALTH_STORAGE_KEY,
  createPlayerHealth,createHealthBoxStore} from '../src/player/health.js';
import {B01_BASE_RADIUS,HEALTH_COLLECT_RANGE,RESPAWN_POINT,insideB01,createSurvivalHealth} from '../src/survival/player/health-system.js';

function glb(file){const b=fs.readFileSync(file);return {bytes:b.length,json:JSON.parse(b.subarray(20,20+b.readUInt32LE(12)).toString())};}

test('health box asset shares the optimized collectible budget with original material preserved',()=>{
  assert.equal(SURVIVAL_ASSETS['health-box'].url,'./assets/survival/health_box.glb');
  const asset=glb('public/assets/survival/health_box.glb');
  assert.ok(asset.bytes>=500000&&asset.bytes<=1500000,`bytes ${asset.bytes}`);
  assert.ok(asset.json.extensionsUsed.includes('EXT_meshopt_compression'));
  assert.ok(asset.json.extensionsUsed.includes('KHR_texture_basisu'));
  const triangles=asset.json.meshes.flatMap(m=>m.primitives).reduce((sum,p)=>sum+asset.json.accessors[p.indices??p.attributes.POSITION].count/3,0);
  assert.equal(triangles,13587);
  assert.equal(asset.json.images.filter(i=>i.mimeType==='image/ktx2').length,3);
  for(const i of asset.json.images)if(i.uri)assert.ok(fs.existsSync(`public/assets/survival/${i.uri}`));
  // Original Tripo PBR material untouched: one material, white base, full metal/rough
  // (factors omitted in glTF default to exactly these values).
  assert.equal(asset.json.materials.length,1);
  const pbr=asset.json.materials[0].pbrMetallicRoughness;
  assert.deepEqual(pbr.baseColorFactor??[1,1,1,1],[1,1,1,1]);
  assert.equal(pbr.metallicFactor??1,1);
  assert.equal(pbr.roughnessFactor??1,1);
  assert.ok(pbr.baseColorTexture);
});

test('14 health boxes sit in accessible open ground with exclusive positions and cell indexing',()=>{
  const totals={},used=[];
  for(const box of HEALTH_BOXES){
    totals[box.zone]=(totals[box.zone]||0)+1;
    const {x,z}=box,c=cellAt(x,z),r=nearestRoute(x,z);
    assert.ok(healthBoxesForCell(c).includes(box),`${box.id}: cell index`);
    assert.ok(r.distance>=r.width/2+2.5,`${box.id}: road`);
    assert.ok(!isReserved(x,z)&&lakeMetric(x,z)>=1.15,`${box.id}: reserved/lake`);
    assert.ok(!RESERVED_PLOTS.some(p=>Math.abs(x-p.x)<p.rx+4&&Math.abs(z-p.z)<p.rz+4),`${box.id}: plot`);
    assert.ok(!AUTHORED_PROPS.some(p=>Math.hypot(x-p.x,z-p.z)<propFootprint(p)+3),`${box.id}: prop`);
    for(const p of [...AMMO_BOXES,...FROST_STATIONS,...VEHICLE_PLACEMENTS,...HOOPS_COURTS,...COIN_POSITIONS()])
      assert.ok(Math.hypot(x-p.x,z-p.z)>=(p.padRadius?p.padRadius+12:p.station?18:p.type?12:5),`${box.id}: landmark crowding`);
    assert.ok(!used.some(p=>Math.hypot(x-p.x,z-p.z)<5));used.push({x,z});
    const y=surfaceHeightAt(x,z,32);
    for(const n of [8,16,32])for(const dx of [-.5,.5])for(const dz of [-.5,.5])assert.ok(Math.abs(surfaceHeightAt(x+dx,z+dz,n)-y)<=.08,`${box.id}: slope`);
    const nat=naturalForCell(c);
    assert.ok(!nat.trees.some(p=>Math.hypot(x-p.x,z-p.z)<4),`${box.id}: natural tree`);
    assert.ok(!nat.props.some(p=>Math.hypot(x-p.x,z-p.z)<propFootprint(p)+3),`${box.id}: natural prop`);
  }
  assert.equal(used.length,14);
  assert.deepEqual(totals,{b01:2,town:3,military:3,gas:2,forest:2,lake:1,remote:1});
  // Base boxes cover the spawn plateau; every box is grounded on real terrain.
  assert.ok(HEALTH_BOXES.some(b=>insideB01(b.x,b.z)));
});
function COIN_POSITIONS(){
  // Guard landmark spacing against the existing coin box positions too.
  return COIN_BOXES.flatMap(b=>b.positions);
}

test('health core: 100 max, clamped damage/healing, death at zero, respawn reset',()=>{
  const events=[],health=createPlayerHealth({now:()=>1000,notify:e=>events.push(e)});
  assert.equal(health.max(),100);assert.equal(health.current(),100);assert.ok(health.isFull());
  assert.equal(health.damage(10,'enemy'),10);assert.equal(health.current(),90);
  assert.equal(health.damage(0),0);assert.equal(health.damage(-5),0);assert.equal(health.damage(NaN),0);
  assert.equal(health.heal(5,'health-box'),5);assert.equal(health.current(),95);
  assert.equal(health.heal(HEALTH_BOX_RESTORE),5); // heals clamp at exactly full
  assert.equal(health.current(),100);
  assert.equal(health.heal(5),0); // full health never over-heals
  assert.equal(health.damage(500,'crush'),100);assert.equal(health.current(),0);assert.ok(health.isDead());
  assert.equal(health.heal(25),0);assert.equal(health.damage(5),0); // dead is inert
  assert.ok(events.some(e=>e.type==='death'));
  assert.equal(health.reset(),100);assert.ok(!health.isDead());assert.ok(health.isFull());
  // Fractional regen stays clamped and gradual.
  const hurt=createPlayerHealth({});hurt.damage(40);
  assert.equal(hurt.regen(1),5);assert.equal(hurt.regen(0.5,8),4);
  assert.ok(Math.abs(hurt.current()-MAX_HEALTH+31)<1e-9);
  assert.equal(hurt.regen(10,8),31); // remaining deficit only, exactly full after
  assert.ok(hurt.isFull());
});

test('health box store: device-local claims survive reloads, expire after 90s, ignore unknown ids',()=>{
  let raw=null;const storage={getItem:()=>raw,setItem:(k,v)=>{assert.equal(k,HEALTH_STORAGE_KEY);raw=v;}};
  const ids=HEALTH_BOXES.map(b=>b.id),t=50000;
  let store=createHealthBoxStore({storage,now:()=>t,ids});
  assert.equal(store.collect(ids[0],t),HEALTH_BOX_RESTORE);
  assert.equal(store.collect(ids[0],t+HEALTH_BOX_RESPAWN_MS-1),0);
  assert.equal(store.collect('health-ghost-99',t),0);
  const saved=raw;
  store=createHealthBoxStore({storage,now:()=>t+1000,ids});
  assert.equal(store.available(ids[0]),false); // claim survives reload
  store=createHealthBoxStore({storage,now:()=>t+HEALTH_BOX_RESPAWN_MS+1,ids});
  assert.equal(store.available(ids[0]),true);
  assert.equal(store.collect(ids[0],t+HEALTH_BOX_RESPAWN_MS+1),HEALTH_BOX_RESTORE);
  assert.equal(JSON.parse(saved).version,1);
  const corrupt=createHealthBoxStore({storage:undefined,now:()=>t,ids});
  assert.equal(corrupt.collect(ids[1],t),HEALTH_BOX_RESTORE);
});

function runtimeHarness({t=200000,storage,documentStub,respawnReady=null}={}){
  let T=t;
  const scene=new THREE.Scene();
  const source=new THREE.Group();
  source.add(new THREE.Mesh(new THREE.BoxGeometry(.7,.6,.7),new THREE.MeshStandardMaterial({color:0xff5a5a})));
  const player={position:new THREE.Vector3(RESPAWN_POINT.x,surfaceHeightAt(RESPAWN_POINT.x,RESPAWN_POINT.z,32),RESPAWN_POINT.z),
    spawned:null,hits:0,deaths:0,
    spawn(x,z){this.spawned={x,z};this.position.set(x,surfaceHeightAt(x,z,32),z);},
    triggerHit(){this.hits++;},triggerDeath(){this.deaths++;}};
  const doc=documentStub||new EventTarget();
  const system=createSurvivalHealth({THREE,scene,player,doc,now:()=>T,storage,respawnReady,
    assets:{acquire:id=>{assert.equal(id,'health-box');return {promise:Promise.resolve({scene:source}),release:()=>{}};}}});
  return {scene,player,doc,system,advance:ms=>{T+=ms;},at:(dt=0)=>{system.update(dt);}};
}
const settle=async()=>{for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));};

test('runtime: boxes load as shared instances, auto-collect restores 25 HP, full health never consumes',async()=>{
  // The remote-zone box stands alone in its cell neighborhood.
  const box=HEALTH_BOXES.find(b=>b.zone==='remote'),h=runtimeHarness();
  h.player.position.set(box.x,surfaceHeightAt(box.x,box.z,32),box.z);
  h.at();await settle();
  const instanced=h.scene.children.filter(c=>c.isInstancedMesh);
  assert.ok(instanced.length>=1);
  const visibleTotal=()=>instanced.reduce((n,m)=>n+m.count,0);
  assert.equal(h.system.snapshot().boxes.visible,visibleTotal());
  assert.equal(visibleTotal(),1);
  h.system.damage(30,'test');
  const before=h.system.snapshot();
  assert.equal(before.current,MAX_HEALTH-30);
  h.at();h.at();
  assert.equal(h.system.current(),before.current+HEALTH_BOX_RESTORE);
  h.at();h.at();
  assert.equal(h.system.snapshot().boxes.visible,0,'collected box is removed');
  // A full-health player standing on the box never consumes it.
  const fresh=runtimeHarness();
  fresh.player.position.set(box.x,surfaceHeightAt(box.x,box.z,32),box.z);
  fresh.at();await settle();
  assert.equal(fresh.system.snapshot().boxes.visible,1);
  fresh.at();fresh.at();fresh.at();
  assert.equal(fresh.system.snapshot().boxes.visible,1,'full health keeps the box');
  assert.equal(fresh.system.current(),MAX_HEALTH);
  h.system.dispose();fresh.system.dispose();
});

test('full-health label: one green label above the in-range box, hidden when away or healing',async()=>{
  const box=HEALTH_BOXES.find(b=>b.zone==='remote'),h=runtimeHarness();
  const groundY=surfaceHeightAt(box.x,box.z,32);
  h.player.position.set(box.x,groundY,box.z);
  h.at();await settle();
  const sprites=()=>h.scene.children.filter(c=>c.isSprite);
  assert.equal(sprites().length,1,'label is created once');
  h.at();h.at();
  assert.equal(sprites().length,1,'no duplicate label on later frames');
  assert.equal(sprites()[0].visible,true);
  assert.equal(Math.round(sprites()[0].position.x),box.x);
  assert.equal(h.system.snapshot().fullLabel,true);
  // Away from the box: the label hides automatically.
  h.player.position.set(box.x+6,groundY,box.z);
  h.at();
  assert.equal(sprites()[0].visible,false);
  assert.equal(h.system.snapshot().fullLabel,false);
  // Below full HP the label never shows; the existing auto-heal runs instead.
  h.system.damage(30,'test');
  h.player.position.set(box.x,groundY,box.z);
  h.at();h.at();
  assert.equal(sprites()[0].visible,false);
  assert.equal(h.system.current(),MAX_HEALTH-30+HEALTH_BOX_RESTORE);
  assert.equal(h.system.snapshot().boxes.visible,0,'box consumed below full HP');
  h.system.dispose();
});

test('full-health label repositions between boxes without duplicating',async()=>{
  const [a,b]=HEALTH_BOXES.filter(x=>x.zone==='b01'),h=runtimeHarness();
  const y1=surfaceHeightAt(a.x,a.z,32);
  h.player.position.set(a.x,y1,a.z);
  h.at();await settle();h.at();
  const sprites=()=>h.scene.children.filter(c=>c.isSprite);
  assert.equal(sprites().length,1);assert.equal(sprites()[0].visible,true);
  assert.equal(Math.round(sprites()[0].position.x),a.x);
  const y2=surfaceHeightAt(b.x,b.z,32);
  h.player.position.set(b.x,y2,b.z);
  h.at();
  assert.equal(sprites().length,1,'same label moved, not duplicated');
  assert.equal(sprites()[0].visible,true);
  assert.equal(Math.round(sprites()[0].position.x),b.x);
  h.system.dispose();
});

test('runtime: B-01 regenerates gradually, death respawns at B-01 with full health',async()=>{
  const h=runtimeHarness();
  h.system.damage(40,'test');
  for(let i=0;i<10;i++)h.at(0.1); // one second inside B-01 spawn area
  assert.equal(h.system.current(),65,'gradual 5 HP/s regeneration inside B-01');
  assert.equal(h.system.snapshot().regenerating,true);
  // Outside B-01 no regeneration happens.
  h.player.position.set(0,surfaceHeightAt(0,0,32),0);
  for(let i=0;i<10;i++)h.at(0.1);assert.equal(h.system.current(),65);
  h.player.position.set(RESPAWN_POINT.x,surfaceHeightAt(RESPAWN_POINT.x,RESPAWN_POINT.z,32),RESPAWN_POINT.z);
  // Lethal damage triggers death, respawn delay, then full-health respawn at B-01.
  const deathEvents=[];
  h.doc.addEventListener('lofiverse:health',e=>deathEvents.push(e.detail.type));
  h.system.damage(999,'enemy');
  assert.ok(h.system.isDead());assert.equal(h.player.deaths,1);
  assert.equal(h.system.snapshot().current,0);
  h.advance(500);h.at(0.1);assert.ok(h.system.isDead(),'respawn waits out the delay');
  h.advance(RESPAWN_DELAY_MS);h.at(0.1);
  assert.ok(!h.system.isDead());
  assert.equal(h.system.current(),MAX_HEALTH);
  assert.deepEqual(h.player.spawned,{x:RESPAWN_POINT.x,z:RESPAWN_POINT.z});
  assert.ok(deathEvents.includes('death')&&deathEvents.includes('respawn'));
  h.system.dispose();
});

test('respawn stays hidden until the world readiness callback resolves',async()=>{
  let finish,calls=0;
  const h=runtimeHarness({respawnReady:req=>{calls++;assert.equal(req.x,RESPAWN_POINT.x);assert.equal(req.z,RESPAWN_POINT.z);assert.ok(req.signal);return new Promise(resolve=>{finish=resolve;});}});
  h.system.damage(999,'test');
  h.advance(RESPAWN_DELAY_MS);h.at(0.1);
  assert.equal(calls,1);
  assert.ok(h.system.isDead(),'stays dead while nearby models/textures prepare');
  assert.equal(h.player.spawned,null,'no teleport before readiness');
  h.advance(1000);h.at(0.1);
  assert.equal(calls,1,'no duplicate preparation request while pending');
  assert.equal(h.player.spawned,null);
  finish(true);await settle();
  assert.ok(!h.system.isDead());
  assert.equal(h.system.current(),MAX_HEALTH);
  assert.deepEqual(h.player.spawned,{x:RESPAWN_POINT.x,z:RESPAWN_POINT.z});
  h.system.dispose();
});

test('partial auto-heal displays the actual restored HP, not the nominal 25',async()=>{
  const texts=[],doc=new EventTarget();
  const floats={appendChild:n=>texts.push(n.textContent)};
  doc.querySelector=()=>({appendChild(){}});
  doc.createElement=()=>({classList:{add(){},toggle(){}},
    querySelector:s=>s==='.health-hud-floats'?floats:null,
    addEventListener(){},remove(){}});
  const h=runtimeHarness({documentStub:doc}),box=HEALTH_BOXES.find(b=>b.zone==='remote');
  h.player.position.set(box.x,surfaceHeightAt(box.x,box.z,32),box.z);
  h.at();await settle();h.system.damage(5);h.at();
  assert.equal(h.system.current(),100);assert.ok(texts.includes('+5 HP'));
  assert.ok(!texts.includes('+25 HP'));h.system.dispose();
});

test('system exposes B-01 membership and collection range constants for Phase 2',()=>{
  assert.equal(B01_BASE_RADIUS,130);assert.equal(HEALTH_COLLECT_RANGE,2.3);
  assert.equal(insideB01(B01.x,B01.z),true);
  assert.equal(insideB01(0,0),false);
});
