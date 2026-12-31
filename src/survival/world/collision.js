// Phase 04.3 World Collision: lightweight collision shapes for every solid
// asset in the streamed world.
//
// Design:
//  - Shapes are derived from the SAME asset dimensions the renderer uses
//    (WORLD_MANIFEST), so a collider always matches what the player sees.
//  - Three cheap primitives only: upright box, upright cylinder, and a raised
//    standable platform (bridge decks, docks, airframe wings).
//  - Nothing is built per frame. A chunk's shapes are created once when the
//    chunk streams in and dropped when it unloads.
//  - Queries are radius-limited against a per-chunk index, so a frame touches
//    only the handful of shapes near LOFI.

import { WORLD_MANIFEST } from './manifest.js';
import { BRIDGE_GEOMETRY, bridgeDeckAt } from './layout.js';
import { heightAt } from './terrain.js';
import { LAKE_WATER_LEVEL } from './lake.js';

const DIMS=Object.fromEntries(Object.entries(WORLD_MANIFEST.assets)
  .map(([k,a])=>[k,a.dimensions]));

// How each asset behaves as an obstacle.
//   box      - square footprint, blocks movement, not standable on top
//   cylinder - round footprint (trees, rocks, posts)
//   plat     - flat-topped and STANDABLE: the player can walk on it
//   thin     - narrow but still solid (fences, barricades, signs, barrels)
// `pad` tunes the collision radius against the rendered silhouette so the
// player can still approach closely without an oversized invisible wall.
const PROFILE={
  // Most prop GLBs are modelled off-centre from their placement origin, so a
  // collider built at (p.x,p.z) sits beside the visible mesh. `off` is the mesh
  // centre relative to the origin, measured from the decoded vertex data of each
  // shipped mid-LOD GLB and converted to world metres. Without it houses were
  // missed by ~2.5 m and radio towers by ~6.9 m. Tree instances are the
  // exception: their GLBs are centred on the placement origin, so their `off`
  // is zero (see shapesForTree).
  //   off:[x,z]  solid kind  pad
  house:         { kind:'box',      pad:0.94, off:[-2.47, 0.00] },
  houseRed:      { kind:'box',      pad:0.94, off:[-2.71, 0.00] },
  houseBlue:     { kind:'box',      pad:0.94, off:[-0.72, 0.00] },
  cabin:         { kind:'box',      pad:0.92, off:[-1.56, 0.00] },
  survivalBunker:{ kind:'box',      pad:0.94, off:[-1.20, 0.00] },
  militaryBunker:{ kind:'box',      pad:0.94, off:[-2.73, 0.00] },
  gas:           { kind:'box',      pad:0.92, off:[ 0.00, 0.00] },
  wall:          { kind:'box',      pad:0.96, off:[-0.70, 0.00] },
  truck:         { kind:'box',      pad:0.92, off:[-0.73, 0.00] },
  watchtower:    { kind:'box',      pad:0.90, off:[-2.37, 0.00] },
  radio:         { kind:'box',      pad:0.90, off:[-6.91, 0.00] },
  streetlight:   { kind:'cylinder', pad:0.45, off:[-0.21, 0.00] },
  flag:          { kind:'cylinder', pad:0.50, off:[ 0.60, 0.00] },
  sign:          { kind:'box',      pad:0.92, off:[-0.65, 0.00] },
  // Ballboard GLB is pivot-centred on its post, so the collider needs no off.
  ballboard:     { kind:'cylinder', pad:0.50, off:[ 0.00, 0.00] },
  barrel:        { kind:'cylinder', pad:0.90, off:[-0.27,-0.11] },
  fence:         { kind:'box',      pad:0.94, off:[-0.33, 0.00] },
  barricade:     { kind:'box',      pad:0.94, off:[-0.62,-0.33] },
  crystal:       { kind:'cylinder', pad:0.88, off:[-1.10, 0.13] },
  // Trunk radius: a conifer's canopy is ~1.8 m wide but its trunk is ~0.45 m, so
  // the trunk takes a fraction of the narrow horizontal axis. Sized from the
  // visible trunk, not the bounding box, or the player is walled out metres early.
  tree:          { kind:'cylinder', pad:0.26, trunk:true, off:[0,0] },
  oak:           { kind:'cylinder', pad:0.24, trunk:true, off:[0,0] },
  deadTree:      { kind:'cylinder', pad:0.24, trunk:true, off:[0,0] },
  boulder:       { kind:'cylinder', pad:0.92, off:[-1.92, 0.00] },
  fallen:        { kind:'box',      pad:0.90, off:[-3.13, 0.00] },
  cliff:         { kind:'cylinder', pad:0.88, off:[ 0.63, 0.00] },
  // Bridge props are centred on their placement origin. Runtime uses
  // shapesForBridge() for the sloped deck railings and posts; this platform
  // entry is retained for direct shapeForProp() inspection.
  bridge:        { kind:'plat',     pad:1.00, off:[ 0.00, 0.00] },
  crashedAirplane:{ kind:'plane',   pad:1.00, off:[ 0.00, 0.00] },
};
// Height a player can step onto without jumping (low wings, dock decks).
export const STEP_HEIGHT=0.55;
// A rotated box's corners extend beyond either individual half-axis. Broad
// phase must enclose the diagonal or narrow-phase never sees corner contacts.
export const solidQueryRadius=shape=>shape.r??Math.hypot(shape.halfW||0,shape.halfD||0);

