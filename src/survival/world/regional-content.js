import { cellAt, hasTestTerrain } from './config.js';
import { heightAt, roadSurfaceAt, roadHeightAt, hash2, fbm, registerGroundPads } from './terrain.js';
import { DESTINATIONS, ROUTES, BRIDGE, BRIDGES, BRIDGE_GEOMETRY, nearBridge, LAKE_SHAPE, RESERVED_PLOTS, nearestRoute, biomeAt, isReserved, lakeMetric } from './layout.js';
import { WORLD_MANIFEST } from './manifest.js';
import { LAKE_CABIN, LAKE_PATHS, lakePoint } from './lake.js';
import { acquireAssetLease } from '../asset-memory.js';

const props=[],paths=[],courts=[];
const put=(id,x,z,yaw=0,scale=1,extra={})=>{const p={id,x,z,yaw,scale,...extra};props.push(p);return p;};
const face=(x,z,tx,tz)=>Math.atan2(tx-x,tz-z);
function supplies(x,z,n=5){for(let i=0;i<n;i++)put('barrel',x+(i%3)*1.4,z+Math.floor(i/3)*1.5,i*1.73,.92+(i%2)*.1);}
function fenceLine(id,x,z,count,yaw=0,gap=3.1){for(let i=0;i<count;i++){const px=x+Math.sin(yaw)*gap*i,pz=z+Math.cos(yaw)*gap*i,r=nearestRoute(px,pz),d=WORLD_MANIFEST.assets[id].dimensions;if(r.distance<r.width/2+Math.max(d.x,d.z)/2+1)continue;put(id,px,pz,yaw,1);}}
function court(name,x,z,rx,rz){courts.push({name,x,z,rx,rz});}
function path(points){paths.push(points.map(([x,z])=>({x,z})));}

// B-01: recognizable shelter and supply court, preserving prior B-01 scenery.
put('survivalBunker',-1250,1227,0,1.55);put('watchtower',-1300,1205,.3,.9);
put('flag',-1262,1239,.4,1.2);supplies(-1238,1234,6);
fenceLine('barricade',-1274,1220,4,Math.PI/2,5);court('B-01 supply court',-1250,1240,25,17);
path([[-1250,1233],[-1250,1250]]);

// Display-only Frost Armory: east of the bunker, north of the supply road.
// Separate descriptors keep these multi-mesh GLBs out of instanced scenery,
// equipment. B-01 startup waits for their attachment; only stands collide.
// No terrain grading is changed.
export const FROST_ARMORY=Object.freeze({x:-1225,z:1208,rx:12,rz:5});
export const inFrostArmoryFootprint=(x,z,pad=0)=>Math.abs(x-FROST_ARMORY.x)<FROST_ARMORY.rx+pad&&Math.abs(z-FROST_ARMORY.z)<FROST_ARMORY.rz+pad;
court('Frost Armory',FROST_ARMORY.x,FROST_ARMORY.z,12,5);
export const FROST_ARMORY_DISPLAYS=Object.freeze(['Viper','Rage','Cryo','Havoc','Reaper'].map((name,i)=>Object.freeze({
  id:`frost-${name.toLowerCase()}`,name,x:FROST_ARMORY.x+(i-2)*4,z:FROST_ARMORY.z,yaw:0,
})));
export function frostArmoryForCell(c){return FROST_ARMORY_DISPLAYS.filter(p=>cellAt(p.x,p.z)?.key===c.key);}

