import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createGuestStore,GUEST_PROFILE_KEY} from '../src/player/guest-profile.js';
import {applySurvivorAction} from '../src/survival/progression/progression-state.js';
import {createSurvivorProgression} from '../src/survival/progression/progression-client.js';
import {ACHIEVEMENTS} from '../src/survival/journal/achievement-config.js';
import {REGION_IDS,registerJournalActivity} from '../src/survival/journal/journal-state.js';
import {validateCheckpoint} from '../src/survival/persistence/save-schema.js';
import {createSurvivorAutosave} from '../src/survival/persistence/autosave.js';
import {createLocalProfileAdapter} from '../src/survival/persistence/storage-adapter.js';
import {createRegionalInfection} from '../src/survival/infection/regional-infection.js';
import {createEnemySystem} from '../src/survival/enemies/enemy-system.js';
import {ENEMY_TYPES} from '../src/survival/enemies/enemy-config.js';
import {createPlayerHealth} from '../src/player/health.js';
const uuid='12345678-1234-4234-9234-123456789abc';
function fixture(){const map=new Map();let fail=false,events=0;const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>{if(fail&&k===GUEST_PROFILE_KEY)throw Error('Quota');map.set(k,v);}};
 const store=createGuestStore({getStorage:()=>storage,randomUUID:()=>uuid,onChange:()=>events++});store.save('WinterQA');
 return {store,map,storage,set fail(v){fail=v;},get events(){return events;}};}
