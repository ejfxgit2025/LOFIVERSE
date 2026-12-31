import { heightAt, gridHeightAt, fbm } from './terrain.js';
import { lakePolar, lakeIceInner } from './lake.js';
import { WORLD } from './config.js';
import { createRoadGeometry,createRoadGeometrySteps } from './placement.js';
import { terrainPolygons, subtractPolygon, polygonBounds, boundsOverlap, polygonArea } from './surface-polygons.js';

// Environment presentation attached to streamed chunks. Geometry is local to
// each chunk; all complex props stay as shared instanced GLB meshes.
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
export function roadTint(x,z) {
  // Packed blue-grey ice road on top of snow, with slight drifting variation.
  const v=fbm(x/21,z/21);
  return [.88+v*.10,.91+v*.07,.96+v*.04];
}
export function iceAt(x,z) {
  const p=lakePolar(x,z);
  if(p.metric<1.36 && p.metric>=lakeIceInner(p.angle)) return 1;
  return petalIce(x,z);
}
// Lake ice follows the authored shore shelf boundary; smaller wind-polished
// ice patches still decorate hollows within the B-01 test area.
function petalIce(x,z) {
  const patches=[[-1355,1105,34,20],[-1195,1390,28,16],[-1050,1012,22,13],[-1015,1318,16,12],[-1410,1318,20,13]];
  let m=0;
  for (const [cx,cz,rx,rz] of patches) { const d=((x-cx)/rx)**2+((z-cz)/rz)**2; m=Math.max(m,1-smooth(.55,1.05,d)); }
  return m*(.7+.3*fbm(x/9,z/9));
}
export function createTerrainColors(x,z,h) {
  // Not used for geometry; retained as a sampling helper for tests.
  const ice=iceAt(x,z),v=fbm(x/68+12,z/68+5);
  return [.70+v*.24-ice*.32,.835+v*.14-ice*.17,.93+v*.06-ice*.03];
}

// Ribbons for the footpath, compacted snow and ice patches. Colours are
// vertex-colour based so no extra textures are downloaded.
export function createSnowTrail(THREE,points,c,surface,width=2.6,clearance=.16,options={}) {
  const g=createRoadGeometry(THREE,points,c,width,surface,clearance,()=>false,options);
  if(!g)return null;
  const colors=[];for(let i=0;i<g.attributes.position.count;i++)colors.push(.58,.72,.81);
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));return g;
}

// Mobile streams the same ribbon without synchronously draining the road
// generator inside a single work-queue callback. Desktop retains its path.
export function* createSnowTrailSteps(THREE,points,c,surface,width=2.6,clearance=.16,options={}) {
  const g=yield* createRoadGeometrySteps(THREE,points,c,width,surface,clearance,()=>false,options);
  if(!g)return null;
  try{
    const colors=[];
    for(let i=0;i<g.attributes.position.count;i++){colors.push(.58,.72,.81);if(i%256===255)yield;}
    g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));return g;
  }finally{if(!g.getAttribute('color'))g.dispose();}
}

// A terrain-hugging patch triangulated on the rendered grid.
export function createGroundPatch(THREE,c,segments,centerX,centerZ,radiusX,radiusZ,color,clearance=.12,seed=0,masks=[]) {
  const cols=8,rows=6,positions=[],colors=[],indices=[];
  if (centerX+radiusX<c.minX||centerX-radiusX>c.maxX||centerZ+radiusZ<c.minZ||centerZ-radiusZ>c.maxZ) return null;
  const step=WORLD.chunkSize/segments;
  for (let j=0;j<=rows;j++) for (let i=0;i<=cols;i++) {
    const u=i/cols*2-1,v=j/rows*2-1,wx=centerX+u*radiusX*(.9+.1*Math.sin(v*3+seed)),wz=centerZ+v*radiusZ*(.9+.1*Math.cos(u*3+seed));
    positions.push(wx-c.centerX,gridHeightAt(wx,wz,segments)+clearance,wz-c.centerZ);
    const edge=Math.max(Math.abs(u),Math.abs(v)),shade=1-edge*.16;
    colors.push(color[0]*shade,color[1]*shade,color[2]*shade);
  }
  for (let j=0;j<rows;j++) for (let i=0;i<cols;i++) { const a=j*(cols+1)+i,b=a+1,d=a+cols+1,e=d+1; indices.push(a,d,b,b,d,e); }
  const clippedPositions=[],clippedColors=[],clippedIndices=[];
  const localMasks=masks.filter(m=>boundsOverlap(m.bounds,c));
  for(let i=0;i<indices.length;i+=3){
    const poly=indices.slice(i,i+3).map(k=>({x:positions[k*3]+c.centerX,z:positions[k*3+2]+c.centerZ}));
    const bounds=polygonBounds(poly);let pieces=[poly];
    for(const mask of localMasks)if(boundsOverlap(bounds,mask.bounds))pieces=pieces.flatMap(p=>subtractPolygon(p,mask.poly));
    for(const piece of pieces)for(const p of terrainPolygons(piece,c,segments)){
      if(polygonArea(p)>0)p.reverse();
      const base=clippedPositions.length/3;
      for(const v of p){
        clippedPositions.push(v.x-c.centerX,gridHeightAt(v.x,v.z,segments)+clearance,v.z-c.centerZ);
        const shade=1-Math.min(1,Math.max(Math.abs((v.x-centerX)/radiusX),Math.abs((v.z-centerZ)/radiusZ)))*.16;
        clippedColors.push(color[0]*shade,color[1]*shade,color[2]*shade);
      }
      for(let j=1;j<p.length-1;j++)clippedIndices.push(base,base+j,base+j+1);
    }
  }
  if(!clippedIndices.length)return null;
  const g=new THREE.BufferGeometry(); g.setAttribute('position',new THREE.Float32BufferAttribute(clippedPositions,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(clippedColors,3)); g.setIndex(clippedIndices); g.computeVertexNormals();g.computeBoundingSphere(); return g;
}
export const ICE_PATCHES=Object.freeze([
  [-1355,1105,34,20,0],[-1195,1390,28,16,1],[-1050,1012,22,13,2],[-1015,1318,16,12,3],[-1410,1318,20,13,4],
]);
export const TRAIL_EDGES=Object.freeze([]);
