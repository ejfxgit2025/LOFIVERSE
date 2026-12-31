import {DESTINATIONS} from '../world/layout.js';
// Existing destination IDs and geometry are authoritative; no new world zones.
export const INFECTION_SETTINGS=Object.freeze({tickSeconds:1,graceSeconds:300,returnInterval:15,returnPoints:1,
  spawnDelay:45,respawnSeconds:120,bearRecovery:900,kingRecovery:1200,spawnInterval:12,
  minSpawnDistance:30,bossSpawnDistance:40,maxAlive:16,maxActiveDesktop:6,maxActiveMobile:4,
  attempts:20,retrySeconds:5,markerSeconds:3,markerFadeSeconds:1,entryNoticeSeconds:90});
const profiles={
 b01:{initial:0,permanent:true,types:[],caps:[0,0,0]},
 lake:{initial:0,permanent:true,types:[],caps:[0,0,0]},
 roadside:{initial:18,types:['runner'],caps:[2,2,2]},
 radio:{initial:24,types:['runner'],caps:[2,2,2]},
 town:{initial:25,types:['runner'],caps:[3,4,5]},
 forest:{initial:55,types:['wolf'],boss:'bear',bossThreshold:31,caps:[2,3,4]},
 military:{initial:85,types:['armored','toxic'],caps:[2,3,5]},
 peaks:{initial:95,types:[],boss:'king',bossThreshold:71,caps:[0,0,1]},
};
export const INFECTION_REGIONS=Object.freeze(Object.fromEntries(Object.entries(profiles).map(([id,p])=>[id,Object.freeze({id,...DESTINATIONS[id],...p,types:Object.freeze(p.types),caps:Object.freeze(p.caps)})])));
export function infectionThreat(value){return value<=0?'Safe':value<=30?'Low':value<=70?'Medium':'High';}
export const INFECTION_COLORS=Object.freeze({Safe:'#62cf91',Low:'#f1d15d',Medium:'#ed9a48',High:'#e65e61'});
export function infectionCapacity(region,level){return level<=0?0:region.caps[level<=30?0:level<=70?1:2];}
