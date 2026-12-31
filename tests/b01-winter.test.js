import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import sharp from 'sharp';
import * as THREE from 'three';
import {cell,hasTestTerrain} from '../src/survival/world/config.js';
import {gridHeightAt} from '../src/survival/world/terrain.js';
import {ROADS,TRAIL,SETTLEMENT_PATHS,routeDistance,sceneryForCell} from '../src/survival/world/content.js';
import {REGIONAL_PATHS} from '../src/survival/world/regional-content.js';
import {winterWeight,createWinterSurfaces} from '../src/survival/world/winter-surface.js';
import {winterGrassSites,createWinterGrass,WINTER_GRASS_TIERS} from '../src/survival/world/winter-grass.js';
import {winterWeatherAt,createWinterAtmosphere} from '../src/survival/world/winter-atmosphere.js';
import {patchSwayMaterial} from '../src/survival/world/environment.js';
const text=p=>readFileSync(p,'utf8');

test('hard scope: B01 only, 24m fade; off-region material and vegetation unchanged',()=>{
 assert.equal(winterWeight(-1250,1250),1);assert.equal(winterWeight(-1500,1250),0);
 assert.equal(winterWeight(-1501,1250),0);assert.equal(winterWeight(-1000,1250),0);assert.equal(winterWeight(0,0),0);
 assert.ok(winterWeight(-1488,1250)>.4&&winterWeight(-1488,1250)<.6);
 assert.deepEqual(winterGrassSites(cell(8,25)),[]);assert.deepEqual(winterGrassSites(cell(4,23)),[]);
});

test('B01 grass stays grounded on each existing physics grid, roads and paths clear',()=>{
 let high=0,low=0,roadside=0;
 const paths=[TRAIL,...SETTLEMENT_PATHS,...REGIONAL_PATHS];
 for(let z=24;z<28;z++)for(let x=4;x<8;x++){
  const c=cell(x,z),sites=winterGrassSites(c,32);high+=sites.length;low+=Math.min(sites.length,85);
  assert.ok(sites.length<=280);
  for(const p of sites){
   assert.equal(hasTestTerrain(c),true);assert.ok(p.x>=c.minX&&p.x<c.maxX&&p.z>=c.minZ&&p.z<c.maxZ);
   assert.ok(Math.abs(p.y+.035-gridHeightAt(p.x,p.z,32))<1e-9);
   const d=routeDistance(p.x,p.z,ROADS);assert.ok(d>=7);if(d<15)roadside++;
   assert.ok(routeDistance(p.x,p.z,paths)>=3.3);assert.ok(p.height>=.4&&p.height<.84);
  }
 }
 assert.ok(high>2000,'visible but sparse dressing');assert.ok(low<high*.5,'LOW density materially reduced');assert.ok(roadside>60,'verges receive visible tufts');
 for(const p of winterGrassSites(cell(5,25),16))assert.ok(Math.abs(p.y+.035-gridHeightAt(p.x,p.z,16))<1e-9);
});

test('grass batches share resources, shrink on LOW, cull, dispose without collision',async()=>{
 const grass=createWinterGrass(THREE,{clock:{value:0},gust:{value:0}});
 const a=await grass.create(cell(5,25),32),b=await grass.create(cell(6,25),32);
 assert.equal(a.object.geometry,b.object.geometry);assert.equal(a.object.material,b.object.material);
 assert.equal(a.object.geometry.index.count/3,15);assert.equal(a.object.isInstancedMesh,true);
 assert.equal(grass.snapshot().collision,false);
 grass.update({x:-1310,z:1180},{name:'low'});assert.ok(a.object.count<=85);assert.equal(grass.snapshot().range,38);
 grass.update({x:0,z:0},{name:'low'});assert.equal(a.object.visible,false);assert.equal(b.object.visible,false);
 let geometryDisposals=0,materialDisposals=0;
 a.object.geometry.addEventListener('dispose',()=>geometryDisposals++);a.object.material.addEventListener('dispose',()=>materialDisposals++);
 a.dispose();b.dispose();assert.equal(geometryDisposals,0);assert.equal(materialDisposals,0);
 grass.dispose();grass.dispose();assert.equal(geometryDisposals,1);assert.equal(materialDisposals,1);
});

