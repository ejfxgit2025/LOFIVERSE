// FrostHoops deterministic tests: physics, scoring, aim mapping, config
// invariants, records, map markers and the procedural pose layer. Pure node:
// the physics module has no THREE or DOM dependency.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  HOOPS_COURTS, HOOPS_HOOP, HOOPS_BALL, HOOPS_SHOT, HOOPS_RULES, HOOPS_STATES,
  HOOPS_LIMITS, hoopOriginFor, hoopSide, hoopFacing, shotSpotFor, aimFromDrag,
} from '../src/survival/basketball/hoops-config.js';
import {
  buildHoopWorld, createBallState, launchBall, stepBall, previewTrajectory,
  recoveryReason, isScore, shotDistance, assistLaunch,
} from '../src/survival/basketball/hoops-physics.js';
import { createHoopsPose, heldBallLocal } from '../src/survival/basketball/hoops-pose.js';
import { HOOPS_ASSET_URLS } from '../src/survival/basketball/hoops-assets.js';
import {
  setHoopsCourts, readHoopsCourts, MARKER_CATEGORIES, MAP_FILTER_GROUPS,
} from '../src/survival/navigation/map-data.js';

const G = 13.2;

// Solve a ballistic shot that arrives at the rim centre with a chosen descent,
// then simulate. Returns the ball after the flight.
function simulateShot({ rim, startZ, startY = 2.1, T, vyEnd = -6, yaw = Math.PI }) {
  const vx = startZ / T, vy0 = G * T + vyEnd;
  const speed = Math.hypot(vx, vy0);
  const loft = Math.atan2(vy0, vx);
  const ball = createBallState({ x: 0, y: startY, z: startZ });
  launchBall(ball, { x: 0, y: startY, z: startZ, yaw, speed, loft });
  for (let i = 0; i < 600; i++) stepBall(ball, 1 / 60, rim, 0);
  return ball;
}

test('config: exactly three courts with unique ids, sorted distance bands and valid anchors', () => {
  assert.equal(HOOPS_COURTS.length, 3);
  const ids = new Set(HOOPS_COURTS.map(c => c.id));
  assert.equal(ids.size, 3);
  assert.deepEqual(HOOPS_COURTS.map(c => c.difficulty), ['EASY', 'MEDIUM', 'HARD']);
  for (const c of HOOPS_COURTS) {
    assert.ok(Number.isFinite(c.x) && Number.isFinite(c.z) && Number.isFinite(c.yaw));
    assert.ok(c.x > -2000 && c.x < 2000 && c.z > -2000 && c.z < 2000);
    assert.ok(c.shotMin < c.threeDistance && c.threeDistance < c.shotMax,
      `${c.id}: shotMin < threeDistance < shotMax`);
    // Difficulty ladder: each court reaches farther than the previous.
    assert.ok(c.padRadius > 0 && c.pad.rx > 0 && c.pad.rz > 0);
  }
  assert.ok(HOOPS_COURTS[0].shotMax < HOOPS_COURTS[1].shotMax);
  assert.ok(HOOPS_COURTS[1].shotMax < HOOPS_COURTS[2].shotMax);
});

test('config: hoop geometry matches the measured baked asset', () => {
  assert.equal(HOOPS_HOOP.rimLocal.y, 2.92);
  assert.ok(HOOPS_HOOP.rimRadius > HOOPS_BALL.radius + HOOPS_HOOP.rimTube + 0.05,
    'the mouth must admit the ball with clearance');
  assert.ok(HOOPS_HOOP.board.low > HOOPS_HOOP.rimLocal.y, 'rim mounts below the board');
  assert.equal(HOOPS_ASSET_URLS.hoop, './assets/survival/hoops-hoop.glb');
  assert.equal(HOOPS_ASSET_URLS.ball, './assets/survival/hoops-ball.glb');
});

test('config: states cover the full session lifecycle in order', () => {
  assert.deepEqual(Object.values(HOOPS_STATES), ['IDLE', 'APPROACH', 'MENU', 'READY', 'AIMING',
    'THROWING', 'FLIGHT', 'RESULT', 'RECOVERY', 'FINISHED', 'EXIT']);
});

test('config: hoop origin places the rim ring exactly on the court anchor', () => {
  const court = HOOPS_COURTS[0];
  const rimY = 3.05;
  const origin = hoopOriginFor(court, rimY);
  const s = hoopSide(court);
  const rimX = origin.x + s.x * HOOPS_HOOP.rimLocal.x;
  const rimZ = origin.z + s.z * HOOPS_HOOP.rimLocal.x;
  assert.ok(Math.abs(rimX - court.x) < 1e-9);
  assert.ok(Math.abs(rimZ - court.z) < 1e-9);
  assert.ok(Math.abs(origin.y + HOOPS_HOOP.rimLocal.y - rimY) < 1e-9);
});

