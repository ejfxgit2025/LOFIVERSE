import {createCoinPickups} from './coin-pickups.js';
import { survivalAssets } from '../asset-cache.js';
import { FROST_ARMORY_DISPLAYS, AMMO_BOXES, ammoBoxesForCell } from '../world/regional-content.js';
import { cell, cellAt } from '../world/config.js';
import { surfaceHeightAt } from '../world/terrain.js';
import { WEAPON_FITS, createEquipmentVisuals } from './frost-equipment-visuals.js';
export { WEAPON_FITS } from './frost-equipment-visuals.js';
import {EQUIPMENT_ENERGY,createEquipmentEffects} from './frost-equipment-effects.js';
import {createEquipmentAudio} from './frost-equipment-audio.js';
import {createEquipmentHudSpacing,ammoFeedbackState} from './context-hud-layout.js';
import {equipmentHudMarkup,ITEM_IMAGES} from './frost-equipment-hud.js';
import {createCollectibleColliders} from './collectible-colliders.js';
import {ITEM_PRICES} from '../../player/economy.js';
const RANGE=2.65;
export const AMMO_STORAGE_KEY='lofiverse.survival.ammo-boxes.v1';
export const AMMO_RESPAWN_MS=5*60*1000,AMMO_BOX_YIELD=10,AMMO_BOX_SCALE=.8;
const AMMO_LOAD_RANGE=92,AMMO_IDS=new Set(AMMO_BOXES.map(b=>b.id));
const WEAPON_LOCK_MESSAGE='LOCKED — Purchase in Weapons';
const money=n=>Number(n||0).toLocaleString('en-US');
const lockedWeaponText=stand=>`${stand?.name||stand?.id||'Weapon'} · ${money(ITEM_PRICES.weapons?.[stand?.id]??0)} LG · ${WEAPON_LOCK_MESSAGE}`;
// Device-local claimed timestamps and reserve. A claimed box stays unavailable
// for the full five minutes across reloads and cell transitions.
export function createAmmoStore({storage,now=()=>Date.now()}={}){
  let store=storage;
  if(store===undefined){try{store=globalThis.localStorage;}catch{store=null;}}
  let reserve=0;const claimed=new Map();
  try{
    const raw=store?.getItem?.(AMMO_STORAGE_KEY);
    if(raw){
      const saved=JSON.parse(raw);
      if(saved?.version===1){
        const t=now();
        if(Number.isFinite(saved.reserve)&&saved.reserve>0)reserve=Math.min(1e6,Math.floor(saved.reserve));
        if(saved.claimed&&typeof saved.claimed==='object'){
          for(const [id,until] of Object.entries(saved.claimed)){
            if(!AMMO_IDS.has(id)||!Number.isFinite(until))continue;
            const capped=Math.min(until,t+AMMO_RESPAWN_MS);
            if(capped>t)claimed.set(id,capped);
          }
        }
      }
    }
  }catch{/* corrupt or blocked storage starts clean in memory */}
  function persist(){
    try{
      if(!store?.setItem)return;
      const times={};for(const [id,until] of claimed)times[id]=until;
      store.setItem(AMMO_STORAGE_KEY,JSON.stringify({version:1,reserve,claimed:times}));
    }catch{/* storage optional */}
  }
  function available(id,t=now()){
    if(!AMMO_IDS.has(id))return false;
    const until=claimed.get(id);
    if(until===undefined)return true;
    if(until>t)return false;
    claimed.delete(id);persist();return true;
  }
  return {
    reserve:()=>reserve,
    saveState:()=>({version:1,reserve,claimed:Object.fromEntries(claimed)}),
    available,
    collect(id,t=now()){
      if(!available(id,t))return 0;
      claimed.set(id,t+AMMO_RESPAWN_MS);
      reserve=Math.min(1e6,reserve+AMMO_BOX_YIELD);
      persist();return AMMO_BOX_YIELD;
    },
    prune(t=now()){
      let changed=false;
      for(const [id,until] of claimed)if(until<=t){claimed.delete(id);changed=true;}
      if(changed)persist();return changed;
    },
    nextExpiry(){let next=Infinity;for(const until of claimed.values())if(until<next)next=until;return next;},
  };
}

