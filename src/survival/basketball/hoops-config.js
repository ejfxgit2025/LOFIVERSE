// FrostHoops — single source of truth for courts, physics, balance, timings,
// camera, FX and audio tuning. Pure data + pure helpers: no THREE, no DOM.
// The runtime modules never hardcode gameplay numbers.

export const HOOPS_COLORS = Object.freeze({
  ice: 0xbfe9ff,
  iceCss: '#bfe9ff',
  accent: 0x38e6ff,
  accentCss: '#38e6ff',
  valid: 0x52ffd9,
  power: 0xffc24d,
  powerCss: '#ffc24d',
  path: 0x9fe8ff,
  miss: 0xff4d5e,
});

// Exactly three permanent courts. Each site was probed with the streamed
// terrain + placement data (scripts/probe-hoops-sites.mjs): flat ground, no
// roads, props, vehicles, crash sites or FrostLaunch stations within 22 m.
// The hoop yaw faces the court so the shooter stands between hoop and the
// destination's approach side. rimLocal is the measured baked ring centre of
// public/assets/survival/hoops-hoop.glb (see scripts/optimize-basketball.mjs).
export const HOOPS_COURTS = Object.freeze([
  Object.freeze({
    id: 'hoops-b01', court: 'B-01 Survivor Base', difficulty: 'EASY',
    x: -1310, z: 1315, yaw: -0.7524,        // rim overhangs toward the base approach (NE)
    padRadius: 13,                        // terrain ground-pad radius (metres)
    shotMin: 3.0, shotMax: 5.0,             // design shooting band
    threeDistance: 4.2,                     // long-distance threshold
    assist: 0.55,                           // launch blended toward the make solution
    pad: { rx: 8.6, rz: 7.4 },              // painted court extents (half sizes)
  }),
  Object.freeze({
    id: 'hoops-town', court: 'Abandoned Town', difficulty: 'MEDIUM',
    x: -60, z: 1320, yaw: -1.2729,          // rim overhangs toward the town grid (S)
    padRadius: 15,
    shotMin: 4.0, shotMax: 7.0,
    threeDistance: 5.6,
    // Same full-assist path as B-01: shared aiming, preview and drag-release.
    assist: 0.55,
    pad: { rx: 10.2, rz: 8.6 },
  }),
  Object.freeze({
    id: 'hoops-military', court: 'Military Zone', difficulty: 'HARD',
    x: 1060, z: -1450, yaw: 0,              // rim overhangs toward the yard (E)
    padRadius: 17,
    shotMin: 5.0, shotMax: 9.0,
    threeDistance: 6.8,
    // Same full-assist path as B-01: shared aiming, preview and drag-release.
    assist: 0.55,
    pad: { rx: 12.0, rz: 9.6 },
  }),
]);

// Baked geometry of hoops-hoop.glb (origin: XZ-centred, base y=0, forward +Z
// before yaw). The rim ring was measured on the optimized mesh; the colliders
// use exactly these numbers so nothing visible is ever passed through.
export const HOOPS_HOOP = Object.freeze({
  rimLocal: { x: 1.13, y: 2.92, z: 0 },     // ring centre in model space
  rimRadius: 0.35,                          // collider ring radius (visual ~0.30)
  rimTube: 0.04,                            // collider tube radius
  board: {
    // Front face plane (local +X is "in front of" the board, toward the rim).
    x: 0.72, halfWidth: 1.36, low: 3.3, high: 4.9, thickness: 0.12,
  },
  pole: { x: -0.85, radius: 0.22 },         // support pole collider
  netLength: 0.42,
});

// Ball: hoops-ball.glb baked to a 0.30 m sphere.
export const HOOPS_BALL = Object.freeze({
  radius: 0.15,
  restitutionGround: 0.72,
  restitutionRim: 0.45,
  restitutionBoard: 0.55,
  groundFriction: 0.86,       // tangential scale per bounce
  rollDrag: 1.35,             // 1/s exponential damping while rolling
  airDrag: 0.012,             // 1/s exponential damping while flying
  spinDecay: 0.55,            // visual rotation damping
  maxSpeed: 22,
  netDrag: 2.6,               // extra damping while inside the net cylinder
});

export const HOOPS_PHYSICS = Object.freeze({
  gravity: -13.2,             // slightly heavy for crisp arcs at these distances
  fixedStep: 1 / 240,         // frame-rate-independent substepping
  maxSubSteps: 12,
  sweepSamples: 3,            // swept-collision samples per fixed step
});

export const HOOPS_SHOT = Object.freeze({
  releaseHeight: 2.35,        // ball leaves the hands here (jump-shot apex reach)
  releaseAhead: 0.32,         // and this far in front of LOFI's facing
  speedMin: 5.2,
  speedMax: 15.0,
  loftMin: 0.50,              // radians above horizontal at zero drag
  loftMax: 1.18,
  aimYawRange: 0.5,           // ± radians of direction sweep around the hoop line
  minDragPx: 12,              // below this a release is a cancel, not a shot
  holdArmsYaw: 0.16,          // procedural hold pose: elbow spread
});

export const HOOPS_MODES = Object.freeze({
  PRACTICE: 'practice',
  CHALLENGE: 'challenge',
});

export const HOOPS_RULES = Object.freeze({
  challengeSeconds: 60,
  basketPoints: 2,
  longPoints: 3,
  comboStepBonus: 1,           // bonus points added per combo step...
  comboMaxBonus: 5,            // ...bounded at five
  missResetsCombo: true,
  resolveAfterBuzz: 4.0,       // released shots keep flying this long after 0:00
});

