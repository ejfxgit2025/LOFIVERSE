// Geometry/data validation only: no browser, controller simulation or gameplay.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import {cellAt} from '../src/survival/world/config.js';
import {gridHeightAt,heightAt} from '../src/survival/world/terrain.js';
import {ROADS} from '../src/survival/world/content.js';
import {createRoadGeometry,roadPolygons} from '../src/survival/world/placement.js';
import {LAKE_DOCKS,LAKE_STRUCTURES,LAKE_SURFACE_MASKS,buildLakeStructuresGeometry} from '../src/survival/world/lake.js';
import {shapesForDock,platformBelow} from '../src/survival/world/collision.js';

function area(g){
  let sum=0;const p=g.attributes.position;
  for(let i=0;i<g.index.count;i+=3){const [a,b,c]=[0,1,2].map(j=>g.index.getX(i+j));sum+=Math.abs((p.getX(b)-p.getX(a))*(p.getZ(c)-p.getZ(a))-(p.getZ(b)-p.getZ(a))*(p.getX(c)-p.getX(a)))/2;}
  return sum;
}
test('crossing roads have one surface owner, including chunk-edge spill',()=>{
  const c={minX:0,maxX:10,minZ:0,maxZ:10,centerX:5,centerZ:5};
  const a=[{x:-2,z:5},{x:12,z:5}],b=[{x:5,z:-2},{x:5,z:12}];
  const g1=createRoadGeometry(THREE,a,c,2,()=>0,.14,()=>false,{terrainSegments:8});
  const g2=createRoadGeometry(THREE,b,c,2,()=>0,.14,()=>false,{terrainSegments:8,masks:roadPolygons(a,2)});
  assert.ok(Math.abs(area(g1)+area(g2)-36)<1e-5,'20+20-4 square metres, not duplicate junction faces');
  for(const g of [g1,g2]){const p=g.attributes.position;for(let i=0;i<p.count;i++){assert.ok(Math.abs(p.getX(i))<=5.00001);assert.ok(Math.abs(p.getZ(i))<=5.00001);}g.dispose();}
});
test('B-01 road interiors conform to every terrain plane on PC, mobile and far LOD',()=>{
  const c=cellAt(-1251,1251);
  for(const segments of [8,16,32]){
    const masks=[];
    for(const path of ROADS){
      const g=createRoadGeometry(THREE,path,c,path.width||8,(x,z)=>gridHeightAt(x,z,segments),.14,()=>false,{terrainSegments:segments,masks});
      masks.push(...roadPolygons(path,path.width||8));if(!g)continue;
      const p=g.attributes.position;
      for(let i=0;i<g.index.count;i+=3){
        const ids=[0,1,2].map(j=>g.index.getX(i+j));
        for(const w of [[1/3,1/3,1/3],[.1,.45,.45]]){
          const sample=axis=>ids.reduce((sum,k,j)=>sum+p[axis](k)*w[j],0);
          const x=sample('getX')+c.centerX,z=sample('getZ')+c.centerZ;
          assert.ok(Math.abs(sample('getY')-gridHeightAt(x,z,segments)-.14)<2e-5,`road plane mismatch at LOD ${segments}`);
        }
      }
      g.dispose();
    }
  }
});
test('lake dock collision top and landward coverage match the opaque plank geometry',()=>{
  for(const d of LAKE_DOCKS){
    const [s]=shapesForDock(d);
    assert.ok(Math.abs(s.y+s.h-d.deckY)<1e-9);
    for(const station of [d.deckStart+.05,0,d.length-.3,d.deckEnd-.05]){
      const x=d.root.x+d.dir.x*station,z=d.root.z+d.dir.z*station;
      assert.ok(Math.abs(platformBelow(s,x,z,.3,d.deckY)-d.deckY)<1e-9);
      for(const n of [8,16,32])assert.ok(gridHeightAt(x,z,n)<d.deckY,'terrain remains below deck');
    }
    const c=cellAt(d.root.x,d.root.z),list=LAKE_STRUCTURES.filter(s=>s.id===d.id||s.id===d.bench.id);
    const g=buildLakeStructuresGeometry(THREE,c,list,heightAt);
    assert.ok(g.attributes.normal.array.every(Number.isFinite));
    assert.ok(g.attributes.normal.array.some((v,i)=>i%3===1&&v>.99),'top faces have outward normals');g.dispose();
    const deck=LAKE_SURFACE_MASKS[LAKE_STRUCTURES.findIndex(s=>s.id===d.id)];
    const overlay=createRoadGeometry(THREE,[d.root,d.end],c,2.4,()=>d.deckY,.36,()=>false,{masks:[deck]});
    assert.equal(overlay,null,'snow path never covers the wooden planks');
  }
  const runtime=fs.readFileSync('src/survival/world/runtime.js','utf8');
  assert.doesNotMatch(runtime,/marker\.visible|new THREE\.RingGeometry\(9,9\.3/);
  assert.match(runtime,/lakeWoodMaterial=new THREE\.MeshStandardMaterial\(\{ vertexColors:true,roughness:\.86,metalness:\.02 \}\)/,'original opaque wood appearance retained');
});
