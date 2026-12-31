import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createMobileFramePacer,createMobileStreamGate,createMobileBounds,createMobileProgramPrewarmer} from '../src/survival/mobile-performance.js';
import {createFrameWorkQueue} from '../src/survival/world/frame-work.js';
import {createChunkStreamer} from '../src/survival/world/streamer.js';
import {createSnowTrail,createSnowTrailSteps} from '../src/survival/world/scenery.js';
import {cellAt,contentForCell,WORLD} from '../src/survival/world/config.js';
import {sceneryForCell} from '../src/survival/world/content.js';
import {QUALITY} from '../src/survival/world/quality.js';
import {createPreferences,SETTINGS_KEY,renderPixelRatio} from '../src/settings.js';
import {mountSurvivalScene} from '../src/survival/scene.js';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const source=p=>readFileSync(p,'utf8');

test('mobile pacing follows 30/60 selection at 60/90/120 Hz without accumulated phase drift',()=>{
 for(const hz of [60,90,120])for(const fps of [30,60]){
  const pacer=createMobileFramePacer(),times=[];
  for(let i=0;i<hz*10;i++){const t=10+i*1000/hz;if(pacer.due(t,fps))times.push(t);}
  assert.ok(Math.abs(times.length-fps*10)<=1,`${hz} Hz / ${fps}: ${times.length} fixture presents`);
  assert.ok(times.every((t,i)=>!i||t>times[i-1]));
  pacer.reset();assert.equal(pacer.due(20000,fps),true);
  assert.equal(pacer.due(21000,fps),true);assert.equal(pacer.due(21000.1,fps),false,'no catch-up burst');
 }
});

test('mobile stream gate bounds planning, responds immediately to travel/turn/tier changes',()=>{
 const gate=createMobileStreamGate(),p={x:0,z:0},v={x:0,z:0};
 assert.equal(gate.due(p,v,0,0),true);
 assert.equal(gate.due({x:1,z:0},v,33,0),false);
 assert.equal(gate.due(p,v,100,0),true);
 assert.equal(gate.due({x:6,z:0},v,101,0),true);
 assert.equal(gate.due({x:6,z:0},{x:5,z:0},102,0),true);
 assert.equal(gate.due({x:6,z:0},{x:-5,z:0},103,0),true);
 assert.equal(gate.due({x:6,z:0},{x:-5,z:0},104,1),true);
});

test('mobile scheduler caches dynamic priorities once per pump; budget and default desktop order remain intact',async()=>{
 for(const cachePriorities of [false,true]){
  let clock=0,calls=0;const order=[],work=createFrameWorkQueue({budgetMs:2,cachePriorities,now:()=>clock});
  const jobs=[2,0,1].map(n=>work.run(()=>{clock++;order.push(n);},{priority:()=>{calls++;return n;}}));
  work.pump();assert.deepEqual(order,[0,1]);assert.equal(work.snapshot().queued,1);
  if(cachePriorities)assert.equal(calls,3);
  else assert.ok(calls>3,'original desktop comparisons are unchanged');
  work.pump();await Promise.all(jobs);assert.deepEqual(order,[0,1,2]);work.dispose();
 }
});

test('mobile bounds include newly attached translated instances and hidden far/near LODs',()=>{
 const root=new THREE.Group();root.position.set(-1250,0,1250);
 const lod=new THREE.LOD(),geometry=new THREE.BoxGeometry(2,4,2),material=new THREE.MeshBasicMaterial();root.add(lod);
 const near=new THREE.InstancedMesh(geometry,material,2);
 near.setMatrixAt(0,new THREE.Matrix4().makeTranslation(-50,2,-20));
 near.setMatrixAt(1,new THREE.Matrix4().makeTranslation(50,2,20));
 near.computeBoundingSphere();lod.addLevel(near,0);
 const far=new THREE.Mesh(geometry,material);far.position.set(80,3,0);far.visible=false;lod.addLevel(far,120);
 const sphere=createMobileBounds(THREE)(root);
 for(const point of [new THREE.Vector3(-1301,0,1229),new THREE.Vector3(-1199,4,1271),new THREE.Vector3(-1169,5,1251)])assert.ok(sphere.containsPoint(point),`conservative bounds contain ${point.toArray()}`);
 const camera=new THREE.PerspectiveCamera(55,1,.05,1000);camera.position.set(-1250,20,1320);camera.lookAt(-1250,2,1250);camera.updateMatrixWorld(true);
 const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
 assert.equal(frustum.intersectsSphere(sphere),true);
 near.dispose();geometry.dispose();material.dispose();
});

