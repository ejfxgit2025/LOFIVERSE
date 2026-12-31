import {VEHICLE_PRICES} from '../../player/economy.js';
// B-01 additional fleet placements near the crashed airplane (-1192, 1284).
export const B01_FLEET_PLACEMENTS = Object.freeze([
  // Crusher moved clear of the tree at (-1237, 1319): level shoulder 9.8 m
  // from the B-01 road, with 11 m clear all round and an open driver side.
  Object.freeze({ id: 'crusher-b01', type: 'crusher', x: -1243, z: 1291, yaw: 0.408, label: 'B-01 Survivor Base' }),
  Object.freeze({ id: 'raider-b01', type: 'raider', x: -1216, z: 1260, yaw: 2.074, label: 'B-01 Survivor Base' }),
]);

// Phase 04.6: the rest of the fleet.
//
// Each entry is DATA ONLY. The controller, chase camera, collision resolution,
// interaction state machine, LOFI animation system, HUD and map integration are
// shared with the Defender - adding a vehicle means adding a record here.
//
// Dimensions, wheel/ski/track pivots and part names come from the measured,
// optimized GLBs (see scripts/optimize-fleet.mjs and the build report).

// Everything a road vehicle shares; individual types override as needed.
const carCommon = {
  free: false,
  interaction: { enterRange: 3.2, exitRange: 2.4 },
};

export const FROST = Object.freeze({
  ...carCommon,
  id: 'frost', free: true, price: VEHICLE_PRICES.frost, name: 'Frost', label: 'Snowmobile',
  asset: '/assets/survival/frost-vehicle-mid.glb',
  farAsset: '/assets/survival/frost-vehicle-far.glb',
  length: 3.10, width: 1.57, height: 1.49,
  // Ridden astride, not sat in: the mount animation differs.
  mount: 'straddle',
  collision: Object.freeze({
    halfWidth: 0.72, halfLength: 1.50, height: 1.30,
    boxes: Object.freeze([
      Object.freeze({ x: 0, z: 0.45, halfW: 0.72, halfD: 0.95, y: 0.12, h: 0.95 }),
      Object.freeze({ x: 0, z: -0.85, halfW: 0.62, halfD: 0.70, y: 0.12, h: 1.05 }),
    ]),
  }),
  // Skis at the front steer; the rear track is static (merged into the body).
  wheels: Object.freeze({
    radius: 0.30, width: 0.36,
    front: Object.freeze({ z: 0.775, x: 0.455 }),
    rear: Object.freeze({ z: -0.651, x: 0 }),
    spinAxis: 'x', steerAxis: 'y', maxSteerDeg: 26,
  }),
  tracks: Object.freeze({ rear: Object.freeze(['track']), differential: false, static: true }),
  skis: Object.freeze(['ski_L', 'ski_R']),
  door: null,
  seat: Object.freeze({ position: Object.freeze([0, 0.82, -0.30]), facing: 0,
    bodyOffsetY: -0.26, leanBackDeg: 4, steeringWheel: Object.freeze([0, 1.02, 0.52]) }),
  entry: Object.freeze({ offset: Object.freeze([-1.35, 0, -0.10]), faceVehicle: true }),
  handling: Object.freeze({
    maxSpeedForward: 125 / 3.6, maxSpeedReverse: 22 / 3.6,
    acceleration: 11.5, reverseAcceleration: 6.5, brakeStrength: 15,
    engineBraking: 2.2,
    steerRate: 3.8, steerReturn: 7.0, steerAttack: 0.30,
    wheelbase: 1.43, maxLateralG: 5.0,
    // Excellent snow traction; it should not slide on ice either.
    gripRoad: 11.0, gripSnow: 12.5, gripIce: 7.0, handbrakeGrip: 3.0, slipGain: 0.09,
    handbrakeBrake: 6.0,
    bodyRollPerG: 0.05, maxRoll: 0.14, maxPitch: 0.12,
    suspensionStiffness: 12.0, groundClearance: 0.02,
  }),
  // Normal framing derived from the Frost's 3.10 x 1.57 x 1.49 m dimensions.
  camera: Object.freeze({ distance: 6.11, minDistance: 3.05, maxDistance: 9.77,
    height: 2.97, lookHeight: 1.0, pitch: 0.16, frameScreenY: 0.75, followRate: 6.5,
    speedFollowGain: 22, yawFollowRate: 4.2, speedDistanceGain: 0,
    fovBase: 58, fovSpeedGain: 2 }),
  // A snowmobile must not be ridden out onto open water.
  avoidWater: true,
});

