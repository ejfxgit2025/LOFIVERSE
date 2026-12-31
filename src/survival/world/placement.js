import { heightAt } from './terrain.js';
import { acquireAssetLease } from '../asset-memory.js';
import { terrainPolygons, subtractPolygon, polygonBounds, boundsOverlap, polygonArea } from './surface-polygons.js';

// Authored ground props store heightAt() rounded to centimetres. That smooth
// analytic height can differ from the rendered terrain grid, so only these
// rounded ground heights are re-resolved on the placement surface; explicit
// elevations (bridge decks, docks, ballboards) must remain exact.
const AUTHORED_GROUND_TOLERANCE=0.01;
const BASE_SUPPORT_BUCKETS=8;
const baseSupportCache=new WeakMap();

function normalizationMax(array) {
  if (array instanceof Int16Array) return 32767;
  if (array instanceof Uint16Array) return 65535;
  if (array instanceof Int8Array) return 127;
  if (array instanceof Uint8Array) return 255;
  if (array instanceof Int32Array) return 2147483647;
  if (array instanceof Uint32Array) return 4294967295;
  return 1;
}

// Bottom-contact points in the asset's own (pre-placement) frame. Sampling the
// low band of the actual GLB vertices handles both base-pivoted and centred
// meshes, and captures the real footprint of wide rock formations instead of a
// single centre sample.
function sampleBaseSupport(geometry,matrix) {
  const attr=geometry?.attributes?.position;
  if (!attr?.count) return null;
  const interleaved=Boolean(attr.isInterleavedBufferAttribute);
  const array=interleaved?attr.data.array:attr.array;
  const stride=interleaved?attr.data.stride:attr.itemSize;
  const start=interleaved?attr.offset:0;
  const norm=attr.normalized?normalizationMax(array):1;
  const e=matrix.elements;
  const count=attr.count;
  const step=Math.max(1,Math.ceil(count/12000));
  let minY=Infinity,maxY=-Infinity;
  for (let i=0;i<count;i+=step) {
    const o=start+i*stride;
    const x=array[o]/norm,y=array[o+1]/norm,z=array[o+2]/norm;
    const my=e[1]*x+e[5]*y+e[9]*z+e[13];
    if (my<minY) minY=my;
    if (my>maxY) maxY=my;
  }
  if (!Number.isFinite(minY)) return null;
  const height=Math.max(1e-4,maxY-minY);
  const band=Math.max(0.08,Math.min(0.8,height*0.02));
  const buckets=new Array(BASE_SUPPORT_BUCKETS).fill(null);
  for (let i=0;i<count;i+=step) {
    const o=start+i*stride;
    const x=array[o]/norm,y=array[o+1]/norm,z=array[o+2]/norm;
    const my=e[1]*x+e[5]*y+e[9]*z+e[13];
    if (my>minY+band) continue;
    const mx=e[0]*x+e[4]*y+e[8]*z+e[12];
    const mz=e[2]*x+e[6]*y+e[10]*z+e[14];
    const angle=Math.atan2(mz,mx);
    const slot=(Math.floor((angle+Math.PI)/(Math.PI*2)*BASE_SUPPORT_BUCKETS)%BASE_SUPPORT_BUCKETS+BASE_SUPPORT_BUCKETS)%BASE_SUPPORT_BUCKETS;
    const r2=mx*mx+mz*mz;
    if (!buckets[slot]||r2>buckets[slot].r2) buckets[slot]={ x:mx,y:my,z:mz,r2 };
  }
  const points=buckets.filter(Boolean).map(({ x,y,z })=>({ x,y,z }));
  return points.length?points:null;
}

function baseSupportFor(geometry,matrix) {
  const cached=baseSupportCache.get(geometry);
  const e=matrix.elements;
  if (cached) {
    let same=true;
    for (let i=0;i<16;i++) if (cached.matrix[i]!==e[i]) { same=false; break; }
    if (same) return cached.points;
  }
  const points=sampleBaseSupport(geometry,matrix);
  baseSupportCache.set(geometry,{ matrix:Array.from(e),points });
  return points;
}

