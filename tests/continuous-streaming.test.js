import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createChunkStreamer} from '../src/survival/world/streamer.js';
import {maskDistantCells} from '../src/survival/world/runtime.js';
import {cellAt,nearbyCells} from '../src/survival/world/config.js';
import {QUALITY} from '../src/survival/world/quality.js';
import {areaReady} from '../src/survival/world/stream-safety.js';
import {createTerrainGeometry,gridHeightAt} from '../src/survival/world/terrain.js';
import {createGLBAssetCache} from '../src/survival/asset-cache.js';
import {createInstancedLOD} from '../src/survival/world/placement.js';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const source=readFileSync('src/survival/world/runtime.js','utf8');

test('boundary 6:25 -> 7:25: pending/failed scenery does not occupy critical slots or movement readiness',async()=>{
 const from=cellAt(-1126,1236),to=cellAt(-1124,1236);
 assert.equal(from.key,'6:25');assert.equal(to.key,'7:25');
 const admitted=new Set([from.key,to.key]),attached=[];
 let rejectScenery;
 const scenery=new Promise((resolve,reject)=>{rejectScenery=reject;});scenery.catch(()=>{});
 const stream=createChunkStreamer({available:c=>admitted.has(c.key),create:async c=>({key:c.key,terrainReady:true,collisionReady:true,scenery}),attach:value=>attached.push(value.key),dispose(){}});
 try{
  stream.update({x:-1126,z:1236},QUALITY.low,{x:129/3.6,z:0});stream.pump();await flush();
  assert.equal(stream.inspect(to.key).state,'ready');
  assert.equal(areaReady(-1124,1236,1,key=>stream.isReady(key)),true);
  assert.equal(stream.snapshot().inFlight,0,'unresolved model work cannot hold terrain slots');
  rejectScenery(Error('scenery offline'));await flush();
  assert.equal(stream.isReady(to.key),true);assert.equal(attached.length,2);
  assert.match(source,/visualJob\(descriptor.name,'scenery',\(\)=>level\(farIndex\),\(\)=>true,options\.essential!==false\)/);
  assert.match(source,/Only the shared terrain\/road textures are required for A\/B/);
  assert.doesNotMatch(source,/await result\.prepare\(/);
  console.log('Boundary trace (scheduler fixture): 6:25 -> 7:25; A/B=ready; scenery=failed; movement blocked=false.');
 }finally{stream.dispose();}
});

test('far mask handoff restores every triangle before releasing near terrain',()=>{
 const original=new Uint16Array([0,1,2,2,3,0,4,5,6]);
 const target=original.slice(),groups=[{key:'6:25',start:0,count:6},{key:'7:25',start:6,count:3}],hidden=new Set();
 assert.equal(maskDistantCells(target,original,groups,hidden),9);
 hidden.add('6:25');assert.equal(maskDistantCells(target,original,groups,hidden),3);
 hidden.delete('6:25');assert.equal(maskDistantCells(target,original,groups,hidden),9);
 assert.deepEqual(target,original);
 assert.match(source,/root\.add\(chunk\.object\);\s*finishChunkVisuals\(chunk,c\);\s*maskDistant\(chunk.key,true\)/);
 assert.match(source,/maskDistant\(chunk.key,false\);flushDistant\(\);\}\s*chunk\?\.dispose\(\)/);
 assert.match(source,/buildDistant\(\),\{signal:constructionAbort.signal,priority:-50000\}/);
 assert.match(source,/startupError\|\|!distant/);
});

test('129 km/h corridor, turns and reversing preserve immediate neighbors inside the existing LOW cap',async()=>{
 const stream=createChunkStreamer({available:()=>true,create:async c=>c,attach(){},dispose(){}});
 const p={x:16,z:16},home=cellAt(p.x,p.z),speed=129/3.6;
 try{
  for(const velocity of [{x:speed,z:0},{x:0,z:speed},{x:-speed,z:0}]){
   stream.update(p,QUALITY.low,velocity);
   for(let i=0;i<16;i++){stream.pump();await flush();}
   for(const c of nearbyCells(p,250).filter(c=>Math.abs(c.x-home.x)<=1&&Math.abs(c.z-home.z)<=1))assert.equal(stream.isReady(c.key),true,`protected ${c.key}`);
   const upcoming=cellAt(p.x+velocity.x*5,p.z+velocity.z*5);
   assert.equal(stream.isReady(upcoming.key),true,`upcoming ${upcoming.key}`);
   assert.ok(stream.snapshot().loaded<=QUALITY.low.maxChunks);
   assert.ok(stream.snapshot().inFlight<=2);
  }
 }finally{stream.dispose();}
});