export const RAIDER = Object.freeze({
  ...carCommon,
  id: 'raider', price: VEHICLE_PRICES.raider, name: 'Raider', label: 'Off-road buggy',
  asset: '/assets/survival/raider-vehicle-mid.glb',
  farAsset: '/assets/survival/raider-vehicle-far.glb',
  length: 4.20, width: 2.51, height: 2.50,
  mount: 'door',
  collision: Object.freeze({
    halfWidth: 1.19, halfLength: 2.08, height: 1.87,
    boxes: Object.freeze([
      Object.freeze({ x: 0, z: 0.61, halfW: 1.19, halfD: 1.07, y: 0.23, h: 1.57 }),
      Object.freeze({ x: 0, z: -1.05, halfW: 1.19, halfD: 1.00, y: 0.23, h: 1.75 }),
    ]),
  }),
  // Measured from the rebuilt GLB: four real 0.48 m tyres on their own hubs
  // (pivot = hub centre), front axle z +1.35, rear z -1.38, rim centre x 1.005.
  // radius drives the spin rate and the four contact points drive grounding.
  wheels: Object.freeze({ radius: 0.48, width: 0.54,
    front: Object.freeze({ z: 1.35, x: 1.005 }),
    rear: Object.freeze({ z: -1.38, x: 1.005 }),
    spinAxis: 'x', steerAxis: 'y', maxSteerDeg: 32 }),
  // An open buggy has no door to swing: LOFI climbs over the side.
  door: null,
  // seat.position[1] + bodyOffsetY puts his feet-origin 0.82 m up, so the posed
  // seat contact lands on the measured pan (~1.10 m) and the upright seated
  // pose clears the dash and roll hoop; riderScale 0.5 seats him inside the
  // 4.2 m cockpit with no head/torso clipping (verified against the mesh).
  seat: Object.freeze({ position: Object.freeze([-0.35, 1.10, 0.09]), facing: 0,
    bodyOffsetY: -0.28, riderScale: 0.5, leanBackDeg: 6,
    steeringWheel: Object.freeze([-0.35, 1.38, 0.64]) }),
  entry: Object.freeze({ offset: Object.freeze([-1.93, 0, 0.12]), faceVehicle: true }),
  handling: Object.freeze({
    maxSpeedForward: 145 / 3.6, maxSpeedReverse: 30 / 3.6,
    acceleration: 13.0, reverseAcceleration: 7.5, brakeStrength: 17,
    engineBraking: 2.8,
    steerRate: 4.2, steerReturn: 8.0, steerAttack: 0.24,
    wheelbase: 2.73, maxLateralG: 4.2,
    gripRoad: 11.5, gripSnow: 8.5, gripIce: 3.6, handbrakeGrip: 2.0, slipGain: 0.16,
    handbrakeBrake: 7.0,
    bodyRollPerG: 0.06, maxRoll: 0.12, maxPitch: 0.13,
    suspensionStiffness: 10.0, groundClearance: 0.02,
  }),
  // Normal framing derived from the Raider's 4.20 x 2.51 x 2.50 m dimensions.
  camera: Object.freeze({ distance: 10.25, minDistance: 5.13, maxDistance: 16.4,
    height: 4.53, lookHeight: 1.34, pitch: 0.16, frameScreenY: 0.75, followRate: 6.8,
    speedFollowGain: 24, yawFollowRate: 4.6, speedDistanceGain: 0,
    fovBase: 58, fovSpeedGain: 2 }),
});

