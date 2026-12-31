import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { createFrostEquipment, WEAPON_FITS, AMMO_RESPAWN_MS } from '../src/survival/player/frost-equipment.js';
import {audio} from '../src/effects/audio-mixer.js';
import { AMMO_BOXES } from '../src/survival/world/regional-content.js';

class Element extends EventTarget {
  hidden=false; disabled=false; textContent=''; attrs={}; children=new Map();
  classList={toggle(){}};
  querySelector(selector){if(!this.children.has(selector))this.children.set(selector,new Element());return this.children.get(selector);}
  setAttribute(k,v){this.attrs[k]=v;}
  appendChild(){} remove(){this.removed=true;}
}
function fixture({defer=false,mobile=false,storage,now,capacityScale=()=>1,initialState=null,canUseWeapon=()=>true}={}){
  const doc=new Element(),root=new Element(),ui=new Element();
  doc.querySelector=()=>root;doc.createElement=()=>ui;
  const object=new THREE.Group(),chest=new THREE.Bone(),hand=new THREE.Bone();
  chest.name='chest';hand.name='hand.R';object.add(chest,hand);chest.position.y=1.06;hand.position.set(-.52,.80,0);
  for(const name of ['upperArm.R','foreArm.R']){const bone=new THREE.Bone();bone.name=name;object.add(bone);}
  const player={object,position:{x:0,y:0,z:0},state:{},scripted:false,seated:false};
  const stands=Object.keys(WEAPON_FITS).map((id,i)=>({id,name:id.slice(6),x:i*4,z:0}));
  const texture=new THREE.Texture(),material=new THREE.MeshBasicMaterial({map:texture});
  let released=0,loads=0,permitted=true,ready=true,resolveLoad;
  const templates=new Map();
  // Real shipped GLB accessor bounds, without decoding textures or starting WebGL.
  for(const stand of stands){
    const b=fs.readFileSync(`public/assets/survival/${stand.id}.glb`);
    const json=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)).toString());
    const accessor=json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
    const size=accessor.max.map((max,i)=>max-accessor.min[i]);
    const template=new THREE.Group();template.add(new THREE.Mesh(new THREE.BoxGeometry(...size),material));templates.set(stand.id,template);
  }
  const assets={async instantiate(id){
    loads++;if(defer)await new Promise(resolve=>{resolveLoad=resolve;});
    return {scene:templates.get(id).clone(true),dispose(){released++;}};
  }};
  const camera=new THREE.PerspectiveCamera();
  const system=createFrostEquipment({THREE,player,camera,doc,mobile,assets,stands,allowed:()=>permitted,standReady:()=>ready,storage,now,capacityScale,initialState,canUseWeapon});
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  return {system,player,camera,stands,ui,doc,material,templates,settle,
    go:i=>{player.position.x=i*4;system.update();},
    click:selector=>ui.querySelector(selector).dispatchEvent(new Event('click')),
    set allowed(v){permitted=v;},set ready(v){ready=v;},resolve:()=>resolveLoad(),
    get released(){return released;},get loads(){return loads;}};
}

