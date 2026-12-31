// FrostHoops physics + scoring. Pure math, no THREE and no DOM, so every rule
// here is deterministically testable (tests/frosthoops.test.js).
//
// The ball is a sphere integrated with a fixed timestep (HOOPS_PHYSICS.fixedStep)
// accumulated from the frame delta, so gameplay is frame-rate independent.
// Colliders are primitives matching the measured baked hoop geometry:
//   - rim: horizontal torus (ring radius + tube radius) with an unobstructed
//     opening: the mouth is never blocked, only the metal ring collides;
//   - backboard: one box side (the front plane) with extent limits;
//   - pole: upright cylinder;
//   - court: horizontal plane with restitution + friction, plus rolling drag.
// Swept collision: each fixed step is divided into sweep samples and the sphere
// is tested after each, so a fast shot cannot tunnel through the rim.

import {
  HOOPS_PHYSICS, HOOPS_BALL, HOOPS_HOOP, HOOPS_LIMITS, HOOPS_SHOT,
} from './hoops-config.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------- world description ----------
// buildHoopWorld(court) -> collider set in WORLD space for one court.
// `rim` is the world-space ring centre; the board/pole follow from the model
// origin (which hoopOriginFor derives from the rim + yaw).
export function buildHoopWorld({ x, y, z, yaw }) {
  const cx = Math.cos(yaw), sz = -Math.sin(yaw);
  // Local +X axis of the hoop model in world space.
  const ax = cx, az = sz;
  const H = HOOPS_HOOP;
  const origin = { x: x - ax * H.rimLocal.x, y: y - H.rimLocal.y, z: z - az * H.rimLocal.x };
  return {
    yaw,
    rim: { x, y, z, radius: H.rimRadius, tube: H.rimTube },
    netTop: { x, y, z, radius: H.rimRadius * 0.94, depth: H.netLength },
    board: {
      nx: ax, nz: az,                    // front-face normal (unit, horizontal)
      x: origin.x + ax * H.board.x,
      z: origin.z + az * H.board.x,
      halfWidth: H.board.halfWidth,
      low: origin.y + H.board.low,
      high: origin.y + H.board.high,
      thickness: H.board.thickness,
    },
    pole: { x: origin.x + ax * H.pole.x, z: origin.z + az * H.pole.x, radius: H.pole.radius, top: origin.y + H.rimLocal.y + 0.4 },
    origin,
  };
}

// ---------- state ----------
export function createBallState({ x, y, z }) {
  return {
    px: x, py: y, pz: z,
    vx: 0, vy: 0, vz: 0,
    spinX: 0, spinY: 0, spinZ: 0,        // visual rotation (radians, accumulated)
    spinVelX: 0, spinVelY: 0, spinVelZ: 0,
    grounded: false,
    restTime: 0,
    bounces: 0,
    // Scoring bookkeeping: the ball must enter the mouth from above and cross
    // the rim plane downward before a basket counts. One basket per flight.
    aboveRim: false,
    upwardEntry: false,
    scored: false,
    scoredAt: -1,
    flightTime: 0,
    inNet: false,
    // Last contact, for audio/FX: 'rim' | 'board' | 'ground' | 'pole' | null
    lastContact: null,
    lastContactSpeed: 0,
    contactFlag: false,                   // set for exactly one step per contact
  };
}

// Launch the ball from a hand position with speed along yaw/loft.
export function launchBall(ball, { x, y, z, yaw, speed, loft, backspin = 2.4 }) {
  ball.px = x; ball.py = y; ball.pz = z;
  ball.vx = Math.sin(yaw) * speed * Math.cos(loft);
  ball.vy = Math.sin(loft) * speed;
  ball.vz = Math.cos(yaw) * speed * Math.cos(loft);
  ball.spinVelX = -backspin;            // backspin around the sideways axis
  ball.spinVelY = 0; ball.spinVelZ = 0;
  ball.grounded = false; ball.restTime = 0; ball.bounces = 0;
  ball.aboveRim = false; ball.upwardEntry = false; ball.scored = false; ball.scoredAt = -1;
  ball.flightTime = 0; ball.inNet = false;
  ball.lastContact = null; ball.contactFlag = false;
}

