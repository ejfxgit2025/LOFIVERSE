import {audio} from '../../effects/audio-mixer.js';
import {voiceSpatial} from '../../effects/recording-buffers.js';
export const REGION_RECORDINGS=Object.freeze({b01:'amb-b01',roadside:'amb-roadside',radio:'amb-radio',lake:'amb-frozen',peaks:'amb-frozen',town:'amb-town-military',military:'amb-town-military',forest:'amb-forest',wild:'amb-wilderness'});
export const ENEMY_VOCAL_LIMIT=3,REGION_STABILITY=2,REGION_FADE=3;
const TYPES=new Set(['runner','armored','toxic','wolf','bear','king']);
const isBoss=type=>type==='bear'||type==='king';
let serial=0;
// Audio-only director: snapshots/events in, mixer commands out. Never writes AI.
export function createRecordedSurvivalAudio({mixer=audio,random=Math.random}={}){
 const scope=`survival/recordings/${++serial}`,entries=new Map(),active=new Map(),requests=new Map();
 let clock=0,nextVoice=0,disposed=false,current=null,outgoing=null,candidate=null,candidateAt=0;
 let bossHandle=null,bossStopAt=null,bossWanted=false,bossUntil=0,ducked=false;
 const between=(a,b)=>a+(b-a)*random();
 function entry(e){let value=entries.get(e.id);if(!value){value={id:e.id,type:e.type,aware:false,idleFor:0,idleAt:clock+between(12,25),attackAt:clock+between(5,9)};entries.set(e.id,value);}return value;}
 function cancelEnemy(id){active.get(id)?.stop(.04);active.delete(id);requests.delete(id);entries.delete(id);}
 function event(e){if(disposed||!e?.id)return;
  if(e.kind==='death'||e.kind==='retired'||e.kind==='audio-inactive'||e.state==='death'){cancelEnemy(e.id);return;}
  if(!TYPES.has(e.type)||e.active===false||e.loaded===false)return;
  const r=entry(e);
  if(e.kind==='state'&&e.state==='detection'&&!r.aware){r.aware=true;r.idleFor=0;requests.set(e.id,{reason:'detection',at:clock});}
  else if(e.kind==='attack'&&clock>=r.attackAt){r.attackAt=clock+between(5,9);requests.set(e.id,{reason:'attack',at:clock});}
 }
 function pauseEnemies(){requests.clear();for(const h of active.values())h.stop(.04);active.clear();}
 function quiet(){pauseEnemies();entries.clear();for(const h of [current?.handle,outgoing?.handle,bossHandle])h?.stop(.08);current=null;outgoing=null;bossHandle=null;bossStopAt=null;bossWanted=false;bossUntil=0;candidate=null;ducked=false;nextVoice=clock+.4;}
 function prepare(id){void mixer.loadRecording(id);}
 function update(dt,{enemies=[],listener,heading=0,region='wild',enemiesAllowed=true}={}){
  if(disposed||!listener)return;clock+=Math.max(0,Math.min(.5,dt));
  // At most one regional outgoing source; don't accumulate crossfade tails.
  if(outgoing&&clock>=outgoing.until){outgoing.handle.stop(0);outgoing=null;}
  const valid=enemiesAllowed?enemies.filter(e=>TYPES.has(e.type)&&e.loaded&&e.active&&!e.removed&&e.state!=='death'&&e.health!==0):[];
  const ids=new Set(valid.map(e=>e.id));for(const id of entries.keys())if(!ids.has(id))cancelEnemy(id);
  let encounter=false,hasBoss=false;
  for(const e of valid){
   const r=entry(e),range=isBoss(e.type)?60:38,s=voiceSpatial(e.position,listener,heading,range);
   if(['idle','move'].includes(e.state)){r.idleFor+=dt;if(r.idleFor>=4)r.aware=false;}else r.idleFor=0;
   if(s.distance>range)r.aware=false;
   if(isBoss(e.type)&&s.distance<60){hasBoss=true;if(['detection','chase','attack'].includes(e.state)||(r.aware&&r.idleFor<4))encounter=true;}
   const handle=active.get(e.id);
   if(handle?.stopped)active.delete(e.id);
   else if(handle){if(s.gain<.002){handle.stop(.06);active.delete(e.id);}else handle.spatial(e.position,listener,heading,range);}
   if(['idle','move'].includes(e.state)&&s.gain>.01&&clock>=r.idleAt){r.idleAt=clock+between(12,25);requests.set(e.id,{reason:'idle',at:clock});}
  }
  if(encounter)bossUntil=clock+2;
  if(!hasBoss)bossUntil=0;
  bossWanted=hasBoss&&(encounter||clock<bossUntil);
  if(!enemiesAllowed)pauseEnemies();
  // A still-current detection may survive one cold decode, for at most 750 ms.
  // It is always revalidated against the live actor; no deferred playback callback.
  if(mixer.audible('sfx')){
   const alerts=valid.filter(e=>requests.get(e.id)?.reason==='detection')
    .sort((a,b)=>Number(isBoss(b.type))-Number(isBoss(a.type))||Math.hypot(a.position.x-listener.x,a.position.z-listener.z)-Math.hypot(b.position.x-listener.x,b.position.z-listener.z));
   for(const e of alerts)prepare(`voice-${e.type}`);
  }
  if(bossWanted&&mixer.audible('music'))prepare('amb-boss');
  if(bossHandle?.stopped)bossHandle=null;
  if(bossWanted&&mixer.audible('music')){
   if(!bossHandle&&mixer.recordingReady('amb-boss'))bossHandle=mixer.playRecording('amb-boss',{scope,key:`${scope}/boss`,loop:true,channel:'music',volume:.3,priority:4,fadeIn:3});
   if(bossHandle&&bossStopAt!==null){bossHandle.fade(.3,3);bossStopAt=null;}
  }else if(bossHandle&&bossStopAt===null){bossHandle.fade(0,3);bossStopAt=clock+3;}
  if(bossHandle&&bossStopAt!==null&&clock>=bossStopAt){bossHandle.stop(0);bossHandle=null;bossStopAt=null;}
  const duck=Boolean(bossWanted&&bossHandle&&mixer.audible('music'));
  if(duck!==ducked){ducked=duck;current?.handle.fade(.2*(ducked?.35:1),3);}
  const next=REGION_RECORDINGS[region]||REGION_RECORDINGS.wild;
  if(next!==candidate){candidate=next;candidateAt=clock;}
  if(current?.handle.stopped)current=null;
  if(mixer.audible('environment')&&!outgoing&&candidate!==current?.id){
   prepare(candidate);
   if(clock-candidateAt>=REGION_STABILITY&&mixer.recordingReady(candidate)){
    const h=mixer.playRecording(candidate,{scope,key:`${scope}/region/${candidate}`,loop:true,channel:'environment',volume:.2*(ducked?.35:1),priority:1,fadeIn:REGION_FADE});
    if(h){if(current){current.handle.fade(0,REGION_FADE);outgoing={handle:current.handle,until:clock+REGION_FADE};}current={id:candidate,handle:h};}
   }
  }
  // Prewarm nearby types, not the whole library; one shared decode job at a time.
  const nearby=valid.filter(e=>voiceSpatial(e.position,listener,heading,isBoss(e.type)?75:53).gain>0)
   .sort((a,b)=>(Number(isBoss(b.type))-Number(isBoss(a.type)))||Math.hypot(a.position.x-listener.x,a.position.z-listener.z)-Math.hypot(b.position.x-listener.x,b.position.z-listener.z));
  if(mixer.audible('sfx')){
   for(const e of nearby)prepare(`voice-${e.type}`);
   const choices=[];
   for(const [id,request] of requests){const e=valid.find(e=>e.id===id);if(!e||clock-request.at>(request.reason==='detection'?.75:.3)||active.has(id))continue;
    if(request.reason==='detection'&&!['detection','chase','attack'].includes(e.state))continue;
    const range=isBoss(e.type)?60:38,s=voiceSpatial(e.position,listener,heading,range);if(s.gain<.002)continue;
    choices.push({e,range,rank:(isBoss(e.type)?20:0)+(request.reason==='detection'?8:request.reason==='attack'?4:1)-s.distance/40});
   }
   choices.sort((a,b)=>b.rank-a.rank);
   const preferred=choices[0];let freeingBossSlot=false;
   if(preferred&&isBoss(preferred.e.type)&&mixer.recordingReady(`voice-${preferred.e.type}`)&&requests.get(preferred.e.id)?.reason!=='idle'&&active.size>=ENEMY_VOCAL_LIMIT&&clock>=nextVoice){
    const victim=[...active.keys()].map(id=>valid.find(e=>e.id===id)).filter(e=>e&&!isBoss(e.type))
     .sort((a,b)=>Math.hypot(b.position.x-listener.x,b.position.z-listener.z)-Math.hypot(a.position.x-listener.x,a.position.z-listener.z))[0];
    if(victim){active.get(victim.id).stop(.05);active.delete(victim.id);requests.get(preferred.e.id).preemptUntil=clock+.25;nextVoice=clock+.06;freeingBossSlot=true;}
   }
   if(!freeingBossSlot&&clock>=nextVoice&&active.size<ENEMY_VOCAL_LIMIT){
    for(const {e,range} of choices){if(!mixer.recordingReady(`voice-${e.type}`))continue;
     const h=mixer.playRecording(`voice-${e.type}`,{scope:`${scope}/enemy/${e.id}`,group:'enemy-vocal',maxGroup:ENEMY_VOCAL_LIMIT,channel:'sfx',volume:(isBoss(e.type)?.58:.42)*between(.97,1.03),position:e.position,listener,heading,range,priority:isBoss(e.type)?4:3,cooldown:0});
     if(h){active.set(e.id,h);nextVoice=clock+between(.45,.7);}break;
    }
   }
  }else pauseEnemies();
  // No backlog behind a full budget or the group-spacing gate. Only fresh,
  // unloaded detection warnings can survive briefly while their buffer decodes.
  for(const [id,r] of requests){const e=valid.find(e=>e.id===id);
   if(e&&isBoss(e.type)&&r.preemptUntil>clock&&!active.has(id)&&['detection','chase','attack'].includes(e.state)&&voiceSpatial(e.position,listener,heading,60).gain>=.002)continue;
   if(r.reason!=='detection'||clock-r.at>=.75||clock<nextVoice||active.size>=ENEMY_VOCAL_LIMIT||!e||active.has(id)||mixer.recordingReady(`voice-${e.type}`)||!['detection','chase','attack'].includes(e.state)||voiceSpatial(e.position,listener,heading,isBoss(e.type)?60:38).gain<.002)requests.delete(id);
  }
 }
 return {event,update,quiet,pauseEnemies,snapshot:()=>({clock,voices:active.size,tracked:entries.size,pending:requests.size,region:current?.id||null,outgoing:Boolean(outgoing),boss:bossWanted,ducked}),dispose(){if(disposed)return;quiet();disposed=true;mixer.stopScope(scope,.05);}};
}