async function withRecordedMixer(run){
 const saved={...audio},fired=[],legacy=[],feedback=[];
 Object.assign(audio,{audible:()=>true,recordingReady:()=>true,loadRecording:async()=>null,unlock(){},
  play:(id)=>{legacy.push(id);return null;},playRecording:(id,options)=>{const h={id,options,stopped:false,stop(){this.stopped=true;}};(id.startsWith('fire-')?fired:feedback).push(h);return h;},
  stopScope:scope=>{for(const h of [...fired,...feedback])if(h.options.scope.startsWith(scope))h.stop();}});
 try{await run({fired,legacy,feedback});}finally{Object.assign(audio,saved);}
}
test('recorded firing follows successful ammo consumption only; preview/menu/suspension/death and switching remain audio-safe',async()=>{
 await withRecordedMixer(async({fired,legacy,feedback})=>{
  const f=fixture(),s=f.system;try{
   f.go(0);s.update(.1,{firePressed:true});assert.equal(fired.length,0,'stand preview/no equipped item');s.interact();await f.settle();assert.equal(fired.length,0,'pickup only prepares');
   s.update(.016,{firePressed:true});assert.equal(s.snapshot().energy[0],47);assert.equal(fired.length,1);assert.equal(fired[0].id,'fire-viper');
   s.update(.016,{fire:true});assert.equal(s.snapshot().energy[0],47);assert.equal(fired.length,1,'cooldown rejects firing');
   s.update(.1,{recharge:true,fire:true});assert.ok(feedback.some(h=>h.id==='feedback-reload'));assert.equal(fired.length,1,'recharging cannot fire');
   f.allowed=false;s.update(.1,{firePressed:true});assert.equal(fired.length,1);assert.ok(fired[0].stopped,'menu suspension stops audio');f.allowed=true;
   for(const flag of ['seated','scripted']){f.player[flag]=true;s.update(.1,{firePressed:true});f.player[flag]=false;assert.equal(fired.length,1);}
   f.player.state.dead=true;s.update(.1,{firePressed:true});assert.equal(fired.length,1);f.player.state.dead=false;
   f.go(1);s.interact();await f.settle();assert.equal(fired.length,1,'switch/pickup does not fire');s.update(.016,{firePressed:true});assert.equal(fired.length,2);assert.equal(fired[1].id,'fire-rage');
   assert.ok(!legacy.includes('frost-viper')&&!legacy.includes('frost-rage'),'no procedural firing is layered');s.select(0);assert.ok(fired[1].stopped,'switch cleanup');assert.ok(legacy.includes('swap'));
   f.go(2);s.interact();assert.equal(s.snapshot().pending,'frost-cryo');const before=s.snapshot().energy[0];s.update(.1,{firePressed:true});assert.equal(s.snapshot().energy[0],before-1,'audio suppression does not alter existing mechanics');assert.equal(fired.length,2,'replacement menu/preview is silent');
  }finally{s.dispose();}assert.ok(fired.every(h=>h.stopped),'scene disposal leaves no firing handles');
 });
});
test('empty-ammo and loading actions do not launch a firing recording',async()=>{
 await withRecordedMixer(async({fired,legacy,feedback})=>{
  const initialState={slots:[{id:'frost-viper',energy:0},null],active:0,ammo:{version:1,reserve:0,claimed:{}}};
  const f=fixture({initialState});try{await f.system.restore();f.system.update(.1,{firePressed:true});assert.equal(fired.length,0);assert.ok(feedback.some(h=>h.id==='feedback-empty'));}finally{f.system.dispose();}
  const delayed=fixture({defer:true});try{delayed.system.interact();delayed.system.update(.1,{firePressed:true});assert.equal(fired.length,0);delayed.resolve();await delayed.settle();assert.equal(fired.length,0);}finally{delayed.system.dispose();}
 });
});
test('all five share one empty-transition warning and state-driven reload hints; existing recharge timing/rules remain unchanged',async()=>{
 await withRecordedMixer(async({fired,legacy,feedback})=>{
  for(const id of Object.keys(WEAPON_FITS)){
   const initialState={slots:[{id,energy:1},null],active:0,ammo:{version:1,reserve:4,claimed:{}}};const f=fixture({initialState}),s=f.system;
   try{
    await s.restore();assert.equal(feedback.filter(h=>h.id==='feedback-ammo-warning').length,0);
    s.update(.01,{firePressed:true});assert.equal(s.snapshot().energy[0],0);assert.equal(feedback.filter(h=>h.id==='feedback-ammo-warning').length,1);assert.equal(f.ui.querySelector('.equipment-feedback').textContent,'RELOAD [R]');
    for(let i=0;i<4;i++)s.update(.1,{fire:true});assert.equal(feedback.filter(h=>h.id==='feedback-ammo-warning').length,1);assert.equal(feedback.filter(h=>h.id==='feedback-empty').length,1,'live empty recording cannot overlap itself');
    s.update(.1,{recharge:true});assert.equal(f.ui.querySelector('.equipment-feedback').textContent,'RELOADING...');assert.equal(feedback.filter(h=>h.id==='feedback-reload').length,1);
    for(let i=0;i<12;i++)s.update(.1,{recharge:true});assert.equal(s.snapshot().recharging,false);assert.equal(feedback.filter(h=>h.id==='feedback-reload').length,1,'duplicate/full-magazine requests silent');assert.equal(f.ui.querySelector('.equipment-feedback').textContent,'');assert.equal(s.snapshot().ammo,4,'no new reserve consumption mechanic');
    assert.ok(!legacy.includes('recharge')&&!legacy.includes('empty'),'no layered procedural feedback');
   }finally{s.dispose();}feedback.length=0;fired.length=0;
  }
  const initialState={slots:[{id:'frost-viper',energy:0},null],active:0,ammo:{version:1,reserve:0,claimed:{}}};const f=fixture({initialState,mobile:true});try{await f.system.restore();f.system.update();assert.equal(f.ui.querySelector('.equipment-feedback').textContent,'NO AMMO');assert.equal(feedback.length,0,'restoring empty inventory is not a fresh depletion');f.system.update(.1,{recharge:true});assert.equal(f.ui.querySelector('.equipment-feedback').textContent,'RELOADING...','existing zero-reserve recharge rule was preserved');}finally{f.system.dispose();}
 });
});
test('locked stand pickups cannot load or equip weapons, and purchased access uses the existing pickup path',async()=>{
 let owned=false;const f=fixture({canUseWeapon:id=>id==='frost-viper'||owned});
 f.go(1);assert.equal(f.system.interact(),true);await f.settle();assert.equal(f.loads,0);assert.deepEqual(f.system.snapshot().slots,[null,null]);
 owned=true;f.system.interact();await f.settle();assert.equal(f.loads,1);assert.deepEqual(f.system.snapshot().slots,['frost-rage',null]);f.system.dispose();
});

