import {audio} from './audio-mixer.js';
export const FEEDBACK_SOUNDS=Object.freeze({
 'ammo-warning':{id:'feedback-ammo-warning',volume:.3,cooldown:1},
 empty:{id:'feedback-empty',volume:.3,cooldown:.4},
 recharge:{id:'feedback-reload',volume:.28,cooldown:.8},
 level:{id:'feedback-level',volume:.35,cooldown:0},
});
let serial=0;
export function createFeedbackAudio({mixer=audio,allowLobby=false,now=()=>globalThis.performance?.now?.()??Date.now()}={}){
 const scope=`feedback/${++serial}`,active=new Map(),last=new Map();let disposed=false,prepareAt=-Infinity;
 function prepare(names){if(disposed||!mixer.audible('sfx',allowLobby))return;const t=now();if(t<prepareAt)return;prepareAt=t+100;
  for(const name of names){const id=FEEDBACK_SOUNDS[name]?.id;if(id&&!mixer.recordingReady(id))void mixer.loadRecording(id);}
 }
 function stop(){mixer.stopScope(scope,.04);active.clear();last.clear();prepareAt=-Infinity;}
 return {prepare,stop,
  play(name){const p=FEEDBACK_SOUNDS[name];if(disposed||!p||!mixer.audible('sfx',allowLobby))return null;
   const current=active.get(name);if(current&&!current.stopped){if(name!=='level')return null;current.stop(.04);} // Genuine level transitions are deduplicated by the profile listener.
   const t=now();if(t-(last.get(name)??-Infinity)<p.cooldown*1000)return null;
   if(!mixer.recordingReady(p.id)){prepare([name]);return null;}
   const handle=mixer.playRecording(p.id,{scope,channel:'sfx',volume:p.volume,priority:name==='level'?4:3,group:'shared-feedback',maxGroup:5,cooldown:p.cooldown});
   if(handle){active.set(name,handle);last.set(name,t);}return handle;
  },
  dispose(){if(disposed)return;stop();disposed=true;},
 };
}