// Chunk-owned leases protect shared Armory models, including pending loads.
// Only the shared cache may dispose template GPU objects or decoded images;
// short revisits reuse them during its eviction grace period.
export function createFrostArmoryDisplay(THREE,assets,displays,origin,surface,wake){
  const object=new THREE.Group(),owned=[],stands=[],floaters=[],releaseTemplates=[];
  object.name='frost-armory-display';
  let disposed=false,busy=false,next=0,animationTime=0,animationBudget=0,loadNearby=false;
  let initializing=false,loadError=null;
  const geometry=new THREE.BoxGeometry(1,1,1);
  const baseMaterial=new THREE.MeshStandardMaterial({color:0x142c40,roughness:.7,metalness:.25});
  const trimMaterial=new THREE.MeshBasicMaterial({color:0x74dcf5});
  const ringGeometry=new THREE.TorusGeometry(.64,.025,6,48);
  owned.push(geometry,ringGeometry,baseMaterial,trimMaterial);
  // Shared static instance batches: one draw for all stand boxes, one for rings.
  const bases=new THREE.InstancedMesh(geometry,baseMaterial,displays.length*2);
  const rings=new THREE.InstancedMesh(ringGeometry,trimMaterial,displays.length);
  const dummy=new THREE.Object3D(),matrix=new THREE.Matrix4();
  let boxIndex=0;
  object.add(bases,rings);
  function box(parent,w,h,d,y){
    dummy.position.set(0,y,0);dummy.rotation.set(0,0,0);dummy.scale.set(w,h,d);dummy.updateMatrix();
    parent.updateMatrix();matrix.multiplyMatrices(parent.matrix,dummy.matrix);bases.setMatrixAt(boxIndex++,matrix);
  }
  function label(parent,text,y,width){
    const canvas=globalThis.document?.createElement('canvas'),ctx=canvas?.getContext('2d');
    if(!ctx)return;
    canvas.width=512;canvas.height=96;
    ctx.fillStyle='#102637';ctx.fillRect(0,0,512,96);
    ctx.strokeStyle='#74dcf5';ctx.lineWidth=5;ctx.strokeRect(3,3,506,90);
    ctx.fillStyle='#e1f7ff';ctx.font='bold 44px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,256,49);
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
    const material=new THREE.SpriteMaterial({map:texture,depthWrite:false});
    const sprite=new THREE.Sprite(material);sprite.position.set(0,y,.9);sprite.scale.set(width,width*96/512,1);
    parent.add(sprite);owned.push(texture,material);
  }
  for(const p of displays){
    const stand=new THREE.Group();stand.name=`stand-${p.id}`;
    stand.position.set(p.x-origin.x,surface(p.x,p.z)+.03,p.z-origin.z);stand.rotation.y=p.yaw;
    box(stand,3,.16,1.7,.08);
    box(stand,.65,.64,.65,.48);
    dummy.position.set(0,.85,0);dummy.rotation.set(Math.PI/2,0,0);dummy.scale.set(1,1,1);dummy.updateMatrix();
    matrix.multiplyMatrices(stand.matrix,dummy.matrix);rings.setMatrixAt(stands.length,matrix);
    label(stand,p.name.toUpperCase(),.58,2.4);
    if(p.name==='Cryo')label(stand,'FROST ARMORY',3.3,4.5);
    object.add(stand);stands.push(stand);
  }
  bases.instanceMatrix.needsUpdate=true;rings.instanceMatrix.needsUpdate=true;
  bases.computeBoundingSphere();rings.computeBoundingSphere();
  // Completion drives the local queue, not movement or a future render frame.
  // Startup bypasses proximity only; both paths share one queue and its leases.
  function loadNext(){
      if(disposed||(!initializing&&!loadNearby)||busy||next>=displays.length)return;
      const index=next++,p=displays[index];busy=true;
      stands[index].userData.loadState='loading';
      let lease,pending;
      try{
        lease=acquireAssetLease(assets,p.id);releaseTemplates.push(lease.release);
        pending=lease.promise;
      }catch(error){pending=Promise.reject(error);}
      Promise.resolve(pending).then(template=>{
        if(disposed){lease?.release();return;}
        const model=template.scene.clone(true),rig=new THREE.Group();rig.add(model);
        rig.updateMatrixWorld(true);
        const bounds=new THREE.Box3().setFromObject(rig),size=new THREE.Vector3();bounds.getSize(size);
        if(bounds.isEmpty()||!Number.isFinite(size.length())||size.length()<1e-6)throw Error('Invalid display bounds');
        // Present the longest source axis across the stand without modifying
        // the source GLB. Preserve its hierarchy, proportions and materials.
        if(size.y>size.x&&size.y>size.z)rig.rotation.z=-Math.PI/2;
        else if(size.z>size.x)rig.rotation.y=Math.PI/2;
        rig.updateMatrixWorld(true);bounds.setFromObject(rig);bounds.getSize(size);
        rig.scale.setScalar(Math.min(2.4/size.x,1.35/size.y,1.15/size.z));
        rig.updateMatrixWorld(true);bounds.setFromObject(rig);
        rig.position.set(-(bounds.min.x+bounds.max.x)/2,.91-bounds.min.y,-(bounds.min.z+bounds.max.z)/2);
        // Rotate about the centered display, not the source model's pivot.
        // Keep the existing normalization and model scale unchanged.
        const hover=new THREE.Group(),baseY=.91+size.y*rig.scale.y/2;
        rig.position.y-=baseY;hover.position.y=baseY+.16;hover.add(rig);
        rig.traverse(n=>{if(n.isMesh){n.castShadow=false;n.receiveShadow=false;}});
        rig.name=p.id;stands[index].add(hover);
        object.updateWorldMatrix(true,true);
        floaters.push({object:hover,baseY,phase:index*1.2});
        stands[index].userData.loadState='ready';
      }).catch(error=>{
        lease?.release();
        if(!disposed){
          loadError ||= `Frost Armory: ${p.name} unavailable: ${error.message||error}`;
          stands[index].userData.loadState='unavailable';console.warn(`Frost Armory: ${p.name} unavailable`,error);
        }
      }).finally(()=>{
        busy=false;
        if(!disposed){wake?.();loadNext();}
      });
  }
  return {object,
    prepare(){
      if(disposed)return;
      initializing=true;object.visible=true;loadNext();
    },
    finishPreparation(){initializing=false;},
    startupProgress(){
      const done=stands.filter(stand=>stand.userData.loadState==='ready').length;
      return {done,total:displays.length,ready:!disposed&&done===displays.length,error:loadError};
    },
    isReady(id){return !disposed&&stands.some(stand=>stand.name===`stand-${id}`&&stand.userData.loadState==='ready');},
    update(focus,dt=0,mobile=false){
      if(disposed)return false;
      const distance=Math.hypot(focus.x-FROST_ARMORY.x,focus.z-FROST_ARMORY.z);
      object.visible=initializing||distance<90;loadNearby=distance<=55;
      loadNext();
      const animating=distance<65&&floaters.length>0;
      if(animating){
        const step=Math.min(Math.max(dt,0),.1);animationTime+=step;animationBudget+=step;
        const interval=distance<32?(mobile?1/30:0):1/15;
        if(animationBudget>=interval){
          animationBudget=0;
          for(const f of floaters){
            f.object.position.y=f.baseY+.16+Math.sin(animationTime*.85+f.phase)*.06;
            f.object.rotation.y=animationTime*.18;
          }
        }
      }
      return animating||(initializing||loadNearby)&&(busy||next<displays.length);
    },
    dispose(){
      if(disposed)return;
      disposed=true;object.removeFromParent();object.clear();floaters.length=0;
      bases.dispose();rings.dispose();owned.forEach(resource=>resource.dispose());
      releaseTemplates.forEach(release=>release());releaseTemplates.length=0;
    },
  };
}

