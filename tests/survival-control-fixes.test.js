import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {createPlayerInput} from '../src/survival/player/player-input.js';
import {createLofiController} from '../src/survival/player/lofi-controller.js';
import {createFrostArmoryDisplay,FROST_ARMORY,FROST_ARMORY_DISPLAYS} from '../src/survival/world/regional-content.js';

function target(){
  const handlers=new Map();
  return {addEventListener(type,fn){const a=handlers.get(type)||[];a.push(fn);handlers.set(type,a);},
    removeEventListener(type,fn){handlers.set(type,(handlers.get(type)||[]).filter(f=>f!==fn));},
    emit(type,event={}){for(const fn of handlers.get(type)||[])fn({type,preventDefault(){},stopPropagation(){},...event});}};
}
function withInput(mobile,run){
  const oldAdd=globalThis.addEventListener,oldRemove=globalThis.removeEventListener;
  const globalTarget=target();globalThis.addEventListener=globalTarget.addEventListener;globalThis.removeEventListener=globalTarget.removeEventListener;
  const doc=target(),canvas=target();let hit=null;
  doc.querySelector=()=>null;doc.querySelectorAll=()=>[];doc.elementFromPoint=()=>hit;
  let api;
  try{
    api=createPlayerInput({doc,canvas,mobile,controller:{rotateCamera(){}},onVehicleInteract:()=>api.setDrivingMode(true)});
    api.setEnabled(true);
    const touch=(type,id,element)=>{hit=element;doc.emit(type,{changedTouches:[{identifier:id,clientX:0,clientY:0}]});};
    run({api,doc,touch,globalTarget});
  }finally{api?.dispose();globalThis.addEventListener=oldAdd;globalThis.removeEventListener=oldRemove;}
}
function button(kind,value){
  const held=new Set(),el={dataset:{[kind]:value},classList:{add:x=>held.add(x),remove:x=>held.delete(x)},
    closest(selector){if(selector===`[data-${kind==='drive'?'drive':'touch-action'}]`)return el;if(selector.startsWith('button'))return el;return null;}};
  return el;
}
function controller(){
  const object=new THREE.Group();
  const c=createLofiController({THREE,scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),groundHeight:()=>0,
    character:{scene:object,animations:[],mixer:new THREE.AnimationMixer(object)}});
  c.spawn(0,0);return c;
}
test('PC and mobile RUN clear crouch in the same controller update; mobile crouch cancels auto-run',()=>{
  for(const mobile of [false,true])withInput(mobile,({api,doc,touch})=>{
    const c=controller();c.setCrouch(true);
    if(mobile)touch('touchstart',1,button('touchAction','sprint'));
    else {doc.emit('keydown',{code:'KeyW'});doc.emit('keydown',{code:'ShiftLeft'});}
    const rec=api.sample();assert.equal(rec.sprint,true);c.update(1/60,rec);
    assert.equal(c.crouching,false);assert.ok(c.state.speed>0);
    api.endFrame();
    if(mobile){
      touch('touchend',1,null);touch('touchstart',2,button('touchAction','crouch'));
      c.update(1/60,api.sample());api.endFrame();
      assert.equal(c.crouching,true);assert.equal(api.sample().sprint,false);
      touch('touchstart',3,button('touchAction','sprint'));c.update(1/60,api.sample());
      assert.equal(c.crouching,false);assert.equal(api.sample().sprint,true);
    }
    c.dispose();
  });
});
test('held desktop directions survive vehicle mode changes, but blur clears them',()=>withInput(false,({api,doc,globalTarget})=>{
  doc.emit('keydown',{code:'KeyW'});doc.emit('keydown',{code:'KeyA'});
  api.setDrivingMode(true);assert.equal(api.sample().throttle,1);assert.equal(api.sample().steer,1);
  doc.emit('keyup',{code:'KeyA'});assert.equal(api.sample().steer,0);
  api.setDrivingMode(false);assert.equal(api.sample().moveY,1);
  globalTarget.emit('blur');assert.equal(api.sample().moveY,0);
}));
test('vehicle touch entry is immediate; duplicate held controls, cancel and mode cleanup remain synchronized',()=>withInput(true,({api,touch,globalTarget})=>{
  const gas=button('drive','gas');touch('touchstart',1,gas);
  api.setDrivingMode(true);assert.equal(api.sample().throttle,0,'on-foot drive touches never latch');
  api.setDrivingMode(false);
  touch('touchstart',2,button('touchAction','vehicle'));assert.equal(api.drivingMode,true,'no synthetic click required');
  touch('touchstart',3,gas);touch('touchstart',4,gas);assert.equal(api.sample().throttle,1);
  touch('touchcancel',3,gas);assert.equal(api.sample().throttle,1,'second finger retains throttle');
  touch('touchend',4,gas);assert.equal(api.sample().throttle,0);
  touch('touchstart',5,gas);globalTarget.emit('blur');assert.equal(api.sample().throttle,0);
  touch('touchstart',6,gas);api.setDrivingMode(false);api.setDrivingMode(true);assert.equal(api.sample().throttle,0);
  touch('touchstart',7,gas);api.setEnabled(false);assert.equal(api.sample().throttle,0);
}));
test('joystick accepts a finger while camera look is already held',()=>withInput(true,({api,touch})=>{
  const world={closest:()=>null};touch('touchstart',1,world);
  const stick={closest:s=>s==='.touch-stick'?stick:null,getBoundingClientRect:()=>({left:-80,top:-80,width:100,height:100})};
  touch('touchstart',2,stick);assert.ok(api.sample().moveX>0,'look pointer does not block joystick ownership');
}));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('all five Armory loads finish serially after one nearby update, without movement or startup await',async()=>{
  const requests=[];let releases=0,wakes=0;
  const assets={acquire(id){let resolve;const promise=new Promise(r=>resolve=r);requests.push({id,resolve});return {promise,release(){releases++;}};}};
  const display=createFrostArmoryDisplay(THREE,assets,FROST_ARMORY_DISPLAYS,{x:0,z:0},()=>0,()=>wakes++);
  const template=()=>{const scene=new THREE.Group();scene.add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial()));return {scene};};
  try{
    display.update(FROST_ARMORY,0);assert.equal(requests.length,1);
    for(let i=0;i<5;i++){
      assert.equal(requests.length,i+1,'only one model in flight');
      assert.equal(requests[i].id,FROST_ARMORY_DISPLAYS[i].id);
      requests[i].resolve(template());await flush();
      assert.equal(display.isReady(requests[i].id),true);
    }
    assert.equal(requests.length,5);assert.equal(wakes,5);assert.equal(display.object.visible,true);
    for(const stand of FROST_ARMORY_DISPLAYS)assert.ok(display.object.getObjectByName(stand.id));
  }finally{display.dispose();}
  assert.equal(releases,5);
});
test('Armory startup bypasses proximity, shares its queue and waits for all five attachments',async()=>{
  const requests=[];
  const assets={acquire(id){let resolve;const promise=new Promise(r=>resolve=r);requests.push({id,resolve});return {promise,release(){}};}};
  const display=createFrostArmoryDisplay(THREE,assets,FROST_ARMORY_DISPLAYS,{x:0,z:0},()=>0,()=>{});
  try{
    display.prepare();display.prepare();display.update({x:0,z:0},0);
    assert.equal(requests.length,1);
    assert.equal(display.object.visible,true);
    for(let i=0;i<5;i++){
      assert.equal(display.startupProgress().ready,false);
      assert.equal(display.startupProgress().done,i);
      assert.equal(requests.length,i+1,'startup and updates share one serial queue');
      assert.equal(requests[i].id,FROST_ARMORY_DISPLAYS[i].id);
      const scene=new THREE.Group();scene.add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial()));
      requests[i].resolve({scene});await flush();
      const p=FROST_ARMORY_DISPLAYS[i],stand=display.object.getObjectByName(`stand-${p.id}`);
      assert.ok(stand.getObjectByName(p.id),'model is attached before readiness');
      assert.equal(stand.position.x,p.x);assert.equal(stand.position.z,p.z);
      display.prepare();display.update({x:0,z:0},0);
    }
    assert.deepEqual(display.startupProgress(),{done:5,total:5,ready:true,error:null});
    assert.equal(requests.length,5);assert.equal(display.object.visible,true);
    display.finishPreparation();display.update({x:0,z:0},0);
    assert.equal(display.object.visible,false,'normal proximity behavior resumes');
  }finally{display.dispose();}
});
test('Armory startup reports acquisition and loading errors without claiming readiness',async()=>{
  for(const synchronous of [false,true]){
    const assets={acquire(){if(synchronous)throw new Error('load failed');return {promise:Promise.reject(new Error('load failed')),release(){}};}};
    const display=createFrostArmoryDisplay(THREE,assets,[FROST_ARMORY_DISPLAYS[0]],{x:0,z:0},()=>0,()=>{});
    const warn=console.warn;console.warn=()=>{};
    try{
      display.prepare();await flush();
      assert.equal(display.startupProgress().ready,false);
      assert.match(display.startupProgress().error,/Viper unavailable: load failed/);
    }finally{console.warn=warn;display.dispose();}
  }
});
test('Armory queue pauses out of range and never attaches after disposal',async()=>{
  let finish,loads=0;
  const assets={acquire(){loads++;return {promise:new Promise(r=>finish=r),release(){}};}};
  const display=createFrostArmoryDisplay(THREE,assets,FROST_ARMORY_DISPLAYS,{x:0,z:0},()=>0,()=>{});
  display.update(FROST_ARMORY,0);display.update({x:0,z:0},0);display.dispose();
  finish({scene:new THREE.Group()});await flush();assert.equal(loads,1);assert.equal(display.object.children.length,0);
});
test('ENTER shares responsive cluster dimensions and keeps an explicit 12px gap above Aim',()=>{
  const css=fs.readFileSync('src/styles/survival.css','utf8'),equipment=fs.readFileSync('src/survival/player/frost-equipment.css','utf8');
  assert.match(css,/bottom: calc\(var\(--right-action-bottom\) \+ var\(--right-action-fire\) \+ var\(--right-action-gap\) \+ var\(--right-action-target\) \+ 12px\)/);
  assert.match(equipment,/bottom: var\(--right-action-bottom\)/);
  assert.match(equipment,/gap: var\(--right-action-gap\)/);
  assert.match(fs.readFileSync('index.html','utf8'),/id="touch-enter"[^>]+data-touch-action="vehicle"/);
});
