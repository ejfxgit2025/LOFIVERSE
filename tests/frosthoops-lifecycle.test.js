import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createHoopsSystem } from '../src/survival/basketball/hoops-system.js';
import { HOOPS_COURTS, shotSpotFor, hoopFacing, inHoopsFootprint } from '../src/survival/basketball/hoops-config.js';
import { createBallState, launchBall, stepBall, buildHoopWorld } from '../src/survival/basketball/hoops-physics.js';
import { createGuestStore } from '../src/player/guest-profile.js';
import { heightAt } from '../src/survival/world/terrain.js';
import { sceneryForCell } from '../src/survival/world/content.js';
import { nearbyCells } from '../src/survival/world/config.js';

class Element extends EventTarget {
  hidden = true; disabled = false; textContent = ''; style = {}; classes = new Set();
  classList = { add: v => this.classes.add(v), remove: v => this.classes.delete(v), toggle: (v,on) => on ? this.classes.add(v) : this.classes.delete(v) };
  closest() { return null; }
  setPointerCapture() {} releasePointerCapture() {}
}
function event(type, properties = {}) { const e = new Event(type, { cancelable: true }); for (const [k,v] of Object.entries(properties)) Object.defineProperty(e,k,{value:v}); return e; }
async function fixture() {
  const elements = new Map();
  const doc = new Element();
  doc.querySelector = id => { if (!elements.has(id)) elements.set(id,new Element()); return elements.get(id); };
  const context = new Proxy({}, { get: (_,k) => k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}, set: () => true });
  doc.createElement = () => ({ getContext: () => context });
  globalThis.document = doc;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55,1,0.1,1000), canvas = new Element();
  const c = HOOPS_COURTS[0], spot = shotSpotFor(c);
  const player = { object: new THREE.Group(), scripted: false,
    state: { position: { x:spot.x, y:0, z:spot.z }, facing:spot.yaw, grounded:true },
    cam: { yaw:1.2,pitch:0.3,distance:6,current:{},target:{} },
    setScripted(v) { this.scripted=v; }, playClip() {}, update() { this.object.position.copy(this.state.position); this.object.rotation.y=this.state.facing; } };
  const assets = { preload:async()=>{}, instantiateHoop:async()=>new THREE.Group(), instantiateBall:async()=>new THREE.Group(),dispose(){} };
  const busyEvents=[];
  const system = createHoopsSystem({ THREE,scene,camera,canvas,doc,player:()=>player,assetProvider:assets,onBusyChange:b=>busyEvents.push(b) });
  assert.equal(await system.prepare(),true); system.setActive(true);
  const click = id => doc.querySelector(id).dispatchEvent(event('click'));
  const advance = ms => system._debug.step(ms);
  assert.equal(system.interact(),true); advance(500);
  assert.equal(system.state,'MENU');
  return {system,player,camera,canvas,doc,click,advance,busyEvents,scene};
}

test('orientation: stance faces rim on model front and stays in each difficulty band', () => {
  for (const c of HOOPS_COURTS) {
    const s=shotSpotFor(c), d=Math.hypot(s.x-c.x,s.z-c.z);
    assert.ok(d>=c.shotMin-1e-9 && d<=c.shotMax+1e-9);
    assert.ok(Math.sin(s.yaw)*(c.x-s.x)+Math.cos(s.yaw)*(c.z-s.z)>0);
    assert.ok(Math.abs(Math.hypot(shotSpotFor(c,999).x-c.x,shotSpotFor(c,999).z-c.z)-c.shotMax)<1e-8);
  }
});

test('world: all court corners are flat and streamed vegetation stays outside their footprints', () => {
  for (const c of HOOPS_COURTS) {
    const f=hoopFacing(c), y=heightAt(c.x+f.x*c.pad.rz,c.z+f.z*c.pad.rz);
    for (const along of [0,c.pad.rz,2*c.pad.rz]) for (const side of [-c.pad.rx,0,c.pad.rx]) {
      const x=c.x+f.x*along-f.z*side,z=c.z+f.z*along+f.x*side;
      assert.ok(Math.abs(heightAt(x,z)-y)<0.001,`${c.id}: court is level`);
    }
    for (const cell of nearbyCells({x:c.x,z:c.z},35)) {
      const scenery=sceneryForCell(cell);
      assert.ok(scenery.trees.every(t=>!inHoopsFootprint(t.x,t.z,3)));
    }
  }
});

test('physics: a high upward mouth entry cannot become a basket on descent', () => {
  const world=buildHoopWorld({x:0,y:3,z:0,yaw:0});
  const b=createBallState({x:0,y:1,z:0});
  launchBall(b,{x:0,y:1,z:0,yaw:0,speed:10,loft:Math.PI/2});
  for(let i=0;i<300;i++) stepBall(b,1/60,world,0);
  assert.equal(b.upwardEntry,true); assert.equal(b.scored,false);
});