// Town: actual streets, neighborhood yards, openings and a civic supply square.
// Residential quota stays 46 lots: 20 brown, 15 red brick and 11 blue wooden
// houses. Greedy farthest-first seeding keeps every design spread through the
// blocks (no copy-paste rows) while preserving the original lot positions,
// street-facing yaws and scale variation.
const townLots=[];
for(const x of [-105,-75,-45,-15,15,45,75,105])for(const z of [1050,1080,1110,1140,1170,1200]){
  if(x===-105&&(z===1110||z===1140))continue; // Civic forecourt remains open.
  const roadZ=[1065,1125,1185].reduce((a,b)=>Math.abs(b-z)<Math.abs(a-z)?b:a);
  townLots.push({x,z,roadZ,front:Math.sign(roadZ-z),score:hash2(x,z,23)});
}
const townRemaining={house:20,houseRed:15,houseBlue:11},townAssigned=[];
for(const lot of [...townLots].sort((a,b)=>a.score-b.score||a.x-b.x||a.z-b.z)){
  let pick=null,best=-Infinity;
  for(const id of ['houseRed','houseBlue','house']){
    if(!townRemaining[id])continue;
    let nearest=999;
    for(const other of townAssigned)if(other.id===id)nearest=Math.min(nearest,Math.hypot(other.x-lot.x,other.z-lot.z));
    const score=nearest+hash2(lot.x,lot.z,id.length*7)*9;
    if(score>best){best=score;pick=id;}
  }
  townRemaining[pick]--;townAssigned.push({...lot,id:pick});
}
for(const lot of townAssigned){
  const {x,z,roadZ,front,id}=lot,d=WORLD_MANIFEST.assets[id].dimensions,scale=.92+hash2(x,z,4)*.17;
  put(id,x,z,face(x,z,x,roadZ),scale);
  const hx=d.x*scale/2,hz=d.z*scale/2;
  path([[x,z+front*(hz+1.2)],[x,roadZ]]);
  // Broken, partial yard fencing fits the abandoned town and avoids hundreds
  // of redundant high-detail panels. Fence offsets follow each design's real
  // footprint; porch/driveway side stays open.
  const fenceX=x-Math.max(hx+3.2,7.5),fenceZ=z-front*(hz+2.4);
  fenceLine('fence',fenceX,fenceZ,3,Math.PI/2,4.6);
  fenceLine('fence',fenceX,fenceZ,2,front>0?0:Math.PI,6.2);
  const yardSide=hash2(x,z,31)>.5?1:-1;
  supplies(x+hx+2.6,z+yardSide*(hz+1.1),2);
}
for(const x of [-60,0,60])for(const z of [995,1080,1160,1250])put('streetlight',x+6,z,Math.PI/2,1);
put('survivalBunker',-151,1150,Math.PI,1.35);put('flag',-150,1138,.5,1.15);
put('truck',16,1137,1.5,1.1);put('truck',105,1246,2.8,1);put('barricade',111,1238,.4,1.1);
put('sign',-150,1116,Math.PI/2,1);put('sign',150,1134,-Math.PI/2,1);
court('Town civic square',-151,1134,16,16);court('Warehouse plot / parking',110,1260,33,24);
path([[-151,1134],[-120,1134],[-120,1125]]);

// Forest: hand-authored trail loop and hidden cabins; natural supporting grove
// distribution is deterministic and biome-aware, never an asset random dump.
for(const [x,z,yaw]of [[-1320,135,.6],[-1190,180,3.8],[-1330,235,1.8]]){
  put('cabin',x,z,yaw,1.5);supplies(x-5,z+4,3);court('Hidden cabin glade',x,z,12,12);
}
path([[-1250,170],[-1285,145],[-1320,160],[-1340,205],[-1330,235],[-1290,250],[-1235,235],[-1190,180],[-1250,170]]);
put('fallen',-1273,224,1.2,1.15);put('boulder',-1245,208,.5,1.2);put('sign',-1257,180,.3,.9);

