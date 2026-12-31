// Phase 04.5B: vehicle definitions.
//
// One entry per vehicle TYPE. Everything the driving system needs is data here,
// so a second vehicle later is a new object plus its own `<type>.glb`, with no
// changes to the controller, camera or interaction code.
//
// All positions are in the model's own space, in metres, with the model's origin
// at the centre of its footprint on the ground (the GLB was baked that way).

import {VEHICLE_PRICES} from '../../player/economy.js';
export const DEFENDER = Object.freeze({
  id: 'defender',
  name: 'Defender',
  // Paid access uses the shared LG catalogue; driving/placement are unchanged.
  free: false,
  price: VEHICLE_PRICES.defender,
  // ?v=2 busts any cached copy of the old, defective build.
  asset: '/assets/survival/defender-vehicle.glb?v=2',

  // --- body ---
  length: 4.60,
  width: 2.20,
  height: 2.66,
  // Enclosed cabin: hide LOFI while driving so nothing can clip roof or glass.
  concealRider: true,
  // Half-extents used for the collision compound, slightly inset from the
  // visual shell so the player can graze a wall without snagging.
  collision: {
    halfWidth: 1.02,
    halfLength: 2.22,
    height: 1.85,
    // Two boxes: the cabin/hood mass and the rear body, leaving a small notch at
    // the sill. Rotation is handled by the controller, not here.
    boxes: [
      { x: 0, z: 1.12, halfW: 1.02, halfD: 1.12, y: 0.26, h: 1.9 },
      { x: 0, z: -1.12, halfW: 1.02, halfD: 1.12, y: 0.26, h: 2.1 },
    ],
  },

  // --- wheels: axle centre and radius MEASURED from the repaired GLB ---
  // The old values (z 0.81 / -0.56, x 0.41) were not the wheels at all: they
  // sat mid-body, which is why the split carved up the chassis instead of the
  // tyres. These are the four real road wheels, each tyre is also its own GLB
  // node with a `_spin` child.
  wheels: Object.freeze({
    radius: 0.519,
    width: 0.458,
    front: Object.freeze({ z: 1.423, x: 0.891 }),
    rear: Object.freeze({ z: -1.031, x: 0.888 }),
    // Spinning is about the wheel's local X axis; steering rotates about Y.
    spinAxis: 'x',
    steerAxis: 'y',
    maxSteerDeg: 32,
  }),

  // The model's own wheel nodes: steering turns the parent, rolling spins the
  // child, so the two transforms can never fight.
  wheelParts: Object.freeze({
    nodes: Object.freeze({ FL: 'wheel_FL', FR: 'wheel_FR', RL: 'wheel_RL', RR: 'wheel_RR' }),
    spinSuffix: '_spin',
    // Rear spin meshes also carry the inboard brake/hub core, which would orbit
    // with the tyre. Keep that core on the wheel carrier (local hub metres).
    staticCore: Object.freeze({ axles: Object.freeze(['RL', 'RR']), inboardX: 0.09, radius: 0.34 }),
  }),

  // --- driver door anchor -------------------------------------------------
  // The repaired GLB has NO separate door part: every door is welded into the
  // rigid body and therefore permanently closed, so no hinge is ever animated.
  // This record only supplies the interaction anchor beside the front door.
  door: Object.freeze({
    part: 'door',
    hinge: Object.freeze([-1.02, 1.66, 1.01]),
    openDeg: 62,
    // Positive Y rotation swings the left-hand door outward (−X side).
    openSign: 1,
    openTime: 0.45,
    closeTime: 0.40,
  }),

  // --- interior: where LOFI sits and where his hands go ---
  seat: Object.freeze({
    // Driver sits on the left (−X). The y is the seat surface height.
    position: Object.freeze([-0.42, 0.72, -0.10]),
    // Facing along the vehicle's forward (+Z).
    facing: 0,
    // Where the body origin must sit so feet reach the pedals without the head
    // reaching the roof. LOFI is 2.00 m tall and cartoon-proportioned, so he is
    // leaned back and dropped instead of being scaled down.
    bodyOffsetY: -0.30,
    leanBackDeg: 6,
    steeringWheel: Object.freeze([-0.21, 0.95, 0.43]),
  }),

  // --- where LOFI stands to enter/exit, relative to the vehicle ---
  entry: Object.freeze({
    // Beside the driver door, on the −X side, level with the front door.
    offset: Object.freeze([-1.9, 0, 0.9]),
    faceVehicle: true,
  }),

  // --- interaction ---
  interaction: Object.freeze({
    enterRange: 3.0,      // metres from the driver door to show the prompt
    exitRange: 2.2,
  }),

  // --- handling: arcade off-road, not a simulation ---
  handling: Object.freeze({
    maxSpeedForward: 110 / 3.6,   // m/s, tuned so top speed reads 110 km/h
    maxSpeedReverse: 25 / 3.6,
    acceleration: 9.5,            // m/s^2 at low speed
    reverseAcceleration: 6.0,
    brakeStrength: 16.0,
    engineBraking: 2.6,
    // Steering. The wheel angle is applied to the front wheels and the yaw rate
    // comes from bicycle geometry (yawRate = speed * tan(steer) / wheelbase), then
    // capped by a lateral-acceleration budget so the vehicle cannot spin at speed.
    steerRate: 3.4,               // rad/s - how fast the wheel turns IN
    steerReturn: 6.5,             // rad/s - how fast it returns to centre
    steerAttack: 0.34,            // seconds of hold before full lock: short taps stay small
    wheelbase: 2.454,             // front-to-rear axle distance, measured from the tyres
    // Above this lateral acceleration the tyres are saturated, so extra steering
    // stops turning the car and starts sliding it instead.
    maxLateralG: 4.6,
    // Lateral grip: how quickly sideways velocity is killed. Higher = less slide.
    gripRoad: 12.5,
    gripSnow: 9.5,
    gripIce: 4.0,
    handbrakeGrip: 2.0,
    // How much of the turn rate turns into sideways slip (0 = none, on rails).
    slipGain: 0.12,
    handbrakeBrake: 7.0,
    // Body attitude.
    bodyRollPerG: 0.055,          // radians of roll per m/s^2 of turn
    maxRoll: 0.10,
    maxPitch: 0.13,
    suspensionStiffness: 9.0,
    groundClearance: 0.02,
  }),

  // --- chase camera ---
  camera: Object.freeze({
    // Normal framing derived from the Defender's 4.60 x 2.20 x 2.66 m dimensions.
    // Close/Wide presets in chase-camera.js scale this boom by 0.80x / 1.35x.
    distance: 10.91,
    minDistance: 5.45,
    maxDistance: 17.45,
    height: 4.73,
    lookHeight: 1.35,
    pitch: 0.16,
    frameScreenY: 0.75,       // keep the whole vehicle in the lower band
    followRate: 6.5,       // position smoothing at rest
    speedFollowGain: 22,   // extra follow so the boom cannot trail at speed
    yawFollowRate: 4.2,    // how fast the camera swings behind the vehicle
    // The boom length is FIXED. Any speed-scaled pull-back shrinks the vehicle on
    // screen, which was the reported "Defender gets tiny at speed" defect.
    speedDistanceGain: 0,
    // Speed is conveyed by a very small field-of-view change instead. The previous
    // 7-degree widening cost ~20% of the vehicle's screen size; 2 degrees costs
    // about 4%, which reads as motion without shrinking the car.
    fovBase: 58,
    fovSpeedGain: 2,
  }),
});

