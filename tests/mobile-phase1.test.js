import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createAdaptiveQuality, QUALITY } from '../src/survival/world/quality.js';

const vehicleSource=readFileSync(new URL('../src/survival/vehicle/vehicle-system.js',import.meta.url),'utf8');
const worldSource=readFileSync(new URL('../src/survival/world/runtime.js',import.meta.url),'utf8');
const section=(source,start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));

function loadingHarness() {
  let resolve,reject,loads=0,clones=0,attachments=0;
  const scene={},body={type:{id:'defender'},root:{parent:scene,add(){attachments++;}},attachParts(){}};
  const entry={body,loaded:false,loadPromise:null};
  const context={scene,vehicles:[entry],disposed:false,Promise,
    loadAsset(){loads++;return new Promise((yes,no)=>{resolve=yes;reject=no;});},
    cloneTemplate(){clones++;return {};},ensureArcade(){throw new Error('not a Titan');}};
  runInNewContext(section(vehicleSource,'  function ensureLoaded(entry)','  async function prepare()'),context);
  return {context,entry,body,load:()=>context.ensureLoaded(entry),resolve:()=>resolve(),reject:()=>reject(new Error('network')),
    counts:()=>({loads,clones,attachments})};
}

test('vehicle entry shares one pending promise and attaches exactly one model',async()=>{
  const h=loadingHarness(),first=h.load();
  for(let i=0;i<100;i++) assert.equal(h.load(),first);
  h.resolve();await first;
  assert.deepEqual(h.counts(),{loads:1,clones:1,attachments:1});
  assert.equal(h.entry.loaded,true);assert.equal(h.entry.loadPromise,null);
  await h.load();assert.equal(h.counts().attachments,1);
});

test('failed vehicle load clears its promise and permits one clean retry',async()=>{
  const h=loadingHarness(),first=h.load();h.reject();await assert.rejects(first,/network/);
  assert.equal(h.entry.loadPromise,null);
  const retry=h.load();h.resolve();await retry;
  assert.deepEqual(h.counts(),{loads:2,clones:1,attachments:1});
});

for(const reason of ['disposed','removed entry','replaced body','detached root','superseded request','already loaded']) {
  test(`vehicle load cannot attach after ${reason}`,async()=>{
    const h=loadingHarness(),pending=h.load();
    if(reason==='disposed')h.context.disposed=true;
    if(reason==='removed entry')h.context.vehicles.length=0;
    if(reason==='replaced body')h.entry.body={};
    if(reason==='detached root')h.body.root.parent=null;
    if(reason==='superseded request')h.entry.loadPromise=Promise.resolve();
    if(reason==='already loaded')h.entry.loaded=true;
    h.resolve();await pending;
    assert.equal(h.counts().clones,0);assert.equal(h.counts().attachments,0);
  });
}

test('manual quality revisions synchronize fog and LODs without adaptive tier overrides',()=>{
  const quality=createAdaptiveQuality(false),material=()=>({uniforms:{uTime:{},uFogNear:{},uFogFar:{}}});
  const nodes=[{isLOD:true,name:'terrain-lod',levels:[{},{distance:0}]},
    {isLOD:true,name:'props-pines',userData:{},levels:[{},{distance:0}]},
    {isLOD:true,name:'lake-rods',userData:{rangeFactor:1.4},levels:[{},{distance:0}]}];
  const context={quality,revision:-1,lakeWaterHigh:material(),lakeWaterLow:material(),
    lakeWaterMesh:{},pondMesh:{},lakeWaterTime:12,lakeWaterMaterialLow:false,
    fog:{},lastFocus:{},streamer:{values:()=>[{object:{traverse:fn=>nodes.forEach(fn)}}]},
    flagWindRangeFor:q=>q.name,setFlagWindRange(){},onQuality:q=>{context.pixelRatio=q.pixelRatio;context.callbacks++;},callbacks:0};
  for(const [start,end] of [['  function syncLakeWaterMaterial()','  function lakeWaterVisible()'],
    ['  function applyLodDistances(object)','  // Both gameplay'],
    ['  function applyQualityRevision()','  // B-01 navigation']]) runInNewContext(section(worldSource,start,end),context);
  function check() {
    context.applyQualityRevision();const q=quality.settings;
    assert.equal(context.pixelRatio,q.pixelRatio);
    assert.equal(context.fog.near,q.fogNear);assert.equal(context.fog.far,q.fogFar);
    assert.equal(nodes[0].levels[1].distance,q.lodDistance);
    assert.equal(nodes[1].levels[1].distance,q.propDistance);
    assert.equal(nodes[2].levels[1].distance,q.propDistance*1.4);
    assert.equal(context.pondMesh.material,context.lakeWaterMesh.material);
    assert.equal(context.pondMesh.material,q.name==='low'?context.lakeWaterLow:context.lakeWaterHigh);
    for(const m of [context.lakeWaterHigh,context.lakeWaterLow]) {
      assert.equal(m.uniforms.uFogNear.value,q.fogNear);assert.equal(m.uniforms.uFogFar.value,q.fogFar);
      assert.equal(m.uniforms.uTime.value,12);
    }
    const callbacks=context.callbacks;context.applyQualityRevision();assert.equal(context.callbacks,callbacks);
  }
  check();
  for(let i=0;i<4;i++){quality.cycle();check();}
  assert.equal(quality.settings,QUALITY.high);
  for(let i=0;i<100;i++)quality.sample(45);
  assert.equal(quality.settings.name,'high');check();
  // Guard both live call sites, including the gameplay early-return branch.
  const update=section(worldSource,'  function update(dt,time)','  // Late-bound runtime API');
  assert.equal((update.match(/applyQualityRevision\(\);/g)||[]).length,2);
  assert.ok(update.indexOf('applyQualityRevision();')<update.indexOf('return true;'));
});
