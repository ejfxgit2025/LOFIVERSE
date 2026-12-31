import {legacyLG,migrateEconomy,ensureArmory,ownsItem} from '../../player/economy.js';
import {UPGRADES,xpRequired} from './progression-config.js';
import {migrateJournal,recordJournal,settleAchievements} from '../journal/journal-state.js';
import {validateCheckpoint,validateSurvivorSave} from '../persistence/save-schema.js';
const integer=(n,min=0)=>Number.isSafeInteger(Number(n))&&Number(n)>=min;
// Preserve flat or nested legacy owners and every unknown profile field.
function owner(profile,keys,fallback){const p=profile.progress&&typeof profile.progress==='object'?profile.progress:profile;
 const key=keys.find(k=>profile[k]!=null);return key?[profile,key]:[p,keys.find(k=>p[k]!=null)||fallback];}
export function advanceSurvivorXp(profile,amount=0){
 const [xo,xk]=owner(profile,['xp'],'xp'),[lo,lk]=owner(profile,['level'],'level');
 let xp=Number(xo[xk]??0)+amount,level=Number(lo[lk]??1);
 if(!integer(xp)||!integer(level,1))throw Error('Invalid saved progression; nothing changed.');
 while(xp>=xpRequired(level)){xp-=xpRequired(level);level++;}
 xo[xk]=xp;lo[lk]=level;
 for(const key of ['xpRequired','xpToNextLevel']){const [o,k]=owner(profile,[key],key);if(key==='xpRequired'||key in o)o[k]=xpRequired(level);}
 return level;
}
export function survivorBalance(profile){const [o,k]=owner(profile,['lofiGold','gold','lg'],'lofiGold');return Number(o[k]??0);}
export function applySurvivorAction(source,action){
 if(!source||!action)return null;
 const profile=JSON.parse(JSON.stringify(source));migrateEconomy(profile);ensureArmory(profile);
 const [go,gk]=owner(profile,['lofiGold','gold','lg'],'lofiGold');
 if(!integer(go[gk]??0))throw Error('Invalid LG balance; nothing changed.');
 let state=profile.survivorProgress;
 if(state&&state.version!==1)throw Error('Unsupported progression; nothing changed.');
 if(!state)state=profile.survivorProgress={version:1,upgrades:{},earnedXp:0,visited:{},activities:{},session:null};
 if(!state.upgrades||typeof state.upgrades!=='object'||Array.isArray(state.upgrades)||!Number.isSafeInteger(state.earnedXp)||state.earnedXp<0||!state.visited||typeof state.visited!=='object')throw Error('Invalid Survivor state; nothing changed.');
 for(const [id,config] of Object.entries(UPGRADES))if(!Number.isSafeInteger(state.upgrades?.[id]??0)||(state.upgrades?.[id]??0)<0||(state.upgrades?.[id]??0)>config.prices.length)throw Error('Invalid upgrades; nothing changed.');
 advanceSurvivorXp(profile);
 if(action.kind==='resume')migrateJournal(profile);
 if(profile.survivorSave)validateSurvivorSave(profile.survivorSave);
 const finish=(xp=0,gold=0)=>{
  const save=profile.survivorSave;
  if(save){
   if(action.checkpoint){save.checkpoint=validateCheckpoint(action.checkpoint);
    const inv=save.checkpoint.inventory,selected=inv?.slots?.[inv.active]?.id;
    if(selected&&ownsItem(profile,'weapons',selected))profile.armory.selectedWeapon=selected;
   }
   if(action.seconds!==undefined){if(!Number.isFinite(action.seconds)||action.seconds<0||action.seconds>60)throw Error('Invalid playtime');save.journal.seconds+=action.seconds;}
   save.savedAt=Date.now();
  }
  const achievements=settleAchievements(profile,(bonusXp,bonusGold)=>{const balance=survivorBalance(profile)+bonusGold;if(!Number.isSafeInteger(balance))throw Error('Invalid balance');go[gk]=balance;state.earnedXp+=bonusXp;advanceSurvivorXp(profile,bonusXp);});
  return {profile,xp,gold,achievements};
 };
 if(action.kind==='begin'||action.kind==='resume'){
  if(typeof action.session!=='string'||action.session.length>100)return null;
  if(!state.session||(!profile.survivorSave&&state.session.id!==action.session))state.session={id:action.session,claims:{}};
  return finish();
 }
 if(action.kind==='purchase'){
  const config=UPGRADES[action.id],rank=state.upgrades[action.id]||0;
  const [lo,lk]=owner(profile,['level'],'level');
  if(!config||rank!==action.expected||rank>=config.prices.length)return null;
  if(Number(lo[lk])<config.unlock[rank]||survivorBalance(profile)<config.prices[rank])return null;
  go[gk]=survivorBalance(profile)-config.prices[rank];state.upgrades[action.id]=rank+1;
  return finish(0,-config.prices[rank]);
 }
 if(profile.survivorSave&&state.session?.id===action.session){
  if(action.kind==='checkpoint')return finish();
  if(action.kind==='journal'){if(!recordJournal(profile.survivorSave,action.key,action.event))return null;return finish();}
  if(action.kind==='activity'){
   if(!recordJournal(profile.survivorSave,action.key,action.event)||!['launch','hoops'].includes(action.event.kind)||!Number.isFinite(action.time))return null;
   const xp=action.event.kind==='launch'?20:Math.min(30,action.event.baskets*3),gold=legacyLG(action.event.kind==='launch'?3:Math.min(5,action.event.baskets));
   const activity=action.event.kind==='launch'?`launch:${action.event.station}`:`hoops:${action.event.court}`;
   state.activities??={};let paid=false;if((xp>0||gold>0)&&action.time>=(state.activities[activity]||0)){state.activities[activity]=action.time+180000;go[gk]=survivorBalance(profile)+gold;state.earnedXp+=xp;advanceSurvivorXp(profile,xp);paid=true;}
   return finish(paid?xp:0,paid?gold:0);
  }
 }
 if(action.kind!=='reward'||state.session?.id!==action.session||typeof action.key!=='string'||action.key.length>200)return null;
 if(state.session.claims[action.key])return null;
 const xp=action.xp??0,gold=action.gold??0;
 if(!Number.isSafeInteger(xp)||xp<0||xp>2000||!Number.isSafeInteger(gold)||gold<0||gold>legacyLG(500)||!integer(survivorBalance(profile)+gold)||!integer(state.earnedXp+xp))return null;
 if(action.visit&&state.visited[action.visit])return null;
 if(action.activity){state.activities??={};if(!Number.isFinite(action.time)||action.time<(state.activities[action.activity]||0))return null;state.activities[action.activity]=action.time+180000;}
 state.session.claims[action.key]=true;if(action.visit)state.visited[action.visit]=true;
 state.earnedXp+=xp;go[gk]=survivorBalance(profile)+gold;advanceSurvivorXp(profile,xp);
 if(profile.survivorSave&&action.event){recordJournal(profile.survivorSave,action.key,action.event);if(action.clearRegion){const clearKey=action.key.replace(/^defeat:/,'clear:');recordJournal(profile.survivorSave,clearKey,{kind:'clear',region:action.clearRegion});state.session.claims[clearKey]=true;}}
 return finish(xp,gold);
}
