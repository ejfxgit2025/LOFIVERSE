// Phase 04.3: player input. Desktop keyboard/mouse with pointer lock and a
// drag-camera fallback, plus a multitouch mobile layer. Both feed one input
// record the controller reads, so gameplay code never branches on device.
// Device family is chosen by the app (UA + touch signature), not by width.
import {preferences} from '../../settings.js';
const isMobileDevice=()=>document.documentElement.dataset.deviceFamily==='mobile-tablet';
// Controls, overlays and map widgets that must never start a touch aim drag.
const PREVENT_AIM_SELECTOR='button, a, input, select, [role="dialog"], .survival-topbar, .world-sheets, .map-overlay, .sheet, #survival-minimap-wrap, .drive-hud, .frost-select, .frost-prompt, .frost-hud, #frost-cancel, #frost-use';

export function createPlayerInput({ canvas, camera, controller, doc=document,
  onToggleMap=()=>{}, onInteract=()=>{}, onVehicleInteract=()=>{}, onSelectWeapon=()=>{}, onToggleDebug=()=>{},
  equipmentReady=()=>false,onEquipmentGesture=()=>{},mobile=null }) {
  const isTouch=mobile!==null?mobile:isMobileDevice();

  const input={
    moveX:0, moveY:0,
    jump:false, jumpPressed:false,
    sprint:false, crouchToggle:false,
    interact:false,
  };
  // One shared action record for desktop and independent mobile pointers.
  const equipmentActions={fire:false,firePressed:false,aim:false,swap:false,recharge:false};
  input.equipmentActions=equipmentActions;
  const equipmentPointers=new Map();
  // Aim is a latch, not a hold: a mobile Aim tap or a desktop right-click
  // toggles it, so releasing the button or dragging the joystick never cancels
  // aim mode. Blur/driving/map suspension clears it explicitly.
  let aimToggled=false;
  function setAimToggled(on){
    aimToggled=Boolean(on);
    equipmentActions.aim=aimToggled;
    doc?.querySelector?.('[data-equipment-action="aim"]')?.classList?.toggle?.('is-held',aimToggled);
  }
  const keys=new Set(),physicalKeys=new Set(),blockedKeys=new Set();
  let enabled=false, disposed=false, dragging=false, lastX=0, lastY=0, autoRun=false;
  // Camera look target: the walking rig by default, the chase rig while driving.
  let lookTarget=controller;
  function setLookTarget(t){ lookTarget=t||controller; }
  // Arcade aim handler (Titan only): consumes mouse/touch drag deltas and moves
  // the independent reticle instead of rotating the chase camera. Null keeps
  // every other vehicle and walking on the existing camera path.
  let aimHandler=null;
  function setAimHandler(fn){ aimHandler=typeof fn==='function'?fn:null; }
  let pointerLocked=false, lookSensitivity=0.0026;
  let awaitingResume=false,dragFallback=false,resumeButton=null,restoreEpoch=0,focused=true;
  const cameraMultiplier=()=>{const p=preferences.get();return p.camera*(equipmentActions.aim?p.aim:1);};
  const reticleMultiplier=()=>preferences.get().aim;

  // Driving record. Same idea as the walking record: the sampled values are what
  // a future touch layer would write, so driving never branches on device.
  const driving={
    throttle:0, brake:0, steer:0,
    handbrake:false,
    fire:false,               // Phase 04.5: arcade trigger (Titan only)
  };
  let drivingMode=false;
  // Arcade trigger: desktop left-click on the canvas or the touch FIRE button.
  // fireHeld sustains auto-fire while held, fireQueued guarantees a tap fires at
  // least once even if press and release land in the same frame. Both are
  // cleared by clearAll() on exit, pointer-lock loss, blur and UI suspension.
  let fireHeld=false, fireQueued=false;
  // Touch driving: each finger is tracked by identifier so steering and throttle
  // can be held at the same time (multitouch), and every release/cancel clears
  // only its own control.
  const driveHeld=new Set();
  function refreshDriveRecord(){
    driving.steer=(driveHeld.has('left')?1:0)-(driveHeld.has('right')?1:0);
    driving.throttle=driveHeld.has('gas')?1:0;
    driving.brake=driveHeld.has('brake')?1:0;
    driving.handbrake=driveHeld.has('handbrake');
    driving.fire=fireHeld||fireQueued||driveHeld.has('fire');
  }
  function releaseAllDrive(){ driveHeld.clear(); refreshDriveRecord(); }
  function setDrivingMode(on){
    // Keep physically held direction keys across entry/exit. Repeated keydowns
    // are intentionally ignored, so wiping W here required a second press.
    const directions=[...keys].filter(key=>['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(key));
    drivingMode=Boolean(on);
    autoRun=false;syncSprintButton();
    releaseAllDrive();
    // Keep the touch layer in step: hide walking buttons while driving.
    doc?.querySelector?.('#survival')?.classList.toggle('is-driving',drivingMode);
    clearAll();
    for(const key of directions)keys.add(key);
  }
  function sampleDriving(){
    let throttle=0, brake=0, steer=0;
    if(!isTouch) {
      if(keys.has('KeyW')||keys.has('ArrowUp')) throttle=1;
      if(keys.has('KeyS')||keys.has('ArrowDown')) brake=1;
      if(keys.has('KeyD')||keys.has('ArrowRight')) steer-=1;
      if(keys.has('KeyA')||keys.has('ArrowLeft')) steer+=1;
      driving.throttle=throttle; driving.brake=brake; driving.steer=steer;
      driving.handbrake=keys.has('Space');
    }
    driving.fire=fireHeld||fireQueued||driveHeld.has('fire');
    return driving;
  }

  // ---- keyboard ----
  const onKeyDown=e=>{
    if(disposed)return;
    const fresh=!physicalKeys.has(e.code)&&!e.repeat;
    if(fresh)blockedKeys.delete(e.code);physicalKeys.add(e.code);
    if(!enabled||awaitingResume||e.target?.closest?.('input,textarea,select,[contenteditable="true"]')){blockedKeys.add(e.code);return;}
    if(blockedKeys.has(e.code))return;
    if(e.repeat) { if(['Space','KeyC','KeyE','KeyM','KeyQ','KeyR'].includes(e.code)) e.preventDefault(); return; }
    keys.add(e.code);
    switch(e.code) {
      case 'Space':
        e.preventDefault();
        if(!drivingMode) input.jumpPressed=true;
        break;
      case 'KeyC': e.preventDefault(); input.crouchToggle=true; break;
      case 'KeyE': e.preventDefault(); onInteract(); break;
      case 'Digit1': if(!drivingMode){e.preventDefault();onEquipmentGesture();onSelectWeapon(0);} break;
      case 'Digit2': if(!drivingMode){e.preventDefault();onEquipmentGesture();onSelectWeapon(1);} break;
      case 'KeyQ': case 'KeyR':
        if(!drivingMode&&equipmentReady()){
          e.preventDefault();onEquipmentGesture();
          equipmentActions[e.code==='KeyQ'?'swap':'recharge']=true;
        }
        break;
      case 'KeyM': e.preventDefault(); break;  // map-system owns the toggle
      case 'F3': e.preventDefault(); onToggleDebug(); break;
    }
  };
  const onKeyUp=e=>{keys.delete(e.code);physicalKeys.delete(e.code);blockedKeys.delete(e.code);};
  const onBlur=()=>{focused=false;restoreEpoch++;clearAll();physicalKeys.clear();};
  const onFocus=()=>{focused=true;};

  function clearEquipment(){
    equipmentPointers.clear();
    for(const key of Object.keys(equipmentActions))equipmentActions[key]=false;
    for(const el of doc.querySelectorAll?.('[data-equipment-action]')||[])el.classList.remove('is-held');
  }
  function syncEquipmentHeld(){
    equipmentActions.fire=[...equipmentPointers.values()].some(p=>p.action==='fire');
    if(aimToggled)equipmentActions.aim=true;
  }
  const onEquipmentPointerDown=e=>{
    if(!enabled||awaitingResume||disposed||drivingMode)return;
    const button=e.target?.closest?.('[data-equipment-action]');
    // Mouse down/up also report button chords (Pointer Events only report the
    // first down/last up), so desktop can hold Aim and Fire together.
    const world=e.type==='mousedown'&&e.target===canvas&&!isTouch;
    if(e.type==='mousedown'&&button)return;
    if(!button&&!world)return;
    if(button){e.preventDefault();e.stopPropagation();}
    if(button?.disabled||!equipmentReady())return;
    const action=button?.dataset.equipmentAction||(e.button===2?'aim':e.button===0?'fire':null);
    const pointerId=e.type==='mousedown'?'desktop':e.pointerId;
    const pointerKey=`${pointerId}:${e.button}`;
    if(!action||equipmentPointers.has(pointerKey))return;
    onEquipmentGesture();
    if(action==='aim'){setAimToggled(!aimToggled);return;}
    if(action==='swap'||action==='recharge')equipmentActions[action]=true;
    else{
      equipmentPointers.set(pointerKey,{action,button,id:pointerId});
      if(action==='fire')equipmentActions.firePressed=true;
      syncEquipmentHeld();
    }
    if(button){
      button.classList.add('is-held');
      if(!equipmentPointers.has(pointerKey))equipmentPointers.set(pointerKey,{action,button,id:pointerId});
      try{button.setPointerCapture(e.pointerId);}catch{/* unsupported/cancelled */}
    }
  };
  const onEquipmentPointerEnd=e=>{
    const cancelled=e.type==='pointercancel'||e.type==='lostpointercapture';
    const pointerId=e.type==='mouseup'?'desktop':e.pointerId;
    for(const [key,pointer] of equipmentPointers){
      if(pointer.id!==pointerId||(!cancelled&&key!==`${pointerId}:${e.button}`))continue;
      equipmentPointers.delete(key);
      if(![...equipmentPointers.values()].some(p=>p.button===pointer.button))pointer.button?.classList.remove('is-held');
      if(cancelled){
        equipmentActions.firePressed=false;
        if(pointer.action==='swap'||pointer.action==='recharge')equipmentActions[pointer.action]=false;
      }
    }
    syncEquipmentHeld();
  };
  const onVisibility=()=>{if(doc.hidden)onBlur();else focused=doc.hasFocus?.()!==false;};
  function clearAll() {
    for(const code of physicalKeys)blockedKeys.add(code);
    autoRun=false;syncSprintButton();input.interact=false;
    clearEquipment();
    setAimToggled(false);
    releaseAllDrive();
    keys.clear();
    input.moveX=0; input.moveY=0;
    input.jump=false; input.jumpPressed=false;
    input.sprint=false; input.crouchToggle=false;
    fireHeld=false; fireQueued=false;
    driving.fire=false;
    dragging=false;
    releaseTouchUi();
  }

  // ---- pointer lock / drag camera ----
  const onPointerDown=e=>{
    if(!enabled||awaitingResume||disposed||e.button!==0) return;
    canvas.focus?.();
    // Left click on the world canvas pulls the trigger while driving (Titan
    // gates it further: other vehicles have no shooting config). Map/menu/HUD
    // overlays sit above the canvas, so their clicks never reach this listener.
    if(drivingMode&&!isTouch) { fireHeld=true; fireQueued=true; }
    if(!isTouch&&!pointerLocked) {
      const epoch=restoreEpoch;
      const drag=()=>{if(enabled&&!disposed&&!awaitingResume&&epoch===restoreEpoch){dragging=true;lastX=e.clientX;lastY=e.clientY;}};
      if(dragFallback){drag();return;}
      try{const req=canvas.requestPointerLock?.();if(req?.catch)req.catch(drag);else drag();}catch{drag();}
    }
  };
  const onPointerMove=e=>{
    if(!enabled||awaitingResume||disposed) return;
    const aiming=drivingMode&&aimHandler;
    if(pointerLocked) {
      if(aiming) { aimHandler((e.movementX||0)*reticleMultiplier(),(e.movementY||0)*reticleMultiplier(),'mouse'); return; }
      lookTarget.rotateCamera(e.movementX*lookSensitivity*cameraMultiplier(), e.movementY*lookSensitivity*cameraMultiplier());
      return;
    }
    if(dragging) {
      const dx=e.clientX-lastX, dy=e.clientY-lastY;
      lastX=e.clientX; lastY=e.clientY;
      if(aiming) { aimHandler(dx*reticleMultiplier(),dy*reticleMultiplier(),'mouse'); return; }
      lookTarget.rotateCamera(dx*lookSensitivity*1.4*cameraMultiplier(), dy*lookSensitivity*1.4*cameraMultiplier());
      return;
    }
    // Free mouse movement over open gameplay area also steers the reticle, so
    // pointing works before pointer lock is acquired. HUD/map clicks are exempt.
    if(aiming && !isTouch) {
      const el=doc.elementFromPoint?.(e.clientX,e.clientY);
      if(el?.closest?.(PREVENT_AIM_SELECTOR)) return;
      const dx=e.movementX||0, dy=e.movementY||0;
      if(dx||dy) aimHandler(dx*reticleMultiplier(),dy*reticleMultiplier(),'mouse');
    }
  };
  const onPointerUp=()=>{ dragging=false; fireHeld=false; };
  const onWheel=e=>{
    if(!enabled||awaitingResume||disposed) return;
    e.preventDefault();
    controller.zoomCamera(Math.sign(e.deltaY)*0.45);
  };
  const onPointerLockChange=()=>{
    const wasLocked=pointerLocked;
    pointerLocked=doc.pointerLockElement===canvas;
    if(pointerLocked&&(!enabled||disposed||!focused||doc.hidden)){doc.exitPointerLock?.();pointerLocked=false;return;}
    if(pointerLocked&&awaitingResume){clearAll();awaitingResume=false;showResume();canvas.focus?.({preventScroll:true});}
    if(wasLocked&&!pointerLocked){clearAll();if(enabled&&!isTouch){awaitingResume=true;dragFallback=false;showResume();}}
  };
  const onContextMenu=e=>{ if(enabled) e.preventDefault(); };

  // ---- mobile: joystick + look pad + buttons ----
  let joyId=null, joyOrigin={x:0,y:0}, joyPos={x:0,y:0};
  let lookId=null, lookLast={x:0,y:0};
  const touchButtons=new Map();
  const touchElements=new Map();
  const stickEl=doc?.querySelector?.('.touch-stick');

  function setStickVisual(x,y) {
    if(!stickEl) return;
    stickEl.style.setProperty('--knob-x', `${x}px`);
    stickEl.style.setProperty('--knob-y', `${y}px`);
    stickEl.classList.toggle('is-active', joyId!==null);
  }
  function syncSprintButton() {
    doc?.querySelector?.('[data-touch-action="sprint"]')
      ?.classList?.toggle('is-toggled', autoRun);
  }
  function releaseTouchUi() {
    for(const el of touchElements.values()) el?.classList?.remove?.('is-held');
    touchElements.clear();
    touchButtons.clear();
    // Normal touch releases keep the explicit auto-run toggle. clearAll()
    // cancels it for map/menu suspension, blur, lock loss and mode changes.
    input.sprint=false;
    input.moveX=0; input.moveY=0;
    joyId=null; lookId=null;
    setStickVisual(0,0);
    syncSprintButton();
  }
  function refreshMoveVector() {
    if(joyId===null) {
      input.moveX=0;
      input.moveY=autoRun?1:0;
      setStickVisual(0,0);
      return;
    }
    const dx=joyPos.x-joyOrigin.x, dy=joyPos.y-joyOrigin.y;
    const max=54;
    const len=Math.hypot(dx,dy);
    const scale=len>max?max/len:1;
    input.moveX=Math.max(-1,Math.min(1,(dx*scale)/max));
    input.moveY=Math.max(-1,Math.min(1,(-dy*scale)/max));
    // Keep the smaller thumb knob inside the translucent base while dragging.
    const knobMax=30;
    const knobScale=len>knobMax?knobMax/len:1;
    setStickVisual(dx*knobScale, dy*knobScale);
  }

  const onTouchStart=e=>{
    if(!enabled||awaitingResume||disposed) return;
    const root=e.currentTarget;
    for(const t of e.changedTouches) {
      const el=doc.elementFromPoint(t.clientX,t.clientY);
      // Equipment pointers have their own owner. Never turn a HUD finger into
      // look/joystick input, including while sliding away from a held button.
      if(el?.closest?.('.frost-equipment'))continue;
      // Driving controls take priority while a vehicle is occupied.
      const drive=el?.closest?.('[data-drive]')?.dataset.drive;
      if(drivingMode&&drive&&!touchButtons.has(t.identifier)) {
        touchButtons.set(t.identifier,'drive:'+drive);
        if(drive==='exit') { onInteract(); }
        else {
          driveHeld.add(drive);
          if(drive==='fire') fireQueued=true;
          refreshDriveRecord();
          el?.classList?.add('is-held');
          touchElements.set(t.identifier,el);
        }
        e.preventDefault();
        continue;
      }
      const action=el?.closest?.('[data-touch-action]')?.dataset.touchAction;
      if(!drivingMode&&action&&!touchButtons.has(t.identifier)) {
        touchButtons.set(t.identifier,action);
        el?.classList?.add('is-held');
        touchElements.set(t.identifier,el);
        // Interactions may change mode and clear every touch synchronously.
        setTouchAction(action,true);
        e.preventDefault();
        continue;
      }
      if(!drivingMode&&joyId===null&&el?.closest?.('.touch-stick')) {
        joyId=t.identifier;
        const r=el.getBoundingClientRect();
        joyOrigin={ x:r.left+r.width/2, y:r.top+r.height/2 };
        joyPos={ x:t.clientX, y:t.clientY };
        refreshMoveVector();
        e.preventDefault();
        continue;
      }
      // Touch aim/look: walking accepts its look pad or any open world area,
      // while driving accepts any open canvas area. Buttons/overlays/map widgets
      // are excluded so camera drags never start on a control.
      const openAim=!drivingMode&&el&&!el.closest?.(PREVENT_AIM_SELECTOR+',.touch-stick,[data-touch-action],.touch-actions,.touch-drive');
      const drivingAim=drivingMode&&el&&!el.closest?.(PREVENT_AIM_SELECTOR);
      if(lookId===null&&(el?.closest?.('.touch-look')||openAim||drivingAim)) {
        lookId=t.identifier;
        lookLast={ x:t.clientX, y:t.clientY };
        e.preventDefault();
      }
    }
  };
  const onTouchMove=e=>{
    if(!enabled||awaitingResume||disposed) return;
    for(const t of e.changedTouches) {
      if(t.identifier===joyId) { joyPos={ x:t.clientX, y:t.clientY }; refreshMoveVector(); }
      else if(t.identifier===lookId) {
        const dx=t.clientX-lookLast.x, dy=t.clientY-lookLast.y;
        lookLast={ x:t.clientX, y:t.clientY };
        if(drivingMode&&aimHandler) {
          // Titan arcade aim: touch drag steers the independent reticle; the
          // steering/throttle/FIRE fingers keep working in parallel.
          aimHandler(dx*preferences.get().touch*reticleMultiplier(),dy*preferences.get().touch*reticleMultiplier(),'touch');
        } else {
          // Slightly finer response while aiming from a vehicle for crosshair control.
          const aim=drivingMode;
          const multiplier=preferences.get().touch*cameraMultiplier();
          lookTarget.rotateCamera(dx*(aim?0.0046:0.0055)*multiplier, dy*(aim?0.0038:0.0045)*multiplier);
        }
      }
    }
    e.preventDefault();
  };
  const onTouchEnd=e=>{
    if(!enabled||disposed) return;
    for(const t of e.changedTouches) {
      if(t.identifier===joyId) {
        joyId=null;
        input.moveX=0; input.moveY=autoRun?1:0;
        setStickVisual(0,0);
      }
      if(t.identifier===lookId) lookId=null;
      const action=touchButtons.get(t.identifier);
      if(action) {
        if(action.startsWith('drive:')) {
          // Exit is a one-shot; the rest are held controls.
          const name=action.slice(6);
          if(name!=='exit') {
            touchButtons.delete(t.identifier);
            if(![...touchButtons.values()].includes(action))driveHeld.delete(name);
            refreshDriveRecord();
          }
        } else {
          setTouchAction(action,false);
        }
        touchButtons.delete(t.identifier);
      }
      const element=touchElements.get(t.identifier);
      touchElements.delete(t.identifier);
      if(![...touchElements.values()].includes(element))element?.classList?.remove?.('is-held');
    }
  };

  function setTouchAction(action,down) {
    switch(action) {
      case 'jump': input.jumpPressed=down; if(!down) input.jump=false; break;
      case 'sprint':
        // Mobile RUN toggles automatic forward running while the joystick is
        // untouched. Camera rotation steers because movement is camera-relative.
        if(down) {
          autoRun=!autoRun;
          input.sprint=autoRun;
          if(joyId===null) { input.moveX=0; input.moveY=autoRun?1:0; }
          syncSprintButton();
        }
        break;
      case 'crouch':
        if(down) {
          autoRun=false;input.sprint=false;syncSprintButton();refreshMoveVector();
          input.crouchToggle=true;
        }
        break;
      case 'interact': if(down) onInteract(); break;
      case 'vehicle': if(down) onVehicleInteract(); break;
    }
  }

  function showResume(){
    if(isTouch)return;
    if(!resumeButton&&awaitingResume&&doc.createElement){
      resumeButton=doc.createElement('button');resumeButton.type='button';resumeButton.className='gameplay-resume';
      resumeButton.addEventListener('click',onResumeClick);doc.querySelector?.('#survival')?.appendChild(resumeButton);
    }
    if(resumeButton){resumeButton.hidden=!enabled||!awaitingResume;resumeButton.textContent=dragFallback?'RESUME WITH DRAG CONTROLS':'CLICK TO RESUME';resumeButton.title=dragFallback?'Pointer Lock unavailable. Resume with fresh keyboard input and drag to look.':'Resume gameplay and request Pointer Lock';}
  }
  function onResumeClick(event){
    event.preventDefault();event.stopPropagation();
    if(!enabled||disposed)return;
    clearAll();canvas.focus?.({preventScroll:true});focused=true;
    if(dragFallback){awaitingResume=false;showResume();}else restorePointer(event);
  }
  function restorePointer(event){
    if(isTouch||disposed||!enabled)return;
    awaitingResume=true;showResume();
    if(!event||event.isTrusted===false)return;
    focused=doc.hasFocus?.()!==false;const epoch=restoreEpoch;
    const denied=()=>{if(epoch!==restoreEpoch||disposed||!enabled)return;dragFallback=true;showResume();};
    try{
      if(typeof canvas.requestPointerLock!=='function'){denied();return;}
      // Must remain synchronous inside the original map-close/resume gesture.
      const request=canvas.requestPointerLock();
      if(request?.then)request.then(()=>{if(epoch!==restoreEpoch||disposed||!enabled||!focused)return;if(doc.pointerLockElement===canvas)onPointerLockChange();else denied();}).catch(denied);
      else if(!request){dragFallback=true;showResume();}
    }catch{denied();}
  }
  const onPointerLockError=()=>{if(awaitingResume&&enabled){dragFallback=true;showResume();}};
  function resumeFromMap(event){clearAll();if(isTouch){awaitingResume=false;return;}dragFallback=false;restorePointer(event);}

  // ---- wiring ----
  const listen=(target,type,fn,opts)=>{ target.addEventListener(type,fn,opts); return ()=>target.removeEventListener(type,fn,opts); };
  const offs=[
    listen(doc,'keydown',onKeyDown),
    listen(doc,'keyup',onKeyUp),
    listen(doc,'pointerlockchange',onPointerLockChange),
    listen(doc,'pointerlockerror',onPointerLockError),
    listen(doc,'pointerdown',onEquipmentPointerDown),
    listen(doc,'mousedown',onEquipmentPointerDown),
    listen(doc,'mouseup',onEquipmentPointerEnd),
    listen(doc,'pointerup',onEquipmentPointerEnd),
    listen(doc,'pointercancel',onEquipmentPointerEnd),
    listen(doc,'lostpointercapture',onEquipmentPointerEnd),
    listen(doc,'visibilitychange',onVisibility),
    listen(canvas,'pointerdown',onPointerDown),
    listen(doc,'pointermove',onPointerMove),
    listen(doc,'pointerup',onPointerUp),
    listen(doc,'pointercancel',onPointerUp),
    listen(canvas,'wheel',onWheel,{ passive:false }),
    listen(canvas,'contextmenu',onContextMenu),
    listen(globalThis,'blur',onBlur),
    listen(globalThis,'focus',onFocus),
  ];
  if(isTouch) {
    offs.push(
      listen(doc,'touchstart',onTouchStart,{ passive:false }),
      listen(doc,'touchmove',onTouchMove,{ passive:false }),
      listen(doc,'touchend',onTouchEnd),
      listen(doc,'touchcancel',onTouchEnd),
    );
  }

  // Called every frame; folds keyboard state into the shared input record.
  function sample() {
    if(!enabled||awaitingResume)return drivingMode?driving:input;
    if(drivingMode) return sampleDriving();
    if(isTouch) {
      // Keep auto-run authoritative every frame: RUN drives forward motion
      // until tapped off, while the joystick still overrides direction if used.
      input.sprint=autoRun;
      if(autoRun && joyId===null) { input.moveX=0; input.moveY=1; }
      input.jump=input.jumpPressed;
    } else {
      let mx=0,my=0;
      if(keys.has('KeyW')||keys.has('ArrowUp')) my+=1;
      if(keys.has('KeyS')||keys.has('ArrowDown')) my-=1;
      if(keys.has('KeyD')||keys.has('ArrowRight')) mx+=1;
      if(keys.has('KeyA')||keys.has('ArrowLeft')) mx-=1;
      input.moveX=mx; input.moveY=my;
      input.sprint=keys.has('ShiftLeft')||keys.has('ShiftRight');
      input.jump=input.jumpPressed;
    }
    return input;
  }
  function endFrame() {
    input.jumpPressed=false;
    input.crouchToggle=false;
    input.jump=false;
    equipmentActions.firePressed=false;equipmentActions.swap=false;equipmentActions.recharge=false;
    // The one-shot fire latch is consumed after the frame's simulate() call; a
    // held trigger keeps firing through fireHeld / driveHeld instead.
    if(fireQueued) { fireQueued=false; driving.fire=fireHeld||driveHeld.has('fire'); }
  }

  return {
    input, driving, sample, endFrame, isTouch,
    // Driving mode swaps which record sample() fills, and setLookTarget points
    // mouse/touch look at the active camera rig. Both are required by
    // play-mode.setDriving(); without them entering a vehicle threw and the
    // driving state never engaged.
    setDrivingMode, setLookTarget, setAimHandler,resumeFromMap,
    get awaitingResume(){return awaitingResume;},
    get drivingMode(){ return drivingMode; },
    get pointerLocked(){ return pointerLocked; },
    setEnabled(v) {
      const next=Boolean(v);if(next!==enabled)clearAll();enabled=next;
      if(!enabled){restoreEpoch++;awaitingResume=false;showResume();if(pointerLocked||doc.pointerLockElement===canvas)doc.exitPointerLock?.();}
    },
    releasePointer() { clearAll();if(pointerLocked)doc.exitPointerLock?.(); },
    dispose() {
      disposed=true;restoreEpoch++;autoRun=false;clearAll();
      resumeButton?.removeEventListener('click',onResumeClick);resumeButton?.remove();resumeButton=null;
      if(doc.pointerLockElement===canvas)doc.exitPointerLock?.();
      for(const off of offs) off();
    },
  };
}
