import {preferences,subscribeSettings} from '../settings.js';
import {makeAudioBuffer} from './audio-library.js';
import {createLobbyMusic} from './lobby-music.js';
import recordingAssets from './recording-assets.json' with {type:'json'};
import {prepareRecordingBuffer,recordingBytes,voiceSpatial} from './recording-buffers.js';
export const VOICE_LIMIT=24,LOOP_LIMIT=8,CACHE_LIMIT=48,RECORDING_CACHE_BYTES=24*1024*1024,RECORDING_CACHE_LIMIT=24;
export function attenuation(distance,range=45){if(!Number.isFinite(distance)||distance>=range)return 0;return (1-Math.max(0,distance)/range)**2;}
export function createAudioMixer({contextFactory=()=>{const AC=globalThis.AudioContext||globalThis.webkitAudioContext;return AC?new AC({latencyHint:'interactive'}):null;},settings=preferences,subscribe=subscribeSettings,doc=globalThis.document}={}){
 let ctx=null,buses=null,master=null,disposed=false,unlocked=false,primed=false,hidden=Boolean(doc?.hidden),scene='silent',lobbyMusic=null;
 const voices=new Set(),loops=new Map(),cache=new Map(),last=new Map(),downloads=new Map();
 const recorded=new Map(),recordFailures=new Set();let recordJob=null,recordGeneration=0;
 const recordSize=()=>[...recorded.values()].reduce((n,b)=>n+recordingBytes(b),0);
 function reserveRecording(bytes){
  for(const [id] of recorded){if(recordSize()+bytes<=RECORDING_CACHE_BYTES&&recorded.size<RECORDING_CACHE_LIMIT)break;
   if(![...voices].some(v=>v.recording===id))recorded.delete(id);
  }
  return recordSize()+bytes<=RECORDING_CACHE_BYTES&&recorded.size<RECORDING_CACHE_LIMIT;
 }
 function audible(channel='sfx',allowLobby=false){const p=settings.get();return Boolean(!disposed&&!hidden&&unlocked&&ctx?.state==='running'&&(scene==='survival'||allowLobby&&scene==='lobby')&&!p.muted&&p.master&&p[channel]);}
 function loadRecording(id){
  if(recorded.has(id)){const b=recorded.get(id);recorded.delete(id);recorded.set(id,b);return Promise.resolve(b);}
  if(recordJob?.id===id)return recordJob.promise;
  const asset=recordingAssets[id];
  if(!asset||disposed||hidden||!unlocked||(scene!=='survival'&&!(scene==='lobby'&&asset.kind==='feedback'))||!ctx||recordFailures.has(id)||recordJob)return Promise.resolve(null);
  const estimate=Math.ceil(asset.seconds*32000)*(asset.kind==='ambience'?2:1)*4;
  if(!reserveRecording(estimate))return Promise.resolve(null);
  const abort=new AbortController(),generation=recordGeneration,job={id,abort,promise:null};recordJob=job;
  const timer=setTimeout(()=>abort.abort(),15000);
  job.promise=Promise.resolve().then(()=>fetch(`${import.meta.env?.BASE_URL||'./'}assets/audio/survival/${asset.file}`,{signal:abort.signal}))
   .then(r=>{if(!r.ok)throw Error('Recording unavailable');return r.arrayBuffer();})
   .then(raw=>{if(abort.signal.aborted)throw Error('Cancelled');return ctx.decodeAudioData(raw);})
   .then(raw=>prepareRecordingBuffer(ctx,raw,asset,{signal:abort.signal}))
   .then(b=>{if(disposed||abort.signal.aborted||generation!==recordGeneration||!reserveRecording(recordingBytes(b)))return null;recorded.set(id,b);return b;})
   .catch(()=>{if(!abort.signal.aborted&&generation===recordGeneration)recordFailures.add(id);return null;})
   .finally(()=>{clearTimeout(timer);if(recordJob===job)recordJob=null;});
  return job.promise;
 }
 const stepUrls=[1,2].map(i=>`${import.meta.env?.BASE_URL||'./'}assets/audio/snow-step-${i}.ogg`);
 function loadSteps(){if(downloads.size||!ctx)return;for(let i=0;i<stepUrls.length;i++){
  const abort=new AbortController();downloads.set(i,abort);const timer=setTimeout(()=>abort.abort(),8000);
  void fetch(stepUrls[i],{signal:abort.signal}).then(r=>{if(!r.ok)throw Error('Missing step');return r.arrayBuffer();}).then(raw=>ctx&&!disposed?ctx.decodeAudioData(raw):null).then(b=>{if(!b||disposed)return;cache.set(`recorded-step-${i}`,b);if(cache.size>CACHE_LIMIT)cache.delete(cache.keys().next().value);}).catch(()=>{/* Original procedural step remains available. */}).finally(()=>clearTimeout(timer));
 }}
 function ramp(param,value,seconds=.06){const t=ctx.currentTime;param.cancelScheduledValues(t);param.setTargetAtTime(value,t,Math.max(.01,seconds));}
 function linear(param,value,seconds){const t=ctx.currentTime;if(param.cancelAndHoldAtTime)param.cancelAndHoldAtTime(t);else param.cancelScheduledValues(t);param.linearRampToValueAtTime(value,t+seconds);}
 function apply(){if(!ctx)return;const p=settings.get();ramp(master.gain,p.muted?0:p.master);for(const key of ['music','sfx','environment'])ramp(buses[key].gain,p[key]);
  if(p.muted||!p.master||!p.sfx)for(const v of voices)if(v.group==='enemy-vocal'||v.group==='equipment-fire'||v.group==='shared-feedback')stop(v,.03);
 }
 function ensure(){if(ctx||disposed)return ctx;try{ctx=contextFactory();if(!ctx)return null;
  master=ctx.createGain();buses={};const limiter=ctx.createDynamicsCompressor();limiter.threshold.value=-12;limiter.knee.value=12;limiter.ratio.value=6;
  master.connect(limiter).connect(ctx.destination);for(const key of ['music','sfx','environment']){buses[key]=ctx.createGain();buses[key].connect(master);}apply();return ctx;
 }catch{ctx=null;return null;}}
 function buffer(id){if(id==='step'){loadSteps();const b=cache.get(`recorded-step-${Math.random()<.5?0:1}`);if(b)return b;}if(cache.has(id)){const b=cache.get(id);cache.delete(id);cache.set(id,b);return b;}const b=makeAudioBuffer(ctx,id);cache.set(id,b);if(cache.size>CACHE_LIMIT)cache.delete(cache.keys().next().value);return b;}
 function stop(v,fade=.08){if(!v||v.stopped)return;v.stopped=true;if(v.key&&loops.get(v.key)===v)loops.delete(v.key);try{ramp(v.gain.gain,0,fade/3);v.source.stop(ctx.currentTime+fade);}catch{v.cleanup();}}
 function stopScope(scope,fade=.15){if('lobby'.startsWith(scope))lobbyMusic?.stop(fade);for(const v of voices)if(v.scope.startsWith(scope))stop(v,fade);}
 function play(id,{channel='sfx',scope='survival',key=null,loop=false,volume=1,pitch=1,position=null,listener=null,heading=0,range=45,priority=1,cooldown=.04,recording=null,group=null,maxGroup=Infinity,variation=.04,fadeIn=null}={}){
  try{
   if(disposed||hidden||!unlocked||!ctx||ctx.state!=='running')return null;
   if(scope.startsWith('survival')&&scene!=='survival')return null;
   const p=settings.get();if(p.muted||!p.master||!p[channel])return null;
   if(recording&&!recorded.has(recording))return null;
   if(group&&[...voices].filter(v=>v.group===group).length>=maxGroup)return null;
   const baseVolume=volume;let pan=0;
   if(recording&&position&&listener){const s=voiceSpatial(position,listener,heading,range);volume*=s.gain;pan=s.pan;}
   else if(position&&listener){const dx=position.x-listener.x,dz=position.z-listener.z;volume*=attenuation(Math.hypot(dx,dz),range);pan=Math.max(-1,Math.min(1,(dx*Math.cos(heading)-dz*Math.sin(heading))/Math.max(4,Math.hypot(dx,dz))));}
   if(volume<.002)return null;if(key&&loops.has(key))return loops.get(key);
   const stamp=`${scope}:${id}`;if(!loop&&ctx.currentTime-(last.get(stamp)??-Infinity)<cooldown)return null;
   if(loop&&loops.size>=LOOP_LIMIT)return null;
   if(voices.size>=VOICE_LIMIT){const victim=[...voices].find(v=>!v.loop&&v.priority<priority);if(!victim)return null;stop(victim,.01);victim.cleanup();}
   const source=ctx.createBufferSource(),gain=ctx.createGain(),panner=ctx.createStereoPanner?.();source.buffer=recording?recorded.get(recording):buffer(id);source.loop=loop;
   source.playbackRate.value=pitch*(loop?1:1-variation+Math.random()*variation*2);gain.gain.value=0;
   source.connect(gain);if(panner){panner.pan.value=pan;gain.connect(panner).connect(buses[channel]);}else gain.connect(buses[channel]);
   let cleaned=false;
   const v={id,recording,group,source,gain,key,scope,loop,priority,stopped:false,
    spatial(position,listener,heading=0,range=38){if(v.stopped)return;const s=voiceSpatial(position,listener,heading,range);ramp(gain.gain,baseVolume*s.gain,.08);if(panner)ramp(panner.pan,s.pan,.08);},
    fade(level,seconds=3){if(!v.stopped)linear(gain.gain,level,seconds);},
    cleanup(){if(cleaned)return;cleaned=true;v.stopped=true;voices.delete(v);if(key&&loops.get(key)===v)loops.delete(key);source.onended=null;source.disconnect();gain.disconnect();panner?.disconnect();},
    stop(fade){stop(v,fade);},set(level,rate=pitch){if(!v.stopped){ramp(gain.gain,Math.max(0,level),.12);ramp(source.playbackRate,Math.max(.1,rate),.15);}}};
   source.onended=()=>v.cleanup();voices.add(v);if(key)loops.set(key,v);last.set(stamp,ctx.currentTime);if(last.size>128)last.delete(last.keys().next().value);
   const level=volume*(loop||recording?1:.92+Math.random()*.08);
   if(fadeIn!==null){gain.gain.setValueAtTime(0,ctx.currentTime);gain.gain.linearRampToValueAtTime(level,ctx.currentTime+fadeIn);}else ramp(gain.gain,level,loop?.35:.008);
   source.start();return v;
  }catch{return null;}
 }
 function unlock(){try{if(hidden||disposed)return null;const ac=ensure();if(!ac)return null;unlocked=true;
  if(!primed&&ac.state!=='running'){try{const prime=ac.createBufferSource();prime.buffer=ac.createBuffer(1,1,ac.sampleRate||22050);prime.connect(ac.destination);prime.onended=()=>prime.disconnect();prime.start();primed=true;}catch{/* Gesture resume remains available. */}}
  if(scene==='lobby')startLobbyMusic();if(ac.state==='suspended'||ac.state==='interrupted')void ac.resume().then(refreshScene).catch(()=>{});else refreshScene();return ac;
 }catch{return null;}}
 function startLobbyMusic(){if(!ctx||disposed||hidden||!unlocked||scene!=='lobby')return;lobbyMusic??=createLobbyMusic(ctx,buses.music,{createElement:()=>doc?.createElement?.('audio')});lobbyMusic.start();}
 function refreshScene(){if(!unlocked||hidden)return;if(scene==='lobby'){startLobbyMusic();play('wind',{channel:'environment',scope:'lobby',key:'lobby-wind',loop:true,volume:.18});}}
 function setScene(next){if(scene===next)return;const old=scene;scene=next;for(const v of voices)if(v.group==='shared-feedback')stop(v,.05);if(old==='survival'||old==='lobby'){recordGeneration++;recordJob?.abort.abort();}if(old!=='silent')stopScope(old,.65);last.clear();refreshScene();}
 function visibility(){hidden=Boolean(doc?.hidden);if(!ctx)return;if(hidden){lobbyMusic?.suspend();recordJob?.abort.abort();for(const v of [...voices])if(!v.loop){try{v.source.stop();}catch{}v.cleanup();}void ctx.suspend().catch(()=>{});}else if(unlocked)void ctx.resume().then(refreshScene).catch(()=>{});}
 const unsub=subscribe(apply),gestures=['pointerdown','pointerup','keydown','touchstart','touchend','click'];
 const gesture=event=>{if(event?.isTrusted!==false)unlock();};
 for(const type of gestures)doc?.addEventListener?.(type,gesture,{capture:true,passive:true});doc?.addEventListener?.('visibilitychange',visibility);
 return {play,unlock,setScene,stopScope,audible,loadRecording,recordingReady:id=>recorded.has(id),
  playRecording:(id,options={})=>play(id,{...options,recording:id,variation:options.loop?0:.02}),
  loop:(id,options)=>play(id,{...options,loop:true}),
  snapshot:()=>({context:ctx?.state||'locked',scene,voices:voices.size,loops:loops.size,recordingBuffers:recorded.size,recordingBytes:recordSize(),recordingLoads:recordJob?1:0,enemyVoices:[...voices].filter(v=>v.group==='enemy-vocal').length,buffers:cache.size,bufferBytes:[...cache.values()].reduce((n,b)=>n+b.length*4,0)}),
  dispose(){disposed=true;recordGeneration++;recordJob?.abort.abort();recorded.clear();recordFailures.clear();lobbyMusic?.dispose();lobbyMusic=null;unsub();for(const type of gestures)doc?.removeEventListener?.(type,gesture,true);doc?.removeEventListener?.('visibilitychange',visibility);for(const v of [...voices]){try{v.source.stop();}catch{}v.cleanup();}loops.clear();for(const abort of downloads.values())abort.abort();downloads.clear();cache.clear();last.clear();void ctx?.close().catch(()=>{});ctx=null;}};
}
export const audio=createAudioMixer();
let serial=0;
export function createAudioOwner(name){const scope=`survival/${name}/${++serial}`;let disposed=false;return {unlock:()=>disposed?null:audio.unlock(),play:(id,options={})=>disposed?null:audio.play(id,{...options,scope}),loop:(id,key,options={})=>disposed?null:audio.loop(id,{...options,key:`${scope}/${key}`,scope}),stop:()=>audio.stopScope(scope,.04),dispose(){disposed=true;audio.stopScope(scope,.04);}};}
