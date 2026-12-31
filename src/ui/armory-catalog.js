import {VEHICLE_TYPES} from '../survival/vehicle/vehicle-config.js';
import {EQUIPMENT_ENERGY} from '../survival/player/frost-equipment-effects.js';
import {ENEMY_PROJECTILE_DAMAGE} from '../survival/enemies/enemy-config.js';
import {ITEM_PRICES} from '../player/economy.js';
// Static 256x256 Three.js renders of the shipped GLBs, generated once by
// scripts/render-thumbnails.mjs into public/assets/armory. Cards show these
// baked images; only the 360-degree preview stays a live renderer.
const thumb=src=>`<img src="${src}" alt="" draggable="false" width="256" height="256">`;
const thumbs={
 frost:'./assets/armory/frost.png',
 raider:'./assets/armory/raider.png',
 defender:'./assets/armory/defender.png',
 crusher:'./assets/armory/crusher.png',
 titan:'./assets/armory/titan.png',
};
const weaponThumbs={
 viper:'./assets/armory/frost-viper.webp',
 rage:'./assets/armory/frost-rage.webp',
 cryo:'./assets/armory/frost-cryo.webp',
 havoc:'./assets/armory/frost-havoc.webp',
 reaper:'./assets/armory/frost-reaper.webp',
};
const vehicleNotes={frost:'Lightweight snowmobile built for winter exploration.',raider:'Agile off-road buggy for fast runs across the frozen wilderness.',defender:'Expedition-ready Land Rover for exploring snowbound roads.',crusher:'Heavy monster truck with towering wheels for rugged terrain.',titan:'Tracked expedition vehicle with its existing aimable arcade turret.'};
const weaponNotes={viper:'Compact frost-energy sidearm for quick, controlled bursts.',rage:'Rapid-fire energy equipment with a high-capacity power cell.',cryo:'Frost-shard launcher with a measured firing rhythm.',havoc:'Heavy energy-orb launcher with powerful, deliberate shots.',reaper:'High-capacity rotary equipment with the fastest firing interval.'};
export const ARMORY_CATALOG=Object.freeze({
 vehicles:['frost','raider','defender','crusher','titan'].map(id=>{
  const c=VEHICLE_TYPES[id];return {id,name:id==='defender'?'Land Rover Defender':c.name,subtitle:c.label||'Off-road SUV',price:ITEM_PRICES.vehicles[id],asset:`.${c.asset}`,
   thumbnail:thumb(thumbs[id]),
   stats:[['Top speed',`${Math.round(c.handling.maxSpeedForward*3.6)} km/h`],['Acceleration',`${c.handling.acceleration} m/s²`],['Snow grip',`${c.handling.gripSnow}`],...(c.durability?[['Durability',`${c.durability}`]]:[])],
   note:vehicleNotes[id],background:`./assets/garage/bg-${id}.webp`};
 }),
 weapons:['viper','rage','cryo','havoc','reaper'].map(name=>{const id=`frost-${name}`,c=EQUIPMENT_ENERGY[id];return {id,name:name[0].toUpperCase()+name.slice(1),subtitle:'Frost energy equipment',price:ITEM_PRICES.weapons[id],asset:`./assets/survival/${id}.glb`,thumbnail:thumb(weaponThumbs[name]),
  stats:[['Damage',`${ENEMY_PROJECTILE_DAMAGE[id]}`],['Fire interval',`${c.interval} s`],['Base capacity',`${c.capacity} energy`],['Projectile speed',`${c.projectile.speed} m/s`]],
  note:weaponNotes[name]};}),
});
