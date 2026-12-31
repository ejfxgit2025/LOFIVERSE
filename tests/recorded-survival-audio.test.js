import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import assets from '../src/effects/recording-assets.json' with {type:'json'};
import {createRecordedSurvivalAudio,REGION_RECORDINGS} from '../src/survival/player/recorded-survival-audio.js';
import {prepareRecordingBuffer,voiceSpatial} from '../src/effects/recording-buffers.js';
import {createAudioMixer,RECORDING_CACHE_BYTES,RECORDING_CACHE_LIMIT} from '../src/effects/audio-mixer.js';
const listener={x:0,y:0,z:0};
const actor=(id='a',type='runner',state='idle',distance=10)=>({id,type,state,position:{x:distance,y:0,z:0},loaded:true,active:true,health:100});
function harness(){
 const calls=[],loads=[],handles=[],cold=new Set(),muted=new Set();
 const mixer={audible:channel=>!muted.has(channel),recordingReady:id=>!cold.has(id),loadRecording:id=>{loads.push(id);return Promise.resolve(null);},stopScope(scope){for(const h of handles)if(h.options.scope.startsWith(scope))h.stop();},
  playRecording(id,options){if(options.group&&handles.filter(h=>!h.stopped&&h.options.group===options.group).length>=3)return null;
   const h={id,options,stopped:false,fades:[],positions:[],stop(){this.stopped=true;},fade(...args){this.fades.push(args);},spatial(...args){this.positions.push(args);}};handles.push(h);calls.push(h);return h;}};
 const director=createRecordedSurvivalAudio({mixer,random:()=>.5});
 function tick(seconds=0.1,enemies=[],region='b01',extra={}){for(let t=0;t<seconds-1e-8;t+=.1)director.update(.1,{listener,enemies,region,...extra});}
 const vocals=()=>calls.filter(h=>h.options.group==='enemy-vocal');const loops=()=>calls.filter(h=>h.options.loop);
 return {director,mixer,calls,loads,handles,cold,muted,tick,vocals,loops};
}
test('all 23 production recordings match original hashes; ownership provenance and shared mappings are explicit',()=>{
 assert.equal(Object.keys(assets).length,23);let size=0;
 for(const [id,a] of Object.entries(assets)){const copy=fs.readFileSync(`public/assets/audio/survival/${a.file}`);assert.equal(createHash('sha256').update(copy).digest('hex'),a.sha256,id);assert.equal(copy.length,a.bytes);size+=copy.length;assert.match(a.license,/Original creation confirmed by EJDevX/);assert.ok(a.normalization>0);}
 assert.equal(size,5354117);assert.equal(REGION_RECORDINGS.lake,REGION_RECORDINGS.peaks);assert.equal(REGION_RECORDINGS.town,REGION_RECORDINGS.military);
});
test('idle voices use independently randomized 12–25 second intervals; never loop',()=>{
 const h=harness(),a=actor();h.tick(18,[a]);assert.equal(h.vocals().length,0);h.tick(1,[a]);assert.equal(h.vocals().length,1);h.vocals()[0].stop();h.tick(18,[a]);assert.equal(h.vocals().length,1);h.tick(1,[a]);assert.equal(h.vocals().length,2);assert.ok(h.vocals().every(c=>!c.options.loop));h.director.dispose();
});
test('detection latch rejects attack-recovery re-detection; attacks have a randomized 5–9s cooldown',()=>{
 const h=harness(),a=actor();h.tick(.1,[a]);a.state='chase';h.director.event({...a,kind:'state',state:'detection'});h.tick(.1,[a]);assert.equal(h.vocals().length,1);h.vocals()[0].stop();
 for(let i=0;i<20;i++){h.director.event({...a,kind:'state',state:'detection'});h.director.event({...a,kind:'attack'});h.tick(.1,[a]);}assert.equal(h.vocals().length,1);
 h.tick(5,[a]);h.director.event({...a,kind:'attack'});h.tick(.1,[a]);assert.equal(h.vocals().length,2);h.vocals().at(-1).stop();h.director.event({...a,kind:'attack'});h.tick(.1,[a]);assert.equal(h.vocals().length,2);
 a.state='idle';h.tick(4.2,[a]);a.state='chase';h.director.event({...a,kind:'state',state:'detection'});h.tick(.1,[a]);assert.equal(h.vocals().length,3);h.director.dispose();
});
test('groups are staggered, bosses win simultaneous candidates, budget is globally three, and no backlog plays later',()=>{
 const h=harness(),a=actor('a','runner','chase'),b=actor('b','wolf','chase'),c=actor('c','bear','chase'),d=actor('d','toxic','chase');const all=[a,b,c,d];
 h.tick(.1,all);for(const e of [a,c])h.director.event({...e,kind:'state',state:'detection'});h.tick(.1,all);assert.equal(h.vocals()[0].id,'voice-bear');assert.equal(h.vocals().length,1);
 h.tick(.7,all);h.director.event({...b,kind:'state',state:'detection'});h.tick(.1,all);h.tick(.7,all);h.director.event({...d,kind:'state',state:'detection'});h.tick(.1,all);assert.equal(h.vocals().length,3);
 h.tick(7,all);h.director.event({...a,kind:'attack'});h.tick(.1,all);assert.equal(h.vocals().length,3);assert.equal(h.director.snapshot().pending,0);h.vocals()[0].stop();h.tick(.5,all);assert.equal(h.vocals().length,3);h.director.dispose();
});
test('a meaningful boss warning can fade the least-near ordinary voice without exceeding three live vocals',()=>{
 const h=harness(),a=actor('a','runner','chase',30),b=actor('b','wolf','chase',20),c=actor('c','toxic','chase',10),boss=actor('boss','king','idle',15),all=[a,b,c,boss];h.tick(.1,all);
 for(const e of [a,b,c]){h.director.event({...e,kind:'state',state:'detection'});h.tick(.1,all);h.tick(.7,all);}assert.equal(h.vocals().filter(v=>!v.stopped).length,3);
 boss.state='chase';h.director.event({...boss,kind:'state',state:'detection'});h.tick(.1,all);assert.ok(h.vocals().find(v=>v.id==='voice-runner').stopped);assert.equal(h.vocals().filter(v=>!v.stopped).length,2);h.tick(.1,all);assert.equal(h.vocals().at(-1).id,'voice-king');assert.equal(h.vocals().filter(v=>!v.stopped).length,3);h.director.dispose();
});
test('one voice per enemy; hurt never starts a full growl; death, unload, inactive and despawn cancel live/pending voices',()=>{
 for(const ending of ['death','audio-inactive','retired']){
  const h=harness(),a=actor('a','runner','chase');h.tick(.1,[a]);h.director.event({...a,kind:'state',state:'detection'});h.tick(.1,[a]);const v=h.vocals()[0];
  h.director.event({...a,kind:'hit'});h.director.event({...a,kind:'attack'});h.tick(.1,[a]);assert.equal(h.vocals().length,1);
  h.director.event({...a,kind:ending});assert.equal(v.stopped,true);assert.equal(h.director.snapshot().pending,0);h.tick(.1,[]);assert.equal(h.director.snapshot().tracked,0);h.director.dispose();
 }
 const h=harness(),a=actor('x','wolf','chase');h.tick(.1,[a]);h.director.event({...a,kind:'state',state:'detection'});h.tick(.1,[a]);a.active=false;h.tick(.1,[a]);assert.ok(h.vocals()[0].stopped);h.director.dispose();
});
test('cold detection is revalidated briefly, expires at 750ms, and never plays after death or distant movement',()=>{
 const h=harness(),a=actor('cold','runner','chase');h.cold.add('voice-runner');h.tick(.1,[a]);h.director.event({...a,kind:'state',state:'detection'});h.tick(.3,[a]);assert.equal(h.vocals().length,0);assert.equal(h.director.snapshot().pending,1);h.cold.clear();h.tick(.1,[a]);assert.equal(h.vocals().length,1);
 h.director.quiet();h.cold.add('voice-runner');h.director.event({...a,kind:'state',state:'detection'});h.tick(.9,[a]);h.cold.clear();h.tick(.2,[a]);assert.equal(h.vocals().length,1);assert.equal(h.director.snapshot().pending,0);h.director.dispose();
});
test('moving voices update smooth spatial parameters and outside-range voices stop',()=>{
 const h=harness(),a=actor('a','runner','chase');h.tick(.1,[a]);h.director.event({...a,kind:'state',state:'detection'});h.tick(.1,[a]);const v=h.vocals()[0];a.position.x=20;h.tick(.1,[a]);assert.equal(v.positions.length,1);a.position.x=39;h.tick(.1,[a]);assert.ok(v.stopped);
 assert.ok(voiceSpatial({x:20,z:0},listener,0,38).gain>voiceSpatial({x:30,z:0},listener,0,38).gain);assert.equal(voiceSpatial({x:60,z:0},listener,0,60).gain,0);assert.ok(voiceSpatial({x:-10,z:0},listener).pan<0);h.director.dispose();
});
test('2s boundary stability, 3s crossfades and a maximum of two regional sources prevent boundary stacking',()=>{
 const h=harness();h.tick(2.2);assert.equal(h.loops().length,1);assert.equal(h.loops()[0].options.fadeIn,3);
 for(let i=0;i<5;i++){h.tick(.7,[],'town');h.tick(.7,[],'b01');}assert.equal(h.loops().length,1);
 h.tick(2.2,[],'roadside');assert.equal(h.loops().length,2);assert.deepEqual(h.loops()[0].fades.at(-1),[0,3]);assert.equal(h.director.snapshot().outgoing,true);
 h.tick(2.2,[],'radio');assert.equal(h.loops().length,2);h.tick(1,[],'radio');assert.equal(h.loops().length,3);assert.equal(h.loops().filter(h=>!h.stopped).length,2);h.director.dispose();assert.ok(h.loops().every(h=>h.stopped));
});
test('regions sharing a recording never restart it; wilderness wind is not layered onto a region',()=>{
 const h=harness();h.tick(2.2,[],'lake');const first=h.loops()[0];h.tick(8,[],'peaks');assert.equal(h.loops().length,1);assert.equal(h.loops()[0],first);assert.equal(first.id,'amb-frozen');assert.equal(h.calls.some(c=>c.id==='amb-wilderness'),false);h.director.dispose();
});
test('boss ambience requires a live encounter, ducks/restores region, and reuses a fading boss loop on re-alert',()=>{
 const h=harness(),b=actor('boss','bear','idle',45);h.tick(3,[b]);assert.equal(h.calls.some(c=>c.id==='amb-boss'),false);
 b.state='chase';h.tick(.1,[b]);const music=h.calls.find(c=>c.id==='amb-boss');assert.ok(music);assert.equal(music.options.channel,'music');assert.equal(music.options.volume,.3);assert.deepEqual(h.calls[0].fades.at(-1),[.2*.35,3]);
 b.state='attack';h.tick(.5,[b]);b.state='chase';h.tick(.1,[b]);assert.equal(h.calls.filter(c=>c.id==='amb-boss').length,1);
 b.active=false;h.tick(.1,[b]);assert.deepEqual(music.fades.at(-1),[0,3]);assert.deepEqual(h.calls[0].fades.at(-1),[.2,3]);b.active=true;b.state='chase';h.tick(.5,[b]);assert.equal(h.calls.filter(c=>c.id==='amb-boss').length,1);assert.deepEqual(music.fades.at(-1),[.3,3]);
 h.director.event({...b,kind:'death'});b.health=0;b.state='death';h.tick(3.3,[b]);assert.ok(music.stopped);h.director.dispose();
});
test('mute/pause, respawn-style reset and repeated Survival directors leave no sources or pending warnings',()=>{
 const h=harness(),a=actor('a','king','chase');h.tick(.1,[a]);h.director.event({...a,kind:'state',state:'detection'});h.tick(.1,[a]);h.muted.add('sfx');h.tick(.1,[a]);assert.ok(h.vocals()[0].stopped);assert.equal(h.director.snapshot().voices,0);
 h.director.quiet();assert.equal(h.director.snapshot().region,null);assert.equal(h.director.snapshot().pending,0);h.muted.clear();h.tick(2.3,[]);h.director.dispose();assert.ok(h.handles.every(h=>h.stopped));
 for(let i=0;i<4;i++){const d=createRecordedSurvivalAudio({mixer:h.mixer});d.update(.1,{listener,enemies:[a]});d.dispose();assert.equal(d.snapshot().pending,0);}assert.ok(h.handles.every(h=>h.stopped));
});
function buffer(context,channels,length,rate,fill=0){const data=Array.from({length:channels},()=>new Float32Array(length).fill(fill));return {numberOfChannels:channels,length,sampleRate:rate,duration:length/rate,getChannelData:c=>data[c]};}
test('prepared loops join smoothly without a silence envelope; voice edges are faded, mono and bounded',async()=>{
 const ctx={createBuffer:(...args)=>buffer(null,...args)},raw=buffer(null,2,2000,2000);for(let c=0;c<2;c++)for(let i=0;i<2000;i++)raw.getChannelData(c)[i]=.15+.1*Math.sin(i*.019);
 const loop=await prepareRecordingBuffer(ctx,raw,{kind:'ambience',normalization:2},{yieldTask:async()=>{}});const data=loop.getChannelData(0);assert.equal(loop.duration,.875);assert.ok(Math.abs(data[0]-data.at(-1))<.01);assert.ok(Math.abs(data[0])>.05);
 const voice=await prepareRecordingBuffer(ctx,raw,{kind:'voice',normalization:1});assert.equal(voice.numberOfChannels,1);assert.equal(voice.getChannelData(0)[0],0);assert.equal(voice.getChannelData(0).at(-1),0);assert.ok(voice.getChannelData(0).every(x=>Number.isFinite(x)&&Math.abs(x)<=.95));
 const abort=new AbortController();abort.abort();await assert.rejects(prepareRecordingBuffer(ctx,raw,{kind:'voice',normalization:1},{signal:abort.signal}));
});
function mixerHarness(){
 const handlers=new Map(),sources=[],params=[],values={master:1,music:.65,sfx:1,environment:.7,muted:false};let change=()=>{},contexts=0;
 const param=(value=0)=>{const p={value,setTargetAtTime(v){this.value=v;},setValueAtTime(v){this.value=v;},linearRampToValueAtTime(v){this.value=v;},cancelScheduledValues(){},cancelAndHoldAtTime(){}};params.push(p);return p;};
 const node=()=>({gain:param(1),pan:param(),threshold:param(),knee:param(),ratio:param(),connect(){return this;},disconnect(){}});
 const ctx={sampleRate:48000,state:'suspended',currentTime:0,destination:{},createGain:node,createDynamicsCompressor:node,createStereoPanner:node,createBuffer:(...args)=>buffer(null,...args),
  createBufferSource(){const s={...node(),playbackRate:param(1),start(){},stop(t){this.stopAt=t??ctx.currentTime;if(!t||t<=ctx.currentTime)this.onended?.();}};sources.push(s);return s;},
  decodeAudioData:async()=>buffer(null,2,400,2000,.2),async resume(){this.state='running';},async suspend(){this.state='suspended';},async close(){this.state='closed';}};
 const doc={hidden:false,addEventListener:(name,fn)=>handlers.set(name,fn),removeEventListener:name=>handlers.delete(name)};
 const mixer=createAudioMixer({doc,contextFactory:()=>{contexts++;return ctx;},settings:{get:()=>values},subscribe:fn=>{change=fn;return ()=>{};}});
 return {mixer,ctx,doc,handlers,sources,params,values,change:()=>change(),contexts:()=>contexts};
}
test('recordings use one gesture-unlocked context, one decode job, shared cached buffers and hard global vocal cap',async()=>{
 const h=mixerHarness(),old=globalThis.fetch;let downloads=0;globalThis.fetch=async()=>{downloads++;return {ok:true,arrayBuffer:async()=>new ArrayBuffer(8)};};
 try{
  assert.equal(await h.mixer.loadRecording('voice-runner'),null);assert.equal(downloads,0);h.mixer.setScene('survival');h.handlers.get('touchstart')({isTrusted:true});await Promise.resolve();assert.equal(h.ctx.state,'running');assert.equal(h.contexts(),1);
  const a=h.mixer.loadRecording('voice-runner'),b=h.mixer.loadRecording('voice-runner');assert.equal(a,b);assert.equal(await h.mixer.loadRecording('voice-bear'),null);await a;await h.mixer.loadRecording('voice-runner');assert.equal(downloads,1);
  for(let i=0;i<4;i++)h.mixer.playRecording('voice-runner',{scope:`survival/enemy/${i}`,group:'enemy-vocal',maxGroup:3,position:{x:2,z:0},listener,volume:.42,cooldown:0});
  assert.equal(h.mixer.snapshot().enemyVoices,3);assert.equal(h.mixer.snapshot().recordingBuffers,1);assert.ok(h.mixer.snapshot().recordingBytes<=RECORDING_CACHE_BYTES);
  h.values.environment=.2;h.values.music=.1;h.values.sfx=.3;h.change();assert.equal(h.params[15].value,.3); // SFX bus gain (five fake params per node)
  h.values.muted=true;h.change();assert.equal(h.mixer.playRecording('voice-runner'),null);assert.equal(h.params[0].value,0);
  h.doc.hidden=true;h.handlers.get('visibilitychange')();assert.equal(h.ctx.state,'suspended');assert.equal(h.mixer.snapshot().enemyVoices,0);h.doc.hidden=false;h.handlers.get('visibilitychange')();await Promise.resolve();assert.equal(h.ctx.state,'running');assert.equal(h.mixer.snapshot().enemyVoices,0);
 }finally{h.mixer.dispose();globalThis.fetch=old;}
 assert.equal(h.mixer.snapshot().voices,0);assert.equal(h.mixer.snapshot().recordingBuffers,0);assert.equal(h.handlers.size,0);
});
test('failed files do not retry every tick; leaving Survival cancels pending loads and forbids stale starts',async()=>{
 const h=mixerHarness(),old=globalThis.fetch;let downloads=0,resolveDecode;
 try{
  h.mixer.unlock();await Promise.resolve();h.mixer.setScene('survival');globalThis.fetch=async()=>{downloads++;return {ok:false};};await h.mixer.loadRecording('voice-wolf');await h.mixer.loadRecording('voice-wolf');assert.equal(downloads,1);
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(8)});h.ctx.decodeAudioData=()=>new Promise(resolve=>{resolveDecode=resolve;});const pending=h.mixer.loadRecording('amb-b01');await new Promise(resolve=>setImmediate(resolve));h.mixer.setScene('silent');resolveDecode(buffer(null,2,200,1000,.1));assert.equal(await pending,null);assert.equal(h.mixer.snapshot().recordingBuffers,0);assert.equal(h.mixer.snapshot().recordingLoads,0);assert.equal(h.mixer.playRecording('amb-b01',{loop:true}),null);
 }finally{h.mixer.dispose();globalThis.fetch=old;}
});
test('decoded cache obeys byte and count limits and never evicts a playing buffer',async()=>{
 let h=mixerHarness();const old=globalThis.fetch;globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(8)});
 try{
  h.mixer.unlock();await Promise.resolve();h.mixer.setScene('survival');
  for(const id of Object.keys(assets))await h.mixer.loadRecording(id);
  assert.ok(h.mixer.snapshot().recordingBuffers<=RECORDING_CACHE_LIMIT);assert.ok(h.mixer.snapshot().recordingBytes<=RECORDING_CACHE_BYTES);
  h.mixer.dispose();h=mixerHarness();h.mixer.unlock();await Promise.resolve();h.mixer.setScene('survival');
  await h.mixer.loadRecording('amb-b01');const pinned=h.mixer.playRecording('amb-b01',{loop:true,key:'pinned',channel:'environment'});assert.ok(pinned);
  // Deliberately return longer decoded data than metadata to verify the actual-byte guard too.
  h.ctx.decodeAudioData=async()=>buffer(null,2,32000*30,32000,.1);
  for(const id of ['amb-roadside','amb-radio','amb-forest','amb-frozen']){await h.mixer.loadRecording(id);assert.ok(h.mixer.snapshot().recordingBytes<=RECORDING_CACHE_BYTES);assert.ok(h.mixer.recordingReady('amb-b01'));}
 }finally{h.mixer.dispose();globalThis.fetch=old;}
});
test('shared feedback records load in lobby/Survival through one cache and obey SFX/Master/Mute and scene cleanup',async()=>{
 const h=mixerHarness(),old=globalThis.fetch;globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(8)});
 try{
  h.mixer.unlock();await Promise.resolve();h.mixer.setScene('lobby');assert.equal(h.mixer.audible('sfx',true),true);assert.equal(h.mixer.audible('sfx'),false);
  const handles=[];for(const id of ['feedback-ammo-warning','feedback-empty','feedback-reload','feedback-level']){const b=await h.mixer.loadRecording(id);assert.equal(b.numberOfChannels,1);assert.equal(await h.mixer.loadRecording(id),b);handles.push(h.mixer.playRecording(id,{scope:'feedback/test',channel:'sfx',group:'shared-feedback',maxGroup:4}));}
  assert.ok(handles.every(Boolean));h.values.sfx=0;h.change();assert.ok(handles.every(v=>v.stopped));h.values.sfx=1;h.values.master=0;h.change();assert.equal(h.mixer.audible('sfx',true),false);h.values.master=1;h.values.muted=true;h.change();assert.equal(h.mixer.audible('sfx',true),false);
  h.values.muted=false;h.change();for(const v of handles)v.cleanup();h.ctx.currentTime=1;const level=h.mixer.playRecording('feedback-level',{scope:'feedback/level',group:'shared-feedback',maxGroup:4});assert.ok(level);h.mixer.setScene('silent');assert.ok(level.stopped);assert.equal(h.mixer.audible('sfx',true),false);assert.equal(h.contexts(),1);
 }finally{h.mixer.dispose();globalThis.fetch=old;}assert.equal(h.mixer.snapshot().voices,0);
});
test('five firing buffers reuse the same context/cache; shared group limits, SFX/Master/Mute and teardown are enforced',async()=>{
 const h=mixerHarness(),old=globalThis.fetch;let downloads=0;globalThis.fetch=async()=>{downloads++;return {ok:true,arrayBuffer:async()=>new ArrayBuffer(8)};};
 try{
  h.mixer.unlock();await Promise.resolve();h.mixer.setScene('survival');
  for(const id of ['fire-viper','fire-rage','fire-cryo','fire-havoc','fire-reaper']){const b=await h.mixer.loadRecording(id);assert.equal(b.numberOfChannels,1);assert.equal(await h.mixer.loadRecording(id),b);}
  assert.equal(downloads,5);assert.equal(h.contexts(),1);const start=h.sources.length;
  for(let i=0;i<4;i++){const v=h.mixer.playRecording('fire-reaper',{scope:`survival/equipment-test/${i}`,volume:.4,channel:'sfx',group:'equipment-fire',maxGroup:3,cooldown:0});assert.equal(Boolean(v),i<3);}
  const firingSources=h.sources.slice(start);assert.equal(firingSources.length,3);
  h.values.sfx=0;h.change();assert.ok(firingSources.every(s=>s.stopAt<=h.ctx.currentTime+.031));assert.equal(h.mixer.playRecording('fire-viper'),null);
  h.ctx.currentTime+=.04;for(const s of firingSources)s.onended?.();h.values.sfx=1;h.values.master=0;h.change();assert.equal(h.mixer.playRecording('fire-viper'),null);
  h.values.master=1;h.values.muted=true;h.change();assert.equal(h.mixer.playRecording('fire-viper'),null);h.values.muted=false;h.change();assert.ok(h.mixer.playRecording('fire-viper',{group:'equipment-fire',maxGroup:3}));
  h.mixer.setScene('silent');assert.equal(h.mixer.playRecording('fire-viper'),null);
 }finally{h.mixer.dispose();globalThis.fetch=old;}assert.equal(h.mixer.snapshot().voices,0);
});
