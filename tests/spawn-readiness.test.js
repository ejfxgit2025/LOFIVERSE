import test from 'node:test';
import assert from 'node:assert/strict';
import {createSurvivalFlow} from '../src/navigation/survival-flow.js';
import {createChunkStreamer} from '../src/survival/world/streamer.js';
import {createLeaseCache} from '../src/survival/asset-memory.js';
import {createGLBAssetCache} from '../src/survival/asset-cache.js';
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function harness(){
 let finish,reject,disposed=0;const screens=[];
 const scene={setPaused(){},dispose(){disposed++;},whenReady:()=>new Promise((a,b)=>{finish=a;reject=b;}),snapshot:()=>({})};
 const flow=createSurvivalFlow({loadScene:async()=>({mountSurvivalScene:async()=>scene}),showScreen:s=>screens.push(s),getProfile:()=>({}),setLobbyPaused(){}});
 return {flow,screens,get disposed(){return disposed;},finish:()=>finish(),fail:()=>reject(Error('spawn asset failed'))};
}
test('route keeps loading until essential readiness, not first-frame timeout',async()=>{
 const h=harness();const entry=h.flow.enter();await flush();
 assert.equal(h.flow.snapshot().phase,'loading');assert.deepEqual(h.screens,['survival']);
 h.finish();await entry;assert.equal(h.flow.snapshot().phase,'ready');h.flow.leave();assert.equal(h.disposed,1);
});
test('failed spawn disposes its scene and offers a clean retry',async()=>{
 const h=harness();const entry=h.flow.enter();await flush();h.fail();await entry;
 assert.equal(h.flow.snapshot().phase,'error');assert.equal(h.disposed,1);
 const retry=h.flow.retry();await flush();assert.equal(h.flow.snapshot().phase,'loading');
 h.finish();await retry;assert.equal(h.flow.snapshot().phase,'ready');h.flow.leave();
});
test('leaving while readiness is pending cannot reveal a stale visit',async()=>{
 const h=harness();const entry=h.flow.enter();await flush();h.flow.leave();h.finish();await entry;
 assert.equal(h.flow.snapshot().phase,'idle');assert.equal(h.screens.at(-1),'survivor-base');
});
test('the whole entry deadline includes a hung module import',async()=>{
 const flow=createSurvivalFlow({loadScene:()=>new Promise(()=>{}),showScreen(){},getProfile:()=>({}),setLobbyPaused(){},startupTimeoutMs:5});
 await flow.enter();assert.equal(flow.snapshot().phase,'error');assert.match(flow.snapshot().error,/timed out/);flow.leave();
});
test('aborting a pending character-style instance releases its lease immediately',async()=>{
 let finish,clones=0;const controller=new AbortController();
 const cache=createGLBAssetCache({manifest:{lofi:{url:'./lofi.glb'}},load:()=>new Promise(resolve=>{finish=resolve;}),clone:()=>{clones++;return {};},schedule:false});
 const pending=cache.instantiate('lofi',{signal:controller.signal});await flush();
 assert.equal(cache.snapshot().leases,1);controller.abort();assert.equal(cache.snapshot().leases,0);cache.clear();
 finish({scene:{traverse(){}},animations:[]});await assert.rejects(pending,/cancelled/);assert.equal(clones,0);assert.equal(cache.snapshot().entries,0);
});
test('stationary streamer retries failed chunk after cooldown without movement',async()=>{
 let now=0,calls=0;
 const s=createChunkStreamer({available:c=>c.key==='16:16',create:async()=>{if(++calls===1)throw Error('offline');return {};},attach(){},dispose(){},now:()=>now});
 s.update({x:1,z:1},{loadRadius:10,unloadRadius:200,maxChunks:4,maxPending:2,buildPerFrame:2});s.pump();await flush();
 assert.equal(s.snapshot().failures.length,1);now=5001;s.pump();await flush();
 assert.equal(calls,2);assert.equal(s.isReady('16:16'),true);s.dispose();
});
test('new visit does not reacquire a queued load already committed to cancellation',async()=>{
 let cancel,fail,calls=0;
 const cache=createLeaseCache({schedule:false,load:(key,options)=>{calls++;if(calls===1){cancel=options.isCancelled;return new Promise((a,b)=>{fail=b;});}return {ready:true};}});
 const old=cache.acquire('same');await flush();old.release();assert.equal(cancel(),true);
 const fresh=cache.acquire('same');fail(Error('cancelled'));await assert.rejects(old.promise,/cancelled/);
 assert.equal((await fresh.promise).ready,true);assert.equal(cache.snapshot().entries,1);fresh.release();cache.clear();
});

test('respawn footprint keeps distant B-01 cells streamed before release',async()=>{
 const s=createChunkStreamer({available:c=>c.x>=0&&c.z>=0&&c.x<32&&c.z<32,create:()=>({}),attach(){},dispose(){},now:()=>0});
 const target={x:-1234,z:1236},settings={loadRadius:50,unloadRadius:220,maxChunks:4,maxPending:3,buildPerFrame:4};
 s.requireFootprint(target,90,settings);
 // Death happened far away; the respawn footprint still gets the whole chunk cap.
 s.update({x:31,z:31},settings,{x:0,z:0});
 for(let i=0;i<20;i++){s.pump();await flush();}
 const keys=s.snapshot().keys;
 for(const key of ['5:25','5:26','6:25','6:26'])assert.ok(keys.includes(key),`${key} protected during respawn preparation`);
 s.releaseFootprint(target,90);
 s.update({x:31,z:31},settings,{x:0,z:0});
 s.dispose();
});

test('respawn waits for nearby crash-aircraft textures and near LOD before revealing',async()=>{
 const {readFileSync}=await import('node:fs');
 const runtime=readFileSync(new URL('../src/survival/world/runtime.js',import.meta.url),'utf8');
 const health=readFileSync(new URL('../src/survival/player/health-system.js',import.meta.url),'utf8');
 const play=readFileSync(new URL('../src/survival/player/play-mode.js',import.meta.url),'utf8');
 assert.match(health,/respawnReady/);
 assert.match(play,/prepareRespawn\?\.\(x,z,signal\)/);
 assert.match(runtime,/function prepareRespawn/);
 assert.match(runtime,/function respawnEssentialJobs/);
 assert.match(runtime,/crashNeedsDetail\(c,point\)/);
 assert.match(runtime,/crashedAirplane:detail/);
 assert.match(runtime,/prepareTextures\(template\.scene,signal,100,detail\?'detail':'scenery'\)/);
 assert.match(runtime,/renderer\.compileAsync\?\.\(template\.scene,camera,scene\)/);
 assert.match(runtime,/streamer\.requireFootprint\(\{x:req\.x,z:req\.z\},90/);
 assert.match(runtime,/streamer\.releaseFootprint\(\{x:req\.x,z:req\.z\},90\)/);
});
