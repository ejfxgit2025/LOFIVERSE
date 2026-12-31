import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {COIN_BOXES,AMMO_BOXES,coinBoxesForCell,AUTHORED_PROPS,propFootprint,naturalForCell} from '../src/survival/world/regional-content.js';
import {cellAt} from '../src/survival/world/config.js';
import {nearestRoute,lakeMetric,isReserved,RESERVED_PLOTS} from '../src/survival/world/layout.js';
import {surfaceHeightAt} from '../src/survival/world/terrain.js';
import {VEHICLE_PLACEMENTS} from '../src/survival/vehicle/vehicle-config.js';
import {FROST_STATIONS} from '../src/survival/frostlaunch/frost-config.js';
import {HOOPS_COURTS} from '../src/survival/basketball/hoops-config.js';
import {SURVIVAL_ASSETS} from '../src/survival/assets.js';
import {createGuestStore,GUEST_PROFILE_KEY} from '../src/player/guest-profile.js';
import {ensureArmory} from '../src/player/economy.js';
import {COIN_RESPAWN_MS,coinState} from '../src/player/coin-collection.js';
import {createCoinPickups} from '../src/survival/player/coin-pickups.js';
import {mountSurvivalProgression} from '../src/ui/survival-progression.js';
const identity={version:1,accountType:'guest',playerId:'12345678-1234-4123-8123-123456789abc',createdAt:'2026-01-01T00:00:00.000Z',nickname:'Survivor'};
function fixture(extra={}){
  const profile={...identity,economyVersion:2,...extra};ensureArmory(profile);
  let raw=JSON.stringify(profile),writes=0,changes=0;
  const storage={getItem:()=>raw,setItem:(key,value)=>{assert.equal(key,GUEST_PROFILE_KEY);raw=value;writes++;}};
  const store=createGuestStore({getStorage:()=>storage,onChange:()=>changes++});
  return {store,storage,load:()=>JSON.parse(raw),writes:()=>writes,changes:()=>changes};
}
function glb(file){const b=fs.readFileSync(file);return {bytes:b.length,json:JSON.parse(b.subarray(20,20+b.readUInt32LE(12)).toString())};}
test('registered meshopt/KTX2 asset is in target budget; source triangle count and fallback files retained',()=>{
  assert.equal(SURVIVAL_ASSETS['coin-box'].url,'./assets/survival/coin_box.glb');
  const asset=glb('public/assets/survival/coin_box.glb');
  assert.ok(asset.bytes>=500000&&asset.bytes<=1500000);
  assert.ok(asset.json.extensionsUsed.includes('EXT_meshopt_compression'));
  assert.ok(asset.json.extensionsUsed.includes('KHR_texture_basisu'));
  const triangles=asset.json.meshes.flatMap(m=>m.primitives).reduce((sum,p)=>sum+asset.json.accessors[p.indices??p.attributes.POSITION].count/3,0);
  assert.equal(triangles,13841);
  assert.equal(asset.json.images.filter(i=>i.mimeType==='image/ktx2').length,3);
  for(const i of asset.json.images)if(i.uri)assert.ok(fs.existsSync(`public/assets/survival/${i.uri}`));
});
test('exact region quotas, LG yields, 75 exclusive accessible positions; unchanged 32 ammo boxes',()=>{
  assert.equal(COIN_BOXES.length,25);assert.equal(AMMO_BOXES.length,32);
  const totals={},used=[],natural=new Map();let reward=0;
  for(const box of COIN_BOXES){totals[box.zone]=(totals[box.zone]||0)+1;reward+=box.reward;
    assert.equal(box.reward,({b01:50,town:100,military:200,gas:100,forest:100,lake:100,remote:150})[box.zone]);
    for(const [position,p]of box.positions.entries()){
      const {x,z}=p,c=cellAt(x,z),r=nearestRoute(x,z);
      assert.ok(coinBoxesForCell(c).some(site=>site.box===box&&site.position===position));
      assert.ok(r.distance>=r.width/2+2.5,`${box.id}: road`);
      assert.ok(!isReserved(x,z)&&lakeMetric(x,z)>=1.15);
      assert.ok(!RESERVED_PLOTS.some(p=>Math.abs(x-p.x)<p.rx+4&&Math.abs(z-p.z)<p.rz+4));
      assert.ok(!AUTHORED_PROPS.some(p=>Math.hypot(x-p.x,z-p.z)<propFootprint(p)+3),`${box.id}: prop`);
      for(const p of [...AMMO_BOXES,...FROST_STATIONS,...VEHICLE_PLACEMENTS,...HOOPS_COURTS])
        assert.ok(Math.hypot(x-p.x,z-p.z)>=(p.padRadius?p.padRadius+12:p.station?18:p.type?12:4));
      assert.ok(!used.some(p=>Math.hypot(x-p.x,z-p.z)<5));used.push(p);
      const y=surfaceHeightAt(x,z,32);
      for(const n of [8,16,32])for(const dx of [-.5,.5])for(const dz of [-.5,.5])assert.ok(Math.abs(surfaceHeightAt(x+dx,z+dz,n)-y)<=.08);
      if(!natural.has(c.key))natural.set(c.key,naturalForCell(c));const nat=natural.get(c.key);
      assert.ok(!nat.trees.some(p=>Math.hypot(x-p.x,z-p.z)<4));
      assert.ok(!nat.props.some(p=>Math.hypot(x-p.x,z-p.z)<propFootprint(p)+3));
    }
  }
  assert.equal(reward,3050);assert.equal(used.length,75);
  assert.deepEqual(totals,{b01:2,town:6,military:5,gas:3,forest:4,lake:2,remote:3});
});
test('claims and existing LG commit together; duplicate/reload/mode-reentry cannot reset cooldown',()=>{
  const f=fixture({progress:{gold:47,xp:12},unknown:{keep:true}}),box=COIN_BOXES[0],t=100000;
  assert.equal(f.store.collectCoin(box,t).gold,50);
  const first=coinState(f.load(),box);assert.equal(first.readyAt,t+COIN_RESPAWN_MS);assert.equal(first.collectedAt,t);assert.equal(first.position,1);
  assert.equal(f.load().progress.gold,97);assert.equal(f.load().progress.xp,12);assert.deepEqual(f.load().unknown,{keep:true});
  assert.equal(f.store.collectCoin(box,t),null);assert.equal(f.store.collectCoin(box,t+COIN_RESPAWN_MS-1),null);
  const reload=createGuestStore({getStorage:()=>f.storage,onChange:()=>{}});
  assert.deepEqual(coinState(reload.load(),box),first);assert.equal(reload.collectCoin(box,t+1000),null);
  assert.equal(reload.collectCoin(box,t+COIN_RESPAWN_MS).gold,50);
  assert.equal(coinState(f.load(),box).position,2);assert.equal(f.load().progress.gold,147);
  assert.equal(f.writes(),2);assert.equal(f.changes(),1);
});
test('all rewards use the existing flat/nested LG alias, with no separate balance',()=>{
  for(const seed of [{lg:0},{gold:0},{lofiGold:0},{progress:{lg:0}},{progress:{gold:0}}]){
    const f=fixture(seed);for(const box of COIN_BOXES)assert.equal(f.store.collectCoin(box,1000).gold,box.reward);
    const p=f.load(),owner=p.progress||p,key=['lofiGold','gold','lg'].find(k=>k in owner);
    assert.equal(owner[key],3050);assert.equal(Object.keys(p.coinBoxes).length,25);
  }
});
test('occupied alternatives, corrupt claims and failed storage never grant rewards',()=>{
  const f=fixture({lg:10}),box=COIN_BOXES[1];
  assert.equal(f.store.collectCoin(box,1000,()=>false),null);assert.equal(f.writes(),0);
  assert.equal(f.store.collectCoin(box,1000,(x,z)=>x===box.positions[2].x&&z===box.positions[2].z).gold,50);
  assert.equal(coinState(f.load(),box).position,2);
  const corrupt=fixture({lg:10,coinBoxes:{[box.id]:{position:99,readyAt:0}}});assert.equal(corrupt.store.collectCoin(box,1000),null);
  const fail=fixture({lg:10});fail.storage.setItem=()=>{throw Error('quota');};
  assert.throws(()=>fail.store.collectCoin(box,1000));assert.equal(fail.load().lg,10);assert.equal(fail.load().coinBoxes,undefined);
});
test('leased multi-mesh instances ground-align, remove instantly, persist respawn, avoid occupancy and release without disposing shared resources',async()=>{
  const f=fixture(),box=COIN_BOXES[0],p=box.positions[0],scene=new THREE.Scene(),source=new THREE.Group();
  const geometry=new THREE.BoxGeometry(2,2,2),material=new THREE.MeshStandardMaterial({color:0xffce52});
  source.add(new THREE.Mesh(geometry,material),new THREE.Mesh(geometry,material));
  let t=100000,releases=0,occupied=false,disposedGeometry=0;
  geometry.addEventListener('dispose',()=>disposedGeometry++);
  const player={position:new THREE.Vector3(p.x,surfaceHeightAt(p.x,p.z,32),p.z)};
  const options={THREE,scene,player,doc:new EventTarget(),now:()=>t,readProfile:()=>f.store.load(),claim:(...args)=>f.store.collectCoin(...args),
    assets:{acquire:id=>{assert.equal(id,'coin-box');return {promise:Promise.resolve({scene:source}),release:()=>releases++};}},canOccupy:()=>!occupied};
  let pickups=createCoinPickups(options);pickups.update();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(pickups.snapshot().loaded,true);assert.equal(scene.children.length,2);
  assert.equal(scene.children[0].geometry,geometry);assert.equal(scene.children[0].material,material);
  const matrix=new THREE.Matrix4();scene.children[0].getMatrixAt(0,matrix);
  const ground=new THREE.Vector3(-1,-1,-1).applyMatrix4(matrix).y;assert.ok(Math.abs(ground-surfaceHeightAt(p.x,p.z,32))<.02);
  const before=pickups.snapshot().visible,focus=pickups.nearest();assert.equal(focus.box.id,box.id);
  assert.equal(pickups.collect(focus),50);assert.equal(pickups.snapshot().visible,before-1);assert.equal(pickups.collect(focus),0);
  pickups.dispose();assert.equal(releases,1);assert.equal(disposedGeometry,0);
  pickups=createCoinPickups(options);pickups.update();await new Promise(resolve=>setImmediate(resolve));assert.equal(pickups.nearest(),null);
  t+=COIN_RESPAWN_MS;const next=box.positions[1];player.position.set(next.x,surfaceHeightAt(next.x,next.z,32),next.z);
  occupied=true;pickups.update();assert.equal(pickups.nearest(),null);
  occupied=false;t+=400;pickups.update();assert.equal(pickups.nearest().box.id,box.id);
  pickups.dispose();assert.equal(releases,2);assert.equal(scene.children.length,0);
});
test('HUD mirrors exact progression values and only updates changed balances (earn, spend, restore)',()=>{
  function node(){return {writes:0,text:'',set textContent(v){this.text=v;this.writes++;},setAttribute(){},animate(){}};}
  const gold=node(),xp=node(),hud=mountSurvivalProgression({querySelector:s=>s==='#survival-gold'?gold:s==='#survival-xp'?xp:null});
  hud.update({progress:{gold:12500,xp:42}});assert.equal(gold.text,'12,500');assert.equal(xp.text,'42');
  hud.update({progress:{gold:12500,xp:42}});assert.equal(gold.writes,1);assert.equal(xp.writes,1);
  hud.update({lg:12490,xp:45});assert.equal(gold.text,'12,490');assert.equal(xp.text,'45');
  hud.update({lofiGold:500,xp:2});assert.equal(gold.text,'500');assert.equal(xp.text,'2');
  const html=fs.readFileSync('index.html','utf8'),main=fs.readFileSync('src/main.js','utf8'),css=fs.readFileSync('src/styles/survival.css','utf8');
  assert.ok(!html.includes('id="survival-player"'));assert.ok(!html.includes('LOFIVERSE · PHASE 04.2K.1'));
  assert.ok(main.includes("'lofiverse:profile-changed'"));assert.ok(main.includes("window.addEventListener('storage'"));
  assert.ok(css.includes('--balance-bg'));assert.ok(css.includes('env(safe-area-inset-left)'));
});
