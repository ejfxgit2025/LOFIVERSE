import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createPlayerInput} from '../src/survival/player/player-input.js';
import {createMapSystem} from '../src/survival/navigation/map-system.js';
import {createEquipmentHudSpacing,ammoFeedbackState} from '../src/survival/player/context-hud-layout.js';
import {createUpgradeUi} from '../src/survival/progression/upgrade-ui.js';
import {FROST_ARMORY,inFrostArmoryFootprint} from '../src/survival/world/regional-content.js';
import {createFeedbackAudio,FEEDBACK_SOUNDS} from '../src/effects/feedback-audio.js';
import {mountAudioFeedback} from '../src/effects/audio-feedback.js';
import {createGuestStore,GUEST_PROFILE_KEY} from '../src/player/guest-profile.js';
import {readHeaderProfile} from '../src/ui/lobby-header.js';
function node(tagName='DIV'){
 const handlers=new Map(),classes=new Set(),props=new Map();
 return {tagName,hidden:false,children:[],style:{setProperty:(k,v)=>props.set(k,v),removeProperty:k=>props.delete(k),getPropertyValue:k=>props.get(k)},
 classList:{add:(...v)=>v.forEach(x=>classes.add(x)),remove:(...v)=>v.forEach(x=>classes.delete(x)),contains:x=>classes.has(x),toggle(x,on){const yes=on??!classes.has(x);if(yes)classes.add(x);else classes.delete(x);return yes;}},
 addEventListener(type,fn,opts){const list=handlers.get(type)||[];list.push({fn,capture:opts===true||opts?.capture});handlers.set(type,list);},
 removeEventListener(type,fn){handlers.set(type,(handlers.get(type)||[]).filter(x=>x.fn!==fn));},
 emit(type,data={}){let stopped=false;const event={type,target:this,preventDefault(){this.prevented=true;},stopPropagation(){stopped=true;},stopImmediatePropagation(){stopped=true;},...data};const list=handlers.get(type)||[];for(const phase of [true,false]){for(const h of list)if(Boolean(h.capture)===phase)h.fn(event);if(stopped)break;}return event;},
 appendChild(child){this.children.push(child);child.parent=this;return child;},remove(){this.removed=true;if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);},
 setAttribute(k,v){this[k]=v;},querySelector:()=>null,querySelectorAll:()=>[],focus(){this.focused=true;},closest:()=>null};
}
const flush=async()=>{await Promise.resolve();await Promise.resolve();};
async function withInput(run,{mobile=false}={}){
 const old={add:globalThis.addEventListener,remove:globalThis.removeEventListener,raf:globalThis.requestAnimationFrame,cancel:globalThis.cancelAnimationFrame};
 const global=node(),doc=node(),canvas=node('CANVAS'),root=node(),close=node('BUTTON'),mapRoot=node(),mini=node('BUTTON');let hit=null,lockRequests=0;
 globalThis.addEventListener=global.addEventListener;globalThis.removeEventListener=global.removeEventListener;globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=()=>{};
 const found=new Map([['#survival',root],['#world-map',mapRoot],['#world-map-close',close],['#survival-minimap',mini],['#world-map-canvas',node('CANVAS')],['#survival-minimap-wrap',node()]]);
 doc.querySelector=s=>found.get(s)||null;doc.createElement=tag=>node(tag.toUpperCase());doc.elementFromPoint=()=>hit;doc.hasFocus=()=>true;
 doc.exitPointerLock=()=>{doc.pointerLockElement=null;doc.emit('pointerlockchange');};
 canvas.requestPointerLock=()=>{lockRequests++;doc.pointerLockElement=canvas;doc.emit('pointerlockchange');return Promise.resolve();};
 const input=createPlayerInput({canvas,doc,mobile,equipmentReady:()=>true,controller:{rotateCamera(){},zoomCamera(){}}});
 const full={resetForOpen(){},resize(){},render(){},setDirty(){},setSelected(){},disposeObserver(){},snapshot:()=>({}),filters:[]};
 const map=createMapSystem({doc,fullMapFactory:()=>full});map.setOpenListener((open,event)=>{input.setEnabled(!open);if(!open)input.resumeFromMap(event);});map.setVisible(true);map.setActive(true);input.setEnabled(true);
 try{await run({input,doc,canvas,root,close,map,global,mini,get requests(){return lockRequests;},touch(type,id,element){hit=element;doc.emit(type,{changedTouches:[{identifier:id,clientX:0,clientY:0}]});}});}finally{map.dispose();assert.equal(mapRoot.hidden,true,'scene disposal clears the static map overlay');input.dispose();globalThis.addEventListener=old.add;globalThis.removeEventListener=old.remove;globalThis.requestAnimationFrame=old.raf;globalThis.cancelAnimationFrame=old.cancel;}
}
for(const driving of [false,true])test(`map M/Close clears held ${driving?'driving':'walking'} actions and requests lock synchronously from the closing gesture`,async()=>{
 await withInput(async f=>{
  f.input.setDrivingMode(driving);f.doc.emit('keydown',{code:'KeyW',key:'w'});f.doc.emit('keydown',{code:'KeyA',key:'a'});f.doc.emit('keydown',{code:'Space',key:' '});
  if(driving)f.canvas.emit('pointerdown',{button:0});else f.doc.emit('mousedown',{target:f.canvas,button:2});
  assert.equal(driving?f.input.sample().throttle:f.input.sample().moveY,1);
  f.doc.emit('keydown',{code:'KeyM',key:'m'});assert.equal(f.map.snapshot().open,true);let r=f.input.sample();assert.equal(driving?r.throttle:r.moveY,0);assert.equal(driving?r.fire:r.equipmentActions.aim,false);
  f.doc.emit('keydown',{code:'KeyM',key:'m',repeat:true});assert.equal(f.map.snapshot().open,true,'held M never toggles repeatedly');
  f.doc.emit('keydown',{code:'KeyD',key:'d'});f.doc.emit('keyup',{code:'KeyA'});f.doc.emit('keyup',{code:'KeyD'});f.doc.emit('keyup',{code:'KeyM'});
  const before=f.requests;f.doc.emit('keydown',{code:'KeyM',key:'m'});assert.equal(f.map.snapshot().open,false);assert.equal(f.requests,before+1,'no deferred pointer-lock request');await flush();assert.equal(f.input.awaitingResume,false);
  f.doc.emit('keydown',{code:'KeyW',key:'w',repeat:true});r=f.input.sample();assert.equal(driving?r.throttle:r.moveY,0,'old held W never replays');assert.equal(driving?r.steer:r.moveX,0);assert.equal(driving?r.fire:r.equipmentActions.fire,false);
  f.doc.emit('keyup',{code:'KeyW'});f.doc.emit('keydown',{code:'KeyW',key:'w'});assert.equal(driving?f.input.sample().throttle:f.input.sample().moveY,1);
  f.doc.emit('keyup',{code:'KeyM'});f.doc.emit('keydown',{code:'KeyM',key:'m'});const count=f.requests;f.close.emit('click',{isTrusted:true});assert.equal(f.requests,count+1);assert.equal(f.input.sample()[driving?'throttle':'moveY'],0);assert.equal(f.mini.focused,undefined,'map does not steal restored canvas focus');
 });
});
for(const driving of [false,true])test(`denied lock exposes safe resume/drag fallback without a ${driving?'vehicle':'weapon'} trigger`,async()=>{
 await withInput(async f=>{
  f.input.setDrivingMode(driving);f.canvas.requestPointerLock=()=>Promise.reject(Error('denied'));
  f.map.open();f.close.emit('click',{isTrusted:true});await flush();assert.equal(f.input.awaitingResume,true);
  const button=f.root.children.find(n=>n.className==='gameplay-resume');assert.ok(button&&!button.hidden);assert.match(button.textContent,/DRAG/);
  f.doc.emit('mousedown',{target:f.canvas,button:0});f.canvas.emit('pointerdown',{button:0});assert.equal(driving?f.input.sample().fire:f.input.sample().equipmentActions.fire,false);
  f.doc.emit('mousedown',{target:button,button:0});button.emit('click',{isTrusted:true});assert.equal(f.input.awaitingResume,false);assert.equal(driving?f.input.sample().fire:f.input.sample().equipmentActions.fire,false,'resume click is not a shot');
  if(driving)f.canvas.emit('pointerdown',{button:0,clientX:0,clientY:0});else f.doc.emit('mousedown',{target:f.canvas,button:0});assert.equal(driving?f.input.sample().fire:f.input.sample().equipmentActions.fire,true,'a separate fresh gesture works');
 });
});
test('blur/lock loss discard queued trigger and held keys; late grants cannot revive a newly opened map',async()=>{
 await withInput(async f=>{
  f.input.setDrivingMode(true);f.doc.emit('keydown',{code:'KeyW'});f.canvas.emit('pointerdown',{button:0});assert.equal(f.input.sample().fire,true);
  f.global.emit('blur');f.doc.pointerLockElement=null;f.doc.emit('pointerlockchange');assert.equal(f.input.sample().throttle,0);assert.equal(f.input.sample().fire,false);f.global.emit('focus');
  let grant;f.canvas.requestPointerLock=()=>new Promise(resolve=>{grant=resolve;});f.map.open();f.close.emit('click',{isTrusted:true});assert.equal(f.input.awaitingResume,true);f.map.open();f.doc.pointerLockElement=f.canvas;f.doc.emit('pointerlockchange');grant();await flush();assert.equal(f.doc.pointerLockElement,null);assert.equal(f.map.snapshot().open,true);assert.equal(f.input.sample().fire,false);
 });
});
test('mobile map clears auto-run, independent drive holds and old touch IDs, without requesting Pointer Lock',async()=>{
 await withInput(async f=>{
  const run=node('BUTTON');run.dataset={touchAction:'sprint'};run.closest=s=>s==='[data-touch-action]'?run:null;
  f.touch('touchstart',1,run);assert.equal(f.input.sample().moveY,1);f.map.open();f.map.close({type:'click',isTrusted:true});assert.equal(f.input.sample().moveY,0);assert.equal(f.input.sample().sprint,false);assert.equal(f.requests,0);
  f.input.setDrivingMode(true);const gas=node('BUTTON');gas.dataset={drive:'gas'};gas.closest=s=>s==='[data-drive]'?gas:null;
  f.touch('touchstart',2,gas);assert.equal(f.input.sample().throttle,1);f.map.open();f.map.close({type:'click',isTrusted:true});f.touch('touchmove',2,gas);assert.equal(f.input.sample().throttle,0);f.touch('touchend',2,gas);f.touch('touchstart',3,gas);assert.equal(f.input.sample().throttle,1);f.global.emit('blur');assert.equal(f.input.sample().throttle,0);
 },{mobile:true});
});
test('right HUD clearance follows real card/topbar heights, wraps safely, cleans up and replaces duplicate ownership',()=>{
 const root=node(),bar=node(),host=node(),card=node();let h=48,disconnected=0;root.querySelector=()=>bar;root.getBoundingClientRect=()=>({top:0});bar.getBoundingClientRect=()=>({bottom:70,height:58});card.getBoundingClientRect=()=>({height:h});
 class Observer{constructor(fn){this.fn=fn;}observe(){}disconnect(){disconnected++;}}
 const spacing=createEquipmentHudSpacing({root,host,card,resizeObserver:Observer});
 for(const height of [48,72,108]){h=height;spacing.update();const top=parseFloat(root.style.getPropertyValue('--context-hud-top')),gap=parseFloat(root.style.getPropertyValue('--equipment-hud-clearance'));assert.equal(top,78);assert.equal(top+gap-(top+height),8,'non-overlap for desktop and wrapped mobile card heights');}
 host.hidden=true;spacing.update();assert.equal(root.style.getPropertyValue('--equipment-hud-clearance'),'0px');const next=createEquipmentHudSpacing({root,host:node(),card:node(),resizeObserver:Observer});assert.ok(host.removed);assert.ok(disconnected>0);next.dispose();assert.equal(root.style.getPropertyValue('--equipment-hud-clearance'),undefined);
 const equipment=fs.readFileSync('src/survival/player/frost-equipment.css','utf8'),progress=fs.readFileSync('src/survival/progression/progression.css','utf8'),layout=fs.readFileSync('src/styles/survival.css','utf8');assert.match(equipment,/flex-wrap: wrap/);assert.match(progress,/\.survival \.workbench-access\{top:calc\(var\(--context-hud-top,60px\) \+ var\(--equipment-hud-clearance,0px\)\)/);assert.match(layout,/@media\(max-width:440px\)/);
});
test('Workbench is contextual to the existing Armory footprint; one UI owner prevents duplicate access buttons',()=>{
 assert.ok(inFrostArmoryFootprint(FROST_ARMORY.x,FROST_ARMORY.z,3));assert.equal(inFrostArmoryFootprint(FROST_ARMORY.x+30,FROST_ARMORY.z,3),false);assert.match(fs.readFileSync('src/survival/player/play-mode.js','utf8'),/inFrostArmoryFootprint\(player.position.x,player.position.z,3\)/);
 const root=node(),doc=node(),hosts=[];let allowed=true;doc.querySelector=()=>root;doc.createElement=()=>{const host=node(),parts=new Map();host.querySelector=s=>{if(!parts.has(s))parts.set(s,node());return parts.get(s);};hosts.push(host);return host;};
 const config={doc,allowed:()=>allowed,progression:{profile:{level:1,lofiGold:0},purchase:()=>false}};const first=createUpgradeUi(config);first.update();const second=createUpgradeUi(config);assert.ok(hosts[0].removed);second.update();assert.equal(hosts[1].querySelector('.workbench-access').hidden,false);allowed=false;second.update();assert.equal(hosts[1].querySelector('.workbench-access').hidden,true);second.dispose();
});
test('one state-derived hint covers empty/reserve/reload/equipped/mobile transitions without stale notifications',()=>{
 assert.equal(ammoFeedbackState({equipped:true,energy:0,reserve:2}).text,'RELOAD [R]');assert.match(ammoFeedbackState({equipped:true,energy:0,reserve:2,mobile:true}).text,/TAP/);assert.equal(ammoFeedbackState({equipped:true,energy:0,reserve:0}).text,'NO AMMO');assert.equal(ammoFeedbackState({equipped:true,energy:0,reserve:0,reloading:true}).text,'RELOADING...');assert.equal(ammoFeedbackState({equipped:true,energy:1,reserve:0}).text,'');assert.equal(ammoFeedbackState({equipped:false,reloading:true}).text,'');
});
test('all shared feedback uses recordings, per-role overlap/cooldown guards, muted/cold drops and bounded group levels',()=>{
 let time=0,enabled=true,ready=true;const calls=[],handles=[];const mixer={audible:()=>enabled,recordingReady:()=>ready,loadRecording:async()=>null,stopScope(scope){for(const h of handles)if(h.scope===scope)h.stopped=true;},playRecording(id,options){const h={id,...options,stopped:false,stop(){this.stopped=true;}};handles.push(h);calls.push(h);return h;}};
 const feedback=createFeedbackAudio({mixer,now:()=>time});const first=feedback.play('empty');assert.equal(first.id,'feedback-empty');assert.equal(feedback.play('empty'),null);first.stopped=true;time=100;assert.equal(feedback.play('empty'),null);time=500;assert.ok(feedback.play('empty'));
 for(const key of ['ammo-warning','recharge','level'])assert.equal(feedback.play(key).id,FEEDBACK_SOUNDS[key].id);assert.ok(calls.every(h=>h.channel==='sfx'&&h.group==='shared-feedback'&&h.maxGroup===5));assert.ok(Object.values(FEEDBACK_SOUNDS).reduce((sum,p)=>sum+p.volume*.6,0)<.8);
 const oldLevel=calls.at(-1);assert.ok(feedback.play('level'));assert.ok(oldLevel.stopped,'a distinct earned level replaces the long tail instead of being lost');
 feedback.stop();enabled=false;assert.equal(feedback.play('level'),null);enabled=true;ready=false;assert.equal(feedback.play('level'),null);ready=true;assert.equal(calls.length,6,'no deferred callback');feedback.dispose();assert.ok(handles.every(h=>h.stopped));
});
test('level recording plays only on earned-level metadata, never load/respawn/import/remount/duplicate notifications',()=>{
 const doc=node(),plays=[],feedback={prepare(){},play:id=>plays.push(id),stop(){},dispose(){}};let screen='survival';const id='final-level-identity';
 let off=mountAudioFeedback({doc,screen:()=>screen,feedback});const emit=(level,earnedFromLevel)=>doc.emit('lofiverse:profile-changed',{detail:{profile:{playerId:id,level},...(earnedFromLevel===undefined?{}:{earnedFromLevel})}});
 emit(1);emit(2,1);assert.deepEqual(plays,['level']);emit(2,1);doc.emit('lofiverse:profile-restored');emit(2);assert.equal(plays.length,1);doc.emit('lofiverse:save-imported');emit(5);assert.equal(plays.length,1,'higher imported save is silent');emit(6,5);assert.equal(plays.length,2);off();off=mountAudioFeedback({doc,screen:()=>screen,feedback});emit(6,5);assert.equal(plays.length,2,'repeated entry cannot replay');screen='welcome';emit(7,6);assert.equal(plays.length,2);screen='survival';emit(7,6);assert.equal(plays.length,2);emit(8,7);assert.equal(plays.length,3);off();assert.doesNotMatch(fs.readFileSync('src/effects/audio-feedback.js','utf8'),/audio\.play\('level'/);
});
test('only committed XP earning paths annotate their original level; imports and saved data do not gain metadata',()=>{
 const data=new Map(),notifications=[];const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v))};
 const store=createGuestStore({getStorage:()=>storage,randomUUID:()=> '12345678-1234-4234-8234-123456789abc',now:()=> '2026-12-01T00:00:00.000Z',onChange:(p,meta)=>notifications.push({p,meta})});
 store.save('Lofi');store.survivorProgress({kind:'begin',session:'qa'});assert.equal(notifications.at(-1).meta,undefined);const p=store.load(),before=readHeaderProfile(p).level;
 store.survivorProgress({kind:'reward',session:'qa',key:'final-audio-test',xp:20,gold:0});assert.equal(notifications.at(-1).meta.earnedFromLevel,before);assert.doesNotMatch(data.get(GUEST_PROFILE_KEY),/earnedFromLevel/);
 store.importSave(JSON.stringify(store.load()));assert.equal(notifications.at(-1).meta,undefined,'loading cannot masquerade as earning');
});
