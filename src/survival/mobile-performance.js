// Mobile-only policies. Call sites retain the original desktop paths.
export function createMobileFramePacer(){
  let next=0;
  return {reset(){next=0;},due(time,fps){
    const interval=1000/(fps===60?60:30);
    if(!next){next=time+interval;return true;}
    if(time+.5<next)return false;
    // Keep phase across a late RAF, but never run catch-up simulation frames.
    next+=interval;
    if(next<=time+.5)next=time+interval;
    return true;
  }};
}

export function createMobileStreamGate(){
  let last=-Infinity,x=Infinity,z=Infinity,vx=Infinity,vz=Infinity,revision=-1;
  return {due(point,velocity,time,currentRevision){
    // Bound queue planning, not collision availability. Required footprints
    // still bypass this gate synchronously through the existing streamer API.
    const dx=point.x-x,dz=point.z-z,dvx=velocity.x-vx,dvz=velocity.z-vz;
    if(time-last<100&&dx*dx+dz*dz<36&&dvx*dvx+dvz*dvz<16&&revision===currentRevision)return false;
    x=point.x;z=point.z;vx=velocity.x;vz=velocity.z;last=time;revision=currentRevision;return true;
  }};
}

// First use of a final instanced/color/wind shader variant is queued before
// attachment. Reused geometry/materials do not trigger per-chunk warmups.
export function createMobileProgramPrewarmer({renderer,camera,scene,work}){
  let compiled=new WeakMap(),disabled=false;
  async function prepare(object,signal,lane='scenery'){
    if(disabled||!renderer.compileAsync)return;
    const variants=[];
    object.traverse(node=>{
      if(!node.isMesh)return;
      const attributes=Object.keys(node.geometry?.attributes||{}).sort().join(',');
      for(const material of Array.isArray(node.material)?node.material:[node.material]){
        if(!material)continue;
        const key=`${material.version}:${Boolean(node.isInstancedMesh)}:${Boolean(node.instanceColor)}:${attributes}`;
        if(!compiled.get(material)?.has(key))variants.push({material,key});
      }
    });
    if(!variants.length)return;
    try{await work.run(()=>renderer.compileAsync(object,camera,scene),{signal,lane,exclusive:true});}
    catch(error){
      if(signal.aborted)throw error;
      // Optional prewarming cannot remove terrain/solids or endlessly retry.
      disabled=true;return;
    }
    if(signal.aborted)throw new Error('Chunk cancelled');
    for(const {material,key}of variants){let keys=compiled.get(material);if(!keys){keys=new Set();compiled.set(material,keys);}keys.add(key);}
  }
  prepare.reset=()=>{compiled=new WeakMap();disabled=false;};
  return prepare;
}

// Reuse mesh spheres instead of computing vertex AABBs for arriving GLBs.
// Union every mesh's sphere (including both LODs), after updating ancestors.
// Shader sway and floating displays retain the runtime's existing 10 m margin.
export function createMobileBounds(THREE){
  const scratch=new THREE.Sphere();
  return (object,target=new THREE.Sphere())=>{
    object.updateWorldMatrix(true,true);target.makeEmpty();
    object.traverse(node=>{
      if(!node.isMesh&&!node.isPoints&&!node.isSprite)return;
      let sphere;
      if(node.isInstancedMesh){if(!node.boundingSphere)node.computeBoundingSphere();sphere=node.boundingSphere;}
      else if(node.geometry){if(!node.geometry.boundingSphere)node.geometry.computeBoundingSphere();sphere=node.geometry.boundingSphere;}
      if(sphere&&!sphere.isEmpty())target.union(scratch.copy(sphere).applyMatrix4(node.matrixWorld));
    });
    // Unknown/non-geometric children must never cause a false-negative cull.
    if(target.isEmpty()){target.center.setFromMatrixPosition(object.matrixWorld);target.radius=1000;}
    return target;
  };
}