test('Phase 5 restores logical inventory, charge, selection and reserve without stand proximity',async()=>{
 const initialState={slots:[{id:'frost-viper',energy:17},{id:'frost-rage',energy:9}],active:1,ammo:{version:1,reserve:21,claimed:{}}};
 const f=fixture({initialState});f.player.position.x=900;await f.system.restore();
 assert.deepEqual(f.system.snapshot().slots,['frost-viper','frost-rage']);assert.deepEqual(f.system.snapshot().energy,[17,9]);assert.equal(f.system.snapshot().active,1);assert.equal(f.system.snapshot().ammo,21);
 assert.deepEqual(f.system.saveState(),initialState);f.system.dispose();
});
test('Survivor cell-capacity upgrade preserves current charge and increases the next real recharge',async()=>{
 let scale=1;const f=fixture({capacityScale:()=>scale});f.go(0);f.system.interact();await f.settle();
 assert.equal(f.system.snapshot().energy[0],48);scale=1.4;f.system.update();assert.equal(f.system.snapshot().energy[0],48,'purchase does not grant free charge');
 f.system.update(.1,{recharge:true});for(let i=0;i<12;i++)f.system.update(.1,{});
 assert.equal(f.system.snapshot().energy[0],67);f.system.dispose();
});
test('pickup, confirmation and select API preserve two-slot ownership without the old slot strip',async()=>{
  const f=fixture({mobile:true}),s=f.system;
  f.go(0);assert.equal(f.ui.querySelector('.equipment-pickup').attrs['aria-label'],'Pick up equipment');
  assert.ok(!f.ui.innerHTML.includes('data-slot'));
  assert.ok(!f.ui.innerHTML.includes('EMPTY'));
  f.click('.equipment-pickup');await f.settle();
  assert.deepEqual(s.snapshot().slots,['frost-viper',null]);
  const first=f.player.object.getObjectByName('equipment-frost-viper');
  assert.equal(first.parent.name,'hand.R');
  f.go(1);s.interact();await f.settle();
  assert.deepEqual(s.snapshot().slots,['frost-viper','frost-rage']);assert.equal(s.snapshot().active,1);
  assert.equal(first.parent.name,'chest');
  s.select(0);assert.equal(s.snapshot().active,0);assert.equal(first.parent.name,'hand.R');
  f.go(2);s.interact();assert.equal(s.snapshot().pending,'frost-cryo');assert.equal(f.loads,2);
  f.click('.equipment-cancel');assert.equal(s.snapshot().pending,null);assert.equal(f.released,0);
  s.interact();s.interact();await f.settle();
  assert.deepEqual(s.snapshot().slots,['frost-cryo','frost-rage']);assert.equal(f.released,1);assert.equal(first.parent,null);
  assert.equal(f.player.object.getObjectByName('equipment-frost-rage').parent.name,'chest');
  assert.equal(f.ui.querySelector('.equipment-status').hidden,false);
  f.go(1);s.interact();assert.equal(s.snapshot().active,1);assert.equal(f.loads,3,'existing weapon selects without allocating');
  f.go(3);s.interact();f.go(4);assert.equal(s.snapshot().pending,null,'walking away cancels confirmation');
  s.dispose();assert.equal(f.released,3);assert.equal(f.ui.removed,true);
});

