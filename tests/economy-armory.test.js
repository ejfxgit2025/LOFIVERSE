import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import * as THREE from 'three';
import {createGuestStore,GUEST_PROFILE_KEY} from '../src/player/guest-profile.js';
import {migrateEconomy,ensureArmory,lgBalance,ownsItem,selectedItem,armoryInventory,ITEM_PRICES,applyArmoryTransaction} from '../src/player/economy.js';
import {UPGRADES,DEFEAT_REWARDS,progressionStats} from '../src/survival/progression/progression-config.js';
import {createSurvivorProgression} from '../src/survival/progression/progression-client.js';
import {ACHIEVEMENTS} from '../src/survival/journal/achievement-config.js';
import {COIN_BOXES} from '../src/survival/world/regional-content.js';
import {EQUIPMENT_ENERGY} from '../src/survival/player/frost-equipment-effects.js';
import {VEHICLE_TYPES,VEHICLE_PLACEMENTS} from '../src/survival/vehicle/vehicle-config.js';
import {createVehicleSystem} from '../src/survival/vehicle/vehicle-system.js';
import {ARMORY_CATALOG} from '../src/ui/armory-catalog.js';
const identity={version:1,accountType:'guest',playerId:'12345678-1234-4234-9234-123456789abc',createdAt:'2026-01-01T00:00:00.000Z',nickname:'SnowLOFI'};
function fixture(extra={},legacy=false){
 const map=new Map(),events=[];let fail=false;
 const initial={...identity,...(legacy?{}:{economyVersion:2}),...extra};if(!legacy)ensureArmory(initial);
 map.set(GUEST_PROFILE_KEY,JSON.stringify(initial));
 const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>{if(fail&&k===GUEST_PROFILE_KEY)throw Error('Storage full');map.set(k,v);}};
 const store=createGuestStore({getStorage:()=>storage,onChange:p=>events.push(p)});
 return {store,map,storage,events,set fail(v){fail=v;},raw:()=>map.get(GUEST_PROFILE_KEY)};
}
const buy=(f,kind,id)=>f.store.armoryTransaction({operation:'buy',kind,id,confirmed:true});
test('legacy flat and nested LG aliases migrate exactly once and persist before earning/spending',()=>{
 for(const key of ['lg','gold','lofiGold'])for(const nested of [false,true]){
  const f=fixture(nested?{progress:{[key]:137,xp:49,level:2},custom:{keep:1}}:{[key]:137,xp:49,level:2,custom:{keep:1}},true);
  const old=f.raw(),p=f.store.load();assert.equal(lgBalance(p),1370);assert.equal(p.economyVersion,2);
  assert.equal((p.progress||p).xp,49);assert.deepEqual(p.custom,{keep:1});assert.equal(f.map.get(`${GUEST_PROFILE_KEY}.backup`),old);
  for(let i=0;i<3;i++)assert.equal(lgBalance(f.store.load()),1370);
  assert.equal(lgBalance(createGuestStore({getStorage:()=>f.storage}).load()),1370);
  const exported=f.store.exportSave();assert.equal(lgBalance(f.store.importSave(exported)),1370);
 }
});
test('older imported raw and wrapped backups migrate once; current backups never inflate',()=>{
 const f=fixture({gold:10}),legacy={...identity,progress:{gold:444,xp:17,level:2},coinBoxes:{kept:true}};
 for(const raw of [JSON.stringify(legacy),JSON.stringify({format:'lofiverse-survivor',version:2,profile:legacy})]){
  const p=f.store.importSave(raw);assert.equal(lgBalance(p),4440);assert.equal(p.progress.xp,17);assert.deepEqual(p.coinBoxes,{kept:true});
  const exported=f.store.exportSave();assert.equal(lgBalance(f.store.importSave(exported)),4440);assert.equal(lgBalance(f.store.load()),4440);
 }
});
test('monetary receipt migration preserves XP, stats, upgrades, ammo, health and claim timestamps',()=>{
 const before={gold:101,xp:170,level:4,health:72,ammo:14,stats:{defeats:27},coinBoxes:{'coin-01':{collectedAt:12,readyAt:900012}},survivorProgress:{upgrades:{health:1}},survivorSave:{achievements:{earned:{completedAt:123,xp:35,gold:8}},checkpoint:{inventory:{slots:[{id:'frost-rage',energy:7},null],active:0,ammo:{reserve:23,claimed:{box:1000}}}}}};
 const p=structuredClone(before);migrateEconomy(p);ensureArmory(p);
 assert.equal(p.gold,1010);assert.equal(p.survivorSave.achievements.earned.gold,80);assert.equal(p.survivorSave.achievements.earned.xp,35);
 for(const key of ['xp','level','health','ammo','stats','coinBoxes','survivorProgress'])assert.deepEqual(p[key],before[key]);
 assert.deepEqual(p.survivorSave.checkpoint,before.survivorSave.checkpoint);
 assert.ok(ownsItem(p,'weapons','frost-rage'));assert.equal(selectedItem(p,'weapons'),'frost-rage');
 migrateEconomy(p);assert.equal(p.gold,1010);assert.equal(p.survivorSave.achievements.earned.gold,80);
});
test('invalid/overflow/future economy versions never write or partially mutate monetary values',()=>{
 for(const extra of [{gold:-1},{gold:Number.MAX_SAFE_INTEGER},{economyVersion:99,gold:20},{gold:20,progress:{lg:-1}}]){
  const p={...extra},old=JSON.stringify(p);assert.throws(()=>migrateEconomy(p));assert.equal(JSON.stringify(p),old);
  const f=fixture(extra,true),raw=f.raw();assert.throws(()=>f.store.load());assert.equal(f.raw(),raw);
 }
 const f=fixture({gold:15}),raw=f.raw();assert.throws(()=>f.store.importSave(JSON.stringify({...identity,gold:-4})));assert.equal(f.raw(),raw);
});
test('new players start with the existing zero LG, permanent Frost/Viper and no paid unlocks',()=>{
 const map=new Map(),store=createGuestStore({getStorage:()=>({getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)}),randomUUID:()=>identity.playerId});
 const p=store.save('Starter');assert.equal(lgBalance(p),0);assert.equal(p.economyVersion,2);
 assert.deepEqual(p.armory.ownedVehicles,['frost']);assert.deepEqual(p.armory.ownedWeapons,['frost-viper']);
 const copy=structuredClone(p);copy.armory.ownedVehicles=[];copy.armory.ownedWeapons=[];ensureArmory(copy);assert.ok(ownsItem(copy,'vehicles','frost'));assert.ok(ownsItem(copy,'weapons','frost-viper'));
 assert.equal(buy({store},'vehicles','frost').code,'ALREADY OWNED');assert.equal(buy({store},'weapons','frost-viper').code,'ALREADY OWNED');
});
test('all final catalogue prices are exact and never multiplied twice',()=>{
 assert.deepEqual(ITEM_PRICES.vehicles,{frost:0,raider:2000,defender:3500,crusher:6000,titan:10000});
 assert.deepEqual(ITEM_PRICES.weapons,{'frost-viper':0,'frost-rage':1500,'frost-cryo':3000,'frost-havoc':5000,'frost-reaper':8000});
 for(const [kind,items]of Object.entries(ITEM_PRICES))for(const [id,price]of Object.entries(items)){
  const entry=ARMORY_CATALOG[kind].find(c=>c.id===id);assert.equal(entry.price,price);
  assert.ok(existsSync('public/'+entry.asset.replace(/^\.\//,'').split('?')[0]));
  if(kind==='vehicles'){assert.equal(VEHICLE_TYPES[id].price,price);assert.equal(VEHICLE_TYPES[id].free,id==='frost');}
 }
});
test('purchase requires confirmation and sufficient funds; duplicate/stale clicks cannot deduct twice',()=>{
 for(const [kind,id]of [['vehicles','raider'],['weapons','frost-rage']]){
  const price=ITEM_PRICES[kind][id],f=fixture({gold:price}),raw=f.raw();
  assert.equal(f.store.armoryTransaction({kind,id,operation:'buy'}).code,'CONFIRM PURCHASE');assert.equal(f.raw(),raw);
  assert.equal(f.store.armoryTransaction({kind,id,operation:'select'}).ok,false);assert.equal(f.raw(),raw);
  const r=buy(f,kind,id);assert.ok(r.ok);assert.equal(lgBalance(r.profile),0);assert.ok(ownsItem(r.profile,kind,id));assert.equal(r.profile.armory.purchases[`${kind}:${id}`].price,price);
  assert.equal(buy(f,kind,id).code,'ALREADY OWNED');assert.equal(lgBalance(f.store.load()),0);
  const poor=fixture({gold:price-1}),before=poor.raw();assert.equal(buy(poor,kind,id).code,'NOT ENOUGH LG');assert.equal(poor.raw(),before);
 }
});
test('all paid ownership and both selections survive reload and export/import without losing existing progress',()=>{
 const f=fixture({gold:100000,xp:77,level:3,unknown:['keep']});let spent=0;
 for(const [kind,prices]of Object.entries(ITEM_PRICES))for(const [id,price]of Object.entries(prices)){
  if(price){assert.ok(buy(f,kind,id).ok);spent+=price;}
  const r=f.store.armoryTransaction({operation:'select',kind,id});assert.ok(r.ok);assert.equal(selectedItem(f.store.load(),kind),id);
 }
 let p=f.store.load();assert.equal(lgBalance(p),100000-spent);assert.equal(p.xp,77);assert.deepEqual(p.unknown,['keep']);
 const exported=f.store.exportSave(),reloaded=createGuestStore({getStorage:()=>f.storage});
 assert.equal(selectedItem(reloaded.load(),'vehicles'),'titan');assert.equal(selectedItem(reloaded.load(),'weapons'),'frost-reaper');
 p=reloaded.importSave(exported);assert.equal(lgBalance(p),100000-spent);assert.equal(Object.keys(p.armory.purchases).length,8);assert.equal(p.armory.ownedWeapons.length,5);assert.equal(p.armory.ownedVehicles.length,5);
});
test('unknown IDs, unconfirmed actions, storage failure and insufficient LG leave balance/ownership unchanged',()=>{
 const f=fixture({gold:10000}),raw=f.raw();
 for(const action of [{kind:'vehicles',id:'__proto__',operation:'buy',confirmed:true},{kind:'weapons',id:'frost-reaper',operation:'hack'},{kind:'currency',id:'gold',operation:'select'}])assert.equal(f.store.armoryTransaction(action).ok,false);
 assert.equal(f.raw(),raw);f.fail=true;assert.throws(()=>buy(f,'weapons','frost-rage'));assert.equal(f.raw(),raw);assert.equal(f.events.length,0);
 assert.equal(ownsItem(f.store.load(),'weapons','frost-rage'),false);
});
test('coin, defeat, clear, activity, achievement and Workbench values use the original values times ten; XP is unchanged',()=>{
 assert.equal(COIN_BOXES.reduce((sum,c)=>sum+c.reward,0),3050);assert.deepEqual([...new Set(COIN_BOXES.map(c=>c.reward))].sort((a,b)=>a-b),[50,100,150,200]);
 assert.deepEqual(DEFEAT_REWARDS,{runner:[24,50],wolf:[32,70],armored:[50,110],toxic:[60,130],bear:[220,500],king:[420,950]});
 for(const [id,old]of Object.entries({health:[60,140,260],movement:[80,180],effectiveness:[100,240,450],capacity:[70,160],vehicle:[90,210]}))assert.deepEqual(UPGRADES[id].prices,old.map(n=>n*10));
 const originalGold=[5,10,20,8,10,10,15,25,5,15,30,12,12,12,5,10,25,40,8,20,8,15,5,10,10];
 assert.deepEqual(ACHIEVEMENTS.map(a=>a.gold),originalGold.map(n=>n*10));assert.equal(ACHIEVEMENTS[0].xp,20);
 assert.deepEqual(progressionStats(null),{maxHealth:100,movement:1,damage:1,capacity:1,braking:1});
});
test('real guest reward paths pay scaled LG, preserve cooldowns, and charge scaled upgrade prices',()=>{
 const f=fixture({gold:1000,xp:0,level:2}),client=createSurvivorProgression({session:'s',request:a=>f.store.survivorProgress(a)});
 assert.equal(f.store.collectCoin(COIN_BOXES[0],1000).gold,50);assert.equal(f.store.collectCoin(COIN_BOXES[0],1000),null);
 assert.equal(client.visit('forest').gold,30);assert.equal(client.launch('frost-b01','trip').gold,30);
 client.enemy({kind:'death',id:'town-runner-01',type:'runner',region:'town'},{level:()=>1});
 assert.equal(lgBalance(f.store.load()),1160);
 const hoops=f.store.awardHoops({courtId:'hoops-b01',baskets:2,score:4,runId:'hoops-run'});assert.equal(hoops.gold,20);assert.equal(hoops.xp,6);
 const upgrade=client.purchase('health',0);assert.ok(upgrade);assert.equal(upgrade.gold,-600);assert.equal(lgBalance(upgrade.profile),580);
 client.dispose();
});
test('resumed activity/journal reward paths pay scaled LG without multiplying baskets, XP or run counts',()=>{
 const f=fixture({gold:0}),resume=f.store.survivorProgress({kind:'resume',session:'s'});assert.ok(resume);
 const a=f.store.survivorProgress({kind:'activity',session:'s',key:'launch:test',time:1000,event:{kind:'launch',station:'frost-b01'}});
 assert.equal(a.xp,20);assert.equal(a.gold,30);
 const h=f.store.awardHoops({courtId:'hoops-b01',baskets:2,score:4,runId:'h1'});assert.equal(h.gold,20);assert.equal(h.xp,6);
 assert.equal(h.profile.survivorSave.journal.hoopsBaskets,2);assert.equal(h.profile.survivorSave.journal.hoopsRuns,1);
});
test('lobby weapon equipment reuses the two-slot inventory and retains ammo/current charge when held',()=>{
 const f=fixture({gold:5000}),inventory={slots:[{id:'frost-viper',energy:9},null],active:0,ammo:{version:1,reserve:23,claimed:{box:900}}};
 let p=f.store.load(),prepared=armoryInventory(p,inventory,id=>EQUIPMENT_ENERGY[id].capacity);assert.deepEqual(prepared,inventory);
 buy(f,'weapons','frost-rage');p=f.store.armoryTransaction({operation:'select',kind:'weapons',id:'frost-rage'}).profile;
 prepared=armoryInventory(p,inventory,id=>EQUIPMENT_ENERGY[id].capacity);assert.deepEqual(prepared.ammo,inventory.ammo);assert.equal(prepared.slots[0].id,'frost-rage');assert.equal(prepared.slots.length,2);
 prepared.slots[0].energy=7;assert.equal(armoryInventory(p,prepared,id=>EQUIPMENT_ENERGY[id].capacity).slots[0].energy,7);
 const malicious={...inventory,slots:[{id:'frost-reaper',energy:96},null]};assert.equal(armoryInventory(p,malicious,id=>EQUIPMENT_ENERGY[id].capacity).slots.some(s=>s?.id==='frost-reaper'),false);
});
test('direct vehicle entry fails closed for locked vehicles without loading/spawning anything',()=>{
 let requested=0;
 const system=createVehicleSystem({THREE,scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),doc:null,surfaceY:()=>0,assetCache:{acquireURL(){requested++;throw Error('No load expected');}}});
 for(const id of ['raider','defender','crusher','titan'])assert.equal(system.enter({body:{type:VEHICLE_TYPES[id]}},{}),false);
 assert.equal(requested,0);system.dispose();
 assert.ok(VEHICLE_PLACEMENTS.some(p=>p.type==='frost'));assert.ok(VEHICLE_PLACEMENTS.some(p=>p.type==='raider'));
});
test('menu entry remains lazy, uses confirmation and shared cache; no Survival world starts for the menus',()=>{
 const main=readFileSync('src/main.js','utf8'),menu=readFileSync('src/ui/armory-menu.js','utf8'),preview=readFileSync('src/ui/armory-preview.js','utf8');
 assert.ok(main.includes("import('./ui/armory-menu.js')"));assert.ok(!main.includes('prewarm()'));
 assert.ok(menu.includes('NOT ENOUGH LG'));assert.ok(menu.includes('confirmed:true'));assert.ok(menu.includes('aria-modal="true"'));assert.ok(menu.includes('ui.inert=true'));
 assert.ok(preview.includes('survivalAssets.acquireURL'));assert.ok(preview.includes('lease?.release()'));assert.ok(preview.includes('renderer.dispose()'));
 for(const source of [menu,preview]){assert.ok(!source.includes("import('../survival/scene"));assert.ok(!source.includes('mountSurvivalScene'));}
});