// ---------- collisions ----------
function rimCollide(ball, rim, dt) {
  // Nearest point on the rim ring (a horizontal circle of `radius` at rim.y).
  const dx = ball.px - rim.x, dz = ball.pz - rim.z;
  let dHoriz = Math.hypot(dx, dz);
  // A ball exactly on the rim axis has no defined nearest angle; any direction
  // gives the same distance (the mouth stays open — the axis itself is empty).
  if (dHoriz < 1e-6) { dHoriz = 1e-6; }
  const ux = dHoriz > 1e-5 ? dx / dHoriz : 1;
  const uz = dHoriz > 1e-5 ? dz / dHoriz : 0;
  const cx = rim.x + ux * rim.radius;
  const cz = rim.z + uz * rim.radius;
  const ox = ball.px - cx, oy = ball.py - rim.y, oz = ball.pz - cz;
  const d = Math.hypot(ox, oy, oz);
  const minD = HOOPS_BALL.radius + rim.tube;
  if (d >= minD || d < 1e-9) return false;
  const nx = ox / d, ny = oy / d, nz = oz / d;
  // Push out of the tube.
  const push = minD - d;
  ball.px += nx * push; ball.py += ny * push; ball.pz += nz * push;
  // Reflect along the contact normal with rim restitution.
  const vn = ball.vx * nx + ball.vy * ny + ball.vz * nz;
  if (vn < 0) {
    const e = HOOPS_BALL.restitutionRim;
    ball.vx -= (1 + e) * vn * nx;
    ball.vy -= (1 + e) * vn * ny;
    ball.vz -= (1 + e) * vn * nz;
    // Tangential scrape dampens spin.
    ball.spinVelX *= 0.7; ball.spinVelZ *= 0.7;
    ball.lastContact = 'rim';
    ball.lastContactSpeed = Math.abs(vn);
    ball.contactFlag = true;
  }
  return true;
}

function boardCollide(ball, board, courtY) {
  // Front-plane box: normal (nx, nz) horizontal, extends halfWidth across,
  // [low, high] vertically. Collide when the sphere crosses the front plane
  // within extents, or is inside the slab.
  const rx = ball.px - board.x, rz = ball.pz - board.z;
  const along = rx * board.nx + rz * board.nz;        // + = in front
  const across = rx * -board.nz + rz * board.nx;      // sideways extent
  if (Math.abs(across) > board.halfWidth + HOOPS_BALL.radius) return false;
  if (ball.py < board.low - HOOPS_BALL.radius || ball.py > board.high + HOOPS_BALL.radius) return false;
  if (ball.py < courtY - 0.05) return false;
  const front = HOOPS_BALL.radius;
  const back = -board.thickness - HOOPS_BALL.radius;
  if (along > back && along < front) {
    const n = along >= 0 ? 1 : -1;
    // Resolve to the nearest face.
    const target = n > 0 ? front : back;
    ball.px += board.nx * (target - along);
    ball.pz += board.nz * (target - along);
    const vn = ball.vx * board.nx + ball.vz * board.nz;
    if (vn * n < 0) {
      const e = HOOPS_BALL.restitutionBoard;
      ball.vx -= (1 + e) * vn * board.nx;
      ball.vz -= (1 + e) * vn * board.nz;
      ball.spinVelY += vn * 0.6;
      ball.lastContact = 'board';
      ball.lastContactSpeed = Math.abs(vn);
      ball.contactFlag = true;
    }
    return true;
  }
  return false;
}

function poleCollide(ball, pole, courtY) {
  if (ball.py > pole.top || ball.py < courtY) return false;
  const dx = ball.px - pole.x, dz = ball.pz - pole.z;
  const d = Math.hypot(dx, dz);
  const minD = pole.radius + HOOPS_BALL.radius;
  if (d >= minD || d < 1e-9) return false;
  const nx = dx / d, nz = dz / d;
  ball.px += nx * (minD - d); ball.pz += nz * (minD - d);
  const vn = ball.vx * nx + ball.vz * nz;
  if (vn < 0) {
    ball.vx -= 1.5 * vn * nx; ball.vz -= 1.5 * vn * nz;
    ball.lastContact = 'pole';
    ball.lastContactSpeed = Math.abs(vn);
    ball.contactFlag = true;
  }
  return true;
}

