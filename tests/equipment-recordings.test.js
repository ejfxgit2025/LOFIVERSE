import test from 'node:test';
import assert from 'node:assert/strict';
import {createEquipmentAudio,EQUIPMENT_RECORDINGS,FIRING_VOICE_LIMIT,FIRING_VOLUME} from '../src/survival/player/frost-equipment-audio.js';
import {prepareRecordingBuffer} from '../src/effects/recording-buffers.js';
import assets from '../src/effects/recording-assets.json' with {type:'json'};
function fixture(){
 let time=0,enabled=true,full=false;const ready=new Set(),loads=[],calls=[],procedural=[],handles=[];
 const live=()=>handles.filter(h=>!h.stopped||h.ends>time);
 const mixer={audible:()=>enabled,recordingReady:id=>ready.has(id),loadRecording:id=>{loads.push(id);return Promise.resolve(null);},unlock(){},
  play:(id,options)=>{procedural.push({id,options});return null;},stopScope(scope,fade){for(const h of handles)if(h.options.scope.startsWith(scope))h.stop(fade);},
  playRecording(id,options){if(full||live().filter(h=>h.options.group===options.group).length>=options.maxGroup)return null;
   const h={id,options,stopped:false,ends:Infinity,stop(fade=0){if(!this.stopped){this.stopped=true;this.ends=time+fade*1000;}}};calls.push(h);handles.push(h);return h;}};
 const audio=createEquipmentAudio({mixer,now:()=>time});return {audio,mixer,ready,loads,calls,procedural,live,set time(t){time=t;},get time(){return time;},set enabled(v){enabled=v;},set full(v){full=v;}};
}
test('all five fictional items map to their supplied MP3; selection/preparation never fires',()=>{
 const f=fixture();assert.deepEqual(Object.values(EQUIPMENT_RECORDINGS),['fire-viper','fire-rage','fire-cryo','fire-havoc','fire-reaper']);
 for(const [equipment,id] of Object.entries(EQUIPMENT_RECORDINGS)){
  assert.equal(assets[id].kind,'fire');assert.equal(assets[id].original,`${equipment.slice(6,7).toUpperCase()}${equipment.slice(7)}.mp3`);
  f.time+=200;f.audio.update(equipment);assert.equal(f.loads.filter(id=>id.startsWith('fire-')).at(-1),id);assert.equal(f.calls.length,0);
 }
 f.audio.dispose();
});
test('recorded firing replaces rather than layers procedural firing, with bounded level/SFX routing',()=>{
 for(const [equipment,id] of Object.entries(EQUIPMENT_RECORDINGS)){
  const f=fixture();f.ready.add(id);assert.equal(f.audio.play(equipment),null,'unselected previews cannot play');f.audio.update(equipment);const voice=f.audio.play(equipment);
  assert.equal(voice.id,id);assert.equal(f.calls.length,1);assert.equal(f.procedural.length,0);assert.equal(voice.options.channel,'sfx');assert.equal(voice.options.volume,FIRING_VOLUME);assert.equal(voice.options.loop,undefined);assert.equal(voice.options.maxGroup,FIRING_VOICE_LIMIT);f.audio.dispose();
 }
});
test('same-instant duplicate shot calls are ignored; held rapid fire retains at most two bodies and one fading handoff',()=>{
 const f=fixture();f.ready.add('fire-reaper');f.audio.update('frost-reaper');f.audio.play('frost-reaper');assert.equal(f.audio.play('frost-reaper'),null);assert.equal(f.calls.length,1);
 for(let i=1;i<=40;i++){f.time=i*95;assert.ok(f.audio.play('frost-reaper'));assert.ok(f.live().length<=3);assert.ok(f.live().filter(v=>!v.stopped).length<=2);}
 assert.equal(f.procedural.length,0);f.audio.dispose();f.time+=50;assert.equal(f.live().length,0);
});
test('two audio owners still share the hard firing-group cap, and global source rejection never queues a later shot',()=>{
 const f=fixture(),other=createEquipmentAudio({mixer:f.mixer,now:()=>f.time});f.ready.add('fire-viper');f.ready.add('fire-rage');f.audio.update('frost-viper');other.update('frost-rage');
 f.audio.play('frost-viper');other.play('frost-rage');f.time=100;f.audio.play('frost-viper');assert.equal(f.live().length,3);assert.equal(other.play('frost-rage'),null);assert.equal(f.live().length,3);
 f.full=true;f.time=300;assert.equal(f.audio.play('frost-viper'),null);const n=f.calls.length;f.full=false;f.time=500;f.audio.update('frost-viper');assert.equal(f.calls.length,n,'no queued playback');f.audio.dispose();other.dispose();
});
test('cold/failed/locked playback never falls back to procedural fire or starts from a completed preload',async()=>{
 const f=fixture();f.audio.update('frost-viper');assert.equal(f.audio.play('frost-viper'),null);assert.equal(f.procedural.length,0);assert.equal(f.loads.filter(id=>id==='fire-viper').length,1,'warm requests throttled');
 f.ready.add('fire-viper');await Promise.resolve();assert.equal(f.calls.length,0);f.time=200;f.audio.update('frost-viper');assert.equal(f.calls.length,0);assert.ok(f.audio.play('frost-viper'));
 f.enabled=false;f.time=400;assert.equal(f.audio.play('frost-viper'),null);f.audio.stop();f.enabled=true;assert.equal(f.audio.play('frost-viper'),null,'suspended item is not active');f.audio.dispose();
});
test('switching and suspend/death/scene teardown release owned sources; disposed owners cannot load or play',()=>{
 const f=fixture();f.ready.add('fire-viper');f.ready.add('fire-rage');f.audio.update('frost-viper');const first=f.audio.play('frost-viper');f.audio.update('frost-rage');assert.ok(first.stopped);assert.equal(f.audio.play('frost-viper'),null);assert.ok(f.audio.play('frost-rage'));
 f.audio.stop();assert.ok(f.calls.every(v=>v.stopped));assert.equal(f.audio.play('frost-rage'),null);f.audio.update('frost-rage');assert.ok(f.audio.play('frost-rage'));f.audio.dispose();const n=f.calls.length,l=f.loads.length;f.audio.update('frost-cryo');f.audio.play('frost-rage');f.audio.play('recharge');assert.equal(f.calls.length,n);assert.equal(f.loads.length,l);f.time+=50;assert.equal(f.live().length,0);
});
test('reload and empty feedback use shared recordings; swap and interactions retain their existing routing',()=>{
 const f=fixture();f.ready.add('feedback-reload');f.ready.add('feedback-empty');for(const id of ['recharge','empty','swap','pickup','coin'])f.audio.play(id);
 assert.deepEqual(f.procedural.map(p=>p.id),['swap','pickup','coin']);assert.ok(f.procedural.every(p=>p.options.priority===3&&p.options.scope.startsWith('survival/')));assert.deepEqual(f.calls.map(c=>c.id),['feedback-reload','feedback-empty']);f.audio.dispose();
});
test('firing buffers are mono, at most 32kHz, peak-bounded, non-looping, with a short attack envelope',async()=>{
 const channels=[new Float32Array(48000).fill(.7),new Float32Array(48000).fill(.5)];
 const raw={sampleRate:48000,numberOfChannels:2,duration:1,getChannelData:c=>channels[c]};
 const context={createBuffer(n,length,sampleRate){const data=Array.from({length:n},()=>new Float32Array(length));return {length,sampleRate,numberOfChannels:n,getChannelData:c=>data[c]};}};
 const b=await prepareRecordingBuffer(context,raw,{kind:'fire',normalization:1},{yieldTask:async()=>{}});assert.equal(b.numberOfChannels,1);assert.equal(b.sampleRate,32000);assert.equal(b.length,32000);const samples=b.getChannelData(0);assert.equal(samples[0],0);assert.equal(samples.at(-1),0);assert.ok(samples[32]>.59,'1ms attack, not the 8ms vocal envelope');assert.ok(samples.every(v=>Math.abs(v)<=.95));
 for(const id of Object.values(EQUIPMENT_RECORDINGS)){const a=assets[id];assert.ok(a.peak*a.normalization<=.650001);assert.ok(a.seconds<=3);}
});