/**
 * Build the collision shapes for one placed prop.
 * Returns null for assets that are decorative or too small to matter.
 */
export function shapeForProp(p, surfaceY) {
  const dims=DIMS[p.id];
  const profile=PROFILE[p.id];
  if(!dims||!profile) return null;
  const s=p.scale??1;
  const sx=p.scaleX??s, sy=p.scaleY??s, sz=p.scaleZ??s;
  const y=Number.isFinite(p.y)?p.y:(surfaceY?surfaceY(p.x,p.z):0);
  const yaw=p.yaw||0;
  // The visible mesh is off-centre from the placement origin, so the collider is
  // shifted to the mesh centre. The offset is authored in the asset's own frame,
  // so rotate it by the placement yaw to reach world space.
  const ox=(profile.off?.[0]||0)*sx, oz=(profile.off?.[1]||0)*sz;
  const cs=Math.cos(yaw), sn=Math.sin(yaw);
  const cx=p.x + ox*cs + oz*sn;
  const cz=p.z - ox*sn + oz*cs;
  const halfW=Math.max(dims.x,0.2)*sx*0.5*profile.pad;
  const halfD=Math.max(dims.z,0.2)*sz*0.5*profile.pad;
  const height=Math.max(dims.y*sy,0.25);
  const base={ id:`${p.id}:${p.x.toFixed(1)}:${p.z.toFixed(1)}`, asset:p.id,
    x:cx, z:cz, y, h:height, kind:profile.kind, yaw };
  if(profile.kind==='cylinder') {
    // Use the narrow horizontal axis: tall thin posts and tree trunks are not as
    // wide as the broad axis of their bounding box.
    const narrow=Math.min(dims.x,dims.z)*s*0.5;
    const r=profile.trunk?Math.max(0.35,narrow*profile.pad):Math.max(0.25,narrow*profile.pad);
    return { ...base, r };
  }
  if(profile.kind==='plat') return { ...base, halfW, halfD, standable:true };
  return { ...base, halfW, halfD };
}

/**
 * Solid side railings and support posts for a wooden bridge, following the
 * shared BRIDGE_GEOMETRY proportions and the actual sloped deck profile. One
 * segment per 2 m of span keeps every collider grounded on the arch (no gap
 * under a railing and no floating box over a lower deck section). The central
 * passage stays completely clear: nothing spans the deck between the two
 * railings, so LOFI and every vehicle can cross in either direction.
 */