test('config: facing and shot spots stay on the rim-shooter line', () => {
  const court = HOOPS_COURTS[1];
  const f = hoopFacing(court);
  const spot = shotSpotFor(court, 6);
  assert.ok(Math.abs(spot.x - (court.x + f.x * 6)) < 1e-9);
  assert.ok(Math.abs(spot.z - (court.z + f.z * 6)) < 1e-9);
  assert.ok(Math.abs(Math.hypot(f.x, f.z) - 1) < 1e-9);
  assert.ok(Math.abs(Math.hypot(spot.x - court.x, spot.z - court.z) - 6) < 1e-6);
});

test('aim mapping: drag steers direction, maps power to speed/loft, respects thresholds', () => {
  const base = 0.4;
  const span = 600;
  const neutral = aimFromDrag(0, -span * 0.5, span, base);
  assert.ok(Math.abs(neutral.yaw - base) < 1e-9, 'straight-down drag keeps the base yaw');
  assert.ok(neutral.power > 0.4 && neutral.power < 0.7);
  assert.ok(neutral.valid);
  assert.ok(neutral.speed > HOOPS_SHOT.speedMin && neutral.speed <= HOOPS_SHOT.speedMax);
  assert.ok(neutral.loft >= HOOPS_SHOT.loftMin && neutral.loft <= HOOPS_SHOT.loftMax);
  // Power trades loft for speed.
  const soft = aimFromDrag(0, -span * 0.15, span, base);
  const hard = aimFromDrag(0, -span * 0.9, span, base);
  assert.ok(hard.speed > soft.speed);
  assert.ok(hard.loft < soft.loft);
  // Horizontal drag steers symmetrically within the range.
  const left = aimFromDrag(-span * 0.6, -span * 0.5, span, base);
  const right = aimFromDrag(span * 0.6, -span * 0.5, span, base);
  assert.ok(left.yaw < neutral.yaw && right.yaw > neutral.yaw);
  assert.ok(Math.abs(left.yaw - base) <= HOOPS_SHOT.aimYawRange + 1e-9);
  // Tiny drags are cancels, not shots.
  const tiny = aimFromDrag(2, -2, span, base);
  assert.equal(tiny.valid, false);
});

test('physics: gravity integration is frame-rate independent', () => {
  const world = buildHoopWorld({ x: 0, y: 3, z: 0, yaw: 0 });
  const run = (dtFrame, frames) => {
    const ball = createBallState({ x: 0, y: 2, z: 6 });
    launchBall(ball, { x: 0, y: 2, z: 6, yaw: Math.PI, speed: 8, loft: 0.9 });
    for (let i = 0; i < frames; i++) stepBall(ball, dtFrame, world, 0);
    return ball;
  };
  const a = run(1 / 60, 60);
  const b = run(1 / 30, 30);
  const c = run(1 / 144, 144);
  for (const other of [b, c]) {
    assert.ok(Math.abs(a.px - other.px) < 0.03, 'x matches across frame rates');
    assert.ok(Math.abs(a.py - other.py) < 0.05, 'y matches across frame rates');
  }
  // Free fall agrees with the closed form (gravity is negative).
  const free = createBallState({ x: 0, y: 10, z: 0 });
  for (let i = 0; i < 60; i++) stepBall(free, 1 / 60, world, -50);
  const expected = 10 - 0.5 * G * 1;
  assert.ok(Math.abs(free.py - expected) < 0.02, `free fall ${free.py.toFixed(3)} ~ ${expected.toFixed(3)}`);
});

test('physics: a centred shot swishes; score registers exactly once', () => {
  const world = buildHoopWorld({ x: 0, y: 3, z: 0, yaw: 0 });
  const ball = simulateShot({ rim: world, startZ: 4, T: 1.05 });
  assert.equal(ball.scored, true, 'centred shot must score');
  assert.ok(isScore(ball));
  // Continued stepping must not double-count.
  const at = ball.scoredAt;
  for (let i = 0; i < 240; i++) stepBall(ball, 1 / 60, world, 0);
  assert.equal(ball.scored, true);
  assert.equal(ball.scoredAt, at);
});

