// FrostLaunch — single source of truth for stations, balance, timings, camera,
// FX and audio. Gameplay numbers live here; the runtime modules never hardcode
// tuning values.

export const FROST_COLORS = Object.freeze({
  cyan: 0x38e6ff,
  cyanCss: '#38e6ff',
  valid: 0x52ffd9,
  validCss: '#52ffd9',
  invalid: 0xff4d5e,
  invalidCss: '#ff4d5e',
  path: 0x62f0ff,
  snow: 0xeaf7ff,
});

// Existing stations are retained; regional additions use terrain/scenery-probed
// clearings near access roads, away from courts, parked vehicles and props.
// yaw faces the main approach side (model forward is +Z).
export const FROST_STATIONS = Object.freeze([
  Object.freeze({ id: 'frost-b01', station: 'B-01 Survivor Base', x: -1305, z: 1245, yaw: 1.697 }),
  Object.freeze({ id: 'frost-peaks', station: 'Frozen Peaks', x: -285, z: -1260, yaw: 1.292 }),
  Object.freeze({ id: 'frost-lake', station: 'Frozen Lake', x: 160, z: -225, yaw: 1.326 }),
  Object.freeze({ id: 'frost-roadside', station: 'Roadside Stop', x: 1250, z: 1230, yaw: 0 }),
  Object.freeze({ id: 'frost-forest', station: 'Pine Forest', x: -1320, z: 250, yaw: 0 }),
  Object.freeze({ id: 'frost-military', station: 'Military Zone', x: 1180, z: -1420, yaw: Math.PI }),
  Object.freeze({ id: 'frost-town', station: 'Abandoned Town', x: -20, z: 1265, yaw: 0 }),
]);

export const FROST_BALANCE = Object.freeze({
  minDistance: 100,        // metres
  maxDistance: 600,        // metres
  minFlight: 3.0,          // seconds
  maxFlight: 7.0,          // seconds
  cooldown: 30,            // seconds after landing
  cost: 0,                 // free
  arcBase: 14,             // metres of arc at min distance
  arcPerMetre: 0.055,      // extra arc
  arcMax: 42,
});

export const FROST_LIMITS = Object.freeze({
  worldMargin: 16,         // keep flight and landing inside the world bounds
  stationInteractRange: 3.7,
  standoffDistance: 2.9,   // where LOFI stands for the interaction / approach
  pathClearance: 1.8,      // minimum terrain clearance along the arc
  landingSlopeMax: 0.15,   // max terrain delta per 1 m at the landing site
  landingProbeRadius: 1.25,
  solidClearance: 1.6,
  safeRecoveryRadius: 34,
  safeRecoveryRings: 6,
  pathSamples: 22,
});

export const FROST_TIMING = Object.freeze({
  approach: { maxTime: 5.0, stopDistance: 0.28 },
  boarding: 1.05,
  charging: 1.65,
  chargeRings: 0.15,       // rings start after this fraction
  boardDeployStart: 0.52,  // fraction of charging
  boardDeployEnd: 0.74,
  stanceStart: 0.74,
  launching: 0.45,
  landing: 0.50,
  // Recovery sub-phases as fractions of recovery.total.
  recovery: { stepOff: 0.42, boardRetract: 0.34, controlsAt: 0.86, total: 1.15 },
});

export const FROST_CAMERA = Object.freeze({
  fov: { walk: 55, selection: 58, launch: 64, glide: 58, land: 59 },
  selection: { distance: 11.5, height: 8.2, lookHeight: 1.2, ease: 3.2 },
  launch: { side: 3.2, height: 3.6, back: 4.2, ease: 4.5 },
  chase: { distance: 4.4, height: 2.3, lookAhead: 1.8, ease: 8.0 },
  land: { back: 7.5, height: 3.8, ease: 3.0 },
  restore: { ease: 6.0 },
});

export const FROST_FX = Object.freeze({
  iconHeight: 2.35,
  iconSize: 0.30,
  iconSpin: 0.85,
  iconBob: 0.12,
  glowRadius: 1.85,
  chargeRingRadius: 1.15,
  idleIntensity: 0.18,
  proximityIntensity: 0.62,
  chargeIntensity: 1.35,
  cooldownIntensity: 0.05,
  trailPool: 48,
  snowPool: 40,
  thrusterOffsets: [[-0.42, 0.16, -0.55], [0.42, 0.16, -0.55]],
  stationPointLight: { intensity: 0.9, distance: 8, decay: 2 },
});

export const FROST_ASSET_URLS = Object.freeze({
  launcher: './assets/survival/frostlaunch-launcher.glb?v=2',
  hoverboard: './assets/survival/frostlaunch-hoverboard.glb?v=2',
});

export const FROST_BOARD = Object.freeze({
  // Optimized hoverboard.glb world bounds: 1.344 wide (X) x 0.475 tall (Y) x 1.696 long (Z).
  length: 1.696,
  width: 1.344,
  thickness: 0.475,
  footHeight: 0.445,       // LOFI soles sit just into the deck top
  colliderRadius: 0.85,
  stanceSpread: 0.34,      // feet fore/aft placement reference (metres)
  bankMax: 0.10,
  pitchMax: 0.18,
  riderYaw: Math.PI / 2,  // sideways riding stance; board nose remains +Z
});

export const FROST_LAUNCHER = Object.freeze({
  // Optimized launcher.glb world bounds: 2.2 x 1.21 x 2.174 m.
  radius: 1.42,
  height: 1.25,
  padHeight: 1.21,
});

export const FROST_AUDIO = Object.freeze({
  masterVolume: 0.55,
  storageKey: 'lofiverse.settings.audio',
});

export const FROST_STATES = Object.freeze({
  IDLE: 'IDLE',
  APPROACH: 'APPROACH',
  BOARDING: 'BOARDING',
  SELECTING: 'SELECTING',
  CHARGING: 'CHARGING',
  LAUNCHING: 'LAUNCHING',
  GLIDING: 'GLIDING',
  LANDING: 'LANDING',
  RECOVERY: 'RECOVERY',
  COOLDOWN: 'COOLDOWN',
});

export function stationAt(index) {
  return FROST_STATIONS[index] || null;
}

export function flightTimeFor(distance) {
  const b = FROST_BALANCE;
  const t = (distance - b.minDistance) / Math.max(1, b.maxDistance - b.minDistance);
  return b.minFlight + Math.max(0, Math.min(1, t)) * (b.maxFlight - b.minFlight);
}

export function arcHeightFor(distance) {
  const b = FROST_BALANCE;
  return Math.min(b.arcMax, b.arcBase + Math.max(0, distance) * b.arcPerMetre);
}
