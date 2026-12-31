import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  FROST_STATIONS, FROST_BALANCE, FROST_LIMITS, FROST_TIMING, FROST_BOARD,
  FROST_LAUNCHER, FROST_STATES, flightTimeFor, arcHeightFor, stationAt,
} from '../src/survival/frostlaunch/frost-config.js';
import {
  createFlightPlan, validateLanding, findSafeLanding, samplePlan, planPitch,
  planVelocity, pointOverlapsSolid,
} from '../src/survival/frostlaunch/frost-trajectory.js';
import { createFrostPose } from '../src/survival/frostlaunch/frost-pose.js';
import {
  setFrostStations, readFrostStations, MARKER_CATEGORIES, MAP_FILTER_GROUPS,
} from '../src/survival/navigation/map-data.js';

function flatContext(extra = {}) {
  return {
    heightAt: extra.heightAt || (() => 0),
    isWater: extra.isWater || (() => false),
    probeSolids: extra.probeSolids || (() => []),
  };
}

test('FrostLaunch config: seven unique stations preserve the original four sites', () => {
  assert.equal(FROST_STATIONS.length, 7);
  const ids = new Set(FROST_STATIONS.map(s => s.id));
  assert.equal(ids.size, 7);
  const names = FROST_STATIONS.map(s => s.station);
  assert.deepEqual(names, ['B-01 Survivor Base', 'Frozen Peaks', 'Frozen Lake', 'Roadside Stop',
    'Pine Forest', 'Military Zone', 'Abandoned Town']);
  for (const s of FROST_STATIONS) {
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z) && Number.isFinite(s.yaw));
    assert.ok(s.x > -2000 && s.x < 2000 && s.z > -2000 && s.z < 2000);
  }
  assert.equal(stationAt(0).id, 'frost-b01');
  assert.equal(stationAt(99), null);
});

test('FrostLaunch config: balance and limits are within the design envelope', () => {
  assert.equal(FROST_BALANCE.minDistance, 100);
  assert.equal(FROST_BALANCE.maxDistance, 600);
  assert.equal(FROST_BALANCE.cooldown, 30);
  assert.equal(FROST_BALANCE.cost, 0);
  assert.ok(FROST_BALANCE.minFlight >= 3 && FROST_BALANCE.maxFlight <= 7);
  assert.ok(FROST_BALANCE.minFlight <= FROST_BALANCE.maxFlight);
  for (let d = 100; d <= 600; d += 25) {
    const t = flightTimeFor(d);
    assert.ok(t >= 3 && t <= 7, `flight time ${t} out of range at ${d}m`);
  }
  assert.ok(arcHeightFor(100) >= 10 && arcHeightFor(600) <= 45);
  assert.ok(FROST_LIMITS.pathClearance > 0);
  assert.ok(FROST_TIMING.recovery.stepOff < FROST_TIMING.recovery.controlsAt);
  assert.ok(FROST_TIMING.boardDeployStart < FROST_TIMING.stanceStart);
  assert.ok(FROST_BOARD.footHeight > 0 && FROST_LAUNCHER.padHeight > 0);
  const states = Object.values(FROST_STATES);
  assert.deepEqual(states, ['IDLE', 'APPROACH', 'BOARDING', 'SELECTING', 'CHARGING',
    'LAUNCHING', 'GLIDING', 'LANDING', 'RECOVERY', 'COOLDOWN']);
});

test('trajectory: valid arc at 100 m and 600 m on flat terrain', () => {
  for (const dist of [100, 350, 600]) {
    const plan = createFlightPlan({
      start: { x: 0, z: 0 }, dirX: 0, dirZ: 1, distance: dist, context: flatContext(),
    });
    assert.equal(plan.valid, true, `${dist}m should be valid (${plan.reason})`);
    assert.equal(plan.distance, dist);
    assert.equal(plan.duration, flightTimeFor(dist));
    const start = samplePlan(plan, 0, {});
    const end = samplePlan(plan, 1, {});
    assert.ok(Math.abs(start.y - 0) < 1e-6);
    assert.ok(Math.abs(end.y - 0) < 1e-6);
    assert.ok(Math.abs(end.z - dist) < 1e-4);
    const mid = samplePlan(plan, 0.5, {});
    assert.ok(mid.y > 10, 'arc rises above terrain');
    assert.ok(planPitch(plan, 0) > 0, 'climbs at launch');
    assert.ok(planPitch(plan, 1) < 0, 'descends at landing');
    const v0 = planVelocity(plan, 0);
    assert.ok(v0.y > 0 && v0.z > 0);
  }
});