// Shore: real flat frozen basin and cabins on dry banks, hut plots kept free.
for(const [x,z,yaw]of [[170,-245,.6],[185,-195,2.8],[240,-135,3.5]]){put('cabin',x,z,yaw,1.35);supplies(x-5,z+3,2);}
put('cabin',LAKE_CABIN.x,LAKE_CABIN.z,LAKE_CABIN.yaw,LAKE_CABIN.scale);
put('sign',198,-225,2.0,1);put('flag',180,-207,.2,1);
court('Shore gathering space',180,-220,22,18);
path([[180,-220],[210,-235],[225,-260]]);path([[180,-220],[205,-175],[240,-135],[300,-102]]);
for(const p of LAKE_PATHS) paths.push(p.map(({x,z})=>({x,z})));
for(let i=0;i<52;i++){
  const a=i/52*Math.PI*2;let x=LAKE_SHAPE.x+Math.cos(a)*LAKE_SHAPE.rx*1.1,z=LAKE_SHAPE.z+Math.sin(a)*LAKE_SHAPE.rz*1.1;
  for(let m=1.08;m<=1.56;m+=.02){const p=lakePoint(a,m);if(heightAt(p.x,p.z)>= -8.56){x=p.x;z=p.z;break;}}
  put(i%4===0?'crystal':'boulder',x,z,a,.6+hash2(i,6,1)*.8);
}

// Fictional abandoned military scenery, no tactics or functional systems.
for(const [x,z]of [[1145,-1480],[1200,-1500],[1145,-1410],[1210,-1405]])put('militaryBunker',x,z,face(x,z,1180,-1450),1.55);
for(const [x,z]of [[1100,-1530],[1260,-1530],[1100,-1370],[1260,-1370]])put('watchtower',x,z,face(x,z,1180,-1450),1.15);
fenceLine('wall',1100,-1530,38,Math.PI/2,4.4);fenceLine('wall',1100,-1530,17,0,4.4);
fenceLine('wall',1260,-1530,17,0,4.4);fenceLine('wall',1100,-1370,15,Math.PI/2,4.4);fenceLine('wall',1198,-1370,15,Math.PI/2,4.4);
for(const [x,z]of [[1170,-1440],[1225,-1435],[1120,-1450]]){put('truck',x,z,.3,1.05);supplies(x+6,z,6);}
put('flag',1180,-1465,.2,1.6);put('sign',1180,-1350,0,1);court('Military supply yard',1180,-1450,58,50);
path([[1180,-1450],[1145,-1460],[1145,-1480]]);path([[1180,-1450],[1200,-1470],[1200,-1500]]);

// Peaks: layered cliffs, snow saddle and crystal cathedral, room for caves.
for(const [x,z,s]of [[-300,-1300,1.8],[-205,-1315,2.0],[-350,-1210,1.5],[-135,-1210,1.7],[-200,-1510,2.2],[-410,-1440,1.8],[-30,-1365,1.5]])put('cliff',x,z,hash2(x,z,5)*6.28,s);
for(let i=0;i<18;i++){const a=i*2.4,r=13+(i%4)*7;put('crystal',-250+Math.cos(a)*r,-1250+Math.sin(a)*r,a,.9+(i%4)*.35);}
put('flag',-250,-1238,.4,1.5);put('cabin',-290,-1222,2.2,1.3);put('sign',-239,-1230,0,1);court('Summit saddle',-250,-1250,32,25);
path([[-250,-1250],[-269,-1240],[-290,-1222]]);

// Highway stop: petrol station / forecourt, side buildings, proper parking.
put('gas',1235,1209,Math.PI,1);put('house',1305,1220,-Math.PI/2,.95);put('cabin',1289,1280,Math.PI,1.4);
put('truck',1201,1225,.3,1);put('truck',1273,1226,1.2,1.1);supplies(1210,1195,7);supplies(1290,1231,5);
put('sign',1180,1261,-Math.PI/2,1.2);put('sign',1320,1240,Math.PI/2,1.2);
for(const [x,z]of [[1197,1188],[1273,1188],[1304,1254]])put('streetlight',x,z,0,1);
fenceLine('fence',1305,1185,9,0,3.1);court('Gas forecourt',1235,1226,35,20);
path([[1250,1250],[1235,1238],[1235,1226]]);

// Radio landmark: bold silhouette, maintenance court and independent access.
put('radio',-1210,-510,0,1.25);put('survivalBunker',-1238,-461,1.3,1.3);put('watchtower',-1175,-503,1,.85);
put('truck',-1190,-457,.4,1);supplies(-1200,-461,6);put('flag',-1222,-480,.3,1.4);
fenceLine('fence',-1248,-536,23,Math.PI/2,3.1);put('sign',-1265,-458,1,1);
court('Radio maintenance court',-1210,-465,28,20);path([[-1210,-502],[-1210,-480],[-1210,-465],[-1238,-461]]);

// A real creek crossing: bridge mesh deck offset was measured at local center
// after production decode (5.65936 m); road banks are grade-matched below.
put('bridge',BRIDGE.x,BRIDGE.z,BRIDGE.yaw,1,{y:roadHeightAt(BRIDGE.x,BRIDGE.z)-BRIDGE.deck,scaleX:BRIDGE_GEOMETRY.widthScale,scaleY:1,scaleZ:1});
put('sign',-785,491,Math.PI/2,1);put('sign',-715,469,-Math.PI/2,1);

// ---------- Phase 04.2H–I: three authored creek crossings --------------
// Each new deck reuses the supplied bridge arch and shares one width scale.
  for(const b of BRIDGES.filter(b=>b.creek>0)){
    const y=roadHeightAt(b.x,b.z)-BRIDGE.deck;
    put('bridge',b.x,b.z,b.yaw,1,{y,scaleX:BRIDGE_GEOMETRY.widthScale,scaleY:1,scaleZ:1});
    const along=b.halfSpan+8;
    for(const side of [-1,1]){
      const ax=b.x+b.sin*side*along,az=b.z+b.cos*side*along;
      put('sign',ax-b.sin*side*3+b.cos*6,az-b.cos*side*3-b.sin*6,b.yaw+(side>0?Math.PI:0),1);
    }
    court('Bridge crossing',b.x,b.z,20,12);
  }

