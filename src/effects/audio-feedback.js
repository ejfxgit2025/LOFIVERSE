import {audio} from './audio-mixer.js';
import {readHeaderProfile} from '../ui/lobby-header.js';
import {createFeedbackAudio} from './feedback-audio.js';
// Session-only high-water marks survive respawn/remount/import without save writes.
const levelWatermarks=new Map();
// Audio-only subscriptions to existing UI/profile events. No economy writes.
export function mountAudioFeedback({doc=globalThis.document,screen=()=>null,feedback=createFeedbackAudio({allowLobby:true})}={}){
 let previous=null;
 const active=()=>['survivor-base','survival'].includes(screen());
 const click=e=>{if(!active())return;const button=e.target?.closest?.('button');if(!button||button.disabled||button.closest?.('[hidden]'))return;
  audio.unlock();const transition=button.matches?.('[data-category],[data-back],[data-close],#survival-back,#lobby-play');audio.play(transition?'transition':'click',{scope:'ui',volume:.45,priority:2,cooldown:.05});};
 const profile=e=>{const p=e.detail?.profile;if(!p)return;const next={id:p.playerId,level:readHeaderProfile(p).level,achievements:Object.keys(p.survivorSave?.achievements||{})};
  const earnedFrom=e.detail.earnedFromLevel,known=levelWatermarks.get(next.id)??earnedFrom??next.level;
  if(active())feedback.prepare(['level']);
  if(active()&&Number.isSafeInteger(earnedFrom)&&next.level>earnedFrom&&next.level>known)feedback.play('level');
  levelWatermarks.set(next.id,Math.max(known,next.level));if(levelWatermarks.size>32)levelWatermarks.delete(levelWatermarks.keys().next().value);
  if(previous&&previous.id===next.id&&active()){
   if(next.achievements.some(id=>!previous.achievements.includes(id)))audio.play('achievement',{scope:'ui',priority:4,cooldown:1});
  }previous=next;
 };
 const reset=()=>{previous=null;feedback.stop();};
 const warm=()=>{if(active())feedback.prepare(['level']);};
 doc?.addEventListener?.('pointerdown',warm,true);doc?.addEventListener?.('keydown',warm,true);
 doc?.addEventListener?.('lofiverse:profile-restored',reset);
 doc?.addEventListener?.('click',click,true);doc?.addEventListener?.('lofiverse:profile-changed',profile);doc?.addEventListener?.('lofiverse:save-imported',reset);
 return ()=>{feedback.dispose();doc?.removeEventListener?.('pointerdown',warm,true);doc?.removeEventListener?.('keydown',warm,true);doc?.removeEventListener?.('lofiverse:profile-restored',reset);doc?.removeEventListener?.('click',click,true);doc?.removeEventListener?.('lofiverse:profile-changed',profile);doc?.removeEventListener?.('lofiverse:save-imported',reset);};
}
