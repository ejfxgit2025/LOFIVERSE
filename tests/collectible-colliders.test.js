import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createCollectibleColliders,COLLECTIBLE_RADIUS,COLLECTIBLE_HEIGHT} from '../src/survival/player/collectible-colliders.js';
import {COIN_BOXES,AMMO_BOXES,HEALTH_BOXES} from '../src/survival/world/regional-content.js';
import {cellAt} from '../src/survival/world/config.js';
import {surfaceHeightAt} from '../src/survival/world/terrain.js';
import {applyCoinClaim} from '../src/player/coin-collection.js';
import {HEALTH_COLLECT_RANGE,RESPAWN_POINT,createSurvivalHealth} from '../src/survival/player/health-system.js';
import {createCoinPickups} from '../src/survival/player/coin-pickups.js';
import {createFrostEquipment} from '../src/survival/player/frost-equipment.js';
import {LOFI_RADIUS} from '../src/survival/player/lofi-character.js';
import {CONTACT_MARGIN} from '../src/survival/world/collision.js';

// Shape registry standing in for the runtime's extraColliders.
function registry(){
  const shapes=new Map();
  return {shapes,
    add:s=>{shapes.set(s.id,s);return s;},
    remove:s=>{shapes.delete(s.id);},
  };
}
const settle=async()=>{for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));};

test('shared helper: one cylinder per visible box, idempotent sync, instant removal',()=>{
  const reg=registry(),colliders=createCollectibleColliders({kind:'health-box',addCollider:reg.add,removeCollider:reg.remove});
  colliders.sync([{id:'a',x:1,z:2,y:10}]);
  assert.equal(colliders.count(),1);assert.equal(reg.shapes.size,1);
  const shape=[...reg.shapes.values()][0];
  assert.equal(shape.kind,'cylinder');assert.ok(shape.collectible);
  assert.equal(shape.r,COLLECTIBLE_RADIUS['health-box']);assert.equal(shape.h,COLLECTIBLE_HEIGHT['health-box']);
  assert.equal(shape.x,1);assert.equal(shape.z,2);assert.equal(shape.y,10);
  colliders.sync([{id:'a',x:1,z:2,y:10},{id:'b',x:5,z:6,y:11}]);
  assert.equal(reg.shapes.size,2,'second box adds exactly one shape');
  const first=reg.shapes.get('collectible:health-box:a');
  colliders.sync([{id:'b',x:5,z:6,y:11}]);
  assert.equal(reg.shapes.size,1);assert.equal(reg.shapes.has('collectible:health-box:b'),true);
  assert.ok(!reg.shapes.has('collectible:health-box:a'),'hidden box removed instantly');
  colliders.clear();assert.equal(reg.shapes.size,0);
  assert.equal(first.kind,'cylinder');
});

test('pickup ranges exceed the collision stop distance for every collectible kind',()=>{
  const stop=LOFI_RADIUS+CONTACT_MARGIN;
  for(const kind of ['coin-box','health-box','ammo-box']){
    assert.ok(COLLECTIBLE_RADIUS[kind]+stop<(kind==='health-box'?HEALTH_COLLECT_RANGE:2.65),
      `${kind}: Lofi collects before reaching the boundary`);
    assert.ok(COLLECTIBLE_HEIGHT[kind]>0.3,'box is tall enough to block, low enough to see over');
  }
});

test('health boxes: collider present while visible, removed the moment the box is collected',async()=>{
  const reg=registry();
  const box=HEALTH_BOXES.find(b=>b.zone==='remote'),h=healthHarness(reg);
  const groundY=surfaceHeightAt(box.x,box.z,32);
  h.player.position.set(box.x,groundY,box.z);
  h.at();await settle();h.at();
  assert.equal(h.system.snapshot().boxes.visible,1);
  assert.equal(reg.shapes.size,1,'exactly one collider for the visible box');
  const shape=[...reg.shapes.values()][0];
  assert.equal(shape.kind,'cylinder');assert.ok(shape.collectible);
  assert.ok(Math.hypot(shape.x-box.x,shape.z-box.z)<0.01);
  assert.ok(Math.abs(shape.y-groundY)<0.01);
  // Collect: health 70 -> +25; collider must vanish with the box.
  h.system.damage(30,'test');h.at();h.at();
  assert.equal(h.system.current(),70+25);
  assert.equal(reg.shapes.size,0,'collected box removes its collider immediately');
  assert.equal(h.system.snapshot().boxes.colliders,0);
  h.system.dispose();assert.equal(reg.shapes.size,0);
});

test('health boxes: full health keeps the collider; suspend and respawn-safe dispose clear it',async()=>{
  const reg=registry(),box=HEALTH_BOXES.find(b=>b.zone==='remote'),h=healthHarness(reg);
  const groundY=surfaceHeightAt(box.x,box.z,32);
  h.player.position.set(box.x,groundY,box.z);
  h.at();await settle();h.at();h.at();
  assert.equal(reg.shapes.size,1,'full health keeps the physical box');
  h.system.suspend();assert.equal(reg.shapes.size,0,'suspended pickups drop colliders');
  h.at();assert.equal(reg.shapes.size,1,'back in range the collider returns');
  h.system.dispose();assert.equal(reg.shapes.size,0,'dispose clears the registry');
});

