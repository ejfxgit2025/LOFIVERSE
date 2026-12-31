// Metadata only: no GLB is downloaded until requested by Survival.
// Rollback armory originals stay outside public; only the texture-migrated GLBs ship.
import { WORLD_REGISTRY } from './world/manifest.js';
import { ENEMY_ASSETS } from './enemies/enemy-config.js';
const FROST_ARMORY_ASSETS = Object.fromEntries(['viper','rage','cryo','havoc','reaper'].map(name=>[
  `frost-${name}`,{url:`./assets/survival/frost-${name}.glb`,label:name[0].toUpperCase()+name.slice(1)},
]));
// Original travelling projectile model, loaded once and pooled by the equipment effects.
const EQUIPMENT_PROJECTILE_ASSET = Object.fromEntries([
  ['equipment-bullet',{url:'./assets/survival/equipment-bullet.glb',label:'Projectile'}],
]);
// Collectible ammo crate, loaded once on approach and drawn through one instance batch.
const AMMO_BOX_ASSET = Object.fromEntries([
  ['ammo-box',{url:'./assets/survival/ammo_box.glb',label:'Ammo box'}],
]);
export const SURVIVAL_ASSETS = Object.freeze({ ...WORLD_REGISTRY, ...ENEMY_ASSETS, ...FROST_ARMORY_ASSETS, ...EQUIPMENT_PROJECTILE_ASSET, ...AMMO_BOX_ASSET, 'coin-box':{url:'./assets/survival/coin_box.glb',label:'LG Coin Box'}, 'health-box':{url:'./assets/survival/health_box.glb',label:'Health box'} });
