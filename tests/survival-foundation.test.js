import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSurvivalFlow } from '../src/navigation/survival-flow.js';
import { createAssetCache, createGLBAssetCache, disposeGLTF } from '../src/survival/asset-cache.js';
import { SURVIVAL_ASSETS } from '../src/survival/assets.js';
import { mountSurvivalScene } from '../src/survival/scene.js';

const profile = () => ({ nickname:'SavedLofi',playerId:'unchanged',progress:{ level:7,xp:432,xpRequired:1500,lofiGold:27 } });
function flowHarness(loadScene) {
  const player=profile(), before=JSON.stringify(player), screens=[], pauses=[], states=[];
  let disposed=0, blocked=false, loads=0;
  const instance={ setPaused:value => pauses.push(['scene',value]),dispose:() => disposed++,snapshot:() => ({ initialized:true }) };
  const flow=createSurvivalFlow({ loadScene:() => { loads++; return loadScene ? loadScene() : Promise.resolve({ mountSurvivalScene:({ profile }) => { assert.equal(profile,player); return instance; } }); },
    getProfile:() => player, showScreen:name => screens.push(name),setLobbyPaused:value => pauses.push(['lobby',value]),
    isBlocked:() => blocked,onState:state => states.push(state) });
  return { flow,player,before,screens,pauses,states,instance,get loads() { return loads; },get disposed() { return disposed; },block:value => { blocked=value; } };
}

test('Survival entry is lazy, deduplicated, read-only and returns cleanly to Base', async () => {
  const h=flowHarness();
  assert.equal(h.loads,0); assert.equal(h.flow.snapshot().phase,'idle');
  const entry=h.flow.enter(); h.flow.enter();
  assert.equal(h.loads,1); assert.equal(h.flow.snapshot().phase,'loading');
  await entry;
  assert.equal(h.flow.snapshot().phase,'ready');
  h.flow.setPaused(true); h.flow.setPaused(false);
  h.flow.leave(); h.flow.leave();
  assert.equal(h.disposed,1);
  assert.deepEqual(h.screens,['survival','survivor-base']);
  assert.deepEqual(h.pauses.at(-1),['lobby',false]);
  assert.equal(JSON.stringify(h.player),h.before);
  await h.flow.enter(); h.flow.leave(); assert.equal(h.disposed,2);
  h.block(true); await h.flow.enter(); assert.equal(h.flow.snapshot().phase,'idle');
});

test('return during module loading cancels entry without creating a late renderer', async () => {
  let release, mounts=0;
  const h=flowHarness(() => new Promise(resolve => { release=resolve; }));
  const entry=h.flow.enter(); h.flow.leave();
  release({ mountSurvivalScene:() => { mounts++; return h.instance; } });
  await entry;
  assert.equal(mounts,0); assert.equal(h.flow.snapshot().phase,'idle');
  // Survivor Base is kept on screen during preparation, so a cancelled entry
  // leaves the player exactly where they were with no screen swap at all.
  assert.deepEqual(h.screens,['survival','survivor-base']);
});

test('late scene completion is disposed and cannot reopen a cancelled visit', async () => {
  let release;
  const h=flowHarness(() => Promise.resolve({ mountSurvivalScene:() => new Promise(resolve => { release=resolve; }) }));
  const entry=h.flow.enter();
  // Deadline racing adds promise turns; wait until the mount actually started.
  for(let i=0;i<8&&!release;i++)await Promise.resolve();
  assert.equal(typeof release,'function');h.flow.leave();
  release(h.instance); await entry;
  assert.equal(h.disposed,1); assert.equal(h.flow.snapshot().phase,'idle');
  assert.equal(h.screens.at(-1),'survivor-base');
});

test('WebGL/module failures retain functional return navigation and profile data', async () => {
  const h=flowHarness(() => Promise.reject(new Error('WebGL unavailable')));
  await h.flow.enter();
  assert.equal(h.flow.snapshot().phase,'error');
  h.flow.leave(); assert.equal(h.flow.snapshot().phase,'idle');
  assert.equal(h.screens.at(-1),'survivor-base'); assert.equal(JSON.stringify(h.player),h.before);
});

test('asset cache deduplicates requests, retries failures and disposes cached resources', async () => {
  let calls=0, failures=1, disposed=0;
  const cache=createAssetCache({ load:async key => { calls++; if (failures--) throw new Error('network'); return { key }; },dispose:() => disposed++ });
  const first=cache.get('lofi'); assert.equal(first,cache.get('lofi'));
  await assert.rejects(first,/network/); assert.equal(cache.snapshot().entries,0);
  const ready=await cache.get('lofi'); assert.equal(await cache.get('lofi'),ready); assert.equal(calls,2);
  cache.clear(); cache.clear(); assert.equal(disposed,1); assert.equal(cache.snapshot().entries,0);
});

test('clearing pending assets disposes late results instead of repopulating the cache', async () => {
  let release, disposed=0;
  const cache=createAssetCache({ load:() => new Promise(resolve => { release=resolve; }),dispose:() => disposed++ });
  const pending=cache.get('asset'); await Promise.resolve(); cache.clear(); release({});
  await assert.rejects(pending,/cancelled/); assert.equal(disposed,1); assert.equal(cache.snapshot().entries,0);
});

