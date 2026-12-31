// Fictional arcade energy VFX, with an optional swept-contact adapter.
// Damage ownership stays outside this pooled rendering system.
// Every visible element is pooled; each equipment has its own shape language.
import {audio} from '../../effects/audio-mixer.js';
import {survivalAssets} from '../asset-cache.js';
export const EQUIPMENT_ENERGY=Object.freeze({
  'frost-viper': {color:0xff8a2a,interval:.24,capacity:48,duration:.15,projectile:{shape:'bolt',speed:22,life:.95,width:.15,length:.95,spin:0}},
  'frost-rage': {color:0xff314d,interval:.13,capacity:72,duration:.19,projectile:{shape:'bolt',speed:18,life:.95,width:.17,length:.85,spin:0,pulse:.28}},
  'frost-cryo': {color:0x7fe8ff,interval:.32,capacity:40,duration:.34,projectile:{shape:'shard',speed:16,life:1.05,width:.16,length:.85,spin:8}},
  'frost-havoc': {color:0xb568ff,interval:.6,capacity:24,duration:.28,projectile:{shape:'orb',speed:12,life:1.15,width:.26,length:.3,spin:3}},
  'frost-reaper': {color:0xffb347,interval:.095,capacity:96,duration:.2,projectile:{shape:'ring',speed:20,life:1.0,width:.30,length:.3,spin:18}},
});
const PROJECTILE_ASSET='equipment-bullet',PROJECTILE_POOL=16,MODEL_TINT=.55,MODEL_EMISSIVE=.4;
const RAGE_BOLTS=5,RAGE_SEGMENTS=4,VERTS=RAGE_BOLTS*RAGE_SEGMENTS*2;
// Soft round/fog masks only — no star shape is drawn for any weapon.
function makeTexture(THREE,mist){
  if(typeof document==='undefined')return null;
  const c=document.createElement('canvas');c.width=c.height=mist?96:64;
  const g=c.getContext('2d');if(!g)return null;
  const blob=(x,y,r,a)=>{const q=g.createRadialGradient(x,y,0,x,y,r);
    q.addColorStop(0,`rgba(255,255,255,${a})`);q.addColorStop(.45,`rgba(255,255,255,${a*.45})`);
    q.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=q;g.fillRect(x-r,y-r,r*2,r*2);};
  g.globalCompositeOperation='lighter';
  if(mist){for(const [x,y,r,a] of [[34,38,30,.22],[60,32,25,.18],[49,57,29,.16],[62,60,20,.13]])blob(x,y,r,a);}
  else blob(32,32,32,1);
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
}
function fillBolts(line,trail=false){
  const a=line.geometry.attributes.position.array;let o=0;
  for(let b=0;b<RAGE_BOLTS;b++){
    if(trail){
      const ang=b/RAGE_BOLTS*Math.PI*2+Math.random()*.5,r0=.035+Math.random()*.05;
      let x=Math.cos(ang)*r0,y=Math.sin(ang)*r0,z=-.34-Math.random()*.08;
      for(let s=0;s<RAGE_SEGMENTS;s++){
        const nx=x+(Math.random()-.5)*.09,ny=y+(Math.random()-.5)*.09,nz=z-(.12+Math.random()*.05);
        a[o++]=x;a[o++]=y;a[o++]=z;a[o++]=nx;a[o++]=ny;a[o++]=nz;x=nx;y=ny;z=nz;
      }
    }else{
      const ang=b/RAGE_BOLTS*Math.PI*2+Math.random()*.65,dx=Math.cos(ang),dy=Math.sin(ang);
      const len=.15+Math.random()*.09;let x=dx*.02,y=dy*.02;
      for(let s=0;s<RAGE_SEGMENTS;s++){
        const t=(s+1)/RAGE_SEGMENTS,j=(Math.random()-.5)*.07*(s<RAGE_SEGMENTS-1?1:.2);
        const nx=dx*len*t-dy*j,ny=dy*len*t+dx*j;
        a[o++]=x;a[o++]=y;a[o++]=0;a[o++]=nx;a[o++]=ny;a[o++]=0;x=nx;y=ny;
      }
    }
  }
  line.geometry.attributes.position.needsUpdate=true;
}
export function createEquipmentEffects({THREE,scene=null,getScene=null,assets=survivalAssets,projectileAsset=PROJECTILE_ASSET,traceProjectile=null}={}) {
  const G={
    crystal:new THREE.OctahedronGeometry(.6,0),shard:new THREE.ConeGeometry(.45,1.5,4),
    pulse:new THREE.TorusGeometry(1,.12,5,20),ripple:new THREE.TorusGeometry(1,.035,4,28),
    wave:new THREE.TorusGeometry(1,.04,3,16,Math.PI*.95),spark:new THREE.TetrahedronGeometry(1,0),
    orb:new THREE.IcosahedronGeometry(1,0),projRing:new THREE.TorusGeometry(.78,.19,4,12,Math.PI*1.8),
  };
  const glowTex=makeTexture(THREE,false),mistTex=makeTexture(THREE,true);
  const pulseMaterials=Object.fromEntries(Object.entries(EQUIPMENT_ENERGY).map(([id,p])=>[id,
    new THREE.MeshBasicMaterial({color:p.color,transparent:true,opacity:.98,depthWrite:false,toneMapped:false})]));
  const mkMat=()=>new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.9,depthWrite:false,toneMapped:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending});
  const meshPool=Array.from({length:44},()=>{
    const material=mkMat(),mesh=new THREE.Mesh(G.spark,material);mesh.visible=false;mesh.frustumCulled=false;mesh.renderOrder=7;
    return {mesh,material,life:0,duration:1,delay:0,vx:0,vy:0,vz:0,rx:0,ry:0,rz:0,sx0:1,sy0:1,sz0:1,sx1:1,sy1:1,sz1:1,opacity:1,fade:1,ease:0};
  });
  const makeSprites=(n,map)=>Array.from({length:n},()=>{
    const material=new THREE.SpriteMaterial({map,color:0xffffff,transparent:true,opacity:0,depthWrite:false,toneMapped:false,blending:THREE.AdditiveBlending});
    const sprite=new THREE.Sprite(material);sprite.visible=false;sprite.frustumCulled=false;sprite.renderOrder=8;
    return {sprite,material,life:0,duration:1,delay:0,vx:0,vy:0,vz:0,s0:1,s1:1,opacity:1};
  });
  const glowPool=makeSprites(8,glowTex),mistPool=makeSprites(10,mistTex);
  const makeLine=()=>{
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(VERTS*3),3));
    const material=new THREE.LineBasicMaterial({color:0xff314d,transparent:true,opacity:0,depthWrite:false,toneMapped:false,blending:THREE.AdditiveBlending});
    const line=new THREE.LineSegments(geometry,material);line.visible=false;line.frustumCulled=false;line.renderOrder=7;
    return {line,geometry,material,life:0,duration:1,s0:1,s1:1,opacity:1,phase:0};
  };
  const linePool=Array.from({length:6},makeLine);
  let mc=0,sc=0,tc=0,lc=0;
  const projectileRoot=new THREE.Group();projectileRoot.name='equipment-projectiles';
  const projectiles=Array.from({length:PROJECTILE_POOL},()=>{
    const holder=new THREE.Group();holder.name='equipment-projectile';holder.visible=false;holder.frustumCulled=false;
    const mesh=new THREE.Mesh(G.spark,pulseMaterials['frost-viper']);mesh.visible=false;mesh.frustumCulled=false;mesh.renderOrder=7;
    const accent=new THREE.Mesh(G.pulse,new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.85,depthWrite:false,toneMapped:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending}));
    accent.visible=false;accent.frustumCulled=false;accent.renderOrder=7;
    const accentB=accent.clone();accentB.material=accent.material.clone();accentB.visible=false;accentB.frustumCulled=false;accentB.renderOrder=7;
    const accentLine=makeLine().line;
    const halo=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,color:0xffffff,transparent:true,opacity:.55,depthWrite:false,depthTest:true,toneMapped:false,blending:THREE.AdditiveBlending}));
    halo.visible=false;halo.frustumCulled=false;halo.renderOrder=8;
    holder.add(mesh,accent,accentB,accentLine,halo);
    return {holder,mesh,accent,accentB,accentLine,halo,model:null,id:'',life:0,duration:1,vx:0,vy:0,vz:0,width:0,length:0,spin:0,pulse:0,trail:0};
  });
  const forward=new THREE.Vector3(0,0,1),direction=new THREE.Vector3(),tint=new THREE.Color();
  const segmentEnd=new THREE.Vector3();
  const clonedMaterials=new Set();
  let projectileCursor=0,modelState='idle',modelTemplate=null,modelScale=1;
  function attachRoot(){const root=scene||getScene?.();if(root&&projectileRoot.parent!==root)root.add(projectileRoot);}
  function ensureModel(){
    if(modelState!=='idle')return;modelState='loading';
    Promise.resolve().then(()=>assets.load(projectileAsset)).then(gltf=>{
      const template=gltf?.scene||gltf?.scenes?.[0];if(!template)throw new Error('Projectile asset has no scene');
      modelTemplate=template;template.traverse?.(o=>{if(o.isMesh)o.castShadow=o.receiveShadow=o.frustumCulled=false;});
      const bounds=new THREE.Box3().setFromObject(template),size=bounds.isEmpty()?null:bounds.getSize(new THREE.Vector3());
      modelScale=size&&size.z>1e-6?1/size.z:1;for(const p of projectiles)p.model=buildModelClone();modelState='ready';
    }).catch(()=>{modelState='failed';});
  }
  function buildModelClone(){
    const group=modelTemplate.clone(true),tints=[];
    group.traverse(o=>{if(!o.isMesh)return;o.castShadow=o.receiveShadow=o.frustumCulled=false;
      o.material=Array.isArray(o.material)?o.material.map(m=>m.clone()):o.material.clone();
      for(const m of [].concat(o.material)){if(!m)continue;m.toneMapped=false;clonedMaterials.add(m);if(m.color)tints.push({color:m.color.clone(),material:m});}
    });
    group.scale.multiplyScalar(modelScale);group.visible=false;return {group,tints};
  }
  function resetSets(list,objKey){for(const p of list){p.life=0;p.delay=0;const o=p[objKey];o.visible=false;o.removeFromParent();}}
  function clear(){
    resetSets(meshPool,'mesh');resetSets(glowPool,'sprite');resetSets(mistPool,'sprite');resetSets(linePool,'line');
    for(const p of projectiles){p.life=0;p.holder.visible=false;p.mesh.visible=p.halo.visible=p.accent.visible=p.accentB.visible=p.accentLine.visible=false;
      if(p.model)p.model.group.visible=false;p.holder.removeFromParent();}
  }
  function spawnMesh(parent,{id,geo,pos,vel=[0,0,0],dur,delay=0,s=[1,1,1],s1=s,rot=[0,0,0],rx=0,ry=0,rz=0,opacity=.9,fade=1,ease=0,color,blending=THREE.AdditiveBlending}){
    const p=meshPool[mc++%meshPool.length],m=p.mesh;m.removeFromParent();m.geometry=geo;m.material=p.material;
    p.material.color.setHex(color??EQUIPMENT_ENERGY[id].color);p.material.blending=blending;p.material.opacity=opacity;
    Object.assign(p,{life:dur,duration:dur,delay,vx:vel[0],vy:vel[1],vz:vel[2],rx,ry,rz,
      sx0:s[0],sy0:s[1],sz0:s[2],sx1:s1[0],sy1:s1[1],sz1:s1[2],opacity,fade,ease});
    m.position.set(pos[0],pos[1],pos[2]);m.rotation.set(rot[0],rot[1],rot[2]);
    m.scale.set(s[0],s[1],s[2]);m.visible=delay<=0;parent.add(m);return p;
  }
  function spawnSprite(parent,{id,pos,vel=[0,0,0],s,s1,opacity,dur,delay=0,fog=false,color}){
    const pool=fog?mistPool:glowPool,p=pool[(fog?tc++:sc++)%pool.length],o=p.sprite;o.removeFromParent();
    p.material.color.setHex(color??EQUIPMENT_ENERGY[id].color);p.material.opacity=opacity;Object.assign(p,{life:dur,duration:dur,delay,vx:vel[0],vy:vel[1],vz:vel[2],s0:s,s1,opacity});
    o.position.set(pos[0],pos[1],pos[2]);o.scale.set(s,s,1);o.visible=delay<=0;parent.add(o);return p;
  }
  function spawnBolt(parent,{dur=.18,span=.22,trail=false,center=[0,0,.02]}={}){
    const p=linePool[lc++%linePool.length],l=p.line;l.removeFromParent();fillBolts(l,trail);
    Object.assign(p,{life:dur,duration:dur,opacity:.95,phase:Math.random()*6});
    l.material.color.setHex(EQUIPMENT_ENERGY['frost-rage'].color);l.material.opacity=.95;
    l.position.set(center[0],center[1],center[2]);l.rotation.set(0,0,Random()*6);l.scale.setScalar(.85);l.visible=true;parent.add(l);return p;
  }
  const Random=()=>Math.random();
  function muzzle(id,parent){
    if(id==='frost-viper'){
      spawnMesh(parent,{id,geo:G.pulse,pos:[0,0,.03],dur:.16,s:[.07,.07,.07],s1:[.16,.16,.12],opacity:.9,fade:1.6,ease:1});
      spawnSprite(parent,{id,pos:[0,0,.05],s:.055,s1:.14,opacity:.62,dur:.12});
      for(const x of [-1,1])spawnMesh(parent,{id,geo:G.spark,pos:[x*.025,0,.06],vel:[x*.16,0,.28],dur:.15,s:[.012,.012,.022],s1:[.004,.004,.006],opacity:.85});
    }else if(id==='frost-rage'){
      spawnBolt(parent,{dur:.18,span:.22});
      for(const x of [-1,0,1])spawnMesh(parent,{id,geo:G.spark,pos:[x*.02,(x?x*.01:0),.05],vel:[x*.13,(Math.random()-.5)*.12,.28+Math.random()*.15],dur:.13,s:[.011,.011,.05],s1:[.003,.003,.01],opacity:.9});
    }else if(id==='frost-cryo'){
      for(let i=0;i<3;i++){
        const a=i/3*Math.PI*2+.4;
        spawnMesh(parent,{id,geo:G.shard,pos:[Math.cos(a)*.035,Math.sin(a)*.035,.04],vel:[Math.cos(a)*.066,Math.sin(a)*.05,.22+i*.03],dur:.32+i*.02,delay:i*.025,s:[.035,.075,.035],s1:[.02,.045,.02],rot:[Math.PI/2,0,Math.random()*Math.PI],rz:2.4,opacity:.95,color:0xbdf7ff,blending:THREE.NormalBlending});
      }
      for(let i=0;i<3;i++){const a=i/3*Math.PI*2;
        spawnSprite(parent,{id,pos:[Math.cos(a)*.04,Math.sin(a)*.04,.05],vel:[Math.cos(a)*.035,0,.07],s:.08,s1:.2,opacity:.23,dur:.38,delay:i*.04,fog:true,color:0x9fefff});}
    }else if(id==='frost-havoc'){
      for(let i=0;i<2;i++)spawnMesh(parent,{id,geo:G.ripple,pos:[0,0,.04+i*.025],dur:.27+i*.04,delay:i*.045,s:[.045+i*.025,.045+i*.025,.5],s1:[.2+i*.065,.2+i*.065,1.1],opacity:.85,fade:1.4,ease:1});
      spawnSprite(parent,{id,pos:[0,0,.06],s:.04,s1:.11,opacity:.48,dur:.18});
    }else{
      for(let i=0;i<3;i++)spawnMesh(parent,{id,geo:G.wave,pos:[0,0,.04],dur:.2+i*.02,delay:i*.028,s:[.045+i*.008,.045+i*.008,.5],s1:[.19+i*.022,.19+i*.022,.8],rot:[0,0,i*Math.PI*2/3],rz:(i%2?1:-1)*13,opacity:.9,fade:1.2,ease:1});
    }
  }
  function impact(pos,id){
    const parent=projectileRoot;if(id==='frost-viper'){
      spawnMesh(parent,{id,geo:G.pulse,pos,dur:.16,s:[.035,.035,.035],s1:[.13,.13,.1],opacity:.8,fade:1.6,ease:1});
      spawnSprite(parent,{id,pos,s:.03,s1:.1,opacity:.5,dur:.13});
    }else if(id==='frost-rage'){spawnBolt(parent,{dur:.17,span:.18,center:pos});}
    else if(id==='frost-cryo'){
      for(let i=0;i<4;i++){const a=i/4*Math.PI*2+.3;
        spawnMesh(parent,{id,geo:G.shard,pos,vel:[Math.cos(a)*.16,(Math.random()-.3)*.1,Math.sin(a)*.16],dur:.28,s:[.028,.06,.028],s1:[.012,.02,.012],rot:[Math.PI/2+Math.random()*.6,0,Math.random()*Math.PI],rz:4,opacity:.92,color:0xbdf7ff,blending:THREE.NormalBlending});}
      spawnSprite(parent,{id,pos,s:.1,s1:.24,opacity:.24,dur:.34,fog:true,color:0x9fefff});
    }else if(id==='frost-havoc'){
      for(let i=0;i<2;i++)spawnMesh(parent,{id,geo:G.ripple,pos,dur:.26+i*.04,delay:i*.045,s:[.04,.04,.5],s1:[.21+i*.05,.21+i*.05,1],opacity:.8,fade:1.4,ease:1});
    }else{
      for(let i=0;i<2;i++)spawnMesh(parent,{id,geo:G.wave,pos,dur:.2+i*.03,delay:i*.035,s:[.04,.04,.5],s1:[.19+i*.02,.19+i*.02,.8],rot:[0,0,i*Math.PI],rz:(i?1:-1)*12,opacity:.85,fade:1.2,ease:1});
    }
  }
  function emit(anchor,id){
    const profile=EQUIPMENT_ENERGY[id];if(!anchor||!profile)return;muzzle(id,anchor);
  }
  function launch(origin,directionVector,id){
    const profile=EQUIPMENT_ENERGY[id];if(!origin||!directionVector||!profile)return;
    const length=Math.hypot(directionVector.x,directionVector.y,directionVector.z);if(length<1e-6)return;
    ensureModel();attachRoot();const g=profile.projectile,p=projectiles[projectileCursor++%projectiles.length];
    Object.assign(p,{id,life:g.life,duration:g.life,vx:directionVector.x/length*g.speed,vy:directionVector.y/length*g.speed,vz:directionVector.z/length*g.speed,
      width:g.width,length:g.length,spin:g.spin||0,pulse:g.pulse||0,trail:.05});
    p.holder.position.set(origin.x,origin.y,origin.z);direction.set(p.vx,p.vy,p.vz).normalize();p.holder.quaternion.setFromUnitVectors(forward,direction);p.holder.scale.setScalar(1);
    p.mesh.geometry=g.shape==='orb'?G.orb:g.shape==='ring'?G.projRing:g.shape==='shard'?G.crystal:G.shard;
    p.mesh.material=pulseMaterials[id];p.mesh.visible=!p.model;
    p.accent.visible=p.accentB.visible=p.accentLine.visible=false;
    if(p.model){p.model.group.visible=true;tint.setHex(profile.color);for(const entry of p.model.tints){
      entry.material.color.copy(entry.color).lerp(tint,MODEL_TINT);if(entry.material.emissive)entry.material.emissive.copy(tint).multiplyScalar(MODEL_EMISSIVE);}}
    p.halo.material.color.setHex(profile.color);p.halo.material.opacity=.5;p.halo.visible=true;
    const c=p.accent.material,cb=p.accentB.material;c.color.setHex(profile.color);cb.color.setHex(profile.color);c.opacity=cb.opacity=.85;
    p.accent.position.set(0,0,-.38);p.accent.rotation.set(0,0,0);p.accent.scale.set(1,1,1);
    p.accentB.position.set(0,0,-.2);p.accentB.rotation.set(0,0,0);p.accentB.scale.set(1,1,1);
    if(id==='frost-viper'){c.blending=THREE.AdditiveBlending;p.accent.geometry=G.pulse;p.accent.visible=true;}
    else if(id==='frost-rage'){p.accentLine.visible=true;fillBolts(p.accentLine,true);p.accentLine.material.opacity=.9;p.accentLine.rotation.set(0,0,0);}
    else if(id==='frost-cryo'){
      c.blending=THREE.NormalBlending;p.accent.geometry=G.crystal;p.accent.visible=true;
      cb.blending=THREE.NormalBlending;cb.color.setHex(0xc6f8ff);p.accentB.geometry=G.crystal;p.accentB.visible=true;
    }else if(id==='frost-havoc'){c.blending=THREE.AdditiveBlending;p.accent.geometry=G.ripple;p.accent.visible=true;}
    else{const waveMat=(mat)=>{mat.blending=THREE.AdditiveBlending;return mat;};waveMat(c);waveMat(cb);
      p.accent.geometry=G.wave;p.accent.visible=true;p.accentB.geometry=G.wave;p.accentB.visible=true;}
    p.holder.visible=true;attachRoot();projectileRoot.add(p.holder);
  }
  function updateMesh(p,step){
    if(p.delay>0){p.delay-=step;if(p.delay>0)return;}
    p.life=Math.max(0,p.life-step);const m=p.mesh;
    if(!p.life){m.visible=false;m.removeFromParent();return;}
    const t=1-p.life/p.duration,e=p.ease?1-(1-t)**3:t;
    m.position.x+=p.vx*step;m.position.y+=p.vy*step;m.position.z+=p.vz*step;
    m.rotation.x+=p.rx*step;m.rotation.y+=p.ry*step;m.rotation.z+=p.rz*step;
    m.scale.set(p.sx0+(p.sx1-p.sx0)*e,p.sy0+(p.sy1-p.sy0)*e,p.sz0+(p.sz1-p.sz0)*e);
    p.material.opacity=p.opacity*Math.pow(1-t,p.fade);m.visible=true;
  }
  function updateSprite(p,step){
    if(p.delay>0){p.delay-=step;if(p.delay>0)return;}
    p.life=Math.max(0,p.life-step);const o=p.sprite;
    if(!p.life){o.visible=false;o.removeFromParent();return;}
    const t=1-p.life/p.duration,s=p.s0+(p.s1-p.s0)*(1-(1-t)**2);
    o.position.x+=p.vx*step;o.position.y+=p.vy*step;o.position.z+=p.vz*step;
    o.scale.set(s,s,1);p.material.opacity=p.opacity*(1-t);o.visible=true;
  }
  function updateLine(p,step){
    p.life=Math.max(0,p.life-step);const l=p.line;
    if(!p.life){l.visible=false;l.removeFromParent();return;}
    const t=1-p.life/p.duration,e=1-(1-t)**2;
    l.scale.setScalar(.85+.4*e);l.rotation.z+=step*(2+Math.sin(p.phase)*2);
    l.material.opacity=p.opacity*(1-t)*(.55+.45*Math.abs(Math.sin(p.life*90+p.phase)));l.visible=true;
  }
  function update(dt){
    if(projectileRoot.parent===null)attachRoot();const step=Math.max(0,Math.min(.08,dt||0));
    for(const p of meshPool)if(p.life>0)updateMesh(p,step);
    for(const p of glowPool)if(p.life>0)updateSprite(p,step);
    for(const p of mistPool)if(p.life>0)updateSprite(p,step);
    for(const p of linePool)if(p.life>0)updateLine(p,step);
    for(const p of projectiles){
      if(p.life<=0)continue;
      if(traceProjectile){
        const travel=Math.min(step,p.life);
        segmentEnd.set(p.holder.position.x+p.vx*travel,p.holder.position.y+p.vy*travel,p.holder.position.z+p.vz*travel);
        const hit=traceProjectile(p.holder.position,segmentEnd,p.id);
        if(hit)audio.play('impact',{scope:'survival/equipment-impact',volume:.55,priority:2,cooldown:.08});
        if(hit){p.holder.position.set(hit.x,hit.y,hit.z);p.life=0;}
      }
      p.life=Math.max(0,p.life-step);
      if(!p.life){impact([p.holder.position.x,p.holder.position.y,p.holder.position.z],p.id);
        p.holder.visible=false;p.mesh.visible=p.halo.visible=p.accent.visible=p.accentB.visible=p.accentLine.visible=false;
        if(p.model)p.model.group.visible=false;p.holder.removeFromParent();continue;}
      p.holder.position.x+=p.vx*step;p.holder.position.y+=p.vy*step;p.holder.position.z+=p.vz*step;
      const age=1-p.life/p.duration,fade=Math.min(1,p.life/.16);
      p.halo.material.opacity=.5*fade;p.halo.scale.setScalar(Math.max(.4,p.width*(p.id==='frost-viper'?2.1:3))*(1+Math.sin(age*28)*.05));
      if(p.spin&&!['frost-viper','frost-rage'].includes(p.id)){if(p.id==='frost-cryo')p.holder.rotateZ(p.spin*step),p.holder.rotateY(p.spin*.55*step);
        else if(p.id==='frost-havoc')p.holder.rotateX(p.spin*step);else p.holder.rotateZ(p.spin*step);}
      const pulse=p.pulse?1+Math.sin(age*Math.PI*8)*p.pulse:1;
      p.mesh.scale.set(p.width*pulse*fade,p.width*pulse*fade,p.length*(1+(pulse-1)*.4)*fade);
      if(p.model)p.model.group.visible=true,p.model.group.scale.setScalar(modelScale*fade);
      const c=p.accent.material,cb=p.accentB.material;
      if(p.id==='frost-viper'){const s=(.11+Math.sin(age*Math.PI)*.085)*fade;p.accent.scale.set(s,s,s*.55);p.accent.rotation.z+=step*3;c.opacity=.8*fade;}
      else if(p.id==='frost-rage'){p.accentLine.material.opacity=fade*(.42+.5*Math.abs(Math.sin(age*55)));p.accentLine.rotation.z+=step*7;}
      else if(p.id==='frost-cryo'){
        p.accent.position.set(Math.cos(age*10)*.05,Math.sin(age*10)*.05,-.4);p.accent.rotation.x+=step*5;p.accent.rotation.y+=step*7;
        p.accent.scale.set(.045*fade,.045*fade,.19*fade);c.opacity=.92*fade;
        p.accentB.position.set(-Math.cos(age*10)*.05,-Math.sin(age*10)*.05,-.33);p.accentB.rotation.x-=step*4;p.accentB.rotation.y+=step*6;
        p.accentB.scale.set(.03*fade,.03*fade,.13*fade);cb.opacity=.8*fade;
      }else if(p.id==='frost-havoc'){
        const s=(.16+age*.13)*fade;p.accent.scale.set(s,s,s*.65);p.accent.rotation.z+=step*2;c.opacity=.75*fade*(.6+.4*Math.sin(age*Math.PI));
      }else{
        const s=(.17+age*.13)*fade;p.accent.scale.set(s,s,s);p.accent.rotation.z+=step*11;c.opacity=.82*fade;
        p.accentB.scale.set(s*.82,s*.82,s*.82);p.accentB.rotation.z-=step*9;cb.opacity=.65*fade;
      }
      p.trail-=step;
      if(p.trail<=0&&p.life>.08){
        p.trail=p.id==='frost-cryo'?.085:.055;
        if(p.id==='frost-cryo')spawnSprite(projectileRoot,{id:p.id,pos:[p.holder.position.x,p.holder.position.y,p.holder.position.z],vel:[0,0,0],s:.09,s1:.2,opacity:.2,dur:.28,fog:true,color:0x9fefff});
        else spawnMesh(projectileRoot,{id:p.id,geo:p.id==='frost-viper'?G.pulse:p.id==='frost-havoc'?G.orb:p.id==='frost-reaper'?G.spark:G.spark,
          pos:[p.holder.position.x,p.holder.position.y,p.holder.position.z],vel:[-p.vx*.04,.015,-p.vz*.04],dur:.16,
          s:p.id==='frost-viper'?[.025,.025,.025]:[.012,.012,.035],opacity:.72});
      }
    }
  }
  return {emit,launch,update,clear,snapshot:()=>({attached:Boolean(projectileRoot.parent),model:modelState,
    active:projectiles.filter(p=>p.life>0).map(p=>({id:p.id,position:p.holder.position.toArray(),life:p.life}))}),dispose(){
    clear();projectileRoot.removeFromParent();Object.values(G).forEach(g=>g.dispose());
    for(const p of meshPool)p.material.dispose();
    for(const p of glowPool)p.material.dispose();for(const p of mistPool)p.material.dispose();
    for(const p of linePool){p.geometry.dispose();p.material.dispose();}
    for(const p of projectiles){p.accent.material.dispose();p.accentB.material.dispose();p.accentLine.geometry.dispose();p.accentLine.material.dispose();p.halo.material.dispose();}
    Object.values(pulseMaterials).forEach(m=>m.dispose());clonedMaterials.forEach(m=>m.dispose());clonedMaterials.clear();
    glowTex?.dispose();mistTex?.dispose();
  }};
}
