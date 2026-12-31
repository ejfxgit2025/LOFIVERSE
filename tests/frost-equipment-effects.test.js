import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createEquipmentEffects,EQUIPMENT_ENERGY} from '../src/survival/player/frost-equipment-effects.js';
import {equipmentHudMarkup,ITEM_SILHOUETTES} from '../src/survival/player/frost-equipment-hud.js';

test('all five effects have distinct pooled shape signatures and clear cleanly',()=>{
  const effects=createEquipmentEffects({THREE}),anchors=[new THREE.Group(),new THREE.Group()];
  const resources=new Set(),signatures=new Set(),colors=new Set();
  for(const [id,profile] of Object.entries(EQUIPMENT_ENERGY)){
    colors.add(profile.color);
    const probe=new THREE.Group();effects.emit(probe,id);
    signatures.add(probe.children.map(c=>c.isSprite?'Sprite':c.isLineSegments?'Bolt':`Mesh:${c.geometry.type}`).sort().join(','));
    effects.clear();
    for(let i=0;i<40;i++){
      effects.emit(anchors[i%2],id);effects.update(.016);
      const meshes=anchors.flatMap(a=>a.children);
      assert.ok(meshes.length<=68,'bounded pooled muzzle effects');
      for(const mesh of meshes){assert.ok(mesh.position.length()<.25);if(mesh.geometry)resources.add(mesh.geometry);}
    }
    effects.clear();assert.ok(anchors.every(a=>a.children.length===0));
  }
  assert.equal(signatures.size,5,'no two weapons share the same effect shape language');
  assert.equal(colors.size,5,'five distinct energy colors');
  assert.equal(EQUIPMENT_ENERGY['frost-havoc'].color,0xb568ff,'Havoc is purple');
  assert.equal(EQUIPMENT_ENERGY['frost-reaper'].color,0xffb347,'Reaper is amber');
  assert.ok(resources.size>=4,'distinct geometries are cached and reused');
  effects.emit(anchors[0],'frost-reaper');
  for(let i=0;i<40;i++)effects.update(.05);
  assert.equal(anchors[0].children.length,0,'expired effects detach');effects.dispose();
});

test('compact HUD has four accessible SVG actions and five distinct silhouettes, not slot names',()=>{
  const markup=equipmentHudMarkup();
  assert.equal((markup.match(/data-equipment-action=/g)||[]).length,4);
  for(const a of ['fire','aim','swap','recharge'])assert.ok(markup.includes(`data-equipment-action="${a}"`));
  assert.ok(markup.includes('equipment-scope'),'circular scope overlay ships with the HUD');
  assert.ok(!markup.includes('M13 3 5 13'),'thunder fire icon is replaced by the bullet silhouette');
  assert.ok(!/EMPTY|data-slot|equipment-slots/.test(markup));
  assert.equal(new Set(Object.values(ITEM_SILHOUETTES)).size,5);
});

test('travelling shots reuse one pooled projectile model load and expire into impact sparks',async()=>{
  let loads=0;
  const template=new THREE.Group();
  template.add(new THREE.Mesh(new THREE.SphereGeometry(1,8,6),new THREE.MeshStandardMaterial({color:0xffffff})));
  const effects=createEquipmentEffects({THREE,scene:new THREE.Group(),
    assets:{load:async()=>{loads++;return {scene:template};}}});
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  effects.launch(new THREE.Vector3(),new THREE.Vector3(0,0,-1),'frost-viper');
  effects.update(.016);await settle();effects.update(.016);
  assert.equal(loads,1,'the original projectile GLB is requested once');
  assert.equal(effects.snapshot().model,'ready');
  assert.equal(effects.snapshot().active.length,1);
  effects.launch(new THREE.Vector3(1,0,0),new THREE.Vector3(0,1,0),'frost-reaper');
  await settle();effects.update(.016);
  assert.equal(loads,1,'later shots never reload the model');
  assert.equal(effects.snapshot().active.length,2);
  for(let i=0;i<60;i++)effects.update(.05);
  assert.equal(effects.snapshot().active.length,0,'shots expire without damage or residue');
  effects.clear();effects.dispose();
});