export const CRUSHER = Object.freeze({
  ...carCommon,
  id: 'crusher', price: VEHICLE_PRICES.crusher, name: 'Crusher', label: 'Monster truck',
  asset: '/assets/survival/crusher-vehicle-mid.glb',
  farAsset: '/assets/survival/crusher-vehicle-far.glb',
  length: 4.80, width: 3.26, height: 3.22,
  mount: 'climb',
  concealRider: true,          // enclosed cab
  collision: Object.freeze({
    halfWidth: 1.58, halfLength: 2.34, height: 3.10,
    boxes: Object.freeze([
      Object.freeze({ x: 0, z: 0.76, halfW: 1.58, halfD: 1.50, y: 0.30, h: 2.65 }),
      Object.freeze({ x: 0, z: -1.25, halfW: 1.58, halfD: 1.10, y: 0.30, h: 2.85 }),
    ]),
  }),
  // Huge wheels define the silhouette and the clearance. Centres and radius are
  // measured from the repaired GLB; `corners` keeps the source's slight left /
  // right asymmetry for four-wheel ground contact while front/rear remain the
  // axle averages used by the bicycle steering model.
  wheels: Object.freeze({ radius: 0.712, width: 0.775,
    front: Object.freeze({ z: 1.3615, x: 1.2375 }),
    rear: Object.freeze({ z: -1.3415, x: 1.1843 }),
    corners: Object.freeze({
      FL: Object.freeze({ x: -1.2375, z: 1.343 }),
      FR: Object.freeze({ x: 1.2375, z: 1.380 }),
      RL: Object.freeze({ x: -1.2185, z: -1.312 }),
      RR: Object.freeze({ x: 1.1500, z: -1.371 }),
    }),
    spinAxis: 'x', steerAxis: 'y', maxSteerDeg: 28 }),
  wheelParts: Object.freeze({
    nodes: Object.freeze({ FL: 'wheel_FL', FR: 'wheel_FR', RL: 'wheel_RL', RR: 'wheel_RR' }),
    spinSuffix: '_spin',
  }),
  door: null,
  seat: Object.freeze({ position: Object.freeze([-0.55, 1.72, -0.20]), facing: 0,
    bodyOffsetY: -0.30, leanBackDeg: 8, steeringWheel: Object.freeze([-0.55, 2.0, 0.40]) }),
  entry: Object.freeze({ offset: Object.freeze([-2.45, 0, -0.10]), faceVehicle: true }),
  handling: Object.freeze({
    maxSpeedForward: 95 / 3.6, maxSpeedReverse: 20 / 3.6,
    acceleration: 7.5, reverseAcceleration: 5.0, brakeStrength: 12,
    engineBraking: 2.4,
    steerRate: 2.8, steerReturn: 5.5, steerAttack: 0.40,
    wheelbase: 2.703, maxLateralG: 3.0,
    gripRoad: 10.0, gripSnow: 8.0, gripIce: 3.4, handbrakeGrip: 2.2, slipGain: 0.12,
    handbrakeBrake: 5.0,
    // Heavy body: it leans into turns but must not wobble.
    bodyRollPerG: 0.045, maxRoll: 0.10, maxPitch: 0.10,
    suspensionStiffness: 14.0, groundClearance: 0.24,
  }),
  // Normal framing derived from the Crusher's 4.80 x 3.26 x 3.22 m dimensions.
  camera: Object.freeze({ distance: 13.2, minDistance: 6.6, maxDistance: 21.12,
    height: 5.4, lookHeight: 1.6, pitch: 0.17, frameScreenY: 0.75, followRate: 6.0,
    speedFollowGain: 20, yawFollowRate: 3.8, speedDistanceGain: 0,
    fovBase: 58, fovSpeedGain: 2 }),
});