function resolvePlacementY(placement,surface,support,regroundAuthoredY) {
  if (Number.isFinite(placement.y)) {
    const smooth=heightAt(placement.x,placement.z);
    const authoredGround=regroundAuthoredY&&Number.isFinite(smooth)&&Math.abs(placement.y-smooth)<=AUTHORED_GROUND_TOLERANCE;
    if (!authoredGround) return placement.y;
  }
  if (!support?.length) return surface(placement.x,placement.z);
  const s=placement.scale ?? 1;
  const sx=placement.scaleX ?? s,sy=placement.scaleY ?? s,sz=placement.scaleZ ?? s;
  const yaw=placement.yaw||0,cs=Math.cos(yaw),sn=Math.sin(yaw);
  let y=Infinity;
  for (const point of support) {
    const px=point.x*sx,pz=point.z*sz;
    const wx=placement.x+px*cs+pz*sn;
    const wz=placement.z-px*sn+pz*cs;
    const need=surface(wx,wz)-point.y*sy;
    if (need<y) y=need;
  }
  return Number.isFinite(y)?y:surface(placement.x,placement.z);
}

export function applyPlacement(object,placement,origin={ x:0,z:0 },surface=heightAt,support=null,regroundAuthoredY=false) {
  object.position.set(placement.x-origin.x,resolvePlacementY(placement,surface,support,regroundAuthoredY),placement.z-origin.z);
  object.rotation.y=placement.yaw || 0;
  const s=placement.scale ?? 1;
  object.scale.set(placement.scaleX ?? s,placement.scaleY ?? s,placement.scaleZ ?? s);
  return object;
}
// Static single-mesh GLB parts share geometry/material (one draw per material).
// Skinned/animated characters use independent cache.instantiate hierarchies.
export function createInstancedBatch(THREE,{ geometry,material,placements,origin,sourceMatrix }) {
  const mesh=new THREE.InstancedMesh(geometry,material,placements.length),dummy=new THREE.Object3D();
  placements.forEach((placement,index)=>{
    applyPlacement(dummy,placement,origin); dummy.updateMatrix();
    if (sourceMatrix) dummy.matrix.multiply(sourceMatrix);
    mesh.setMatrixAt(index,dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate=true; mesh.computeBoundingSphere();
  return { object:mesh,dispose() { mesh.removeFromParent(); mesh.dispose(); } }; // Shared resources remain cache-owned.
}
export async function createCachedInstanceBatch(THREE,cache,descriptor,origin,signal) {
  if (signal?.aborted) throw new Error('Chunk placement cancelled');
  const lease=acquireAssetLease(cache,descriptor.id,signal);
  try {
    const template=await lease.promise;
    const source=template.scene.getObjectByName(descriptor.mesh);
    if (!source?.isMesh || source.isSkinnedMesh || source.isInstancedMesh || template.animations?.length || Object.keys(source.geometry.morphAttributes).length) {
      throw new Error('Instancing requires an explicitly named, static non-skinned mesh');
    }
    template.scene.updateMatrixWorld(true);
    const batch=createInstancedBatch(THREE,{ geometry:source.geometry,material:source.material,placements:descriptor.placements,origin,sourceMatrix:source.matrixWorld });
    let disposed=false;
    return {object:batch.object,dispose(){if(disposed)return;disposed=true;batch.dispose();lease.release();}};
  }catch(error){lease.release();throw error;}
}
// Builds one two-level LOD for a group of static instances in a chunk. Every
// instance of every asset shares its cached GLB geometry/material: the near
// level uses the mid geometry and the far level uses the reduced variant.
// Returns a THREE.LOD with separate InstancedMesh draws per asset level.
export async function createInstancedLOD(THREE,cache,descriptor,origin,signal,{ farDistance=150,surface=heightAt,colorVariation=null,sink=0,work=null }= {}) {
  const { levels,placements }=descriptor;
  const lod=new THREE.LOD(); const owned=[],leases=[];
  let disposed=false;
  const dispose=()=>{if(disposed)return;disposed=true;lod.removeFromParent();for(const mesh of owned)mesh.dispose();leases.forEach(lease=>lease.release());leases.length=0;};
  try {
    // Per asset+level templates resolve concurrently through the shared cache.
    const entries=offset=>Object.entries(placements).flatMap(([assetId,list])=>levels[offset]?.[assetId]&&list.length ? [[assetId,list,levels[offset][assetId]]] : []);
    for (let i=0;i<levels.length;i++) {
      const entriesForLevel=entries(i);
      const templates=await Promise.all(entriesForLevel.map(([,list,spec])=>{
        const lease=acquireAssetLease(cache,spec.id,signal);leases.push(lease);return lease.promise;
      }));
      if (signal?.aborted) throw new Error('Chunk placement cancelled');
      const group=new THREE.Group();
      for (let e=0;e<entriesForLevel.length;e++) {
        const [assetId,sourceList,spec]=entriesForLevel[e],list=Array.isArray(sourceList)?sourceList:[sourceList],template=templates[e];
        const source=template.scene.getObjectByName(spec.mesh) || template.scene.getObjectByProperty('isMesh',true);
        if (!source?.isMesh || source.isSkinnedMesh || source.isInstancedMesh || template.animations?.length || Object.keys(source.geometry.morphAttributes).length) {
          throw new Error('Instancing requires a static non-skinned mesh');
        }
        template.scene.updateMatrixWorld(true);
        const support=baseSupportFor(source.geometry,source.matrixWorld);
        const mesh=new THREE.InstancedMesh(source.geometry,source.material,list.length),dummy=new THREE.Object3D();
        owned.push(mesh);
        function* matrices(){for(let index=0;index<list.length;index++){
          const placement=list[index];
          applyPlacement(dummy,placement,origin,surface,support,true);
          if (sink) dummy.position.y+=sink*(placement.scale ?? 1);
          dummy.updateMatrix(); dummy.matrix.multiply(source.matrixWorld); mesh.setMatrixAt(index,dummy.matrix);
          if (colorVariation && assetId==='tree') {
            const tone=colorVariation(placement,index); mesh.setColorAt(index,new THREE.Color(tone[0],tone[1],tone[2]));
          }
          if(index%16===15)yield;
        }}
        if(work)await work.generator(matrices(),{signal});else for(const ignored of matrices()){}
        if(signal?.aborted)throw new Error('Chunk placement cancelled');
        mesh.instanceMatrix.needsUpdate=true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate=true;
        if(work)await work.run(()=>mesh.computeBoundingSphere(),{signal});else mesh.computeBoundingSphere();
        group.add(mesh);
      }
      if (group.children.length) lod.addLevel(group,i===0?0:farDistance);
    }
    lod.name=descriptor.name || 'instanced-scenery';
    return { object:lod,dispose };
  } catch (error) { dispose(); throw error; }
}
export async function createAssetPlacement(THREE,cache,descriptor,origin,signal) {
  if (signal?.aborted) throw new Error('Chunk placement cancelled');
  const lod=new THREE.LOD(),instances=[];let disposed=false;
  const dispose=()=>{if(disposed)return;disposed=true;lod.removeFromParent();instances.forEach(instance=>instance.dispose?.());instances.length=0;};
  try {
    for (const level of descriptor.levels) {
      const instance=await cache.instantiate(level.id);instances.push(instance);
      if (signal?.aborted) throw new Error('Chunk placement cancelled');
      lod.addLevel(instance.scene,level.distance);
    }
    applyPlacement(lod,descriptor,origin);
    return { object:lod,dispose };
  }catch(error){dispose();throw error;}
}
// Short sampled strips conform to the same terrain query. Segment-centre
// ownership prevents duplicate roads in adjacent streamed chunks.
export function pathTouchesCell(points,c){
  for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i];if(Math.max(a.x,b.x)>=c.minX&&Math.min(a.x,b.x)<=c.maxX&&Math.max(a.z,b.z)>=c.minZ&&Math.min(a.z,b.z)<=c.maxZ)return true;}
  return false;
}
export function createRoadGeometry(THREE,...args){const iterator=createRoadGeometrySteps(THREE,...args);let step;do{step=iterator.next();}while(!step.done);return step.value;}
const roadFootprints=new WeakMap();
export function roadPolygons(points,width=7){
  let widths=roadFootprints.get(points);if(!widths){widths=new Map();roadFootprints.set(points,widths);}
  if(widths.has(width))return widths.get(width);
  const centres=[];
  for (let p=1;p<points.length;p++) {
    const a=points[p-1],b=points[p],length=Math.hypot(b.x-a.x,b.z-a.z);
    if (!length) continue;
    if (!centres.length) centres.push(a);
    const steps=Math.ceil(length/3);
    for (let i=1;i<=steps;i++) centres.push(i===steps ? b : {x:a.x+(b.x-a.x)*i/steps,z:a.z+(b.z-a.z)*i/steps});
  }
  const normals=centres.slice(1).map((b,i)=>{
    const a=centres[i],length=Math.hypot(b.x-a.x,b.z-a.z); return {x:-(b.z-a.z)/length,z:(b.x-a.x)/length};
  });
  // Shared, capped miter sections close the bends without overlapping strips.
  const sections=centres.map((point,i)=>{
    const before=normals[Math.max(0,i-1)],after=normals[Math.min(normals.length-1,i)];
    let nx=before.x+after.x,nz=before.z+after.z,length=Math.hypot(nx,nz);
    if (length<.00001) { nx=after.x; nz=after.z; length=1; }
    nx/=length; nz/=length;
    const offset=width/2/Math.max(.35,nx*after.x+nz*after.z);
    return [[point.x+nx*offset,point.z+nz*offset],[point.x-nx*offset,point.z-nz*offset]];
  });
  const polygons=[];let travelled=0;
  for(let i=1;i<centres.length;i++){
    const start=travelled;travelled+=Math.hypot(centres[i].x-centres[i-1].x,centres[i].z-centres[i-1].z);
    const vertex=(section,side,v)=>({x:section[side][0],z:section[side][1],u:side,v:v/16});
    const poly=[vertex(sections[i-1],0,start),vertex(sections[i],0,travelled),vertex(sections[i],1,travelled),vertex(sections[i-1],1,start)];
    polygons.push({poly,bounds:polygonBounds(poly)});
  }
  widths.set(width,polygons);return polygons;
}
export function* createRoadGeometrySteps(THREE,points,c,width=7,surface=heightAt,clearance=.1,excludeSegment=()=>false,options={}) {
  const positions=[],indices=[],uvs=[],previous=[];
  const masks=(options.masks||[]).filter(m=>boundsOverlap(m.bounds,c));
  for(const entry of roadPolygons(points,width)){
    if(!boundsOverlap(entry.bounds,c))continue;
    const poly=entry.poly,mx=(poly[0].x+poly[2].x)/2,mz=(poly[0].z+poly[2].z)/2;
    if(excludeSegment(mx,mz))continue;
    let pieces=[poly];
    // One owner at junctions, shared route starts and tight bends. Never leave
    // differently textured coplanar surfaces to fight in the depth buffer.
    for(const mask of [...masks,...previous]){
      if(!boundsOverlap(entry.bounds,mask.bounds))continue;
      pieces=pieces.flatMap(p=>subtractPolygon(p,mask.poly));
      if(!pieces.length)break;
    }
    previous.push(entry);
    for(const piece of pieces)for(const p of terrainPolygons(piece,c,options.terrainSegments||32)){
      const base=positions.length/3;
      // Positive XZ area faces down in Three's X/Y/Z frame.
      if(polygonArea(p)>0)p.reverse();
      for(const v of p){positions.push(v.x-c.centerX,surface(v.x,v.z)+clearance,v.z-c.centerZ);uvs.push(v.u,v.v);}
      for(let j=1;j<p.length-1;j++)indices.push(base,base+j,base+j+1);
    }
    yield;
  }
  if (!indices.length) return null;
  const geometry=new THREE.BufferGeometry(); geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  geometry.setIndex(indices); geometry.computeVertexNormals(); geometry.computeBoundingSphere(); return geometry;
}
