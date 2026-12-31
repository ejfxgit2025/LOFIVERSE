// LG is the only currency. Legacy monetary constants pass through this once;
// catalogue prices below are FINAL prices, never passed through legacyLG().
export const ECONOMY_VERSION=2;
export const legacyLG=value=>value*10;
export const VEHICLE_PRICES=Object.freeze({frost:0,raider:2000,defender:3500,crusher:6000,titan:10000});
export const WEAPON_PRICES=Object.freeze({'frost-viper':0,'frost-rage':1500,'frost-cryo':3000,'frost-havoc':5000,'frost-reaper':8000});
export const ITEM_PRICES=Object.freeze({vehicles:VEHICLE_PRICES,weapons:WEAPON_PRICES});
const keys=['lofiGold','gold','lg'];
export function walletOwner(profile){
 const nested=profile.progress&&typeof profile.progress==='object'?profile.progress:profile;
 const flat=keys.find(k=>profile[k]!=null);
 return flat?[profile,flat]:[nested,keys.find(k=>nested[k]!=null)||'lofiGold'];
}
export function lgBalance(profile){if(!profile)return 0;const [o,k]=walletOwner(profile);return Number(o[k]??0);}
const valid=n=>Number.isSafeInteger(n)&&n>=0;
// Validate every changed value BEFORE mutating. Unknown versions fail closed.
export function migrateEconomy(profile){
 const version=profile.economyVersion??1;
 if(![1,ECONOMY_VERSION].includes(version))throw Error('Unsupported LG economy version.');
 const changes=[];
 for(const owner of new Set([profile,profile.progress].filter(v=>v&&typeof v==='object'))){
  for(const key of keys)if(owner[key]!=null){const n=Number(owner[key]),value=version===1?legacyLG(n):n;
   if(!valid(n)||!valid(value))throw Error('Invalid LG balance; original data retained.');changes.push([owner,key,value]);}
 }
 for(const receipt of Object.values(profile.survivorSave?.achievements||{})){
  const value=version===1?legacyLG(receipt.gold):receipt.gold;
  if(!valid(value))throw Error('Invalid achievement LG receipt.');changes.push([receipt,'gold',value]);
 }
 for(const [o,k,n] of changes)o[k]=n;
 profile.economyVersion=ECONOMY_VERSION;
 return profile;
}
const starters={vehicles:'frost',weapons:'frost-viper'};
const ownKeys={vehicles:'ownedVehicles',weapons:'ownedWeapons'};
const selectedKeys={vehicles:'selectedVehicle',weapons:'selectedWeapon'};
export function ensureArmory(profile){
 let armory=profile.armory;
 if(!armory){
  // Old saves recorded collected equipment in the checkpoint, not ownership.
  const weapons=(profile.survivorSave?.checkpoint?.inventory?.slots||[]).filter(Boolean).map(s=>s.id);
  armory=profile.armory={version:1,ownedVehicles:['frost'],ownedWeapons:[...new Set(['frost-viper',...weapons])],selectedVehicle:'frost',selectedWeapon:'frost-viper',purchases:{}};
  const inv=profile.survivorSave?.checkpoint?.inventory;
  if(inv?.slots?.[inv.active])armory.selectedWeapon=inv.slots[inv.active].id;
 }
 if(armory.version!==1||!armory.purchases||typeof armory.purchases!=='object'||Array.isArray(armory.purchases))throw Error('Invalid saved equipment ownership.');
 for(const kind of Object.keys(starters)){
  const key=ownKeys[kind],selected=selectedKeys[kind],prices=ITEM_PRICES[kind];
  if(!Array.isArray(armory[key])||armory[key].some(id=>!Object.hasOwn(prices,id)))throw Error('Invalid saved equipment IDs.');
  armory[key]=[...new Set([starters[kind],...armory[key]])];
  if(!armory[key].includes(armory[selected]))armory[selected]=starters[kind];
 }
 return armory;
}
export function ownsItem(profile,kind,id){
 if(!Object.hasOwn(ITEM_PRICES[kind]||{},id))return false;
 return id===starters[kind]||profile?.armory?.[ownKeys[kind]]?.includes(id)===true;
}
export function selectedItem(profile,kind){return profile?.armory?.[selectedKeys[kind]]||starters[kind];}
export function applyArmoryTransaction(source,{kind,id,operation,confirmed=false}={}){
 if(!source||!Object.hasOwn(ITEM_PRICES[kind]||{},id))return {ok:false,code:'UNKNOWN ITEM'};
 const profile=structuredClone(source);migrateEconomy(profile);const armory=ensureArmory(profile);
 const price=ITEM_PRICES[kind][id],owned=ownsItem(profile,kind,id);
 if(operation==='buy'){
  if(owned)return {ok:false,code:'ALREADY OWNED'};
  if(!confirmed)return {ok:false,code:'CONFIRM PURCHASE'};
  const balance=lgBalance(profile);
  if(!valid(balance)||balance<price)return {ok:false,code:'NOT ENOUGH LG'};
  const [o,k]=walletOwner(profile);o[k]=balance-price;
  armory[ownKeys[kind]].push(id);
  armory.purchases[`${kind}:${id}`]={price,currency:'LG',at:Date.now()};
 }else if(operation==='select'){
  if(!owned)return {ok:false,code:'LOCKED — PURCHASE REQUIRED'};
  armory[selectedKeys[kind]]=id;
 }else return {ok:false,code:'UNKNOWN ACTION'};
 return {ok:true,profile,price:operation==='buy'?price:0};
}
// Keep the existing two-slot energy/ammo state; only insert a lobby selection
// when it differs from the active weapon. Never refill an already held item.
export function armoryInventory(profile,inventory,capacity){
 const armory=ensureArmory(profile),id=armory.selectedWeapon;
 const base=inventory?structuredClone(inventory):{slots:[null,null],active:0,ammo:{version:1,reserve:0,claimed:{}}};
 base.slots=base.slots.map(s=>s&&ownsItem(profile,'weapons',s.id)?s:null);
 const index=base.slots.findIndex(s=>s?.id===id);
 if(index!==-1)base.active=index;
 else base.slots[base.active]={id,energy:capacity(id)};
 return base;
}