test('local shared surfaces: real shader assembly, compression fallback URLs, graceful load failure',async()=>{
 const previous=globalThis.document;globalThis.document={baseURI:'https://example.invalid/game/'};
 const snow=new THREE.MeshStandardMaterial({map:new THREE.Texture(),vertexColors:true});
 const road=new THREE.MeshStandardMaterial({map:new THREE.Texture(),vertexColors:true});
 try{
  const urls=[];const winter=createWinterSurfaces(THREE,{renderer:{},snow,road,loadTexture:async(r,a,b)=>{urls.push([a,b]);return new THREE.Texture();}});
  await winter.ready;assert.equal(urls.length,4);assert.ok(urls.every(([a,b])=>a.endsWith('.ktx2')&&b.endsWith('.webp')));
  assert.equal(winter.snowFor(cell(8,25)),snow);assert.equal(winter.roadFor(cell(0,0)),road);
  for(const m of [winter.snowFor(cell(5,25)),winter.roadFor(cell(5,25))]){
   assert.ok(m!==snow&&m!==road);assert.equal(m.metalness,0);assert.ok(m.roughness>=.9);assert.equal(m.bumpMap,null);
   assert.ok(m.normalScale.x<=.18);const shader={uniforms:{},vertexShader:THREE.ShaderLib.standard.vertexShader,fragmentShader:THREE.ShaderLib.standard.fragmentShader};m.onBeforeCompile(shader);
   assert.ok(shader.fragmentShader.includes('b01Weight'));assert.ok(shader.fragmentShader.includes('getTangentFrame'));assert.ok(shader.vertexShader.includes('vWinterWorld='));
   assert.equal(shader.uniforms.uWinterMap.value.colorSpace,THREE.SRGBColorSpace);assert.equal(m.normalMap.colorSpace,THREE.NoColorSpace);assert.equal(m.normalMap.flipY,false);
  }
  const rm=winter.roadFor(cell(5,25));assert.equal(rm.transparent,true);assert.equal(rm.depthWrite,false);
  winter.dispose();assert.equal(winter.snapshot().textures,0);
  const failed=createWinterSurfaces(THREE,{renderer:{},snow,road,loadTexture:async()=>{throw Error('intentional fallback test');}});
  await failed.ready;assert.equal(failed.snowFor(cell(5,25)),snow);assert.equal(failed.roadFor(cell(5,25)),road);failed.dispose();
 }finally{globalThis.document=previous;snow.dispose();road.dispose();}
});

test('weather is mostly clear, occasional gentle snow/light sleet, never darkens distant regions',()=>{
 let snowy=0,sleety=0;
 for(let t=0;t<720;t++){const s=winterWeatherAt(t);if(s.snow>.01)snowy++;if(s.sleet>.01)sleety++;assert.ok(s.snow<=.45&&s.sleet<=.18&&s.gust<=.38);}
 assert.ok(snowy<150&&snowy>50);assert.ok(sleety<30&&sleety>5);assert.equal(winterWeatherAt(0).snow,0);
 const scene=new THREE.Scene();scene.background=new THREE.Color(0xa8cfe8);scene.fog=new THREE.Fog(0xa8cfe8,180,1000);
 const sun=new THREE.DirectionalLight(0xffedcc,1.65),ambient=new THREE.HemisphereLight(0xc4e4ff,0x304763,1.1);scene.add(sun,ambient);
 const original=sun.color.clone(),fog=scene.fog.color.clone(),clock={value:150},gust={value:0};
 const atmosphere=createWinterAtmosphere(THREE,{scene,camera:new THREE.PerspectiveCamera(),renderer:{domElement:{height:720}},clock,gust});
 atmosphere.update({x:-1250,z:1250},{name:'low'},0);assert.equal(atmosphere.snapshot().particles,24);assert.ok(sun.intensity>=1.65);assert.ok(ambient.intensity>=1.1);
 assert.equal(scene.fog.near,180);assert.equal(scene.fog.far,1000);
 atmosphere.update({x:0,z:0},{name:'high'},0);assert.equal(atmosphere.snapshot().weight,0);assert.equal(atmosphere.snapshot().particles,0);assert.equal(sun.intensity,1.65);assert.ok(sun.color.equals(original));assert.ok(scene.fog.color.equals(fog));
 atmosphere.dispose();assert.equal(scene.children.length,2);
 assert.ok(WINTER_GRASS_TIERS.low.wind<WINTER_GRASS_TIERS.high.wind);
});