// The rest of the fleet lives in its own module; the registry composes them so
// `typeFor()` and the placement list keep one source of truth.
import { FROST as FROST_BASE, RAIDER, CRUSHER, TITAN, B01_FLEET_PLACEMENTS } from './fleet-config.js';

// Snowmobile-specific rider attachment. Axis check (vehicle-body.js):
// worldPoint(lx, lz) maps +localZ onto the vehicle's FORWARD vector
// (fx = sin(yaw), fz = cos(yaw)) - the nose/ski end. The driver's saddle sits
// rearward over the track, so the pelvis must be pinned at NEGATIVE z, behind
// the fuel tank and handlebar console. Positive z parks Lofi on the tank.
export const FROST = Object.freeze({
  ...FROST_BASE,
  seat: Object.freeze({
    ...FROST_BASE.seat,
    position: Object.freeze([0, 0.72, -0.45]),
  }),
});

export const VEHICLE_TYPES = Object.freeze({
  defender: DEFENDER, frost: FROST, raider: RAIDER, crusher: CRUSHER, titan: TITAN,
});

// One placed instance. `yaw` is radians, +Z forward at 0, matching the world's
// own model-forward convention.
export const VEHICLE_PLACEMENTS = Object.freeze([
  // ---- the five Defenders --------------------------------------------------
  // Every spot was measured against the real terrain, roads and collision
  // shapes (scripts/scan-defender-placements.mjs): flat at all four wheel
  // contacts, 6-11 m off a road or the village lane, with clear space on the
  // driver's side to walk in and drive out. The old B-01 car sat ON the road
  // centreline, so it now parks on the shoulder like the others.
  Object.freeze({
    id: 'defender-b01',
    type: 'defender',
    x: -1225, z: 1225, yaw: 2.074,
    label: 'B-01 Survivor Base',
  }),
  Object.freeze({ id: 'defender-town', type: 'defender', x: -29, z: 1132, yaw: 1.571, label: 'Abandoned Town' }),
  Object.freeze({ id: 'defender-military', type: 'defender', x: 1187, z: -1455, yaw: 1.340, label: 'Military Zone' }),
  Object.freeze({ id: 'defender-roadside', type: 'defender', x: 1251, z: 1206, yaw: 1.571, label: 'Roadside Stop' }),
  Object.freeze({ id: 'defender-village', type: 'defender', x: -862, z: 1166, yaw: -2.205, label: 'Frostwood Village' }),
  // ---- Phase 04.6 fleet: 11 new vehicles ----
  // Placed on clear snow or road shoulder beside each region's road, with room
  // to walk around, open a door and drive away. Every spot was chosen by scanning
  // the real prop/collision data for clearance and a 4-26 m road offset.
  { id: 'frost-b01', type: 'frost', x: -1264, z: 1257, yaw: 1.15, label: 'B-01 Survivor Base' },
  { id: 'frost-village', type: 'frost', x: -966, z: 1146, yaw: 0.62, label: 'Frostwood Village' },
  { id: 'frost-lake', type: 'frost', x: 209, z: -220, yaw: 2.35, label: 'Frozen Lake' },
  { id: 'frost-peaks', type: 'frost', x: -245, z: -1265, yaw: -0.85, label: 'Frozen Peaks' },
  { id: 'raider-town', type: 'raider', x: 40, z: 1136, yaw: 0.30, label: 'Abandoned Town' },
  { id: 'raider-military', type: 'raider', x: 1206, z: -1456, yaw: -0.55, label: 'Military Zone' },
  { id: 'raider-roadside', type: 'raider', x: 1281, z: 1259, yaw: 1.85, label: 'Roadside Stop' },
  { id: 'crusher-town', type: 'crusher', x: 26, z: 1117, yaw: 2.05, label: 'Abandoned Town' },
  // Crusher parks on the flat shoulder 12 m off the road (was 5.3 m away on a
  // 0.24 m cross-slope beside the gas station).
  { id: 'crusher-roadside', type: 'crusher', x: 1245, z: 1228, yaw: 0.785, label: 'Roadside Stop' },
  { id: 'titan-military', type: 'titan', x: 1190, z: -1442, yaw: 1.42, label: 'Military Zone' },
  { id: 'titan-b01', type: 'titan', x: -1214, z: 1220, yaw: 2.074, label: 'B-01 Survivor Base' },
  ...B01_FLEET_PLACEMENTS,
]);

export function typeFor(id) { return VEHICLE_TYPES[id] || null; }
