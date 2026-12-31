import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createAssetCache,createGLBAssetCache} from '../src/survival/asset-cache.js';
import {MiB,deviceTextureBudget,textureBytes,acquireAssetLease} from '../src/survival/asset-memory.js';
import {createCachedInstanceBatch,createInstancedLOD} from '../src/survival/world/placement.js';
import {createFrostArmoryDisplay,FROST_ARMORY_DISPLAYS,FROST_ARMORY} from '../src/survival/world/regional-content.js';
import {createVehicleSystem} from '../src/survival/vehicle/vehicle-system.js';
import {shouldReleaseVehicleModel} from '../src/survival/vehicle/vehicle-memory.js';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(shared={}){
 const calls=shared.calls||{geometry:0,material:0,texture:0,image:0};
 const image=shared.image||{width:16,height:16,close(){calls.image++;}};
 const texture=shared.texture||new THREE.Texture(image);
 const material=shared.material||new THREE.MeshStandardMaterial({map:texture});
 const geometry=shared.geometry||new THREE.BoxGeometry();
 if(!shared.geometry)geometry.addEventListener('dispose',()=>calls.geometry++);
 if(!shared.material)material.addEventListener('dispose',()=>calls.material++);
 if(!shared.texture)texture.addEventListener('dispose',()=>calls.texture++);
 const scene=new THREE.Group(),mesh=new THREE.Mesh(geometry,material);mesh.name='test-mesh';scene.add(mesh);
 return {scene,animations:[],geometry,material,texture,image,calls};
}
function makeGLB(options={}){
 let time=0,loads=0;
 const cache=createGLBAssetCache({manifest:{a:{url:'./a.glb'},alias:{url:'/a.glb'},b:{url:'./b.glb'}},
  load:async()=>{loads++;return fixture();},now:()=>time,schedule:false,graceMs:10,idleMs:100,budgetBytes:0,...options});
 return {cache,advance:n=>time+=n,get loads(){return loads;}};
}

test('mobile texture budget is adjustable across 128–192 MiB, desktop is higher',()=>{
 assert.equal(deviceTextureBudget({mobile:true,deviceMemory:2}),128*MiB);
 assert.equal(deviceTextureBudget({mobile:true,deviceMemory:4}),160*MiB);
 assert.equal(deviceTextureBudget({mobile:true,deviceMemory:8}),192*MiB);
 assert.equal(deviceTextureBudget({mobile:false,deviceMemory:8}),512*MiB);
 const h=makeGLB();h.cache.configure({budgetBytes:192*MiB});assert.equal(h.cache.snapshot().budgetBytes,192*MiB);
 assert.throws(()=>h.cache.configure({budgetBytes:-1}),RangeError);
});

test('texture estimates use actual compressed mip payloads without changing dimensions',()=>{
 const t=new THREE.CompressedTexture([{data:new Uint8Array(64),width:8,height:8},{data:new Uint8Array(16),width:4,height:4}],8,8);
 assert.equal(textureBytes(t),80);assert.equal(t.image.width,8);
 assert.equal(textureBytes(new THREE.Texture({width:16,height:16})),1364);
});

test('deadline scheduler evicts without a render-loop poll',async()=>{
 let finish,timer;
 const disposed=new Promise((resolve,reject)=>{finish=resolve;timer=setTimeout(()=>reject(Error('Eviction deadline did not run')),2000);});
 const cache=createAssetCache({load:async()=>({}),estimate:()=>100,dispose:()=>finish(),budgetBytes:0,graceMs:5,idleMs:10});
 const lease=cache.acquire('a');await lease.promise;lease.release();
 try{await disposed;assert.equal(cache.snapshot().entries,0);}finally{clearTimeout(timer);cache.clear();}
});

