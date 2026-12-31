// Vehicle map silhouettes keyed by the real VEHICLE_TYPES ids.
// Top-down vector paths (64x64) are cached as Path2D once per type, so both
// maps draw crisp icons at any DPR without image requests or per-frame work.
export const VEHICLE_ICON_SPECS = Object.freeze({
  defender: Object.freeze({
    id:'defender', name:'Defender', color:'#df4b34',
    // Boxy off-road SUV: four chunky wheels, bonnet and two glazed windows.
    paths:[
      'M20 7 H44 L47 11 V53 L44 57 H20 L17 53 V11 Z',
      'M9 15 H17 V26 H9 Z',
      'M9 37 H17 V48 H9 Z',
      'M47 15 H55 V26 H47 Z',
      'M47 37 H55 V48 H47 Z',
      'M21 13 H43 V21 H21 Z',
      'M21 43 H43 V51 H21 Z',
    ],
  }),
  frost: Object.freeze({
    id:'frost', name:'Frost', color:'#e45848',
    // Snowmobile: narrow nose, twin front skis and a wide rear track.
    paths:[
      'M28 6 H36 L39 13 V32 L44 35 V56 L40 60 H24 L20 56 V36 L25 33 V13 Z',
      'M14 4 H19 V25 H14 Z',
      'M45 4 H50 V25 H45 Z',
      'M28.5 15 H35.5 V23 H28.5 Z',
      'M25 42 H39 V45 H25 Z',
      'M25 50 H39 V53 H25 Z',
    ],
  }),
  raider: Object.freeze({
    id:'raider', name:'Raider', color:'#63b847',
    // Open-frame off-road buggy: four exposed wheels and an open cockpit.
    paths:[
      'M25 7 H39 L43 15 V48 L39 56 H25 L21 48 V15 Z',
      'M8 11 H20 V25 H8 Z',
      'M44 11 H56 V25 H44 Z',
      'M8 39 H20 V53 H8 Z',
      'M44 39 H56 V53 H44 Z',
      'M26 22 H38 V41 H26 Z',
      'M28 10 H36 V14 H28 Z',
    ],
  }),
  crusher: Object.freeze({
    id:'crusher', name:'Crusher', color:'#f08a2b',
    // Monster truck: four oversized tyres with hubs around a compact cab.
    paths:[
      'M4 19 a8.5 8.5 0 1 0 17 0 a8.5 8.5 0 1 0 -17 0 Z',
      'M4 47 a8.5 8.5 0 1 0 17 0 a8.5 8.5 0 1 0 -17 0 Z',
      'M43 19 a8.5 8.5 0 1 0 17 0 a8.5 8.5 0 1 0 -17 0 Z',
      'M43 47 a8.5 8.5 0 1 0 17 0 a8.5 8.5 0 1 0 -17 0 Z',
      'M9.5 19 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 Z',
      'M9.5 47 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 Z',
      'M48.5 19 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 Z',
      'M48.5 47 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 Z',
      'M25 7 H39 L43 15 V34 L41 39 V56 H23 V39 L21 34 V15 Z',
      'M27 13 H37 V20 H27 Z',
      'M27 44 H37 V50 H27 Z',
    ],
  }),
  titan: Object.freeze({
    id:'titan', name:'Titan', color:'#9db2bd',
    // Heavy tracked vehicle: continuous treads, armoured hull and front gun.
    paths:[
      'M10 6 H23 Q25 6 25 9 V55 Q25 58 23 58 H10 Q8 58 8 55 V9 Q8 6 10 6 Z',
      'M39 6 H52 Q54 6 54 9 V55 Q54 58 52 58 H39 Q37 58 37 55 V9 Q37 6 39 6 Z',
      'M11 16 H22 V21 H11 Z',
      'M11 29 H22 V34 H11 Z',
      'M11 42 H22 V47 H11 Z',
      'M40 16 H51 V21 H40 Z',
      'M40 29 H51 V34 H40 Z',
      'M40 42 H51 V47 H40 Z',
      'M27 12 H37 L39 18 V46 L37 52 H27 L25 46 V18 Z',
      'M30 2 H34 V12 H30 Z',
      'M28 17 H36 V23 H28 Z',
    ],
  }),
});
export const VEHICLE_ICON_IDS = Object.freeze(Object.keys(VEHICLE_ICON_SPECS));
export const vehicleIconSpec = typeId => VEHICLE_ICON_SPECS[typeId] || null;
export const vehicleIconColor = typeId => VEHICLE_ICON_SPECS[typeId]?.color || '#e8b168';

const pathCache = new Map();
function iconPath(typeId) {
  if (pathCache.has(typeId)) return pathCache.get(typeId);
  const spec = VEHICLE_ICON_SPECS[typeId];
  if (!spec) return null;
  const path = typeof Path2D !== 'undefined'
    ? new Path2D(spec.paths.join(' '))
    : null;
  pathCache.set(typeId, path);
  return path;
}

// Draw a cached top-down vehicle silhouette. `size` follows the other map
// marker glyphs (roughly a half-extent). Occupied vehicles get a subtle cyan
// outer edge so the active vehicle remains identifiable under the player arrow.
export function drawVehicleIcon(ctx, typeId, x, y, size, { occupied = false, color } = {}) {
  const spec = VEHICLE_ICON_SPECS[typeId];
  const path = iconPath(typeId);
  if (!spec || !path) return false;
  const scale = (size * 2.5) / 64;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.translate(-32, -32);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (occupied) {
    ctx.strokeStyle = 'rgba(95,215,232,0.95)';
    ctx.lineWidth = 7.5;
    ctx.stroke(path);
  }
  ctx.fillStyle = color || spec.color;
  ctx.fill(path, 'evenodd');
  ctx.strokeStyle = 'rgba(7,13,18,0.88)';
  ctx.lineWidth = 2.4;
  ctx.stroke(path);
  ctx.restore();
  return true;
}

// Inline SVG for the selection card, built from the same cached geometry.
export function vehicleIconMarkup(typeId) {
  const spec = VEHICLE_ICON_SPECS[typeId];
  if (!spec) return '';
  return `<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">`
    + `<path d="${spec.paths.join(' ')}" fill="${spec.color}" fill-rule="evenodd" `
    + `stroke="rgba(7,13,18,0.88)" stroke-width="3" stroke-linejoin="round" `
    + `stroke-linecap="round"/></svg>`;
}
