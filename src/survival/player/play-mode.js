// Phase 04.3: gameplay layer. Mounts LOFI into the existing Survival world,
// owns the third-person camera and both input schemes, and keeps the
// development orbit camera available as an opt-in debug tool.
import {inFrostArmoryFootprint} from '../world/regional-content.js';
import {createSurvivalAudio} from './survival-audio.js';
import { loadLofiCharacter, createPlayer } from './lofi-character.js';
import { createPlayerInput } from './player-input.js';
import { B01 } from '../world/config.js';
import { heightAt, gridHeightAt, surfaceHeightAt } from '../world/terrain.js';
import { iceAt, roadTint } from '../world/scenery.js';
import { bearingDegrees } from '../navigation/map-data.js';
import { createVehicleSystem } from '../vehicle/vehicle-system.js';
import { createFrostSystem } from '../frostlaunch/frost-system.js';
import { createHoopsSystem } from '../basketball/hoops-system.js';
import {ownsItem,armoryInventory} from '../../player/economy.js';
import {EQUIPMENT_ENERGY} from './frost-equipment-effects.js';
import { createFrostEquipment } from './frost-equipment.js';
import { createEnemySystem } from '../enemies/enemy-system.js';
import { createEnemyCombat } from '../enemies/enemy-combat.js';
import { createSurvivalHealth } from './health-system.js';
import { createRegionalInfection } from '../infection/regional-infection.js';
import { createInfectionFeedback } from '../infection/infection-feedback.js';
import {createSurvivorProgression} from '../progression/progression-client.js';
import {createUpgradeUi} from '../progression/upgrade-ui.js';
import {createJournalUi} from '../journal/journal-ui.js';
import {createLobbySettingsUi} from '../../ui/lobby-settings.js';
import {createSurvivorAutosave} from '../persistence/autosave.js';
import {AMMO_STORAGE_KEY} from './frost-equipment.js';
import {HEALTH_STORAGE_KEY} from '../../player/health.js';

export const SPAWN={ x:B01.x+16, z:B01.z-14 };