test('legacy raw loads remain protected until explicitly cleared',async()=>{
 let time=0,disposed=0;
 const cache=createAssetCache({load:async()=>({}),dispose:()=>disposed++,estimate:()=>10,now:()=>time,schedule:false,budgetBytes:0,graceMs:1,idleMs:2});
 await cache.get('legacy');time=100;cache.sweep();assert.equal(disposed,0);assert.equal(cache.snapshot().legacyPins,1);
 cache.clear();assert.equal(disposed,1);
});

test('LRU uses bytes, grace and low-water hysteresis, not entry counts',async()=>{
 let time=0;const disposed=[];
 const cache=createAssetCache({load:async key=>({key,bytes:60}),estimate:v=>v.bytes,dispose:v=>disposed.push(v.key),
  now:()=>time,schedule:false,budgetBytes:150,graceMs:10,idleMs:100,hysteresis:.8});
 for(const key of ['a','b','c']){const lease=cache.acquire(key);await lease.promise;lease.release();time++;}
 assert.equal(cache.sweep().entries,3,'grace protects a short revisit');
 time=20;cache.sweep();assert.deepEqual(disposed,['a']);assert.equal(cache.snapshot().estimatedTextureBytes,120);
 assert.equal(cache.snapshot().pressure,false);
 cache.clear();assert.equal(cache.snapshot().entries,0);
});

test('pending and active leases survive pressure and clear; same URL aliases share one promise/download',async()=>{
 let finish,loads=0,time=0;
 const cache=createGLBAssetCache({manifest:{a:{url:'./same.glb'},b:{url:'/same.glb'}},load:()=>{loads++;return new Promise(resolve=>finish=resolve);},
  now:()=>time,schedule:false,budgetBytes:0,graceMs:10,idleMs:100});
 const a=cache.acquire('a'),b=cache.acquire('b');assert.equal(a.promise,b.promise);await flush();
 cache.clear();time=1000;cache.sweep();assert.equal(loads,1);assert.equal(cache.snapshot().pending,1);
 const model=fixture();finish(model);await a.promise;
 assert.equal(cache.snapshot().leases,2);assert.equal(model.calls.texture,0);
 a.release();a.release();cache.sweep();assert.equal(cache.snapshot().leases,1);assert.equal(model.calls.texture,0);
 b.release();assert.equal(model.calls.texture,1);assert.equal(model.calls.image,1);assert.equal(cache.snapshot().entries,0);
});

test('clear during an abandoned pending load does not start a duplicate request or delete a new owner',async()=>{
 let finish,loads=0;
 const cache=createAssetCache({load:()=>{loads++;return new Promise(resolve=>finish=resolve);},schedule:false});
 const a=cache.acquire('a');await flush();a.release();cache.clear();
 const b=cache.acquire('a');assert.equal(a.promise,b.promise);assert.equal(loads,1);
 finish({});await b.promise;assert.equal(cache.snapshot().leases,1);b.release();cache.clear();
});

test('abandoned legacy pending results are disposed and rejected, and failures retry cleanly',async()=>{
 let finish,disposed=0;
 const cache=createAssetCache({load:()=>new Promise(resolve=>finish=resolve),dispose:()=>disposed++,schedule:false});
 const pending=cache.get('a');await flush();cache.clear();finish({});await assert.rejects(pending,/cancelled/);
 assert.equal(disposed,1);assert.equal(cache.snapshot().entries,0);
 let fail=true;
 const retry=createAssetCache({load:async()=>{if(fail){fail=false;throw Error('network');}return {};},schedule:false});
 const a=retry.acquire('a');await assert.rejects(a.promise,/network/);a.release();
 const b=retry.acquire('a');await b.promise;b.release();retry.clear();assert.equal(retry.snapshot().pending,0);
});

