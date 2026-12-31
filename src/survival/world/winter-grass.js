// Sparse, collision-free straw tufts. Shared geometry/material; streamed instances.
import { cell, hasTestTerrain, distanceToCell } from './config.js';
import { gridHeightAt, hash2, fbm } from './terrain.js';
import { sceneryForCell, ROADS, TRAIL, SETTLEMENT_PATHS, routeDistance } from './content.js';
import { COURTS, REGIONAL_PATHS, propFootprint, inFrostArmoryFootprint } from './regional-content.js';
import { inHoopsFootprint } from '../basketball/hoops-config.js';
import { FROST_STATIONS } from '../frostlaunch/frost-config.js';
import { inCrashFootprint } from './crash-sites.js';
import { winterWeight } from './winter-surface.js';
export const WINTER_GRASS_TIERS=Object.freeze({
 low:{count:85,range:38,wind:24,particles:24},
 medium:{count:180,range:65,wind:45,particles:64},
 high:{count:280,range:90,wind:70,particles:112},
});
const paths=[TRAIL,...SETTLEMENT_PATHS,...REGIONAL_PATHS];
function neighborhood(c) {
 const props=[],trees=[];
 for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
  const co=sceneryForCell(cell(c.x+dx,c.z+dz));if(co){props.push(...co.props);trees.push(...co.trees);}
 }
 return {props,trees};
}
export function winterGrassSites(c,segments=32) {
 const iterator=winterGrassSiteSteps(c,segments);let step;do{step=iterator.next();}while(!step.done);return step.value;
}
export function* winterGrassSiteSteps(c,segments=32) {
 if(!hasTestTerrain(c))return [];
 const {props,trees}=neighborhood(c),sites=[];
 // Grid jitter avoids colliding roots. Ranks give every preset a stable subset.
 const step=3.6;
 for(let j=0;j<34;j++){yield;for(let i=0;i<34;i++){
  const ix=c.x*34+i,iz=c.z*34+j;
  const x=c.minX+1.5+(i+hash2(ix,iz,721)*.9)*step,z=c.minZ+1.5+(j+hash2(ix,iz,723)*.9)*step;
  if(winterWeight(x,z)<.25||Math.hypot(x+1250,z-1250)<54)continue;
  const roadDistance=routeDistance(x,z,ROADS);
  if(roadDistance<7||routeDistance(x,z,paths)<3.3)continue;
  if(COURTS.some(p=>((x-p.x)/(p.rx+5))**2+((z-p.z)/(p.rz+5))**2<1.2))continue;
  if(inHoopsFootprint(x,z,7)||inFrostArmoryFootprint(x,z,7)||inCrashFootprint(x,z,3))continue;
  if(FROST_STATIONS.some(p=>Math.hypot(x-p.x,z-p.z)<12))continue;
  // Exclude full prop footprint plus porch/access space, including neighbor cells.
  if(props.some(p=>Math.hypot(x-p.x,z-p.z)<propFootprint(p)+4))continue;
  const treeDistance=trees.reduce((d,t)=>Math.min(d,Math.hypot(x-t.x,z-t.z)),Infinity);
  if(treeDistance<3.2)continue;
  const rank=hash2(ix,iz,727),clump=fbm(x/23+11,z/23+2);
  const probability=roadDistance<15?.72:treeDistance<8?.59:.17;
  if(rank>probability*(.6+clump*.8))continue;
  const y=gridHeightAt(x,z,segments);
  const slope=Math.hypot(gridHeightAt(x+.4,z,segments)-gridHeightAt(x-.4,z,segments),gridHeightAt(x,z+.4,segments)-gridHeightAt(x,z-.4,segments))/.8;
  if(slope>.38)continue;
  sites.push({x,z,y:y-.035,yaw:hash2(ix,iz,731)*Math.PI*2,height:.40+hash2(ix,iz,733)*.43,width:.75+hash2(ix,iz,739)*.6,tone:hash2(ix,iz,743),rank:hash2(ix,iz,751)});
 }
 }
 return sites.sort((a,b)=>a.rank-b.rank).slice(0,WINTER_GRASS_TIERS.high.count);
}
export function createWinterGrass(THREE,{clock,gust}) {
 const positions=[],colors=[],indices=[];
 // Five tapered, bent blades (15 triangles / tuft), no alpha maps or overdraw cards.
 for(let blade=0;blade<5;blade++){
  const a=blade*2.399,dx=Math.cos(a),dz=Math.sin(a),h=.67+blade*.073,w=.032,base=positions.length/3;
  for(const [side,y]of [[-1,0],[1,0],[-1,.52],[1,.52],[0,1]]){
   const width=w*(1-y*.68),bend=y*y*.17;
   positions.push(dx*bend-dz*side*width,h*y,dz*bend+dx*side*width);
   colors.push(.34+y*.25,.21+y*.22,.09+y*.15);
  }
  indices.push(base,base+1,base+2,base+1,base+3,base+2,base+2,base+3,base+4);
 }
 const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.setIndex(indices);geometry.computeVertexNormals();geometry.computeBoundingSphere();
 const range={value:90},windRange={value:70};
 const material=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.98,metalness:0});
 material.name='B01 shared golden winter straw';
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{uGrassTime:clock,uGrassGust:gust,uGrassRange:range,uGrassWindRange:windRange});
  shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
  uniform float uGrassTime,uGrassGust,uGrassRange,uGrassWindRange;`)
  .replace('#include <begin_vertex>',`#include <begin_vertex>
  vec4 grassOrigin=modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0);
  float grassDistance=distance(cameraPosition.xz,grassOrigin.xz);
  float grassFade=1.0-smoothstep(uGrassRange*.72,uGrassRange,grassDistance);
  float grassWind=1.0-smoothstep(uGrassWindRange*.65,uGrassWindRange,grassDistance);
  float phase=grassOrigin.x*.37+grassOrigin.z*.21;
  float bend=sin(uGrassTime*1.25+phase)*.065+sin(uGrassTime*.67+phase*1.3)*.025;
  transformed.x+=(bend+uGrassGust*.055)*position.y*position.y*grassWind;
  transformed.z+=cos(uGrassTime*.9+phase)*.025*position.y*position.y*grassWind;
  transformed*=grassFade;`);
 };
 material.customProgramCacheKey=()=> 'b01-winter-grass-v1';
 const batches=new Map(),dummy=new THREE.Object3D(),color=new THREE.Color();
 let tier=WINTER_GRASS_TIERS.high,disposed=false;
 return {
  async create(c,segments,work=null,signal=null){
   if(disposed||!hasTestTerrain(c))return null;
   const sites=work?await work.generator(winterGrassSiteSteps(c,segments),{signal,lane:'detail'}):winterGrassSites(c,segments);
   if(disposed||signal?.aborted||!sites.length)return null;
   const mesh=new THREE.InstancedMesh(geometry,material,sites.length);mesh.name=`B01 winter grass ${c.key}`;
   sites.forEach((p,i)=>{
    dummy.position.set(p.x-c.centerX,p.y,p.z-c.centerZ);dummy.rotation.set(0,p.yaw,0);dummy.scale.set(p.width,p.height,p.width);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);
    color.setRGB(.84+p.tone*.25,.82+p.tone*.19,.72+p.tone*.15);mesh.setColorAt(i,color);
   });
   mesh.computeBoundingSphere();mesh.boundingSphere.radius+=.2;mesh.count=Math.min(tier.count,sites.length);
   const batch={mesh,c,sites};batches.set(mesh,batch);let released=false;
   return {object:mesh,dispose(){if(released)return;released=true;batches.delete(mesh);mesh.removeFromParent();mesh.dispose();}};
  },
  update(focus,quality){
   tier=WINTER_GRASS_TIERS[quality.name]||WINTER_GRASS_TIERS.low;range.value=tier.range;windRange.value=tier.wind;
   for(const {mesh,c,sites}of batches.values()){
    mesh.visible=distanceToCell(focus,c)<tier.range;mesh.count=Math.min(tier.count,sites.length);
   }
  },
  snapshot:()=>({batches:batches.size,tufts:[...batches.values()].reduce((n,b)=>n+b.mesh.count,0),range:range.value,collision:false}),
  dispose(){if(disposed)return;disposed=true;for(const {mesh}of batches.values()){mesh.removeFromParent();mesh.dispose();}batches.clear();geometry.dispose();material.dispose();},
 };
}