export function shapesForBridge(p, surfaceY) {
  const G=BRIDGE_GEOMETRY;
  const baseY=Number.isFinite(p.y)?p.y:(surfaceY?surfaceY(p.x,p.z):0);
  const yaw=p.yaw||0;
  const cs=Math.cos(yaw), sn=Math.sin(yaw);
  const k=(p.scaleX??G.widthScale)/G.widthScale;
  const halfSpan=12;
  const baseId=`bridge:${p.x.toFixed(1)}:${p.z.toFixed(1)}`;
  const place=(localX,localZ)=>({ x:p.x + localX*cs + localZ*sn, z:p.z - localX*sn + localZ*cs });
  const out=[];
  const thickness=G.railThickness*k;
  const railCenter=(G.railInner+thickness*0.5)*k;
  const railHeight=G.railHeight*k;
  const segment=G.segmentLength;
  for(const side of [-1,1]) {
    let index=0;
    for(let s0=-halfSpan; s0<halfSpan-1e-6; s0+=segment, index++) {
      const s1=Math.min(halfSpan,s0+segment), mid=(s0+s1)*0.5;
      const deck=[s0,mid,s1].map(s=>baseY+bridgeDeckAt(s));
      const yMin=Math.min(...deck)-0.06, yMax=Math.max(...deck);
      out.push({
        id:`${baseId}:rail:${side}:${index}`, asset:'bridge', part:'rail', kind:'box',
        ...place(side*railCenter,mid), y:yMin, h:(yMax+railHeight)-yMin, yaw,
        halfW:thickness*0.5, halfD:(s1-s0)*0.5,
      });
    }
  }
  const postHalf=G.postHalfWidth*k;
  for(const side of [-1,1]) {
    let index=0;
    for(let s=-halfSpan+G.postSpacing*0.5; s<halfSpan; s+=G.postSpacing, index++) {
      const y=baseY+bridgeDeckAt(s)-0.06;
      out.push({
        id:`${baseId}:post:${side}:${index}`, asset:'bridge', part:'post', kind:'box',
        ...place(side*railCenter,s), y, h:G.postHeight*k+0.06, yaw,
        halfW:postHalf, halfD:postHalf,
      });
    }
  }
  // The deck itself is a standable surface that follows the measured arch.
  // Each 2 m profile interval carries its own local top slope so LOFI and all
  // vehicles stand on the planks instead of dropping through the span.
  let deckIndex=0;
  for(let s0=-halfSpan; s0<halfSpan-1e-6; s0+=segment, deckIndex++) {
    const s1=Math.min(halfSpan,s0+segment), mid=(s0+s1)*0.5;
    const top0=baseY+bridgeDeckAt(s0), top1=baseY+bridgeDeckAt(s1);
    out.push({
      id:`${baseId}:deck:${deckIndex}`, asset:'bridge', part:'deck', kind:'plat', standable:true,
      ...place(0,mid), y:baseY+bridgeDeckAt(mid)-0.14, h:0.14,
      halfW:G.halfWidth*k, halfD:(s1-s0)*0.5, yaw, top0, top1,
    });
  }
  return out;
}

// Shared contact margin: every resolver stops this far short of a shape
// surface, so LOFI's capsule and the vehicle probe chains never visibly sink
// into bodywork, bark or walls.
export const CONTACT_MARGIN=0.02;

/**
 * Trunk + low-foliage colliders for one placed tree instance (pine, winter oak
 * or dead tree). Trees stream through the instanced LOD pipeline with an
 * `asset` field instead of a prop `id`, so they need this mapping to reach the
 * shared shape builder. GLB tree meshes are centred on their placement origin,
 * and pines are rendered at the 1.4x presentation scale used by
 * treeDescriptor, so both placement and scale must match the renderer exactly.
 * The trunk is a narrow cylinder at the stem; a second cylinder covers the
 * substantial low foliage envelope from the ground up so LOFI and vehicles
 * cannot slip beneath or into the canopy. Radii come from the manifest
 * footprint (0.72 of the half-extent) rather than an arbitrary constant, and
 * shapes stay scale-aware and cached per streamed chunk.
 */