test('driving, scripted/minigame ownership, unavailable stands and late async completions cannot pick up',async()=>{
  const f=fixture({defer:true}),s=f.system;
  f.ready=false;assert.equal(s.interact(),false);f.ready=true;
  f.player.seated=true;assert.equal(s.interact(),false);f.player.seated=false;
  f.player.scripted=true;assert.equal(s.interact(),false);f.player.scripted=false;
  f.allowed=false;assert.equal(s.interact(),false);assert.equal(s.select(0),false);f.allowed=true;
  s.interact();assert.equal(s.snapshot().loading,true);assert.equal(s.interact(),true);assert.equal(f.loads,1);
  f.allowed=false;f.resolve();await f.settle();assert.deepEqual(s.snapshot().slots,[null,null]);assert.equal(f.released,1);
  f.allowed=true;s.interact();s.dispose();f.resolve();await f.settle();assert.equal(f.released,2);
});

test('all five fits remain bounded, share GPU resources, follow bones, and restore the carry pose',async()=>{
  const f=fixture(),s=f.system;
  for(let i=0;i<5;i++){
    f.go(i);s.interact();if(i>1)s.interact();await f.settle();s.update();
    const socket=f.player.object.getObjectByName(`equipment-${f.stands[i].id}`);
    assert.equal(socket.parent.name,'hand.R');
    const before=socket.getWorldPosition(new THREE.Vector3());f.player.object.position.x+=3;
    const after=socket.getWorldPosition(new THREE.Vector3());assert.ok(Math.abs(after.x-before.x-3)<1e-6);
    const bounds=new THREE.Box3().setFromObject(socket),size=bounds.getSize(new THREE.Vector3());
    // Approved reaper fit: heldScale 1.2 with a diagonal carry rotation inflates
    // the axis-aligned box slightly past the old 1.35 threshold while the model
    // itself stays character-sized.
    assert.ok(size.length()<1.45,`${f.stands[i].id} equipment remains character-sized`);
    socket.traverse(n=>{if(n.isMesh){assert.equal(n.material,f.material);assert.equal(n.material.map,f.material.map);assert.equal(n.geometry,f.templates.get(f.stands[i].id).children[0].geometry);}});
    const arm=f.player.object.getObjectByName('upperArm.R');
    const held=arm.quaternion.clone();s.clearPose();assert.ok(arm.quaternion.angleTo(new THREE.Quaternion())<1e-6);
    s.update();assert.ok(arm.quaternion.angleTo(held)<1e-6,'additive pose never accumulates');
    f.allowed=false;s.update();assert.equal(socket.visible,false);assert.equal(f.ui.hidden,true);
    f.allowed=true;s.update();assert.equal(socket.visible,true);
  }
  s.dispose();assert.equal(f.released,5);
});