function groundCollide(ball, courtY) {
  if (ball.py - HOOPS_BALL.radius > courtY) return false;
  const impact = -ball.vy;
  ball.py = courtY + HOOPS_BALL.radius;
  if (ball.vy < 0) {
    // Tiny impacts settle instead of micro-bouncing forever.
    ball.vy = impact < 0.45 ? 0 : impact * HOOPS_BALL.restitutionGround;
    ball.vx *= HOOPS_BALL.groundFriction;
    ball.vz *= HOOPS_BALL.groundFriction;
    ball.spinVelX *= 0.8; ball.spinVelZ *= 0.8;
    ball.bounces++;
    ball.lastContact = 'ground';
    ball.lastContactSpeed = impact;
    ball.contactFlag = true;
  }
  ball.grounded = ball.vy <= 0.25 && Math.abs(ball.vy) < 1.2;
  return true;
}

// ---------- scoring ----------
// One downward crossing of the rim plane through the mouth scores. The ball
// must have been fully above the rim first (prevents upward entry), and each
// flight scores at most once.
function updateScoring(ball, rim, previous) {
  const dHoriz = Math.hypot(ball.px - rim.x, ball.pz - rim.z);
  // Centre above the rim plane while near the mouth is enough "was above"
  // evidence: the downward-crossing test and the swept ring collision do the
  // real work, so a flat but legal arc is not robbed by a strict height gate.
  const fullyAbove = ball.py > rim.y + 0.05 && dHoriz < rim.radius + HOOPS_BALL.radius;
  const crossedPlane = (previous.y - rim.y) * (ball.py - rim.y) <= 0 && previous.y !== ball.py;
  const t = crossedPlane ? (rim.y - previous.y) / (ball.py - previous.y) : 0;
  const crossingDistance = Math.hypot(previous.x + (ball.px-previous.x)*t-rim.x, previous.z + (ball.pz-previous.z)*t-rim.z);
  if (crossedPlane && ball.vy > 0 && crossingDistance < rim.radius) ball.upwardEntry = true;
  if (fullyAbove && !ball.upwardEntry) ball.aboveRim = true;
  // Anything descending through the open mouth scores, including rattled-in
  // shots the rim collision pushed toward the axis. The inner clear radius is
  // the ring centre minus the tube: a genuine descent inside it cannot be
  // interpenetrating the metal because the swept collision would have pushed
  // the ball out first.
  const crossedDown = crossedPlane && previous.y >= rim.y && ball.py < rim.y && crossingDistance < rim.radius - rim.tube;
  if (!ball.scored && ball.aboveRim && !ball.upwardEntry && crossedDown && ball.vy < 0) {
    ball.scored = true;
    ball.scoredAt = ball.flightTime;
  }
  // Inside the net cylinder: extra drag so swishes slow naturally.
  ball.inNet = ball.py < rim.y + 0.05 && ball.py > rim.y - HOOPS_HOOP.netLength
    && dHoriz < rim.radius * 0.94;
}

// ---------- integration ----------
// Advance `ball` by dt seconds against `world` (buildHoopWorld output) with the
// court surface at courtY. Returns nothing; inspect the state for contacts.
export function stepBall(ball, dt, world, courtY) {
  const P = HOOPS_PHYSICS;
  let remaining = Math.min(Math.max(dt, 0), 0.25);
  const h = P.fixedStep;
  ball.contactFlag = false;
  while (remaining > 1e-6) {
    const step = Math.min(h, remaining);
    remaining -= step;
    substep(ball, step, world, courtY);
  }
}