const TREE_PRESENTATION={ tree:1.4, oak:1, deadTree:1 };
const TREE_CANOPY_SHARE=0.72;
export function shapesForTree(t, surfaceY) {
  const asset=t.asset||'tree';
  const factor=TREE_PRESENTATION[asset]||1;
  const s=(t.scale??1)*factor;
  const trunk=shapeForProp({ ...t, id: asset, scale:s }, surfaceY);
  if(!trunk) return [];
  const dims=DIMS[asset];
  const canopyR=Math.max(trunk.r+0.15, Math.max(dims.x,dims.z)*s*0.5*TREE_CANOPY_SHARE);
  // Low foliage reaches the ground, so the canopy volume starts just below the
  // trunk base (tolerant of uneven terrain) and spans the full rendered height.
  const baseY=trunk.y-0.3;
  return [trunk, { id:`${trunk.id}:canopy`, asset, kind:'cylinder', x:trunk.x, z:trunk.z,
    y:baseY, h:Math.max(0.8, trunk.h+0.3), r:canopyR }];
}

/**
 * Collision shapes for the crashed aircraft: one low standable slab across the
 * wing span and a taller solid block along the fuselage.
 */
export function shapesForAircraft(site) {
  const { x, z, yaw, scale=1, y } = site;
  const dims=DIMS.crashedAirplane;
  const spanX=dims.x*scale, spanZ=dims.z*scale, height=dims.y*scale;
  const cs=Math.cos(yaw), sn=Math.sin(yaw);
  // The airframe is a compound of solid parts, not one slab: the fuselage is a
  // tall narrow body, the wings are broad and low with a walkable top surface,
  // and the tail stack is solid. A single box either left the wingtips
  // penetrable or walled off ground the player can clearly walk over.
  const place=(localX,localZ)=>({ x:x + localX*cs + localZ*sn, z:z - localX*sn + localZ*cs });
  const strip=(suffix,localX,localZ,hw,hd,h0,h1,standable)=>({
    id:`${site.id}:${suffix}`, asset:'crashedAirplane',
    ...place(localX,localZ), y:y+h0, h:h1-h0, kind:'box', yaw,
    halfW:hw, halfD:hd, ...(standable?{ kind:'plat', standable:true }:{}),
  });
  return [
    // Fuselage body: solid along the whole airframe, too tall to step onto.
    strip('hull', 0, 0, spanX*0.16, spanZ*0.30, 0, height*0.92),
    // Main wing, both sides: broad, solid, and its top is a walkable surface.
    strip('wingL', -spanX*0.30, spanZ*0.02, spanX*0.20, spanZ*0.16, 0.35, height*0.55, true),
    strip('wingR',  spanX*0.30, spanZ*0.02, spanX*0.20, spanZ*0.16, 0.35, height*0.55, true),
    // Tail plane: smaller, solid, also walkable on top.
    strip('tail',  0, spanZ*0.34, spanX*0.10, spanZ*0.07, 0.30, height*0.45, true),
    // Engine nacelle: a low solid block that must not be walked through.
    strip('engine', spanX*0.16, -spanZ*0.16, spanX*0.09, spanZ*0.09, 0, height*0.50),
  ];
}

