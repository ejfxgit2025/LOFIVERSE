// FrostHoops court surfaces, drawn in code.
//
// The supplied "Court surface.glb" turned out to be a debris scatter (a failed
// generation: its baked colour map and geometry are random rubble chunks, not a
// court), so a shared procedural surface keeps the courts readable while
// preserving the icy-blue LOFIVERSE identity. One canvas texture per court is
// drawn once at prepare time; the pad geometry is a single flat plane per court
// sitting on the terrain ground pad registered by regional-content.
import { HOOPS_COURTS, hoopFacing } from './hoops-config.js';

const LINE = 'rgba(238, 247, 255, 0.92)';
const KEY_LINE = 'rgba(191, 233, 255, 0.85)';

// Draw one court's markings. `court.pad` gives half extents in metres; the rim
// (hoop) sits at the bottom-centre of the canvas.
export function drawCourtTexture(court, { canvas = null, scale = 64 } = {}) {
  const rx = court.pad.rx, rz = court.pad.rz;
  const w = Math.ceil(rx * 2 * scale), h = Math.ceil(rz * 2 * scale);
  const cv = canvas || document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  // Cleared-ice asphalt with a faint noise so it does not read as flat UI.
  const base = g.createLinearGradient(0, h, 0, 0);
  base.addColorStop(0, '#4d6d84');
  base.addColorStop(1, '#5d7f96');
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  let seed = 7;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(255,255,255,${0.02 + rand() * 0.04})`;
    const r = 6 + rand() * 30;
    g.beginPath();
    g.arc(rand() * w, rand() * h, r, 0, Math.PI * 2);
    g.fill();
  }
  // metres -> pixels; hoop at (w/2, h). +y up the canvas = away from the hoop.
  const px = m => m * scale;
  g.strokeStyle = LINE;
  g.lineWidth = Math.max(2, scale * 0.07);
  // Outer boundary (with a margin from the pad edge).
  const mx = px(0.7), my = px(0.7);
  g.strokeRect(mx, my, w - mx * 2, h - px(1.4) - my);
  // The key: 2.6 m wide, 4.2 m deep from the baseline under the rim.
  const keyW = px(2.6), keyD = px(4.2);
  g.strokeStyle = KEY_LINE;
  g.strokeRect(w / 2 - keyW / 2, h - px(1.4) - keyD, keyW, keyD);
  // Free-throw circle on top of the key.
  g.beginPath();
  g.arc(w / 2, h - px(1.4) - keyD, px(1.35), 0, Math.PI * 2);
  g.stroke();
  // Three-point arc at the court's long-distance threshold, joined to the sides.
  g.strokeStyle = LINE;
  g.beginPath();
  const r3 = px(court.threeDistance);
  const cy = h - px(1.0);
  g.arc(w / 2, cy, r3, Math.PI, Math.PI * 2, false);
  g.stroke();
  // Restricted arc under the rim.
  g.strokeStyle = KEY_LINE;
  g.beginPath();
  g.arc(w / 2, cy, px(0.8), 0, Math.PI, true);
  g.stroke();
  // Shot-range tick marks along the centre line.
  g.strokeStyle = 'rgba(238, 247, 255, 0.5)';
  for (const d of [court.shotMin, court.shotMax]) {
    const y = h - px(1.0) - px(d);
    g.beginPath();
    g.moveTo(w / 2 - px(0.5), y);
    g.lineTo(w / 2 + px(0.5), y);
    g.stroke();
  }
  // Court wordmark near the far edge.
  g.fillStyle = 'rgba(238, 247, 255, 0.55)';
  g.font = `600 ${Math.max(12, scale * 0.42)}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.fillText('FROSTHOOPS', w / 2, my + scale * 0.7);
  return cv;
}

// Build the three court surface meshes (one plane each, shared material code).
// heights: { [courtId]: groundY } resolved from terrain by the system.
export function buildCourtMeshes(THREE, heights) {
  const group = new THREE.Group();
  group.name = 'hoops-courts';
  const meshes = [];
  for (const court of HOOPS_COURTS) {
    const canvas = drawCourtTexture(court);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const rx = court.pad.rx, rz = court.pad.rz;
    const geometry = new THREE.PlaneGeometry(rx * 2, rz * 2);
    geometry.rotateX(-Math.PI / 2);   // lie flat; canvas bottom (the hoop side) faces local +Z
    const material = new THREE.MeshStandardMaterial({
      map: texture, roughness: 0.82, metalness: 0.04,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `hoops-court-${court.id}`;
    // Point the canvas hoop side toward the rim: shooter->rim = -facing.
    const f = hoopFacing(court);
    mesh.rotation.y = Math.atan2(-f.x, -f.z);
    const y = heights[court.id] ?? 0;
    // Court centre sits pad.rz metres from the rim along the facing line.
    mesh.position.set(court.x + f.x * rz, y + 0.045, court.z + f.z * rz);
    group.add(mesh);
    meshes.push({ court, mesh, geometry, material, texture });
  }
  return { group, meshes };
}

// Snow skirt: a soft white ring around each pad so the court meets the terrain
// without a hard seam. Shared geometry, per-court scale.
export function buildCourtSkirts(THREE, heights) {
  const group = new THREE.Group();
  group.name = 'hoops-skirts';
  const parts = [];
  const geometry = new THREE.RingGeometry(0.86, 1.06, 48);
  const material = new THREE.MeshBasicMaterial({
    color: 0xeef7ff, transparent: true, opacity: 0.34, depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (const court of HOOPS_COURTS) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `hoops-skirt-${court.id}`;
    mesh.rotation.x = -Math.PI / 2;
    const f = hoopFacing(court);
    const rz = court.pad.rz;
    const cx = court.x + f.x * rz, cz = court.z + f.z * rz;
    mesh.position.set(cx, (heights[court.id] ?? 0) + 0.03, cz);
    mesh.scale.set(court.pad.rx + 1.6, court.pad.rz + 1.6, 1);
    group.add(mesh);
    parts.push({ court, mesh });
  }
  return { group, parts, geometry, material };
}