test('trajectory: distance limits reject too close and too far', () => {
  const tooClose = createFlightPlan({
    start: { x: 0, z: 0 }, dirX: 1, dirZ: 0, distance: 40, context: flatContext(),
  });
  assert.equal(tooClose.valid, false);
  assert.match(tooClose.reason, /TOO CLOSE/);
  const tooFar = createFlightPlan({
    start: { x: 0, z: 0 }, dirX: 1, dirZ: 0, distance: 700, context: flatContext(),
  });
  assert.equal(tooFar.valid, false);
  assert.match(tooFar.reason, /TOO FAR/);
  const zeroLen = createFlightPlan({
    start: { x: 0, z: 0 }, dirX: 0, dirZ: 0, distance: 250, context: flatContext(),
  });
  assert.ok(Math.abs(Math.hypot(zeroLen.dx, zeroLen.dz) - 1) < 1e-6);
});

test('trajectory: world bounds, water, unloaded terrain and steep ground are invalid', () => {
  const bounds = validateLanding(1990, 0, flatContext());
  assert.equal(bounds.ok, false);
  assert.match(bounds.reason, /WORLD BOUNDS/);
  const water = createFlightPlan({
    start: { x: 0, z: 0 }, dirX: 0, dirZ: 1, distance: 200,
    context: flatContext({ isWater: (x, z) => z > 150 }),
  });
  assert.equal(water.valid, false);
  assert.match(water.reason, /WATER/);
  const unloaded = createFlightPlan({
    start: { x: 0, z: 0 }, dirX: 0, dirZ: 1, distance: 200,
    context: flatContext({ heightAt: (x, z) => (z > 120 ? null : 0) }),
  });
  assert.equal(unloaded.valid, false);
  assert.match(unloaded.reason, /UNLOADED TERRAIN/);
  const steep = createFlightPlan({
    start: { x: 0, z: 0 }, dirX: 0, dirZ: 1, distance: 200,
    context: flatContext({ heightAt: (x, z) => (z > 200.5 ? 2 : 0) }),
  });
  assert.equal(steep.valid, false);
  assert.match(steep.reason, /STEEP TERRAIN/);
});

test('trajectory: obstacles at landing and along the path are rejected', () => {
  const block = [{ x: 0, z: 200, y: 0, h: 3, r: 1.5 }];
  const landing = createFlightPlan({
    start: { x: 0, z: 0 }, dirX: 0, dirZ: 1, distance: 200,
    context: flatContext({ probeSolids: () => block }),
  });
  assert.equal(landing.valid, false);
  assert.ok(/OBSTACLE/.test(landing.reason));
  const pathSolid = [{ x: 0, z: 100, y: 0, h: 60, r: 2 }];
  const path = createFlightPlan({
    start: { x: 0, z: 0 }, dirX: 0, dirZ: 1, distance: 200,
    context: flatContext({ probeSolids: (x, z) => (Math.abs(z - 100) < 8 ? pathSolid : []) }),
  });
  assert.equal(path.valid, false);
  assert.ok(/OBSTACLE IN PATH|TERRAIN/.test(path.reason));
});

test('trajectory: solid overlap helper handles cylinders and boxes', () => {
  const cyl = { x: 0, z: 0, y: 0, h: 2, r: 1 };
  assert.equal(pointOverlapsSolid(cyl, 0.5, 0, 1), true);
  assert.equal(pointOverlapsSolid(cyl, 3, 0, 1), false);
  const box = { x: 0, z: 0, y: 0, h: 2, halfW: 2, halfD: 1, yaw: 0 };
  assert.equal(pointOverlapsSolid(box, 1, 0, 0.5), true);
  assert.equal(pointOverlapsSolid(box, 0, 2.5, 0.5), false);
  assert.equal(pointOverlapsSolid(null, 0, 0, 1), false);
});