// ---------- Phase 04.2H–I: final landmark set ---------------------------
// Totals reach Trucks 20 (18 here + 2 legacy B-01), Watchtowers 8,
// Bunkers 12 (8 survival + 4 military), Gas Stations 3, Radio Towers 3,
// Bridges 4 (3 above + the preserved original crossing).

// Gas Stations: one on the secondary southern highway, one on the town-west
// approach. Both sit far enough from Roadside Stop that LOW streaming never
// holds two forecourts at once.
put('gas',-1285,708,Math.PI/2,1);
put('cabin',-1250,742,Math.PI,1.2);
put('truck',-1312,690,2.6,1);put('truck',-1258,672,1.1,1.05);
supplies(-1296,724,7);supplies(-1272,668,5);
put('sign',-1320,700,0,1.2);put('sign',-1262,744,Math.PI,1.2);
for(const [x,z]of [[-1300,672],[-1270,672],[-1270,744]])put('streetlight',x,z,0,1);
fenceLine('fence',-1322,730,10,Math.PI/2,3.1);court('Forest highway forecourt',-1285,700,36,22);
path([[-1285,708],[-1272,725],[-1258,730]]);

put('gas',-470,1032,-Math.PI/2,1);
put('cabin',-440,1078,Math.PI,1.2);
put('truck',-500,1010,0.4,1);put('truck',-450,1016,2.1,1.05);
supplies(-480,1050,7);supplies(-462,1000,5);
put('sign',-505,1040,0,1.2);put('sign',-440,1060,Math.PI,1.2);
for(const [x,z]of [[-486,1004],[-454,1004],[-454,1060]])put('streetlight',x,z,0,1);
fenceLine('fence',-510,1050,10,Math.PI/2,3.1);court('West approach forecourt',-470,1032,36,22);
path([[-470,1032],[-466,1044],[-450,1048]]);

// Radio towers: a relay ridge above the lake and a second-to-last peaks mast.
put('radio',-560,-430,0,1.15);
put('truck',-540,-378,.4,1);
supplies(-548,-382,6);put('flag',-572,-402,.3,1.35);
fenceLine('fence',-596,-456,12,Math.PI/2,3.1);put('sign',-612,-380,1,1);
court('Lake relay court',-560,-386,26,19);path([[-560,-424],[-560,-402],[-560,-386]]);

put('radio',120,-1560,0,1.25);
put('truck',140,-1508,.4,1);
supplies(130,-1512,6);put('flag',108,-1530,.3,1.4);
fenceLine('fence',82,-1586,14,Math.PI/2,3.1);put('sign',64,-1510,1,1);
court('Peaks relay court',120,-1516,28,20);path([[120,-1552],[120,-1530],[120,-1516]]);

// Watchtowers: a forest fire-watch post and a roadblock tower below the lake,
// each with an abandoned patrol truck. These complete the approved 8 towers.
put('watchtower',-1345,600,.6,1);put('survivalBunker',-1373,621,1,1.2);
put('flag',-1337,611,.4,1.15);supplies(-1383,611,4);
put('barricade',-1329,595,.6,1);put('sign',-1375,643,0,1);
put('truck',-1352,626,.9,1.05);court('Forest watch post',-1355,611,20,16);

put('watchtower',620,-205,-.7,1);put('survivalBunker',645,-186,-1,1.2);
put('flag',612,-196,.4,1.15);supplies(654,-196,4);
put('barricade',605,-210,-.7,1);put('sign',641,-166,0,1);
put('truck',623,-182,-.5,1.05);court('Lake road watch post',629,-196,20,16);

// Bunkers: two abandoned hillside shelters and one town-edge strongpoint.
put('survivalBunker',-1035,-640,0.9,1.4);supplies(-1024,-628,5);
put('flag',-1048,-628,.3,1.25);put('barricade',-1020,-652,.9,1);
court('Peaks shelter',-1034,-638,20,16);

put('survivalBunker',330,-985,-.6,1.4);supplies(341,-973,5);
put('flag',317,-973,.3,1.25);put('barricade',345,-997,-.6,1);
court('Ridge shelter',331,-983,20,16);

put('survivalBunker',-180,1192,Math.PI,1.35);supplies(-169,1182,5);
put('flag',-192,1200,.4,1.15);put('barricade',-165,1204,0,1);
court('Town edge strongpoint',-178,1196,20,16);

// Trucks: one abandoned timber hauler in the forest, one on the town bypass.
put('truck',-1378,300,.5,1.1);supplies(-1368,310,5);put('barricade',-1384,312,.7,1);
put('fallen',-1392,290,1.0,1.05);court('Timber haul yard',-1380,304,16,12);

put('truck',300,1092,.2,1.05);supplies(310,1102,4);put('barricade',294,1104,.2,1);
put('sign',312,1112,0,1);court('Bypass lay-by',302,1098,14,11);