test('physics: upward entry never scores', () => {
  const world = buildHoopWorld({ x: 0, y: 3, z: 0, yaw: 0 });
  // A shot launched from directly under the rim travelling upward through it.
  const ball = createBallState({ x: 0, y: 1.5, z: 0 });
  launchBall(ball, { x: 0, y: 1.5, z: 0, yaw: 0, speed: 6, loft: Math.PI / 2 });
  for (let i = 0; i < 120; i++) stepBall(ball, 1 / 60, world, 0);
  assert.equal(ball.scored, false, 'upward crossing must not count');
});

test('physics: rim and backboard collisions are live and energy-losing', () => {
  const world = buildHoopWorld({ x: 0, y: 3, z: 0, yaw: 0 });
  // Flat shot straight at the rim ring: must clang off, not pass through metal.
  const ball = createBallState({ x: 0, y: 3.0, z: 1.0 });
  launchBall(ball, { x: 0, y: 3.0, z: 1.0, yaw: Math.PI, speed: 6, loft: 0.0 });
  let hitRim = false;
  for (let i = 0; i < 240; i++) {
    stepBall(ball, 1 / 60, world, 0);
    if (ball.lastContact === 'rim') hitRim = true;
  }
  assert.ok(hitRim, 'rim contact detected');
  // Backboard: a flat shot from the front (+X side) at board height.
  const bb = createBallState({ x: 1.4, y: 4.2, z: 0 });
  launchBall(bb, { x: 1.4, y: 4.2, z: 0, yaw: -Math.PI / 2, speed: 5.0, loft: 0.10 });
  let hitBoard = false;
  for (let i = 0; i < 240; i++) {
    stepBall(bb, 1 / 60, world, 0);
    if (bb.lastContact === 'board' && !hitBoard) {
      hitBoard = true;
      assert.ok(bb.vx > 0, 'board reverses the incoming normal velocity');
      assert.ok(bb.px >= world.board.x, 'contact resolves to the front face');
    }
  }
  assert.ok(hitBoard, 'backboard contact detected');
  // After leaving the board's vertical extent, the ball may roll underneath it.
});

test('physics: ground bounce loses energy and the ball comes to rest', () => {
  const world = buildHoopWorld({ x: 0, y: 3, z: 0, yaw: 0 });
  // Drop beside the mouth so the drop itself is not a basket.
  const ball = createBallState({ x: 1.0, y: 4, z: 0 });
  for (let i = 0; i < 60 * 12; i++) stepBall(ball, 1 / 60, world, 0);
  assert.ok(ball.py <= HOOPS_BALL.radius + 0.02, 'ball rests on the court');
  assert.ok(Math.hypot(ball.vx, ball.vz) < 0.1, 'rolling drag stops the ball');
  assert.ok(ball.bounces >= 2, 'several bounces happened');
  assert.ok(recoveryReason(ball, world, 0) === 'rest', 'resting ball is recoverable');
});

test('physics: recovery rules catch stuck, escaped and runaway balls', () => {
  const world = buildHoopWorld({ x: 0, y: 3, z: 0, yaw: 0 });
  const stuck = createBallState({ x: 0, y: 3, z: 0 });
  stuck.flightTime = HOOPS_LIMITS.stuckBallTime + 0.1;
  assert.equal(recoveryReason(stuck, world, 0), 'timeout');
  const far = createBallState({ x: 0, y: 0.2, z: 0 });
  far.pz = HOOPS_LIMITS.escapedBallRadius + 5;
  assert.equal(recoveryReason(far, world, 0), 'escaped');
  const bouncing = createBallState({ x: 0, y: 0.2, z: 0 });
  bouncing.bounces = HOOPS_LIMITS.maxBounces + 1;
  assert.equal(recoveryReason(bouncing, world, 0), 'bounces');
  const fresh = createBallState({ x: 0, y: 2.5, z: 3 });
  assert.equal(recoveryReason(fresh, world, 0), null, 'a live mid-air ball needs no recovery');
});

