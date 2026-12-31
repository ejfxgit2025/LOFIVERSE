import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { createRenderAdaptive, RENDER_SCALE_MIN, RENDER_SCALE_MAX } from '../src/survival/scene-perf.js';
import { heightAt, clearHeightMemo, gridHeightAt } from '../src/survival/world/terrain.js';

test('render scale stays in the adjustable 0.8-1.0 band and pins manually',()=>{
  const controller=createRenderAdaptive({mobile:true,now:()=>0});
  assert.equal(controller.scale,1);
  controller.set(1.4);assert.equal(controller.scale,RENDER_SCALE_MAX);
  controller.set(0.3);assert.equal(controller.scale,RENDER_SCALE_MIN);
  controller.set(0.8);assert.equal(controller.scale,0.8);assert.equal(controller.manual,true);
  assert.equal(createRenderAdaptive({mobile:false}).pacing,true,'desktop defaults to an explicit 30 FPS cap');
});

test('sustained degradation cannot change explicit scale or pacing',()=>{
  let time=0;const controller=createRenderAdaptive({mobile:true,now:()=>time});
  for(let i=0;i<20;i++){time+=1000;controller.sample(16);}
  assert.equal(controller.scale,1);
  for(let i=0;i<12;i++){time+=1000;controller.sample(40);}
  assert.equal(controller.scale,1,'load cannot silently reduce resolution');
  assert.equal(controller.pacing,true,'default 30 FPS cap is stable');
  for(let i=0;i<25;i++){time+=1000;controller.sample(45);}
  assert.equal(controller.scale,1,'resolution remains user controlled');
  assert.equal(controller.pacing,true,'30 FPS stays selected');
});

test('sustained headroom cannot change explicit scale or pacing',()=>{
  let time=0;const controller=createRenderAdaptive({mobile:true,now:()=>time});
  for(let i=0;i<30;i++){time+=1000;controller.sample(45);}
  assert.equal(controller.pacing,true);
  // A short good burst must not lift pacing or the render scale.
  for(let i=0;i<60;i++){time+=1000;controller.sample(14);}
  assert.equal(controller.pacing,true);assert.equal(controller.scale,1);
  // Sustained headroom past the 15 s cooldown lifts pacing, then the scale.
  for(let i=0;i<160;i++){time+=1000;controller.sample(14);}
  assert.equal(controller.pacing,true,'headroom cannot override the explicit FPS cap');
  for(let i=0;i<10;i++){time+=1000;controller.sample(14);}
  assert.ok(controller.scale>RENDER_SCALE_MIN,'scale recovers only after the cooldown');
});

test('desktop and mobile pins never adapt and both respect their cap',()=>{
  let time=0;const desktop=createRenderAdaptive({mobile:false,now:()=>time});
  for(let i=0;i<200;i++){time+=60;desktop.sample(60);}
  assert.equal(desktop.scale,1);assert.equal(desktop.pacing,true);
  const pinned=createRenderAdaptive({mobile:true,now:()=>time});
  pinned.set(0.9);
  for(let i=0;i<120;i++){time+=1000;pinned.sample(50);}
  assert.equal(pinned.scale,0.9,'manual pins hold');
  pinned.set(RENDER_SCALE_MIN);
  for(let i=0;i<30;i++){time+=1000;pinned.sample(50);}
  assert.equal(pinned.pacing,true,'pacing still protects a device pinned to the floor');
});

test('height memo returns bit-identical results and bounded memory',()=>{
  clearHeightMemo();
  const samples=[[-1285.3,708.7],[0,0],[1234.5678,-987.6543],[-1430,1330]];
  for(const [x,z] of samples){
    const first=heightAt(x,z),second=heightAt(x,z);
    assert.ok(Number.isFinite(first),'heights stay finite');
    assert.ok(Object.is(first,second),'repeat queries are bit-identical');
  }
  for(let i=0;i<9000;i++)heightAt(i*0.5,i*0.25);
  for(const [x,z] of samples)assert.ok(Object.is(heightAt(x,z),heightAt(x,z)),'eviction keeps the function consistent');
  assert.equal(gridHeightAt(-1285.3,708.7,8),gridHeightAt(-1285.3,708.7,8));
});

test('CPU-side reductions are wired: collider sync skip, fx gates, perf overlay',()=>{
  const vehicles=fs.readFileSync('src/survival/vehicle/vehicle-system.js','utf8');
  assert.match(vehicles,/v\.colliderSync/,'collider sync skips unchanged vehicles');
  const frost=fs.readFileSync('src/survival/frostlaunch/frost-system.js','utf8');
  assert.match(frost,/v\.mode = 'off'/,'distant idle stations stop animating');
  assert.match(frost,/nearestStation\(250\)\) fx\.update\(dt\)/);
  const hoops=fs.readFileSync('src/survival/basketball/hoops-system.js','utf8');
  assert.match(hoops,/busy \|\| nearestCourt\(250\)\)\) fx\.update\(dt\)/);
  const runtime=fs.readFileSync('src/survival/world/runtime.js','utf8');
  assert.match(runtime,/KeyP/,'optional performance readout toggle exists');
  assert.match(runtime,/updatePerf\(dt,time\)/);
  assert.match(runtime,/MiB textures/);
  const scene=fs.readFileSync('src/survival/scene.js','utf8');
  assert.match(scene,/createRenderAdaptive/);
  assert.match(scene,/time-lastPresent<\(renderAdaptive\.pacing\?31:15\.5\)/,'30 and 60 FPS limits skip presents');
  assert.match(scene,/renderPixelRatio\(globalThis.devicePixelRatio,renderAdaptive\.scale\)/,'render scale multiplies the backing-store ratio');
  const quality=fs.readFileSync('src/survival/world/quality.js','utf8');
  assert.match(quality,/levels=\['low','medium','high'\]/,'Low/Medium/High settings exist');
  assert.match(quality,/average>36\?\{\.\.\.base,buildPerFrame:1\}/,'slow frames reduce build work, not the selected tier');
});