// Deliberately authored roadside vignettes every few hundred metres; supporting
// details along routes use variable offsets and stable seeds, not fixed clones.
for(const route of ROUTES.filter(r=>!r.id.startsWith('town')&&!r.id.includes('deck')&&!r.id.includes('forecourt'))){
  let distance=0,nextDetail=27,nextPOI=340;
  for(let i=1;i<route.points.length;i++){
    const a=route.points[i-1],b=route.points[i],len=Math.hypot(b.x-a.x,b.z-a.z);distance+=len;
    if(distance<nextDetail)continue;const dx=(b.x-a.x)/len,dz=(b.z-a.z)/len,side=hash2(i,route.id.length,7)>.5?1:-1;
    const x=b.x-dz*side*(route.width/2+7),z=b.z+dx*side*(route.width/2+7);
    if(nearBridge(x,z,16,26))continue;
    if(isReserved(x,z)||lakeMetric(x,z)<1.08||Object.values(DESTINATIONS).some(p=>Math.hypot(x-p.x,z-p.z)<p.radius+35))continue;
    put(i%9===0?'sign':i%4===0?'fallen':'boulder',x,z,Math.atan2(dx,dz),i%4===0?.7:.75+hash2(i,4,8)*.5);nextDetail=distance+22+hash2(i,8,3)*18;
    if(distance>nextPOI){
      const bx=x-dz*side*12,bz=z+dx*side*12;
      if(biomeAt(bx,bz)==='peaks'||Math.abs(heightAt(bx,bz)-heightAt(b.x,b.z))>3){put('cliff',bx,bz,i*.7,.9);put('crystal',bx+9,bz+5,i,1.1);}
      else {put('cabin',bx,bz,face(bx,bz,b.x,b.z),1.35);supplies(bx+5,bz+4,3);court('Route refuge',bx,bz,12,12);path([[bx,bz],[b.x,b.z]]);}
      nextPOI=distance+330+hash2(i,6,9)*140;
    }
  }
}

registerGroundPads(props.filter(p=>['house','houseRed','houseBlue','cabin','gas','survivalBunker','militaryBunker','watchtower'].includes(p.id)&&!(p.id==='cabin'&&Math.hypot(p.x-LAKE_CABIN.x,p.z-LAKE_CABIN.z)<1)).map(p=>({x:p.x,z:p.z,radius:Math.max(WORLD_MANIFEST.assets[p.id].dimensions.x,WORLD_MANIFEST.assets[p.id].dimensions.z)*p.scale*.52})));
// FrostHoops: one flat ground pad per permanent basketball court, so the
// painted surface and hoop base sit on level graded ground. Imported data-only;
// the courts themselves are built by the FrostHoops system.
import { HOOPS_COURTS, hoopFacing } from '../basketball/hoops-config.js';
registerGroundPads(HOOPS_COURTS.map(c=>{const f=hoopFacing(c);return {x:c.x+f.x*c.pad.rz,z:c.z+f.z*c.pad.rz,radius:c.padRadius};}));
// FrostHoops wayfinding: one basketball direction board on the main road
// approach to each permanent court. The painted face is the model's -X side
// and the white arrow on it runs along local -Z, so each board's yaw is
// atan2(rim-board) + pi: that swings the arrow onto its own court rim and
// turns the illustrated face back toward the road. Each spot sits on the
// verge where that face reads for approaching players, so yaws differ per
// site instead of reusing one rotation. The GLB is pivot-centred, so every
// board is lifted half its height (plus a small snow embed) above the
// terrain so the posts sit in the snow, not under it.
const BALLBOARD_SPOTS={
  'hoops-b01':      { x:-1274, z: 1231 },  // base-forest route start, SE verge (opposite side of the road)
  'hoops-town':     { x:  -66, z: 1257 },  // west town street, west verge at the north end
  'hoops-military': { x: 1116, z:-1478 },  // peaks-military approach, south verge
};
for(const court of HOOPS_COURTS){
  const spot=BALLBOARD_SPOTS[court.id];
  if(!spot)continue;
  put('ballboard',spot.x,spot.z,Math.atan2(court.x-spot.x,court.z-spot.z)+Math.PI,3,{y:heightAt(spot.x,spot.z)+1.2});
}
// Collectible ammo crates: 32 authored sites, grouped by region. Positions sit
// in open ground beside existing landmarks so they remain reachable on foot.
// Cell index mirrors authored props; collection ownership lives in equipment.
const AMMO_SITES=[
  ['b01',[[-1256,1248],[-1210,1225]]],
  ['town',[[-90,1125],[-60,1128],[-4,1122],[-30,1065],[34,1067],[-3,1183],[60,1183],[120,1268]]],
  ['military',[[1180,-1382],[1160,-1420],[1190,-1462],[1168,-1518],[1238,-1515],[1122,-1492],[1232,-1465],[1188,-1435],[1134,-1392],[1234,-1392]]],
  ['gas',[[1238,1192],[-1278,710],[-475,1026]]],
  ['forest-cabins',[[-1310,144],[-1180,186],[-1320,242],[-944,1182]]],
  ['other',[[193,-204],[-275,-1232],[-1225,-493],[-832,-574],[354,-970]]],
];
export const AMMO_BOXES=Object.freeze(AMMO_SITES.flatMap(([zone,sites])=>sites.map(([x,z],i)=>Object.freeze({
  id:`ammo-${zone}-${String(i+1).padStart(2,'0')}`,zone,x,z,yaw:+(((i*2.17)+(zone.length*.61))%6.283).toFixed(3),
}))));
if(AMMO_BOXES.length!==32)throw Error('Expected 32 ammo boxes');
const ammoIndex=new Map();
for(const box of AMMO_BOXES){
  const c=cellAt(box.x,box.z);if(!c)throw Error('Ammo box outside world');
  if(!ammoIndex.has(c.key))ammoIndex.set(c.key,[]);
  ammoIndex.get(c.key).push(box);
}
export function ammoBoxesForCell(c){return ammoIndex.get(c.key)||[];}