test('physics: an assisted make scores from every court band, and EASY rescues sloppy input', () => {
  for (const courtDef of HOOPS_COURTS) {
    const dist = (courtDef.shotMin + courtDef.shotMax) / 2;
    const world = buildHoopWorld({ x: 0, y: HOOPS_HOOP.rimLocal.y, z: 0, yaw: 0 });
    const run = (assist, yawError, speed) => {
      const start = { x: 0, y: 1.7, z: dist };
      const raw = { ...start, yaw: Math.PI + yawError, speed, loft: HOOPS_SHOT.loftMax };
      const shot = assistLaunch(raw, world.rim, assist);
      const ball = createBallState(start);
      launchBall(ball, shot);
      for (let i = 0; i < 600; i++) stepBall(ball, 1 / 60, world, 0);
      return ball;
    };
    const solved = run(1, 0.2, HOOPS_SHOT.speedMin);
    assert.equal(solved.scored, true, `${courtDef.id}: fully assisted make must score`);
    if (courtDef.assist >= 0.5) {
      // EASY fully solves the speed, so a weak, slightly off-line throw still drops.
      const easy = run(courtDef.assist, 0.12, HOOPS_SHOT.speedMin + 1);
      assert.equal(easy.scored, true, `${courtDef.id}: assisted sloppy shot must score`);
    }
    // The assist never moves the launch point.
    const raw = { x: 0, y: 1.7, z: dist, yaw: Math.PI, speed: 9, loft: 1 };
    const assisted = assistLaunch(raw, world.rim, courtDef.assist);
    assert.equal(assisted.x, raw.x); assert.equal(assisted.y, raw.y); assert.equal(assisted.z, raw.z);
  }
});

test('physics: the assisted preview matches the assisted flight exactly', () => {
  const world = buildHoopWorld({ x: 0, y: HOOPS_HOOP.rimLocal.y, z: 0, yaw: 0 });
  const raw = { x: 0, y: 1.7, z: 4, yaw: Math.PI + 0.1, speed: 7.5, loft: 0.9 };
  const shot = assistLaunch(raw, world.rim, 0.55);
  const { points } = previewTrajectory(shot, world, 0, 24, 1 / 30);
  const ball = createBallState(raw);
  launchBall(ball, shot);
  for (let i = 0; i < 5; i++) stepBall(ball, 1 / 30, world, 0);
  assert.ok(Math.abs(points[5 * 3] - ball.px) < 0.05);
  assert.ok(Math.abs(points[5 * 3 + 1] - ball.py) < 0.05);
  assert.ok(Math.abs(points[5 * 3 + 2] - ball.pz) < 0.05);
});

test('config: all shipped courts retain the shared assisted launch path', () => {
  for(const court of HOOPS_COURTS){
    assert.equal(court.assist,HOOPS_COURTS[0].assist);
    assert.ok(court.assist>=0.5&&court.assist<=1);
    assert.ok(court.shotMin<=court.shotMax);
  }
});

test('physics: preview trajectory matches the real shot path', () => {
  const world = buildHoopWorld({ x: 0, y: 3, z: 0, yaw: 0 });
  const shot = { x: 0, y: 2.1, z: 4, yaw: Math.PI, speed: 9, loft: 1.0 };
  const { points, count } = previewTrajectory(shot, world, 0, 20, 1 / 30);
  assert.ok(count > 4, 'preview samples produced');
  const ball = createBallState({ x: 0, y: 2.1, z: 4 });
  launchBall(ball, shot);
  for (let i = 0; i < 3; i++) stepBall(ball, 1 / 30, world, 0);   // same 3 preview samples
  const px = points[3 * 3], py = points[3 * 3 + 1], pz = points[3 * 3 + 2];
  assert.ok(Math.abs(px - ball.px) < 0.05, 'preview x matches simulation');
  assert.ok(Math.abs(py - ball.py) < 0.05, 'preview y matches simulation');
  assert.ok(Math.abs(pz - ball.pz) < 0.05, 'preview z matches simulation');
});

test('physics: shot distance helper measures rim distance', () => {
  const world = buildHoopWorld({ x: 0, y: 3, z: 0, yaw: 0 });
  const ball = createBallState({ x: 0, y: 2, z: 5 });
  assert.ok(Math.abs(shotDistance(ball, world.rim) - 5) < 1e-9);
});

test('rules: challenge scoring bounds are consistent', () => {
  assert.equal(HOOPS_RULES.challengeSeconds, 60);
  assert.equal(HOOPS_RULES.basketPoints, 2);
  assert.equal(HOOPS_RULES.longPoints, 3);
  assert.ok(HOOPS_RULES.comboMaxBonus >= HOOPS_RULES.comboStepBonus);
  assert.ok(HOOPS_RULES.resolveAfterBuzz > 0);
  assert.ok(HOOPS_RULES.missResetsCombo);
});