test('resources shared by distinct templates are counted once and never disposed under another lease',async()=>{
 const first=fixture(),second=fixture(first);
 const h=makeGLB({load:async(url,id)=>id==='a'?first:second});
 const a=h.cache.acquire('a'),b=h.cache.acquire('b');await Promise.all([a.promise,b.promise]);
 assert.equal(h.cache.snapshot().textures,1);assert.equal(h.cache.snapshot().estimatedTextureBytes,textureBytes(first.texture));
 a.release();h.advance(20);h.cache.sweep();
 assert.deepEqual(first.calls,{geometry:0,material:0,texture:0,image:0});
 h.cache.clear();assert.equal(h.cache.snapshot().leases,1);b.release();
 assert.deepEqual(first.calls,{geometry:1,material:1,texture:1,image:1});
 assert.equal(h.cache.snapshot().estimatedTextureBytes,0);
});

test('different texture objects sharing one decoded image close it only once, including uniform maps',async()=>{
 const a=fixture(),b=fixture({image:a.image,calls:a.calls});
 b.material.map=null;b.material.uniforms={nested:{value:[{map:b.texture}]}};
 const h=makeGLB({load:async(url,id)=>id==='a'?a:b});
 const x=h.cache.acquire('a'),y=h.cache.acquire('b');await Promise.all([x.promise,y.promise]);
 assert.equal(h.cache.snapshot().images,1);assert.equal(h.cache.snapshot().textures,2);
 x.release();h.advance(20);h.cache.sweep();assert.equal(a.calls.image,0);
 y.release();h.advance(20);h.cache.sweep();assert.equal(a.calls.image,1);assert.equal(a.calls.texture,2);
});

test('idle expiry frees unused assets even below budget; repeated visits have no stale promises',async()=>{
 const h=makeGLB({budgetBytes:160*MiB});
 for(let cycle=0;cycle<8;cycle++){
  const a=h.cache.acquire('a'),b=h.cache.acquire('alias');const [x,y]=await Promise.all([a.promise,b.promise]);assert.equal(x,y);
  a.release();b.release();h.advance(5);h.cache.sweep();
  const revisit=h.cache.acquire('a');assert.equal(await revisit.promise,x);revisit.release();
  h.advance(101);h.cache.sweep();assert.equal(h.cache.snapshot().entries,0);assert.equal(h.cache.snapshot().images,0);
 }
 assert.equal(h.loads,8);
});

test('static world batches and LOD levels retain templates until their final owner disposes',async()=>{
 const h=makeGLB(),d={id:'a',mesh:'test-mesh',placements:[{x:0,z:0}]};
 const a=await createCachedInstanceBatch(THREE,h.cache,d,{x:0,z:0});
 const b=await createInstancedLOD(THREE,h.cache,{name:'props-test',levels:[{part:{id:'a',mesh:'test-mesh'}},{part:{id:'alias',mesh:'test-mesh'}}],placements:{part:[{x:0,z:0}]}},{x:0,z:0});
 assert.equal(h.loads,1);assert.equal(h.cache.snapshot().leases,3);
 a.dispose();a.dispose();h.advance(20);h.cache.sweep();assert.equal(h.cache.snapshot().leases,2);
 b.dispose();h.advance(20);h.cache.sweep();assert.equal(h.cache.snapshot().entries,0);
});

test('aborted or failed chunk builds release ready AND still-pending leases',async()=>{
 let finish;
 const h=makeGLB({load:()=>new Promise(resolve=>finish=resolve)}),controller=new AbortController();
 const pending=createCachedInstanceBatch(THREE,h.cache,{id:'a',mesh:'test-mesh',placements:[{x:0,z:0}]},{x:0,z:0},controller.signal);
 await flush();controller.abort();assert.equal(h.cache.snapshot().leases,0);
 finish(fixture());await assert.rejects(pending,/cancelled/);h.advance(20);h.cache.sweep();assert.equal(h.cache.snapshot().entries,0);
 const normal=makeGLB();await assert.rejects(createCachedInstanceBatch(THREE,normal.cache,{id:'a',mesh:'missing',placements:[]},{x:0,z:0}),/Instancing/);
 normal.advance(20);normal.cache.sweep();assert.equal(normal.cache.snapshot().leases,0);
 const already=new AbortController();already.abort();assert.throws(()=>acquireAssetLease(normal.cache,'a',already.signal),/cancelled/);
});

