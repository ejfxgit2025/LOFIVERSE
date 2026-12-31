import {HEALTH_BOXES,healthBoxesForCell} from '../world/regional-content.js';
import {cellAt,cell} from '../world/config.js';
import {surfaceHeightAt} from '../world/terrain.js';
import {createCollectibleColliders} from './collectible-colliders.js';

// Health boxes reuse the leased static instance batches of the existing
// collectibles: one shared GLB, one InstancedMesh per source mesh, ground
// aligned. Unlike coins they are consumed automatically on contact, so this
// owner exposes proximity probes and collection instead of a pickup prompt.
export function createHealthPickups({THREE,scene,player,assets,doc,now=()=>Date.now(),mobile=false,
  available=()=>true,expiry=()=>Infinity,onNearby=()=>{},addCollider,removeCollider}={}){
  let nearby=[],cellKey='',dirty=true,probeAt=0,nextExpiry=Infinity;
  let lease=null,loading=false,disposed=false,retryAt=0;
  const batches=[],shown=new Set(),dummy=new THREE.Object3D(),matrix=new THREE.Matrix4();
  // Physical presence: one small cylinder per visible box, removed on collect.
  const colliders=createCollectibleColliders({kind:'health-box',addCollider,removeCollider});
  function neighborhood(){
    const c=cellAt(player.position.x,player.position.z),key=c?.key||'';
    if(key===cellKey)return;cellKey=key;nearby=[];
    if(c)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)nearby.push(...healthBoxesForCell(cell(c.x+dx,c.z+dz)));
    dirty=true;
  }
  function rebuild(t){
    shown.clear();nextExpiry=Infinity;let count=0;const solids=[];
    for(const p of nearby){
      const until=expiry(p.id);
      if(Number.isFinite(until))nextExpiry=Math.min(nextExpiry,until);
      if(!available(p.id,t))continue;
      shown.add(p);const gy=surfaceHeightAt(p.x,p.z,mobile?16:32);
      dummy.position.set(p.x,gy+.012,p.z);
      dummy.rotation.set(0,p.yaw,0);dummy.scale.setScalar(1);dummy.updateMatrix();
      for(const b of batches){matrix.multiplyMatrices(dummy.matrix,b.transform);b.mesh.setMatrixAt(count,matrix);}
      count++;solids.push({id:p.id,x:p.x,z:p.z,y:gy});
    }
    for(const b of batches){b.mesh.count=count;b.mesh.visible=count>0;if(count){b.mesh.instanceMatrix.needsUpdate=true;b.mesh.computeBoundingSphere();}}
    colliders.sync(solids);
    dirty=false;
  }
  function load(){
    if(disposed||loading||lease||!scene||typeof assets?.acquire!=='function'||now()<retryAt)return;
    let current;
    try{current=assets.acquire('health-box');}catch{retryAt=now()+10000;return;}
    loading=true;
    current.promise.then(gltf=>{
      if(disposed){current.release();return;}
      gltf.scene.updateMatrixWorld(true);
      const bounds=new THREE.Box3().setFromObject(gltf.scene),size=bounds.getSize(new THREE.Vector3());
      if(bounds.isEmpty()||!Number.isFinite(size.length())||size.length()<1e-6)throw Error('Invalid health box bounds');
      const scale=Math.min(.9/Math.max(size.x,size.z),.8/size.y);
      const normalize=new THREE.Matrix4().makeScale(scale,scale,scale);
      normalize.setPosition(-(bounds.min.x+bounds.max.x)*scale/2,-bounds.min.y*scale,-(bounds.min.z+bounds.max.z)*scale/2);
      gltf.scene.traverse(source=>{
        if(!source.isMesh||!source.geometry)return;
        const mesh=new THREE.InstancedMesh(source.geometry,source.material,HEALTH_BOXES.length);
        mesh.name='health-boxes';mesh.count=0;mesh.visible=false;mesh.castShadow=false;mesh.receiveShadow=false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);scene.add(mesh);
        batches.push({mesh,transform:new THREE.Matrix4().multiplyMatrices(normalize,source.matrixWorld)});
      });
      if(!batches.length)throw Error('Health box model has no mesh');
      lease=current;dirty=true;rebuild(now());
    }).catch(error=>{current.release();retryAt=now()+10000;console.warn('Health box unavailable',error);})
      .finally(()=>{loading=false;});
  }
  function update(){
    if(disposed)return;neighborhood();const t=now();
    if(t>=probeAt){probeAt=t+350;
      for(const p of nearby)if(shown.has(p)!==(available(p.id,t))){dirty=true;break;}
      if(!lease&&!loading&&nearby.some(p=>Math.hypot(p.x-player.position.x,p.z-player.position.z)<92))load();
    }
    if(dirty||t>=nextExpiry)rebuild(t);
    onNearby(shown.size);
  }
  function nearest(range=2.3){
    if(!lease)return null;
    const t=now();let best=null,distance=range;
    for(const p of shown){
      const d=Math.hypot(p.x-player.position.x,p.z-player.position.z);
      if(d<distance&&Math.abs(surfaceHeightAt(p.x,p.z,mobile?16:32)-player.position.y)<2.5){distance=d;best=p;}
    }
    return best?{box:best,distance}:null;
  }
  function changed(){dirty=true;}
  doc?.addEventListener?.('lofiverse:health-boxes-changed',changed);
  return {update,nearest,
    suspend(){for(const b of batches)b.mesh.visible=false;colliders.clear();dirty=true;},
    snapshot:()=>({loaded:Boolean(lease),visible:batches[0]?.mesh.visible?batches[0].mesh.count:0,colliders:colliders.count()}),
    dispose(){if(disposed)return;disposed=true;colliders.clear();for(const b of batches){b.mesh.removeFromParent();b.mesh.dispose();}batches.length=0;lease?.release();lease=null;
      doc?.removeEventListener?.('lofiverse:health-boxes-changed',changed);},
  };
}
