import {legacyLG} from '../../player/economy.js';
export const xpRequired=level=>200+100*(level-1)+25*(level-1)**2;
export const DEFEAT_REWARDS=Object.freeze(Object.fromEntries(Object.entries({runner:[24,5],wolf:[32,7],armored:[50,11],toxic:[60,13],bear:[220,50],king:[420,95]}).map(([id,[xp,lg]])=>[id,Object.freeze([xp,legacyLG(lg)])])));
export const UPGRADES=Object.freeze(Object.fromEntries(Object.entries({
 health:{name:'Survival conditioning',category:'MAX HEALTH',prices:[60,140,260],unlock:[1,3,5],step:10,base:100,unit:' HP'},
 movement:{name:'Snow-stride training',category:'MOVEMENT',prices:[80,180],unlock:[1,4],step:4,base:100,unit:'% speed'},
 effectiveness:{name:'Frost calibration',category:'EQUIPMENT',prices:[100,240,450],unlock:[2,4,6],step:5,base:100,unit:'% damage'},
 capacity:{name:'Expanded energy cells',category:'AMMO CAPACITY',prices:[70,160],unlock:[1,3],step:20,base:100,unit:'% cell capacity'},
 vehicle:{name:'Winter brake kit',category:'VEHICLE',prices:[90,210],unlock:[2,4],step:6,base:100,unit:'% braking'},
}).map(([id,c])=>[id,Object.freeze({...c,prices:c.prices.map(legacyLG)})])));
export function progressionStats(profile){const raw=profile?.survivorProgress?.upgrades||{},u={};for(const [id,c] of Object.entries(UPGRADES))u[id]=Number.isSafeInteger(raw[id])?Math.max(0,Math.min(c.prices.length,raw[id])):0;return {
 maxHealth:100+10*(u.health||0),movement:1+.04*(u.movement||0),damage:1+.05*(u.effectiveness||0),capacity:1+.20*(u.capacity||0),braking:1+.06*(u.vehicle||0),
};}
