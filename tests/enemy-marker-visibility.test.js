import test from 'node:test';
import assert from 'node:assert/strict';
import {createEnemyMarkerRedraw} from '../src/survival/navigation/enemy-marker-redraw.js';
import {createMiniMap} from '../src/survival/navigation/map-views.js';
import {createFullMapView} from '../src/survival/navigation/map-fullmap.js';
import {clearLayerCache,MAP_PALETTE} from '../src/survival/navigation/map-data.js';
const marker=(id='runner',alpha=1)=>({id,type:'runner',x:0,z:1125,alpha});
const bosses=[{id:'bear-home',type:'bear',x:-1250,z:145},{id:'king-home',type:'king',x:-230,z:-1225}];
test('redraw tracking retains pending removals until painted and never mutates event visibility',()=>{
 const tracker=createEnemyMarkerRedraw(),state={detected:[Object.freeze(marker())],bosses};
 tracker.painted(state);
 for(let frame=0;frame<500;frame++)assert.deepEqual(tracker.check(state),{active:true,removed:false});
 assert.equal(state.detected[0].alpha,1);
 const empty={detected:[],bosses};
 for(let frame=0;frame<3;frame++)assert.deepEqual(tracker.check(empty),{active:false,removed:true});
 tracker.painted(empty);assert.deepEqual(tracker.check(empty),{active:false,removed:false});
 assert.equal(empty.bosses,bosses);
 tracker.painted({detected:[marker('a'),marker('b')]});
 assert.deepEqual(tracker.check({detected:[marker('b')]}),{active:true,removed:true});
});
function context(){
 const stack=[],stats={frames:0,red:[],texts:[],ops:[]};
 const base={globalAlpha:1,fillStyle:'',stats,
  setTransform(){stats.frames++;stats.red=[];stats.texts=[];stats.ops=[];},
  save(){stack.push({globalAlpha:this.globalAlpha,fillStyle:this.fillStyle});},
  restore(){Object.assign(this,stack.pop());},
  fill(){stats.ops.push(`fill:${this.fillStyle}`);if(this.fillStyle==='#ff5057')stats.red.push(this.globalAlpha);},
  fillText(text){stats.texts.push(text);},measureText(text){return {width:String(text).length*5};},
  createLinearGradient(){return {addColorStop(){}};},createRadialGradient(){return {addColorStop(){}};},
  createImageData(w,h){return {data:new Uint8ClampedArray(w*h*4)};},
 };
 return new Proxy(base,{get:(o,k)=>k in o?o[k]:()=>{},set:(o,k,v)=>(o[k]=v,true)});
}
function environment(t,dpr){
 const callbacks=new Map(),cleanups=[],restores=[];let serial=0;
 const patch={devicePixelRatio:dpr,
  requestAnimationFrame:fn=>{callbacks.set(++serial,fn);return serial;},cancelAnimationFrame:id=>callbacks.delete(id),
  OffscreenCanvas:class{constructor(w,h){this.width=w;this.height=h;this.ctx=context();}getContext(){return this.ctx;}},
 };
 for(const [key,value] of Object.entries(patch)){
  const original=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  restores.push(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key]);
 }
 t.after(()=>{for(const fn of cleanups)fn();clearLayerCache();for(const fn of restores)fn();});
 const frame=time=>{const batch=[...callbacks.values()];callbacks.clear();for(const fn of batch)fn(time);};
 frame.cleanups=cleanups;return frame;
}
function canvas(w,h){const ctx=context();return {width:0,height:0,getContext:()=>ctx,
 getBoundingClientRect:()=>({width:w,height:h,left:0,top:0}),addEventListener(){},removeEventListener(){},ctx};}
for(const platform of [{name:'desktop',size:160,dpr:1},{name:'mobile',size:122,dpr:2}]){
 test(`${platform.name}: real minimap clears death/expiry on next frame inside throttle and renders fade`,t=>{
  const frame=environment(t,platform.dpr),surface=canvas(platform.size,platform.size);
  let state={detected:[marker()],bosses};
  const mini=createMiniMap({canvas:surface,getFocus:()=>({x:0,z:1125}),getHeading:()=>0,waypoint:{get:()=>null},getEncounters:()=>state});
  frame.cleanups.push(()=>mini.dispose());mini.start();frame(100);
  assert.deepEqual(surface.ctx.stats.red,[1]);
  assert.ok(surface.ctx.stats.ops.lastIndexOf('fill:#ff5057')>surface.ctx.stats.ops.lastIndexOf(`fill:${MAP_PALETTE.player}`),'red dot draws above the overlapping player arrow');
  state={...state,detected:[marker('runner',.5)]};frame(2500);assert.deepEqual(surface.ctx.stats.red,[.5]);
  const before=surface.ctx.stats.frames;state={...state,detected:[]};frame(2501);
  assert.equal(surface.ctx.stats.frames,before+1);assert.deepEqual(surface.ctx.stats.red,[]);
  frame(2502);assert.equal(surface.ctx.stats.frames,before+1,'returns to idle after erasing');
  state={...state,detected:[marker('runner'),marker('second')]};frame(2600);
  assert.equal(surface.ctx.stats.red.length,2);
  state={...state,detected:[marker('second')]};frame(2601);assert.equal(surface.ctx.stats.red.length,1,'death removes one dot even while another remains');
  assert.ok(!surface.ctx.stats.texts.includes('K')&&!surface.ctx.stats.texts.includes('B'),'no new permanent minimap boss reveal');
 });
 test(`${platform.name}: full-map render tracks expiry/death and preserves permanent boss indicators`,t=>{
  const frame=environment(t,platform.dpr),surface=canvas(platform.name==='mobile'?844:1000,platform.name==='mobile'?390:700);
  let state={detected:[marker()],bosses};
  const full=createFullMapView({canvas:surface,getFocus:()=>({x:0,z:1125}),getHeading:()=>0,waypoint:{get:()=>null},getEncounters:()=>state});
  frame.cleanups.push(()=>full.disposeObserver());full.render();assert.deepEqual(surface.ctx.stats.red,[1]);
  assert.ok(surface.ctx.stats.ops.lastIndexOf('fill:#ff5057')>surface.ctx.stats.ops.lastIndexOf(`fill:${MAP_PALETTE.player}`),'red dot draws above the overlapping player arrow and labels');
  state={...state,detected:[marker('runner',.5)]};full.render();assert.deepEqual(surface.ctx.stats.red,[.5]);
  state={...state,detected:[]};assert.deepEqual(full.markerFrame(state),{active:false,removed:true});
  full.render();assert.deepEqual(surface.ctx.stats.red,[]);assert.deepEqual(full.markerFrame(state),{active:false,removed:false});
  assert.ok(surface.ctx.stats.texts.includes('B')&&surface.ctx.stats.texts.includes('K'));
  state={...state,detected:[marker('runner')]};full.render();state={...state,detected:[]};
  assert.equal(full.markerFrame(state).removed,true);full.render();assert.deepEqual(surface.ctx.stats.red,[]);
  assert.ok(surface.ctx.stats.texts.includes('B')&&surface.ctx.stats.texts.includes('K'));
 });
}