function substep(ball, step, world, courtY) {
  const B = HOOPS_BALL;
  ball.flightTime += step;

  // Swept integration: split the step so fast balls sample the rim several
  // times before moving through it.
  const speed = Math.hypot(ball.vx, ball.vy, ball.vz);
  const sweeps = clamp(Math.ceil(speed * step / (HOOPS_BALL.radius * 0.8)) || 1, 1, HOOPS_PHYSICS.sweepSamples * 4);
  const sdt = step / sweeps;
  for (let s = 0; s < sweeps; s++) {
    const previous = { x: ball.px, y: ball.py, z: ball.pz };
    ball.vy += HOOPS_PHYSICS.gravity * sdt;
    const drag = Math.exp(-B.airDrag * sdt);
    ball.vx *= drag; ball.vy *= drag; ball.vz *= drag;
    ball.px += ball.vx * sdt;
    ball.py += ball.vy * sdt;
    ball.pz += ball.vz * sdt;
    rimCollide(ball, world.rim, sdt);
    boardCollide(ball, world.board, courtY);
    poleCollide(ball, world.pole, courtY);
    groundCollide(ball, courtY);
    updateScoring(ball, world.rim, previous);
    if (ball.inNet) {
      const k = Math.exp(-B.netDrag * sdt);
      ball.vx *= k; ball.vz *= k;
      // The net slows a falling ball without ever reversing it.
      if (ball.vy < -1.4) ball.vy = -1.4 + (ball.vy + 1.4) * 0.45;
    }
  }

  // Rolling/rest handling on the ground.
  if (ball.grounded && Math.abs(ball.py - (courtY + B.radius)) < 0.02) {
    const roll = Math.exp(-B.rollDrag * step);
    ball.vx *= roll; ball.vz *= roll;
    if (ball.vy < 0) ball.vy = 0;
    if (ball.py > courtY + B.radius) ball.py = courtY + B.radius;
    const speed2 = Math.hypot(ball.vx, ball.vz);
    ball.restTime = speed2 < B_REST() ? ball.restTime + step : 0;
  } else {
    ball.restTime = 0;
  }

  // Visual spin follows velocity, damped.
  const decay = Math.exp(-B.spinDecay * step);
  ball.spinVelX *= decay; ball.spinVelY *= decay; ball.spinVelZ *= decay;
  ball.spinX += ball.spinVelX * step;
  ball.spinY += ball.spinVelY * step;
  ball.spinZ += ball.spinVelZ * step;

  // Clamp crazy speeds (fail-safe, never reached in normal play).
  const sp = Math.hypot(ball.vx, ball.vy, ball.vz);
  if (sp > B.maxSpeed) {
    const k = B.maxSpeed / sp;
    ball.vx *= k; ball.vy *= k; ball.vz *= k;
  }
}
const B_REST = () => HOOPS_LIMITS.restSpeed;

// ---------- beginner assist ----------
// Blend a player's launch toward the ballistic solution that drops the ball
// through the rim centre from the same release point. Pure + deterministic;
// the preview runs through the same function, so the arc shown is the arc
// flown. assist >= 0.5 (EASY) fully solves the launch speed — the power drag
// then shapes the arc (loft) while direction stays partially player-controlled.
// Below 0.5 (MEDIUM/HARD) the speed only blends toward the solution, so power
// judgment still decides makes. assist 0 = raw input.
export function assistLaunch(shot, rim, assist) {
  if (!(assist > 0)) return shot;
  const dx = rim.x - shot.x, dz = rim.z - shot.z;
  const d = Math.max(Math.hypot(dx, dz), 0.5);
  const dh = rim.y + 0.02 - shot.y;
  const S = HOOPS_SHOT, g = -HOOPS_PHYSICS.gravity;
  // A ballistic shot through (rim centre) with arrival slope m satisfies
  // tan(m) = 2dh/d - tan(launch). Shallow arrivals graze the front ring, so
  // ease the arc toward at least a 45-degree descent: full assist enforces
  // it, partial assists ease toward it proportionally.
  const tanSteep = 2 * dh / d + 1.0;
  const steepLoft = Math.atan(tanSteep);
  let loft = assist >= 0.5
    ? Math.max(shot.loft, Math.min(steepLoft, S.loftMax))
    : Math.max(shot.loft, shot.loft + (Math.min(steepLoft, S.loftMax) - shot.loft) * Math.min(1, assist * 2));
  const minTan = (dh + 0.25) / d;
  if (Math.tan(loft) < minTan) loft = Math.atan(minTan);   // must clear the rim
  const denom = d * Math.tan(loft) - dh;
  let v = denom > 1e-3 ? Math.sqrt(g * d * d / (2 * Math.cos(loft) * Math.cos(loft) * denom)) : S.speedMax;
  v = clamp(v, S.speedMin, S.speedMax);
  const yaw0 = Math.atan2(dx, dz);
  let dyaw = yaw0 - shot.yaw;
  while (dyaw > Math.PI) dyaw -= Math.PI * 2;
  while (dyaw < -Math.PI) dyaw += Math.PI * 2;
  const full = assist >= 0.5;
  // The ring only leaves a ~0.16 m centre window at 4 m, so direction needs a
  // stronger corrective weight than speed: EASY absorbs a full-drag steering
  // error while HARD stays almost raw. Speed keeps a forgiveness floor on
  // every court — a drag gesture cannot control velocity to the ~2% a make
  // demands — while power still shapes the arc and direction stays the
  // difficulty axis.
  const yawW = Math.min(1, assist * 1.65);
  const speedW = Math.min(1, Math.max(assist, 0.6));
  return {
    ...shot,
    yaw: shot.yaw + dyaw * yawW,
    speed: full ? v : shot.speed + (v - shot.speed) * speedW,
    loft,
  };
}

