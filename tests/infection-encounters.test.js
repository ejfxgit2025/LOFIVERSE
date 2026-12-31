import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createRegionalInfection} from '../src/survival/infection/regional-infection.js';
import {INFECTION_REGIONS} from '../src/survival/infection/infection-config.js';
import {createEnemySystem} from '../src/survival/enemies/enemy-system.js';
import {ENEMY_TYPES,ENEMY_SPAWNS,enemySafeAt,enemyRegionContains,ENEMY_REGIONS} from '../src/survival/enemies/enemy-config.js';
import {surfaceHeightAt} from '../src/survival/world/terrain.js';
const flush=()=>new Promise(r=>setImmediate(r));
function fixture({settings={},mobile=false}={}){
 const scene=new THREE.Scene(),shapes=[],events=[],loads=[];let ready=true,blocked=false,markerTime=0;
 const player={position:{x:0,y:4.1,z:1125},state:{dead:false}};
 const infection=createRegionalInfection({settings});
 const world={isAreaReady:()=>ready,canMoveTo:()=>ready,
  collidersNear:()=>blocked?[...shapes,{x:player.position.x,z:player.position.z,r:1000,y:-100,h:1000,standable:true}]:shapes,
  addCollider:s=>shapes.push(s),removeCollider:s=>{const i=shapes.indexOf(s);if(i>=0)shapes.splice(i,1);}};
 const assets={instantiate(id){loads.push(id);const c=ENEMY_TYPES[id.slice(6)],root=new THREE.Group();return Promise.resolve({scene:root,
  animations:Object.entries(c.clipMetadata).map(([name,m])=>new THREE.AnimationClip(name,m.duration,[new THREE.QuaternionKeyframeTrack('.quaternion',[0,m.duration],[0,0,0,1,0,0,0,1])])),dispose(){}});}};
 const system=createEnemySystem({THREE,scene,world,player,assets,infection,mobile,now:()=>markerTime,onEvent:e=>events.push(e)});
 const tick=async(seconds=1)=>{for(let i=0;i<seconds;i++){infection.update(1,player.position);system.update(.05,true);await flush();system.update(.05,true);await flush();}};
 const move=(x,z)=>Object.assign(player.position,{x,z,y:surfaceHeightAt(x,z,mobile?16:32)});
 const kill=async id=>{
  let e=system.snapshot().enemies.find(r=>r.id===id);move(e.position.x-4,e.position.z-4);
  for(let i=0;i<5;i++){system.update(.016);await flush();}
  e=system.snapshot().enemies.find(r=>r.id===id);assert.ok(e.active,`${id} active before test damage`);
  const h=ENEMY_TYPES[e.type].height;
  const a={x:e.position.x-1,y:e.position.y+h*.5,z:e.position.z},b={x:e.position.x+1,y:a.y,z:e.position.z};
  for(let i=0;i<Math.ceil(e.health/40);i++)system.traceProjectile(a,b,'frost-havoc');
  assert.equal(system.snapshot().enemies.find(r=>r.id===id).state,'death');
 };
 return {system,infection,player,scene,shapes,loads,events,tick,move,kill,setReady:v=>ready=v,setBlocked:v=>blocked=v,setMarkerTime:v=>markerTime=v};
}
const living=f=>f.system.snapshot().enemies.filter(e=>e.state!=='death'&&!e.removed);
test('equipment effectiveness scales actual projectile hits only and clamps at the Phase 4 cap',async()=>{
 const f=fixture();f.move(-60,1110);await f.tick();const e=f.system.snapshot().enemies.find(e=>e.id==='town-runner-01');
 const a={x:e.position.x-1,y:e.position.y+ENEMY_TYPES.runner.height*.5,z:e.position.z},b={...a,x:e.position.x+1};
 assert.ok(f.system.traceProjectile(a,b,'frost-viper',1.15));assert.ok(Math.abs(f.system.snapshot().enemies.find(r=>r.id===e.id).health-37)<1e-8);
 assert.ok(f.system.traceProjectile(a,b,'frost-viper',999));assert.ok(Math.abs(f.system.snapshot().enemies.find(r=>r.id===e.id).health-14)<1e-8);f.system.dispose();
});
test('original ten encounters and balance are retained; infection begins with exact logical remaining counts',()=>{
 const f=fixture();assert.equal(f.loads.length,0);assert.equal(living(f).length,10);
 assert.deepEqual(f.system.snapshot().enemies.map(e=>[e.id,e.position.x,e.position.z]),ENEMY_SPAWNS.map(s=>[s.id,s.x,s.z]));
 for(const row of f.infection.snapshot().regions)assert.equal(row.remaining,ENEMY_SPAWNS.filter(s=>s.region===row.id).length);
 f.system.dispose();
});
test('new encounters wait for delay/readiness, reject obstacles including standable solids, and keep player clearance',async()=>{
 const f=fixture({settings:{spawnDelay:2,spawnInterval:1,retrySeconds:1}});f.move(1250,1250);f.setReady(false);
 await f.tick(5);assert.equal(living(f).length,10);assert.equal(f.loads.length,0);
 f.setReady(true);f.setBlocked(true);await f.tick(3);assert.equal(living(f).length,10);
 f.setBlocked(false);await f.tick(4);
 const added=living(f).filter(e=>e.id.includes('dynamic'));
 assert.ok(added.length>0);assert.ok(added.every(e=>e.id.startsWith('roadside-runner')));
 for(const e of added){assert.ok(Math.hypot(e.position.x-1250,e.position.z-1250)>=30);assert.ok(!enemySafeAt(e.position.x,e.position.z));assert.ok(enemyRegionContains(ENEMY_REGIONS.roadside,e.position.x,e.position.z,.38));}
 assert.ok(added.length<=2);f.system.dispose();
});
test('clearing town secures it immediately, prevents immediate respawn, and repopulates with varied IDs/sites after grace and away regrowth',async()=>{
 const f=fixture({settings:{spawnDelay:999,graceSeconds:3,respawnSeconds:2,returnInterval:1,returnPoints:25,spawnInterval:1,retrySeconds:1}});
 for(const id of ['town-runner-01','town-runner-02','town-runner-03'])await f.kill(id);
 assert.equal(f.infection.level('town'),0);assert.equal(f.infection.snapshot().regions.find(r=>r.id==='town').remaining,0);
 await f.tick(8);assert.equal(f.infection.level('town'),0);assert.ok(!living(f).some(e=>e.id.startsWith('town-')));
 f.move(1600,0);await f.tick(5);assert.ok(f.infection.level('town')>0);
 f.move(0,1125);await f.tick(4);
 const added=living(f).filter(e=>e.id.startsWith('town-'));assert.ok(added.length>0);
 assert.ok(added.every(e=>e.id.includes('dynamic')));assert.ok(added.every(e=>!ENEMY_SPAWNS.some(s=>s.x===e.position.x&&s.z===e.position.z)));
 assert.ok(f.events.some(e=>e.kind==='retired'));assert.equal(new Set(living(f).map(e=>e.id)).size,living(f).length);
 f.system.dispose();
});
test('regional/global alive limits and per-platform active limits hold; no duplicate bosses',async()=>{
 for(const mobile of [false,true]){
  const f=fixture({mobile,settings:{spawnDelay:1,spawnInterval:1,returnInterval:1,returnPoints:100,retrySeconds:1}});
  for(const id of ['town','forest','military','peaks','roadside','radio']){
   const r=INFECTION_REGIONS[id];f.move(r.x,r.z);await f.tick(8);
   assert.ok(living(f).length<=f.infection.config.maxAlive);
   const snap=f.system.snapshot();assert.ok(snap.enemies.filter(e=>e.active).length<=(mobile?4:6));
   assert.ok(living(f).filter(e=>e.type==='bear').length<=1);assert.ok(living(f).filter(e=>e.type==='king').length<=1);
   const regionLive=living(f).filter(e=>e.id.startsWith(`${id}-`));assert.ok(regionLive.length<=r.caps[2]);
  }
  f.system.dispose();
 }
});
test('desktop/mobile marker timers are event-only: nearby frames cannot refresh; new detection reveals again and death erases',async()=>{
 for(const mobile of [false,true]){
  const f=fixture({mobile});f.move(-40,1100);
  for(let i=0;i<8;i++){f.system.update(.02);await flush();}
  const id='town-runner-01',detected=()=>f.system.mapState().detected.find(e=>e.id===id);
  assert.equal(detected()?.alpha,1);
  for(let i=1;i<=200;i++){
   f.setMarkerTime(i*.02);f.system.update(.02);await flush();
   if(i===100)assert.equal(detected()?.alpha,1);
   if(i===125)assert.ok(Math.abs(detected().alpha-.5)<1e-8);
   if(i>=150)assert.equal(detected(),undefined,'stays hidden while nearby after the original deadline');
  }
  assert.equal(f.events.filter(e=>e.id===id&&e.kind==='state'&&e.state==='detection').length,1);
  let e=f.system.snapshot().enemies.find(e=>e.id===id);f.move(e.position.x+50,e.position.z);f.system.update(.02);await flush();
  e=f.system.snapshot().enemies.find(e=>e.id===id);f.move(e.position.x+20,e.position.z);f.system.update(.02);await flush();
  assert.equal(f.events.filter(e=>e.id===id&&e.kind==='state'&&e.state==='detection').length,2);
  assert.equal(detected()?.alpha,1,'a genuinely new detection event starts a fresh reveal');
  await f.kill(id);assert.equal(detected(),undefined);
  assert.deepEqual(f.system.mapState().bosses.map(b=>b.type).sort(),['bear','king']);f.system.dispose();
 }
});
test('detection markers last three seconds, fade, survive map suspension and vanish on defeat; boss homes stay separate',async()=>{
 const f=fixture();f.move(-60,1096);
 for(let i=0;i<5;i++){f.system.update(.05);await flush();}
 let marker=f.system.mapState().detected.find(e=>e.id==='town-runner-01');assert.ok(marker);assert.equal(marker.alpha,1);
 const actual=f.system.snapshot().enemies.find(e=>e.id===marker.id).position;assert.equal(marker.x,actual.x);assert.equal(marker.z,actual.z);
 f.system.suspend();assert.ok(f.system.mapState().detected.some(e=>e.id===marker.id));
 f.setMarkerTime(2.5);marker=f.system.mapState().detected.find(e=>e.id===marker.id);assert.equal(marker.alpha,.5);
 f.setMarkerTime(3.01);assert.equal(f.system.mapState().detected.length,0);
 f.setMarkerTime(0);await f.kill('town-runner-01');assert.ok(!f.system.mapState().detected.some(e=>e.id==='town-runner-01'));
 assert.deepEqual(f.system.mapState().bosses.map(b=>b.type).sort(),['bear','king']);f.system.dispose();
});
