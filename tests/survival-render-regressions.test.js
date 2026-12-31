import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createLofiController} from '../src/survival/player/lofi-controller.js';
import {createEquipmentEffects,EQUIPMENT_ENERGY} from '../src/survival/player/frost-equipment-effects.js';

test('aim keeps normal shoulder composition and distance, with one modest optical zoom',()=>{
  for(const aspect of [16/9,844/390]){
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(55,aspect,.05,900);
    const object=new THREE.Group(),mixer=new THREE.AnimationMixer(object);
    const player=createLofiController({THREE,scene,camera,character:{scene:object,mixer,
      animations:[new THREE.AnimationClip('idle',1,[])]},groundHeight:()=>0,collidersProvider:()=>[]});
    player.spawn(0,0);
    for(let i=0;i<120;i++)player.update(1/60,{});
    const yaw=player.snapshot().camera.yaw;
    const originalPosition=camera.position.clone(),originalRotation=camera.quaternion.clone();
    camera.updateMatrixWorld(true);
    const normalBody=new THREE.Vector3(0,1.2,0).project(camera);
    assert.ok(normalBody.x<-.1&&normalBody.x>-.4,'normal body sits slightly left of centre');
    assert.ok(normalBody.y<-.04,'reticle is above shoulder-height body anchor');
    player.setAiming(true);
    for(let i=0;i<120;i++)player.update(1/60,{});
    camera.updateMatrixWorld(true);
    const body=new THREE.Vector3(0,1.2,0).project(camera);
    assert.ok(body.x<-.1,`body must stay left of centre: ${body.x}`);
    assert.ok(camera.position.distanceTo(originalPosition)<1e-6,'scope never shortens the boom');
    assert.ok(camera.quaternion.angleTo(originalRotation)<1e-6,'scope never changes shoulder or look direction');
    assert.equal(player.snapshot().camera.yaw,yaw);
    assert.equal(camera.zoom,1.16);
    const scopedFov=2*Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov/2))/camera.zoom);
    const narrowing=1-scopedFov/THREE.MathUtils.degToRad(camera.fov);
    assert.ok(narrowing>=.10&&narrowing<=.15,'one optical zoom narrows FOV by 10–15%');
    player.setAiming(false);
    for(let i=0;i<120;i++)player.update(1/60,{});
    assert.equal(camera.zoom,1);
    assert.ok(camera.position.distanceTo(originalPosition)<1e-3,'exiting aim restores the original camera position');
    assert.ok(camera.quaternion.angleTo(originalRotation)<1e-3,'exiting aim restores the original camera framing');
    player.dispose();
  }
});

test('aim never swaps shoulders when blocked and framing follows movement and orbit',()=>{
  const wall=x=>({x,z:-4.88,r:.55,h:4,y:0});
  for(const [name,colliders] of [
    ['right shoulder blocked',[wall(-.9)]],
    ['both shoulders blocked',[wall(-.9),wall(.9)]],
  ]){
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(55,16/9,.05,900);
    const object=new THREE.Group(),mixer=new THREE.AnimationMixer(object);
    const player=createLofiController({THREE,scene,camera,character:{scene:object,mixer,
      animations:[new THREE.AnimationClip('idle',1,[])]},groundHeight:()=>0,collidersProvider:()=>colliders});
    player.spawn(0,0);
    for(let i=0;i<60;i++)player.update(1/60,{});
    player.setAiming(true);
    for(let i=0;i<120;i++)player.update(1/60,{});
    camera.updateMatrixWorld(true);
    const body=new THREE.Vector3(0,1.2,0).project(camera);
    assert.ok(body.x<-.1,`${name}: body must stay on the left, got ${body.x}`);
    for(const sprint of [false,true]){
      player.rotateCamera(.6,.02);
      for(let i=0;i<90;i++)player.update(1/60,{moveY:1,moveX:0,sprint});
      camera.updateMatrixWorld(true);
      const p=player.snapshot().position;
      const movingBody=new THREE.Vector3(p.x,p.y+1.2,p.z).project(camera);
      assert.ok(movingBody.x<-.08,'walking/running and orbit preserve the shoulder side');
    }
    player.dispose();
  }
});

test('all five pulses use world-space Titan-style sprites, travel at both frame rates and recycle',()=>{
  for(const fps of [30,144]){
    const scene=new THREE.Scene(),effects=createEquipmentEffects({THREE,scene});
    for(const id of Object.keys(EQUIPMENT_ENERGY)){
      effects.launch(new THREE.Vector3(-1233,1.2,1206),new THREE.Vector3(0,0,1),id);
      const root=scene.getObjectByName('equipment-projectiles');
      const holder=root.children.find(n=>n.visible&&n.name==='equipment-projectile');
      const sprite=holder?.children.find(n=>n.isSprite&&n.visible);
      assert.ok(sprite);assert.equal(sprite.material.depthWrite,false);
      assert.equal(sprite.material.blending,THREE.AdditiveBlending);
      for(let i=0;i<fps/2;i++)effects.update(1/fps);
      const pulse=effects.snapshot().active.find(p=>p.id===id);
      assert.ok(pulse&&pulse.position[2]>1206+4);
      // The halo rides its pooled holder, which owns the world-space transform.
      assert.ok(Math.abs(holder.position.z-pulse.position[2])<1e-8);
      for(let i=0;i<fps*2;i++)effects.update(1/fps);
      assert.equal(effects.snapshot().active.length,0);
      assert.ok(root.children.every(n=>!n.visible),'expired shots recycle their pooled holders');
    }
    effects.dispose();
  }
});
