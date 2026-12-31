import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {MeshoptDecoder} from 'meshoptimizer';
import {WEAPON_FITS,createEquipmentVisuals} from '../src/survival/player/frost-equipment-visuals.js';

const sourcePath='public/assets/survival/lofi-mid-animated.glb';
function assertNear(a,b,label){assert.ok(a.distanceTo(b)<1e-4,`${label}: gap ${a.distanceTo(b)}`);}

test('all five equipment fits keep palms, support hands, back plane and leather sling stable through shipped locomotion clips',async()=>{
  await MeshoptDecoder.ready;
  const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder':MeshoptDecoder});
  const sourceDoc=await io.read(sourcePath);
  const bytes=fs.readFileSync(sourcePath),source=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString());
  const {scene}=await new GLTFLoader().parseAsync(JSON.stringify({
    asset:source.asset,scene:source.scene,scenes:source.scenes.map(s=>({nodes:s.nodes})),
    nodes:source.nodes.map(({name,children,translation,rotation,scale})=>({name,children,translation,rotation,scale})),
    skins:source.skins.map(({joints,skeleton})=>({joints,skeleton})),
  }),'');
  const bone=name=>scene.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name));
  const chest=bone('chest'),hand=bone('hand.R'),leftHand=bone('hand.L');
  const mixer=new THREE.AnimationMixer(scene),clips=[];
  for(const animation of sourceDoc.getRoot().listAnimations()){
    if(!['idle','walk','run','sprint','jump','airborne','falling'].includes(animation.getName()))continue;
    const tracks=animation.listChannels().map(channel=>{
      const path=channel.getTargetPath(),sampler=channel.getSampler();
      const name=THREE.PropertyBinding.sanitizeNodeName(channel.getTargetNode().getName());
      const times=sampler.getInput().getArray(),values=sampler.getOutput().getArray();
      return path==='rotation'?new THREE.QuaternionKeyframeTrack(`${name}.quaternion`,times,values)
        :new THREE.VectorKeyframeTrack(`${name}.${path==='translation'?'position':'scale'}`,times,values);
    });
    clips.push(new THREE.AnimationClip(animation.getName(),-1,tracks));
  }
  assert.ok(clips.length>=5,'test uses shipped idle, locomotion and jump data');
  const entries=[];
  for(const [id,fit] of Object.entries(WEAPON_FITS)){
    const doc=await io.read(`public/assets/survival/${id}.glb`),model=new THREE.Group();
    for(const mesh of doc.getRoot().listMeshes())for(const primitive of mesh.listPrimitives()){
      const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(primitive.getAttribute('POSITION').getArray(),3));
      if(primitive.getIndices())geometry.setIndex(new THREE.BufferAttribute(primitive.getIndices().getArray(),1));
      model.add(new THREE.Mesh(geometry,new THREE.MeshBasicMaterial()));
    }
    const bounds=new THREE.Box3().setFromObject(model),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
    const scale=fit.length/Math.max(size.x,size.y,size.z);
    model.scale.setScalar(scale);model.position.sub(center.multiplyScalar(scale));
    const pivot=new THREE.Group(),socket=new THREE.Group();pivot.add(model);socket.add(pivot);
    entries.push({id,socket});
  }
  assert.equal(new Set(Object.values(WEAPON_FITS).map(f=>JSON.stringify(f.rotation))).size,5);
  assert.equal(new Set(Object.values(WEAPON_FITS).map(f=>JSON.stringify(f.back))).size,5);
  const visuals=createEquipmentVisuals({THREE,player:{object:scene},bone,hand,back:chest});
  const strap=chest.getObjectByName('equipment-leather-sling'),strapGeometry=strap.geometry,strapMaterial=strap.material;
  let geometryDisposed=0,materialDisposed=0;
  strapGeometry.addEventListener('dispose',()=>geometryDisposed++);strapMaterial.addEventListener('dispose',()=>materialDisposed++);
  assert.equal(strap.visible,false);
  try{
    for(let i=0;i<entries.length;i++){
      visuals.clearPose();
      const entry=entries[i],secondary=entries[(i+1)%entries.length],fit=WEAPON_FITS[entry.id],backFit=WEAPON_FITS[secondary.id];
      visuals.attach(secondary,false);visuals.attach(entry,true);
      assert.equal(secondary.socket.parent,chest);assert.equal(entry.socket.parent,hand);
      assert.equal(secondary.socket.children[0].position.length(),0,'holster centers the model instead of reusing its grip pivot');
      const diagonal=new THREE.Vector3(0,0,1).applyQuaternion(secondary.socket.quaternion);
      assert.ok(Math.abs(diagonal.x)>.35&&Math.abs(diagonal.y)>.35&&Math.abs(diagonal.z)<1e-5,'holstered long axis lies diagonally in back plane');
      const innerSurface=backFit.back[2]+backFit.depth/2;
      assert.ok(innerSurface<-.18&&innerSurface>-.22,'front of holstered casing stays close to back fur');
      const strapVersion=strapGeometry.attributes.position.version;
      for(const clip of clips){
        visuals.clearPose();mixer.stopAllAction();const action=mixer.clipAction(clip).reset().play();
        for(const t of [.05,.30,.65]){
          visuals.clearPose();action.time=clip.duration*t;mixer.update(0);
          scene.position.set(t*2,.3*t,-t);scene.rotation.y=t*2;
          const base=new Map(['upperArm.R','foreArm.R','hand.R','upperArm.L','foreArm.L','hand.L'].map(n=>[n,bone(n).quaternion.clone()]));
          const chestPose=chest.quaternion.clone();
          visuals.update(entry.id,true);
          assertNear(hand.getWorldPosition(new THREE.Vector3()),chest.localToWorld(new THREE.Vector3(...fit.wrist)),`${entry.id}/${clip.name} wrist target`);
          const palm=hand.localToWorld(new THREE.Vector3(...fit.hand));
          assertNear(entry.socket.getWorldPosition(new THREE.Vector3()),palm,`${entry.id}/${clip.name} palm socket`);
          const gripPoint=entry.socket.children[0].localToWorld(new THREE.Vector3(...fit.grip));
          assertNear(gripPoint,palm,`${entry.id}/${clip.name} model grip`);
          if(fit.support){
            const support=entry.socket.children[0].localToWorld(new THREE.Vector3(...fit.support));
            assertNear(leftHand.localToWorld(new THREE.Vector3(.022,-.055,.014)),support,`${entry.id}/${clip.name} support hand`);
          }
          assert.ok(chest.quaternion.equals(chestPose),'carry must not overwrite body animations');
          assert.equal(strap.visible,true);assert.equal(strap.geometry,strapGeometry);assert.equal(strap.geometry.attributes.position.version,strapVersion,'no per-frame strap rebuild');
          // Shipped animation samples are float32 quaternions. angleTo(q) may
          // be nonzero even for an exact copy if q is slightly non-unit length.
          visuals.clearPose();for(const [n,q] of base)assert.ok(bone(n).quaternion.equals(q),'all overlay rotations restore before the mixer');
        }
      }
      visuals.update(entry.id,false);assert.equal(strap.visible,false,'no secondary means no strap');
      visuals.update(entry.id,true);visuals.suspend();assert.equal(strap.visible,false,'minigame/driving suspension hides strap too');
    }
  }finally{
    visuals.dispose();mixer.stopAllAction();
    for(const entry of entries){entry.socket.removeFromParent();entry.socket.traverse(n=>{if(n.isMesh){n.geometry.dispose();n.material.dispose();}});}
  }
  assert.equal(strap.parent,null);assert.equal(geometryDisposed,1);assert.equal(materialDisposed,1);
});
