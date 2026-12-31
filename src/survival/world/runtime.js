import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createMobileBounds,createMobileStreamGate,createMobileProgramPrewarmer } from '../mobile-performance.js';
import { WORLD,B01,regionAt,cellAt,nearbyCells,distanceToCell,contentForCell,hasTestTerrain } from './config.js';
import { heightAt,gridHeightAt,createTerrainGeometrySteps,farHeight,fbm,hash2,roadHeightAt } from './terrain.js';
import { createRoadGeometry,createRoadGeometrySteps,roadPolygons,pathTouchesCell,createAssetPlacement,createCachedInstanceBatch,createInstancedLOD } from './placement.js';
import { createChunkStreamer } from './streamer.js';
import { acquireAssetLease,collectGLTFResources } from '../asset-memory.js';
import { createFrameWorkQueue,createLoadLimiter } from './frame-work.js';
import { areaReady } from './stream-safety.js';
import { vertexNormalsSteps } from './geometry-work.js';
import { createAdaptiveQuality } from './quality.js';
import { WORLD_MANIFEST } from './manifest.js';
import { sceneryForCell, VIEWPOINTS, trailZ, SETTLEMENT_PATHS, destinationAt, routeDistance } from './content.js';
import { REGIONAL_PATHS, COURTS, FROST_ARMORY_DISPLAYS, createFrostArmoryDisplay } from './regional-content.js';
import { LAKE_SHAPE, nearBridge, onBridgeDeck, BRIDGES, ROUTES } from './layout.js';
import { createGroundPatch, createSnowTrail, createSnowTrailSteps, ICE_PATCHES, roadTint, iceAt } from './scenery.js';
import { polygonBounds } from './surface-polygons.js';
import { LAKE_DOCKS, LAKE_SPOTS, LAKE_RODS, LAKE_CABIN, LAKE_WATER_LEVEL, LAKE_GROUND_PATCHES, LAKE_SURFACE_MASKS, lakeStructuresForCell, createLakeWaterGeometry, createLakeIceGeometry, createLakeWaterMaterial, buildLakeStructuresGeometry } from './lake.js';
import { flagWindRangeFor, resetFlagWind, setFlagWindRange, advanceFlagWind, patchFlagObject, flagWindSnapshot } from './flag-wind.js';
import { advanceEnvironment, advanceLamps, patchSwayObject, patchLampObject, setEnvironmentStrength, setLampStrength, environmentSnapshot, lampSnapshot, winterEnvironmentUniforms } from './environment.js';
import { createWinterSurfaces } from './winter-surface.js';
import { createWinterGrass, WINTER_GRASS_TIERS } from './winter-grass.js';
import { createWinterAtmosphere } from './winter-atmosphere.js';
import { createMapSystem, headingFromCamera } from '../navigation/map-system.js';
import { crashAircraftForCell, crashDebrisForCell, crashPatchesForCell } from './crash-sites.js';
import { createPlayMode } from '../player/play-mode.js';
import { solidQueryRadius, shapeForProp, shapesForBridge, shapesForTree, shapesForAircraft, shapesForDock, shapesForLakeStructure, platformBelow } from './collision.js';
import { POND, POND_DOCK, POND_SPOTS, POND_SIGN, createPondWaterGeometry,
  buildPondDockGeometry, buildPondSignGeometry, POND_TRAIL, POND_DOCK_APPLIES } from './pond.js';

const movementCodes=new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowLeft','ArrowDown','ArrowRight','ShiftLeft','ShiftRight']);
export function cameraKey(event) {
  if (movementCodes.has(event.code)) return event.code;
  const key=({w:'KeyW',a:'KeyA',s:'KeyS',d:'KeyD',arrowup:'ArrowUp',arrowleft:'ArrowLeft',arrowdown:'ArrowDown',arrowright:'ArrowRight',shift:'ShiftLeft'})[(event.key || '').toLowerCase()];
  return key || null;
}
// Packed per-asset descriptors for the scene component renderer.
const ASSET_SPECS=Object.fromEntries(Object.entries(WORLD_MANIFEST.assets).map(([key,asset])=>{
  const levels=asset.levels||[];
  // Single-level assets (the player character) keep mid===far so nothing reads
  // an undefined level id.
  const mid=levels[0]?.id, far=(levels[1]||levels[0])?.id;
  return [key,{
    mesh:levels[0]?.mesh, mid, far,
    height:asset.dimensions.y,width:Math.max(asset.dimensions.x,asset.dimensions.z),
    levels:levels.length,
  }];
}));

