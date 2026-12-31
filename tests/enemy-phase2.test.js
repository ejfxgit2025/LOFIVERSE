import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {ENEMY_TYPES,ENEMY_COUNTS,ENEMY_SPAWNS,ENEMY_REGIONS,enemyRegionContains,enemySafeAt} from '../src/survival/enemies/enemy-config.js';
import {createEnemyState,stepEnemy} from '../src/survival/enemies/enemy-engine.js';
import {createEnemyCombat} from '../src/survival/enemies/enemy-combat.js';
import {createEnemySystem} from '../src/survival/enemies/enemy-system.js';
import {createPlayerHealth} from '../src/player/health.js';
import {surfaceHeightAt as ground} from '../src/survival/world/terrain.js';
import {sceneryForCell} from '../src/survival/world/content.js';
import {nearbyCells} from '../src/survival/world/config.js';
import {shapeForProp,shapesForTree,overlapsSolid} from '../src/survival/world/collision.js';
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('bounded four-region deployment preserves town coordinates, all six types and single bosses',()=>{
  assert.deepEqual(ENEMY_SPAWNS.filter(s=>s.region==='town').map(s=>[s.x,s.z]),[[-60,1100],[0,1148],[60,1218]]);
  assert.equal(ENEMY_SPAWNS.length,10);
  const counts={};for(const s of ENEMY_SPAWNS){counts[s.type]=(counts[s.type]||0)+1;assert.ok(enemyRegionContains(ENEMY_REGIONS[s.region],s.x,s.z,ENEMY_TYPES[s.type].radius));}
  assert.deepEqual(counts,ENEMY_COUNTS);assert.equal(counts.bear,1);assert.equal(counts.king,1);
  for(const c of Object.values(ENEMY_TYPES)){
    assert.ok(c.health>0&&c.attackIntent>0&&c.attackCooldown>0&&c.detectRange>0);
    assert.ok(c.chaseSpeed<=c.clipMetadata[c.clips.chase].unitHeightSpeed*c.height*c.maxGaitRate+1e-6);
  }
  assert.ok(ENEMY_TYPES.runner.chaseSpeed>ENEMY_TYPES.toxic.chaseSpeed);
  assert.ok(ENEMY_TYPES.king.health>ENEMY_TYPES.bear.health&&ENEMY_TYPES.bear.health>ENEMY_TYPES.armored.health);
});
test('all authored spawns are clear of existing scenery proxies, safe regions and extreme local slopes',()=>{
  for(const s of ENEMY_SPAWNS){
    const c=ENEMY_TYPES[s.type],y=ground(s.x,s.z,32);
    const shapes=nearbyCells(s,12).flatMap(cell=>{
      const sc=sceneryForCell(cell),g=(x,z)=>ground(x,z,32);
      return [...sc.props.map(p=>shapeForProp(p,g)),...sc.trees.flatMap(t=>shapesForTree(t,g))].filter(Boolean);
    });
    assert.ok(!shapes.some(p=>!p.standable&&overlapsSolid(p,s.x,s.z,c.radius+.18)),s.id);
    for(const n of [16,32])for(const [dx,dz] of [[.5,0],[-.5,0],[0,.5],[0,-.5]])
      assert.ok(Math.abs(ground(s.x+dx,s.z+dz,n)-y)<=.5*c.maxSlope,s.id);
  }
});
function combatFixture(){
  const health=createPlayerHealth(),p={x:0,z:1148};let allowed=true;
  const combat=createEnemyCombat({health,position:()=>p,allowed:()=>allowed});
  const event={kind:'attack',target:'lofi',id:'toxic-01',type:'toxic',strike:1,amount:12,poison:ENEMY_TYPES.toxic.poison};
  return {health,p,combat,event,block:()=>allowed=false};
}
test('attack adapter mutates existing HP once per strike, poison ticks three times without stacking',()=>{
  const f=combatFixture();assert.equal(f.combat.strike(f.event),12);assert.equal(f.health.current(),88);
  assert.equal(f.combat.strike(f.event),0);
  for(let i=0;i<31;i++)f.combat.update(.1);
  assert.equal(f.health.current(),82);assert.equal(f.combat.snapshot().poison,null);
  assert.equal(f.combat.strike({...f.event,strike:2}),12);
  f.combat.strike({...f.event,strike:3});assert.equal(f.combat.snapshot().poison.ticks,3);
  for(let i=0;i<31;i++)f.combat.update(.1);assert.equal(f.health.current(),52);
});
test('safe zones cancel poison and reject attacks; dead, blocked and respawn grace cannot take enemy damage',()=>{
  for(const safe of [{x:-1250,z:1250},{x:180,z:-220},{x:420,z:-390}]){
    const f=combatFixture();f.combat.strike(f.event);Object.assign(f.p,safe);
    assert.ok(enemySafeAt(f.p.x,f.p.z));for(let i=0;i<31;i++)f.combat.update(.1);
    assert.equal(f.health.current(),88);assert.equal(f.combat.strike({...f.event,strike:2}),0);
    Object.assign(f.p,{x:0,z:1148});f.combat.update(.1);assert.equal(f.combat.snapshot().poison,null);
  }
  const f=combatFixture();f.combat.clear({immunity:2});assert.equal(f.combat.strike(f.event),0);
  for(let i=0;i<21;i++)f.combat.update(.1);
  assert.equal(f.combat.strike({...f.event,strike:2}),12);
  f.block();f.combat.update(.1);assert.equal(f.combat.snapshot().poison,null);
  assert.equal(f.combat.strike({...f.event,strike:3}),0);
  f.health.damage(999);assert.equal(f.combat.strike({...f.event,strike:4}),0);
});
test('every enemy strikes at clip windup once, honors configured cooldown and rejects safe targets',()=>{
  for(const c of Object.values(ENEMY_TYPES)){
    const spawn=ENEMY_SPAWNS.find(s=>s.type===c.id),e=createEnemyState(spawn,c),events=[];
    e.active=true;e.state='attack';e.y=0;e.yaw=0;
    const ctx={region:ENEMY_REGIONS[e.region],ground:()=>0,canOccupy:()=>true,target:{x:e.x,y:0,z:e.z+1.4},emit:v=>events.push(v)};
    for(let i=0;i<Math.ceil(c.attackWindup/.05)-1;i++)stepEnemy(e,c,.05,ctx);
    assert.equal(events.filter(v=>v.kind==='attack').length,0,c.id);
    while(e.state==='attack')stepEnemy(e,c,.05,ctx);
    assert.equal(events.filter(v=>v.kind==='attack').length,1,c.id);assert.equal(e.cooldown,c.attackCooldown);
    assert.equal(events.find(v=>v.kind==='attack').strike,1);
    e.state='attack';e.time=c.attackWindup;e.attackUsed=false;
    stepEnemy(e,c,.05,{...ctx,target:{x:180,y:0,z:-220}});
    assert.equal(events.filter(v=>v.kind==='attack').length,1);
  }
});
function runtimeFixture(){
  const scene=new THREE.Scene(),shapes=[],loads=[],released=[];
  const player={position:{x:0,y:ground(0,1148,32),z:1148},state:{dead:false}};
  const world={isAreaReady:()=>true,canMoveTo:()=>true,collidersNear:()=>shapes,
    addCollider:s=>shapes.push(s),removeCollider:s=>{const i=shapes.indexOf(s);if(i>=0)shapes.splice(i,1);}};
  const assets={instantiate(id){loads.push(id);const c=ENEMY_TYPES[id.slice(6)],root=new THREE.Group();
    return Promise.resolve({scene:root,animations:Object.entries(c.clipMetadata).map(([name,m])=>new THREE.AnimationClip(name,m.duration,[new THREE.NumberKeyframeTrack('.rotation[x]',[0,m.duration],[0,.1])])),dispose(){released.push(id);}});}};
  const system=createEnemySystem({THREE,scene,world,player,assets});return {system,scene,shapes,loads,released,player};
}
test('regional lazy loading covers all six, pauses off-region animation, releases colliders and rejects duplicate bosses',async()=>{
  const f=runtimeFixture();assert.equal(f.loads.length,0);
  for(const region of Object.values(ENEMY_REGIONS).filter(r=>ENEMY_SPAWNS.some(s=>s.region===r.id))){
    Object.assign(f.player.position,{x:region.x,y:ground(region.x,region.z,32),z:region.z});
    for(let i=0;i<5;i++){f.system.update(.05);await flush();}
    const snapshot=f.system.snapshot();
    assert.ok(snapshot.enemies.filter(e=>e.loaded).every(e=>ENEMY_SPAWNS.find(s=>s.id===e.id).region===region.id));
  }
  assert.deepEqual(new Set(f.loads),new Set(Object.keys(ENEMY_TYPES).map(id=>`enemy-${id}`)));
  const p=ENEMY_REGIONS.peaks;Object.assign(f.player.position,{x:p.x+p.radius+1,z:p.z});f.system.update(.05);
  const before=f.system.snapshot().enemies.find(e=>e.type==='king');assert.ok(before.loaded&&!before.active);
  f.system.update(.05);assert.equal(f.system.snapshot().enemies.find(e=>e.type==='king').animation.time,before.animation.time);
  Object.assign(f.player.position,{x:-1250,z:1250});f.system.update(.05);
  assert.equal(f.scene.children.length,0);assert.equal(f.shapes.length,0);assert.equal(f.released.length,f.loads.length);
  f.system.dispose();
  const boss=ENEMY_SPAWNS.find(s=>s.type==='king');
  assert.throws(()=>createEnemySystem({THREE,scene:new THREE.Scene(),spawns:[boss,{...boss,id:'duplicate'}]}),/Duplicate boss/);
});
test('distant idle mixers are throttled; defeat cancels active combat and prevents new loads',async()=>{
  const f=runtimeFixture();
  for(let i=0;i<3;i++){f.system.update(.01);await flush();}
  const first=()=>f.system.snapshot().enemies[0];
  const before=first().animation.time;f.system.update(.01);assert.equal(first().animation.time,before);
  for(let i=0;i<16;i++)f.system.update(.01);
  assert.ok(first().animation.time>before);
  f.player.state.dead=true;f.system.update(.05);
  assert.ok(f.system.snapshot().enemies.every(e=>!e.active&&!['attack','detection','chase'].includes(e.state)));
  const loads=f.loads.length;Object.assign(f.player.position,{x:-1250,z:170});
  f.system.update(.05);await flush();assert.equal(f.loads.length,loads);
  f.system.dispose();
});
test('local movement feelers choose clear space without crossing obstacles or safe confinement',()=>{
  const c=ENEMY_TYPES.runner,e=createEnemyState(ENEMY_SPAWNS[0],c);e.active=true;e.state='chase';e.yaw=0;
  const ctx={region:ENEMY_REGIONS.town,target:{x:e.x,y:0,z:e.z+12},ground:()=>0,canOccupy:(s,x,zY,z)=>!(Math.abs(x-e.home.x)<.25&&z>e.home.z+.5)};
  for(let i=0;i<40;i++)stepEnemy(e,c,.05,ctx);
  assert.ok(Math.abs(e.x-e.home.x)>.25);assert.ok(enemyRegionContains(ctx.region,e.x,e.z,c.radius));
});