// Standalone owner; provider seams allow focused lifecycle tests without WebGL.
export function createFrostEquipment({ THREE, player, camera=null, doc=document, mobile=false, scene=null,
  allowed=()=>true, standReady=()=>false, assets=survivalAssets,
  stands=FROST_ARMORY_DISPLAYS, storage=undefined, now=()=>Date.now(), canOccupyCoin=()=>true, traceProjectile=null,capacityScale=()=>1,initialState=null,onInventoryChange=()=>{}, 
  addCollider, removeCollider, canUseWeapon=id=>id==='frost-viper' }={}) {
  const restoredSlots=initialState?.slots?.map(s=>s?{...s}:null)||[null,null];
  const slots=[null,null]; let active=0, pending=null, pendingTarget=0, loading=false, disposed=false;
  const capacity=id=>Math.round(EQUIPMENT_ENERGY[id].capacity*Math.max(1,Math.min(1.4,Number(capacityScale())||1)));
  let notice='', noticeUntil=0, uiKey='';
  let cooldown=0,rechargeLeft=0,aiming=false;
  const ammoStore=createAmmoStore({storage:initialState?.ammo?{getItem:()=>JSON.stringify(initialState.ammo),setItem:()=>onInventoryChange()}:storage,now});
  let ammoBatch=null,ammoLease=null,ammoLoaded=false,ammoLoading=false,ammoUnavailable=false;
  let ammoTemplate=null,ammoCellKey='',ammoDirty=true,ammoNextExpiry=ammoStore.nextExpiry(),ammoProbeAt=0;
  const ammoDummy=new THREE.Object3D(),ammoMatrix=new THREE.Matrix4();
  const effects=createEquipmentEffects({THREE,scene,assets,traceProjectile}),audio=createEquipmentAudio();
  const ammoColliders=createCollectibleColliders({kind:'ammo-box',addCollider,removeCollider});
  const coins=createCoinPickups({THREE,scene,player,assets,doc,now,mobile,canOccupy:canOccupyCoin,addCollider,removeCollider});
  const launchOrigin=new THREE.Vector3(),launchDir=new THREE.Vector3(),aimPoint=new THREE.Vector3();
  const abort=new AbortController();
  const root=doc?.querySelector?.('#survival');
  const ui=doc?.createElement?.('div');
  if(ui){
    ui.className='frost-equipment';ui.hidden=true;
    ui.innerHTML=equipmentHudMarkup();
    root?.appendChild(ui);
  }
  const status=ui?.querySelector('.equipment-status'),actions=ui?.querySelector('.equipment-actions');
  const energy=ui?.querySelector('.equipment-energy'),itemImage=ui?.querySelector('[data-equipment-image]');
  const energyCurrent=ui?.querySelector('.equipment-ammo-current'),energyCapacity=ui?.querySelector('.equipment-ammo-capacity');
  const exitButton=ui?.querySelector('.equipment-exit');
  exitButton?.addEventListener?.('click',()=>{doc?.querySelector?.('#survival-back')?.click?.();});
  const ammoLabel=ui?.querySelector('.equipment-ammo'),ammoHint=ui?.querySelector('.equipment-feedback');
  const hudSpacing=createEquipmentHudSpacing({root,host:ui,card:status});
  const recharging=ui?.querySelector('.equipment-recharging'),reticle=ui?.querySelector('.equipment-reticle');
  const scope=ui?.querySelector('.equipment-scope');
  const actionButtons=Object.fromEntries(['fire','aim','swap','recharge'].map(a=>[a,ui?.querySelector(`[data-equipment-action="${a}"]`)]));
  const prompt=ui?.querySelector('.equipment-prompt'),copy=ui?.querySelector('.equipment-copy');
  const pickup=ui?.querySelector('.equipment-pickup'),pickupIcon=ui?.querySelector('.equipment-pickup-icon');
  const pickupText=ui?.querySelector('.equipment-pickup-text'),cancel=ui?.querySelector('.equipment-cancel');
  const replacePanel=ui?.querySelector('.equipment-replace'),replaceNew=ui?.querySelector('[data-replace-new]');
  const replaceButtons=[0,1].map(i=>ui?.querySelector(`[data-replace-slot="${i}"]`));
  const replaceImages=[0,1].map(i=>ui?.querySelector(`[data-replace-image="${i}"]`));
  const replaceEnergy=[0,1].map(i=>ui?.querySelector(`[data-replace-energy="${i}"]`));
  // GLTFLoader sanitizes animation target names: hand.R becomes handR.
  // Resolve both authored and loaded names without renaming the animated rig.
  const bone=name=>player.object.getObjectByName(name)
    ||player.object.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name));
  const hand=bone('hand.R'),back=bone('chest');
  const visuals=createEquipmentVisuals({THREE,player,bone,hand,back});
  function clearPose(){visuals.clearPose();}
  function usable(){return !disposed&&allowed()&&!player.scripted&&!player.seated&&!player.state?.dead;}
  function nearest(){
    if(!usable())return null;
    let result=null,distance=RANGE;
    for(const s of stands){
      const d=Math.hypot(player.position.x-s.x,player.position.z-s.z);
      if(d<distance&&standReady(s.id)){distance=d;result=s;}
    }
    return result;
  }
  function nearestAmmo(){
    if(!usable())return null;
    const t=now();let result=null,best=RANGE;
    for(const box of AMMO_BOXES){
      if(!ammoStore.available(box.id,t))continue;
      const distance=Math.hypot(player.position.x-box.x,player.position.z-box.z);
      if(distance<best){best=distance;result={box,distance};}
    }
    return result;
  }
  function nearestPickup(){
    const ammo=nearestAmmo(),coin=usable()?coins.nearest(RANGE):null;
    return coin&&coin.distance<(ammo?.distance??Infinity)?{...coin,coin:true}:ammo;
  }
  function pickBox(candidate){
    if(!candidate.coin)return pickAmmo(candidate.box);
    const got=coins.collect(candidate);if(!got)return false;
    audio.unlock();audio.play('coin');message(`+${got} LG`);return true;
  }
  function nearestAmmoDistance(t){
    let best=Infinity;
    for(const box of AMMO_BOXES){
      if(!ammoStore.available(box.id,t))continue;
      const distance=Math.hypot(player.position.x-box.x,player.position.z-box.z);
      if(distance<best)best=distance;
    }
    return best;
  }
  function rebuildAmmo(c){
    if(!ammoBatch)return;
    let count=0;const solids=[];
    if(c){
      const t=now();
      for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
        for(const box of ammoBoxesForCell(cell(c.x+dx,c.z+dz))){
          if(!ammoStore.available(box.id,t))continue;
          const gy=surfaceHeightAt(box.x,box.z,32);
          ammoDummy.position.set(box.x,gy+.012,box.z);
          ammoDummy.rotation.set(0,box.yaw,0);ammoDummy.scale.setScalar(AMMO_BOX_SCALE);
          ammoDummy.updateMatrix();
          ammoMatrix.multiplyMatrices(ammoDummy.matrix,ammoTemplate);
          ammoBatch.setMatrixAt(count++,ammoMatrix);
          solids.push({id:box.id,x:box.x,z:box.z,y:gy});
        }
      }
    }
    ammoBatch.count=count;ammoBatch.visible=count>0;
    if(count){ammoBatch.instanceMatrix.needsUpdate=true;ammoBatch.computeBoundingSphere();}
    ammoColliders.sync(solids);
  }
  function attachAmmoTemplate(gltf){
    let source=null;
    gltf?.scene?.traverse?.(node=>{if(!source&&node.isMesh&&node.geometry)source=node;});
    if(!source)throw Error('Ammo box model has no mesh');
    gltf.scene.updateMatrixWorld(true);
    ammoTemplate=source.matrixWorld.clone();
    // One shared instance batch keeps the cached geometry, material and textures.
    ammoBatch=new THREE.InstancedMesh(source.geometry,source.material,AMMO_BOXES.length);
    ammoBatch.name='ammo-boxes';ammoBatch.count=0;ammoBatch.visible=false;
    ammoBatch.castShadow=false;ammoBatch.receiveShadow=false;
    ammoBatch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(ammoBatch);
    rebuildAmmo(cellAt(player.position.x,player.position.z));ammoDirty=false;
  }
  function requestAmmo(){
    if(ammoLoaded||ammoLoading||ammoUnavailable||disposed||!scene||typeof THREE?.InstancedMesh!=='function')return;
    try{
      const lease=typeof assets?.acquire==='function'?assets.acquire('ammo-box'):null;
      const pending=lease?lease.promise:(typeof assets?.load==='function'?assets.load('ammo-box'):null);
      if(!pending)return;
      ammoLoading=true;
      Promise.resolve(pending).then(gltf=>{
        if(disposed||!gltf){lease?.release?.();return;}
        try{attachAmmoTemplate(gltf);ammoLease=lease;ammoLoaded=true;}
        catch{lease?.release?.();ammoUnavailable=true;}
      }).catch(()=>{lease?.release?.();ammoUnavailable=true;}).finally(()=>{ammoLoading=false;});
    }catch{ammoUnavailable=true;ammoLoading=false;}
  }
  function pickAmmo(box){
    const t=now(),got=ammoStore.collect(box.id,t);
    if(!got)return false;onInventoryChange();
    ammoNextExpiry=Math.min(ammoNextExpiry,t+AMMO_RESPAWN_MS);
    ammoDirty=true;
    if(ammoBatch){rebuildAmmo(cellAt(player.position.x,player.position.z));ammoDirty=false;}
    audio.unlock();audio.play('pickup');
    message(`+${got} AMMO`);return true;
  }
  function updateAmmo(){
    const t=now();
    if(t>=ammoNextExpiry){
      if(ammoStore.prune(t))ammoDirty=true;
      ammoNextExpiry=ammoStore.nextExpiry();
    }
    const c=cellAt(player.position.x,player.position.z),key=c?.key||'';
    if(key!==ammoCellKey){ammoCellKey=key;ammoDirty=true;}
    if(ammoDirty&&ammoBatch){rebuildAmmo(c);ammoDirty=false;}
    if(!ammoLoaded&&!ammoLoading&&!ammoUnavailable&&scene&&t>=ammoProbeAt){
      ammoProbeAt=t+350;
      if(nearestAmmoDistance(t)<=AMMO_LOAD_RANGE)requestAmmo();
    }
  }
  function attach(){
    for(let i=0;i<2;i++){
      const entry=slots[i];if(!entry)continue;
      visuals.attach(entry,i===active);
    }
  }
  function select(index){
    if(!usable()||loading||(index!==0&&index!==1))return false;
    if(pending){void take(pending,index);return true;}
    if(!slots[index])return false;
    stopActions();active=index;pending=null;attach();audio.update(slots[active]?.id);audio.play('swap');refresh();onInventoryChange();return true;
  }
  function refresh(){
    if(!ui)return;
    const enabled=usable(),stand=nearest(),box=nearestPickup();
    const standD=stand?Math.hypot(player.position.x-stand.x,player.position.z-stand.z):Infinity;
    const focusBox=Boolean(box&&box.distance<standD);
    // An item already in either equipped slot is never offered as a pickup.
    const near=!focusBox&&stand&&!slots.some(s=>s?.id===stand.id)?stand:null;
    const nearLocked=Boolean(near&&!canUseWeapon(near.id));
    if(!near||pending?.id!==near.id||nearLocked)pending=null;
    if(!pending)pendingTarget=active;
    ui.hidden=!enabled;
    const text=notice&&Date.now()<noticeUntil?notice:'';
    const lockedText=nearLocked?lockedWeaponText(near):'';
    const entry=slots[active],reserve=ammoStore.reserve();
    const key=JSON.stringify([enabled,near?.id,nearLocked,focusBox?box.box.id:'',pending?.id,pendingTarget,loading,text,active,mobile,
      slots.map(s=>s?`${s.id}:${s.energy}`:null),reserve,rechargeLeft>0,aiming]);
    if(key===uiKey)return;uiKey=key;
    status.hidden=actions.hidden=!enabled||(!entry&&reserve<=0);
    status.classList.toggle('is-ammo-only',!entry);
    // Exactly one centred sight: normal crosshair OR compact scope reticle.
    reticle.hidden=!enabled||!entry||aiming;
    scope.hidden=!enabled||!entry||!aiming;
    if(entry){
      if(itemImage)itemImage.innerHTML=ITEM_IMAGES[entry.id]||'';
      energy.textContent=`${entry.energy} / ${capacity(entry.id)}`;
      if(energyCurrent)energyCurrent.textContent=String(entry.energy);
      if(energyCapacity)energyCapacity.textContent=`/ ${capacity(entry.id)}`;
      status.setAttribute('aria-label',`Energy ${entry.energy} of ${capacity(entry.id)} · Ammo reserve ${reserve}`);
    }else status.setAttribute('aria-label',`Ammo reserve ${reserve}`);
    if(ammoLabel)ammoLabel.textContent=entry||reserve>0?`${reserve} AMMO`:'';
    if(exitButton)exitButton.hidden=!enabled;
    recharging.hidden=!entry||rechargeLeft<=0;
    const feedback=ammoFeedbackState({equipped:Boolean(entry),energy:entry?.energy,reserve,reloading:rechargeLeft>0,mobile});
    if(ammoHint){ammoHint.textContent=feedback.text;ammoHint.hidden=!enabled||!feedback.text;}
    actionButtons.recharge.classList.toggle('is-needed',feedback.reload);
    actionButtons.recharge.setAttribute('aria-label',rechargeLeft>0?'Reloading':feedback.reload?'Reload magazine':feedback.kind==='empty'?'No ammo — recharge energy':'Recharge energy');
    actionButtons.swap.hidden=!slots[1-active];
    actionButtons.fire.disabled=actionButtons.aim.disabled=!entry||loading||rechargeLeft>0;
    actionButtons.recharge.disabled=!entry||loading||rechargeLeft>0||entry.energy===capacity(entry.id);
    actionButtons.aim.setAttribute('aria-pressed',String(aiming));
    actionButtons.aim.classList.toggle('is-held',aiming);
    const showReplace=enabled&&Boolean(pending)&&Boolean(slots[0])&&Boolean(slots[1]);
    replacePanel.hidden=!showReplace;
    if(showReplace){
      if(replaceNew)replaceNew.innerHTML=ITEM_IMAGES[pending.id]||'';
      for(let i=0;i<2;i++){
        const s=slots[i],button=replaceButtons[i];if(!button)continue;
        button.hidden=!s;button.disabled=loading;
        button.classList.toggle('is-target',pendingTarget===i);
        if(replaceImages[i])replaceImages[i].innerHTML=s?ITEM_IMAGES[s.id]||'':'';
        if(replaceEnergy[i])replaceEnergy[i].textContent=s?`${s.energy}`:'';
      }
    }
    prompt.hidden=!enabled||!(near||focusBox||text||pending);
    prompt.classList.toggle('is-locked',nearLocked);
    // One proximity prompt at a time: while the weapon/ammo/coin prompt owns
    // the interaction (E already resolves equipment first), the survival root
    // class stands down the vehicle, FrostLaunch and FrostHoops prompts.
    root?.classList?.toggle?.('equipment-prompt-active',!prompt.hidden);
    copy.textContent=text||(loading?'Preparing equipment…':'')||(focusBox?(box.coin?`LG Coin Box · +${box.box.reward} LG`:`Ammo box · +${AMMO_BOX_YIELD}`):lockedText);
    copy.classList.toggle('is-lg-reward',Boolean(text&&/^\+\d+ LG$/.test(text)));
    pickup.hidden=!(near||focusBox)||loading||nearLocked;
    pickup.disabled=loading||!enabled||nearLocked;
    pickup.classList.toggle('is-mobile',Boolean(mobile));
    pickup.classList.toggle('is-desktop',!mobile);
    pickupIcon.hidden=!mobile;
    pickupText.textContent=nearLocked?'':(mobile?'':(focusBox?'[E] PICK UP':(pending?'[E] REPLACE':'[E] PICK UP')));
    pickup.setAttribute('aria-label',nearLocked?lockedText:focusBox?(box.coin?'Pick up LG Coin Box':'Pick up ammo box'):pending?'Replace equipment':'Pick up equipment');
    cancel.hidden=!pending||focusBox||nearLocked;
    hudSpacing.update();
  }
  function cancelPending(){pending=null;pendingTarget=active;refresh();}
  function message(text){notice=text;noticeUntil=Date.now()+3000;refresh();}
  async function take(stand,index,restoreEnergy=null){
    if(!canUseWeapon(stand.id)){message(lockedWeaponText(stand));return false;}
    loading=true;pending=null;notice='';refresh();let instance=null;
    try{
      if(!hand||!back)throw Error('Character attachment points unavailable');
      instance=await assets.instantiate(stand.id,{signal:abort.signal});
      // Never commit a late load after leaving the stand or entering another mode.
      if(disposed||!canUseWeapon(stand.id)||(restoreEnergy===null&&(!usable()||nearest()?.id!==stand.id))){instance.dispose();return false;}
      const model=instance.scene,fit=WEAPON_FITS[stand.id];
      model.updateMatrixWorld(true);
      const bounds=new THREE.Box3().setFromObject(model),size=bounds.getSize(new THREE.Vector3());
      const longest=Math.max(size.x,size.y,size.z);
      if(bounds.isEmpty()||!Number.isFinite(longest)||longest<1e-6)throw Error('Invalid model bounds');
      const scale=fit.length/longest,center=bounds.getCenter(new THREE.Vector3());
      const socket=new THREE.Group(),pivot=new THREE.Group();socket.name=`equipment-${stand.id}`;
      model.scale.multiplyScalar(scale);
      model.position.sub(center.multiplyScalar(scale));
      pivot.position.set(-fit.grip[0],-fit.grip[1],-fit.grip[2]);
      pivot.add(model);socket.add(pivot);
      model.traverse(n=>{if(n.isMesh){n.castShadow=false;n.receiveShadow=false;}});
      const previous=slots[index];
      // Anchor follows the normalized model pivot; carry/hand transforms stay untouched.
      const emitter=new THREE.Group();emitter.name='equipment-energy-emitter';
      emitter.position.z=(stand.id==='frost-cryo'?1:-1)*size.z*scale*.5;
      emitter.rotation.y=stand.id==='frost-cryo'?0:Math.PI;pivot.add(emitter);
      stopActions();
      slots[index]={id:stand.id,name:stand.name,socket,instance,emitter,energy:restoreEnergy===null?capacity(stand.id):Math.min(capacity(stand.id),Math.max(0,restoreEnergy))};active=index;restoredSlots[index]=null;
      previous?.socket.removeFromParent();previous?.instance.dispose();
      attach();audio.update(stand.id);onInventoryChange();return true;
    }catch(error){instance?.dispose();if(!disposed)message('Weapon unavailable — try again');}
    finally{loading=false;if(!disposed)refresh();}
  }
  function interact(){
    const box=nearestPickup(),stand=nearest();
    const standD=stand?Math.hypot(player.position.x-stand.x,player.position.z-stand.z):Infinity;
    if(box&&box.distance<standD)return pickBox(box);
    if(!stand)return false;
    if(loading)return true;
    if(!canUseWeapon(stand.id)){pending=null;notice='';refresh();return true;}
    const existing=slots.findIndex(s=>s?.id===stand.id);
    if(existing!==-1){if(pending){pending=null;refresh();}select(existing);return true;}
    const free=slots.indexOf(null);
    if(free===-1){
      if(pending?.id!==stand.id){pending=stand;pendingTarget=active;audio.update(null);refresh();return true;}
      void take(stand,pendingTarget);return true;
    }
    void take(stand,free);return true;
  }
  const chooseReplacement=index=>{if(!pending||loading)return;void take(pending,index);};
  const onReplaceClick=[0,1].map(i=>()=>chooseReplacement(i));
  replaceButtons.forEach((button,i)=>button?.addEventListener?.('click',onReplaceClick[i]));
  function setAim(on){
    const next=Boolean(on&&usable()&&slots[active]&&!rechargeLeft);
    if(next===aiming)return;aiming=next;
    // The player controller owns the shared over-the-shoulder aim rig, so
    // desktop right-click and the mobile Aim button drive one camera state.
    // Camera transforms/projection belong ONLY to lofi-controller. No fallback
    // zoom writer here: a missing camera rig must not introduce stacked zoom.
    player?.setAiming?.(next);
  }
  function stopActions(){cooldown=0;rechargeLeft=0;setAim(false);effects.clear();audio.stop();}
  function recharge(){
    const entry=slots[active];if(!entry||rechargeLeft>0||entry.energy===capacity(entry.id))return;
    // Aim mode pauses for the recharge through setAim's gating and resumes on
    // its own; a toggled aim input must not be cancelled here.
    rechargeLeft=1.15;effects.clear();if(!pending)audio.play('recharge');
  }
  function launchProjectile(entry){
    if(typeof camera?.getWorldDirection==='function')camera.getWorldDirection(launchDir);
    else launchDir.set(0,0,-1);
    if(launchDir.lengthSq()<1e-8)launchDir.set(0,0,-1);else launchDir.normalize();
    const anchor=entry.emitter||entry.socket;
    anchor?.updateWorldMatrix?.(true,false);
    if(anchor?.getWorldPosition)anchor.getWorldPosition(launchOrigin);
    else launchOrigin.set(0,0,0);
    // Like Titan, converge from the live attachment onto the camera reticle,
    // rather than firing a parallel ray beneath/alongside the view.
    if(camera?.position){
      let distance=35;
      if(launchDir.y<-.01)distance=Math.min(distance,Math.max(6,
        (player.position.y+.15-camera.position.y)/launchDir.y));
      aimPoint.copy(camera.position).addScaledVector(launchDir,distance);
      launchDir.subVectors(aimPoint,launchOrigin).normalize();
    }
    launchOrigin.addScaledVector(launchDir,.18);
    effects.launch(launchOrigin,launchDir,entry.id);
  }
  function applyActions(dt,record={}){
    const step=Math.max(0,Math.min(.1,dt||0));
    if(record.swap){if(pending){pending=null;pendingTarget=active;refresh();}select(1-active);}
    if(record.recharge)recharge();
    if(rechargeLeft>0){
      rechargeLeft=Math.max(0,rechargeLeft-step);
      if(!rechargeLeft&&slots[active]){slots[active].energy=capacity(slots[active].id);onInventoryChange();}
    }
    setAim(record.aim);
    cooldown=Math.max(0,cooldown-step);
    const entry=slots[active];audio.update(pending?null:entry?.id);
    if(entry&&!pending&&!loading&&!rechargeLeft&&entry.energy===0&&(record.firePressed||record.fire))audio.play('empty');
    if(entry&&!loading&&!rechargeLeft&&entry.energy>0&&!cooldown&&(record.fire||record.firePressed)){
      entry.energy--;onInventoryChange();cooldown=EQUIPMENT_ENERGY[entry.id].interval;
      effects.emit(entry.emitter,entry.id);launchProjectile(entry);audio.play(entry.id);
      if(!pending&&entry.energy===0)audio.play('ammo-warning');
    }
    effects.update(step);
    actionButtons.fire?.classList.toggle('is-held',Boolean(entry&&!rechargeLeft&&entry.energy>0&&record.fire));
  }
  const onClick=()=>{audio.unlock();interact();},onCancel=()=>cancelPending();
  const onKey=e=>{if(e.code==='Escape'&&pending){e.preventDefault();cancelPending();}};
  pickup?.addEventListener('click',onClick);cancel?.addEventListener('click',onCancel);
  doc?.addEventListener?.('keydown',onKey);
  function suspend(){
    stopActions();player?.setEquipmentFacing?.(false);player?.resetAiming?.();visuals.suspend();coins.suspend();pending=null;
    root?.classList?.remove?.('equipment-prompt-active');
    for(const s of slots)if(s)s.socket.visible=false;
    if(ui)ui.hidden=true;if(ammoHint){ammoHint.hidden=true;ammoHint.textContent='';}hudSpacing.update();uiKey='';
  }
  const onBlur=()=>suspend(),onVisibility=()=>{if(doc.hidden)suspend();};
  globalThis.addEventListener?.('blur',onBlur);doc?.addEventListener?.('visibilitychange',onVisibility);
  return {interact,select,clearPose,suspend,notify:message,unlockAudio:()=>audio.unlock(),
    saveState:()=>({slots:slots.map((s,i)=>s?{id:s.id,energy:s.energy}:restoredSlots[i]),active,ammo:ammoStore.saveState()}),
    async restore(){if(!initialState)return;for(let i=0;i<2;i++){const saved=initialState.slots[i];if(saved){const stand=stands.find(s=>s.id===saved.id);if(stand)await take(stand,i,saved.energy);}}active=initialState.active;attach();}, 
    canAct:()=>usable()&&!loading&&Boolean(slots[active]),
    // Apply the aim state before the controller's camera update so entering or
    // leaving aim lands on the same frame across desktop and mobile input.
    syncAimInput:on=>{player?.setEquipmentFacing?.(usable()&&Boolean(slots[active]));setAim(on);},
    update(dt=0,record={}){
      if(!usable()){suspend();return;}
      for(const s of slots)if(s)s.socket.visible=true;
      visuals.update(slots[active]?.id,slots.some((entry,i)=>entry&&i!==active));
      applyActions(dt,record);updateAmmo();coins.update();refresh();
    },
    snapshot:()=>({slots:slots.map(s=>s?.id||null),active,pending:pending?.id||null,pendingTarget:pending?pendingTarget:null,loading,effects:effects.snapshot(),hand:hand?.name||null,back:back?.name||null,energy:slots.map(s=>s?.energy??null),ammo:ammoStore.reserve(),ammoBoxes:ammoBatch?.visible?ammoBatch.count:0,ammoColliders:ammoColliders.count(),aiming,recharging:rechargeLeft>0}),
    dispose(){
      if(disposed)return;stopActions();player?.setEquipmentFacing?.(false);player?.resetAiming?.();disposed=true;abort.abort();root?.classList?.remove?.('equipment-prompt-active');visuals.dispose();effects.dispose();audio.dispose();hudSpacing.dispose();
      if(ammoBatch){ammoBatch.removeFromParent();ammoBatch.dispose();ammoBatch=null;}
      ammoColliders.clear();
      ammoLease?.release?.();ammoLease=null;coins.dispose();
      for(const s of slots){s?.socket.removeFromParent();s?.instance.dispose();}
      pickup?.removeEventListener('click',onClick);cancel?.removeEventListener('click',onCancel);
      replaceButtons.forEach((button,i)=>button?.removeEventListener?.('click',onReplaceClick[i]));
      globalThis.removeEventListener?.('blur',onBlur);doc?.removeEventListener?.('visibilitychange',onVisibility);
      doc?.removeEventListener?.('keydown',onKey);ui?.remove();
    },
  };
}