test('pine wind uses measured normalized vertex space and instance origin, only B01 corrected',()=>{
 const m=new THREE.MeshStandardMaterial();patchSwayMaterial(m,{height:6.5});
 const shader={uniforms:{},vertexShader:THREE.ShaderLib.standard.vertexShader,fragmentShader:THREE.ShaderLib.standard.fragmentShader};m.onBeforeCompile(shader);
 assert.ok(shader.vertexShader.includes('position.y*.5+.5'));assert.ok(shader.vertexShader.includes('instanceMatrix*vec4(0.0'));
 assert.ok(shader.vertexShader.includes('lofiOrigin.x>-1500.0'));assert.ok(shader.vertexShader.includes('uWinterSwayRange'));
 assert.equal(typeof shader.uniforms.uWinterGust.value,'number');m.dispose();
});

test('shipped assets are local 1K/512, UASTC with original image fallbacks and CC0 provenance',async()=>{
 const dir='public/assets/survival/b01-winter/',manifest=JSON.parse(text(dir+'assets.json'));
 assert.equal(manifest.license,'CC0-1.0');assert.deepEqual(new Set(manifest.source.map(s=>s.id)),new Set(['snow_02','snow_floor','asphalt_snow']));
 let total=0;
 for(const a of manifest.assets){
  const file=dir+a.name;const metadata=await sharp(file+'.webp').metadata();assert.equal(metadata.width,a.size);assert.equal(metadata.height,a.size);
  const ktx=readFileSync(file+'.ktx2');assert.equal(ktx.readUInt32LE(20),a.size);assert.equal(ktx.readUInt32LE(24),a.size);assert.ok(ktx.readUInt32LE(40)>1,'mips present');
  assert.equal(statSync(file+'.webp').size,a.webpBytes);assert.equal(ktx.length,a.ktx2Bytes);total+=a.webpBytes+a.ktx2Bytes;
 }
 assert.ok(total<3.3*1024*1024);
});

test('winter dressing never registers colliders; existing collision and disposal adapters remain',()=>{
 const grass=text('src/survival/world/winter-grass.js');
 assert.ok(!/addCollider|shapeForProp|shapesForTree|registerGroundPads/.test(grass));
 const seen=new Set();let duplicates=0;
 for(let z=24;z<28;z++)for(let x=4;x<8;x++)for(const p of sceneryForCell(cell(x,z)).props){const k=JSON.stringify([p.id,p.x,p.z,p.yaw,p.scale]);if(seen.has(k))duplicates++;seen.add(k);}
 assert.equal(duplicates,0,'no exact duplicate B01 scenery proxies to remove');
 const runtime=text('src/survival/world/runtime.js');assert.ok(runtime.includes('shapesForTree(t,surface)'));assert.ok(runtime.includes('shapeForProp(p,surface)'));assert.ok(runtime.includes('prepareRespawn'));assert.ok(runtime.includes('geometries.forEach(g=>g.dispose())'));assert.ok(runtime.includes('winterGrass.dispose();winterSurfaces.dispose();winterAtmosphere.dispose();'));
});
