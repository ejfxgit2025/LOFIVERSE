import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { createFrostPose } from '../src/survival/frostlaunch/frost-pose.js';
import { FROST_STATIONS, FROST_CAMERA, FROST_BOARD } from '../src/survival/frostlaunch/frost-config.js';
import { VEHICLE_PLACEMENTS } from '../src/survival/vehicle/vehicle-config.js';
import { HOOPS_COURTS } from '../src/survival/basketball/hoops-config.js';
import { readVehicleMarkers, readFrostStations, readHoopsCourts, setVehicleMarkers, setFrostStations, setHoopsCourts } from '../src/survival/navigation/map-data.js';
import { heightAt } from '../src/survival/world/terrain.js';
import { sceneryForCell } from '../src/survival/world/content.js';
import { cellAt } from '../src/survival/world/config.js';
import { propFootprint } from '../src/survival/world/regional-content.js';
import { nearestRoute, lakeMetric, pondMetric } from '../src/survival/world/layout.js';

test('both maps have the entire placement registry before gameplay assets load', () => {
  for (const [markers, placements] of [[readVehicleMarkers(), VEHICLE_PLACEMENTS],
    [readFrostStations(), FROST_STATIONS], [readHoopsCourts(), HOOPS_COURTS]]) {
    assert.equal(markers.length, placements.length);
    for (const p of placements) {
      const m = markers.find(m => m.id === p.id);
      assert.ok(m, p.id); assert.equal(m.x, p.x); assert.equal(m.z, p.z);
    }
  }
  assert.equal(readHoopsCourts().length, 3);
  for (const [set, read] of [[setVehicleMarkers, readVehicleMarkers], [setFrostStations, readFrostStations], [setHoopsCourts, readHoopsCourts]]) {
    const list = [{ id: 'same', x: 1, z: 2 }, { id: 'same', x: 10, z: 20 }, { id: 'invalid', x: NaN, z: 0 }];
    set(() => list);
    assert.equal(read().length, 1); assert.equal(read()[0].x, 10);
    list[1].x = 12; assert.equal(read()[0].x, 12, 'live position, not a cached spawn');
  }
});

test('new stations have level, dry, accessible clearings without moving original stations', () => {
  assert.deepEqual(FROST_STATIONS.slice(0, 4).map(s => [s.x, s.z]), [[-1305,1245],[-285,-1260],[160,-225],[1250,1230]]);
  for (const s of FROST_STATIONS.slice(4)) {
    const h = heightAt(s.x,s.z);
    assert.ok(lakeMetric(s.x,s.z)>1.1 && pondMetric(s.x,s.z)>1.1);
    const road = nearestRoute(s.x,s.z).distance;
    assert.ok(road>12 && road<55, `${s.id}: road access ${road}`);
    for (const [dx,dz] of [[6,0],[-6,0],[0,6],[0,-6]]) assert.ok(Math.abs(heightAt(s.x+dx,s.z+dz)-h)<0.23);
    const seen = new Set();
    for (let dx=-125;dx<=125;dx+=125) for (let dz=-125;dz<=125;dz+=125) {
      const c=cellAt(s.x+dx,s.z+dz); if(seen.has(c.key)) continue; seen.add(c.key);
      const scenery=sceneryForCell(c);
      for(const p of scenery.props) assert.ok(Math.hypot(p.x-s.x,p.z-s.z)-propFootprint(p)>11, `${s.id}: ${p.id}`);
      for(const t of scenery.trees) assert.ok(Math.hypot(t.x-s.x,t.z-s.z)>12, `${s.id}: tree clearance`);
    }
    for(const c of HOOPS_COURTS) assert.ok(Math.hypot(c.x-s.x,c.z-s.z)>c.padRadius+12);
    for(const v of VEHICLE_PLACEMENTS) assert.ok(Math.hypot(v.x-s.x,v.z-s.z)>12);
  }
});

test('actual shipped rig holds a repeatable bent-knee pose with flat attached feet through 600 frames', () => {
  // Read only the GLB node table: no textures, geometry decode or asset rewrite.
  const bytes=fs.readFileSync('public/assets/survival/lofi-mid-animated.glb');
  const gltf=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
  const root=new THREE.Group();
  const nodes=gltf.nodes.map(n=>{const o=new THREE.Object3D();o.name=n.name?.replace(/\./g,'')||'';if(n.translation)o.position.fromArray(n.translation);return o;});
  gltf.nodes.forEach((n,i)=>{for(const child of n.children||[])nodes[i].add(nodes[child]);});
  for(const n of nodes)if(!n.parent)root.add(n);
  const pose=createFrostPose({THREE,player:{object:root}});
  const feet=['footL','footR'].map(name=>root.getObjectByName(name));
  root.updateMatrixWorld(true);
  const rest=feet.map(f=>f.getWorldPosition(new THREE.Vector3()));
  pose.setWeight(1); pose.update(0); root.updateMatrixWorld(true);
  const held=feet.map(f=>f.getWorldPosition(new THREE.Vector3()));
  for(let frame=1;frame<=600;frame++) {
    pose.restore(); // same ordering as the scripted mixer owner
    // Deliberately conflicting / unkeyed animation rotations.
    root.getObjectByName('hips').rotation.x=frame*0.01;
    pose.update(frame/60); root.updateMatrixWorld(true);
    feet.forEach((f,i)=>{
      assert.ok(f.getWorldPosition(new THREE.Vector3()).distanceTo(held[i])<1e-9);
      assert.ok(f.getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion())<1e-6);
      assert.ok(Math.abs(held[i].y-(rest[i].y-0.20))<1e-9, 'knee flexion retains the authored 20 cm board attachment sink');
    });
  }
  assert.ok(root.getObjectByName('shinL').rotation.x<-.4);
  assert.ok(root.getObjectByName('upperArmL').rotation.z>.5);
  assert.ok(FROST_CAMERA.chase.distance<5 && FROST_CAMERA.chase.lookAhead<3);
  assert.equal(FROST_BOARD.riderYaw,Math.PI/2);
  pose.reset(); assert.equal(pose.snapshot().applied,false);
});