// A box whose 3x3 cell neighborhood contains no other box of its kind, so
// exactly one instance (and one collider) is visible.
function isolatedBox(list){
  const cellOf=b=>[Math.floor((b.x+2000)/125),Math.floor((b.z+2000)/125)];
  return list.find(b=>list.every(o=>o===b||(()=>{const [bx,bz]=cellOf(b),[ox,oz]=cellOf(o);return Math.abs(bx-ox)>1||Math.abs(bz-oz)>1;})()));
}

test('coin boxes: collider follows the shown instance and disappears on claim',async()=>{
  const reg=registry(),box=COIN_BOXES[0],p=box.positions[0];
  const key=`collectible:coin-box:${box.id}`;
  const scene=new THREE.Scene(),source=new THREE.Group();
  source.add(new THREE.Mesh(new THREE.BoxGeometry(.74,.92,1),new THREE.MeshStandardMaterial()));
  const player={position:new THREE.Vector3(p.x,surfaceHeightAt(p.x,p.z,32),p.z)};
  let profile={lg:0};
  const pickups=createCoinPickups({THREE,scene,player,doc:new EventTarget(),now:()=>100000,
    readProfile:()=>profile,claim:(b,t,canOccupy)=>applyCoinClaim(profile,b,t,canOccupy),
    addCollider:reg.add,removeCollider:reg.remove,
    assets:{acquire:()=>({promise:Promise.resolve({scene:source}),release:()=>{}})}});
  pickups.update();await settle();pickups.update();
  assert.ok(pickups.snapshot().visible>=1);
  assert.ok(reg.shapes.has(key),'a collider exists for the visible box');
  const shape=reg.shapes.get(key);
  assert.equal(shape.kind,'cylinder');assert.ok(Math.hypot(shape.x-p.x,shape.z-p.z)<0.01);
  const others=reg.shapes.size;
  assert.equal(pickups.collect(pickups.nearest()),5);
  assert.equal(reg.shapes.has(key),false,'claimed coin box removes its collider immediately');
  assert.equal(reg.shapes.size,others-1,'other boxes keep theirs');
  assert.equal(pickups.snapshot().colliders,reg.shapes.size);
  pickups.dispose();assert.equal(reg.shapes.size,0);
});

class Element extends EventTarget {
  hidden=false; disabled=false; textContent=''; attrs={}; children=new Map();
  classList={toggle(){}};
  querySelector(selector){if(!this.children.has(selector))this.children.set(selector,new Element());return this.children.get(selector);}
  setAttribute(k,v){this.attrs[k]=v;}
  appendChild(){} remove(){this.removed=true;}
}
test('ammo boxes: collider tracks the instanced batch and vanishes on pickup',async()=>{
  const reg=registry();let clock=1000;
  const scene=new THREE.Scene();
  const template=new THREE.Group();
  template.add(new THREE.Mesh(new THREE.BoxGeometry(.72,.475,1),new THREE.MeshBasicMaterial()));
  const chest=new THREE.Bone(),hand=new THREE.Bone();
  chest.name='chest';hand.name='hand.R';
  const object=new THREE.Group();object.add(chest,hand);hand.position.set(-.52,.80,0);
  const player={object,position:{x:0,y:0,z:0},state:{},scripted:false,seated:false};
  const system=createFrostEquipment({THREE,player,camera:null,doc:new Element(),mobile:false,scene,
    assets:{acquire:()=>({promise:Promise.resolve({scene:template}),release:()=>{}})},
    stands:[],allowed:()=>true,standReady:()=>true,now:()=>clock,
    addCollider:reg.add,removeCollider:reg.remove});
  const box=isolatedBox(AMMO_BOXES);
  player.position.x=box.x;player.position.z=box.z;
  system.update();clock+=400;system.update();await settle();system.update();
  assert.equal(system.snapshot().ammoBoxes,1);
  assert.equal(reg.shapes.size,1,'one collider for the visible ammo crate');
  const shape=[...reg.shapes.values()][0];
  assert.equal(shape.kind,'cylinder');assert.ok(Math.hypot(shape.x-box.x,shape.z-box.z)<0.01);
  assert.equal(system.interact(),true);
  assert.equal(reg.shapes.size,0,'collected ammo crate removes its collider immediately');
  assert.equal(system.snapshot().ammoColliders,0);
  system.dispose();assert.equal(reg.shapes.size,0);
});

function healthHarness(reg,{t=200000}={}){
  let T=t;
  const scene=new THREE.Scene();
  const source=new THREE.Group();
  source.add(new THREE.Mesh(new THREE.BoxGeometry(.7,.9,.7),new THREE.MeshStandardMaterial({color:0xff5a5a})));
  const player={position:new THREE.Vector3(RESPAWN_POINT.x,surfaceHeightAt(RESPAWN_POINT.x,RESPAWN_POINT.z,32),RESPAWN_POINT.z),
    spawned:null,hits:0,deaths:0,
    spawn(x,z){this.spawned={x,z};this.position.set(x,surfaceHeightAt(x,z,32),z);},
    triggerHit(){this.hits++;},triggerDeath(){this.deaths++;}};
  const system=createSurvivalHealth({THREE,scene,player,doc:new EventTarget(),now:()=>T,
    addCollider:reg.add,removeCollider:reg.remove,
    assets:{acquire:id=>({promise:Promise.resolve({scene:source}),release:()=>{}})}});
  return {scene,player,system,advance:ms=>{T+=ms;},at:(dt=0)=>system.update(dt)};
}