test('GLB instances clone independent hierarchies while sharing one read-only template load', async () => {
  let loads=0;
  const template={ scene:{ name:'supplied-model',traverse() {} },animations:[] };
  const cache=createGLBAssetCache({ manifest:{ lofi:{ url:'./assets/survival/lofi.glb' } },
    load:async url => { assert.equal(url,'./assets/survival/lofi.glb'); loads++; return template; },clone:scene => ({ source:scene }) });
  const [a,b]=await Promise.all([cache.instantiate('lofi'),cache.instantiate('lofi')]);
  assert.equal(loads,1); assert.notEqual(a.scene,b.scene); assert.equal(a.animations,template.animations);
  await assert.rejects(cache.load('unknown'),RangeError); assert.equal(loads,1);
  assert.ok(Object.keys(SURVIVAL_ASSETS).length>0);
  // Every level resolves to exactly one GLB served from the survival folder.
  // World props are named world-*; the playable character (lofi:mid) is not,
  // so the prefix is asserted per asset family rather than globally.
  assert.ok(Object.keys(SURVIVAL_ASSETS).every(key=>{
    const url=SURVIVAL_ASSETS[key].url;
    if(!/^[a-zA-Z]+:(mid|far)$/.test(key)) return false;
    if(!/^\.\/assets\/survival\/[A-Za-z0-9-]+\.glb$/.test(url)) return false;
    return key.startsWith('lofi:')||/^world-/.test(url.split('/').pop());
  }));
  // The character is a single rigged level, so it must be registered exactly once.
  assert.ok(SURVIVAL_ASSETS['lofi:mid'],'lofi:mid registered');
  assert.ok(!SURVIVAL_ASSETS['lofi:far'],'no duplicate far level for the character');
  cache.clear();
});

test('shared template geometry, material and texture resources are disposed only once', () => {
  const calls=[];
  const texture={ isTexture:true,dispose:() => calls.push('texture'),source:{ data:{ close:() => calls.push('bitmap') } } };
  const mesh={ geometry:{ dispose:() => calls.push('geometry') },material:{ map:texture,dispose:() => calls.push('material') } };
  disposeGLTF({ scene:{ traverse(fn) { fn(mesh); fn(mesh); } } });
  assert.deepEqual(calls,['geometry','material','texture','bitmap']);
});

test('3D scene caps mobile density, pauses, restores contexts and releases its renderer/world', async t => {
  const globals=['ResizeObserver','requestAnimationFrame','cancelAnimationFrame'];
  const previous=new Map(globals.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  let disconnected=0;
  Object.defineProperty(globalThis,'ResizeObserver',{ configurable:true,value:class { observe() {} disconnect() { disconnected++; } } });
  Object.defineProperty(globalThis,'requestAnimationFrame',{ configurable:true,value:()=>1 });
  Object.defineProperty(globalThis,'cancelAnimationFrame',{ configurable:true,value:()=>{} });
  t.after(() => { for (const [key,descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis,key,descriptor); else delete globalThis[key];
  }});
  const canvas=Object.assign(new EventTarget(),{ width:0,height:0,setAttribute() {},remove() { this.removed=true; } });
  const status=[], player=profile(), before=JSON.stringify(player);
  let draws=0,disposals=0,losses=0,ratio,worldDisposed=0;
  const renderer={ domElement:canvas,info:{ memory:{ geometries:0,textures:0 } },
    setPixelRatio:value => { ratio=value; },setSize:(w,h) => { canvas.width=w*ratio; canvas.height=h*ratio; },
    render:() => draws++,dispose:() => disposals++,forceContextLoss:() => losses++ };
  const container={ append() {},getBoundingClientRect:() => ({ width:896,height:414 }) };
  const runtime=await mountSurvivalScene({ profile:player,container,mobile:true,loadThree:async () => THREE,createRenderer:() => renderer,
    createWorld:()=>({ update:()=>false,setPaused() {},snapshot:()=>({ chunks:{ loaded:0 } }),dispose:()=>worldDisposed++ }),
    onStatus:value => status.push(value) });
  assert.ok(ratio<=1.5); assert.equal(runtime.camera.aspect,896/414);
  assert.equal(runtime.snapshot().worldLoaded,true); assert.equal(runtime.scene.children.some(node => node.isMesh),false);
  assert.equal(runtime.snapshot().player.gold,27); assert.equal(runtime.snapshot().player.level,7);
  assert.equal(runtime.firstFramePresented,false,'an empty rendered frame must not reveal gameplay');
  await assert.rejects(runtime.whenReady({timeoutMs:0}),/timed out/);
  assert.equal(draws,1); runtime.setPaused(true); runtime.render(); assert.equal(draws,1);
  const lost=new Event('webglcontextlost',{ cancelable:true }); canvas.dispatchEvent(lost); assert.equal(lost.defaultPrevented,true);
  canvas.dispatchEvent(new Event('webglcontextrestored')); assert.equal(draws,1);
  runtime.setPaused(false); assert.equal(draws,2);
  runtime.dispose(); runtime.dispose(); runtime.render();
  assert.equal(worldDisposed,1);
  await assert.rejects(runtime.whenReady(),/cancelled/);
  assert.equal(disposals,1); assert.equal(losses,1); assert.equal(disconnected,1); assert.equal(canvas.removed,true);
  assert.deepEqual(status,['context-lost','ready']); assert.equal(JSON.stringify(player),before);
});
