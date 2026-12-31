import {ACHIEVEMENTS} from './achievement-config.js';
import {readHeaderProfile} from '../../ui/lobby-header.js';
export const REGION_IDS=['b01','lake','roadside','radio','town','forest','military','peaks'];
export const ENEMY_IDS=['runner','wolf','armored','toxic','bear','king'];
export const COUNTERS=['seconds','defeats','clears','launches','hoopsRuns','hoopsBaskets','hoopsScore','hoopsBest','deaths'];
const activityReducers=new Map();
export function registerJournalActivity(kind,{validate,apply}){if(typeof kind!=='string'||typeof validate!=='function'||typeof apply!=='function'||activityReducers.has(kind))throw Error('Invalid activity adapter');activityReducers.set(kind,{validate,apply});return ()=>activityReducers.delete(kind);}
export function freshJournal(){return {regions:{},regionClears:{},enemies:{},bosses:{},launchStations:{},courts:{},...Object.fromEntries(COUNTERS.map(k=>[k,0]))};}
export function migrateJournal(profile){
 if(profile.survivorSave)return profile.survivorSave;
 const journal=freshJournal();
 for(const id of REGION_IDS)if(profile.survivorProgress?.visited?.[id])journal.regions[id]=true;
 const claims=profile.survivorProgress?.session?.claims||{};
 for(const key of Object.keys(claims)){
  const type=ENEMY_IDS.find(t=>key.split(':').slice(1).join(':').split('-').includes(t));
  if(key.startsWith('defeat:')&&type){journal.defeats++;journal.enemies[type]=(journal.enemies[type]||0)+1;}
  if(key.startsWith('encounter:')&&['bear','king'].includes(type))journal.bosses[type]=(journal.bosses[type]||0)+1;
  if(key.startsWith('clear:')){const region=key.slice(6).split('-')[0];if(REGION_IDS.includes(region)){journal.clears++;journal.regionClears[region]=(journal.regionClears[region]||0)+1;}}
 }
 return profile.survivorSave={version:2,journal,achievements:{},receipts:{},checkpoint:null,savedAt:null};
}
export function recordJournal(save,key,event){
 if(typeof key!=='string'||!key||key.length>200||save.receipts[key])return false;
 const j=save.journal;if(!event||typeof event!=='object')return false;
 switch(event.kind){
  case 'visit':if(!REGION_IDS.includes(event.region))return false;j.regions[event.region]=true;break;
  case 'defeat':if(!ENEMY_IDS.includes(event.type))return false;j.defeats++;j.enemies[event.type]=(j.enemies[event.type]||0)+1;break;
  case 'clear':if(!REGION_IDS.includes(event.region)||['b01','lake'].includes(event.region))return false;j.clears++;j.regionClears[event.region]=(j.regionClears[event.region]||0)+1;break;
  case 'encounter':if(!['bear','king'].includes(event.type))return false;j.bosses[event.type]=(j.bosses[event.type]||0)+1;break;
  case 'launch':if(typeof event.station!=='string'||!event.station.startsWith('frost-'))return false;j.launches++;j.launchStations[event.station]=(j.launchStations[event.station]||0)+1;break;
  case 'hoops':if(!['hoops-b01','hoops-town','hoops-military'].includes(event.court)||!Number.isSafeInteger(event.baskets)||event.baskets<0||event.baskets>100||!Number.isSafeInteger(event.score)||event.score<event.baskets*2||event.score>1000)return false;
   j.hoopsRuns++;j.hoopsBaskets+=event.baskets;j.hoopsScore+=event.score;j.hoopsBest=Math.max(j.hoopsBest,event.score);j.courts[event.court]=(j.courts[event.court]||0)+1;break;
  case 'death':j.deaths++;break;
  default:{const adapter=activityReducers.get(event.kind);if(!adapter||!adapter.validate(event))return false;adapter.apply(j,event);break;}
 }
 save.receipts[key]=true;return true;
}
export function achievementValue(profile,metric){
 const j=profile.survivorSave?.journal||freshJournal(),p=readHeaderProfile(profile);
 if(metric==='regions')return Object.keys(j.regions).length;
 if(['military','peaks'].includes(metric))return j.regions[metric]?1:0;
 if(metric==='level')return p.level;
 if(metric==='upgrades')return Object.values(profile.survivorProgress?.upgrades||{}).reduce((n,v)=>n+v,0);
 if(metric==='bearSeen'||metric==='kingSeen')return j.bosses[metric==='bearSeen'?'bear':'king']||0;
 return j[metric]??j.enemies[metric]??0;
}
// Callback writes the existing XP/LG owners. Claims and rewards commit together.
export function settleAchievements(profile,award,now=Date.now()){
 const save=profile.survivorSave;if(!save)return [];
 const unlocked=[];
 for(let pass=0;pass<ACHIEVEMENTS.length;pass++){
  let changed=false;
  for(const a of ACHIEVEMENTS){if(save.achievements[a.id]||achievementValue(profile,a.metric)<a.target)continue;
   save.achievements[a.id]={completedAt:now,xp:a.xp,gold:a.gold};award(a.xp,a.gold);unlocked.push(a.id);changed=true;
  }
  if(!changed)break;
 }
 return unlocked;
}