export const TITAN = Object.freeze({
  ...carCommon,
  id: 'titan', price: VEHICLE_PRICES.titan, name: 'Titan', label: 'Tracked expedition',
  asset: '/assets/survival/titan-vehicle-mid.glb',
  farAsset: '/assets/survival/titan-vehicle-far.glb',
  length: 5.60, width: 3.33, height: 3.71,
  mount: 'climb',
  concealRider: true,          // enclosed cab
  collision: Object.freeze({
    halfWidth: 1.60, halfLength: 2.70, height: 2.60,
    boxes: Object.freeze([
      Object.freeze({ x: 0, z: 0.70, halfW: 1.60, halfD: 1.40, y: 0.60, h: 2.20 }),
      Object.freeze({ x: 0, z: -1.30, halfW: 1.60, halfD: 1.30, y: 0.60, h: 2.40 }),
    ]),
  }),
  wheels: Object.freeze({ radius: 0.52, width: 0.70,
    front: Object.freeze({ z: 1.20, x: 0.966 }),
    rear: Object.freeze({ z: -1.20, x: 0.966 }),
    spinAxis: 'x', steerAxis: 'y', maxSteerDeg: 24 }),
  // Continuous tracks per side: the hull steers as a whole and both tracks stay
  // completely static, matching the approved Frost snowmobile track fix.
  tracks: Object.freeze({ rear: Object.freeze(['track_L', 'track_R']), differential: false, static: true }),
  door: null,
  seat: Object.freeze({ position: Object.freeze([-0.60, 1.90, 0.10]), facing: 0,
    bodyOffsetY: -0.30, leanBackDeg: 8, steeringWheel: Object.freeze([-0.60, 2.2, 0.70]) }),
  entry: Object.freeze({ offset: Object.freeze([-2.60, 0, 0.30]), faceVehicle: true }),
  handling: Object.freeze({
    maxSpeedForward: 70 / 3.6, maxSpeedReverse: 18 / 3.6,
    acceleration: 5.2, reverseAcceleration: 3.6, brakeStrength: 9,
    engineBraking: 2.0,
    steerRate: 2.2, steerReturn: 4.5, steerAttack: 0.50,
    wheelbase: 2.60, maxLateralG: 2.4,
    // Tracks bite hard everywhere: almost no slide on any surface.
    gripRoad: 13.0, gripSnow: 13.0, gripIce: 9.0, handbrakeGrip: 5.0, slipGain: 0.05,
    handbrakeBrake: 4.0,
    bodyRollPerG: 0.03, maxRoll: 0.07, maxPitch: 0.08,
    suspensionStiffness: 18.0, groundClearance: 0.02,
  }),
  // Normal framing derived from the Titan's 5.60 x 3.33 x 3.71 m dimensions.
  camera: Object.freeze({ distance: 15.21, minDistance: 7.61, maxDistance: 24.34,
    height: 5.97, lookHeight: 1.9, pitch: 0.18, frameScreenY: 0.75, followRate: 5.6,
    speedFollowGain: 18, yawFollowRate: 3.4, speedDistanceGain: 0,
    fovBase: 58, fovSpeedGain: 1.5 }),
  // Phase 04.5 — Titan-exclusive premium arcade shooting.
  shooting: Object.freeze({
    enabled: true,
    cooldown: 0.28,                       // seconds between shots (configurable)
    muzzle: Object.freeze([0, 2.42, 2.30]), // local to the Titan hull, at the nose
    aim: Object.freeze({
      pitch: 0.02,                        // neutral camera pitch (rad, + looks down)
      minPitch: -0.62, maxPitch: 0.80,
      range: 170,                         // crosshair ground probe reach (m)
      recoilPitch: 0.030, recoilYaw: 0.016,
      // Independent screen-space reticle moved by mouse / touch drag.
      reticle: Object.freeze({
        mouseSensitivity: 0.0016,         // screen fraction per CSS pixel
        touchSensitivity: 0.0022,
        minX: 0.045, maxX: 0.955,
        minY: 0.090, maxY: 0.910,
      }),
    }),
    // Smooth virtual turret: the muzzle orbits a pivot and eases toward the aim ray.
    turret: Object.freeze({
      pivot: Object.freeze([0, 2.12, 0.70]),
      turnRate: 12,
      maxTurnRate: 6.5,
      maxPitchUp: 0.95,
      maxPitchDown: 0.42,
    }),
    projectile: Object.freeze({
      asset: '/assets/survival/titan-projectile.glb', // imported bullet.glb
      scale: 0.42,                        // uniform scale, original proportions kept
      speed: 120,                         // m/s
      lifetime: 1.7,                      // seconds before auto-recycle
      gravity: 4.5,                       // m/s² gentle arcade arc
      radius: 0.35,                       // collision probe radius
      poolSize: 8,
    }),
    fx: Object.freeze({
      // Visual density only; cooldown, speed and collisions never change.
      densities: Object.freeze({ low: 0.42, medium: 0.72, high: 1 }),
    }),
  }),
});
