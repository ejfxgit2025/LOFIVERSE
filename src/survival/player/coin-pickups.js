import {COIN_BOXES,coinBoxesForCell} from '../world/regional-content.js';
import {cellAt,cell} from '../world/config.js';
import {surfaceHeightAt} from '../world/terrain.js';
import {coinState} from '../../player/coin-collection.js';
import {createCollectibleColliders} from './collectible-colliders.js';

// Ammo-style leased static instance batches. This owner supplies one candidate
// to equipment's existing nearest/pickup prompt; it owns no keyboard/touch UI.
export function createCoinPickups({THREE,scene,player,assets,doc,now=()=>Date.now(),mobile=false,
  canOccupy=()=>true,readProfile,claim,addCollider,removeCollider}={}){
  let profile=null,nearby=[],cellKey='',dirty=true,probeAt=0,nextExpiry=Infinity;
  let lease=null,loading=false,disposed=false,retryAt=0;
  const batches=[],shown=new Set(),dummy=new THREE.Object3D(),matrix=new THREE.Matrix4();
  // Physical presence: one small cylinder per visible box, removed on collect.
  const colliders=createCollectibleColliders({kind:'coin-box',addCollider,removeCollider});
  function request(type,detail={}){
    if(typeof globalThis.CustomEvent==='function')doc?.dispatchEvent?.(new CustomEvent(type,{detail}));
    return detail;
  }
  function sync(){profile=readProfile?readProfile():request('lofiverse:coin-state').profile;dirty=true;}
  function neighborhood(){
    const c=cellAt(player.position.x,player.position.z),key=c?.key||'';
    if(key===cellKey)return;cellKey=key;nearby=[];
    if(c)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)nearby.push(...coinBoxesForCell(cell(c.x+dx,c.z+dz)));
    dirty=true;
  }
  function available(p,t){const s=coinState(profile,p.box);return Boolean(profile&&s&&s.position===p.position&&s.readyAt<=t);}
  function rebuild(t){
    shown.clear();nextExpiry=Infinity;let count=0;const solids=[];
    for(const p of nearby){
      const s=coinState(profile,p.box);
      if(s?.readyAt>t)nextExpiry=Math.min(nextExpiry,s.readyAt);
      if(!available(p,t)||!canOccupy(p.x,p.z))continue;
      shown.add(p);const gy=surfaceHeightAt(p.x,p.z,mobile?16:32);
      dummy.position.set(p.x,gy+.008,p.z);
      dummy.rotation.set(0,p.box.yaw,0);dummy.scale.setScalar(1);dummy.updateMatrix();
      for(const b of batches){matrix.multiplyMatrices(dummy.matrix,b.transform);b.mesh.setMatrixAt(count,matrix);}
      count++;solids.push({id:p.box.id,x:p.x,z:p.z,y:gy});
    }
    for(const b of batches){b.mesh.count=count;b.mesh.visible=count>0;if(count){b.mesh.instanceMatrix.needsUpdate=true;b.mesh.computeBoundingSphere();}}
    colliders.sync(solids);
    dirty=false;
  }
  function load(){
    if(disposed||loading||lease||!scene||!profile||typeof assets?.acquire!=='function'||now()<retryAt)return;
    let current;
    try{current=assets.acquire('coin-box');}catch{retryAt=now()+10000;return;}
    loading=true;
    current.promise.then(gltf=>{
      if(disposed){current.release();return;}
      gltf.scene.updateMatrixWorld(true);
      const bounds=new THREE.Box3().setFromObject(gltf.scene),size=bounds.getSize(new THREE.Vector3());
      if(bounds.isEmpty()||!Number.isFinite(size.length())||size.length()<1e-6)throw Error('Invalid coin bounds');
      const scale=Math.min(.9/Math.max(size.x,size.z),.8/size.y);
      const normalize=new THREE.Matrix4().makeScale(scale,scale,scale);
      normalize.setPosition(-(bounds.min.x+bounds.max.x)*scale/2,-bounds.min.y*scale,-(bounds.min.z+bounds.max.z)*scale/2);
      gltf.scene.traverse(source=>{
        if(!source.isMesh||!source.geometry)return;
        const mesh=new THREE.InstancedMesh(source.geometry,source.material,COIN_BOXES.length);
        mesh.name='lg-coin-boxes';mesh.count=0;mesh.visible=false;mesh.castShadow=false;mesh.receiveShadow=false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);scene.add(mesh);
        batches.push({mesh,transform:new THREE.Matrix4().multiplyMatrices(normalize,source.matrixWorld)});
      });
      if(!batches.length)throw Error('Coin box has no mesh');
      lease=current;dirty=true;rebuild(now());
    }).catch(error=>{current.release();retryAt=now()+10000;console.warn('Coin box unavailable',error);})
      .finally(()=>{loading=false;});
  }
  function update(){
    if(disposed)return;neighborhood();const t=now();
    if(t>=probeAt){probeAt=t+350;
      for(const p of nearby)if(shown.has(p)!==Boolean(available(p,t)&&canOccupy(p.x,p.z))){dirty=true;break;}
      if(!lease&&!loading&&nearby.some(p=>Math.hypot(p.x-player.position.x,p.z-player.position.z)<92))load();
    }
    if(dirty||t>=nextExpiry)rebuild(t);
  }
  function nearest(range=2.65){
    if(!lease)return null;
    const t=now();let best=null,distance=range;
    for(const p of shown){
      if(!available(p,t))continue;
      const d=Math.hypot(p.x-player.position.x,p.z-player.position.z);
      if(d<distance&&Math.abs(surfaceHeightAt(p.x,p.z,mobile?16:32)-player.position.y)<2.5){distance=d;best=p;}
    }
    return best?{box:best.box,site:best,distance}:null;
  }
  function collect(candidate){
    // Re-evaluate reachability and current persisted claim at the input boundary.
    const focus=nearest();if(!focus||focus.box.id!==candidate.box.id||!canOccupy(focus.site.x,focus.site.z))return 0;
    try{
      const t=now(),result=claim?claim(focus.box,t,canOccupy):request('lofiverse:coin-collect',{box:focus.box,time:t,canOccupy}).result;
      if(!result){sync();rebuild(t);return 0;}
      profile=result.profile;dirty=true;rebuild(t);return result.gold;
    }catch{sync();rebuild(now());return 0;}
  }
  function changed(){sync();}
  doc?.addEventListener?.('lofiverse:profile-changed',changed);
  doc?.addEventListener?.('lofiverse:profile-restored',changed);
  sync();
  return {update,nearest,collect,
    suspend(){for(const b of batches)b.mesh.visible=false;colliders.clear();dirty=true;},
    snapshot:()=>({loaded:Boolean(lease),visible:batches[0]?.mesh.visible?batches[0].mesh.count:0,colliders:colliders.count()}),
    dispose(){if(disposed)return;disposed=true;colliders.clear();for(const b of batches){b.mesh.removeFromParent();b.mesh.dispose();}batches.length=0;lease?.release();lease=null;
      doc?.removeEventListener?.('lofiverse:profile-changed',changed);doc?.removeEventListener?.('lofiverse:profile-restored',changed);},
  };
}