/** Docks and the fishing cabin deck are thin standable platforms. */
export function shapesForDock(dock) {
  if(!dock) return [];
  const { root, end, width, deckY } = dock;
  const dx=end.x-root.x, dz=end.z-root.z;
  const len=Math.hypot(dx,dz);
  if(!(len>0.1)) return [];
  const yaw=Math.atan2(dx,dz);
  const start=dock.deckStart??0,finish=dock.deckEnd??len,mid=(start+finish)/2;
  // Platform top is y+h. deckY is the TOP of the visible planks, not
  // the collider base. Include the landward planks at the lake entrance.
  const out=[{ id:`dock:${dock.id}`, asset:'dock', part:'deck', kind:'plat', x:root.x+dx/len*mid,
    z:root.z+dz/len*mid, y:deckY-0.14, h:0.14, halfW:(width-.05)*0.5, halfD:(finish-start)*0.5, yaw, standable:true }];
  // Only the lake docks use the lake built-in rail/post layout. The pond dock
  // keeps its existing single platform shape.
  if(!Array.isArray(dock.rodStations)) return out;
  const dir={ x:dx/len, z:dz/len };
  const lateral={ x:dir.z, z:-dir.x };
  const at=(l,s)=>({ x:root.x+lateral.x*l+dir.x*s, z:root.z+lateral.z*l+dir.z*s });
  const baseId=`dock:${dock.id}`;
  const postStations=[-.75];
  for(let s=1.4;s<len-1;s+=3.9) postStations.push(s);
  postStations.push(len-.18);
  const extra=[];
  for(const st of dock.rodStations) extra.push(st-1.15,st+1.15);
  const allPosts=[...new Set([...postStations,...extra])].sort((a,b)=>a-b);
  const postL=width/2-.12;
  // Support posts: full-height wooden posts matching the rendered columns.
  let postIndex=0;
  for(const s of allPosts) {
    for(const side of [-1,1]) {
      const p=at(side*postL,s);
      const ground=heightAt(p.x,p.z);
      const bottom=Math.min(LAKE_WATER_LEVEL-.7,ground-.34);
      const top=deckY+1.0;
      out.push({ id:`${baseId}:post:${side}:${postIndex}`, asset:'dock', part:'post', kind:'box',
        x:p.x, z:p.z, y:bottom, h:top-bottom, yaw, halfW:0.10, halfD:0.10 });
    }
    postIndex++;
  }
  // Side handrails, continuous between posts and open only at casting bays.
  let railIndex=0;
  for(const side of [1,-1]) {
    const l=side*postL;
    for(let i=1;i<allPosts.length;i++) {
      const s0=allPosts[i-1],s1=allPosts[i];
      const blocked=side>0&&dock.rodStations.some(st=>s0>=st-1.15-1e-4&&s1<=st+1.15+1e-4);
      if(blocked) continue;
      const seg=s1-s0-.20;
      if(seg<=0.02) continue;
      const p=at(l,(s0+s1)/2);
      out.push({ id:`${baseId}:rail:${side}:${railIndex++}`, asset:'dock', part:'rail', kind:'box',
        x:p.x, z:p.z, y:deckY+0.79, h:0.12, yaw, halfW:0.045, halfD:seg*0.5 });
    }
  }
  // Far-end rail spans across the deck between the end posts.
  const endP=at(0,len-.18);
  out.push({ id:`${baseId}:end-rail`, asset:'dock', part:'rail', kind:'box',
    x:endP.x, z:endP.z, y:deckY+0.79, h:0.12, yaw, halfW:(width-.3)*0.5, halfD:0.045 });
  // Rod-holder trays/uprights on the lake side.
  let holderIndex=0;
  for(const st of dock.rodStations) {
    const p=at(width/2-.95,st);
    out.push({ id:`${baseId}:holder:${holderIndex++}`, asset:'dock', part:'holder', kind:'box',
      x:p.x, z:p.z, y:deckY, h:0.37, yaw, halfW:0.26, halfD:0.31 });
  }
  return out;
}

