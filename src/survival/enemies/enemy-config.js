// Session-only Phase 2 encounter balance. Registration never fetches a model.
import { TEST_AREA, regionAt } from '../world/config.js';
import { DESTINATIONS, lakeMetric } from '../world/layout.js';
import animationManifest from './animation-manifest.json' with {type:'json'};
const common={height:1.85,radius:.38,health:60,walkSpeed:.65,chaseSpeed:2.4,
  acceleration:5,turnSpeed:5,detectRange:24,loseRange:38,attackRange:1.65,
  attackWindup:.55,attackRecovery:.8,attackIntent:10,hitDuration:.22,
  detectionDuration:.25,corpseDuration:5,maxSlope:.65,roamRadius:6,
  maxGaitRate:2.5,attackCooldown:1,poison:null};
function type(id,file,overrides={}){
  const animation=animationManifest[id],meta=animation.clips,height=overrides.height??common.height;
  const chase=meta.Run?'Run':'Walk';
  return Object.freeze({...common,...overrides,id,assetId:`enemy-${id}`,
    url:`./assets/survival/enemies/${file}.glb`,sourceYaw:animation.sourceYaw,canonicalHeight:animation.canonicalHeight,
    clipMetadata:meta,
    clips:Object.freeze({idle:'Idle',move:'Walk',chase,attack:'Attack',death:'Death',
      detection:meta.Scream?'Scream':'Idle',hit:meta.Hit?'Hit':null}),
    // Complete one-shot actions rather than cutting them off at old VFX timers.
    detectionDuration:meta.Scream?meta.Scream.duration:common.detectionDuration,
    hitDuration:meta.Hit?meta.Hit.duration:common.hitDuration,
    attackWindup:meta.Attack.duration*.4,attackRecovery:meta.Attack.duration*.6,
    corpseDuration:Math.max(common.corpseDuration,meta.Death.duration+1),
    // Armored has no dedicated Run; chase uses its real Walk within a natural
    // cadence ceiling, not a fake Run reference or high-speed rigid translation.
    walkSpeed:Math.min(overrides.walkSpeed??common.walkSpeed,meta.Walk.unitHeightSpeed*height*common.maxGaitRate),
    chaseSpeed:Math.min(overrides.chaseSpeed??common.chaseSpeed,meta[chase].unitHeightSpeed*height*common.maxGaitRate),
  });
}
export const ENEMY_TYPES=Object.freeze({
  runner:type('runner','runner',{chaseSpeed:3.8,attackIntent:10,detectRange:24,attackCooldown:.9}),
  armored:type('armored','armored',{height:2.25,radius:.62,health:180,chaseSpeed:.8,attackIntent:18,detectRange:22,attackCooldown:1.4}),
  wolf:type('wolf','wolf',{height:1.3,radius:.55,health:70,chaseSpeed:4.6,attackIntent:12,detectRange:28,attackCooldown:1.1}),
  toxic:type('toxic','toxic',{height:2.15,radius:.53,health:110,chaseSpeed:2.1,attackIntent:12,detectRange:25,attackCooldown:1.6,
    poison:Object.freeze({damage:2,ticks:3,interval:1})}),
  bear:type('bear','bear',{height:2.35,radius:.65,health:320,chaseSpeed:2.8,attackIntent:25,detectRange:30,attackRange:2.1,attackCooldown:1.8}),
  king:type('king','king',{height:2.6,radius:.65,health:600,chaseSpeed:2.3,attackIntent:32,detectRange:34,attackRange:2.3,attackCooldown:2}),
});
export const ENEMY_ASSETS=Object.freeze(Object.fromEntries(Object.values(ENEMY_TYPES).map(t=>[t.assetId,{url:t.url,label:t.id}])));
export const ENEMY_REGIONS=Object.freeze(Object.fromEntries(['town','forest','military','peaks','roadside','radio'].map(id=>[id,Object.freeze({id,x:DESTINATIONS[id].x,z:DESTINATIONS[id].z,radius:DESTINATIONS[id].radius})])));
// Counts are deployment caps, not a timer-driven replenishment target. Defeated
// records remain defeated for this play session, including across streaming.
export const ENEMY_COUNTS=Object.freeze({runner:3,wolf:2,bear:1,armored:2,toxic:1,king:1});
export const ENEMY_SPAWNS=Object.freeze([
  {id:'town-runner-01',type:'runner',region:'town',x:-60,z:1100,yaw:0},
  {id:'town-runner-02',type:'runner',region:'town',x:0,z:1148,yaw:Math.PI},
  {id:'town-runner-03',type:'runner',region:'town',x:60,z:1218,yaw:-Math.PI/2},
  {id:'forest-wolf-01',type:'wolf',region:'forest',x:-1274,z:180,yaw:0},
  {id:'forest-wolf-02',type:'wolf',region:'forest',x:-1230,z:190,yaw:Math.PI},
  {id:'forest-bear-01',type:'bear',region:'forest',x:-1250,z:145,yaw:0},
  {id:'military-armored-01',type:'armored',region:'military',x:1130,z:-1410,yaw:Math.PI},
  {id:'military-armored-02',type:'armored',region:'military',x:1210,z:-1490,yaw:0},
  {id:'military-toxic-01',type:'toxic',region:'military',x:1230,z:-1430,yaw:-Math.PI/2},
  {id:'peaks-king-01',type:'king',region:'peaks',x:-230,z:-1225,yaw:Math.PI},
].filter((s,i,all)=>all.slice(0,i).filter(p=>p.type===s.type).length<ENEMY_COUNTS[s.type]).map(Object.freeze));
// Defense in depth, independent of future infection/difficulty policy. Protect
// the entire planned safe regions AND actual lake footprint/shore destination.
export function enemySafeAt(x,z,pad=0){
  if(!Number.isFinite(x)||!Number.isFinite(z))return true;
  const id=regionAt(x,z)?.id;
  return id==='b01'||id==='frozen-lake'
    ||(x>=TEST_AREA.minX-pad&&x<=TEST_AREA.maxX+pad&&z>=TEST_AREA.minZ-pad&&z<=TEST_AREA.maxZ+pad)
    ||lakeMetric(x,z)<1.5+pad/170
    ||Math.hypot(x-DESTINATIONS.lake.x,z-DESTINATIONS.lake.z)<DESTINATIONS.lake.radius+pad;
}
export function enemyRegionContains(region,x,z,pad=0){
  return !!region&&!enemySafeAt(x,z,pad)&&Math.hypot(x-region.x,z-region.z)<=region.radius-pad;
}
// Separate from weapon/VFX balance; no upgrades, rewards or progression.
export const ENEMY_PROJECTILE_DAMAGE=Object.freeze({'frost-viper':20,'frost-rage':12,'frost-cryo':24,'frost-havoc':40,'frost-reaper':10,'titan-cannon':40});
