import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {readFileSync} from 'node:fs';
import {createLofiController} from '../src/survival/player/lofi-controller.js';
import {createEnemySystem} from '../src/survival/enemies/enemy-system.js';
import {solidQueryRadius,overlapsSolid} from '../src/survival/world/collision.js';
import {drawEncounterMarkers,scanDotPositions,drawMapScan} from '../src/survival/navigation/infection-map.js';
import {createJournalUi} from '../src/survival/journal/journal-ui.js';
import {freshJournal} from '../src/survival/journal/journal-state.js';

function controller(colliders=[]){
 const object=new THREE.Group(),camera=new THREE.PerspectiveCamera();
 const names=['idle','walk','run','sprint','walkBack','strafeLeft','strafeRight','turnLeft','turnRight'];
 const c=createLofiController({THREE,scene:new THREE.Scene(),camera,character:{scene:object,mixer:new THREE.AnimationMixer(object),animations:names.map(n=>new THREE.AnimationClip(n,1,[]))},groundHeight:()=>0,collidersProvider:()=>colliders});
 c.spawn(0,0);return {c,camera};
}
test('equipped mouse/touch camera rotation aligns body with actual sight without Aim or Fire',()=>{
 const {c,camera}=controller();c.setEquipmentFacing(true);
 for(let i=0;i<120;i++){
  c.rotateCamera(.04,0);c.update(1/60,{});
  const d=camera.getWorldDirection(new THREE.Vector3());
  assert.ok(Math.sin(c.heading)*d.x+Math.cos(c.heading)*d.z>.94);
  assert.equal(c.cam.aimHeld,false,'orientation must not force optical aim');
 }
 c.dispose();
});
test('unarmed backward travel uses forward gait; equipped backward and strafe use matching clips',()=>{
 for(const [equipped,input,clip] of [[false,{moveY:-1},'walk'],[true,{moveY:-1},'walkBack'],[true,{moveX:1},'strafeRight']]){
  const {c}=controller();c.setEquipmentFacing(equipped);
  for(let i=0;i<120;i++)c.update(1/60,input);
  assert.equal(c.snapshot().clip,clip);c.dispose();
 }
});
test('blocked movement stops the gait rather than running into a wall in place',()=>{
 const {c}=controller([{kind:'box',x:0,z:2,y:0,h:3,halfW:3,halfD:.3}]);
 for(let i=0;i<120;i++)c.update(1/60,{moveY:1});
 assert.ok(c.state.speed<.01);assert.equal(c.snapshot().clip,'idle');c.dispose();
});
test('full-map reveal uses living logical positions, fades in final second and expires at 3 seconds',()=>{
 let now=0;
 const system=createEnemySystem({THREE,scene:new THREE.Scene(),player:{position:{x:0,y:0,z:0}},world:{isAreaReady:()=>false},now:()=>now});
 const checkpoint=system.saveState();system.dispose();
 const selected=checkpoint.records.find(r=>r.type==='runner');selected.x+=3;selected.z+=2;
 const dead=checkpoint.records.find(r=>r.type==='armored');dead.health=0;
 const restored=createEnemySystem({THREE,scene:new THREE.Scene(),initialState:checkpoint,now:()=>now});
 const scan=restored.beginMapScan({x:0,z:0});
 assert.ok(scan.points.length<=12);assert.ok(!scan.points.some(p=>p.id===dead.id));
 assert.ok(scan.points.some(p=>p.id===selected.id&&p.x===selected.x&&p.z===selected.z));
 now=1.1;assert.ok(restored.mapState().detected.filter(m=>m.scan).every(m=>m.alpha===1));
 now=2.5;const state=restored.mapState();assert.ok(state.detected.filter(m=>m.scan).every(m=>Math.abs(m.alpha-.5)<1e-9));
 assert.ok(scanDotPositions(state).every(m=>m.alpha===.5));
 const bossesBefore=state.bosses;
 now=3;assert.equal(restored.mapState().scan.active,false);assert.equal(restored.mapState().detected.length,0);
 assert.deepEqual(restored.mapState().bosses,bossesBefore);restored.dispose();
});
test('full-map scan does not draw on minimap, and red overlay respects fade opacity',()=>{
 let arcs=0;const alphas=[];
 const ctx={globalAlpha:1,save(){},restore(){},beginPath(){},arc(){arcs++;alphas.push(this.globalAlpha);},fill(){},stroke(){}};
 const state={scan:{active:true,progress:1},detected:[{id:'scan',x:4,z:5,scan:true,alpha:.25}]};
 drawEncounterMarkers(ctx,(x,z)=>({x,y:z}),state,{mini:true});assert.equal(arcs,0);
 drawMapScan(ctx,(x,z)=>({x,y:z}),1,state);assert.equal(arcs,3);assert.ok(alphas.every(v=>v===.25));
});
test('collision broad phase encloses rotated box corners without enlarging narrow phase',()=>{
 const box={kind:'box',x:0,z:0,halfW:5,halfD:5,yaw:Math.PI/4};
 const point={x:6.9,z:0};
 assert.ok(Math.hypot(point.x,point.z)>5,'old max-axis bound would reject it');
 assert.ok(Math.hypot(point.x,point.z)<solidQueryRadius(box));
 assert.equal(overlapsSolid(box,point.x,point.z,.1),true);
 assert.equal(solidQueryRadius({r:2}),2);
});
class Element extends EventTarget{
 hidden=true;innerHTML='';textContent='';id='';nodes=new Map();
 appendChild(child){this.child=child;}remove(){}focus(){}setAttribute(){}
 querySelector(s){if(!this.nodes.has(s))this.nodes.set(s,new Element());return this.nodes.get(s);}
 querySelectorAll(){return [];}
}
test('same journal panel opens on lobby root at requested tab, no in-game access button',()=>{
 const root=new Element();root.id='survivor-base';const doc=new Element();doc.createElement=()=>new Element();doc.activeElement=new Element();
 const profile={survivorSave:{version:2,journal:freshJournal(),achievements:{},checkpoint:null}};
 let flushes=0;const ui=createJournalUi({doc,root,progression:{profile},allowed:()=>true,flush:()=>++flushes,io:()=>null});
 ui.show('achievements');assert.equal(ui.open,true);assert.match(root.child.querySelector('.journal-content').innerHTML,/0 \/ 25 complete/);
 assert.doesNotMatch(root.child.innerHTML,/class="journal-access"/);
 assert.match(root.child.innerHTML,/survivor-base-journal-title/);
 ui.close();ui.show('journal');assert.match(root.child.querySelector('.journal-content').innerHTML,/ACTIVE TIME/);
 assert.equal(flushes,2);ui.dispose();assert.equal(ui.open,false);
});
test('lobby entry wiring and touch listener disposal remain connected to existing owners',()=>{
 const main=readFileSync('src/main.js','utf8'),play=readFileSync('src/survival/player/play-mode.js','utf8');
 assert.match(main,/action==='journal'\)openLobbyJournal\('journal'\)/);
 assert.match(main,/action==='trophies'\)openLobbyJournal\('achievements'\)/);
 assert.match(play,/signal:preparationAbort.signal/);
 assert.match(play,/disposed=true;preparationAbort.abort\(\)/);
});
