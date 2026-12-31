import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createEnemyAnimation} from '../src/survival/enemies/enemy-animation.js';
import {ENEMY_TYPES,ENEMY_SPAWNS} from '../src/survival/enemies/enemy-config.js';
function fixture(config=ENEMY_TYPES.runner){
 const root=new THREE.Group(),joint=new THREE.Object3D();joint.name='joint';root.add(joint);
 const animations=Object.entries(config.clipMetadata).map(([name,meta])=>new THREE.AnimationClip(name,meta.duration,[new THREE.NumberKeyframeTrack('joint.rotation[x]',[0,meta.duration],[0,1])]));
 return {root,joint,animations,config};
}
test('each configured reference names a real prepared clip; existing town runners preserved',()=>{
 for(const c of Object.values(ENEMY_TYPES)){
  for(const name of Object.values(c.clips))if(name)assert.ok(c.clipMetadata[name],`${c.id}/${name}`);
  for(const name of ['Idle','Walk'])assert.equal(c.clipMetadata[name].loop,true);
  for(const name of ['Attack','Death'])assert.equal(c.clipMetadata[name].loop,false);
  assert.ok(c.walkSpeed<=c.clipMetadata.Walk.unitHeightSpeed*c.height*c.maxGaitRate+.000001);
 }
 assert.equal(ENEMY_TYPES.armored.clips.chase,'Walk');assert.equal(ENEMY_TYPES.wolf.clips.hit,null);
 const town=ENEMY_SPAWNS.filter(s=>s.region==='town');assert.equal(town.length,3);assert.ok(town.every(s=>s.type==='runner'));
});
test('missing actual clips fail closed rather than enabling rigid sliding',()=>{
 const f=fixture();assert.throws(()=>createEnemyAnimation({...f,THREE,animations:[]}),/missing required idle clip/);
});
test('cadence follows actual travel; blocked movement idles instead of running in place',()=>{
 const f=fixture(),a=createEnemyAnimation({...f,THREE});
 a.update({state:'chase',time:.05},.05,.1);
 assert.equal(a.snapshot().clip,'Run');
 assert.ok(Math.abs(a.snapshot().rate-2/(f.config.clipMetadata.Run.unitHeightSpeed*f.config.height))<1e-6);
 a.update({state:'chase',time:.1},.05,0);assert.equal(a.snapshot().clip,'Idle');a.dispose();a.dispose();
});
test('one-shots restore elapsed session time, clamp death at its last pose and can restart a hit',()=>{
 const f=fixture(),a=createEnemyAnimation({...f,THREE});
 a.update({state:'hit',time:1},0,0);assert.equal(a.snapshot().clip,'Hit');assert.ok(Math.abs(a.snapshot().time-1)<1e-6);
 a.update({state:'hit',time:0},0,0);assert.equal(a.snapshot().time,0);
 a.update({state:'death',time:10},0,0);const duration=f.config.clipMetadata.Death.duration;
 assert.equal(a.snapshot().clip,'Death');assert.equal(a.snapshot().time,duration);
 a.update({state:'death',time:10.05},.05,0);assert.equal(a.snapshot().time,duration);a.dispose();
});
test('Attack pose clock equals engine action time, including first entry and batched ticks',()=>{
 const f=fixture(),a=createEnemyAnimation({...f,THREE});
 a.update({state:'attack',time:.05},.05,0);assert.ok(Math.abs(a.snapshot().time-.05)<1e-6);
 a.update({state:'attack',time:.2},.15,0);assert.ok(Math.abs(a.snapshot().time-.2)<1e-6);
 a.dispose();
});
test('shared clips still have independent pose/mixer ownership and disposal',()=>{
 const f=fixture(),g=fixture(),a=createEnemyAnimation({...f,THREE}),b=createEnemyAnimation({...g,THREE,animations:f.animations});
 a.update({state:'attack',time:1},0,0);b.update({state:'idle',time:0},0,0);
 assert.notEqual(f.joint.rotation.x,g.joint.rotation.x);
 const before=g.joint.rotation.x;a.dispose();assert.equal(g.joint.rotation.x,before);assert.equal(b.snapshot().clip,'Idle');b.dispose();
});
test('wolf uses only quadruped clips and holds its current pose for the missing hit reaction',()=>{
 const f=fixture(ENEMY_TYPES.wolf),a=createEnemyAnimation({...f,THREE});
 a.update({state:'move',time:.2},.05,.03);const before=a.snapshot().time;
 a.update({state:'hit',time:0},.05,0);a.update({state:'hit',time:.05},.05,0);
 assert.equal(a.snapshot().time,before);assert.ok(!Object.keys(f.config.clipMetadata).includes('Hit'));
 a.update({state:'idle',time:0},0,0);assert.equal(a.snapshot().clip,'Idle');a.dispose();
});