test('energy actions consume real state, respect cadence, recharge, swap and restore aim on suspension',async()=>{
  const f=fixture(),s=f.system;
  f.go(0);s.interact();await f.settle();
  assert.equal(s.canAct(),true);
  const reticle=f.ui.querySelector('.equipment-reticle'),scope=f.ui.querySelector('.equipment-scope');
  s.update();assert.equal(reticle.hidden,false,'small crosshair stays visible while equipment is active');
  assert.equal(scope.hidden,true,'scope overlay only appears in aim mode');
  s.update(.016,{firePressed:true,aim:true});
  assert.equal(s.snapshot().energy[0],47);assert.equal(s.snapshot().aiming,true);
  assert.equal(scope.hidden,false,'aim mode shows the circular scope overlay');
  assert.equal(reticle.hidden,true,'scope and normal crosshair never overlap');
  assert.equal(f.camera.zoom,1,'equipment never writes projection; the player camera owns zoom');
  s.update(.016,{fire:true});assert.equal(s.snapshot().energy[0],47,'cadence gates held fire');
  s.update(.1,{recharge:true});assert.equal(s.snapshot().recharging,true);assert.equal(f.camera.zoom,1);
  assert.equal(scope.hidden,true,'recharging drops out of aim until the toggle is re-asserted');
  assert.equal(reticle.hidden,false,'crosshair remains while recharging');
  for(let i=0;i<12;i++)s.update(.1,{});
  assert.equal(s.snapshot().energy[0],48);assert.equal(s.snapshot().recharging,false);
  f.go(1);s.interact();await f.settle();
  s.update(.016,{swap:true});assert.equal(s.snapshot().active,0);
  assert.equal(f.ui.querySelector('.equipment-energy').textContent,'48 / 48');
  s.update(.016,{aim:true});s.suspend();assert.equal(s.snapshot().aiming,false);assert.equal(f.camera.zoom,1);
  f.allowed=false;s.update(.1,{firePressed:true,aim:true});assert.equal(s.snapshot().energy[0],48);
  s.dispose();
});

test('ammo collection adds to HUD, hides per chunk, persists across reload and respawns after five minutes',async()=>{
  const zones={};for(const box of AMMO_BOXES)zones[box.zone]=(zones[box.zone]||0)+1;
  assert.equal(AMMO_BOXES.length,32);
  assert.deepEqual(zones,{b01:2,town:8,military:10,gas:3,'forest-cabins':4,other:5});
  let clock=1000;const saved=new Map();
  const storage={getItem:key=>saved.get(key)??null,setItem:(key,value)=>saved.set(key,String(value))};
  const f=fixture({storage,now:()=>clock}),s=f.system;
  const box=AMMO_BOXES.find(b=>b.id==='ammo-b01-01');
  f.player.position.x=box.x;f.player.position.z=box.z;s.update();
  assert.equal(f.ui.querySelector('.equipment-pickup').hidden,false);
  assert.equal(f.ui.querySelector('.equipment-pickup-text').textContent,'[E] PICK UP');
  assert.ok(f.ui.querySelector('.equipment-copy').textContent.includes('Ammo box'));
  assert.equal(s.interact(),true);
  assert.equal(s.snapshot().ammo,10);
  assert.equal(f.ui.querySelector('.equipment-ammo').textContent,'10 AMMO');
  assert.equal(f.ui.querySelector('.equipment-status').hidden,false);
  assert.equal(f.ui.querySelector('.equipment-pickup').hidden,true,'collected box hides immediately');
  assert.equal(s.interact(),false,'same box cannot be collected twice');
  f.player.position.x=-1200;s.update();f.player.position.x=box.x;s.update();
  assert.equal(f.ui.querySelector('.equipment-pickup').hidden,true,'leaving and re-entering the chunk does not respawn the box');
  assert.equal(s.snapshot().ammo,10);
  const reload=createFrostEquipment({THREE,player:f.player,camera:f.camera,doc:f.doc,assets:{},stands:[],allowed:()=>true,standReady:()=>true,storage,now:()=>clock});
  reload.update();assert.equal(reload.snapshot().ammo,10);assert.equal(reload.interact(),false,'reload does not re-award a claimed box');
  clock+=AMMO_RESPAWN_MS;reload.update();
  assert.equal(reload.interact(),true,'box returns exactly five minutes after collection');
  assert.equal(reload.snapshot().ammo,20);
  reload.dispose();s.dispose();
});
