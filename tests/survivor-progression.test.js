import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {applySurvivorAction,survivorBalance} from '../src/survival/progression/progression-state.js';
import {UPGRADES,xpRequired,progressionStats} from '../src/survival/progression/progression-config.js';
import {createSurvivorProgression} from '../src/survival/progression/progression-client.js';
import {createGuestStore} from '../src/player/guest-profile.js';
import {createPlayerHealth} from '../src/player/health.js';
import {readHeaderProfile} from '../src/ui/lobby-header.js';
import {createPlayer} from '../src/survival/player/lofi-character.js';
import {createVehicleBody} from '../src/survival/vehicle/vehicle-body.js';
import {DEFENDER} from '../src/survival/vehicle/vehicle-config.js';
import {mountSurvivalProgression} from '../src/ui/survival-progression.js';
const begin=p=>applySurvivorAction({economyVersion:2,...p},{kind:'begin',session:'s'}).profile;
const reward=(p,key,xp=24,gold=5,extra={})=>applySurvivorAction(p,{kind:'reward',session:'s',key,xp,gold,...extra});
test('HUD shows exact XP thresholds and gives a bounded level-up announcement after an earned level',()=>{
 const node=()=>({textContent:'',hidden:true,classList:{add(){},remove(){}},setAttribute(){},animate(){},querySelector(){return this;}}),nodes=new Map();
 const root={classList:{contains:()=>true},querySelector:key=>{if(!nodes.has(key))nodes.set(key,node());return nodes.get(key);}};
 const hud=mountSurvivalProgression(root);hud.update(begin({xp:190,gold:5}));assert.equal(nodes.get('#survival-level-up').hidden,true);
 const p=reward(begin({xp:190,gold:5}),'test',40,0).profile;hud.update(p);
 assert.equal(nodes.get('#survival-level').textContent,'LEVEL 02');assert.equal(nodes.get('#survival-xp-progress').max,325);assert.equal(nodes.get('#survival-xp-progress').value,30);
 assert.equal(nodes.get('#survival-level-up').hidden,false);hud.dispose();assert.equal(nodes.get('#survival-level-up').hidden,true);
});
test('legacy flat/nested schemas retain LG, identity, unknown data and XP across the progressive migration',()=>{
 for(const nested of [false,true]){
  const old=nested?{progress:{xp:900,level:2,gold:333,xpRequired:1000},inventory:['viper']}:{xp:900,level:2,lg:333,xpToNextLevel:1000,inventory:['viper']};
  const saved=JSON.stringify(old),p=applySurvivorAction(old,{kind:'begin',session:'s'}).profile,view=readHeaderProfile(p);
  assert.equal(JSON.stringify(old),saved);assert.equal(view.gold,3330);assert.deepEqual(p.inventory,['viper']);
  assert.equal(view.level,4);assert.equal(view.xp,75);assert.equal(view.xpRequired,725);
  assert.equal(view.xp+xpRequired(2)+xpRequired(3),900,'all legacy unspent XP carried');
  assert.deepEqual(JSON.parse(JSON.stringify(p)),p);
 }
 const nullable=begin({lofiGold:null,gold:250,xp:null,progress:{xp:210}});assert.equal(readHeaderProfile(nullable).gold,250);assert.equal(readHeaderProfile(nullable).xp,10);assert.equal(nullable.lofiGold,null);
 assert.deepEqual([1,2,3,4,5].map(xpRequired),[200,325,500,725,1000]);
});
test('reward claims are atomic, duplicate-safe and session scoped; visits cannot be farmed across sessions',()=>{
 let p=begin({xp:190,lofiGold:10});const r=reward(p,'enemy-1',40,5);p=r.profile;
 assert.deepEqual([p.level,p.xp,p.lofiGold],[2,30,15]);assert.equal(reward(p,'enemy-1'),null);
 p=reward(p,'visit:forest',15,3,{visit:'forest'}).profile;
 const fresh=applySurvivorAction(p,{kind:'begin',session:'next'}).profile;
 assert.equal(applySurvivorAction(fresh,{kind:'reward',session:'s',key:'stale',xp:20,gold:3}),null);
 assert.equal(applySurvivorAction(fresh,{kind:'reward',session:'next',key:'visit-again',visit:'forest',xp:15,gold:3}),null);
 assert.ok(applySurvivorAction(fresh,{kind:'reward',session:'next',key:'enemy-1',xp:24,gold:5}));
});
test('all prices, unlocks and maximum ranks are enforced; insufficient LG/stale clicks never spend',()=>{
 let p=begin({level:10,xp:7,gold:100000,inventory:{kept:1}});
 for(const [id,c] of Object.entries(UPGRADES))for(let rank=0;rank<c.prices.length;rank++){
  const before=survivorBalance(p),result=applySurvivorAction(p,{kind:'purchase',id,expected:rank});assert.ok(result);
  p=result.profile;assert.equal(survivorBalance(p),before-c.prices[rank]);
  assert.equal(applySurvivorAction(p,{kind:'purchase',id,expected:rank}),null);
 }
 assert.deepEqual(progressionStats(p),{maxHealth:130,movement:1.08,damage:1.15,capacity:1.4,braking:1.12});
 assert.deepEqual(p.inventory,{kept:1});assert.equal(p.xp,7);
 for(const id of Object.keys(UPGRADES))assert.equal(applySurvivorAction(p,{kind:'purchase',id,expected:p.survivorProgress.upgrades[id]}),null);
 const poor=begin({gold:59});assert.equal(applySurvivorAction(poor,{kind:'purchase',id:'health',expected:0}),null);assert.equal(poor.gold,59);
 assert.equal(applySurvivorAction(begin({gold:1000}),{kind:'purchase',id:'effectiveness',expected:0}),null,'level gate');
});
test('successful launcher rewards have a per-station 180-second cooldown and duplicate guard',()=>{
 let p=begin({});p=reward(p,'flight1',20,3,{activity:'launch:b01',time:1000}).profile;
 assert.equal(reward(p,'flight1',20,3,{activity:'launch:b01',time:999999}),null);
 assert.equal(reward(p,'flight2',20,3,{activity:'launch:b01',time:180999}),null);
 assert.ok(reward(p,'flight2',20,3,{activity:'launch:b01',time:181000}));
 assert.ok(reward(p,'other',20,3,{activity:'launch:town',time:1000}));
});
test('actual event adapter grants a boss encounter once, scales high-threat defeat and clearing, and rejects repeats',()=>{
 let p={xp:0,gold:0};const client=createSurvivorProgression({session:'s',request:a=>{const r=applySurvivorAction(p,a);if(r)p=r.profile;return r;}});
 let infection=95;const model={level:()=>infection};
 const detect={id:'peaks-king-01',type:'king',kind:'state',state:'detection'};
 client.enemy(detect,model);client.enemy(detect,model);assert.equal(p.xp,45);
 client.enemy({...detect,state:'death'},model);infection=0;
 const death={id:detect.id,type:'king',kind:'death',region:'peaks'};client.enemy(death,model);
 const after=JSON.stringify(p);client.enemy(death,model);assert.equal(JSON.stringify(p),after);
 assert.equal(p.survivorProgress.earnedXp,45+546+78);assert.equal(p.gold,1150);client.dispose();
});
test('invalid/corrupt balances and unsupported future states fail closed without touching input',()=>{
 for(const p of [{gold:-1},{xp:'broken'},{survivorProgress:{version:99}},{survivorProgress:{version:1,upgrades:{health:999}}}]){
  const before=JSON.stringify(p);assert.throws(()=>begin(p));assert.equal(JSON.stringify(p),before);
 }
 const p=begin({gold:10});assert.equal(reward(p,'nan',NaN,0),null);assert.equal(reward(p,'negative',0,-5),null);
});
function storeFixture(){let raw=null,fail=false,events=0;const storage={getItem:()=>raw,setItem:(_k,v)=>{if(fail)throw Error('disk');raw=v;}};
 const store=createGuestStore({getStorage:()=>storage,randomUUID:()=> '12345678-1234-4234-9234-123456789abc',now:()=> '2026-12-29T10:00:00.000Z',onChange:()=>events++});
 store.save('Survivor');return {store,get raw(){return raw;},set fail(v){fail=v;},get events(){return events;}};
}
test('existing guest store performs single-write reward/purchase transactions, preserving coin rewards and failure safety',()=>{
 const f=storeFixture();f.store.survivorProgress({kind:'begin',session:'s'});
 f.store.survivorProgress({kind:'reward',session:'s',key:'earned',xp:300,gold:1000});
 const before=f.raw,events=f.events;f.fail=true;
 assert.throws(()=>f.store.survivorProgress({kind:'purchase',id:'health',expected:0}));assert.equal(f.raw,before);assert.equal(f.events,events);
 f.fail=false;const buy=f.store.survivorProgress({kind:'purchase',id:'health',expected:0});assert.equal(buy.profile.lofiGold,400);
 assert.equal(f.store.survivorProgress({kind:'purchase',id:'health',expected:0}),null);
 assert.equal(f.store.load().survivorProgress.upgrades.health,1);
});
test('existing basketball reward amounts and run limits remain, while initialized Survivor profiles use the new curve',()=>{
 const f=storeFixture();f.store.survivorProgress({kind:'begin',session:'s'});
 f.store.survivorProgress({kind:'reward',session:'s',key:'pre',xp:190,gold:10});
 const request={courtId:'hoops-b01',baskets:10,score:20,runId:'run1'};
 const r=f.store.awardHoops(request);assert.deepEqual([r.xp,r.gold],[30,50]);assert.deepEqual([r.profile.level,r.profile.xp],[2,20]);
 assert.equal(f.store.awardHoops(request).duplicate,true);
 f.store.awardHoops({...request,runId:'run2'});f.store.awardHoops({...request,runId:'run3'});
 assert.equal(f.store.awardHoops({...request,runId:'run4'}).xp,0);
});
test('upgraded max HP remains one pool, never revives on purchase, and resets to upgraded maximum at respawn',()=>{
 const h=createPlayerHealth();h.damage(40);h.setMax(130);assert.equal(h.current(),60);h.regen(1);assert.equal(h.current(),65);
 h.damage(200);assert.ok(h.isDead());h.setMax(120);assert.ok(h.isDead());h.reset();assert.equal(h.current(),120);
 assert.equal(h.setMax(999),false);assert.equal(h.max(),120);
});
test('real walking controller applies only bounded movement upgrades; base behavior remains unchanged',()=>{
 const make=scale=>{const object=new THREE.Group();const c=createPlayer({THREE,scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),groundHeight:()=>0,movementScale:()=>scale,
  character:{scene:object,animations:[],mixer:new THREE.AnimationMixer(object)}});c.spawn(0,0);return c;};
 const a=make(1),b=make(1.08),c=make(999);
 for(let i=0;i<120;i++)for(const p of [a,b,c])p.update(1/60,{moveY:1});
 assert.ok(b.state.speed>a.state.speed);assert.ok(b.state.speed<=a.state.speed*1.081);assert.ok(Math.abs(c.state.speed-b.state.speed)<1e-8);
 for(const p of [a,b,c])p.dispose();
});
test('real vehicle body upgrades braking only, with unchanged forward speed limits',()=>{
 const make=scale=>{const body=createVehicleBody({THREE,type:DEFENDER,mesh:null,surfaceY:()=>0,collidersNear:()=>[],brakingScale:()=>scale});body.place(0,0,0);return body;};
 const a=make(1),b=make(1.12);for(let i=0;i<90;i++)for(const p of [a,b])p.update(1/60,{throttle:1});
 assert.equal(a.state.speed,b.state.speed);
 for(let i=0;i<6;i++)for(const p of [a,b])p.update(1/60,{brake:1});assert.ok(b.state.speed<a.state.speed);
 a.dispose();b.dispose();
});