export function createPlayMode({ THREE, scene, camera, renderer, canvas, world, doc=document,
  onMapToggle=()=>{}, onStatus=()=>{}, mobile=false, quality=()=> 'high' }) {
  const soundscape=createSurvivalAudio({doc});
  let player=null, input=null, active=false, debugCamera=false, disposed=false;
  const audioHeading=()=>{const m=camera?.matrixWorld?.elements;return m?Math.atan2(-m[2],m[0]):player?.heading||0;};
  let vehicles=null, driving=false, frost=null, hoops=null, mapOpen=false, equipment=null, enemies=null;
  let health=null,combat=null,infection=null,infectionFeedback=null,progression=null,upgrades=null,upgradeOpen=false,journal=null,journalOpen=false,settings=null,autosave=null,writesDisabled=false;
  const gameplayAllowed=()=>active&&!upgradeOpen&&!journalOpen&&!health?.isDead()&&!player?.state?.dead&&!debugCamera&&!mapOpen&&!vehicles?.sequencing?.()&&!frost?.busy&&!hoops?.busy;
  const equipmentAllowed=()=>gameplayAllowed()&&!driving&&!vehicles?.driving;
  // The runtime attaches its own API after construction, so read through a
  // mutable holder instead of a value captured at construction time.
  let worldRef=world;
  const W=()=>worldRef||world;
  let readyPromise=null;
  const preparationAbort=new AbortController();
  const savedDetail={};if(typeof globalThis.CustomEvent==='function')doc?.dispatchEvent?.(new CustomEvent('lofiverse:coin-state',{detail:savedDetail}));
  let resumeCheckpoint=savedDetail.profile?.survivorSave?.checkpoint||null;
  let spawnPoint=resumeCheckpoint?.position||SPAWN,lastGrounded={...spawnPoint};
  function memoryStorage(saved,key){let raw=saved?JSON.stringify(saved):null;if(!raw){try{raw=globalThis.localStorage?.getItem(key)||null;}catch{}}return {getItem:()=>raw,setItem:(_k,v)=>{raw=v;autosave?.mark();}};}
  function captureSave(){if(writesDisabled||!infection||!enemies||!equipment||!health)return null;
    const p=player.position;
    if(health.isDead())lastGrounded={...SPAWN};
    else if(!driving&&!frost?.busy&&!hoops?.busy&&!player.scripted&&player.state.grounded&&W()?.isAreaReady?.(p.x,p.z,1)&&W()?.canMoveTo?.(p.x,p.z,.5))lastGrounded={x:p.x,z:p.z};
    return {seconds:autosave?.peek()||0,checkpoint:{version:1,infection:infection.saveState(),encounters:enemies.saveState(),position:{...lastGrounded},health:health.isDead()?null:health.saveHealth(),inventory:equipment.saveState(),healthBoxes:health.pickupState()}};
  }
  const flushSave=()=>writesDisabled?false:autosave?.flush()||false;
  const hideSave=()=>{if(doc?.hidden)flushSave();};
  const imported=()=>{writesDisabled=true;autosave?.dispose(false);settings?.close();};
  const hoopsCheckpoint=event=>{const captured=captureSave();if(captured)Object.assign(event.detail,captured);};
  const saveAck=event=>autosave?.ack(event.detail?.seconds||0);
  globalThis.addEventListener?.('pagehide',flushSave);globalThis.addEventListener?.('blur',flushSave);
  doc?.addEventListener?.('visibilitychange',hideSave);doc?.addEventListener?.('lofiverse:save-imported',imported);
  doc?.addEventListener?.('lofiverse:hoops-complete',hoopsCheckpoint,true);doc?.addEventListener?.('lofiverse:save-ack',saveAck);
  if(import.meta.env?.DEV&&typeof location!=='undefined'){
    const raw=new URLSearchParams(location.search).get('__frostSpawn');
    if(raw){const [x,z]=raw.split(',').map(Number);if(Number.isFinite(x)&&Number.isFinite(z))spawnPoint={x,z};}
  }
  let devVisible=false;
  const clock={ last:0 };

  // Colliders near LOFI only: the streamer already knows which chunks are live,
  // so we read their collision proxies rather than activating the whole world.
  // Nearby solid shapes only: the registrar indexes them per streamed chunk, so
  // this returns a handful of shapes rather than walking the world.
  function collidersProvider() {
    if(!W()?.collidersNear) return [];
    const p=player?player.position:SPAWN;
    return W().collidersNear(p.x,p.z,26);
  }
  // Standable surfaces (dock decks, aircraft wings). Called by the controller
  // as (radius, feetY) every frame, so it must return the height itself.
  function platformProvider(radius,feetY) {
    if(!W()?.platformAt) return null;
    const p=player?player.position:SPAWN;
    return W().platformAt(p.x,p.z,radius,feetY) ?? null;
  }

  // Tyre surface under a point: lake ice grips least, packed road most.
  function surfaceKindAt(x,z) {
    if(iceAt(x,z)>0.55) return 'ice';
    if(W()?.onRoadAt?.(x,z)) return 'road';
    return 'snow';
  }

  async function prepare() {
    if(readyPromise) return readyPromise;
    readyPromise=(async ()=>{
      onStatus('loading-character');
      const character=await loadLofiCharacter({ THREE, quality:'high', signal:preparationAbort.signal });
      if(disposed) { character.dispose?.(); return null; }
      progression=createSurvivorProgression({doc,persistent:true,onChange:(_profile,stats)=>health?.setMax(stats.maxHealth)});
      resumeCheckpoint=progression.profile?.survivorSave?.checkpoint||resumeCheckpoint;
      player=createPlayer({ THREE, scene, camera, canvas, character, collidersProvider,movementScale:()=>progression.stats.movement,
        groundHeight:(x,z)=>surfaceHeightAt(x,z,mobile?16:32),
        platformProvider,canMoveTo:(x,z,r)=>W()?.canMoveTo?.(x,z,r)??true, quality:()=>'high' });
      player.spawn(spawnPoint.x,spawnPoint.z);
      player.setCrouch(false);
      infectionFeedback=createInfectionFeedback({doc});
      infection=createRegionalInfection({initialState:resumeCheckpoint?.infection,playerLevel:()=>Number(progression.profile?.level??progression.profile?.progress?.level)||1,notify:event=>{infectionFeedback?.notify(event);soundscape.notify();}});
      // Construction is metadata-only; no enemy load joins startup readiness.
      enemies=createEnemySystem({THREE,scene,mobile,world:()=>W(),player:()=>player,infection,initialState:resumeCheckpoint?.encounters,legacyClaims:progression.profile?.survivorProgress?.session?.claims,
        targetDead:()=>health?.isDead()||player?.state?.dead,
        onEvent:event=>{
          progression?.enemy(event,infection);
          if(event.kind==='spawned')autosave?.mark();
          if(event.kind==='attack'){
            const applied=combat?.strike(event)||0;
            event={...event,healthApplied:applied>0,applied};
          }
          if(event.kind==='retired')combat?.forget(event.id);
          // Preserve the existing public diagnostic event surface.
          if(typeof globalThis.CustomEvent==='function')doc?.dispatchEvent?.(new CustomEvent('lofiverse:enemy',{detail:event}));
        }});
      const inventory=progression.profile?armoryInventory(progression.profile,resumeCheckpoint?.inventory,id=>Math.round(EQUIPMENT_ENERGY[id].capacity*progression.stats.capacity)):resumeCheckpoint?.inventory;
      equipment=createFrostEquipment({ THREE,player,camera,doc,mobile,scene,initialState:inventory,
        canUseWeapon:id=>ownsItem(progression.profile,'weapons',id),
        storage:memoryStorage(resumeCheckpoint?.inventory?.ammo,AMMO_STORAGE_KEY),onInventoryChange:()=>autosave?.mark(),
        traceProjectile:(a,b,id)=>enemies?.traceProjectile(a,b,id,progression.stats.damage),capacityScale:()=>progression.stats.capacity,
        allowed:equipmentAllowed,standReady:id=>W()?.armoryStandReady?.(id)===true,
        addCollider:(shape)=>W()?.addCollider?.(shape)??shape,
        removeCollider:(shape)=>W()?.removeCollider?.(shape),
        canOccupyCoin:(x,z)=>{
          if(!W()?.isAreaReady?.(x,z,.85))return false;
          const y=surfaceHeightAt(x,z,mobile?16:32),near=W()?.collidersNear?.(x,z,2)||[];
          for(const c of near){
            // Collectible boxes' own colliders must never block re-spawn claims.
            if(c.standable||c.collectible)continue;
            if(c.y!==undefined&&(c.y>y+1||c.y+(c.h||2.4)<y))continue;
            const dx=x-c.x,dz=z-c.z;
            if(c.r!==undefined&&Math.hypot(dx,dz)<c.r+.8)return false;
            if(c.halfW!==undefined){
              const cs=Math.cos(-(c.yaw||0)),sn=Math.sin(-(c.yaw||0));
              if(Math.abs(dx*cs-dz*sn)<c.halfW+.8&&Math.abs(dx*sn+dz*cs)<c.halfD+.8)return false;
            }
          }
          return true;
        } });
      health=createSurvivalHealth({THREE,scene,player,doc,mobile,maxHealth:progression.stats.maxHealth,initialHealth:resumeCheckpoint?.health,storage:memoryStorage(resumeCheckpoint?.healthBoxes,HEALTH_STORAGE_KEY),
        addCollider:(shape)=>W()?.addCollider?.(shape)??shape,
        removeCollider:(shape)=>W()?.removeCollider?.(shape),
        respawnReady:({x,z,signal})=>W()?.prepareRespawn?.(x,z,signal)??true,
        onDeath:()=>{
          journal?.close();upgrades?.close();lastGrounded={...SPAWN};progression?.journal(`death:${globalThis.crypto?.randomUUID?.()||Date.now()}`,{kind:'death'});input?.setEnabled(false);equipment?.suspend();enemies?.suspend();combat?.clear();
        },
        respawnPlayer:()=>{
          // Death always lands back on foot at B-01: leave any vehicle and
          // restore walking input for the current play state.
          if(driving){vehicles?.exit?.(player);setDriving(false);}
          combat?.clear({immunity:2});equipment?.suspend();enemies?.suspend();
          player?.setCrouch(false);player?.setScripted?.(false);player?.resetAiming?.();
          input?.setEnabled(active&&!debugCamera&&!frost?.busy&&!hoops?.busy&&!mapOpen);
        }});
      combat=createEnemyCombat({health,position:()=>player?.position,allowed:gameplayAllowed});
      upgrades=createUpgradeUi({doc,progression,
        allowed:()=>Boolean(progression.profile?.survivorProgress)&&active&&!journalOpen&&!health?.isDead()&&!debugCamera&&!mapOpen&&!driving&&!frost?.busy&&!hoops?.busy&&!vehicles?.sequencing?.()&&health.insideB01()&&inFrostArmoryFootprint(player.position.x,player.position.z,3),
        onOpen:open=>{upgradeOpen=open;input?.setEnabled(active&&!open&&!mapOpen&&!debugCamera&&!health?.isDead());
          if(open){equipment?.suspend();combat?.clear();enemies?.suspend();}
          vehicles?.setHudSuspended?.(open||mapOpen||debugCamera);}});
      const interactVehicle=()=>{
        if(!active||upgradeOpen||journalOpen||health?.isDead()||debugCamera||mapOpen||frost?.busy||hoops?.busy||!vehicles||!player) return;
        const wasDriving=vehicles.driving;
        if(!vehicles.interact(player)) return;
        if(vehicles.driving!==wasDriving) setDriving(vehicles.driving);
      };
      input=createPlayerInput({
        canvas, camera, controller:player, doc, mobile,
        onToggleMap:()=>{if(!upgradeOpen&&!journalOpen)onMapToggle();},
        onVehicleInteract:interactVehicle,
        onSelectWeapon:index=>equipment?.select(index),
        equipmentReady:()=>equipment?.canAct()===true,
        onEquipmentGesture:()=>equipment?.unlockAudio(),
        onInteract:()=>{
          if(!active||upgradeOpen||journalOpen||health?.isDead()||debugCamera||mapOpen)return;
          if(equipment?.interact()) return;
          if(frost?.interact()) { equipment?.suspend(); return; }
          if(hoops?.interact()) { equipment?.suspend(); return; }
          if(hoops?.busy) return;
          if(!vehicles||!player) return;
          const wasDriving=vehicles.driving;
          const ok=vehicles.interact(player);
          if(!ok) return;
          const nowDriving=vehicles.driving;
          if(nowDriving!==wasDriving) setDriving(nowDriving);
        },
        onToggleDebug:()=>setDebugCamera(!debugCamera),
      });
      // Vehicle layer. It never replaces the walking controller; it suspends it
      // while driving and restores it on exit.
      vehicles=createVehicleSystem({
        THREE, scene, camera,
        doc:doc || globalThis.document,
        surfaceY:(x,z)=>surfaceHeightAt(x,z,mobile?16:32),
        surfaceKindAt,brakingScale:()=>progression.stats.braking,
        canUseVehicle:id=>ownsItem(progression.profile,'vehicles',id),
        collidersNear:(x,z,r)=>W()?.collidersNear?.(x,z,r) || null,
        platformAt:(x,z,r,feetY)=>W()?.platformAt?.(x,z,r,feetY) ?? null,
        addCollider:(shape)=>W()?.addCollider?.(shape) || null,
        removeCollider:(shape)=>W()?.removeCollider?.(shape),
        mobile,
        canMoveTo:(x,z,r)=>W()?.canMoveTo?.(x,z,r)??true,
        // Phase 04.5: the Titan arcade effects scale their density with the
        // active LOW/MEDIUM/HIGH graphics tier (gameplay stays identical).
        quality,
      });
      // The system can end driving by itself (E while rolling auto-brakes then
      // exits), so it needs a way to hand control back to walking.
      // Titan arcade projectiles reuse the existing enemy projectile damage
      // path so hits, defeats, XP/LG rewards and infection updates stay single.
      vehicles.setTitanHooks?.({
        onImpact:event=>{
          if(!enemies)return;
          const from=Number.isFinite(event.fromX)
            ? {x:event.fromX,y:event.fromY,z:event.fromZ}
            : {x:event.x,y:event.y,z:event.z};
          enemies.traceProjectile(from,{x:event.x,y:event.y,z:event.z},'titan-cannon',1);
        },
      });
      vehicles.setOnDrivingChanged?.(on=>setDriving(on));
      // Mobile ENTER button uses the same interaction path as the E key.
      const enterBtn=doc?.querySelector?.('#touch-enter');
      enterBtn?.addEventListener('click',()=>{
        // Touch is handled immediately by the shared input owner, not a delayed
        // synthetic click (which touchmove.preventDefault can suppress).
        if(!input.isTouch)interactVehicle();
      },{signal:preparationAbort.signal});
      // Pressed feedback for the touch ENTER icon.
      enterBtn?.addEventListener('pointerdown',()=>enterBtn.classList.add('is-held'),{signal:preparationAbort.signal});
      for(const type of ['pointerup','pointercancel','pointerleave']) {
        enterBtn?.addEventListener(type,()=>enterBtn.classList.remove('is-held'),{signal:preparationAbort.signal});
      }
      await vehicles.prepare();
      if(disposed) { vehicles?.dispose(); vehicles=null; return null; }
      // FrostLaunch travel layer: stations, selection, flight, FX and audio.
      frost=createFrostSystem({
        THREE, scene, camera, canvas, doc, mobile, quality,
        player:()=>player, vehicles:()=>vehicles, world:()=>W(),
        mapOpen:()=>mapOpen,
        onComplete:({stationId,runId})=>progression?.launch(stationId,runId),
        onBusyChange:(busy)=>{
          if(busy) vehicles?.hidePrompt?.();
          input?.setEnabled(!busy && active && !health?.isDead() && !debugCamera && !mapOpen);
          doc?.querySelector('#survival')?.classList.toggle('is-frost-busy', Boolean(busy));
        },
      });
      frost.initialize();
      frost.setActive(active && !debugCamera);
      // FrostHoops mini-game layer: three permanent courts, drag-to-shoot
      // sessions. Shares the same busy/input-suspension pattern as FrostLaunch.
      hoops=createHoopsSystem({
        THREE, scene, camera, canvas, doc, mobile, quality,
        player:()=>player, world:()=>W(), vehicles:()=>vehicles, mapOpen:()=>mapOpen,
        onBusyChange:(busy)=>{
          if(busy) vehicles?.hidePrompt?.();
          input?.setEnabled(!busy && active && !health?.isDead() && !debugCamera && !mapOpen);
          doc?.querySelector('#survival')?.classList.toggle('is-hoops-busy', Boolean(busy));
        },
      });
      hoops.initialize();
      hoops.setActive(active && !debugCamera);
      await equipment.restore();
      if(disposed)return null;
      autosave=createSurvivorAutosave({save:()=>progression.checkpoint(),onStatus:message=>doc?.dispatchEvent?.(new CustomEvent('lofiverse:save-status',{detail:{message}}))});
      progression.setCheckpointProvider(captureSave,seconds=>autosave.ack(seconds));
      journal=createJournalUi({doc,progression,flush:flushSave,
        allowed:()=>!!progression.profile?.survivorSave&&active&&!upgradeOpen&&!health?.isDead()&&!debugCamera&&!mapOpen&&!driving&&!vehicles?.sequencing?.()&&!frost?.busy&&!hoops?.busy,
        onOpen:open=>{journalOpen=open;if(open){upgrades?.close();equipment?.suspend();enemies?.suspend();combat?.clear();}input?.setEnabled(active&&!open&&!mapOpen&&!debugCamera&&!health?.isDead());vehicles?.setHudSuspended?.(open||mapOpen||debugCamera);}});
      settings=createLobbySettingsUi({doc,root:doc?.querySelector('#survival'),flush:flushSave,
        allowed:()=>active&&!health?.isDead()&&!debugCamera&&!mapOpen&&!upgradeOpen&&!driving&&!vehicles?.sequencing?.()&&!frost?.busy&&!hoops?.busy,
        onOpen:open=>{if(open){soundscape.pause();journal?.close();equipment?.suspend();enemies?.suspend();combat?.clear();}journalOpen=open;input?.setEnabled(active&&!open&&!mapOpen&&!debugCamera&&!health?.isDead());vehicles?.setHudSuspended?.(open||mapOpen||debugCamera);W()?.setSettingsPaused?.(open);}});
      autosave.mark();
      onStatus('character-ready');
      return player;
    })();
    return readyPromise;
  }

  // The map already accepts any actor through this shape.
  // The map draws a compass bearing (0 = north = -Z, clockwise). The controller's
  // `heading` is a MODEL ROTATION (forward is +Z at 0), so converting it by a
  // plain radians-to-degrees left north and south 180 deg out and the arrow
  // pointing backwards. Convert through the facing vector instead.
  function mapActor() {
    if(!player) return null;
    return {
      kind:'player', view:'lofi-third-person',
      getFocus:()=>({ x:player.position.x, z:player.position.z }),
      getHeading:()=>{
        const yaw=player.heading;
        if(!Number.isFinite(yaw)) return 0;
        // Facing vector for the model's forward axis (+Z rotated by yaw).
        return bearingDegrees(Math.sin(yaw),Math.cos(yaw));
      },
    };
  }

  function setActive(value) {
    const next=Boolean(value);
    if(next===active) return;
    active=next;
    if(!active) {
      soundscape.quiet();
      flushSave();settings?.close();journal?.close();journal?.update();upgrades?.close();upgrades?.update();
      frost?.setActive(false);
      hoops?.setActive(false);
      equipment?.suspend();enemies?.suspend();combat?.clear();health?.suspend();infectionFeedback?.suspend();
      input?.setEnabled(false);
      doc?.querySelector('#survival')?.classList.remove('is-playing');
      return;
    }
    void prepare().then(p=>{
      if(!p||disposed||!active) return;
      frost?.setActive(!debugCamera);
      hoops?.setActive(!debugCamera);
      input.setEnabled(!health?.isDead() && !debugCamera && !frost?.busy && !hoops?.busy && !mapOpen);
      // Hand the map the real character position instead of the camera.
      const actor=mapActor();
      if(actor) W()?.setMapTrackedActor?.(actor);
      // Third-person camera takes over from the orbit rig.
      W()?.setViewMode?.('player');
      onStatus('playing');
      const root=doc?.querySelector('#survival');
      root?.classList.add('is-playing');
      if(input.isTouch) root?.classList.add('is-touch');
    }).catch(error=>{ onStatus(`Character unavailable: ${error.message}`); });
  }

  function setDebugCamera(value) {
    if(health?.isDead())return;
    journal?.close();upgrades?.close();combat?.clear();enemies?.suspend();
    debugCamera=Boolean(value);
    if(debugCamera)equipment?.suspend();
    if(!player) return;
    frost?.setActive(active && !debugCamera);
    hoops?.setActive(active && !debugCamera);
    // Hiding the arcade crosshair while the aerial debug camera is active also
    // blocks firing, since input is disabled in this mode.
    vehicles?.setHudSuspended?.(debugCamera);
    if(debugCamera) {
      input?.setEnabled(false);
      W()?.setViewMode?.('aerial');
      const actor=mapActor();
      if(actor) W()?.setMapTrackedActor?.(actor);
    } else {
      if(active && !frost?.busy && !hoops?.busy && !mapOpen) input?.setEnabled(true);
      W()?.setViewMode?.('player');
    }
    doc?.querySelector('#survival')?.classList.toggle('is-debug-camera',debugCamera);
  }

  // Swap the input record and the camera rig when the player enters/leaves a
  // vehicle. Walking behaviour is untouched; it is simply suspended.
  function setDriving(on) {
    const next=Boolean(on);
    if(next===driving) return;
    driving=next;
    if(next)equipment?.suspend();
    input?.setDrivingMode(next);
    // Mouse/touch look goes to the chase rig while driving, back to LOFI's
    // third-person rig on foot.
    input?.setLookTarget(
      next && vehicles?.chase
        ? { rotateCamera:(dx,dy,s)=>vehicles.rotateCamera(dx,dy,s) }
        : player
    );
    // Titan only: mouse movement and touch drag steer the independent reticle
    // (smooth virtual turret) instead of orbiting the chase camera.
    const arcadeAim = next && vehicles?.occupied?.body?.type?.shooting?.enabled === true;
    input?.setAimHandler(
      arcadeAim ? (dx,dy,source)=>vehicles.moveAim(dx,dy,source) : null
    );
    const root=doc?.querySelector('#survival');
    root?.classList.toggle('is-driving',next);
    if(!next) {
      // Hand the map back to the character and re-enable walking input.
      const actor=mapActor();
      if(actor) W()?.setMapTrackedActor?.(actor);
    }
  }

  function update(dt, elapsed = dt) {
    if(!active||disposed||!player) return false;
    soundscape.update(dt,{player,vehicles,enemies,heading:audioHeading,weather:W()?.audioWeather,allowed:!debugCamera&&!mapOpen&&!upgradeOpen&&!journalOpen&&!health?.isDead(),enemiesAllowed:gameplayAllowed()});
    equipment?.clearPose();upgrades?.update();journal?.update();
    if(!debugCamera&&!mapOpen&&!upgradeOpen&&!journalOpen&&!health?.isDead()&&!doc?.hidden)autosave?.tick(elapsed);
    if(upgradeOpen||journalOpen){input?.endFrame();return true;}
    if(!debugCamera&&!mapOpen&&!health?.isDead()){
      infection?.update(elapsed,player.position);
      progression?.visit(infection?.snapshot().current);
    }
    const enemiesEnabled=gameplayAllowed();
    if(!enemiesEnabled){equipment?.suspend();combat?.clear();enemies?.update(dt,false);}
    // The world runtime drives the frame loop; while playing we advance LOFI
    // and let the orbit controls stay idle.
    if(debugCamera) return false;
    if(health?.isDead()){
      player.update(dt,{});health.update(dt);input.endFrame();return true;
    }

    // FrostLaunch owns LOFI, the camera and the frame while a sequence runs.
    if(frost?.busy) {
      frost.update(dt);
      input.endFrame();
      return true;
    }
    // FrostHoops owns them during a basketball session.
    if(hoops?.busy) {
      hoops.update(elapsed);
      input.endFrame();
      return true;
    }
    // An entry/exit sequence is in flight: keep rendering and animating, but do
    // not let driving or walking input move anything until it completes.
    if(vehicles?.sequencing?.()) {
      vehicles.simulate(dt,{ player });
      player.update(dt,{});
      input.endFrame();
      return true;
    }
    if(driving&&vehicles) {
      // Driving: the vehicle is simulated, the chase camera frames it, and LOFI
      // is pinned to the seat by the controller's seated mode.
      const rec=input.sample();
      vehicles.simulate(dt,{ player, drivingInput:rec });
      // The seated controller must still tick: it pins LOFI to the seat every
      // frame. Without this call he stayed frozen where he pressed E and the
      // vehicle drove away from him.
      player.update(dt,{});
      if(enemiesEnabled)enemies?.update(dt,true);
      combat?.update(dt);
      health?.update(dt);
      vehicles.showExitPrompt();
      const actor=vehicles.mapActor();
      if(actor) W()?.setMapTrackedActor?.(actor);
      frost?.update(dt);
      input.endFrame();
      return true;
    }

    const rec=input.sample();
    // Keep the shared aim rig and the equipment HUD in sync before the
    // controller updates the camera, so aim transitions land on the same frame.
    equipment?.syncAimInput?.(rec.equipmentActions.aim);
    player.update(dt,rec);
    vehicles?.simulate(dt,{ player });
    frost?.update(dt);
    hoops?.update(elapsed);
    if(enemiesEnabled)enemies?.update(dt,true);
    equipment?.update(dt,rec.equipmentActions);
    combat?.update(dt);
    health?.update(dt);
    input.endFrame();
    return true;
  }

  return {
    set worldRef(v){ worldRef=v; },
    get worldRef(){ return worldRef; },
    get player(){ return player; },
    get input(){ return input; },
    get active(){ return active; },
    get debugCamera(){ return debugCamera; },
    encounterMapState:()=>enemies?.mapState()||null,
    // Called by the map owner when the full map opens: one fresh scan, no cooldown.
    beginMapScan:position=>enemies?.beginMapScan(position)||null,
    prepare, setActive, setDebugCamera, update, mapActor, setDriving,
    // Reusable Phase 2 combat surface: one damage/healing entry per direction.
    damagePlayer:(amount,source)=>health?.damage(amount,source)??0,
    healPlayer:(amount,source)=>health?.heal(amount,source)??0,
    // Runtime streaming seam: FrostLaunch drives the focus while airborne.
    streamLead() { return frost?.streamLead?.() || null; },
    get vehicles(){ return vehicles; },
    get driving(){ return driving; },
    get hoops(){ return hoops; },
    get spawn(){ return spawnPoint; },
    // Called by the map system so gameplay input suspends while it is open.
    openSettings(){settings?.show();},
    setMapOpen(open,event=null) {
      if(open){settings?.close();journal?.close();upgrades?.close();}
      mapOpen=Boolean(open);
      doc?.querySelector('#survival')?.classList.toggle('is-map-open',mapOpen);
      if(mapOpen){soundscape.pause();equipment?.suspend();combat?.clear();enemies?.suspend();}
      // Map, menus and other overlays: suspend firing and hide the arcade
      // crosshair/FIRE button while open, then restore on close.
      vehicles?.setHudSuspended?.(mapOpen||debugCamera);
      frost?.setMapOpen(mapOpen);
      hoops?.setMapOpen(mapOpen);
      if(!input) return;
      if(mapOpen) { input.setEnabled(false); vehicles?.hidePrompt(); }
      else if(active&&!health?.isDead()&&!debugCamera&&!frost?.busy&&!hoops?.busy){input.setEnabled(true);input.resumeFromMap(event);}
    },
    // Camera look routed to whichever rig is active.
    rotateCamera(dx,dy,sens) {
      if(driving&&vehicles) vehicles.rotateCamera(dx,dy,sens);
      else player?.rotateCamera(dx,dy,sens);
    },
    snapshot:()=>{
      const v=vehicles?.snapshot();
      return {
        active, debugCamera, ready:Boolean(player),
        driving,
        player:player?player.snapshot():null,
        input:input?{ touch:input.isTouch, pointerLocked:input.pointerLocked,
          drivingMode:input.drivingMode, fire:Boolean(input.driving?.fire) }:null,
        vehicle:v?{ count:v.vehicles.length,
          first:v.vehicles[0]||null, occupied:v.occupied, prompt:v.prompt,
          drive:v.drive, hudSuspended:v.hudSuspended, shooting:v.shooting }:{ count:0 },
        equipment:equipment?.snapshot()||null,
        enemies:enemies?.snapshot()||null,
        health:health?.snapshot()||null,
        combat:combat?.snapshot()||null,
        infection:infection?.snapshot()||null,
        progression:progression?.profile?.survivorProgress||null,journal:progression?.profile?.survivorSave||null,journalOpen,upgradeOpen,modifiers:progression?.stats||null,
        frost:frost?frost.snapshot():null,
        hoops:hoops?hoops.snapshot():null,
      };
    },
    dispose() {
      if(disposed) return;
      settings?.dispose();settings=null;autosave?.dispose(!writesDisabled);journal?.dispose();journal=null;
      globalThis.removeEventListener?.('pagehide',flushSave);globalThis.removeEventListener?.('blur',flushSave);
      doc?.removeEventListener?.('visibilitychange',hideSave);doc?.removeEventListener?.('lofiverse:save-imported',imported);doc?.removeEventListener?.('lofiverse:hoops-complete',hoopsCheckpoint,true);doc?.removeEventListener?.('lofiverse:save-ack',saveAck);
      soundscape.dispose();
      disposed=true;preparationAbort.abort();
      try { frost?.dispose(); } catch { /* already torn down */ }
      frost=null;
      try { hoops?.dispose(); } catch { /* already torn down */ }
      hoops=null;
      try { vehicles?.dispose(); } catch { /* already torn down */ }
      vehicles=null;
      upgrades?.dispose();upgrades=null;progression?.dispose();progression=null;
      enemies?.dispose();enemies=null;
      infectionFeedback?.dispose();infectionFeedback=null;infection=null;
      equipment?.dispose();equipment=null;
      health?.dispose();health=null;
      input?.dispose();
      player?.dispose();
      player=null; input=null; active=false;
    },
  };
}
