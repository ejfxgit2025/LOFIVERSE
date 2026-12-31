import {COUNTERS,REGION_IDS,ENEMY_IDS,freshJournal} from '../journal/journal-state.js';
import {ENEMY_TYPES,ENEMY_REGIONS,enemyRegionContains} from '../enemies/enemy-config.js';
import {INFECTION_REGIONS} from '../infection/infection-config.js';
import {encounterAllowedType} from '../infection/frost-director.js';
const obj=v=>v&&typeof v==='object'&&!Array.isArray(v);
const number=(v,max=1e12)=>Number.isFinite(v)&&v>=0&&v<=max;
const point=p=>obj(p)&&Number.isFinite(p.x)&&Number.isFinite(p.z)&&Math.abs(p.x)<1950&&Math.abs(p.z)<1950;
function require(ok){if(!ok)throw Error('Invalid Survivor checkpoint; original data retained.');}
export function validateCheckpoint(c){
 require(obj(c)&&c.version===1&&obj(c.infection)&&c.infection.version===1&&number(c.infection.time)&&Array.isArray(c.infection.regions)&&c.infection.regions.length===8);
 const ids=new Set();for(const r of c.infection.regions){require(REGION_IDS.includes(r.id)&&!ids.has(r.id)&&number(r.infection,100)&&number(r.graceRemaining,300)&&number(r.nextSpawnAt)&&number(r.bossReadyAt)&&number(r.generation)&&number(r.returnProgress,15));ids.add(r.id);if(['b01','lake'].includes(r.id))require(r.infection===0);
  if(r.encounter){const e=r.encounter,profile=INFECTION_REGIONS[r.id];
   require(obj(e)&&Array.isArray(e.types)&&e.types.length<=profile.caps[2]&&e.types.every(type=>encounterAllowedType(r.id,type))&&Number.isSafeInteger(e.deployed)&&number(e.deployed,e.types.length)&&typeof e.recovering==='boolean');
   for(const boss of ['bear','king'])require(e.types.filter(type=>type===boss).length<=1);
   if(e.recovering)require(e.deployed===e.types.length);
  }
 }
 require(obj(c.encounters)&&c.encounters.version===1&&Number.isSafeInteger(c.encounters.sequence)&&number(c.encounters.sequence)&&Array.isArray(c.encounters.records)&&c.encounters.records.length<=64);
 const enemies=new Set(),bosses=new Set();for(const r of c.encounters.records){const t=ENEMY_TYPES[r.type],region=ENEMY_REGIONS[r.region];require(t&&region&&typeof r.id==='string'&&r.id.length<=120&&!enemies.has(r.id)&&point(r.home)&&point(r)&&enemyRegionContains(region,r.home.x,r.home.z,t.radius)&&enemyRegionContains(region,r.x,r.z,t.radius)&&number(r.health,t.health)&&number(r.cooldown,30)&&number(r.defeatedAt)&&Number.isFinite(r.yaw));enemies.add(r.id);if(['bear','king'].includes(r.type)){require(INFECTION_REGIONS[r.region].boss===r.type);if(r.health>0){require(!bosses.has(r.type));bosses.add(r.type);}}}
 for(const row of c.infection.regions)if(row.encounter){
  const e=row.encounter,live=c.encounters.records.filter(r=>r.region===row.id&&r.health>0),deployed=e.types.slice(0,e.deployed);
  for(const r of live){const i=deployed.indexOf(r.type);require(i>=0);deployed.splice(i,1);}
 }
 if(c.position!==null)require(point(c.position));
 if(c.health!==null)require(number(c.health,130)&&c.health>0);
 if(c.inventory!==null){require(obj(c.inventory)&&Array.isArray(c.inventory.slots)&&c.inventory.slots.length===2&&[0,1].includes(c.inventory.active));const weapons=new Set();for(const s of c.inventory.slots)if(s){require(['frost-viper','frost-rage','frost-cryo','frost-havoc','frost-reaper'].includes(s.id)&&!weapons.has(s.id)&&Number.isSafeInteger(s.energy)&&number(s.energy,1000));weapons.add(s.id);}require(obj(c.inventory.ammo)&&number(c.inventory.ammo.reserve,1e6)&&obj(c.inventory.ammo.claimed));for(const until of Object.values(c.inventory.ammo.claimed))require(number(until,1e16));}
 if(c.healthBoxes){require(obj(c.healthBoxes)&&c.healthBoxes.version===1&&obj(c.healthBoxes.claimed));for(const value of Object.values(c.healthBoxes.claimed))require(number(value,1e16));}
 for(const map of [c.encounters.generations,c.encounters.retryAt])if(map){require(obj(map));for(const [id,value] of Object.entries(map))require(REGION_IDS.includes(id)&&number(value));}
 return c;
}
export function validateSurvivorSave(save){
 require(obj(save)&&[1,2].includes(save.version));
 if(save.version===1){save.version=2;save.journal={...freshJournal(),...save.journal};save.receipts??={};save.achievements??={};save.checkpoint??=null;}
 require(obj(save.journal)&&obj(save.achievements)&&obj(save.receipts));
 for(const k of COUNTERS)require(number(save.journal[k])&&(k==='seconds'||Number.isSafeInteger(save.journal[k])));
 for(const k of ['regions','regionClears','enemies','bosses','launchStations','courts'])require(obj(save.journal[k]));
 for(const [id,v] of Object.entries(save.journal.regions))require(REGION_IDS.includes(id)&&v===true);
 for(const k of ['regionClears','enemies','bosses','launchStations','courts'])for(const value of Object.values(save.journal[k]))require(Number.isSafeInteger(value)&&number(value));
 for(const [id,value] of Object.entries(save.journal.enemies))require(ENEMY_IDS.includes(id));
 for(const v of Object.values(save.receipts))require(v===true);
 for(const a of Object.values(save.achievements))require(obj(a)&&number(a.completedAt,1e16)&&number(a.xp,10000)&&number(a.gold,100000));
 if(save.checkpoint)validateCheckpoint(save.checkpoint);
 return save;
}