// Camera rig. fov in degrees; distances in metres.
export const HOOPS_CAMERA = Object.freeze({
  fov: { walk: 55, menu: 50, aim: 58, flight: 62 },
  aim: { back: 5.0, height: 2.35, lookAhead: 5.2, lookHeight: 2.6, ease: 4.2 },
  menu: { back: 5.4, height: 2.4, ease: 3.4 },
  flight: { back: 5.2, height: 2.6, ease: 3.0, follow: 0.35 }, // follow = lerp to ball
  restore: { ease: 6.0 },
});

export const HOOPS_TIMING = Object.freeze({
  approach: { maxTime: 6.0, stopDistance: 0.3 },
  pickup: 0.7,                // crouch + ball-to-hands blend
  readyToAim: 0.25,
  throwing: 0.42,             // knee bend -> jump -> release at 60%
  releaseAt: 0.6,             // fraction of throwing when the ball leaves
  followThrough: 0.5,         // seconds of landing/follow-through after release
  resultPause: 0.9,           // score/miss banner hold before recovery
  recovery: 0.55,             // ball lerp back to the hands
  celebrate: 1.1,
  reaction: 0.8,
});

export const HOOPS_LIMITS = Object.freeze({
  interactRange: 4.2,         // prompt distance from the court centre
  approachStand: 6.4,         // where LOFI stands relative to the rim
  aimTimeout: 90,             // fail-safe: auto-exit an idle session
  stuckBallTime: 6.0,         // flight failsafe
  restSpeed: 0.55,            // below this on the ground the ball is resting
  escapedBallRadius: 30,      // farther than this from the rim = escaped
  maxBounces: 26,             // excessively bouncing ball is recovered
});

export const HOOPS_AUDIO = Object.freeze({
  masterVolume: 0.55,
  storageKey: 'lofiverse.settings.audio',   // shared with FrostLaunch settings
});

export const HOOPS_STATES = Object.freeze({
  IDLE: 'IDLE',
  APPROACH: 'APPROACH',
  MENU: 'MENU',               // mode selection (PRACTICE / CHALLENGE)
  READY: 'READY',             // holding the ball, waiting for the drag
  AIMING: 'AIMING',
  THROWING: 'THROWING',
  FLIGHT: 'FLIGHT',
  RESULT: 'RESULT',           // banner: score/miss
  RECOVERY: 'RECOVERY',       // ball back to the hands
  FINISHED: 'FINISHED',       // challenge results screen
  EXIT: 'EXIT',               // restoring walk controls
});

export const HOOPS_STORAGE = Object.freeze({
  key: 'lofiverse.hoops.v1',
});

export const HOOPS_FX = Object.freeze({
  scorePool: 42,
  snowPool: 24,
  scoreHeight: 3.4,
});

// The court anchor (court.x, court.z) is the RIM CENTRE in world space.
// Model layout along local +X: pole (-0.85) -> board face (+0.72) -> rim ring
// (+1.13). Local +X maps to (cos yaw, -sin yaw), so the rim overhangs toward
// `hoopSide` and the shooter plays on that side, shooting back toward -X.
// hoopFacing is the rim -> shooter direction (also the model's "toward court").
export function hoopSide(court) {
  return { x: Math.cos(court.yaw), z: -Math.sin(court.yaw) };
}

// Direction from the rim toward the shooting area (unit, horizontal).
export function hoopFacing(court) {
  return hoopSide(court);
}

// Where the hoop GLB root must be placed so the rim ring centre lands exactly
// on the court anchor (court.x, elevation, court.z).
export function hoopOriginFor(court, rimY) {
  const s = hoopSide(court);
  return {
    x: court.x - s.x * HOOPS_HOOP.rimLocal.x,
    y: rimY - HOOPS_HOOP.rimLocal.y,
    z: court.z - s.z * HOOPS_HOOP.rimLocal.x,
  };
}

// Default shooting spot: on the rim->shooter line at `distance` metres.
export function shotSpotFor(court, distance = (court.shotMin + court.shotMax) / 2) {
  const f = hoopFacing(court);
  const d = Math.max(court.shotMin, Math.min(court.shotMax, distance));
  return { x: court.x + f.x * d, z: court.z + f.z * d, yaw: Math.atan2(-f.x, -f.z) };
}

// Shared footprint for the existing scenery clearer. Retains all scenery
// outside each painted court plus a small safety margin around the hoop base.
export function inHoopsFootprint(x, z, margin = 2) {
  return HOOPS_COURTS.some(c => {
    const f = hoopFacing(c), dx = x-c.x, dz = z-c.z;
    const along = dx*f.x + dz*f.z, across = dx*-f.z + dz*f.x;
    return along >= -3-margin && along <= c.pad.rz*2+margin && Math.abs(across) <= c.pad.rx+margin;
  });
}

// Aim mapping. Horizontal drag steers direction inside ±aimYawRange around the
// rim line; vertical drag maps to launch speed + loft. Pure so tests can call it.
export function aimFromDrag(dxPx, dyPx, spanPx, facingYaw) {
  const S = HOOPS_SHOT;
  const len = Math.hypot(dxPx, dyPx);
  const nx = spanPx > 0 ? dxPx / spanPx : 0;
  const ny = spanPx > 0 ? dyPx / spanPx : 0;
  // Screen up (negative dy) increases power; screen right rotates clockwise.
  const power = Math.max(0, Math.min(1, -ny / 0.85));   // full power at 85% of the span
  const steer = Math.max(-1, Math.min(1, nx / 0.55));
  const yaw = facingYaw + steer * S.aimYawRange;
  const speed = S.speedMin + (S.speedMax - S.speedMin) * power;
  const loft = S.loftMax - (S.loftMax - S.loftMin) * power;
  return { yaw, speed, loft, power, steer, drag: len, valid: len >= S.minDragPx && power > 0.02 };
}
