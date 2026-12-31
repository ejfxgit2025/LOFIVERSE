import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGLBAssetCache } from '../src/survival/asset-cache.js';
import { createFrostEquipment, WEAPON_FITS } from '../src/survival/player/frost-equipment.js';

function glbJSON(path){
  const bytes=fs.readFileSync(path);
  return JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString());
}

test('loader-sanitized Lofi rig picks up all five cached display templates without reloading or duplicating GPU resources',async()=>{
  const source=glbJSON('public/assets/survival/lofi-mid-animated.glb');
  // Load the shipped character hierarchy through the actual GLTFLoader, omitting
  // render data only so this regression needs no browser, image decoder or GPU.
  const rig=await new GLTFLoader().parseAsync(JSON.stringify({
    asset:source.asset,scene:source.scene,
    scenes:source.scenes.map(scene=>({nodes:scene.nodes})),
    nodes:source.nodes.map(({name,children,translation,rotation,scale})=>({name,children,translation,rotation,scale})),
    skins:source.skins.map(({joints,skeleton})=>({joints,skeleton})),
  }),'');
  assert.equal(rig.scene.getObjectByName('hand.R'),undefined,'authored dotted name does not survive GLTFLoader');
  assert.ok(rig.scene.getObjectByName('handR')?.isBone);
  const templates=new Map(),loads=new Map(),displayLeases=[];
  const stands=Object.keys(WEAPON_FITS).map((id,i)=>({id,name:id.slice(6),x:i*4,z:0}));
  for(const {id} of stands){
    const json=glbJSON(`public/assets/survival/${id}.glb`);
    const bounds=json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
    const geometry=new THREE.BoxGeometry(...bounds.max.map((max,i)=>max-bounds.min[i]));
    const scene=new THREE.Group();scene.add(new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({map:new THREE.Texture()})));
    templates.set(id,{scene,animations:[]});
  }
  // Real cache acquire + SkeletonUtils instantiate paths, not an instantiate mock.
  const assets=createGLBAssetCache({load:async(url,id)=>{
    loads.set(id,(loads.get(id)||0)+1);return templates.get(id);
  }});
  const player={object:rig.scene,position:{x:0,y:0,z:0},state:{}};
  const equipment=createFrostEquipment({THREE,player,doc:null,assets,stands,standReady:()=>true});
  try{
    for(let i=0;i<stands.length;i++){
      const stand=stands[i],lease=assets.acquire(stand.id);displayLeases.push(lease);
      const template=await lease.promise;
      const display=template.scene.clone(true),displayParent=new THREE.Group();displayParent.add(display);
      player.position.x=stand.x;
      assert.equal(equipment.interact(),true);if(i>1)equipment.interact();
      for(let n=0;n<100&&equipment.snapshot().loading;n++)await new Promise(resolve=>setTimeout(resolve,5));
      assert.equal(equipment.snapshot().loading,false);
      assert.equal(equipment.snapshot().slots[equipment.snapshot().active],stand.id);
      const equipped=rig.scene.getObjectByName(`equipment-${stand.id}`);
      assert.equal(equipped?.parent,rig.scene.getObjectByName('handR'));
      equipped.traverse(node=>{if(node.isMesh){
        assert.equal(node.geometry,display.children[0].geometry);
        assert.equal(node.material,display.children[0].material);
        assert.equal(node.material.map,display.children[0].material.map);
      }});
      assert.equal(display.parent,displayParent,'pickup does not steal the animated display');
      assert.equal(loads.get(stand.id),1,'pickup acquires the already loaded display template');
    }
    equipment.update();
    assert.ok(rig.scene.getObjectByName('upperArmR').quaternion.angleTo(new THREE.Quaternion())>.1,'carry pose resolves the sanitized arm names too');
    const holstered=equipment.snapshot().slots.find(id=>id!==equipment.snapshot().slots[equipment.snapshot().active]);
    assert.equal(rig.scene.getObjectByName(`equipment-${holstered}`).parent.name,'chest');
  }finally{
    equipment.dispose();displayLeases.forEach(lease=>lease.release());assets.clear();
  }
});