test('mobile shader warmup caches final variants, resets after context restore, preserves cancellation and render fallback',async()=>{
 const geometry=new THREE.BoxGeometry(),material=new THREE.MeshStandardMaterial(),object=new THREE.InstancedMesh(geometry,material,1),controller=new AbortController();
 let calls=0,options,fail=false;
 const prepare=createMobileProgramPrewarmer({renderer:{compileAsync:async()=>{calls++;if(fail)throw Error('driver unavailable');}},camera:{},scene:{},work:{run:async(fn,o)=>{options=o;return fn();}}});
 await prepare(object,controller.signal);await prepare(object,controller.signal);assert.equal(calls,1);assert.equal(options.exclusive,true);assert.equal(options.lane,'scenery');
 object.setColorAt(0,new THREE.Color(1,1,1));await prepare(object,controller.signal);assert.equal(calls,2,'instanceColor needs its own compiled define');
 material.needsUpdate=true;await prepare(object,controller.signal);assert.equal(calls,3);
 prepare.reset();await prepare(object,controller.signal);assert.equal(calls,4);
 fail=true;prepare.reset();await prepare(object,controller.signal);await prepare(object,controller.signal);assert.equal(calls,5,'driver fallback is not retried for every chunk');
 prepare.reset();controller.abort();await assert.rejects(prepare(object,controller.signal),/driver unavailable/,'cancelled work is not swallowed');
 object.dispose();geometry.dispose();material.dispose();
});

test('mobile snow-trail slicing preserves exact geometry and yields between road segments',()=>{
 const c=cellAt(-1250,1250),points=[{x:c.minX,z:c.centerZ},{x:c.maxX,z:c.centerZ+8}];
 const original=createSnowTrail(THREE,points,c,()=>4),iterator=createSnowTrailSteps(THREE,points,c,()=>4);
 let step,count=0;do{step=iterator.next();count++;}while(!step.done);
 assert.ok(count>10);
 for(const name of ['position','normal','uv','color'])assert.deepEqual(step.value.attributes[name].array,original.attributes[name].array);
 assert.deepEqual(step.value.index.array,original.index.array);original.dispose();step.value.dispose();
});

test('mobile metadata eligibility matches generated scenery for representative world cells',()=>{
 for(const [x,z] of [[-1250,1250],[0,0],[1999,1999],[-1999,-1999],[1200,-1100]]){
  const c=cellAt(x,z);assert.equal(Boolean(contentForCell(c)),Boolean(sceneryForCell(c)));
 }
 assert.equal(contentForCell({x:WORLD.cells,z:0}),null);
});

test('mobile and desktop streamer results match, mobile resident list invalidates and footprint bypass is immediate',async()=>{
 const traces=[];
 for(const mobile of [false,true]){
  const stream=createChunkStreamer({mobile,available:()=>true,create:async c=>({key:c.key}),attach(){},dispose(){}});
  stream.update({x:16,z:16},QUALITY.medium,{x:10,z:0});
  for(let i=0;i<20;i++){stream.pump();await flush();}
  const first=stream.values(),second=stream.values();assert.equal(first===second,mobile);
  traces.push(stream.snapshot().keys);
  stream.requireFootprint({x:700,z:700},2,QUALITY.medium);
  assert.ok(stream.snapshot().blockedKeys.includes(cellAt(700,700).key));
  stream.update({x:700,z:700},QUALITY.medium,{x:0,z:0});
  for(let i=0;i<20;i++){stream.pump();await flush();}
  assert.equal(stream.isReady(cellAt(700,700).key),true);
  assert.notEqual(stream.values(),first);assert.ok(stream.pendingJobs()>=0);stream.dispose();assert.deepEqual(stream.values(),[]);
 }
 assert.deepEqual(traces[0],traces[1]);
});