const resume=p=>applySurvivorAction(p,{kind:'resume',session:'stable'}).profile;
const action=(p,a)=>applySurvivorAction(p,{session:p.survivorProgress.session.id,...a});
function world({infection=createRegionalInfection(),initialState=null,onEvent=()=>{}}={}){
 const scene=new THREE.Scene(),shapes=[],player={position:{x:-60,y:4.1,z:1110},state:{dead:false}};
 const assets={instantiate(id){const c=ENEMY_TYPES[id.slice(6)];return Promise.resolve({scene:new THREE.Group(),animations:Object.entries(c.clipMetadata).map(([name,m])=>new THREE.AnimationClip(name,m.duration,[new THREE.QuaternionKeyframeTrack('.quaternion',[0,m.duration],[0,0,0,1,0,0,0,1])])),dispose(){}});}};
 const system=createEnemySystem({THREE,scene,player,assets,infection,initialState,onEvent,
 world:{isAreaReady:()=>true,canMoveTo:()=>true,collidersNear:()=>shapes,addCollider:s=>shapes.push(s),removeCollider:s=>{const i=shapes.indexOf(s);if(i>=0)shapes.splice(i,1);}}});
 return {infection,system,player,async ready(){for(let i=0;i<4;i++){system.update(.016,true);await new Promise(r=>setImmediate(r));}},
  hit(id='town-runner-01',times=1){const e=system.snapshot().enemies.find(r=>r.id===id),a={x:e.position.x-1,y:e.position.y+ENEMY_TYPES[e.type].height*.5,z:e.position.z},b={...a,x:e.position.x+1};for(let i=0;i<times;i++)system.traceProjectile(a,b,'frost-viper');},
  checkpoint(){return {version:1,infection:infection.saveState(),encounters:system.saveState(),position:{x:-60,z:1110},health:82.5,inventory:{slots:[null,null],active:0,ammo:{version:1,reserve:10,claimed:{}}},healthBoxes:{version:1,claimed:{}}};},dispose(){system.dispose();}};
}
test('legacy migration preserves profile fields/balances and retained session receipts; new saves are versioned',()=>{
 const old={version:1,playerId:uuid,nickname:'WinterQA',accountType:'guest',createdAt:'2026-12-29T00:00:00.000Z',xp:17,gold:200,inventory:['legacy'],survivorProgress:{version:1,upgrades:{},earnedXp:0,visited:{town:true},activities:{},session:{id:'old-run',claims:{'defeat:town-runner-01':true,'clear:town-runner-03':true}}}};
 const before=JSON.stringify(old),p=resume(old);assert.equal(JSON.stringify(old),before);assert.equal(p.survivorSave.version,2);assert.equal(p.survivorProgress.session.id,'old-run');assert.deepEqual(p.inventory,['legacy']);assert.equal(p.survivorSave.journal.defeats,1);assert.equal(p.survivorSave.journal.clears,1);assert.equal(p.survivorSave.journal.regions.town,true);
 assert.equal(action(p,{kind:'reward',key:'defeat:town-runner-01',xp:24,gold:5}),null);
 assert.deepEqual(JSON.parse(JSON.stringify(p)),p);
});
test('25 meaningful achievements cover all categories and can never pay twice, including reload',()=>{
 assert.equal(ACHIEVEMENTS.length,25);assert.equal(new Set(ACHIEVEMENTS.map(a=>a.id)).size,25);assert.ok(!JSON.stringify(ACHIEVEMENTS).toLowerCase().includes('fishing'));
 const p=resume({level:6,gold:100,xp:0});p.survivorProgress.upgrades.health=1;Object.assign(p.survivorSave.journal,{regions:Object.fromEntries(REGION_IDS.map(id=>[id,true])),clears:10,regionClears:{town:10},defeats:111,enemies:{runner:89,wolf:10,armored:5,toxic:5,bear:1,king:1},bosses:{bear:1,king:1},seconds:3600,hoopsRuns:1,hoopsBaskets:10,hoopsScore:20,hoopsBest:20,launches:5});
 const r=action(p,{kind:'checkpoint'});assert.equal(Object.keys(r.profile.survivorSave.achievements).length,25);
 const next=resume(JSON.parse(JSON.stringify(r.profile)));assert.equal(next.gold,r.profile.gold);assert.equal(next.xp,r.profile.xp);assert.deepEqual(next.survivorSave.achievements,r.profile.survivorSave.achievements);
});
test('journal validates actual event payloads and duplicate receipt guards',()=>{
 let p=resume({});for(const [key,event] of [['visit:lake',{kind:'visit',region:'lake'}],['wolf:1',{kind:'defeat',type:'wolf'}],['bear:1',{kind:'encounter',type:'bear'}]]){const r=action(p,{kind:'journal',key,event});assert.ok(r);p=r.profile;assert.equal(action(p,{kind:'journal',key,event}),null);}
 assert.equal(p.survivorSave.journal.regions.lake,true);assert.equal(p.survivorSave.journal.enemies.wolf,1);assert.equal(p.survivorSave.journal.bosses.bear,1);
 assert.equal(action(p,{kind:'journal',key:'fake',event:{kind:'hoops',court:'unknown',baskets:999,score:0}}),null);
});
test('a real enemy death saves encounter HP, journal, achievements and economy together; reload does not revive/reward it',async()=>{
 const f=fixture();const client=createSurvivorProgression({persistent:true,request:a=>f.store.survivorProgress(a),session:'first'});
 const w=world({onEvent:e=>client.enemy(e,w.infection)});client.setCheckpointProvider(()=>({checkpoint:w.checkpoint(),seconds:0}));await w.ready();
 w.hit();client.checkpoint();assert.equal(f.store.load().survivorSave.checkpoint.encounters.records.find(r=>r.id==='town-runner-01').health,40);
 w.hit(undefined,2);const saved=f.store.load();assert.equal(saved.survivorSave.journal.defeats,1);assert.ok(saved.survivorSave.achievements['first-defeat']);assert.equal(saved.survivorSave.checkpoint.encounters.records.find(r=>r.id==='town-runner-01').health,0);
 const reloaded=createSurvivorProgression({persistent:true,request:a=>f.store.survivorProgress(a),session:'reload'});assert.equal(reloaded.profile.survivorProgress.session.id,'first');
 const restored=world({infection:createRegionalInfection({initialState:saved.survivorSave.checkpoint.infection}),initialState:saved.survivorSave.checkpoint.encounters,onEvent:e=>reloaded.enemy(e,restored.infection)});await restored.ready();assert.equal(restored.system.snapshot().enemies.find(r=>r.id==='town-runner-01').health,0);
 const before=JSON.stringify(f.store.load());reloaded.enemy({kind:'death',id:'town-runner-01',type:'runner',region:'town'},restored.infection);assert.equal(JSON.stringify(f.store.load()),before);
 restored.dispose();w.dispose();client.dispose();reloaded.dispose();
});
test('regional grace, infection, boss recovery, generation and logical time survive a JSON round trip without offline catch-up',()=>{
 const w=world();w.infection.defeat('peaks',0,'king');const c=w.checkpoint();validateCheckpoint(c);
 const restored=createRegionalInfection({initialState:JSON.parse(JSON.stringify(c.infection))});assert.equal(restored.now(),w.infection.now());assert.equal(restored.snapshot().regions.find(r=>r.id==='peaks').bossReadyAt,1200);assert.equal(restored.snapshot().regions.find(r=>r.id==='peaks').graceRemaining,300);
 restored.update(1,{x:0,z:1125});assert.equal(restored.snapshot().regions.find(r=>r.id==='peaks').graceRemaining,299);assert.equal(restored.bossAvailable('peaks'),false);w.dispose();
});
test('checkpoint validation rejects bad regions, out-of-world enemies, invalid inventory and future save versions',()=>{
 const w=world(),c=w.checkpoint();for(const mutate of [x=>x.encounters.records[0].x=99999,x=>x.infection.regions[0].infection=100,x=>x.inventory.slots[0]={id:'made-up',energy:20},x=>x.encounters.records.push(x.encounters.records[0])]){const copy=structuredClone(c);mutate(copy);assert.throws(()=>validateCheckpoint(copy));}
 const p=resume({});p.survivorSave.version=99;assert.throws(()=>resume(p));w.dispose();
});
test('FrostLaunch and FrostHoops record every completion, deduplicate run IDs, and use cooldowns rather than daily resets',()=>{
 let p=resume({});const play=(key,event,time)=>{const r=action(p,{kind:'activity',key,event,time});if(r)p=r.profile;return r;};
 assert.equal(play('h0',{kind:'hoops',court:'hoops-b01',baskets:0,score:0},1000).xp,0);
 assert.equal(play('h1',{kind:'hoops',court:'hoops-b01',baskets:2,score:4},1000).xp,6);
 assert.equal(play('h1',{kind:'hoops',court:'hoops-b01',baskets:2,score:4},1000000),null);
 assert.equal(play('h2',{kind:'hoops',court:'hoops-b01',baskets:3,score:6},2000).xp,0);
 assert.equal(play('h3',{kind:'hoops',court:'hoops-b01',baskets:2,score:4},181000).xp,6);
 play('l1',{kind:'launch',station:'frost-b01'},1000);assert.equal(play('l2',{kind:'launch',station:'frost-b01'},2000).xp,0);
 assert.equal(p.survivorSave.journal.hoopsRuns,4);assert.equal(p.survivorSave.journal.hoopsBaskets,7);assert.equal(p.survivorSave.journal.launches,2);
});
test('guest store routes completed zero-basket games into journal and retains all score totals',()=>{
 const f=fixture();f.store.survivorProgress({kind:'resume',session:'s'});
 const r=f.store.awardHoops({courtId:'hoops-b01',baskets:0,score:0,runId:'empty-run'});assert.equal(r.profile.survivorSave.journal.hoopsRuns,1);assert.equal(r.xp,0);
 assert.equal(f.store.awardHoops({courtId:'hoops-b01',baskets:0,score:0,runId:'empty-run'}),null);
});
test('rolling backup recovery quarantines corrupt bytes and preserves last valid state; invalid imports never replace data',()=>{
 const f=fixture();f.store.survivorProgress({kind:'resume',session:'s'});f.store.survivorProgress({kind:'journal',session:'s',key:'visit:b01',event:{kind:'visit',region:'b01'}});
 const backup=f.map.get(`${GUEST_PROFILE_KEY}.backup`);f.map.set(GUEST_PROFILE_KEY,'broken JSON');const recovered=f.store.load();assert.equal(JSON.stringify(recovered),backup);assert.equal(f.map.get(`${GUEST_PROFILE_KEY}.corrupt`),'broken JSON');assert.match(f.store.recovery(),/Recovered/);
 const before=f.map.get(GUEST_PROFILE_KEY);assert.throws(()=>f.store.importSave('{bad'));assert.equal(f.map.get(GUEST_PROFILE_KEY),before);
 const exported=f.store.exportSave();f.store.importSave(exported);assert.equal(f.store.load().playerId,uuid);
});
test('save failures are atomic and retain pending time; successful import also repairs a corrupt primary',()=>{
 const f=fixture();f.store.survivorProgress({kind:'resume',session:'s'});const before=f.map.get(GUEST_PROFILE_KEY),events=f.events;f.fail=true;
 assert.throws(()=>f.store.survivorProgress({kind:'journal',session:'s',key:'v',event:{kind:'visit',region:'lake'}}));assert.equal(f.map.get(GUEST_PROFILE_KEY),before);assert.equal(f.events,events);
 f.fail=false;const raw=f.store.exportSave();f.map.set(GUEST_PROFILE_KEY,'corrupt');f.store.importSave(raw);assert.equal(f.store.load().playerId,uuid);assert.equal(f.map.get(`${GUEST_PROFILE_KEY}.corrupt`),'corrupt');
});
test('autosaving is debounced, counts active time, acknowledges only successful saves and cleans up timers',async()=>{
 let saves=0;let auto;auto=createSurvivorAutosave({delay:5,maxWait:20,save:()=>{saves++;auto.ack(auto.peek());return {};}});
 for(let i=0;i<60;i++)auto.tick(1/60);assert.equal(saves,0);assert.ok(auto.peek()>.99);auto.mark();auto.mark();auto.mark();await new Promise(r=>setTimeout(r,12));assert.equal(saves,1);assert.equal(auto.peek(),0);auto.dispose(false);
 const failure=createSurvivorAutosave({save:()=>null});failure.tick(1);assert.equal(failure.flush(),false);assert.equal(failure.peek(),1);failure.dispose(false);
});
test('health restarts at saved fractional HP without creating another pool or clearing max-health upgrades',()=>{
 const h=createPlayerHealth({max:130,initial:72.25});assert.equal(h.current(),72.25);h.damage(200);assert.equal(h.isDead(),true);h.reset();assert.equal(h.current(),130);
});
test('future activities have a validation/reducer seam; unsupported events cannot invent stats',()=>{
 let p=resume({});assert.equal(action(p,{kind:'journal',key:'a',event:{kind:'future-test'}}),null);
 const off=registerJournalActivity('future-test',{validate:e=>e.completed===true,apply:j=>{j.futureCompleted=(j.futureCompleted||0)+1;}});
 p=action(p,{kind:'journal',key:'a',event:{kind:'future-test',completed:true}}).profile;assert.equal(p.survivorSave.journal.futureCompleted,1);off();
});
test('asynchronous storage port supports a future remote adapter with optimistic revisions, without login',async()=>{
 const f=fixture(),adapter=createLocalProfileAdapter({storage:f.storage});assert.equal(await adapter.read(uuid),null);
 const saved=await adapter.write(uuid,{profile:f.store.load()},0);assert.equal(saved.revision,1);await assert.rejects(()=>adapter.write(uuid,{profile:f.store.load()},0),/conflict/);assert.equal((await adapter.read(uuid)).profile.playerId,uuid);
});