test('two Armory displays share one protected template; late completion after disposal cannot attach',async()=>{
 const h=makeGLB({manifest:Object.fromEntries(FROST_ARMORY_DISPLAYS.map(p=>[p.id,{url:`./${p.id}.glb`}]))});
 const one=[FROST_ARMORY_DISPLAYS[0]],make=()=>createFrostArmoryDisplay(THREE,h.cache,one,{x:0,z:0},()=>0,()=>{});
 const a=make(),b=make();a.update(FROST_ARMORY,0);b.update(FROST_ARMORY,0);await flush();
 assert.equal(h.loads,1);assert.equal(h.cache.snapshot().leases,2);
 a.dispose();h.advance(20);h.cache.sweep();assert.equal(h.cache.snapshot().leases,1);
 b.dispose();h.advance(20);h.cache.sweep();assert.equal(h.cache.snapshot().entries,0);
 let finish;
 const slow=makeGLB({manifest:{[one[0].id]:{url:'./slow.glb'}},load:()=>new Promise(resolve=>finish=resolve)});
 const display=createFrostArmoryDisplay(THREE,slow.cache,one,{x:0,z:0},()=>0,()=>{});
 display.update(FROST_ARMORY,0);await flush();display.dispose();finish(fixture());await flush();slow.advance(20);slow.cache.sweep();
 assert.equal(slow.cache.snapshot().entries,0);assert.equal(display.object.children.length,0);
});

test('visible and occupied vehicles are protected; unload/reload preserves parked body state',async()=>{
 const h=makeGLB(),camera=new THREE.PerspectiveCamera(55,1,.05,900),scene=new THREE.Scene();
 const system=createVehicleSystem({THREE,scene,camera,doc:null,surfaceY:()=>0,collidersNear:()=>[],assetCache:h.cache,resourceNow:()=>clock});
 let clock=0;await system.prepare();const entry=system.vehicles[0],state={...entry.body.state};
 const player={position:{...entry.body.position},setCrouch(){},setSeated(){},setVisible(){}};
 system.simulate(0,{player});await entry.loadPromise;assert.equal(entry.loaded,true);
 const originalPosition={...entry.body.position};
 player.position={x:10000,y:0,z:10000};system.simulate(0,{player});clock=16000;system.simulate(0,{player});
 assert.equal(entry.loaded,false);assert.deepEqual(entry.body.position,originalPosition);assert.equal(entry.body.state.yaw,state.yaw);
 h.advance(20);h.cache.sweep();
 player.position={...originalPosition};
 for(let i=0;i<system.vehicles.length&&!entry.loaded;i++){system.simulate(0,{player});if(entry.loadPromise)await entry.loadPromise;else await flush();}
 assert.equal(entry.loaded,true);
 assert.equal(system.enter(entry,player),true);
 player.position={x:10000,y:0,z:10000};clock=40000;system.simulate(0,{player});clock=80000;system.simulate(0,{player});
 assert.equal(entry.loaded,true);h.advance(50000);h.cache.sweep();assert.ok(h.cache.snapshot().leases>0);
 const probe={body:entry.body};assert.equal(shouldReleaseVehicleModel(probe,{x:10000,z:10000},1,{visible:true}),false);
 assert.equal(shouldReleaseVehicleModel(probe,{x:10000,z:10000},99999,{occupiedBody:entry.body}),false);
 system.dispose();h.cache.clear();assert.equal(h.cache.snapshot().leases,0);
 // Phase 5: distant far-asset leases may still be queued in the load limiter at
 // teardown; pending work stays indexed by design until it settles. Once the
 // abandoned loads settle with zero leases, sweep must leave the cache empty.
 await flush();h.cache.sweep();
 assert.equal(h.cache.snapshot().entries,0);
});