// ---------- trajectory preview ----------
// Simulates the same integrator forward and returns up to `samples` positions
// (flat array x,y,z triplets) plus the index where the preview stops and the
// simulated outcome. Uses the identical substep path so the preview always
// matches the real shot: collisions with rim/board/pole/ground are live, and
// a scoring descent keeps sampling through the net so the dotted arc visibly
// passes the rim and drops out of the bottom of the net before it ends.
const PREVIEW_BALL = createBallState({ x: 0, y: 0, z: 0 });
export function previewTrajectory({ x, y, z, yaw, speed, loft }, world, courtY, samples = 24, step = 1 / 60) {
  const out = new Float32Array(samples * 3);
  const ball = PREVIEW_BALL;
  launchBall(ball, { x, y, z, yaw, speed, loft });
  let n = 0;
  let scoredAt = -1;
  // Same fixed substep as the live integration, so the preview always matches.
  const sub = HOOPS_PHYSICS.fixedStep;
  const stepsPer = Math.max(1, Math.round(step / sub));
  const netBottom = world.rim.y - HOOPS_HOOP.netLength;
  let landed = false;
  for (let i = 0; i < samples; i++) {
    out[n * 3] = ball.px; out[n * 3 + 1] = ball.py; out[n * 3 + 2] = ball.pz;
    n++;
    for (let k = 0; k < stepsPer; k++) substep(ball, sub, world, courtY);
    if (ball.scored && scoredAt < 0) scoredAt = n;
    // Once a basket is scored, keep drawing down through the net to its bottom.
    if (scoredAt >= 0) {
      if (ball.py <= netBottom + HOOPS_BALL.radius * 0.5) break;
      continue;
    }
    if (landed && ball.py <= courtY + HOOPS_BALL.radius + 0.01) {
      // One final ground-level sample so the line ends on the court.
      if (n < samples) { out[n * 3] = ball.px; out[n * 3 + 1] = ball.py; out[n * 3 + 2] = ball.pz; n++; }
      break;
    }
    if (ball.py <= courtY + HOOPS_BALL.radius + 0.05 && i > 2) landed = true;
  }
  return { points: out, count: n, scored: scoredAt >= 0, scoredIndex: scoredAt };
}

// ---------- recovery rules ----------
// Returns why a ball needs automatic recovery, or null while it is live.
export function recoveryReason(ball, world, courtY) {
  if (ball.scored && ball.py < courtY + HOOPS_BALL.radius + 0.4 && ball.restTime > 0.5) return 'scored-rest';
  if (ball.restTime > 1.2) return 'rest';
  if (ball.flightTime > HOOPS_LIMITS.stuckBallTime) return 'timeout';
  const rimDist = Math.hypot(ball.px - world.rim.x, ball.pz - world.rim.z);
  if (rimDist > HOOPS_LIMITS.escapedBallRadius) return 'escaped';
  if (ball.bounces > HOOPS_LIMITS.maxBounces) return 'bounces';
  if (ball.py < courtY - 3) return 'below-court';
  return null;
}

// True when the ball ended a shot through the mouth. Kept separate from the
// live check so UI code cannot accidentally double-count.
export const isScore = ball => Boolean(ball.scored);

// Shot distance from the release point to the rim (horizontal).
export function shotDistance(ball, rim) {
  return Math.hypot(ball.px - rim.x, ball.pz - rim.z);
}