test('density is opt-in, desktop ignores mobile cap, manual settings survive presets and reload',()=>{
 let raw=null;const storage={getItem:()=>raw,setItem:(key,value)=>{assert.equal(key,SETTINGS_KEY);raw=value;}};
 const prefs=createPreferences(storage,{mobile:true});assert.equal(prefs.get().quality,'medium');assert.equal(prefs.get().mobilePerf,false);assert.equal(prefs.get().mobileDensity,2);
 prefs.set({mobileDensity:1.75,mobilePerf:true,quality:'low',renderScale:.9,fps:60});
 assert.deepEqual(createPreferences(storage,{mobile:true}).get(),prefs.get());
 prefs.preset('medium');assert.equal(prefs.get().mobileDensity,1.75);
 for(const cap of [1.5,1.75,2]){
  assert.equal(renderPixelRatio(3,1,{mobile:true,densityCap:cap}),cap);
  assert.equal(renderPixelRatio(3,1,{mobile:false,densityCap:cap}),2);
  assert.equal(renderPixelRatio(1,1,{mobile:true,densityCap:cap}),1);
 }
 assert.ok(Math.abs(renderPixelRatio(3,.8,{mobile:true,densityCap:1.5})-1.2)<1e-12);
});

test('mobile presentation stops taking full snapshots after reveal; desktop retains original census',async t=>{
 const names=['ResizeObserver','requestAnimationFrame','cancelAnimationFrame'],previous=new Map(names.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
 globalThis.ResizeObserver=class{observe(){}disconnect(){}};globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=()=>{};
 t.after(()=>{for(const [k,d] of previous){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];}});
 for(const mobile of [false,true]){
  let snapshots=0,readiness=0,renders=0;
  const canvas=Object.assign(new EventTarget(),{width:0,height:0,setAttribute(){},remove(){}});
  const renderer={domElement:canvas,setPixelRatio(){},setSize(){},render(){renders++;},dispose(){},info:{memory:{}}};
  const runtime=await mountSurvivalScene({profile:{nickname:'Lofi',progress:{}},mobile,container:{append(){},getBoundingClientRect:()=>({width:800,height:400})},loadThree:async()=>THREE,createRenderer:()=>renderer,
   createWorld:()=>({cameraMode:'third-person',setPaused(){},update:()=>true,dispose(){},startupSnapshot(){readiness++;return {ready:true};},snapshot(){snapshots++;return {chunks:{loaded:1}};}})});
  assert.equal(runtime.firstFramePresented,true);const before=[snapshots,readiness];
  for(let i=0;i<20;i++)runtime.render();
  assert.equal(renders,21);
  if(mobile){assert.equal(snapshots,0);assert.deepEqual([snapshots,readiness],before);}
  else{assert.equal(snapshots,before[0]+20);assert.ok(readiness>before[1]);}
  runtime.dispose();
 }
});

test('mobile-only wiring preserves desktop collision, streaming, draw coverage and animation paths',()=>{
 const runtime=source('src/survival/world/runtime.js'),scene=source('src/survival/scene.js'),ui=source('src/ui/lobby-settings.js');
 assert.match(runtime,/cachePriorities:mobile/);
 assert.match(runtime,/function syncCollisionChunks\(\) \{[\s\S]*?if\(mobile\)return;/);
 assert.match(runtime,/if\(mobile\)chunkShapes.delete\(chunk\?\.key\)/);
 assert.match(runtime,/mobile\?contentForCell\(c\):sceneryForCell\(c\)/);
 assert.match(runtime,/mobile\?await work.run\(\(\)=>sceneryForCell\(c\),\{signal\}\):sceneryForCell\(c\)/);
 assert.match(runtime,/work.setBudget\(mobile\?2:frameMs>30\?baseBudget:Math.min\(6,baseBudget\+drivingSpeed\/25\)\)/);
 assert.match(runtime,/if\(mobile\)await prepareMobilePrograms\(item.object,signal,lane\)/);
 assert.match(runtime,/chunk.object.visible=true;chunk.scenery.visible=visible/);
 assert.match(runtime,/adjacent\|\|visibleFrustum.intersectsSphere/);
 assert.match(runtime,/time-lastPerfMs<500\|\|!perfFrames/);
 assert.match(runtime,/streamer.pendingJobs\(\)\+work.snapshot\(\).queued\+sceneryInFlight/);
 assert.match(scene,/mobile \? !mobilePacer.due/);
 assert.match(scene,/lastPresent && time-lastPresent<\(renderAdaptive.pacing\?31:15.5\)/);
 assert.match(ui,/mobile\?choice\('mobileDensity'/);
});