// Coin sites are independent of the unchanged 32 ammo sites. Three exclusive,
// predefined positions per box: terrain/LOD support, authored and natural props,
// roads, parked fleet, stations, courts and lake fishing plots were checked.
const COIN_SITES=[
  ['b01',5,[[-1244,1240],[-1256,1238],[-1247,1235]]],
  ['b01',5,[[-1204,1240],[-1207,1245],[-1212,1246]]],
  ['town',10,[[-145,1134],[-154,1139],[-157,1134]]],
  ['town',10,[[-84,1030],[-92,1036],[-96,1032]]],
  ['town',10,[[-24,1030],[-27,1035],[-32,1036]]],
  ['town',10,[[30,1224],[24,1218],[30,1212]]],
  ['town',10,[[96,1218],[93,1223],[85,1221]]],
  ['town',10,[[-172,1196],[-175,1201],[-180,1202]]],
  ['military',20,[[1186,-1385],[1175,-1382],[1176,-1389]]],
  ['military',20,[[1136,-1430],[1133,-1425],[1128,-1424]]],
  ['military',20,[[1171,-1495],[1168,-1490],[1163,-1489]]],
  ['military',20,[[1211,-1505],[1201,-1509],[1207,-1511]]],
  ['military',20,[[1238,-1390],[1229,-1393],[1230,-1398]]],
  ['gas',10,[[1224,1237],[1226,1242],[1219,1235]]],
  ['gas',10,[[-1290,697],[-1285,694],[-1280,697]]],
  ['gas',10,[[-458,1032],[-482,1035],[-482,1029]]],
  ['forest',10,[[-1312,155],[-1318,159],[-1324,158]]],
  ['forest',10,[[-1194,199],[-1196,193],[-1192,189]]],
  ['forest',10,[[-1324,230],[-1336,232],[-1335,227]]],
  ['forest',10,[[-1245,162],[-1242,166],[-1238,170]]],
  ['lake',10,[[185,-228],[177,-232],[190,-226]]],
  ['lake',10,[[234,-137],[238,-126],[232,-130]]],
  ['remote',15,[[-1204,-463],[-1208,-459],[-1213,-460]]],
  ['remote',15,[[-554,-386],[-557,-381],[-562,-380]]],
  ['remote',15,[[-1374,304],[-1377,309],[-1385,307]]],
];
import {legacyLG} from '../../player/economy.js';
export const COIN_BOXES=Object.freeze(COIN_SITES.map(([zone,reward,positions],i)=>Object.freeze({
  id:`coin-${String(i+1).padStart(2,'0')}`,zone,reward:legacyLG(reward),yaw:(i*2.17)%6.283,
  positions:Object.freeze(positions.map(([x,z])=>Object.freeze({x,z}))),
})));
const coinIndex=new Map();
for(const box of COIN_BOXES)box.positions.forEach((p,position)=>{
  const c=cellAt(p.x,p.z);if(!c)throw Error('Coin box outside world');
  if(!coinIndex.has(c.key))coinIndex.set(c.key,[]);
  coinIndex.get(c.key).push(Object.freeze({box,position,...p}));
});
export function coinBoxesForCell(c){return coinIndex.get(c.key)||[];}