/** Compound solid colliders for the procedural lake benches and fixtures. */
export function shapesForLakeStructure(s) {
  if(!s||s.type==='dock') return [];
  const y=Number.isFinite(s.y)?s.y:heightAt(s.x,s.z);
  const yaw=s.yaw||0;
  const cs=Math.cos(yaw), sn=Math.sin(yaw);
  const place=(lx,lz)=>({ x:s.x+lx*cs+lz*sn, z:s.z-lx*sn+lz*cs });
  const base={ asset:s.type, yaw, standable:false };
  if(s.type==='bench') {
    const seat=place(0,-0.02), back=place(0,-0.245);
    return [
      { id:`${s.id}:seat`, asset:'bench', kind:'box', ...seat, y, h:0.72, yaw, halfW:0.86, halfD:0.28 },
      { id:`${s.id}:back`, asset:'bench', kind:'box', ...back, y:y+0.44, h:0.64, yaw, halfW:0.80, halfD:0.055 },
    ];
  }
  if(s.type==='cast-pad') {
    return [{ id:s.id, asset:'cast-pad', kind:'plat', ...place(0,-0.05), y,
      h:0.105, yaw, halfW:0.84, halfD:0.45, standable:true }];
  }
  if(s.type==='rod-holder') {
    const out=[];
    const baseP=place(0,0);
    out.push({ ...base, id:`${s.id}:base`, kind:'box', ...baseP, y, h:0.10, halfW:0.29, halfD:0.24 });
    for(const lx of [-0.17,0.17]) {
      const p=place(lx,0.10);
      out.push({ ...base, id:`${s.id}:post:${lx}`, kind:'box', ...p, y:y+0.02, h:0.56, halfW:0.055, halfD:0.065 });
    }
    const lip=place(0,0.24);
    out.push({ ...base, id:`${s.id}:lip`, kind:'box', ...lip, y:y+0.11, h:0.12, halfW:0.24, halfD:0.045 });
    return out;
  }
  if(s.type==='rod-rack') {
    const p=place(0,0.045);
    return [{ ...base, id:s.id, kind:'box', ...p, y, h:2.01, halfW:1.30, halfD:0.14 }];
  }
  if(s.type==='prep-table') {
    const p=place(0,0);
    return [{ ...base, id:s.id, kind:'box', ...p, y, h:1.05, halfW:1.24, halfD:0.425 }];
  }
  if(s.type==='bollard') {
    const p=place(0,0);
    return [{ ...base, id:s.id, kind:'box', ...p, y, h:0.92, halfW:0.105, halfD:0.105 }];
  }
  return [];
}

// ---------- query helpers (allocation-free) ----------
function pointInBox(shape, px, pz, pad) {
  const c=Math.cos(-shape.yaw), s=Math.sin(-shape.yaw);
  const dx=px-shape.x, dz=pz-shape.z;
  // Rotate the point into the shape's local frame.
  const lx=dx*c - dz*s;
  const lz=dx*s + dz*c;
  return Math.abs(lx)<=shape.halfW+pad && Math.abs(lz)<=shape.halfD+pad;
}
function pointInCylinder(shape, px, pz, pad) {
  const dx=px-shape.x, dz=pz-shape.z;
  const r=shape.r+pad;
  return dx*dx+dz*dz<=r*r;
}

/** True when a circle of `radius` at (x,z) overlaps a solid shape. */
export function overlapsSolid(shape, x, z, radius) {
  if(shape.standable) return false;               // platforms never block
  if(shape.kind==='cylinder') return pointInCylinder(shape, x, z, radius);
  if(shape.kind==='box') return pointInBox(shape, x, z, radius);
  return false;
}

/**
 * Highest standable surface under a point, or null when there is none.
 * `feetY` is the player's current foot height; only surfaces at or below it
 * (within STEP_HEIGHT) count as ground, so the player can never be teleported
 * onto a roof from below.
 */
export function platformBelow(shape, x, z, radius, feetY) {
  if(!shape.standable) return null;
  // Platform placements use Three's Y rotation: world=(lx*c+lz*s,
  // -lx*s+lz*c). Its inverse must use +yaw here. The solid broad-phase
  // helper's opposite rotation missed the diagonally oriented lake docks.
  const c=Math.cos(shape.yaw||0),s=Math.sin(shape.yaw||0),dx=x-shape.x,dz=z-shape.z;
  const localZ=dx*s+dz*c;
  const inside=shape.kind==='cylinder'
    ? pointInCylinder(shape, x, z, radius*0.5)
    : Math.abs(dx*c-dz*s)<=shape.halfW+radius*.4&&Math.abs(localZ)<=shape.halfD+radius*.4;
  if(!inside) return null;
  let top=shape.y+shape.h;
  if(Number.isFinite(shape.top0)&&Number.isFinite(shape.top1)) {
    const t=Math.max(0,Math.min(1,(localZ/shape.halfD+1)*0.5));
    top=shape.top0+(shape.top1-shape.top0)*t;
  }
  if(top>feetY+STEP_HEIGHT) return null;          // too high to stand on
  if(top<feetY-1.2) return null;                  // too far below
  return top;
}