test('lifecycle: final pointer-up coordinates fire; cancellation, exit, camera and streaming restore', async () => {
  const f=await fixture(); const {system,click,canvas,advance,doc,player,camera}=f;
  assert.deepEqual(system.snapshot().streamedCourts,HOOPS_COURTS.map(c=>c.id));
  click('#hoops-mode-practice'); advance(900);
  canvas.dispatchEvent(event('pointerdown',{pointerId:1,clientX:400,clientY:500,button:0,pointerType:'mouse'}));
  canvas.dispatchEvent(event('pointerup',{pointerId:1,clientX:400,clientY:250,pointerType:'mouse'}));
  assert.equal(system.state,'THROWING'); advance(800);
  assert.equal(system.state,'FLIGHT'); assert.ok(system.snapshot().ball);
  advance(10000); assert.equal(system.state,'READY');
  canvas.dispatchEvent(event('pointerdown',{pointerId:2,clientX:400,clientY:500,button:0,pointerType:'touch'}));
  canvas.dispatchEvent(event('pointercancel',{pointerId:2})); assert.equal(system.state,'READY');
  doc.dispatchEvent(event('keydown',{code:'Escape'}));
  assert.equal(system.busy,false); assert.equal(player.scripted,false);
  assert.equal(player.cam.yaw,1.2); assert.equal(player.cam.pitch,0.3); assert.equal(player.cam.distance,6); assert.equal(camera.fov,55);
  assert.equal(doc.querySelector('#hoops-exit').hidden,true); assert.equal(doc.querySelector('#hoops-cancel').hidden,true);
  player.state.position.x=1000; player.state.position.z=-1450; system.update(1/60);
  assert.deepEqual(system.snapshot().streamedCourts,HOOPS_COURTS.map(c=>c.id));
  assert.deepEqual(f.busyEvents,[true,false]); system.dispose(); system.dispose(); delete globalThis.document;
});

test('lifecycle: clock, buzzer, results, replay, map cancellation and disposal are bounded', async () => {
  const {system,click,advance,doc,canvas,player}=await fixture();
  let completions=0; doc.addEventListener('lofiverse:hoops-complete',()=>completions++);
  click('#hoops-mode-challenge');
  system.update(5); assert.equal(system.snapshot().timeLeft,55,'clock uses elapsed time, not physics clamp');
  advance(55000); assert.equal(system.state,'FINISHED'); assert.equal(completions,1);
  advance(2000); assert.equal(completions,1);
  click('#hoops-replay'); assert.equal(system.state,'READY'); assert.equal(system.snapshot().timeLeft,60);
  canvas.dispatchEvent(event('pointerdown',{pointerId:3,clientX:400,clientY:500,button:0,pointerType:'touch'}));
  system.setMapOpen(true); assert.equal(system.state,'READY');
  system.setActive(false); assert.equal(system.busy,false); assert.equal(player.scripted,false);
  system.dispose(); delete globalThis.document;
});

test('lifecycle: scored shots build combo, misses reset it, final records persist once', async () => {
  const f=await fixture(); const {system,click,advance,player}=f;
  player.state.position.y = system._debug.world.rim.y - 2.92;
  click('#hoops-mode-challenge'); advance(900);
  const shoot = (dx,dy) => { system._debug.startAim(); system._debug.applyDrag(dx,dy); system._debug.release(); advance(10000); };
  // Node fixture has the default 600 px viewport height: drag span is 432 px.
  shoot(0,-129.6); assert.equal(system.snapshot().baskets,1); assert.equal(system.snapshot().combo,1);
  shoot(0,-129.6); assert.equal(system.snapshot().baskets,2); assert.equal(system.snapshot().combo,2);
  assert.ok(system.snapshot().score>=5);
  shoot(250,-390); assert.equal(system.snapshot().combo,0);
  advance(60000); assert.equal(system.state,'FINISHED'); assert.ok(system.snapshot().best['hoops-b01']>=5);
  system.dispose(); delete globalThis.document;
});

test('progression: capped rewards preserve identity, nested saves, unknown fields and corrupt data', () => {
  let raw=JSON.stringify({version:1,accountType:'guest',playerId:'12345678-1234-4123-8123-123456789abc',createdAt:'2026-01-01',nickname:'Tester',progress:{level:2,xp:995,xpRequired:1000,gold:10},inventory:['keep']});
  const storage={getItem:()=>raw,setItem:(_,v)=>{raw=v;}};
  const store=createGuestStore({getStorage:()=>storage,now:()=> '2026-12-25T12:00:00.000Z'});
  const request={courtId:'hoops-b01',baskets:4,score:12};
  let reward=store.awardHoops(request);
  assert.equal(reward.xp,12); assert.equal(reward.gold,4); assert.equal(reward.profile.progress.level,3); assert.equal(reward.profile.progress.xp,7);
  assert.deepEqual(reward.profile.inventory,['keep']);
  store.awardHoops(request); store.awardHoops(request); const before=raw;
  reward=store.awardHoops(request); assert.equal(reward.xp,0); assert.equal(raw,before);
  assert.equal(store.awardHoops({...request,baskets:0}),null);
  raw='corrupt'; assert.throws(()=>store.awardHoops(request)); assert.equal(raw,'corrupt');
});