test('trajectory: safe recovery finds a nearby valid landing when the target becomes water', () => {
  const context = {
    heightAt: () => 0,
    isWater: (x, z) => Math.hypot(x - 60, z - 300) < 22,
    probeSolids: () => [],
  };
  const safe = findSafeLanding(60, 300, context, 0, 0);
  assert.equal(safe.fallback, undefined);
  assert.ok(Number.isFinite(safe.x) && Number.isFinite(safe.z));
  assert.ok(Math.hypot(safe.x - 60, safe.z - 300) > 20);
  assert.ok(Math.hypot(safe.x - 60, safe.z - 300) <= FROST_LIMITS.safeRecoveryRadius + 1e-6);
  const check = validateLanding(safe.x, safe.z, context);
  assert.equal(check.ok, true);
});

test('markers: FrostLaunch stations feed the map with cyan frost category and filter', () => {
  assert.equal(MARKER_CATEGORIES.frostlaunch.shape, 'frost');
  assert.equal(MARKER_CATEGORIES.frostlaunch.color.toLowerCase(), '#38e6ff');
  assert.ok(MAP_FILTER_GROUPS.some(g => g.id === 'frostlaunch'));
  setFrostStations(() => [
    { id: 'frost-b01', stationId: 'frost-b01', station: 'B-01 Survivor Base', x: -1305, z: 1245, y: 0, status: 'ready', cooldown: 0 },
    { id: 'frost-lake', stationId: 'frost-lake', station: 'Frozen Lake', x: 160, z: -225, y: 0, status: 'cooldown', cooldown: 12 },
  ]);
  const markers = readFrostStations();
  assert.equal(markers.length, 2);
  assert.equal(markers[0].category, 'frostlaunch');
  assert.equal(markers[0].shape, 'frost');
  assert.match(markers[0].label, /B-01 Survivor Base · FrostLaunch/);
  assert.match(markers[1].sub, /Recharging 12s/);
  setFrostStations([]);
  assert.equal(readFrostStations().length, 0);
});

test('pose: zero weight leaves bones untouched; weighted stance offsets bones and resets cleanly', () => {
  const names = ['spine', 'chest', 'head', 'upperArm.L', 'upperArm.R',
    'foreArm.L', 'foreArm.R', 'thigh.L', 'thigh.R', 'shin.L', 'shin.R', 'foot.L', 'foot.R'];
  const nodes = new Map(names.map(n => [n, new THREE.Object3D()]));
  const player = { object: { getObjectByName: (n) => nodes.get(n) || null } };
  const pose = createFrostPose({ THREE, player });
  assert.equal(pose.snapshot().bones, names.length);
  // GLTFLoader sanitizes dotted bone names; pose must still resolve them.
  const sanitized = new Map(names.map(n => [n, new THREE.Object3D()]));
  for (const [k, v] of sanitized) v.name = k.replace(/\./g, '');
  const root = new THREE.Object3D();
  for (const v of sanitized.values()) root.add(v);
  const pose2 = createFrostPose({ THREE, player: { object: root } });
  assert.equal(pose2.snapshot().bones, names.length);
  const before = nodes.get('spine').quaternion.clone();
  pose.setWeight(0);
  pose.update(1.0);
  assert.ok(nodes.get('spine').quaternion.equals(before));
  pose.setWeight(1);
  pose.update(1.4);
  assert.equal(pose.snapshot().applied, true);
  assert.ok(!nodes.get('spine').quaternion.equals(before));
  assert.ok(nodes.get('upperArm.L').quaternion.angleTo(new THREE.Quaternion()) > 0.1);
  pose.reset();
  assert.equal(pose.snapshot().weight, 0);
  const after = nodes.get('spine').quaternion.clone();
  pose.update(2.0);
  assert.ok(nodes.get('spine').quaternion.equals(after), 'reset stops applying offsets');
});