test('attached terrain is restored/detached before abort releases pending model leases',async()=>{
 let signal,detached=false;
 const stream=createChunkStreamer({available:()=>true,create:async(c,s)=>{signal=s;return c;},attach(){},dispose(){assert.equal(signal.aborted,false);detached=true;}});
 stream.update({x:16,z:16},{...QUALITY.low,maxChunks:1,loadRadius:1});stream.pump();await flush();
 const old=signal;stream.update({x:1000,z:1000},{...QUALITY.low,maxChunks:1,loadRadius:1});
 assert.equal(detached,true);assert.equal(old.aborted,true);stream.dispose();
});

test('near/far terrain grids share exact boundary samples and retain sealing skirts',()=>{
 const a=cellAt(-1126,1236),b=cellAt(-1124,1236);
 const near=createTerrainGeometry(THREE,a,16),far=createTerrainGeometry(THREE,b,8);
 try{
  for(let i=0;i<=8;i++){
   const z=a.minZ+i*125/8;
   assert.equal(gridHeightAt(a.maxX,z,16),gridHeightAt(b.minX,z,8));
   assert.equal(near.attributes.position.getY((i*2)*17+16),far.attributes.position.getY(i*9));
  }
  assert.ok(near.attributes.position.count>17*17);assert.ok(far.attributes.position.count>9*9);
 }finally{near.dispose();far.dispose();}
});

test('valid far representation and shared textures survive failed near load, cache pressure and clear',async()=>{
 let disposals=0;
 const geometry=new THREE.BoxGeometry(),texture=new THREE.Texture({width:4,height:4}),material=new THREE.MeshStandardMaterial({map:texture});
 geometry.addEventListener('dispose',()=>disposals++);
 const scene=new THREE.Group(),mesh=new THREE.Mesh(geometry,material);mesh.name='solid';scene.add(mesh);
 const cache=createGLBAssetCache({manifest:{far:{url:'./far.glb'},mid:{url:'./mid.glb'}},schedule:false,budgetBytes:0,graceMs:0,idleMs:0,load:async(url,id)=>{if(id==='mid')throw Error('detail offline');return {scene,animations:[]};}});
 const descriptor=id=>({name:'props-solid',levels:[{solid:{id,mesh:'solid'}}],placements:{solid:[{x:0,y:0,z:0}]}});
 const far=await createInstancedLOD(THREE,cache,descriptor('far'),{x:0,z:0});
 try{
  await assert.rejects(createInstancedLOD(THREE,cache,descriptor('mid'),{x:0,z:0}),/detail offline/);
  cache.sweep();cache.clear();assert.equal(disposals,0);
  assert.equal(far.object.levels.length,1);assert.equal(far.object.levels[0].object.visible,true);
  assert.equal(cache.snapshot().leases,1);assert.equal(cache.snapshot().textures,1);
 }finally{far.dispose();cache.clear();}
 assert.equal(disposals,1);assert.equal(cache.snapshot().leases,0);
});

test('camera culling cannot switch off masked terrain or immediately adjacent scenery',()=>{
 const cull=source.slice(source.indexOf('  function cullChunks()'),source.indexOf('  function governLodScale()'));
 assert.match(cull,/camera\.updateMatrixWorld\(\)/);
 assert.match(cull,/chunk\.object\.visible=true;chunk\.scenery\.visible=visible/);
 assert.match(cull,/adjacent\|\|visibleFrustum\.intersectsSphere/);
 assert.match(source,/job\.retryAt=performance\.now\(\)\+5000/);
 assert.match(source,/job\.stage==='detail'&&detailInFlight>=1/);
 assert.match(source,/lastBoundaryBlock=.*reason:/);
});
