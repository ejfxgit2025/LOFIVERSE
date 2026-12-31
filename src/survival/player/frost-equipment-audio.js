import {audio} from '../../effects/audio-mixer.js';
import {createFeedbackAudio,FEEDBACK_SOUNDS} from '../../effects/feedback-audio.js';
export const EQUIPMENT_RECORDINGS=Object.freeze({
 'frost-viper':'fire-viper','frost-rage':'fire-rage','frost-cryo':'fire-cryo',
 'frost-havoc':'fire-havoc','frost-reaper':'fire-reaper',
});
export const FIRING_VOICE_LIMIT=3,FIRING_VOLUME=.4;
let serial=0;
// Only the successful-shot hook calls play(equipmentId). Preparing a selected
// item never plays it; cold shots are discarded, never replayed by a promise.
export function createEquipmentAudio({mixer=audio,now=()=>globalThis.performance?.now?.()??Date.now()}={}){
 const scope=`survival/equipment-recorded/${++serial}`,feedback=createFeedbackAudio({mixer,now});
 let disposed=false,equipped=null,voices=[],lastShot=-Infinity,prepareAt=-Infinity;
 const prune=()=>{voices=voices.filter(v=>!v.stopped);};
 function prepare(id){
  const recording=EQUIPMENT_RECORDINGS[id];if(disposed||!recording||!mixer.audible('sfx')||mixer.recordingReady(recording))return;
  const t=now();if(t<prepareAt)return;prepareAt=t+100;void mixer.loadRecording(recording);
 }
 function stop(){feedback.stop();mixer.stopScope(scope,.04);voices=[];equipped=null;lastShot=-Infinity;prepareAt=-Infinity;}
 return {
  unlock:()=>disposed?null:mixer.unlock(),
  update(id){if(disposed)return;prune();const next=EQUIPMENT_RECORDINGS[id]?id:null;
   if(next!==equipped){for(const v of voices)v.stop(.012);voices=[];equipped=next;lastShot=-Infinity;prepareAt=-Infinity;}
   prepare(equipped);if(equipped)feedback.prepare(['ammo-warning','empty','recharge']);
  },
  play(id){
   if(disposed)return null;if(FEEDBACK_SOUNDS[id])return feedback.play(id);const recording=EQUIPMENT_RECORDINGS[id];
   if(!recording)return mixer.play(id,{scope,priority:3}); // Existing reload/empty/swap/pickup cues.
   if(id!==equipped||!mixer.audible('sfx'))return null;
   const t=now();if(t-lastShot<70)return null;prepare(id);
   if(!mixer.recordingReady(recording))return null;
   prune();
   // Keep two body/tail voices; allow one 12ms fading handoff. The shared
   // group cap also protects simultaneous owners and very rapid input bursts.
   if(voices.length>=2)voices.shift().stop(.012);
   const handle=mixer.playRecording(recording,{scope,channel:'sfx',priority:3,volume:FIRING_VOLUME,
    group:'equipment-fire',maxGroup:FIRING_VOICE_LIMIT,cooldown:.07});
   if(handle){voices.push(handle);lastShot=t;}return handle;
  },
  stop,
  dispose(){if(disposed)return;stop();feedback.dispose();disposed=true;},
 };
}
