import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlayerInput} from '../src/survival/player/player-input.js';

function target(){
  const handlers=new Map();return {
    addEventListener(type,fn){const a=handlers.get(type)||[];a.push(fn);handlers.set(type,a);},
    removeEventListener(type,fn){handlers.set(type,(handlers.get(type)||[]).filter(f=>f!==fn));},
    emit(type,event={}){for(const fn of handlers.get(type)||[])fn({type,preventDefault(){},stopPropagation(){},...event});},
  };
}
test('aim is a latch: tap/right-click toggles, releases and fire cancels never drop it',()=>{
  const globalTarget=target(),oldAdd=globalThis.addEventListener,oldRemove=globalThis.removeEventListener;
  globalThis.addEventListener=globalTarget.addEventListener;globalThis.removeEventListener=globalTarget.removeEventListener;
  let input;
  try{
    const doc=target(),canvas=target();doc.querySelector=()=>null;doc.querySelectorAll=()=>[];
    const makeButton=action=>{
      const held=new Set();const b={dataset:{equipmentAction:action},disabled:false,
        classList:{add:s=>held.add(s),remove:s=>held.delete(s),toggle(){}},setPointerCapture(){},
        closest:selector=>selector==='[data-equipment-action]'?b:null};return b;
    };
    input=createPlayerInput({doc,canvas,mobile:true,equipmentReady:()=>true,controller:{}});input.setEnabled(true);
    const fire=makeButton('fire'),aim=makeButton('aim');
    doc.emit('pointerdown',{target:fire,pointerId:1,button:0});
    doc.emit('pointerdown',{target:aim,pointerId:2,button:0});
    assert.equal(input.sample().equipmentActions.fire,true);assert.equal(input.sample().equipmentActions.aim,true);
    doc.emit('pointercancel',{pointerId:1,button:0});
    assert.equal(input.sample().equipmentActions.fire,false);assert.equal(input.sample().equipmentActions.firePressed,false);
    assert.equal(input.sample().equipmentActions.aim,true,'cancelling fire leaves the aim latch alone');
    doc.emit('pointerup',{pointerId:2,button:0});
    assert.equal(input.sample().equipmentActions.aim,true,'releasing the Aim button must not cancel aim mode');
    doc.emit('pointerdown',{target:aim,pointerId:4,button:0});
    assert.equal(input.sample().equipmentActions.aim,false,'a second Aim tap disables aim mode');
    doc.emit('keydown',{code:'KeyQ'});doc.emit('keydown',{code:'KeyR'});
    assert.equal(input.sample().equipmentActions.swap,true);assert.equal(input.sample().equipmentActions.recharge,true);
    input.endFrame();assert.equal(input.sample().equipmentActions.swap,false);
    doc.emit('pointerdown',{target:fire,pointerId:3,button:0});globalTarget.emit('blur');
    assert.equal(input.sample().equipmentActions.fire,false);assert.equal(input.sample().equipmentActions.firePressed,false);
    input.setDrivingMode(true);doc.emit('keydown',{code:'KeyR'});assert.equal(input.input.equipmentActions.recharge,false);
    input.dispose();input=null;
    input=createPlayerInput({doc,canvas,mobile:false,equipmentReady:()=>true,controller:{}});input.setEnabled(true);
    // Desktop: right-click toggles aim; left click keeps firing independently.
    doc.emit('mousedown',{target:canvas,button:2});doc.emit('mousedown',{target:canvas,button:0});
    assert.equal(input.sample().equipmentActions.aim,true);assert.equal(input.sample().equipmentActions.fire,true);
    doc.emit('mouseup',{button:0});assert.equal(input.sample().equipmentActions.fire,false);
    assert.equal(input.sample().equipmentActions.aim,true,'releasing fire keeps the right-click aim latch');
    doc.emit('mousedown',{target:canvas,button:2});
    assert.equal(input.sample().equipmentActions.aim,false,'a second right-click disables aim mode');
    doc.emit('mousedown',{target:canvas,button:2});
    assert.equal(input.sample().equipmentActions.aim,true);
    input.setEnabled(false);assert.equal(input.input.equipmentActions.aim,false);
  }finally{input?.dispose();globalThis.addEventListener=oldAdd;globalThis.removeEventListener=oldRemove;}
});
