import {INFECTION_REGIONS,INFECTION_SETTINGS,infectionThreat,infectionCapacity} from './infection-config.js';
import {enemySafeAt} from '../enemies/enemy-config.js';
import {regionAt} from '../world/config.js';
import {recoveryEncounter} from './frost-director.js';
export function infectionRegionAt(x,z,regions=INFECTION_REGIONS){
 if(enemySafeAt(x,z))return regionAt(x,z)?.id==='b01'?'b01':'lake';
 return Object.values(regions).find(r=>!r.permanent&&Math.hypot(x-r.x,z-r.z)<=r.radius)?.id||null;
}
// Serializable session time; no wall-clock catch-up, daily reset or storage.
export function createRegionalInfection({regions=INFECTION_REGIONS,settings={},notify=()=>{},initialState=null,playerLevel=()=>1,random=null}={}){
 const config=Object.freeze({...INFECTION_SETTINGS,...settings});let time=0,pending=0,revision=0,current=null,cached=null,cachedTime=-1,cachedRevision=-1;
 const states=Object.fromEntries(Object.values(regions).map(r=>[r.id,{id:r.id,infection:r.initial,remaining:0,
   secured:false,graceUntil:0,returnProgress:0,nextSpawnAt:config.spawnDelay,bossReadyAt:0,generation:0,
   lastEntry:-Infinity,lastBossNotice:-1}]));
 if(initialState){time=initialState.time;pending=Math.max(0,Math.min(config.tickSeconds,initialState.pending||0));revision=initialState.revision||0;current=regions[initialState.current]?initialState.current:null;
  for(const row of initialState.regions){const s=states[row.id];if(!s)continue;Object.assign(s,{infection:regions[row.id].permanent?0:row.infection,secured:!!row.secured,graceUntil:time+row.graceRemaining,nextSpawnAt:row.nextSpawnAt,bossReadyAt:row.bossReadyAt,generation:row.generation,returnProgress:row.returnProgress,encounter:row.encounter?structuredClone(row.encounter):null});}
 }
 const notice=(kind,r,text)=>notify({kind,region:r.id,text});
 function update(dt,position){
  if(!Number.isFinite(dt)||dt<=0)return;
  pending+=Math.min(1,dt);if(pending<config.tickSeconds)return;
  const elapsed=pending;pending=0;time+=elapsed;
  const entered=position?infectionRegionAt(position.x,position.z,regions):null;
  if(entered!==current){current=entered;const s=states[current],r=regions[current];
   if(s&&s.infection>0&&time-s.lastEntry>=config.entryNoticeSeconds){s.lastEntry=time;notice('enter',r,`${r.name} · ${infectionThreat(s.infection)} infection ${s.infection}%`);}
  }
  for(const r of Object.values(regions)){
   const s=states[r.id];if(r.permanent){s.infection=0;continue;}
   // Only time spent elsewhere advances regrowth; visiting cannot bank ticks.
   if(current===r.id||time<s.graceUntil){s.returnProgress=0;continue;}
   if(s.infection>=100)continue;
   s.returnProgress+=Math.min(elapsed,Math.max(0,time-s.graceUntil));
   if(s.returnProgress>=config.returnInterval){
    const steps=Math.floor(s.returnProgress/config.returnInterval);s.returnProgress-=steps*config.returnInterval;
    const wasSafe=s.infection===0;s.infection=Math.min(100,s.infection+steps*config.returnPoints);s.secured=false;revision++;
    if(wasSafe)notice('return',r,`${r.name} · infection returning`);
    // Only a completed, cleared-region recovery can choose another roster.
    // Saved legacy encounters are adopted by the enemy adapter, never rerolled.
    if(s.infection===100&&s.encounter?.recovering){
     s.encounter={types:recoveryEncounter(r,playerLevel(),s.encounter.types,random,s.generation),deployed:0,recovering:false};
    }
   }
  }
 }
 return {config,update,saveState:()=>({...thisSnapshot(),pending}),now:()=>time,regionAt:(x,z)=>infectionRegionAt(x,z,regions),
  level:id=>states[id]?.infection??0,
  capacity:id=>states[id]?infectionCapacity(regions[id],states[id].infection):0,
  canSpawn:id=>!!states[id]&&!regions[id].permanent&&states[id].infection>0&&time>=states[id].nextSpawnAt&&(!states[id].encounter||(!states[id].encounter.recovering&&states[id].encounter.deployed<states[id].encounter.types.length)),
  adoptEncounter(id,types,deployed=types.length){const s=states[id];if(!s||regions[id].permanent||s.encounter)return;
   s.encounter={types:types.slice(),deployed,recovering:s.infection===0||types.length===0};revision++;
  },
  nextType:id=>{const e=states[id]?.encounter;return e&&!e.recovering?e.types[e.deployed]:null;},
  pendingCount:id=>{const e=states[id]?.encounter;return e&&!e.recovering?e.types.length-e.deployed:0;},
  encounterCapacity:id=>states[id]?.encounter?.types.length??0,
  bossAvailable(id){const r=regions[id],s=states[id];return !!r?.boss&&s.infection>=r.bossThreshold&&time>=s.bossReadyAt;},
  spawned(id,boss=false){const s=states[id];if(!s)return;s.nextSpawnAt=time+config.spawnInterval;s.generation++;if(s.encounter)s.encounter.deployed++;if(boss){s.lastBossNotice=s.bossReadyAt;notice('boss',regions[id],`${regions[id].name} · ${regions[id].boss==='king'?'Zombie King':'Bear'} encounter available`);}revision++;},
  announceBoss(id){const s=states[id];if(!s||s.lastBossNotice===s.bossReadyAt)return;s.lastBossNotice=s.bossReadyAt;notice('boss',regions[id],`${regions[id].name} · ${regions[id].boss==='king'?'Zombie King':'Bear'} encounter available`);},
  setCount(id,count){const s=states[id];if(s&&s.remaining!==count){s.remaining=count;revision++;}},
  defeat(id,remaining,type){
   const s=states[id],r=regions[id];if(!s||r.permanent||s.infection===0)return;
   const e=s.encounter;
   remaining+=e&&!e.recovering?e.types.length-e.deployed:0;
   s.remaining=Math.max(0,remaining);s.infection=remaining===0?0:Math.max(1,s.infection-Math.ceil(s.infection/(remaining+1)));
   s.nextSpawnAt=time+config.respawnSeconds;
   if(type==='bear'||type==='king')s.bossReadyAt=time+(type==='king'?config.kingRecovery:config.bearRecovery);
   if(s.remaining===0){if(e)e.recovering=true;s.secured=true;s.graceUntil=time+config.graceSeconds;s.returnProgress=0;notice('secured',r,`${r.name} secured · temporarily safe`);}
   revision++;
  },
  snapshot:thisSnapshot,
 };
 function thisSnapshot(){if(cached&&cachedTime===time&&cachedRevision===revision)return cached;
   cachedTime=time;cachedRevision=revision;return cached={version:1,time,revision,current,regions:Object.values(regions).map(r=>{
   const s=states[r.id];return {id:r.id,name:r.name,x:r.x,z:r.z,radius:r.radius,infection:s.infection,
    threat:infectionThreat(s.infection),permanent:!!r.permanent,secured:s.secured,remaining:s.remaining,
    graceRemaining:Math.max(0,s.graceUntil-time),nextSpawnAt:s.nextSpawnAt,bossReadyAt:s.bossReadyAt,
    generation:s.generation,returnProgress:s.returnProgress,...(s.encounter?{encounter:structuredClone(s.encounter)}:{})};
  })};}
}