test('markers: FrostHoops courts feed both maps with the amber hoops category and filter', () => {
  assert.equal(MARKER_CATEGORIES.hoops.shape, 'hoops');
  assert.equal(MARKER_CATEGORIES.hoops.color.toLowerCase(), '#ffc24d');
  assert.ok(MAP_FILTER_GROUPS.some(g => g.id === 'hoops'));
  setHoopsCourts(() => HOOPS_COURTS.map(c => ({
    id: c.id, courtId: c.id, court: c.court, x: c.x, z: c.z, y: 0, difficulty: c.difficulty,
  })));
  const markers = readHoopsCourts();
  assert.equal(markers.length, 3);
  assert.equal(markers[0].category, 'hoops');
  assert.equal(markers[0].shape, 'hoops');
  assert.match(markers[0].label, /B-01 Survivor Base · FrostHoops/);
  assert.equal(markers[2].sub, 'Basketball court · HARD');
  setHoopsCourts([]);
  assert.equal(readHoopsCourts().length, 0);
});

test('pose: weights blend bones, aim power scales the crouch, reset restores control', () => {
  const names = ['spine', 'chest', 'head', 'upperArm.L', 'upperArm.R', 'foreArm.L', 'foreArm.R',
    'thigh.L', 'thigh.R', 'shin.L', 'shin.R', 'foot.L', 'foot.R'];
  const nodes = new Map(names.map(n => {
    const o = new THREE.Object3D();
    o.name = n.replace(/\./g, '');   // GLTFLoader sanitizes dotted bone names
    return [n, o];
  }));
  const root = new THREE.Object3D();
  for (const o of nodes.values()) root.add(o);
  const pose = createHoopsPose({ THREE, player: { object: root } });
  assert.equal(pose.snapshot().bones, names.length, 'all bones resolve through sanitized names');
  const spine = nodes.get('spine');
  const before = spine.quaternion.clone();
  pose.setWeight('hold', 0);
  pose.update(1.0);
  assert.ok(spine.quaternion.equals(before), 'zero weight writes nothing');
  pose.setWeight('hold', 1);
  pose.update(1.2);
  assert.equal(pose.snapshot().applied, true);
  assert.ok(!spine.quaternion.equals(before));
  const armsUp = nodes.get('upperArm.L').quaternion.angleTo(new THREE.Quaternion());
  assert.ok(armsUp > 0.3, 'arms lift for the hold');
  pose.reset();
  const after = spine.quaternion.clone();
  pose.update(1.4);
  assert.ok(spine.quaternion.equals(after), 'reset stops applying offsets');
});

test('pose: held ball anchor rises with aim power and release', () => {
  const zero = heldBallLocal({}, 0);
  assert.ok(zero.y < 1.4, 'idle hold is chest height');
  const held = heldBallLocal({ hold: 1 }, 0);
  assert.ok(held.y > 0.9 && held.y < 1.4);
  const deepAim = heldBallLocal({ aim: 1 }, 1);
  assert.ok(deepAim.y > held.y, 'deeper aim carries the ball higher');
  const release = heldBallLocal({ release: 1 }, 1);
  assert.ok(release.y > deepAim.y, 'release pose reaches the highest');
  assert.ok(release.z > 0.1, 'ball is in front of the body');
});

test('physics: preview reports the real outcome and draws through the net', () => {
  const world = buildHoopWorld({ x: 0, y: HOOPS_HOOP.rimLocal.y, z: 0, yaw: 0 });
  // EASY make: assisted launch drops through the rim centre.
  const make = assistLaunch({ x: 0, y: 1.7, z: 4, yaw: Math.PI, speed: 8, loft: 0.9 }, world.rim, 0.55);
  const hit = previewTrajectory(make, world, 0, 256, 1 / 60);
  assert.equal(hit.scored, true, 'a real make is predicted as a make');
  assert.ok(hit.scoredIndex > 0 && hit.scoredIndex < hit.count, 'scoring sample is inside the arc');
  const lastY = hit.points[(hit.count - 1) * 3 + 1];
  assert.ok(lastY < world.rim.y - HOOPS_HOOP.netLength * 0.8, 'arc continues down through the net');
  // Wide miss: never scores, arc ends on the floor.
  const miss = assistLaunch({ x: 0, y: 1.7, z: 4, yaw: Math.PI + 0.8, speed: 8, loft: 0.9 }, world.rim, 0.05);
  const away = previewTrajectory(miss, world, 0, 256, 1 / 60);
  assert.equal(away.scored, false, 'a miss is predicted as a miss');
  assert.ok(away.points[(away.count - 1) * 3 + 1] <= HOOPS_BALL.radius + 0.05, 'miss arc ends on the court');
});
