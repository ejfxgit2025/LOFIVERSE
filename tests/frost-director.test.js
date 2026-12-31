import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {recoveryEncounter,encounterKey,encounterAllowedType} from '../src/survival/infection/frost-director.js';
import {INFECTION_REGIONS} from '../src/survival/infection/infection-config.js';
import {createRegionalInfection} from '../src/survival/infection/regional-infection.js';
import {createEnemySystem} from '../src/survival/enemies/enemy-system.js';
import {ENEMY_TYPES,enemySafeAt} from '../src/survival/enemies/enemy-config.js';
import {validateCheckpoint} from '../src/survival/persistence/save-schema.js';
const away={x:1600,z:0};
const advance=(s,n,p=away)=>{for(let i=0;i<n;i++)s.update(1,p);};
const options={graceSeconds:0,returnInterval:1,returnPoints:25,spawnDelay:0,spawnInterval:1,respawnSeconds:1,retrySeconds:1};
function recovering({level=1,random=null}={}){
 const s=createRegionalInfection({settings:options,playerLevel:()=>level,random});
 s.adoptEncounter('town',['runner','runner','runner']);s.defeat('town',0,'runner');return s;
}
test('weighted regional alternatives honor safe zones, caps and boss ownership at every level tier',()=>{
 for(const level of [1,4,5,9,10,19,20,1000])for(const region of Object.values(INFECTION_REGIONS)){
  const keys=new Set();let previous=[];
  for(let i=0;i<100;i++){
   const types=recoveryEncounter(region,level,previous,()=>i/100);
   assert.ok(types.length<=region.caps[2]);
   if(region.permanent){assert.deepEqual(types,[]);continue;}
   assert.ok(types.length>0);assert.ok(types.every(t=>encounterAllowedType(region.id,t)));
   assert.ok(!types.includes('bear')||region.id==='forest');assert.ok(!types.includes('king')||region.id==='peaks');
   assert.ok(types.filter(t=>t==='bear'||t==='king').length<=1);
   if(previous.length)assert.notEqual(encounterKey(types),encounterKey(previous));
   keys.add(encounterKey(types));previous=types;
  }
  if(!region.permanent)assert.ok(keys.size>=2,region.id);
 }
});
test('higher tiers bias toward variety/stronger groups without altering enemy health or damage',()=>{
 const before=JSON.stringify(ENEMY_TYPES),r=INFECTION_REGIONS.town;
 const sample=level=>Array.from({length:1000},(_,i)=>recoveryEncounter(r,level,[],()=>i/1000));
 const simple=sample(1),advanced=sample(20);
 const mixed=groups=>groups.filter(g=>new Set(g).size>1).length;
 assert.ok(mixed(advanced)>mixed(simple));assert.ok(simple.some(g=>g.length===2));assert.ok(advanced.some(g=>g.length===5));
 assert.equal(JSON.stringify(ENEMY_TYPES),before);
});
test('only complete away recovery selects a roster; partial recovery and visits never reroll',()=>{
 let calls=0;const s=recovering({random:()=>{calls++;return .5;}});
 advance(s,3);assert.equal(s.level('town'),75);assert.equal(calls,0);assert.equal(s.canSpawn('town'),false);
 advance(s,4,INFECTION_REGIONS.town);assert.equal(calls,0);
 advance(s,1);assert.equal(s.level('town'),100);assert.equal(calls,1);assert.equal(s.canSpawn('town'),true);
 const roster=structuredClone(s.saveState().regions.find(r=>r.id==='town').encounter);
 advance(s,20,INFECTION_REGIONS.town);advance(s,20);
 assert.deepEqual(s.saveState().regions.find(r=>r.id==='town').encounter,roster);assert.equal(calls,1);
});
test('saved recovery boundaries are deterministic and saved selected rosters ignore level changes/reload',()=>{
 const s=recovering(),before=JSON.parse(JSON.stringify(s.saveState()));advance(s,4);
 const expected=s.saveState().regions.find(r=>r.id==='town').encounter;
 const replay=createRegionalInfection({settings:options,initialState:before});advance(replay,4);
 assert.deepEqual(replay.saveState().regions.find(r=>r.id==='town').encounter,expected);
 const resumed=createRegionalInfection({settings:options,initialState:JSON.parse(JSON.stringify(s.saveState())),playerLevel:()=>99,random:()=>{throw Error('reload reroll');}});
 advance(resumed,30,INFECTION_REGIONS.town);assert.deepEqual(resumed.saveState().regions.find(r=>r.id==='town').encounter,expected);
});
test('boss deployment still waits for infection threshold and original recovery clock',()=>{
 const s=createRegionalInfection({settings:{...options,bearRecovery:12,kingRecovery:20}});
 for(const [id,type] of [['forest','bear'],['peaks','king']]){s.adoptEncounter(id,[type]);s.defeat(id,0,type);}
 advance(s,4);assert.equal(s.bossAvailable('forest'),false);assert.equal(s.bossAvailable('peaks'),false);
 advance(s,8);assert.equal(s.bossAvailable('forest'),true);assert.equal(s.bossAvailable('peaks'),false);
 advance(s,8);assert.equal(s.bossAvailable('peaks'),true);
});
function fixture({infection=null,initialState=null,mobile=false,events=[]}={}){
 infection??=createRegionalInfection({settings:options});
 const player={position:{x:0,y:0,z:1125},state:{dead:false}},shapes=[];
 const assets={instantiate(id){const c=ENEMY_TYPES[id.slice(6)];return Promise.resolve({scene:new THREE.Group(),animations:Object.entries(c.clipMetadata).map(([name,m])=>new THREE.AnimationClip(name,m.duration,[new THREE.QuaternionKeyframeTrack('.quaternion',[0,m.duration],[0,0,0,1,0,0,0,1])])),dispose(){}});}};
 const system=createEnemySystem({THREE,scene:new THREE.Scene(),player,assets,infection,spawns:[],initialState,mobile,onEvent:e=>events.push(e),world:{isAreaReady:()=>true,canMoveTo:()=>true,collidersNear:()=>shapes,addCollider:s=>shapes.push(s),removeCollider:s=>{const i=shapes.indexOf(s);if(i>=0)shapes.splice(i,1);}}});
 const frames=async()=>{for(let i=0;i<8;i++){system.update(.016);await new Promise(r=>setImmediate(r));}};
 return {system,infection,player,events,frames,async tick(n=1){for(let i=0;i<n;i++){infection.update(1,player.position);await frames();}},
  async kill(id){const e=system.snapshot().enemies.find(r=>r.id===id);Object.assign(player.position,{x:e.position.x-4,z:e.position.z-4,y:e.position.y});await frames();const a={x:e.position.x-1,y:e.position.y+ENEMY_TYPES[e.type].height*.5,z:e.position.z},b={...a,x:e.position.x+1};for(let i=0;i<30;i++)system.traceProjectile(a,b,'frost-havoc');},
  checkpoint(){return {version:1,infection:infection.saveState(),encounters:system.saveState(),position:null,health:null,inventory:null};}};
}
test('pending roster survives a death/save/reload; no premature clear, refills, duplicate death or death-triggered reroll',async()=>{
 const s=createRegionalInfection({settings:options});s.adoptEncounter('town',['runner','toxic'],0);
 const f=fixture({infection:s});await f.tick();let roster=f.system.saveState().records.filter(r=>r.region==='town');
 assert.equal(roster.length,1);assert.equal(roster[0].type,'runner');await f.kill(roster[0].id);
 assert.equal(f.events.filter(e=>e.kind==='death').length,1);assert.ok(s.level('town')>0);assert.equal(s.pendingCount('town'),1);
 const saved=JSON.parse(JSON.stringify(f.checkpoint()));validateCheckpoint(saved);f.system.dispose();
 const restored=fixture({infection:createRegionalInfection({settings:options,initialState:saved.infection}),initialState:saved.encounters});
 restored.player.state.dead=true;await restored.tick(2);assert.equal(restored.infection.pendingCount('town'),1);
 restored.player.state.dead=false;await restored.tick(3);
 const live=restored.system.saveState().records.filter(r=>r.region==='town'&&r.health>0);assert.equal(live.length,1);assert.equal(live[0].type,'toxic');
 await restored.kill(live[0].id);assert.equal(restored.infection.level('town'),0);await restored.tick(10);
 assert.equal(restored.system.saveState().records.filter(r=>r.region==='town'&&r.health>0).length,0);
 assert.equal(restored.events.filter(e=>e.kind==='death').length,1);validateCheckpoint(restored.checkpoint());restored.system.dispose();
});
test('regional/global and mobile active limits remain intact with a full recovered roster; safe zones never deploy',async()=>{
 for(const mobile of [false,true]){
  const s=recovering({level:20,random:()=>.999});advance(s,4);const f=fixture({infection:s,mobile});
  await f.tick(15);const records=f.system.saveState().records;
  assert.equal(records.filter(r=>r.region==='town').length,5);assert.ok(records.length<=s.config.maxAlive);
  assert.ok(f.system.snapshot().enemies.filter(e=>e.active).length<=(mobile?4:6));assert.ok(records.every(r=>!enemySafeAt(r.x,r.z)));
  const sequence=f.system.saveState().sequence;
  for(const id of ['b01','lake']){Object.assign(f.player.position,INFECTION_REGIONS[id]);await f.tick(5);assert.equal(f.system.saveState().sequence,sequence);assert.equal(s.level(id),0);}
  f.system.dispose();
 }
});
test('optional director data accepts old checkpoints but rejects invalid new quotas, cursors and boss regions',()=>{
 const f=fixture(),c=f.checkpoint();validateCheckpoint(c);
 for(const mutate of [x=>x.infection.regions.find(r=>r.id==='town').encounter={types:['king'],deployed:0,recovering:false},x=>x.infection.regions.find(r=>r.id==='town').encounter={types:['runner'],deployed:2,recovering:false},x=>x.infection.regions.find(r=>r.id==='b01').encounter={types:['runner'],deployed:0,recovering:false}]){const copy=structuredClone(c);mutate(copy);assert.throws(()=>validateCheckpoint(copy));}
 for(const r of c.infection.regions)delete r.encounter;validateCheckpoint(c);f.system.dispose();
});