// Health box sites sit in the same kind of open ground beside existing
// landmarks as the coin and ammo boxes. One exclusive position each: unlike
// coins they are consumed automatically on contact, so they never share a
// landmark crowd with ammo crates or parked fleet.
const HEALTH_SITES=[
  ['b01',[[-1237,1253],[-1252,1212]]],
  ['town',[[-70,1158],[38,1114],[-170,1168]]],
  ['military',[[1128,-1437],[1177,-1507],[1153,-1425]]],
  ['gas',[[1203,1217],[-1275,723]]],
  ['forest',[[-1327,166],[-1215,185]]],
  ['lake',[[183,-185]]],
  ['remote',[[-1203,-495]]],
];
export const HEALTH_BOXES=Object.freeze(HEALTH_SITES.flatMap(([zone,sites])=>sites.map(([x,z],i)=>Object.freeze({
  id:`health-${zone}-${String(i+1).padStart(2,'0')}`,zone,x,z,yaw:+(((i*1.93)+(zone.length*.37))%6.283).toFixed(3),
}))));
if(HEALTH_BOXES.length!==14)throw Error('Expected 14 health boxes');
const healthIndex=new Map();
for(const box of HEALTH_BOXES){
  const c=cellAt(box.x,box.z);if(!c)throw Error('Health box outside world');
  if(!healthIndex.has(c.key))healthIndex.set(c.key,[]);
  healthIndex.get(c.key).push(box);
}
export function healthBoxesForCell(c){return healthIndex.get(c.key)||[];}
export const AUTHORED_PROPS=Object.freeze(props);
export const REGIONAL_PATHS=Object.freeze(paths);
export const COURTS=Object.freeze(courts);
const index=new Map();
for(const p of props){const c=cellAt(p.x,p.z);if(!c)throw Error('Authored asset outside world');if(!index.has(c.key))index.set(c.key,[]);index.get(c.key).push(p);}
export function authoredForCell(c){return index.get(c.key)||[];}
export function propFootprint(p){const d=WORLD_MANIFEST.assets[p.id]?.dimensions;return d?Math.max(d.x,d.z)*p.scale/2:3;}
// Approximate regional species mix (04.2H–I). Pines remain the baseline on
// every biome; winter oaks thicken the forest and town edges, and bare dead
// trees take over the cold roadside, lake shore, military and peaks ground.
function treeSpecies(x,z,biome){
  const r=hash2(Math.round(x*7),Math.round(z*7),67);
  const n=fbm(x/140+5,z/140+9);
  if(biome==='forest')return r<.30+n*.10?'oak':r>.95?'deadTree':'tree';
  if(biome==='town')return r<.22?'oak':r>.86?'deadTree':'tree';
  if(biome==='roadside')return r<.10?'oak':r>.70?'deadTree':'tree';
  if(biome==='lake')return r<.06?'oak':r>.60?'deadTree':'tree';
  if(biome==='military')return r<.16?'oak':r>.66?'deadTree':'tree';
  if(biome==='peaks')return r<.04?'oak':r>.62?'deadTree':'tree';
  return r>.90?'deadTree':'tree';
}
function distanceToPath(x,z){let d=Infinity;for(const path of paths)for(let i=1;i<path.length;i++){const a=path[i-1],b=path[i],dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz)));d=Math.min(d,Math.hypot(x-a.x-dx*t,z-a.z-dz*t));}return d;}
export function naturalForCell(c){
  if(hasTestTerrain(c))return {trees:[],props:[]};
  const trees=[],natural=[],biome=biomeAt(c.centerX,c.centerZ);
  if(biome==='reserved')return {trees,props:natural};
  const authored=[];for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)authored.push(...(index.get(`${c.x+dx}:${c.z+dz}`)||[]));
  const nearCourts=courts.filter(p=>Math.abs(p.x-c.centerX)<180&&Math.abs(p.z-c.centerZ)<180);
  const max=biome==='forest'?76:biome==='peaks'?18:biome==='lake'?28:32,candidates=[];
  for(let j=0;j<12;j++)for(let i=0;i<12;i++){
    const seedX=c.x*12+i,seedZ=c.z*12+j,h=hash2(seedX,seedZ,31),x=c.minX+(i+.16+hash2(seedX,seedZ,2)*.67)*125/12,z=c.minZ+(j+.16+hash2(seedX,seedZ,3)*.67)*125/12;
    if(lakeMetric(x,z)<1.15||isReserved(x,z)||nearestRoute(x,z).distance<12||nearBridge(x,z,12,150))continue;
    if(RESERVED_PLOTS.some(p=>Math.abs(x-p.x)<p.rx+5&&Math.abs(z-p.z)<p.rz+5))continue;
    if(nearCourts.some(p=>((x-p.x)/(p.rx+4))**2+((z-p.z)/(p.rz+4))**2<1.3))continue;
    if(authored.some(p=>Math.hypot(x-p.x,z-p.z)<propFootprint(p)+4))continue;
    if(distanceToPath(x,z)<4)continue;
    const slope=Math.hypot(heightAt(x+2,z)-heightAt(x-2,z),heightAt(x,z+2)-heightAt(x,z-2))/4;
    if(slope>.65)continue;
    const clump=fbm(x/65,z/65);
    if(biome==='peaks'&&heightAt(x,z)>150){if(h>.72)natural.push({id:'boulder',x,z,yaw:h*6.28,scale:1+h});continue;}
    candidates.push({rank:h-clump*.6,tree:{x,z,yaw:h*6.28,scale:.85+hash2(seedX,seedZ,41)*.6,level:'mid',asset:treeSpecies(x,z,biome)}});
    if(h<.045)natural.push({id:h<.014?'fallen':'boulder',x:x+3,z:z+3,yaw:h*97,scale:.6+h*9});
  }
  trees.push(...candidates.sort((a,b)=>a.rank-b.rank).slice(0,max).map(p=>p.tree));
  return {trees,props:natural};
}
// Data-only broad-phase proxies for future physics; not active collision or
// navigation blockers. Complex bridge walk surface is reserved separately.
export function collisionProxies(props){return props.filter(p=>!['flag','streetlight','sign','crystal'].includes(p.id)).map(p=>{
  const a=WORLD_MANIFEST.assets[p.id].dimensions,sx=p.scaleX??p.scale,sy=p.scaleY??p.scale,sz=p.scaleZ??p.scale;return {id:p.id,type:p.id==='bridge'?'bridge-deck':'box',x:p.x,z:p.z,y:p.y??heightAt(p.x,p.z),yaw:p.yaw,size:[a.x*sx,a.y*sy,a.z*sz],active:false};
});}
