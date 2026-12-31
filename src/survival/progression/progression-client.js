import {audio} from '../../effects/audio-mixer.js';
import {legacyLG} from '../../player/economy.js';
import {DEFEAT_REWARDS,progressionStats} from './progression-config.js';
// A fresh session id for one Survival run. This must stay a plain call: an
// optional call (crypto?.randomUUID?.()) directly in a default parameter is
// mis-lowered by the production minifier and used to throw "s is not defined"
// the moment Survival mounted without an explicit session.
function newSessionId(){
  const uuid=globalThis.crypto&&typeof globalThis.crypto.randomUUID==='function'?globalThis.crypto.randomUUID():null;
  return uuid||`survivor-${Date.now()}`;
}
export function createSurvivorProgression({doc=globalThis.document,request:provided,onChange=()=>{},persistent=false,session=newSessionId()}={}){
 const request=provided||(action=>{const detail={action,result:null};doc?.dispatchEvent?.(new CustomEvent('lofiverse:survivor-progress',{detail}));return detail.result;});
 let profile=null,stats=progressionStats(null),capture=null,ack=()=>{};const beforeDeath=new Map();
 function sync(next){if(!next)return;profile=next;stats=progressionStats(profile);onChange(profile,stats);}
 function action(value){const checkpoint=persistent&&value.kind!=='resume'?capture?.():null;const result=request({...checkpoint,...value,session});if(result?.profile){session=result.profile.survivorProgress.session.id;if(checkpoint)ack(checkpoint.seconds||0);sync(result.profile);if(value.clearRegion)audio.play('region',{scope:'survival/progression',priority:4,cooldown:1});if(value.kind==='purchase')audio.play('purchase',{scope:'survival/progression',priority:3});}return result;}
 const reward=(key,xp,gold,extra={})=>action({kind:'reward',key,xp,gold,...extra});
 function changed(event){if(profile&&event.detail?.profile?.playerId===profile.playerId)sync(event.detail.profile);}
 function restored(){const detail={};doc?.dispatchEvent?.(new CustomEvent('lofiverse:coin-state',{detail}));if(detail.profile&&(!profile||detail.profile.playerId===profile.playerId))sync(detail.profile);}
 doc?.addEventListener?.('lofiverse:profile-changed',changed);doc?.addEventListener?.('lofiverse:profile-restored',restored);
 action({kind:persistent?'resume':'begin'});
 return {get profile(){return profile;},get stats(){return stats;},
  setCheckpointProvider(provider,onAck=()=>{}){capture=provider;ack=onAck;},
  checkpoint:()=>action({kind:'checkpoint'}),
  journal:(key,event)=>action({kind:'journal',key,event}),
  capture:()=>capture?.(),
  refresh:()=>{onChange(profile,stats);},
  purchase:(id,expected)=>action({kind:'purchase',id,expected}),
  visit(id){if(!profile||!id)return null;
   if(persistent&&profile.survivorSave?.journal.regions[id])return null;
   if(id==='b01'||profile.survivorProgress?.visited?.[id])return persistent?action({kind:'journal',key:`visit:${id}`,event:{kind:'visit',region:id}}):null;
   return reward(`visit:${id}`,15,legacyLG(3),{visit:id,...(persistent?{event:{kind:'visit',region:id}}:{})});
  },
  launch:(id,token)=>persistent?action({kind:'activity',key:`launch:${token}`,time:Date.now(),event:{kind:'launch',station:id}}):reward(`launch:${token}`,20,legacyLG(3),{activity:`launch:${id}`,time:Date.now()}),
  enemy(event,infection){
   const region=event.region||event.id?.split('-')[0];
   if(event.kind==='state'&&event.state==='death')beforeDeath.set(event.id,infection?.level(region)||0);
   if(event.kind==='state'&&event.state==='detection'&&['bear','king'].includes(event.type))reward(`encounter:${event.id}`,event.type==='king'?45:20,0,persistent?{event:{kind:'encounter',type:event.type}}:{});
   if(event.kind!=='death')return;
   const value=DEFEAT_REWARDS[event.type];if(!value)return;
   const level=beforeDeath.get(event.id)||0;beforeDeath.delete(event.id);
   const scale=level>70?1.3:level>30?1.15:1;
   if(persistent){const cleared=infection?.level(region)===0;reward(`defeat:${event.id}`,Math.round(value[0]*scale)+(cleared?Math.round(60*scale):0),value[1]+(cleared?legacyLG(20):0),{event:{kind:'defeat',type:event.type},clearRegion:cleared?region:null});return;}
   reward(`defeat:${event.id}`,Math.round(value[0]*scale),value[1]);
   if(infection?.level(region)===0)reward(`clear:${event.id}`,Math.round(60*scale),legacyLG(20),persistent?{event:{kind:'clear',region}}:{});
  },
  dispose(){beforeDeath.clear();capture=null;doc?.removeEventListener?.('lofiverse:profile-changed',changed);doc?.removeEventListener?.('lofiverse:profile-restored',restored);},
 };
}