// Use the same descriptor in production and regression checks: each LOD level
// maps asset IDs directly, not nested mid/far labels that silently skip trees.
export function treeDescriptor(trees,mesh,kind='tree') {
  // One shared two-level LOD per species keeps instancing and streaming simple.
  // Pines keep their historical 1.4x presentation scale; the two new species
  // are authored at world metres, so their placements keep the given scale.
  const levels=kind==='oak'?['oak:mid','oak:far']:kind==='deadTree'?['deadTree:mid','deadTree:far']:[`${kind}:mid`,`${kind}:far`];
  const factor=kind==='oak'||kind==='deadTree'?1:1.4;
  return {name:`props-${kind==='tree'?'pines':kind}`,levels:[{tree:{id:levels[0],mesh}},{tree:{id:levels[1],mesh}}],
    placements:{tree:trees.map(t=>({...t,scale:t.scale*factor}))}};
}
export function pineDescriptor(trees,mesh) { return treeDescriptor(trees,mesh,'tree'); }
// One cell's mixed-species tree list becomes per-species descriptors so each
// keeps its own instanced two-level LOD draw; the pine draw is unchanged.
export function treeDescriptors(trees) {
  const groups={tree:[],oak:[],deadTree:[]};
  for(const t of trees) (groups[t.asset]||groups.tree).push(t);
  return Object.entries(groups).filter(([,list])=>list.length).map(([kind,list])=>treeDescriptor(list,ASSET_SPECS[kind].mesh,kind));
}
export function maskDistantCells(target,source,groups,hidden) {
  let count=0;for(const g of groups){if(g.key&&hidden.has(g.key))continue;target.set(source.subarray(g.start,g.start+g.count),count);count+=g.count;}return count;
}
export function createWorldRuntime({ THREE,scene,camera,renderer,canvas,assets,mobile,wake,onQuality=()=>{} }) {
  const root=new THREE.Group(); root.name='streamed-world'; scene.add(root);
  const constructionAbort=new AbortController();
  const work=createFrameWorkQueue({budgetMs:mobile?2:4,wake,cachePriorities:mobile}),optionalPreparation=createLoadLimiter(1),uploaded=new WeakSet();
  assets.configure?.({maxConcurrentLoads:mobile?2:3});
  let streamBlocked=false,urgentPoint=null,lastBoundaryBlock=null,sceneryInFlight=0,detailInFlight=0;
  let respawnRequest=null;
  async function prepareTextures(object,signal=constructionAbort.signal,priority=2,lane=priority<0?'terrain':priority>=100?'scenery':'background'){
    for(const texture of collectGLTFResources({scene:object}).textures){
      if(uploaded.has(texture))continue;
      await work.run(()=>{if(!uploaded.has(texture)){renderer.initTexture?.(texture);uploaded.add(texture);}}, {signal,priority,lane,exclusive:true});
    }
  }
  const runStreamWork=fn=>work.run(fn,{signal:constructionAbort.signal,priority:5});
  const mobileBounds=mobile?createMobileBounds(THREE):null,mobileStreamGate=mobile?createMobileStreamGate():null;
  const mobileStreamFocus={x:0,z:0},zeroVelocity={x:0,z:0};
  const prepareMobilePrograms=mobile?createMobileProgramPrewarmer({renderer,camera,scene,work}):null;
  const grain=new Uint8Array(128*128*4);
  for(let y=0;y<128;y++) for(let x=0;x<128;x++) {
    const drift=Math.sin(x*.24+Math.sin(y*.09)*2)*.5+.5;
    const v=Math.round(214+drift*26+fbm(x*.7,y*.7)*15);grain.set([v,v,v,255],(y*128+x)*4);
  }
  const snowTexture=new THREE.DataTexture(grain,128,128);snowTexture.wrapS=snowTexture.wrapT=THREE.RepeatWrapping;
  snowTexture.magFilter=THREE.LinearFilter;snowTexture.minFilter=THREE.LinearMipmapLinearFilter;snowTexture.generateMipmaps=true;snowTexture.needsUpdate=true;
  const snow=new THREE.MeshStandardMaterial({ map:snowTexture,bumpMap:snowTexture,bumpScale:.12,vertexColors:true,roughness:.92,metalness:0 });
  const iceMaterial=new THREE.MeshStandardMaterial({ vertexColors:true,roughness:.28,metalness:.08 });
  const lakeWoodMaterial=new THREE.MeshStandardMaterial({ vertexColors:true,roughness:.86,metalness:.02 });
  const overlayMaterial=new THREE.MeshStandardMaterial({ vertexColors:true,roughness:.82,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,side:THREE.DoubleSide });
  const roadPixels=new Uint8Array(64*128*4);
  for(let y=0;y<128;y++)for(let x=0;x<64;x++){
    const u=x/63,n=fbm(x*.21,y*.13),edge=Math.max(0,1-Math.min(u,1-u)/.19),track=Math.exp(-(((u-.3)/.065)**2))+Math.exp(-(((u-.7)/.065)**2));
    const shade=.40+n*.22-track*.12,ice=Math.max(0,n-.62)*.35;
    roadPixels.set([Math.round(255*Math.min(1,shade+(1-shade)*edge*.87)),Math.round(255*Math.min(1,shade+.035+(1-shade)*edge*.87+ice)),Math.round(255*Math.min(1,shade+.07+(1-shade)*edge*.85+ice)),255],(y*64+x)*4);
  }
  const roadTexture=new THREE.DataTexture(roadPixels,64,128);roadTexture.wrapS=roadTexture.wrapT=THREE.RepeatWrapping;roadTexture.magFilter=THREE.LinearFilter;roadTexture.minFilter=THREE.LinearMipmapLinearFilter;roadTexture.generateMipmaps=true;roadTexture.needsUpdate=true;
  // Surface layering, in metres above the rendered terrain. The steps are
  // deliberately >= 8 cm so no two paved surfaces share depth at distance.
  const ROAD_LIFT=0.14, TRAIL_LIFT=0.28, RIBBON_LIFT=0.36;
  const roadMaterial=new THREE.MeshStandardMaterial({ map:roadTexture,vertexColors:true,
    roughness:.88,metalness:.02,
    // Depth bias so a road meeting the terrain at a grazing angle cannot z-fight,
    // even at the far LOD where depth precision is coarsest.
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1 });
  const distantMaterial=new THREE.MeshStandardMaterial({ vertexColors:true,roughness:1,metalness:0 });
  // Shared soft contact decals add grounding without mobile shadow maps.
  const shadowPixels=new Uint8Array(32*32*4);
  for(let y=0;y<32;y++) for(let x=0;x<32;x++) {
    const i=(y*32+x)*4,r=Math.hypot((x-15.5)/15.5,(y-15.5)/15.5);
    shadowPixels.set([24,49,73,Math.round(Math.max(0,1-r)**2*105)],i);
  }
  const shadowTexture=new THREE.DataTexture(shadowPixels,32,32);shadowTexture.needsUpdate=true;
  const shadowGeometry=new THREE.PlaneGeometry(1,1),shadowMaterial=new THREE.MeshBasicMaterial({map:shadowTexture,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1});
  const sky=new THREE.Color(0xa8cfe8); scene.background=sky;
  const fog=new THREE.Fog(0xa8cfe8,140,520); scene.fog=fog;
  scene.traverse(node=>{ if (node.isHemisphereLight) { node.color.set(0xc4e4ff); node.groundColor.set(0x304763); node.intensity=1.1; } if (node.isDirectionalLight && node.intensity>1) { node.color.set(0xffedcc); node.intensity=1.65; node.position.set(-120,110,95); } });
  const quality=createAdaptiveQuality(mobile),controls=new OrbitControls(camera,canvas);
  const winterSurfaces=createWinterSurfaces(THREE,{renderer,snow,road:roadMaterial,wake});
  const winterGrass=createWinterGrass(THREE,{clock:winterEnvironmentUniforms.time,gust:winterEnvironmentUniforms.gust});
  const winterAtmosphere=createWinterAtmosphere(THREE,{scene,camera,renderer,clock:winterEnvironmentUniforms.time,gust:winterEnvironmentUniforms.gust});
  resetFlagWind(); setFlagWindRange(flagWindRangeFor(quality.settings));
  controls.enableDamping=false; controls.screenSpacePanning=false; controls.minDistance=8; controls.maxDistance=520;
  controls.minPolarAngle=.12; controls.maxPolarAngle=Math.PI*.495;
  const keys=new Set(),pendingKeys=new Set(),cleanups=[],doc=canvas.ownerDocument || globalThis.document;
  const flagChunks=new Map(),flagFrustum=new THREE.Frustum(),flagProjection=new THREE.Matrix4(),flagSphere=new THREE.Sphere();
  let flagWindActive=false;
  let viewMode='aerial',currentView='b01';
  // Phase 04.3 World Collision. Shapes are built once per streamed chunk from
  // the same asset dimensions the renderer uses, indexed per chunk so a query
  // only touches nearby shapes. Chunks that unload drop their shapes.
  const chunkShapes=new Map();
  const frostArmories=new Map();
  function updateFrostArmories(focus,dt){
    let animating=false;
    for(const display of frostArmories.values())animating=display.update(focus,dt,mobile)||animating;
    return animating;
  }
  // Runtime-owned static colliders (FrostLaunch stations). Stations exist even
  // when their chunk is not streamed, so they live outside chunkShapes.
  const extraColliders=[];
  function addCollider(shape) { if(shape) extraColliders.push(shape); return shape; }
  function removeCollider(shape) { const i=extraColliders.indexOf(shape); if(i>=0) extraColliders.splice(i,1); }
  // Solid props around a point whether or not its chunk is streamed. Used by
  // FrostLaunch trajectory validation (destinations up to 600 m away).
  const probeShapes=new Map(), probeScratch=[], probeSeen=[];
  // One cell's collision shapes: live streamed chunks first, otherwise a small
  // bounded on-demand cache so physics never runs ahead of async streaming.
  function shapesAtCell(c) {
    let shapes=chunkShapes.get(c.key);
    if(shapes) return shapes;
    shapes=probeShapes.get(c.key);
    if(!shapes) {
      shapes=shapesForChunk(c);
      if(probeShapes.size>=64) probeShapes.delete(probeShapes.keys().next().value);
      probeShapes.set(c.key,shapes);
    }
    return shapes;
  }
  function probeSolidsNear(x,z,radius=2) {
    probeScratch.length=0;
    probeSeen.length=0;
    const half=WORLD.chunkSize/2;
    for(let ix=-1;ix<=1;ix++) for(let iz=-1;iz<=1;iz++) {
      const c=cellAt(x+ix*half,z+iz*half);
      if(!c||probeSeen.includes(c.key)) continue;
      probeSeen.push(c.key);
      const shapes=shapesAtCell(c);
      for(let i=0;i<shapes.length;i++) {
        const sh=shapes[i];
        const dx=sh.x-x, dz=sh.z-z;
        const reach=radius+solidQueryRadius(sh);
        if(dx*dx+dz*dz<=reach*reach) probeScratch.push(sh);
      }
    }
    // Runtime-owned station and vehicle colliders exist outside the chunk stream.
    for(let i=0;i<extraColliders.length;i++) {
      const sh=extraColliders[i];
      const dx=sh.x-x, dz=sh.z-z;
      const reach=radius+solidQueryRadius(sh);
      if(dx*dx+dz*dz<=reach*reach) probeScratch.push(sh);
    }
    return probeScratch;
  }
  function shapesForChunk(c) {
    const content=sceneryForCell(c);
    if(!content) return [];
    const surface=(x,z)=>gridHeightAt(x,z,mobile?16:32);
    const out=[];
    // Five static stand hulls use the existing chunk collision index, including
    // pre-stream probes for fast vehicles. Floating models have no colliders.
    for(const p of content.frostArmory||[])out.push({
      id:`${p.id}:stand`,asset:'frost-armory-stand',kind:'box',
      x:p.x,z:p.z,y:surface(p.x,p.z)+.03,h:.8,yaw:p.yaw||0,
      halfW:1.5,halfD:.85,
    });
    for(const p of content.props||[]) {
      if(p.id==='bridge') { out.push(...shapesForBridge(p,surface)); continue; }
      const shape=shapeForProp(p,surface);
      if(shape) {
        if(p.id==='barrel') {
          // Dynamic barrels (Phase 04.4): the shape is tagged and, once the
          // barrel has been hit, rebuilt from its live body state so no
          // invisible proxy is ever left at the authored position.
          shape.barrelKey=barrelKeyFor(p);
          // Movable barrels never block vehicles: they are pushed away on
          // impact, so vehicles must not treat them as fixed obstacles.
          shape.pushable=true;
          const st=ensureBarrelState(p,surface);
          if(st) { st.shape=shape; syncBarrelShape(st); }
        }
        out.push(shape);
      }
    }
    // Trees are instanced separately from props: without registering their
    // colliders here LOFI and every vehicle walk straight through all three
    // species. Same shared pipeline: position, yaw, scale and streaming apply
    // identically, and unloaded chunks drop the shapes again.
    for(const t of content.trees||[]) {
      out.push(...shapesForTree(t,surface));
    }
    // The crashed aircraft are rendered separately from props, so they need
    // their own shapes or the player would walk through them.
    for(const site of crashAircraftForCell(c)) out.push(...shapesForAircraft(site));
    // Docks are standable platforms (lake and pond).
    for(const dock of LAKE_DOCKS) {
      const mid=cellAt((dock.root.x+dock.end.x)/2,(dock.root.z+dock.end.z)/2);
      if(mid&&mid.key===c.key) out.push(...shapesForDock(dock));
    }
    // Procedural lake benches and fixtures stream separately from sceneryCell.
    for(const s of lakeStructuresForCell(c)) out.push(...shapesForLakeStructure(s));
    if(POND_DOCK?.root&&POND_DOCK?.end) {
      const mid=cellAt((POND_DOCK.root.x+POND_DOCK.end.x)/2,(POND_DOCK.root.z+POND_DOCK.end.z)/2);
      if(mid&&mid.key===c.key) out.push(...shapesForDock(POND_DOCK));
    }
    return out;
  }
  function syncCollisionChunks() {
    // Mobile attachment/disposal owns this index atomically; no promises can
    // attach chunks halfway through a synchronous movement update.
    if(mobile)return;
    // streamer.values() yields the objects build() returns, which carry `key`
    // and the scene `object`, NOT the cell. Reading `chunk.cell` here silently
    // skipped every chunk and left the collision world empty, which is why LOFI
    // walked through buildings. Resolve the cell from the chunk centre instead.
    const live=new Set();
    for(const chunk of streamer.values()) {
      if(!chunk||!chunk.key) continue;
      live.add(chunk.key);
      if(chunkShapes.has(chunk.key)) continue;
      const c=chunk.object
        ? cellAt(chunk.object.position.x,chunk.object.position.z)
        : null;
      if(!c) continue;
      // A live streamed chunk replaces any on-demand probe copy so stale
      // shapes never linger at old barrel positions.
      probeShapes.delete(chunk.key);
      chunkShapes.set(chunk.key,shapesForChunk(c));
    }
    // Drop shapes for chunks that unloaded, so distant data never accumulates.
    for(const key of [...chunkShapes.keys()]) {
      if(!live.has(key)) chunkShapes.delete(key);
    }
  }

  // ----- Phase 04.4 Dynamic barrels -----
  // Authored barrels stay perfectly still until a vehicle hits them. The first
  // impact converts the barrel into a lightweight rigid body (position,
  // orientation and linear/angular velocity, integrated in bounded fixed
  // substeps) and its streamed collision cylinder is patched in place, so no
  // invisible proxy remains at the original spot. Displaced transforms persist
  // in barrelStates across chunk unload/reload, and settled barrels sleep: the
  // per-frame cost is zero while nothing moves. No new dependencies.
  const barrelStates=new Map();
  const barrelRigs=new Map();
  const BARREL_VEHICLE_MASS={ frost:380, raider:950, crusher:2900, titan:5200 };
  const BARREL_H=1/120, BARREL_GRAVITY=22, BARREL_MASS=26;
  let barrelAcc=0;
  const _bq=new THREE.Quaternion(),_bu=new THREE.Vector3(),_bv=new THREE.Vector3(),
    _bm=new THREE.Matrix4(),_br=new THREE.Matrix4(),_bt=new THREE.Matrix4(),
    _bqy=new THREE.Quaternion(),_bs=new THREE.Vector3(),_bp=new THREE.Vector3(),
    _bUp=new THREE.Vector3(0,1,0);
  function barrelKeyFor(p){ return `${p.x.toFixed(1)}:${p.z.toFixed(1)}`; }
  function ensureBarrelState(p,surface) {
    const key=barrelKeyFor(p);
    let st=barrelStates.get(key);
    if(st) return st;
    const shape=shapeForProp(p,surface);
    if(!shape) return null;
    // Fallback box extents from the collision profile until the real scaled
    // geometry bounds are registered with the streamed chunk.
    const ex=shape.r, ey=Math.max(shape.h,0.4)*0.5, ez=shape.r;
    const gy=gridHeightAt(p.x,p.z,mobile?16:32);
    st={ key, extBound:false, ex, ey, ez, rollR:ex, baseR:shape.r,
      x:shape.x, y:gy+ey+0.01, z:shape.z,
      vx:0, vy:0, vz:0, qx:0, qy:0, qz:0, qw:1, wx:0, wy:0, wz:0,
      r:shape.r, asleep:true, sleepT:0, cool:0, shape:null };
    barrelStates.set(key,st);
    return st;
  }
  function barrelUp(st) { _bq.set(st.qx,st.qy,st.qz,st.qw); _bu.set(0,1,0).applyQuaternion(_bq); return _bu; }
  // Vertical half-extent of the oriented barrel box (local up components of
  // the inverse body rotation times the scaled half extents).
  function barrelVerticalSupport(st) {
    _bq.set(st.qx,st.qy,st.qz,st.qw).conjugate();
    _bv.set(0,1,0).applyQuaternion(_bq);
    return Math.abs(_bv.x)*st.ex + Math.abs(_bv.y)*st.ey + Math.abs(_bv.z)*st.ez;
  }
  function syncBarrelShapeInto(sh,st) {
    const u=barrelUp(st),sup=barrelVerticalSupport(st);
    sh.x=st.x; sh.z=st.z;
    sh.y=st.y-sup; sh.h=sup*2;
    // Footprint: upright uses the radial half-width; tilted uses the rotated
    // box's horizontal reach so LOFI cannot clip through a lying barrel.
    if(Math.abs(u.y)>0.85) {
      sh.r=Math.min(st.baseR*1.25, Math.max(st.ex,st.ez));
    } else {
      _bq.set(st.qx,st.qy,st.qz,st.qw);
      _bv.set(1,0,0).applyQuaternion(_bq);
      let hx=Math.abs(_bv.x)*st.ex, hz=Math.abs(_bv.z)*st.ex;
      _bv.set(0,1,0).applyQuaternion(_bq);
      hx+=Math.abs(_bv.x)*st.ey; hz+=Math.abs(_bv.z)*st.ey;
      _bv.set(0,0,1).applyQuaternion(_bq);
      hx+=Math.abs(_bv.x)*st.ez; hz+=Math.abs(_bv.z)*st.ez;
      sh.r=Math.max(st.baseR*0.9, Math.hypot(hx,hz)*0.8);
    }
    st.r=sh.r;
  }
  function syncBarrelShape(st) { if(st.shape) syncBarrelShapeInto(st.shape,st); }
  // Wake path: patch EVERY cached copy of this barrel's static cylinder (the
  // streamed index and the on-demand probe cache may hold separate objects).
  function patchBarrelShapes(st) {
    let found=false;
    for(const cache of [chunkShapes,probeShapes]) for(const shapes of cache.values())
      for(let i=0;i<shapes.length;i++)
        if(shapes[i].barrelKey===st.key) { if(!found) st.shape=shapes[i]; syncBarrelShapeInto(shapes[i],st); found=true; }
    if(found) syncBarrelShape(st);
  }
  function registerBarrelChunk(c,item,list) {
    const meshes=[];
    item.object.traverse(n=>{ if(n.isInstancedMesh) meshes.push(n); });
    const surface=(x,z)=>gridHeightAt(x,z,mobile?16:32)-0.08;
    for(let index=0;index<list.length;index++) {
      const p=list[index];
      const st=ensureBarrelState(p,surface);
      if(!st) continue;
      const rigs=barrelRigs.get(st.key)||[];
      const s=p.scale ?? 1, yaw=p.yaw || 0;
      _bp.set(p.x-c.centerX, p.y ?? surface(p.x,p.z), p.z-c.centerZ);
      _bqy.setFromAxisAngle(_bUp,yaw);
      _bs.set(p.scaleX ?? s, p.scaleY ?? s, p.scaleZ ?? s);
      _bt.compose(_bp,_bqy,_bs);
      const invPlace=_bt.clone().invert();
      let firstC=null, firstE=null, firstC0=null;
      for(const mesh of meshes) {
        const geo=mesh.geometry;
        if(!geo.boundingBox) geo.computeBoundingBox();
        const bb=geo.boundingBox;
        const m0=new THREE.Matrix4();
        mesh.getMatrixAt(index,m0);
        // Scaled geometry bounds in the barrel's own (pre-yaw) frame: the
        // instance matrix is placement * asset source matrix, so removing the
        // placement yields the real pivot and half extents of the model.
        const ml=invPlace.clone().multiply(m0);
        let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
        for(const cx of [bb.min.x,bb.max.x]) for(const cy of [bb.min.y,bb.max.y]) for(const cz of [bb.min.z,bb.max.z]) {
          _bv.set(cx,cy,cz).applyMatrix4(ml);
          if(_bv.x<minX)minX=_bv.x; if(_bv.y<minY)minY=_bv.y; if(_bv.z<minZ)minZ=_bv.z;
          if(_bv.x>maxX)maxX=_bv.x; if(_bv.y>maxY)maxY=_bv.y; if(_bv.z>maxZ)maxZ=_bv.z;
        }
        const C=new THREE.Vector3((minX+maxX)*0.5,(minY+maxY)*0.5,(minZ+maxZ)*0.5);
        const E=new THREE.Vector3((maxX-minX)*0.5,(maxY-minY)*0.5,(maxZ-minZ)*0.5);
        // Authored spawn centre (world, relative to chunk origin) from m0.
        const C0=new THREE.Vector3().copy(C).applyQuaternion(_bqy).add(_bp);
        rigs.push({ chunkKey:c.key, mesh, index, m0, cx:c.centerX, cz:c.centerZ, C, C0 });
        if(!firstC){ firstC=C; firstE=E; firstC0=C0; }
      }
      if(!rigs.length) continue;
      barrelRigs.set(st.key,rigs);
      if(!st.extBound&&firstE) {
        st.extBound=true;
        st.ex=Math.max(firstE.x,0.05); st.ey=Math.max(firstE.y,0.05); st.ez=Math.max(firstE.z,0.05);
        st.rollR=Math.max(st.ex,st.ez);
        // Initial spawn: centre the real geometry bounds above the terrain so
        // the lowest point of the scaled, yawed model rests on the ground.
        st.x=firstC0.x+c.centerX; st.z=firstC0.z+c.centerZ;
        const gy=gridHeightAt(p.x,p.z,mobile?16:32);
        st.y=gy+barrelVerticalSupport(st)+0.01;
        patchBarrelShapes(st);
        syncBarrelShape(st);
      }
      writeBarrelRigs(st);   // re-apply a displaced transform after chunk reload / spawn alignment
    }
  }
  function dropBarrelChunk(key) {
    if(!key) return;
    for(const [k,rigs] of barrelRigs) {
      const kept=rigs.filter(r=>r.chunkKey!==key);
      if(kept.length) barrelRigs.set(k,kept); else barrelRigs.delete(k);
    }
  }
  // Rigid pivot: translate the model's true bounds centre (C0) to the origin,
  // apply the body rotation, then place it at the body centre. Identity
  // rotation at the authored centre reproduces the original instance matrix.
  function writeBarrelRigs(st) {
    const rigs=barrelRigs.get(st.key); if(!rigs) return;
    _bq.set(st.qx,st.qy,st.qz,st.qw); _br.makeRotationFromQuaternion(_bq);
    for(const rig of rigs) {
      _bm.copy(rig.m0);
      _bt.makeTranslation(-rig.C0.x,-rig.C0.y,-rig.C0.z); _bm.premultiply(_bt);
      _bm.premultiply(_br);
      _bt.makeTranslation(st.x-rig.cx,st.y,st.z-rig.cz); _bm.premultiply(_bt);
      rig.mesh.setMatrixAt(rig.index,_bm);
      rig.mesh.instanceMatrix.needsUpdate=true;
    }
  }
  function integrateBarrel(st,h) {
    const u=barrelUp(st),uy=u.y;
    const radial=Math.sqrt(Math.max(0,1-uy*uy));
    st.vy-=BARREL_GRAVITY*h;
    st.x+=st.vx*h; st.y+=st.vy*h; st.z+=st.vz*h;
    const gy=gridHeightAt(st.x,st.z,mobile?16:32);
    const sup=barrelVerticalSupport(st);
    let contact=false;
    if(st.y-sup<=gy+0.01) {
      contact=true;
      st.y=gy+sup+0.01;
      if(st.vy<-1.4) st.vy=-st.vy*0.24; else if(st.vy<0) st.vy=0;
      // Terrain slope nudges a grounded barrel downhill.
      const e=0.6;
      const gx=(gridHeightAt(st.x+e,st.z,mobile?16:32)-gridHeightAt(st.x-e,st.z,mobile?16:32))/(2*e);
      const gz=(gridHeightAt(st.x,st.z+e,mobile?16:32)-gridHeightAt(st.x,st.z-e,mobile?16:32))/(2*e);
      st.vx-=gx*BARREL_GRAVITY*0.35*h; st.vz-=gz*BARREL_GRAVITY*0.35*h;
      if(radial>0.86) {
        // On its side: rolling couples spin to travel, with light rolling drag.
        const wu=st.wx*u.x+st.wy*u.y+st.wz*u.z;
        const rl=Math.hypot(u.z,u.x)||1e-4;
        const k=Math.min(1,7*h);
        st.vx+=(u.z/rl*wu*st.rollR-st.vx)*k;
        st.vz+=(-u.x/rl*wu*st.rollR-st.vz)*k;
        const f=Math.exp(-0.55*h); st.vx*=f; st.vz*=f;
        const spd=Math.hypot(st.vx,st.vz);
        if(spd>0.03&&Math.abs(wu)>1e-3) {
          const nw=wu+(spd/st.rollR*(wu>0?1:-1)-wu)*Math.min(1,7*h);
          const dw=nw-wu;
          st.wx+=u.x*dw; st.wy+=u.y*dw; st.wz+=u.z*dw;
        }
      } else {
        const f=Math.exp(-2.4*h); st.vx*=f; st.vz*=f;
      }
      // Stability torque: near upright it rights itself; past the tipping
      // point it falls flat and settles on its side.
      let tx=0,ty=0,tz=0;
      if(uy>0.55) { tx=-u.z; tz=u.x; }
      else if(uy>=-0.55) {
        const hl2=Math.hypot(u.x,u.z);
        if(hl2>1e-3) { const hx=u.x/hl2,hz=u.z/hl2; tx=uy*hz; ty=u.z*hx-u.x*hz; tz=-uy*hx; }
        else tx=2;
      } else { ty=u.z; tz=-u.y; }
      const K=uy>0.55?9:16;
      st.wx+=tx*K*h; st.wy+=ty*K*h; st.wz+=tz*K*h;
      const wd=Math.exp(-2.4*h); st.wx*=wd; st.wy*=wd; st.wz*=wd;
    } else {
      const wd=Math.exp(-0.3*h); st.wx*=wd; st.wy*=wd; st.wz*=wd;
    }
    // Orientation: dq = 0.5*h*(w*q), w as a pure quaternion.
    const px=st.wx,py=st.wy,pz=st.wz;
    const mx=px*st.qw+py*st.qz-pz*st.qy;
    const my=py*st.qw+pz*st.qx-px*st.qz;
    const mz=pz*st.qw+px*st.qy-py*st.qx;
    const mw=-(px*st.qx+py*st.qy+pz*st.qz);
    st.qx+=0.5*h*mx; st.qy+=0.5*h*my; st.qz+=0.5*h*mz; st.qw+=0.5*h*mw;
    const ql=Math.hypot(st.qx,st.qy,st.qz,st.qw)||1;
    st.qx/=ql; st.qy/=ql; st.qz/=ql; st.qw/=ql;
    // Sleep once ground contact and motion have both settled.
    if(contact&&Math.hypot(st.vx,st.vy,st.vz)<0.14&&Math.hypot(st.wx,st.wy,st.wz)<0.4) {
      st.sleepT+=h;
      if(st.sleepT>=0.55) {
        st.asleep=true; st.sleepT=0;
        st.vx=st.vy=st.vz=st.wx=st.wy=st.wz=0;
      }
    } else st.sleepT=0;
  }
  // Keep moving barrels out of the world's solids through the existing
  // spatial index (no full-world scans; only awake barrels run this).
  function constrainBarrelWorld(st) {
    const near=collidersNear(st.x,st.z,1.8);
    for(let i=0;i<near.length;i++) {
      const sh=near[i];
      if(sh===st.shape||sh.standable) continue;
      if(sh.y!==undefined&&(sh.y>st.y+2||sh.y+(sh.h||0)<st.y-1.5)) continue;
      const rr=(sh.r!==undefined?sh.r:Math.max(sh.halfW||0,sh.halfD||0))+st.r+0.05;
      const dx=st.x-sh.x,dz=st.z-sh.z,d2=dx*dx+dz*dz;
      if(d2>=rr*rr||d2<1e-9) continue;
      const d=Math.sqrt(d2),nx=dx/d,nz=dz/d;
      st.x+=nx*(rr-d); st.z+=nz*(rr-d);
      const vn=st.vx*nx+st.vz*nz;
      if(vn<0) { st.vx-=vn*1.25*nx; st.vz-=vn*1.25*nz; }
    }
  }
  function stepBarrels(dt) {
    if(!barrelStates.size) return;
    let awake=false;
    for(const st of barrelStates.values()) {
      if(st.cool>0) st.cool=Math.max(0,st.cool-dt);
      if(!st.asleep) awake=true;
    }
    if(!awake) { barrelAcc=0; return; }
    // Bounded fixed substeps: stable tumbling without unbounded frame cost.
    barrelAcc=Math.min(barrelAcc+dt,0.1);
    let steps=0;
    while(barrelAcc>=BARREL_H&&steps<6) {
      for(const st of barrelStates.values()) if(!st.asleep) integrateBarrel(st,BARREL_H);
      barrelAcc-=BARREL_H; steps++;
    }
    for(const st of barrelStates.values()) if(!st.asleep) {
      constrainBarrelWorld(st);
      syncBarrelShape(st);
      writeBarrelRigs(st);
    }
  }
  // Vehicle-to-barrel impact: momentum from the driven body's forward/lateral
  // speed into the barrel, with tumble, spin, a small vertical pop and a mass
  // dependent slow-down of the vehicle. Sleeping barrels are re-tested, so a
  // settled barrel can be hit again at any time.
  function vehicleBarrelImpact(stv,type) {
    const col=type?.collision||{};
    const hw=col.halfWidth||1,hl=col.halfLength||2;
    const sy=Math.sin(stv.yaw),cy=Math.cos(stv.yaw);
    const speed=stv.speed||0,lat=stv.lateral||0;
    const fvx=sy*speed+cy*lat,fvz=cy*speed-sy*lat;
    const reach=hl+1.5,r2=reach*reach;
    const mV=BARREL_VEHICLE_MASS[type?.id]||1600;
    for(const st of barrelStates.values()) {
      const dx=st.x-stv.x,dz=st.z-stv.z;
      if(dx*dx+dz*dz>r2||st.cool>0) continue;
      // Hull-local closest point (same yaw convention as the vehicle colliders).
      const lz=dx*sy+dz*cy,lx=dx*cy-dz*sy;
      const px=Math.max(-hw,Math.min(hw,lx)),pz=Math.max(-hl,Math.min(hl,lz));
      let nx=lx-px,nz=lz-pz;
      const d=Math.hypot(nx,nz);
      if(d>st.r+0.15) continue;
      if(d<1e-4) { nx=lx>=0?1:-1; nz=0; } else { nx/=d; nz/=d; }
      const wnx=sy*nz+cy*nx,wnz=cy*nz-sy*nx;
      const rel=(fvx-st.vx)*wnx+(fvz-st.vz)*wnz;
      if(rel<=0.05) continue;
      st.cool=0.15; st.asleep=false; st.sleepT=0;
      patchBarrelShapes(st);
      // 26 kg barrel vs multi-ton rig: the barrel keeps nearly all of it.
      const kick=Math.min(13,rel*1.05);
      st.vx+=wnx*kick; st.vz+=wnz*kick;
      st.vy+=Math.min(2.4,rel*0.16);
      const tw=Math.min(9,rel*0.7);
      st.wx+=wnz*tw; st.wz-=wnx*tw;   // tumble away from the impact
      st.wy+=-nx*rel*0.6;             // lateral hits spin it
      if(wnx*sy+wnz*cy>0.25&&Math.abs(speed)>0.5)
        stv.speed-=Math.sign(speed)*Math.min(2.2,rel*0.9*BARREL_MASS/mV);
    }
  }

  // Reusable output array: gameplay never allocates during a query.
  const colliderScratch=[];
  const colliderSeen=[];
  function collidersNear(x,z,radius) {
    colliderScratch.length=0;
    colliderSeen.length=0;
    const half=WORLD.chunkSize/2;
    const span=Math.max(1,Math.min(2,Math.ceil((radius+2)/half)));
    for(let ix=-span;ix<=span;ix++) for(let iz=-span;iz<=span;iz++) {
      const c=cellAt(x+ix*half,z+iz*half);
      if(!c||colliderSeen.includes(c.key)) continue;
      colliderSeen.push(c.key);
      const shapes=shapesAtCell(c);
      for(let i=0;i<shapes.length;i++) {
        const sh=shapes[i];
        const dx=sh.x-x, dz=sh.z-z;
        const reach=radius+solidQueryRadius(sh);
        if(dx*dx+dz*dz<=reach*reach) colliderScratch.push(sh);
      }
    }
    for(let i=0;i<extraColliders.length;i++) {
      const sh=extraColliders[i];
      const dx=sh.x-x, dz=sh.z-z;
      const reach=radius+solidQueryRadius(sh);
      if(dx*dx+dz*dz<=reach*reach) colliderScratch.push(sh);
    }
    return colliderScratch;
  }
  // Highest standable surface (dock deck, bridge deck, aircraft wing).
  const platformSeen=[];
  function platformAt(x,z,radius,feetY) {
    let best=null;
    platformSeen.length=0;
    const half=WORLD.chunkSize/2;
    for(let ix=-1;ix<=1;ix++) for(let iz=-1;iz<=1;iz++) {
      const c=cellAt(x+ix*half,z+iz*half);
      if(!c||platformSeen.includes(c.key)) continue;
      platformSeen.push(c.key);
      const shapes=shapesAtCell(c);
      for(let i=0;i<shapes.length;i++) {
        const sh=shapes[i];
        if(!sh.standable) continue;
        const reach=14+solidQueryRadius(sh);
        if(Math.abs(sh.x-x)>reach||Math.abs(sh.z-z)>reach) continue;
        const top=platformBelow(sh,x,z,radius,feetY);
        if(top!==null&&(best===null||top>best)) best=top;
      }
    }
    for(let i=0;i<extraColliders.length;i++) {
      const sh=extraColliders[i];
      if(!sh.standable) continue;
      const reach=14+solidQueryRadius(sh);
      if(Math.abs(sh.x-x)>reach||Math.abs(sh.z-z)>reach) continue;
      const top=platformBelow(sh,x,z,radius,feetY);
      if(top!==null&&(best===null||top>best)) best=top;
    }
    return best;
  }
  let externalPaused=false,settingsPaused=false;
  let closed=false,paused=false,dragging=false,lastFocus={ x:Infinity,z:Infinity },revision=-1,lastHud=0;
  const readout=doc?.querySelector('#world-readout'),home=doc?.querySelector('#world-home'),qualityButton=doc?.querySelector('#world-quality');
  // Phase 04.2K navigation. Position/heading come from the development camera
  // focus through this single seam; a real character rig later only needs to
  // call setMapTrackedActor() with the same shape.
  const playMode=createPlayMode({
    THREE, scene, camera, renderer, canvas, world:null,
    doc:doc || globalThis.document, mobile,
    // Phase 04.5: lets Titan arcade effects scale with LOW/MEDIUM/HIGH.
    quality:()=>quality.settings?.name || 'high',
    onMapToggle:()=>{ /* the map's own M handler takes over */ },
    onStatus:()=>{},
  });
  const mapSystem=createMapSystem({ doc:doc || globalThis.document, wake });
  mapSystem.track({ kind:'camera', view:'development-orbit',
    getFocus:()=>({ x:controls.target.x, z:controls.target.z }),
    getHeading:()=>headingFromCamera(camera.position,controls.target) });
  const clamp=v=>Math.max(WORLD.min+1,Math.min(WORLD.max-1,v));
  const direction=new THREE.Vector3(),motion=new THREE.Vector3();
  function listen(target,type,handler) { target?.addEventListener(type,handler); cleanups.push(()=>target?.removeEventListener(type,handler)); }
  if(mobile)listen(canvas,'webglcontextrestored',()=>prepareMobilePrograms.reset());
  function reset() {
    goto('b01');
  }
  function goto(name) {
    const p=VIEWPOINTS[name]; if (!p) return;currentView=name;
    controls.target.set(p.x,roadHeightAt(p.x,p.z)+1.7,p.z);
    let [dx,dy,dz]=p.offset||[36,23,45];
    if(viewMode!=='aerial'){const length=Math.hypot(dx,dz),distance=viewMode==='ground'?17:31;dx=dx/length*distance;dz=dz/length*distance;dy=viewMode==='ground'?2.4:4.2;}
    camera.position.set(p.x+dx,roadHeightAt(p.x,p.z)+dy,p.z+dz); controls.update(); lastFocus={ x:Infinity,z:Infinity }; wake();
  }
  // Distant ground is one efficient static mesh, not another streamed layer.
  // It sits slightly below the authored test terrain so the detailed cells
  // remain authoritative while the rectangular test boundary is hidden.
  let distant=null;
  function* buildDistant() {
    // Non-uniform spacing: denser near the authored basin, coarser far out.
    const seg=mobile?60:88,extent=4900,positions=[],colors=[],indices=[],owners=new Map(),groups=[];
    const axis=i=>extent*Math.sign(i)*Math.pow(Math.abs(i),1.32);
    // Insert aligned samples across the test basin: a giant distant triangle
    // must never bridge over (and hide) the streamed relief and paths.
    const base=Array.from({length:seg+1},(_,i)=>axis(i/seg*2-1));
    const xs=[...new Set([...base,...Array.from({length:65},(_,i)=>-2000+i*62.5)])].sort((a,b)=>a-b);
    const zs=xs;
    const inside=(x,z)=>x>=WORLD.min&&x<=WORLD.max&&z>=WORLD.min&&z<=WORLD.max;
    const dEdge=(x,z)=>{ const dx=Math.max(-1500-x,x+1000),dz=Math.max(1000-z,z-1500); return Math.hypot(Math.max(dx,0),Math.max(dz,0)); };
    for (let j=0;j<zs.length;j++){for (let i=0;i<xs.length;i++) {
      const x=xs[i],z=zs[j];
      // One continuous height field across the playable 4 km, then rising
      // scenic mountains beyond its boundary. Inside authored test cells it
      // sits just below streamed terrain, removing exposed rectangular rims.
      const ed=dEdge(x,z),insideTest=inside(x,z);
      // Sit just below the streamed terrain: enough to avoid z-fighting, small
      // enough that a chunk unloading does not visibly drop the ground. The old
      // 1.2 m offset produced exactly that "ghost terrain" pop.
      const BACKDROP_DROP=0.35;
      const h=insideTest?heightAt(x,z)-BACKDROP_DROP
        :farHeight(x,z)-BACKDROP_DROP*Math.max(0,1-ed/160);
      positions.push(x,h,z);
      const snowy=Math.max(0,Math.min(1,.58+fbm(x/260,z/260)*.34-h/380));
      colors.push(.60+snowy*.25,.74+snowy*.19,.87+snowy*.11);
    }yield;}
    for (let j=0;j<zs.length-1;j++){for (let i=0;i<xs.length-1;i++) {
      const a=j*xs.length+i,b=a+1,d=a+xs.length,e=d+1,x=(xs[i]+xs[i+1])/2,z=(zs[j]+zs[j+1])/2;
      const key=x>=WORLD.min&&x<WORLD.max&&z>=WORLD.min&&z<WORLD.max?`${Math.floor((x-WORLD.min)/125)}:${Math.floor((z-WORLD.min)/125)}`:null;
      if(!owners.has(key))owners.set(key,[]);owners.get(key).push(a,d,b,b,d,e);
    }yield;}
    let groupCount=0;
    for(const [key,list]of owners){groups.push({key,start:indices.length,count:list.length});for(const index of list)indices.push(index);if(++groupCount%16===0)yield;}
    const g=new THREE.BufferGeometry(); g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3)); g.setIndex(indices);
    try{yield* vertexNormalsSteps(THREE,g);g.computeBoundingSphere();}catch(error){g.dispose();throw error;}
    const m=new THREE.Mesh(g,distantMaterial); m.name='distant-snow-basin'; m.frustumCulled=false; root.add(m);
    const hidden=new Set(streamer.values().map(chunk=>chunk.key));
    distant={ mesh:m,geometry:g,source:g.index.array.slice(),groups,hidden };
    distantDirty=true;wake();
  }
  // Coverage must finish before detail work can monopolize frame slices.
  void work.generator(buildDistant(),{signal:constructionAbort.signal,priority:-50000}).catch(error=>{if(!closed){startupError=`Far terrain unavailable: ${error.message||error}`;wake();}});
  // Chunks stream in and out continuously while driving, so rebuilding the
  // backdrop index on every event made it flash. Mark it dirty and rebuild at
  // most once per frame, just before rendering.
  let distantDirty=false;
  function maskDistant(key,hide){
    if(closed||!distant)return;
    const had=distant.hidden.has(key);
    if(had===hide) return;              // no actual change
    if(hide)distant.hidden.add(key);else distant.hidden.delete(key);
    distantDirty=true;
  }
  function flushDistant() {
    if(!distantDirty||!distant) return;
    distantDirty=false;
    const count=maskDistantCells(distant.geometry.index.array,distant.source,distant.groups,distant.hidden);
    distant.geometry.index.needsUpdate=true;
    distant.geometry.setDrawRange(0,count);
  }
  // Opaque frosted shore ice keeps the existing 512px data texture; the open
  // water is one lightweight GPU surface with a simpler LOW shader variant.
  const icePixels=new Uint8Array(512*512*4);
  function* buildIcePixels(){for(let y=0;y<512;y++){for(let x=0;x<512;x++){
    const px=x/512*16,py=y/512*16,ix=Math.floor(px),iy=Math.floor(py);let first=Infinity,second=Infinity;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const a=ix+dx,b=iy+dy,d=Math.hypot(px-a-.15-hash2(a,b,17)*.7,py-b-.15-hash2(a,b,23)*.7);if(d<first){second=first;first=d;}else if(d<second)second=d;}
    const crack=Math.exp(-(((second-first)*55)**2)),frost=Math.min(1,Math.max(0,(fbm(x*.025,y*.025)-.27)*2.7));
    icePixels.set([Math.min(255,94+110*frost+35*crack),Math.min(255,151+85*frost+28*crack),Math.min(255,185+65*frost+22*crack),255],(y*512+x)*4);
  }yield;}}
  const lakeTexture=new THREE.DataTexture(icePixels,512,512);lakeTexture.colorSpace=THREE.SRGBColorSpace;lakeTexture.magFilter=THREE.LinearFilter;lakeTexture.minFilter=THREE.LinearMipmapLinearFilter;lakeTexture.generateMipmaps=true;lakeTexture.needsUpdate=true;
  const lakeMaterial=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.48,metalness:.04,map:lakeTexture,bumpMap:lakeTexture,bumpScale:.035});
  const lakeIceGeometry=createLakeIceGeometry(THREE);
  const lakeMesh=new THREE.Mesh(lakeIceGeometry,lakeMaterial);lakeMesh.name='frozen-lake-ice';lakeMesh.visible=false;root.add(lakeMesh);
  void work.generator(buildIcePixels(),{signal:constructionAbort.signal,priority:10})
    .then(()=>prepareTextures(lakeMesh)).then(()=>{lakeMesh.visible=true;wake();}).catch(()=>{});
  // Pinewood Pond: a small unfrozen pond reusing the lake's water shader pair,
  // so it costs one extra draw call and no new material code.
  const pondGeometry=createPondWaterGeometry(THREE);
  const lakeWaterHigh=createLakeWaterMaterial(THREE,{low:false}),lakeWaterLow=createLakeWaterMaterial(THREE,{low:true});
  const pondMesh=new THREE.Mesh(pondGeometry,lakeWaterHigh);
  pondMesh.name='pinewood-pond-water'; root.add(pondMesh);
  const lakeGeometry=createLakeWaterGeometry(THREE);
  const lakeWaterMesh=new THREE.Mesh(lakeGeometry,lakeWaterHigh);lakeWaterMesh.name='frozen-lake-water';root.add(lakeWaterMesh);
  let lakeWaterActive=false,lakeWaterTime=0,lakeWaterMaterialLow=false;
  const lakeFrustum=new THREE.Frustum(),lakeProjection=new THREE.Matrix4(),lakeSphere=new THREE.Sphere(
    new THREE.Vector3(LAKE_SHAPE.x,LAKE_WATER_LEVEL,LAKE_SHAPE.z),Math.max(LAKE_SHAPE.rx,LAKE_SHAPE.rz)*1.36);
  function syncLakeWaterMaterial() {
    const low=quality.settings.name==='low';
    lakeWaterMaterialLow=low;
    lakeWaterMesh.material=pondMesh.material=low?lakeWaterLow:lakeWaterHigh;
    for(const material of [lakeWaterHigh,lakeWaterLow]) {
      material.uniforms.uTime.value=lakeWaterTime;
      material.uniforms.uFogNear.value=quality.settings.fogNear;
      material.uniforms.uFogFar.value=quality.settings.fogFar;
    }
  }
  function lakeWaterVisible() {
    camera.updateMatrixWorld();
    lakeProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    lakeFrustum.setFromProjectionMatrix(lakeProjection);
    return lakeFrustum.intersectsSphere(lakeSphere);
  }
  syncLakeWaterMaterial();
  fog.near=quality.settings.fogNear; fog.far=quality.settings.fogFar;
  camera.far=Math.max(camera.far,6500); camera.updateProjectionMatrix();
  // Clip overlays at the actual deck perimeter, not a segment-centre test
  // which could leave a three-metre road triangle across the wooden planks.
  const deckMasks=BRIDGES.map(b=>{
    const poly=[[-b.halfWidth,-b.halfSpan],[b.halfWidth,-b.halfSpan],[b.halfWidth,b.halfSpan],[-b.halfWidth,b.halfSpan]].map(([t,s])=>({x:b.x+b.cos*t+b.sin*s,z:b.z-b.sin*t+b.cos*s}));
    return {poly,bounds:polygonBounds(poly)};
  });
  const constructionWork=work;
  async function build(c,signal) {
    let priority=-20000;
    const work={
      // Re-evaluate urgent/current-cell priority when each slice is selected,
      // including work that was already queued before a turn or blocked step.
      run:(fn,options={})=>constructionWork.run(fn,{priority:()=>chunkPriority(c)+priority,lane:priority<0?'terrain':'scenery',...options}),
      generator:(iterator,options={})=>constructionWork.generator(iterator,{priority:()=>chunkPriority(c)+priority,lane:priority<0?'terrain':'scenery',...options}),
    };
    const content=(mobile?await work.run(()=>sceneryForCell(c),{signal}):sceneryForCell(c)) || { terrain:false };
    const object=new THREE.Group(),scenery=new THREE.Group(),geometries=[],placed=[],materials=[];
    scenery.name='chunk-scenery';object.add(scenery);
    object.position.set(c.centerX,0,c.centerZ); object.name=`chunk-${c.key}`;
    let disposed=false;
    const result={ key:c.key,object,scenery,lod:null,flags:null,armory:null,collision:null,barrels:[],signal,terrainReady:false,collisionReady:false,visualReady:false,visualJobs:[],visibleAssets:new Set(),dispose() { if(disposed)return;disposed=true;object.removeFromParent(); if(frostArmories.get(c.key)===result.armory)frostArmories.delete(c.key); geometries.forEach(g=>g.dispose()); placed.forEach(item=>item.dispose()); materials.forEach(m=>m.dispose()); result.flags=null; } };
    function ownGeometry(geometry){
      if(disposed||signal.aborted){geometry?.dispose();throw new Error('Chunk cancelled');}
      if(geometry)geometries.push(geometry);return geometry;
    }
    function visualJob(id,stage,run,requires=()=>true,essential=stage==='scenery'){result.visualJobs.push({id,stage,run,requires,essential,done:false,pending:false,retryAt:0,error:null});}
    function changed(){finishChunkVisuals(result,c);wake();}
    try {
      if(hasTestTerrain(c))await winterSurfaces.ready;
      if(signal.aborted)throw new Error('Chunk cancelled');
      result.collision=await work.run(()=>mobile?shapesAtCell(c):shapesForChunk(c),{signal});
      if (content.terrain) {
        const lod=new THREE.LOD(); lod.name='terrain-lod';
        async function terrainLevel(segments,lane){
          const levelWork={
            run:(fn,options={})=>work.run(fn,{...options,lane}),
            generator:(iterator,options={})=>work.generator(iterator,{...options,lane}),
          };
          const geometry=ownGeometry(await levelWork.generator(createTerrainGeometrySteps(THREE,c,segments),{signal}));
          const surface=new THREE.Group(),mesh=new THREE.Mesh(geometry,winterSurfaces.snowFor(c)); mesh.name=`snow-${segments}`; surface.add(mesh);
          const roadMasks=[...deckMasks,...LAKE_SURFACE_MASKS];
          for (const path of content.roads || []) {
            const road=await levelWork.generator(createRoadGeometrySteps(THREE,path,c,path.width||8,
              (x,z)=>Math.max(gridHeightAt(x,z,segments),nearBridge(x,z,24,6)?roadHeightAt(x,z):-Infinity),
              ROAD_LIFT,()=>false,{terrainSegments:segments,masks:roadMasks}),{signal});
            if (road) { ownGeometry(road); colorRoad(road,c,surface,segments); surface.add(new THREE.Mesh(road,winterSurfaces.roadFor(c))); }
            roadMasks.push(...roadPolygons(path,path.width||8));
          }
          // Trail and polished ice patches follow the rendered terrain grid.
          const trailArgs=[THREE,trailPoints(c),c,(x,z)=>gridHeightAt(x,z,segments),2.5,TRAIL_LIFT,{terrainSegments:segments,masks:[...deckMasks,...LAKE_SURFACE_MASKS]}];
          const trail=mobile?await levelWork.generator(createSnowTrailSteps(...trailArgs),{signal}):await levelWork.run(()=>createSnowTrail(...trailArgs),{signal});
          if (trail) { ownGeometry(trail); surface.add(new THREE.Mesh(trail,overlayMaterial)); }
          const ribbonMasks=[...deckMasks,...LAKE_SURFACE_MASKS];
          for (const path of [...SETTLEMENT_PATHS,...REGIONAL_PATHS]) {
            if(!pathTouchesCell(path,c))continue;
            const ribbon=await levelWork.generator(createRoadGeometrySteps(THREE,path,c,2.4,(x,z)=>gridHeightAt(x,z,segments),RIBBON_LIFT,()=>false,{terrainSegments:segments,masks:ribbonMasks}),{signal});
            if (ribbon) {
              const count=ribbon.attributes.position.count,colors=[];
              for(let i=0;i<count;i++) colors.push(.52,.66,.74);
              ribbon.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
              ownGeometry(ribbon); surface.add(new THREE.Mesh(ribbon,overlayMaterial));
            }
            ribbonMasks.push(...roadPolygons(path,2.4));
          }
          for (let i=0;i<ICE_PATCHES.length;i++) {
            const [cx,cz,rx,rz,seed]=ICE_PATCHES[i];
            if (cx+rx<c.minX||cx-rx>c.maxX||cz+rz<c.minZ||cz-rz>c.maxZ) continue;
            const patch=await levelWork.run(()=>createGroundPatch(THREE,c,segments,cx,cz,rx,rz,[.56,.80,.93],.14,seed,[...roadMasks,...ribbonMasks,...roadPolygons(trailPoints(c),2.5)]),{signal});
            if (patch) { ownGeometry(patch); surface.add(new THREE.Mesh(patch,iceMaterial)); }
          }
          for (const patch of LAKE_GROUND_PATCHES) {
            if (patch.x+patch.rx<c.minX||patch.x-patch.rx>c.maxX||patch.z+patch.rz<c.minZ||patch.z-patch.rz>c.maxZ) continue;
            const ground=await levelWork.run(()=>createGroundPatch(THREE,c,segments,patch.x,patch.z,patch.rx,patch.rz,patch.color,patch.clearance,patch.seed,[...roadMasks,...ribbonMasks]),{signal});
            if (ground) { ownGeometry(ground); surface.add(new THREE.Mesh(ground,overlayMaterial)); }
          }
          return surface;
        }
        // Attach the physics-matching primary surface and roads first. The
        // secondary LOD is detached until complete and never gates A/B.
        lod.addLevel(await terrainLevel(mobile?16:32,'terrain'),0);
        object.add(lod);result.lod=lod;
        visualJob('terrain-secondary','detail',async()=>{
          const surface=await terrainLevel(8,'detail');
          if(signal.aborted)throw new Error('Chunk cancelled');
          surface.visible=false;lod.addLevel(surface,quality.settings.lodDistance);
          lod.userData.applied=false;delete lod.userData.sphere;changed();
        });
      }
      // A/B are model-independent. The streamer attaches terrain, roads and
      // complete collision descriptors as soon as this function returns.
      result.terrainReady=Boolean(result.lod);result.collisionReady=true;
      // The existing valid far model is the initial representation at EVERY
      // distance. Near geometry can fail without removing that representation.
      function enqueueLOD(descriptor,options={},decorate=()=>{},onVisible=()=>{}){
        let fallback=null;
        const farIndex=descriptor.levels.length-1;
        async function level(index){
          let item;
          try{
            const lane=index===farIndex?'scenery':'detail';
            const levelWork={run:(fn,o={})=>work.run(fn,{...o,lane}),generator:(iterator,o={})=>work.generator(iterator,{...o,lane})};
            const make=level=>createInstancedLOD(THREE,assets,{...descriptor,levels:[descriptor.levels[level]]},{x:c.centerX,z:c.centerZ},signal,{...options,work:levelWork});
            try{item=await make(index);}
            catch(error){
              // A failed lightweight file need not leave a solid obstacle
              // invisible if its other existing valid LOD remains available.
              if(index!==farIndex||farIndex===0||signal.aborted)throw error;
              item=await make(0);
            }
            await prepareTextures(item.object,signal,priority,lane);
            if(signal.aborted)throw new Error('Chunk cancelled');
            decorate(item.object);
            if(mobile)await prepareMobilePrograms(item.object,signal,lane);
            if(signal.aborted)throw new Error('Chunk cancelled');
            placed.push(item);
            if(index===farIndex){fallback=item;scenery.add(item.object);}
            else{
              fallback.object.levels[0].distance=options.farDistance||quality.settings.propDistance;
              fallback.object.addLevel(item.object,0);
              fallback.object.userData.applied=false;
            }
            onVisible(item,index===farIndex);changed();
          }catch(error){item?.dispose();throw error;}
        }
        visualJob(descriptor.name,'scenery',()=>level(farIndex),()=>true,options.essential!==false);
        if(farIndex>0)visualJob(`${descriptor.name}:detail`,'detail',()=>level(0),()=>Boolean(fallback));
      }
      if(signal.aborted)throw new Error('Chunk cancelled');
      // Display leases remain chunk-owned; B-01 readiness tracks attachment separately.
      if(content.frostArmory?.length){
        try {
          const display=createFrostArmoryDisplay(THREE,assets,content.frostArmory,{x:c.centerX,z:c.centerZ},
            (x,z)=>gridHeightAt(x,z,mobile?16:32),wake);
          placed.push(display);scenery.add(display.object);result.armory=display;
        } catch(error){
          if(!startupComplete&&spawnKeys.has(c.key))startupError=`Frost Armory display unavailable: ${error.message||error}`;
          console.warn('Frost Armory display unavailable',error);
        }
      }
      // Pond dock, sign and trail: only the cells the pond touches.
      if (POND_DOCK_APPLIES(c)) {
        const dockGeo=await work.run(()=>buildPondDockGeometry(THREE,heightAt),{signal});
        if (dockGeo) { geometries.push(dockGeo); const m=new THREE.Mesh(dockGeo,lakeWoodMaterial); m.name=`pond-dock-${c.key}`; object.add(m); }
        const signGeo=await work.run(()=>buildPondSignGeometry(THREE),{signal});
        if (signGeo) { geometries.push(signGeo); const m=new THREE.Mesh(signGeo,overlayMaterial); m.name=`pond-sign-${c.key}`; object.add(m); }
      }
      const structures=lakeStructuresForCell(c);
      if (structures.length) {
        const geometry=await work.run(()=>buildLakeStructuresGeometry(THREE,c,structures,(x,z)=>heightAt(x,z)),{signal});
        if (geometry) { geometries.push(geometry); const mesh=new THREE.Mesh(geometry,lakeWoodMaterial); mesh.name=`lake-structures-${c.key}`; object.add(mesh); }
      }
      priority=100; // C/D yield to the reserved terrain/collision work lane.
      if(hasTestTerrain(c))visualJob('B01-winter-grass','detail',async()=>{
        const batch=await winterGrass.create(c,mobile?16:32,work,signal);
        if(!batch)return;
        if(signal.aborted){batch.dispose();throw new Error('Chunk cancelled');}
        try{if(mobile)await prepareMobilePrograms(batch.object,signal,'detail');if(signal.aborted)throw new Error('Chunk cancelled');}
        catch(error){batch.dispose();throw error;}
        placed.push(batch);scenery.add(batch.object);changed();
      });
      const contacts=[...(content.trees || []).map(t=>({...t,r:3*t.scale})),...(content.props || []).map(p=>({...p,r:(p.id==='cabin'?3.3:p.id==='truck'?2.2:p.id==='barrel'?.55:1.2)*p.scale}))];
      if(contacts.length) visualJob('contacts','detail',async()=>{
        const mesh=new THREE.InstancedMesh(shadowGeometry,shadowMaterial,contacts.length),dummy=new THREE.Object3D();
        placed.push({dispose(){mesh.dispose();}});
        function* contactMatrices(){for(let i=0;i<contacts.length;i++) {
          const p=contacts[i];dummy.position.set(p.x-c.centerX,gridHeightAt(p.x,p.z,mobile?16:32)+.08,p.z-c.centerZ);
          dummy.rotation.set(-Math.PI/2,0,0);dummy.scale.set(p.r*2,p.r*2,1);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);
          if(i%16===15)yield;
        }}
        await work.generator(contactMatrices(),{signal,lane:'detail'});
        if(signal.aborted)throw new Error('Chunk cancelled');
        mesh.computeBoundingSphere();scenery.add(mesh);changed();
      });
      // Instanced trees: 2 shared draws per species per active LOD. The pine
      // draw is unchanged; oaks and dead trees use their own lightweight GLBs.
      if (content.trees?.length) {
        for(const descriptor of treeDescriptors(content.trees)) {
          const isPine=descriptor.name==='props-pines';
          const tint=isPine?p=>{ const n=fbm(p.x/11+3,p.z/11+7); return hasTestTerrain(c)?[.81+n*.15,.90+n*.09,.91+n*.08]:[0.72+n*.18,0.86+n*.12,0.87+n*.12]; }
            :p=>{ const n=fbm(p.x/11+3,p.z/11+7); return [0.92+n*.1,0.88+n*.1,0.84+n*.12]; };
          enqueueLOD(descriptor,
            {farDistance:quality.settings.propDistance,surface:(x,z)=>gridHeightAt(x,z,mobile?16:32),colorVariation:tint,sink:isPine?-.16:0},object=>{
          object.userData.rangeFactor=isPine?1:.8;
          // Gentle crown sway. The trunk stays planted because the shader masks
          // the bend from 0 at the base to full at the crown.
          patchSwayObject(object, {
            height: isPine ? 6.5 : 8.6,
            base: isPine ? 1.6 : 2.0,
            amount: isPine ? 0.11 : 0.16,
          });
          },()=>result.visibleAssets.add(isPine?'tree':descriptor.name==='props-oak'?'oak':'deadTree'));
        }
      }
      // Group authored props per asset into instanced, two-level LOD draws.
      if (content.props?.length) {
        const by={};
        for (const p of content.props) (by[p.id] ||= []).push(p);
        const placementLevels={};
        for (const id of Object.keys(by)) placementLevels[id]=[{ id:`${id}:mid`,mesh:ASSET_SPECS[id].mesh }];
        const { id:firstId,...rest }=by;
        // One LOD per asset keeps rare hand-placed hero props at the crisp
        // near mesh and switches distant ones to the reduced mesh together.
        for (const [id,list] of Object.entries(by)) {
          const levels=[{ [id]:{ id:`${id}:mid`,mesh:ASSET_SPECS[id].mesh } },{ [id]:{ id:`${id}:far`,mesh:ASSET_SPECS[id].mesh } }];
          enqueueLOD({name:`props-${id}`,levels,placements:{[id]:list}},{farDistance:quality.settings.propDistance,surface:(x,z)=>gridHeightAt(x,z,mobile?16:32)-.08,sink:0},object=>{
          object.userData.rangeFactor=id==='fence'?.2:id==='wall'?.35:['sign','barrel','boulder','fallen','streetlight'].includes(id)?.45:1;
          if(id==='streetlight') patchLampObject(object);
          if(id==='flag')patchFlagObject(object);
          },(item,first)=>{
          result.visibleAssets.add(id);
          if (id==='flag'&&first) {
            const surfaceY=(x,z)=>gridHeightAt(x,z,mobile?16:32)-.08;
            result.flags=(result.flags||[]).concat(list.map(p=>{
              const scale=p.scale ?? 1;
              return { x:p.x,y:(p.y ?? surfaceY(p.x,p.z))+1.6*scale,z:p.z,r:1.9*scale };
            }));
          }
          if(id==='barrel')registerBarrelChunk(c,item,list);
          });
        }
      }
      // Phase 04.2O: crashed aircraft. Two sites share one GLB, one material and
      // one texture; each is a 2-level LOD (mid detail near, silhouette far).
      const crashes=crashAircraftForCell(c);
      if (crashes.length) {
        const lods=[];
        async function aircraftLevel(detail){
          const lease=acquireAssetLease(assets,`crashedAirplane:${detail?'mid':'far'}`,signal);
          try{
            const template=await lease.promise;
            await prepareTextures(template.scene,signal,100,detail?'detail':'scenery');
            if(detail&&(!startupComplete||respawnRequest?.cellKeys.has(c.key))){
              // Textures are already uploaded; precompile the shader too so the
              // first revealed respawn frame cannot show an untextured LOD or stall.
              try{await renderer.compileAsync?.(template.scene,camera,scene);}catch{/* render-time compile fallback */}
            }
            if(signal.aborted)throw new Error('Chunk cancelled');
            placed.push({dispose:lease.release});
            for(const [index,site]of crashes.entries()){
              const wrap=new THREE.Group();wrap.add(template.scene.clone(true));
              wrap.position.set(site.x-c.centerX,site.y,site.z-c.centerZ);
              wrap.rotation.set(site.pitch,site.yaw,site.roll,'YXZ');wrap.scale.setScalar(site.scale);
              wrap.traverse(n=>{if(n.isMesh){n.castShadow=false;n.receiveShadow=false;}});
              if(!detail){const lod=new THREE.LOD();lod.name=`crash-${site.id}`;lod.userData.rangeFactor=1.4;lod.addLevel(wrap,0);lods.push(lod);scenery.add(lod);}
              else{const lod=lods[index];lod.levels[0].distance=Math.max(180,quality.settings.propDistance*1.8);lod.addLevel(wrap,0);lod.userData.applied=false;}
            }
            result.visibleAssets.add('crashedAirplane');changed();
          }catch(error){lease.release();throw error;}
        }
        visualJob('crashedAirplane','scenery',()=>aircraftLevel(false));
        // Only the initial visible aircraft needs its textured near LOD before reveal.
        visualJob('crashedAirplane:detail','detail',()=>aircraftLevel(true),()=>lods.length===crashes.length,
          Math.hypot(c.centerX-playMode.spawn.x,c.centerZ-playMode.spawn.z)<180);
      }
      const cellRods=LAKE_RODS.filter(rod=>cellAt(rod.x,rod.z)?.key===c.key);
      if (cellRods.length) {
        const levels=[{rod:{id:'rod:mid',mesh:ASSET_SPECS.rod.mesh}},{rod:{id:'rod:far',mesh:ASSET_SPECS.rod.mesh}}];
        const placements={rod:cellRods.map(rod=>({...rod,y:rod.base.y}))};
        enqueueLOD({name:'lake-rods',levels,placements},
          {farDistance:quality.settings.propDistance,surface:(x,z)=>gridHeightAt(x,z,mobile?16:32),sink:0,essential:false},object=>{object.userData.rangeFactor=.85;});
      }
      for (const descriptor of content.instances || []) visualJob(descriptor.id,'scenery',async()=>{
        const item=await createCachedInstanceBatch(THREE,assets,descriptor,{x:c.centerX,z:c.centerZ},signal);
        try{await prepareTextures(item.object,signal,100);if(signal.aborted)throw new Error('Chunk cancelled');placed.push(item);scenery.add(item.object);changed();}
        catch(error){item.dispose();throw error;}
      });
      // Only the shared terrain/road textures are required for A/B. No model
      // download or detailed texture is awaited by this critical build.
      await prepareTextures(object,signal,chunkPriority(c)-20000);
      if(mobile)await prepareMobilePrograms(object,signal,'terrain');
      if(signal.aborted)throw new Error('Chunk cancelled');
      return result;
    } catch (error) { result.dispose(); throw error; }
  }
  // C/D use separate bounded slots; at least one is always reserved for first
  // representations, so a slow detail load cannot consume every scenery slot.
  function pumpScenery(){
    if(closed||sceneryInFlight>=2)return;
    const request=respawnRequest;
    const focus=request?{x:request.x,z:request.z}:playMode.player?.position||playMode.spawn,time=performance.now(),home=cellAt(focus.x,focus.z);
    const candidates=streamer.values().flatMap(chunk=>{
      const cell=cellAt(chunk.object.position.x,chunk.object.position.z);
      const adjacent=home&&cell&&Math.abs(home.x-cell.x)<=1&&Math.abs(home.z-cell.z)<=1;
      const priority=chunkPriority(cell),distance=Math.hypot(chunk.object.position.x-focus.x,chunk.object.position.z-focus.z);
      const upcoming=streamer.isUpcoming(chunk.key)||streamer.isUrgent(chunk.key);
      const required=request?.jobs.get(chunk.key);
      return chunk.visualJobs.filter(job=>!job.done&&!job.pending&&job.retryAt<=time&&job.requires()&&(startupComplete||job.essential||required?.has(job.id))).map(job=>{
        const needed=required?.has(job.id)===true;
        return {chunk,job,priority,distance,
          rank:needed?0:job.essential?(adjacent?0:upcoming?1:3):job.stage==='detail'&&chunk.key===home?.key?2:4,
          solidOrder:job.id==='props-bridge'?0:/^props-(house|cabin|survivalBunker|militaryBunker|wall|gas)/.test(job.id)?1:2};
      });
    });
    // Solid first representations locally and along the signed travel corridor
    // precede detail. Startup runs only its required representations, not D.
    candidates.sort((a,b)=>a.rank-b.rank||a.priority-b.priority||a.distance-b.distance||a.solidOrder-b.solidOrder);
    for(const {chunk,job}of candidates){
      if(sceneryInFlight>=2)break;
      if(job.stage==='detail'&&detailInFlight>=1)continue;
      job.pending=true;sceneryInFlight++;if(job.stage==='detail')detailInFlight++;
      Promise.resolve().then(()=>{if(chunk.signal.aborted)throw new Error('Chunk cancelled');return job.run();}).then(()=>{job.done=true;job.error=null;chunk.visualReady=chunk.visualJobs.every(j=>j.done);}).catch(error=>{
        if(!closed&&!chunk.signal.aborted){job.error=String(error.message||error);job.retryAt=performance.now()+5000;}
      }).finally(()=>{job.pending=false;sceneryInFlight--;if(job.stage==='detail')detailInFlight--;if(!closed)wake();});
    }
  }
  function colorRoad(road,c,surface,segments) {
    const p=road.attributes.position,colors=[]; for (let i=0;i<p.count;i++) { const wx=p.getX(i)+c.centerX,wz=p.getZ(i)+c.centerZ,t=roadTint(wx,wz); colors.push(t[0],t[1],t[2]); }
    road.setAttribute('color',new THREE.Float32BufferAttribute(colors,3)); return road;
  }
  function trailPoints(c) {
    const pts=[]; for (let x=c.minX;x<=c.maxX;x+=6.25) pts.push({x,z:trailZ(x)});
    // Add slight meander samples to avoid long straight lines.
    return pts;
  }
  const visibleFrustum=new THREE.Frustum(),visibleProjection=new THREE.Matrix4(),visibleBox=new THREE.Box3();
  // Phase 6: lightweight optional performance readout (P key). Purely a
  // diagnostic: it reads snapshots and renderer.info at 2 Hz and never drives
  // gameplay or the quality governor.
  let perfVisible=false,perfElement=null,lastPerfMs=0,fpsAverage=0,perfLastFrame=0,perfFrames=0,perfElapsed=0;
  function ensurePerfElement() {
    if (perfElement || !doc?.createElement) return;
    perfElement=doc.createElement('div');perfElement.id='survival-perf';perfElement.hidden=true;
    Object.assign(perfElement.style,{position:'fixed',left:'12px',bottom:'12px',zIndex:40,maxWidth:'calc(100% - 24px)',overflowWrap:'anywhere',
      font:'12px/1.5 monospace',padding:'6px 10px',background:'rgba(8,27,38,.78)',color:'#d2edf4',
      borderRadius:'6px',pointerEvents:'none',whiteSpace:'pre-wrap'});
    (doc.querySelector('#survival')||doc.body).append(perfElement);
  }
  function setPerfVisible(value) {
    if(mobile&&perfVisible===Boolean(value))return;
    perfVisible=Boolean(value);ensurePerfElement();
    if(mobile){perfLastFrame=0;perfFrames=0;perfElapsed=0;lastPerfMs=0;}
    if (perfElement) { perfElement.hidden=!perfVisible; if(!perfVisible) perfElement.textContent=''; }
    wake();
  }
  function updatePerf(dt,time) {
    if(!perfVisible||!perfElement)return;
    if(mobile){
      if(perfLastFrame&&time>perfLastFrame){perfElapsed+=time-perfLastFrame;perfFrames++;}
      perfLastFrame=time;
      if(time-lastPerfMs<500||!perfFrames)return;
      lastPerfMs=time;fpsAverage=perfFrames*1000/perfElapsed;
      const info=renderer.info?.render||{},pending=streamer.pendingJobs()+work.snapshot().queued+sceneryInFlight;
      perfElement.textContent=`${Math.round(fpsAverage)} FPS · ${(perfElapsed/perfFrames).toFixed(1)} ms · ${info.calls||0} draws · ${(info.triangles||0).toLocaleString()} tris · ${pending} pending streaming jobs`;
      perfFrames=0;perfElapsed=0;return;
    }
    if(dt>0) fpsAverage=fpsAverage?fpsAverage*.9+(1/dt)*.1:1/dt;
    if(time-lastPerfMs<500)return;
    lastPerfMs=time;
    const chunks=streamer.snapshot(),cache=assets.snapshot?.()||{},info=renderer.info?.render||{};
    const p=playMode.player?.position||playMode.spawn;
    const coverage=boundaryState(p.x,p.z,4).map(c=>`${c.key} ${c.state} terrain=${c.visibleTerrain} C=${c.sceneryReady?'ready':'loading'}`).join(' | ');
    const block=lastBoundaryBlock?`last block ${lastBoundaryBlock.from} -> (${lastBoundaryBlock.target.x.toFixed(1)}, ${lastBoundaryBlock.target.z.toFixed(1)}) ${lastBoundaryBlock.reason}; ${lastBoundaryBlock.cells.map(c=>`${c.key}:${c.state}/${c.visibleTerrain}`).join(' ')} (${Math.round((time-lastBoundaryBlock.time)/1000)}s ago)`:'last block: none';
    perfElement.textContent=`${Math.round(fpsAverage)} FPS · ${(1000/Math.max(1,fpsAverage)).toFixed(1)} ms · ${info.calls||0} draws · ${(info.triangles||0).toLocaleString()} tris · ${chunks.loaded} chunks · ${((cache.estimatedTextureBytes||0)/1048576).toFixed(1)} MiB textures\n${coverage}\nA/B ${chunks.preparationMs} ms · models ${sceneryInFlight}/2 · far ${distant?'ready':'building'}\n${block}`;
  }
  function chunkPriority(c){
    if(streamer.isUrgent(c.key))return -20000;
    const p=playMode.player?.position||playMode.spawn;
    if(cellAt(p.x,p.z)?.key===c.key||urgentPoint&&cellAt(urgentPoint.x,urgentPoint.z)?.key===c.key)return -10000;
    visibleBox.min.set(c.minX,-100,c.minZ);visibleBox.max.set(c.maxX,600,c.maxZ);
    return visibleFrustum.intersectsBox(visibleBox)?0:90;
  }
  // Startup requires A/B plus the FIRST valid representation of each solid
  // scenery group in the bounded spawn neighborhood. It never waits for D.
  const spawnCells=nearbyCells(playMode.spawn,90).filter(c=>Boolean(sceneryForCell(c)));
  const spawnKeys=new Set(spawnCells.map(c=>c.key));
  // The textured crash-aircraft mid LOD is required whenever the actual hull
  // is inside the current near-LOD range; its far LOD is a grey silhouette.
  function crashNeedsDetail(c,point){
    if(!crashAircraftForCell(c).length)return false;
    const near=Math.max(180,quality.settings.propDistance*1.8);
    return crashAircraftForCell(c).some(site=>Math.hypot(site.x-point.x,site.z-point.z)<near);
  }
  // Fixed metadata-derived denominator: progress does not invent completion or
  // grow as chunk jobs are discovered. No model is downloaded by this census.
  const spawnEssentialJobs=new Map(spawnCells.map(c=>{
    const content=sceneryForCell(c)||{};
    return [c.key,new Set([
      ...treeDescriptors(content.trees||[]).map(d=>d.name),
      ...(content.props||[]).map(p=>`props-${p.id}`),
      ...(crashAircraftForCell(c).length?['crashedAirplane',
        ...(crashNeedsDetail(c,playMode.spawn)?['crashedAirplane:detail']:[])]:[]),
      ...(content.instances||[]).map(d=>d.id),
    ])];
  }));
  let spawnPrepared=false,startupComplete=false,startupError=null;
  function startupSceneryProgress(){
    const loaded=new Map(streamer.values().map(chunk=>[chunk.key,chunk]));
    let done=0,total=0;const failures=[];
    for(const [key,ids]of spawnEssentialJobs)for(const id of ids){
      total++;const jobs=loaded.get(key)?.visualJobs.filter(job=>job.id===id&&job.essential)||[];
      if(jobs.length&&jobs.every(job=>job.done))done++;
      else for(const job of jobs)if(job.error)failures.push({key,id,error:job.error});
    }
    return {done,total,ready:done===total,failures};
  }
  const spawnArmoryDisplays=FROST_ARMORY_DISPLAYS.filter(p=>spawnKeys.has(cellAt(p.x,p.z)?.key));
  function startupArmoryProgress(){
    let done=0,error=null;
    for(const [key,display]of frostArmories){
      if(spawnKeys.has(key))error ||= display.startupProgress().error;
    }
    for(const p of spawnArmoryDisplays){
      if(frostArmories.get(cellAt(p.x,p.z).key)?.isReady(p.id))done++;
    }
    return {done,total:spawnArmoryDisplays.length,ready:done===spawnArmoryDisplays.length,error};
  }
  function respawnEssentialJobs(cells,point){
    return new Map(cells.map(c=>{
      const content=sceneryForCell(c)||{};
      return [c.key,new Set([
        ...treeDescriptors(content.trees||[]).map(d=>d.name),
        ...(content.props||[]).map(p=>`props-${p.id}`),
        ...(crashAircraftForCell(c).length?['crashedAirplane',
          ...(crashNeedsDetail(c,point)?['crashedAirplane:detail']:[])]:[]),
        ...(content.instances||[]).map(d=>d.id),
      ])];
    }));
  }
  function respawnSceneryReady(req){
    if(!req.cells.every(c=>streamer.isReady(c.key)&&chunkShapes.has(c.key)))return false;
    const loaded=new Map(streamer.values().map(chunk=>[chunk.key,chunk]));
    for(const [key,ids]of req.jobs)for(const id of ids){
      const jobs=loaded.get(key)?.visualJobs.filter(job=>job.id===id)||[];
      if(!jobs.length||!jobs.every(job=>job.done))return false;
    }
    return true;
  }
  function respawnArmoryReady(req){
    for(const p of FROST_ARMORY_DISPLAYS){
      const cell=cellAt(p.x,p.z),display=cell&&frostArmories.get(cell.key);
      if(!cell||!req.cellKeys.has(cell.key)||!display)continue;
      const progress=display.startupProgress();
      if(progress.error)continue;
      if(!display.isReady(p.id))return false;
    }
    return true;
  }
  function prepareRespawnVehicles(req){
    if(req.cancelled||req.vehiclesReady||req.vehiclesBusy)return;
    const vehicles=playMode.vehicles;
    if(!vehicles?.prepareNearby){req.vehiclesReady=true;return;}
    req.vehiclesBusy=true;
    Promise.resolve(vehicles.prepareNearby({x:req.x,z:req.z},90,object=>prepareTextures(object,req.signal,100,'detail')))
      .then(()=>{
        req.vehiclesBusy=false;
        if(req.cancelled)return;
        req.vehiclesReady=true;wake();
      },()=>{
        req.vehiclesBusy=false;
        if(!req.cancelled){req.vehiclesRetryAt=performance.now()+1000;wake();}
      });
  }
  function updateRespawnRequest(){
    const req=respawnRequest;
    if(!req||req.cancelled)return;
    streamer.requireFootprint({x:req.x,z:req.z},90,quality.settings);
    if(!req.vehiclesReady&&!req.vehiclesBusy&&performance.now()>=req.vehiclesRetryAt)prepareRespawnVehicles(req);
    for(const [key,display]of frostArmories){
      if(!req.cellKeys.has(key))continue;
      const progress=display.startupProgress?.();
      if(!progress||progress.error||progress.done>=progress.total)continue;
      if(!req.armoryStarted.has(key)){req.armoryStarted.add(key);display.prepare?.();}
    }
  }
  function completeRespawnRequest(req){
    if(respawnRequest!==req)return;
    respawnRequest=null;
    req.cancelled=true;
    req.cleanup?.();
    streamer.releaseFootprint({x:req.x,z:req.z},90);
    for(const [key,display]of frostArmories)if(req.cellKeys.has(key))display.finishPreparation?.();
    req.resolve(true);
  }
  function cancelRespawnRequest(error){
    const req=respawnRequest;
    if(!req)return;
    respawnRequest=null;
    req.cancelled=true;
    req.cleanup?.();
    req.controller.abort();
    streamer.releaseFootprint({x:req.x,z:req.z},90);
    for(const [key,display]of frostArmories)if(req.cellKeys.has(key))display.finishPreparation?.();
    req.reject(error instanceof Error?error:new Error(String(error||'Respawn preparation cancelled')));
  }
  function checkRespawnRequest(){
    const req=respawnRequest;
    if(!req||req.cancelled)return;
    if(!req.vehiclesReady)return;
    if(!respawnSceneryReady(req)||!respawnArmoryReady(req))return;
    completeRespawnRequest(req);
  }
  function prepareRespawn(x,z,signal){
    if(closed||!Number.isFinite(x)||!Number.isFinite(z))return Promise.reject(new Error('Respawn preparation unavailable'));
    if(signal?.aborted)return Promise.reject(new Error('Respawn preparation cancelled'));
    if(respawnRequest)cancelRespawnRequest(new Error('Respawn preparation superseded'));
    const controller=new AbortController();
    const cells=nearbyCells({x,z},90).filter(c=>Boolean(sceneryForCell(c)));
    const req={x,z,cells,cellKeys:new Set(cells.map(c=>c.key)),jobs:respawnEssentialJobs(cells,{x,z}),
      controller,signal:controller.signal,cancelled:false,vehiclesReady:false,vehiclesBusy:false,vehiclesRetryAt:0,armoryStarted:new Set()};
    req.promise=new Promise((resolve,reject)=>{req.resolve=resolve;req.reject=reject;});
    const abort=()=>{if(respawnRequest===req)cancelRespawnRequest(new Error('Respawn preparation cancelled'));};
    if(signal)signal.addEventListener('abort',abort,{once:true});
    req.cleanup=()=>signal?.removeEventListener('abort',abort);
    respawnRequest=req;
    streamer.requireFootprint({x,z},90,quality.settings);
    prepareRespawnVehicles(req);
    wake();
    return req.promise;
  }
  function startupSnapshot(){
    const chunks=spawnCells.filter(c=>streamer.isReady(c.key)).length;
    const vehicles=playMode.vehicles?.startupProgress(playMode.spawn)||{done:0,total:0};
    const failure=streamer.snapshot().failures?.find(f=>spawnKeys.has(f.key));
    const essential=startupSceneryProgress();
    const armory=startupArmoryProgress();
    const total=spawnCells.length+essential.total+3+vehicles.total+armory.total;
    const done=chunks+essential.done+(playMode.player?1:0)+(spawnPrepared?1:0)+(distant?1:0)+vehicles.done+armory.done;
    return {ready:startupComplete,error:startupError||failure?.error||armory.error||null,done,total,
      progress:startupComplete?1:Math.min(.99,done/total),chunks,requiredChunks:spawnCells.length,
      vehicles,essential,armory,label:!playMode.player?'Preparing Lofi…':!spawnPrepared?'Preparing nearby vehicles…':chunks<spawnCells.length?'Building spawn terrain and roads…':!essential.ready?essential.failures.length?'Retrying essential spawn scenery…':`Preparing essential scenery ${essential.done}/${essential.total}…`:!armory.ready?`Preparing Frost Armory ${armory.done}/${armory.total}…`:!distant?'Preparing far terrain coverage…':'Starting Survival…'};
  }
  const streamer=createChunkStreamer({ mobile,available:c=>(startupComplete||spawnKeys.has(c.key))&&Boolean(mobile?contentForCell(c):sceneryForCell(c)),create:build,priority:chunkPriority,
    attach:(chunk,c)=>{
      chunkShapes.set(chunk.key,chunk.collision);probeShapes.delete(chunk.key);
      root.add(chunk.object);
      finishChunkVisuals(chunk,c);
      maskDistant(chunk.key,true);
    },dispose:chunk=>{
      flagChunks.delete(chunk?.key);dropBarrelChunk(chunk?.key);
      if(mobile)chunkShapes.delete(chunk?.key);
      // Restore fallback indices BEFORE releasing the near terrain mesh.
      if(chunk?.object.parent===root){maskDistant(chunk.key,false);flushDistant();}
      chunk?.dispose();
    },onChange:wake });
  function finishChunkVisuals(chunk,c){
      applyLodDistances(chunk.object);
      // Phase 5: cached culling bounds plus hysteresis-controlled LOD state.
      chunk.bounds=new THREE.Sphere();
      if(mobile){mobileBounds(chunk.object,chunk.bounds);chunk.object.traverse(node=>{if(node.isLOD)delete node.userData.sphere;});}
      else new THREE.Box3().setFromObject(chunk.object).getBoundingSphere(chunk.bounds);
      // Refresh after each progressively attached representation, in its world
      // transform; keep the existing margin for shader-driven animation.
      chunk.bounds.radius+=10;
      chunk.lods=[];chunk.object.traverse(node=>{if(node.isLOD&&node.levels[1]){node.autoUpdate=false;node.userData.hysteresisLevel=node.userData.hysteresisLevel??0;chunk.lods.push(node);}});
      updateChunkLods(chunk);
      if(chunk.armory){
        frostArmories.set(chunk.key,chunk.armory);
        if(!startupComplete&&spawnKeys.has(chunk.key))chunk.armory.prepare();
        else if(respawnRequest?.cellKeys.has(chunk.key)){
          respawnRequest.armoryStarted.add(chunk.key);chunk.armory.prepare();
        }
      }
      if (chunk.flags?.length) flagChunks.set(chunk.key,chunk.flags);
  }
  function applyLodDistances(object) {
    object.traverse(node=>{
      if (!node.isLOD || !node.levels[1]) return;
      if (node.name==='terrain-lod' || node.name?.startsWith('props-') || node.name?.startsWith('lake-')) node.levels[1].distance=node.name==='terrain-lod' ? quality.settings.lodDistance : quality.settings.propDistance*(node.userData.rangeFactor||1)*lodScale;
    });
  }
  // Phase 5: 12% hysteresis bands around each far-LOD distance keep a moving
  // camera from flickering between levels at the switch isoval.
  const LOD_HYSTERESIS=0.12;
  function updateChunkLods(chunk) {
    if(!chunk.lods?.length)return;
    for(const lod of chunk.lods){
      const far=lod.levels[1].distance;
      if(!(far>0))continue;
      const sphere=lod.userData.sphere||(lod.userData.sphere=(()=>{const s=new THREE.Sphere();if(mobile)mobileBounds(lod,s);else new THREE.Box3().setFromObject(lod).getBoundingSphere(s);return s;})());
      const distance=camera.position.distanceTo(sphere.center);
      const current=lod.userData.hysteresisLevel??0;
      let level=current;
      const player=playMode.player?.position||playMode.spawn;
      const cell=cellAt(chunk.object.position.x,chunk.object.position.z);
      // Keep the rendered grid equal to the physics sampler under the actor
      // and its collision probes, even at a corner of a cell or on a fast turn.
      if(lod.name==='terrain-lod'&&cell&&distanceToCell(player,cell)<=12)level=0;
      else if(current===0&&distance>far*(1+LOD_HYSTERESIS))level=1;
      else if(current===1&&distance<far*(1-LOD_HYSTERESIS))level=0;
      if(level!==current||!lod.userData.applied){
        lod.userData.hysteresisLevel=level;lod.userData.applied=true;
        for(const [index,entry] of lod.levels.entries())entry.object.visible=index===level;
      }
    }
  }
  let lodScale=1,lodScaleCool=0,culledChunks=0;
  function cullChunks() {
    // Movement updates the chase/orbit camera this frame. Cull against that
    // camera, not the previous frame's view (especially visible on fast turns).
    camera.updateMatrixWorld();
    visibleProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    visibleFrustum.setFromProjectionMatrix(visibleProjection);
    const player=playMode.player?.position||playMode.spawn;
    const home=cellAt(player.x,player.z),homeKey=home?.key;
    culledChunks=0;
    for(const chunk of streamer.values()){
      const cell=cellAt(chunk.object.position.x,chunk.object.position.z);
      const adjacent=home&&cell&&Math.abs(home.x-cell.x)<=1&&Math.abs(home.z-cell.z)<=1;
      const visible=chunk.key===homeKey||adjacent||visibleFrustum.intersectsSphere(chunk.bounds);
      // Only decorative scenery is eligible for whole-cell culling. Terrain
      // and standable procedural surfaces remain coverage even while the far
      // indices beneath this cell are masked.
      chunk.object.visible=true;chunk.scenery.visible=visible;if(!visible)culledChunks++;
      updateChunkLods(chunk);
    }
  }
  function governLodScale() {
    if(quality.settings.level!=='low')return;
    const tris=renderer.info?.render?.triangles||0,time=performance.now();
    if(tris>500000&&time-lodScaleCool>5000&&lodScale>0.6){
      lodScale=Math.max(0.6,Math.round((lodScale-0.1)*100)/100);lodScaleCool=time;
      for(const chunk of streamer.values())applyLodDistances(chunk.object);
    } else if(tris<300000&&time-lodScaleCool>10000&&lodScale<1){
      lodScale=Math.min(1,Math.round((lodScale+0.05)*100)/100);lodScaleCool=time;
      for(const chunk of streamer.values())applyLodDistances(chunk.object);
    }
  }
  // Both gameplay and the development camera must apply the entire tier.
  function applyQualityRevision() {
    if (revision===quality.revision) return;
    revision=quality.revision;
    setFlagWindRange(flagWindRangeFor(quality.settings));
    syncLakeWaterMaterial();
    for (const chunk of streamer.values()) applyLodDistances(chunk.object);
    fog.near=quality.settings.fogNear; fog.far=quality.settings.fogFar;
    lastFocus={ x:Infinity,z:Infinity };
    // Resize/render only after fog, water and existing LODs are synchronized.
    onQuality(quality.settings);
  }
  // B-01 navigation and safe-zone data remain; the old survey-ring visual is removed.
  function keydown(event) {
    if (paused || /INPUT|TEXTAREA/.test(event.target?.tagName || '') || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code==='KeyP' && !event.repeat) { event.preventDefault(); setPerfVisible(!perfVisible); return; }
    const key=cameraKey(event);
    if (key) { event.preventDefault(); keys.add(key); if(!event.repeat)pendingKeys.add(key); wake(); }
  }
  listen(doc,'keydown',keydown); listen(doc,'keyup',event=>keys.delete(cameraKey(event)));
  listen(globalThis.window,'blur',()=>{ keys.clear(); pendingKeys.clear(); dragging=false; });
  listen(doc,'visibilitychange',()=>{ if(doc?.hidden) lakeWaterActive=false; else wake(); });
  listen(controls,'change',wake);
  listen(controls,'start',()=>{ dragging=true; wake(); }); listen(controls,'end',()=>{ dragging=false; });
  listen(home,'click',reset);
  if(qualityButton){qualityButton.textContent='⚙ SETTINGS';qualityButton.setAttribute('aria-label','Settings / pause');}
  listen(qualityButton,'click',()=>playMode.openSettings());
  listen(doc,'keydown',event=>{if(event.code==='Escape'&&!event.repeat&&!paused){playMode.openSettings();}});
  for (const button of doc?.querySelectorAll?.('[data-world-jump]') || []) listen(button,'click',()=>goto(button.dataset.worldJump));
  const viewButton=doc?.querySelector('#world-view');
  if(viewButton)viewButton.textContent='VIEW Â· AERIAL';
  listen(viewButton,'click',()=>{const modes=['aerial','ground','vehicle'];viewMode=modes[(modes.indexOf(viewMode)+1)%3];viewButton.textContent=`VIEW Â· ${viewMode.toUpperCase()}`;goto(currentView);});
  reset();
  function flagsAnimating() {
    if (!flagChunks.size) return false;
    const range=flagWindRangeFor(quality.settings);
    camera.updateMatrixWorld();
    flagProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    flagFrustum.setFromProjectionMatrix(flagProjection);
    for (const flags of flagChunks.values()) for (const flag of flags) {
      flagSphere.center.set(flag.x,flag.y,flag.z); flagSphere.radius=flag.r;
      if (!flagFrustum.intersectsSphere(flagSphere)) continue;
      if (range<=0 || camera.position.distanceTo(flagSphere.center)-flag.r<=range) return true;
    }
    return false;
  }
  // Vehicles supply signed world velocity; the scheduler computes its horizon
  // from preparation latency. Walking and scripted flights retain their offsets.
  const _lead={ x:0, z:0 };
  function streamLead() {
    const p=playMode.player?.position;
    if(!p) { _lead.x=0; _lead.z=0; return _lead; }
    const veh=playMode.vehicles;
    const body=veh?.occupied?.body;
    if(body) {
      const st=body.state;
      const s=Math.sin(st.yaw), c=Math.cos(st.yaw);
      // Same forward/right basis as the vehicle integrator, including reverse.
      _lead.x=s*st.speed+c*st.lateral; _lead.z=c*st.speed-s*st.lateral;
      return _lead;
    }
    // FrostLaunch overrides the streaming focus lead (elevated selection and
    // flight paths), keeping destination chunks loading over long distances.
    const fr=playMode.streamLead?.();
    if(fr) { _lead.x=fr.x; _lead.z=fr.z; return _lead; }
    // Walking: look a little way along the facing direction.
    const f=playMode.player.state?.facing || 0;
    _lead.x=Math.sin(f)*12; _lead.z=Math.cos(f)*12;
    return _lead;
  }

  let lastPlayTime = null;
  function update(dt,time) {
    const elapsed = lastPlayTime === null ? dt : Math.max(0, (time-lastPlayTime)/1000);
    lastPlayTime = time;
    if (closed || paused || doc?.hidden) {
      flagWindActive=false; lakeWaterActive=false;
      // Freeze every environmental animation while Survival is inactive.
      setEnvironmentStrength(0); setLampStrength(0);
      return false;
    }
    const drivingSpeed=Math.abs(playMode.vehicles?.occupied?.body?.state.speed||0);
    const frameMs=quality.snapshot().averageMs||dt*1000;
    const baseBudget=mobile?2:4;
    work.setBudget(mobile?2:frameMs>30?baseBudget:Math.min(6,baseBudget+drivingSpeed/25));
    work.pump();
    streamBlocked=false;urgentPoint=null;
    updatePerf(dt,time);
    camera.updateMatrixWorld();visibleProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);visibleFrustum.setFromProjectionMatrix(visibleProjection);
    governLodScale();
    // Environmental animation runs only for the playing state, and scales with
    // the current quality tier so LOW/mobile devices do less work.
    {
      const q = quality.settings;
      const scale = q.name === 'low' ? 0.35 : q.name === 'medium' ? 0.7 : 1;
      setEnvironmentStrength(scale);
      setLampStrength(scale);
      advanceEnvironment(dt);
      advanceLamps(dt);
    }
    // Register streamed collision before movement is resolved this frame.
    syncCollisionChunks();
    // Third-person play mode owns the camera and LOFI; the orbit rig stays idle.
    const playing=playMode.update(dt, elapsed);
    const armoryAnimating=updateFrostArmories(playing?playMode.player.position:controls.target,dt);
    const winterFocus=playing?playMode.player.position:controls.target;
    winterEnvironmentUniforms.range.value=(WINTER_GRASS_TIERS[quality.settings.name]||WINTER_GRASS_TIERS.low).wind;
    winterGrass.update(winterFocus,quality.settings);
    winterAtmosphere.update(winterFocus,quality.settings,winterFocus.y??heightAt(winterFocus.x,winterFocus.z));
    if(playing) {
      if(respawnRequest)updateRespawnRequest();
      syncCollisionChunks();
      // Predict where the player is heading: streaming from the current point
      // alone gives almost no warning at 110 km/h, which showed up as missing
      // terrain and unloaded collision while driving.
      const lead=streamLead();
      if(mobile){
        const position=playMode.player.position,driving=Boolean(playMode.vehicles?.occupied?.body);
        mobileStreamFocus.x=position.x+(driving?0:lead.x);mobileStreamFocus.z=position.z+(driving?0:lead.z);
        const velocity=driving?lead:zeroVelocity;
        if(mobileStreamGate.due(mobileStreamFocus,velocity,time,quality.revision))streamer.update(mobileStreamFocus,quality.settings,velocity);
      }else if(playMode.vehicles?.occupied?.body){
        streamer.update(playMode.player.position,quality.settings,lead);
      }else{
        // Preserve the scripted-flight focus override and walking presentation.
        streamer.update({x:playMode.player.position.x+lead.x,z:playMode.player.position.z+lead.z},quality.settings,{x:0,z:0});
      }
      streamer.pump();
      pumpScenery();
      syncCollisionChunks();
      if(respawnRequest)checkRespawnRequest();
      // Sample real frame time EVERY playing frame. It used to be sampled only
      // while keys were held or the camera dragged, so adaptive quality never
      // engaged during driving or standing still.
      if (dt > 0) quality.sample(dt * 1000);
      applyQualityRevision();
      const status=doc?.querySelector('#survival-status');
      if(status){const text=streamBlocked?'LOADING SAFE TERRAIN…':'SURVIVAL MODE';if(!mobile||status.textContent!==text)status.textContent=text;}
      cullChunks();
      // One backdrop rebuild per frame at most, after streaming settled.
      flushDistant();
      // Wind must run in REAL gameplay too. This branch returns before the
      // orbit path below, which is where the flag clock used to be advanced -
      // so every flag froze solid the moment play mode took over.
      flagWindActive=flagsAnimating();
      if (flagWindActive) advanceFlagWind(dt);
      lakeWaterActive=lakeWaterVisible();
      if(lakeWaterActive) { lakeWaterTime+=dt;
        lakeWaterHigh.uniforms.uTime.value=lakeWaterTime;
        lakeWaterLow.uniforms.uTime.value=lakeWaterTime; }
      // Dynamic barrels: read the driven vehicle's fresh state, then integrate
      // the active bodies. Sleeping barrels cost nothing.
      const driving=playMode.vehicles?.occupied?.body;
      if(driving) vehicleBarrelImpact(driving.state,driving.type);
      stepBarrels(dt);
      return true;
    }
    // Preserve very short taps across the sleeping renderer's first RAF.
    const input=pendingKeys.size?new Set([...keys,...pendingKeys]):keys,moveDt=pendingKeys.size?Math.max(dt,1/60):dt;
    if (input.size) {
      camera.getWorldDirection(direction); direction.y=0; direction.normalize(); motion.set(0,0,0);
      const forward=Number(input.has('KeyW')||input.has('ArrowUp'))-Number(input.has('KeyS')||input.has('ArrowDown'));
      const side=Number(input.has('KeyD')||input.has('ArrowRight'))-Number(input.has('KeyA')||input.has('ArrowLeft'));
      motion.addScaledVector(direction,forward); motion.x-=direction.z*side; motion.z+=direction.x*side;
      if (motion.lengthSq()) {
        motion.normalize().multiplyScalar(moveDt*(input.has('ShiftLeft')||input.has('ShiftRight')?320:80));
        // Follow ground height so flying is not needed over hills.
        const prevY=roadHeightAt(controls.target.x,controls.target.z);
        controls.target.add(motion); camera.position.add(motion);
        const climb=roadHeightAt(clamp(controls.target.x),clamp(controls.target.z))-prevY;
        camera.position.y+=climb;
      }
    }
    pendingKeys.clear();
    const oldX=controls.target.x,oldZ=controls.target.z;
    controls.target.x=clamp(oldX); controls.target.z=clamp(oldZ);
    camera.position.x+=controls.target.x-oldX; camera.position.z+=controls.target.z-oldZ;
    const newY=roadHeightAt(controls.target.x,controls.target.z)+1.7;
    camera.position.y+=newY-controls.target.y; controls.target.y=newY; controls.update();
    if (dt>0 && (keys.size || dragging)) quality.sample(dt*1000);
    applyQualityRevision();
    if (!startupComplete || Math.hypot(lastFocus.x-controls.target.x,lastFocus.z-controls.target.z)>3) {
      const focus=playMode.active?controls.target:playMode.spawn;
      lastFocus={x:focus.x,z:focus.z};streamer.update(lastFocus,quality.settings);
    }
    streamer.pump();
    pumpScenery();
    maybeStartPlay();
    cullChunks();
    flushDistant();
    flagWindActive=flagsAnimating();
    if (flagWindActive) advanceFlagWind(dt);
    lakeWaterActive=lakeWaterVisible();
    if (lakeWaterActive) {
      lakeWaterTime+=dt;
      lakeWaterHigh.uniforms.uTime.value=lakeWaterTime;
      lakeWaterLow.uniforms.uTime.value=lakeWaterTime;
    }
    const active=keys.size>0 || dragging || work.hasWork() || streamer.hasQueued() || flagWindActive || lakeWaterActive || armoryAnimating;
    if (time-lastHud>180 || !lastHud || (!active && !streamer.snapshot().pending)) {
      lastHud=time;
      const q=quality.snapshot(),state=streamer.snapshot(),region=destinationAt(controls.target.x,controls.target.z)||regionAt(controls.target.x,controls.target.z);
      const status=doc?.querySelector('#survival-status');if(status)status.textContent=region?.name||'Snow wilderness';
      if (readout) readout.textContent=`${region?.name || 'World boundary'} Â· X ${Math.round(controls.target.x)} / Z ${Math.round(controls.target.z)} m Â· ${state.loaded} chunks Â· ${q.level.toUpperCase()} Â· ${renderer.info.render.calls} draws / ${renderer.info.render.triangles.toLocaleString()} tris`;
      if (qualityButton) qualityButton.textContent='⚙ SETTINGS';
    }
    return active || !startupComplete;
  }
  // Late-bound runtime API so play mode always sees the live functions.
  // True when a point is on a packed road or bridge deck: more grip than snow.
  function onRoadAt(x,z) {
    if(onBridgeDeck?.(x,z)) return true;
    return routeDistance(x,z,ROUTES) < 7;
  }
  let prefetchActive=false,prefetchPoint={x:Infinity,z:Infinity};
  // Warm chunks around a FrostLaunch destination without moving the streaming
  // focus (the station stays intact). A new target replaces the previous warm set.
  function prefetchArea(x,z) {
    if(closed||!Number.isFinite(x)||!Number.isFinite(z)) return;
    if(prefetchActive&&Math.hypot(prefetchPoint.x-x,prefetchPoint.z-z)>1)streamer.unpin();
    prefetchPoint={x,z};prefetchActive=true;
    streamer.warm({ x,z },quality.settings,5);
  }
  function clearPrefetch() {
    if(!prefetchActive) return;
    prefetchActive=false; streamer.unpin();
  }
  function boundaryState(x,z,radius=0){
    const keys=new Set(),chunks=streamer.values();
    areaReady(x,z,radius,key=>{keys.add(key);return true;});
    return [...keys].map(key=>{
      const chunk=chunks.find(c=>c.key===key),level=chunk?.lod?.userData.hysteresisLevel||0;
      return {...streamer.inspect(key),visibleTerrain:chunk?.object.visible&&chunk?.lod?'near/'+(level?'8':mobile?'16':'32'):distant&&!distant.hidden.has(key)?'far':'none',
        sceneryReady:Boolean(chunk&&chunk.visualJobs.filter(j=>j.stage==='scenery').every(j=>j.done)),
        modelsPending:chunk?.visualJobs.filter(j=>!j.done).map(j=>({id:j.id,stage:j.stage,error:j.error}))||[]};
    });
  }
  function isAreaReady(x,z,radius=0){return areaReady(x,z,radius,key=>streamer.isReady(key));}
  function canMoveTo(x,z,radius=0){
    const ready=isAreaReady(x,z,radius);
    if(!ready){
      streamBlocked=true;urgentPoint={x,z};
      streamer.requireFootprint({x,z},radius,quality.settings);
      const time=performance.now();
      if(!lastBoundaryBlock||time-lastBoundaryBlock.time>500){
        const p=playMode.player?.position||playMode.spawn;
        lastBoundaryBlock={time,from:cellAt(p.x,p.z)?.key||'outside-world',target:{x,z,radius},reason:cellAt(x,z)?'terrain/roads or collision not attached':'outside-world',cells:boundaryState(x,z,radius)};
      }
    }
    return ready;
  }
  const runtimeApi={ prepareRespawn,isAreaReady,canMoveTo,runStreamWork,prepareTextures,
    armoryStandReady:id=>[...frostArmories.values()].some(display=>display.isReady(id)),
    setPerfVisible,get perfVisible(){return perfVisible;},perfSnapshot:()=>({visible:perfVisible,fps:Math.round(fpsAverage)}),
    keepAreaReady:(x,z)=>streamer.warm({x,z},quality.settings,4),
    prepareOptional:fn=>optionalPreparation.run(fn,{isCancelled:()=>closed}),
    setMapTrackedActor:a=>mapSystem.track(a), collidersNear, platformAt, onRoadAt, setViewMode,
    probeSolidsNear, prefetchArea, clearPrefetch, addCollider, removeCollider };
  playMode.worldRef=runtimeApi;
  mapSystem.setEncounterProvider(()=>playMode.encounterMapState());
  mapSystem.setEncounterScan?.(position=>playMode.beginMapScan?.(position));
  // Suspend gameplay input while the world map is open.
  mapSystem.setOpenListener?.((open,event)=>playMode.setMapOpen?.(open,event));
  // Exposed for deterministic verification only; gameplay never reads it.
  if(typeof globalThis!=='undefined') {
    globalThis.__OHMYGAME_PLAYTEST__=globalThis.__OHMYGAME_PLAYTEST__||{};
    globalThis.__OHMYGAME_PLAYTEST__.snapshot=()=>({ ...playMode.snapshot(), streaming:{...streamer.snapshot(),startup:startupSnapshot(),work:work.snapshot(),blocked:streamBlocked,lastBoundaryBlock,coverage:boundaryState(playMode.player?.position.x??playMode.spawn.x,playMode.player?.position.z??playMode.spawn.z,4),assets:assets.snapshot?.(),rendering:{drawCalls:renderer.info?.render?.calls||0,triangles:renderer.info?.render?.triangles||0,lodScale,culledChunks,perf:{visible:perfVisible,fps:Math.round(fpsAverage)}}},environment:globalThis.__OHMYGAME_PLAYTEST__.environment() });
    // eslint-disable-next-line
    globalThis.__OHMYGAME_PLAYTEST__.reset=()=>{ playMode.player?.spawn(B01.x+16,B01.z-14); };
    // Read-only vehicle state, so the harness can observe driving. Nothing here
    // changes gameplay; it mirrors the snapshot hook above.
    globalThis.__OHMYGAME_PLAYTEST__.vehicle=()=>playMode.vehicles?.snapshot()||null;
    // Read-only FrostHoops session state for live verification.
    globalThis.__OHMYGAME_PLAYTEST__.hoops=()=>playMode.hoops?.snapshot()||null;
    if (import.meta.env?.DEV && new URLSearchParams(globalThis.location?.search).has('ohmygamePlaytest')) {
      globalThis.__OHMYGAME_PLAYTEST__.step=ms=>playMode.hoops?._debug.step(ms);
      globalThis.__OHMYGAME_PLAYTEST__.drag=o=>playMode.hoops?._debug.drag(o);
      // Preview-only hold adapter: the tool cannot hold mouse buttons or two
      // touch pointers. Exercise the real input handlers, not equipment internals.
      if(new URLSearchParams(location.search).has('__equipmentQA')){
        const held=new Map();
        globalThis.__OHMYGAME_PLAYTEST__.setSeed=index=>{
          const stand=FROST_ARMORY_DISPLAYS[Math.max(0,Math.min(4,Math.floor(index)))];
          if(stand)playMode.player?.spawn(stand.x,stand.z-2);
        };
        globalThis.__OHMYGAME_PLAYTEST__.step=command=>{
          if(command===-4){setTimeout(()=>{paused=true;},120);return;}
          if(command>=0){paused=false;wake();return;}
          if(command===-3){
            for(const [action,target]of held){
              const button=action==='aim'?2:0,pointerId=action==='aim'?71:72;
              target.dispatchEvent(mobile?new PointerEvent('pointerup',{bubbles:true,pointerId,button:0,pointerType:'touch'}):
                new MouseEvent('mouseup',{bubbles:true,button}));
            }
            held.clear();return;
          }
          const action=command===-1?'aim':command===-2?'fire':null;if(!action)return;
          const target=mobile?doc.querySelector(`[data-equipment-action="${action}"]`):canvas;
          if(!target)return;held.set(action,target);
          target.dispatchEvent(mobile?new PointerEvent('pointerdown',{bubbles:true,cancelable:true,
            pointerId:action==='aim'?71:72,button:0,pointerType:'touch'}):
            new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:action==='aim'?2:0}));
        };
      }
      // Arm a scripted pointer gesture that runs through the real handlers on
      // subsequent step() calls: __hoopsDrag={"sx":640,"sy":500,"dx":0,"dy":-300,...}
      const dragCfgRaw=new URLSearchParams(globalThis.location?.search).get('__hoopsDrag');
      let dragCfg=null; if (dragCfgRaw) { try { dragCfg=JSON.parse(dragCfgRaw); } catch { /* ignore */ } }
      if (dragCfg) {
        let armed=false;
        const tryArm=()=>{ if (!armed && playMode.hoops?._debug?.armAutoDrag?.(dragCfg)) armed=true; };
        const dragTimer=setInterval(tryArm,250);cleanups.push(()=>clearInterval(dragTimer));
        globalThis.__OHMYGAME_PLAYTEST__.step=ms=>{ tryArm(); playMode.hoops?._debug.step(ms); };
      }
    }
    // Read-only animation clocks, so the harness can prove the environmental
    // shaders are being fed time when the player is actually playing.
    globalThis.__OHMYGAME_PLAYTEST__.environment=()=>({
      landscape:environmentSnapshot(),
      winter:{surfaces:winterSurfaces.snapshot(),grass:winterGrass.snapshot(),weather:winterAtmosphere.snapshot()},
      lamps:lampSnapshot(),
      flagWind:{ ...flagWindSnapshot(), range:flagWindRangeFor(quality.settings), active:flagWindActive, chunks:flagChunks.size },
      quality:quality.settings.name,
    });
  }
  // Start independent character/fleet preparation now, while chunks are built
  // cooperatively. Optional stations/courts remain lazy and are not awaited.
  void playMode.prepare().then(async player=>{
    if(closed||!player)return;
    await playMode.vehicles.prepareNearby(playMode.spawn,90,object=>prepareTextures(object));
    if(closed)return;
    await prepareTextures(player.object);
    if(closed)return;
    spawnPrepared=true;wake();
  }).catch(error=>{if(!closed){startupError=String(error.message||error);wake();}});
  function maybeStartPlay() {
    if(startupComplete||!spawnPrepared||startupError||!distant)return;
    if(!spawnCells.every(c=>streamer.isReady(c.key)&&chunkShapes.has(c.key)))return;
    if(!startupSceneryProgress().ready)return;
    const armory=startupArmoryProgress();
    if(armory.error||!armory.ready)return;
    syncCollisionChunks();
    for(const display of frostArmories.values())display.finishPreparation();
    startupComplete=true;
    playMode.setActive(true);
    lastFocus={x:Infinity,z:Infinity};wake();
  }
  // Phase 04.3: third-person gameplay camera vs the development orbit camera.
  function setViewMode(mode) {
    viewMode=mode==='player'?'player':'aerial';
    controls.enabled=!paused&&viewMode==='aerial';
    if(viewMode==='player') { keys.clear(); pendingKeys.clear(); }
    lastFocus={ x:Infinity,z:Infinity }; wake();
  }

  return {
    audioWeather:()=>winterAtmosphere.snapshot(),
    startupSnapshot,
    setPerfVisible,
    root,controls,update,spawn:{ x:B01.x,y:heightAt(B01.x,B01.z),z:B01.z },
    goto, reset,
    playMode,
    prepareRespawn,
    collidersNear, platformAt, onRoadAt, setViewMode,
    probeSolidsNear, prefetchArea, clearPrefetch, addCollider, removeCollider,
    // Test-only bridge (harmless in production: plain getters).
    playtest: {
      snapshot:()=>playMode.snapshot(),
      teleport:(x,z)=>playMode.player?.spawn(x,z),
      step:(ms)=>{
        if(!playMode.player) return null;
        const rec={ moveX:0,moveY:0,jump:false,sprint:false,crouchToggle:false };
        const steps=Math.max(1,Math.round(ms/16));
        for(let i=0;i<steps;i++) playMode.player.update(1/60,rec);
        return playMode.snapshot();
      },
      input:(patch)=>{
        if(!playMode.player) return null;
        playMode.player.update(1/60,{ moveX:0,moveY:0,jump:false,sprint:false,crouchToggle:false,...patch });
        return playMode.snapshot();
      },
      trigger:(what)=>{
        if(!playMode.player) return null;
        if(what==='hit') playMode.player.triggerHit();
        else if(what==='death') playMode.player.triggerDeath();
        else if(what==='revive') playMode.player.revive();
        return playMode.snapshot();
      },
      setDebugCamera:(v)=>playMode.setDebugCamera(v),
    },
    get cameraMode(){ return viewMode==='player'&&!playMode.debugCamera?'third-person':'aerial'; },
    // Phase 04.2K: the only seam a real character controller needs.
    setMapTrackedActor(actor) { return mapSystem.track(actor); },
    // Clear-name alias for wiring the actual LOFI character later.
    setPlayerActor(actor) { return mapSystem.track({ ...actor, kind:'player' }); },
    takeWaypoint() { return mapSystem.waypoint.get(); },
    clearWaypoint() { mapSystem.waypoint.clear(); },
    map:mapSystem,
    setSettingsPaused(value){if(mobile){perfLastFrame=0;perfFrames=0;perfElapsed=0;}settingsPaused=Boolean(value);paused=externalPaused||settingsPaused;lastPlayTime=null;controls.enabled=!paused;keys.clear();pendingKeys.clear();dragging=false;mapSystem.setActive(!paused);wake();},
    setPaused(value) { if(mobile){perfLastFrame=0;perfFrames=0;perfElapsed=0;}externalPaused=Boolean(value);paused=externalPaused||settingsPaused; lastPlayTime=null; controls.enabled=!paused; dragging=false; keys.clear(); pendingKeys.clear(); if(paused) lakeWaterActive=false;
      mapSystem.setActive(!paused); },
    snapshot:()=>({ dimensions:[WORLD.size,WORLD.size],chunkSize:WORLD.chunkSize,totalPlannedChunks:WORLD.cells**2,
      startup:startupSnapshot(),construction:work.snapshot(),streamBlocked,
      developedRegions:8,viewMode,currentView,testArea:[4000,4000],focus:{ x:controls.target.x,y:controls.target.y,z:controls.target.z },
      region:destinationAt(controls.target.x,controls.target.z)?.id || regionAt(controls.target.x,controls.target.z)?.id || null,quality:quality.snapshot(),chunks:streamer.snapshot(),
      distantTerrain:Boolean(distant?.mesh),
      winter:{surfaces:winterSurfaces.snapshot(),grass:winterGrass.snapshot(),weather:winterAtmosphere.snapshot()},
      flagWind:{ chunks:flagChunks.size,instances:[...flagChunks.values()].reduce((n,list)=>n+list.length,0),active:flagWindActive,range:flagWindRangeFor(quality.settings) },
      lake:{ waterLevel:LAKE_WATER_LEVEL,waterActive:lakeWaterActive,waterTime:Math.round(lakeWaterTime*100)/100,lowMaterial:lakeWaterMaterialLow,visible:lakeWaterVisible(),
        docks:LAKE_DOCKS.length,spots:LAKE_SPOTS.length,rods:LAKE_RODS.length,cabin:{ x:LAKE_CABIN.x,z:LAKE_CABIN.z } },
      scenery:(()=>{const counts={};for(const chunk of streamer.values()) chunk.object.traverse(n=>{if(n.isLOD && n.levels[0]) n.levels[0].object.traverse(m=>{if(m.isInstancedMesh) counts[n.name]=(counts[n.name]||0)+m.count;});});return counts;})(),
      lod:{ near:streamer.values().filter(c=>(c.lods?.[0]?.userData.hysteresisLevel??0)===0).length,far:streamer.values().filter(c=>(c.lods?.[0]?.userData.hysteresisLevel??0)===1).length },
      rendering:{ drawCalls:renderer.info?.render?.calls||0,triangles:renderer.info?.render?.triangles||0,lodScale,culledChunks,visibleChunks:streamer.snapshot().loaded-culledChunks,
        perf:{visible:perfVisible,fps:Math.round(fpsAverage)} },
      map:mapSystem.snapshot() }),
    dispose() {
      if (closed) return;
      closed=true;if(mobile)perfElement?.remove();if(respawnRequest)cancelRespawnRequest(new Error('World disposed'));constructionAbort.abort();work.dispose();optionalPreparation.dispose(); keys.clear(); pendingKeys.clear(); cleanups.forEach(remove=>remove()); controls.dispose(); streamer.dispose();
      winterGrass.dispose();winterSurfaces.dispose();winterAtmosphere.dispose();
      extraColliders.length=0; probeShapes.clear();
      playMode.dispose();
      mapSystem.dispose();
      flagChunks.clear(); flagWindActive=false; resetFlagWind();
      if (distant) { distant.geometry.dispose(); distant.mesh.removeFromParent(); distant=null; }
      pondGeometry.dispose();
      lakeGeometry.dispose();lakeIceGeometry.dispose();lakeWaterHigh.dispose();lakeWaterLow.dispose();lakeMaterial.dispose();lakeTexture.dispose();lakeWoodMaterial.dispose();roadTexture.dispose();snowTexture.dispose();shadowGeometry.dispose();shadowMaterial.dispose();shadowTexture.dispose();
      snow.dispose(); roadMaterial.dispose(); iceMaterial.dispose(); overlayMaterial.dispose(); distantMaterial.dispose(); root.removeFromParent();
    },
  };
}
