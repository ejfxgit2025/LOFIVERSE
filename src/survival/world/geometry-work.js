// Same indexed area-weighted accumulation as BufferGeometry.computeVertexNormals,
// split without changing vertex/index order or Float32 accumulation semantics.
export function* vertexNormalsSteps(THREE,geometry){
 const position=geometry.attributes.position,normal=new THREE.Float32BufferAttribute(new Float32Array(position.count*3),3);
 const index=geometry.index.array,a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),cb=new THREE.Vector3(),ab=new THREE.Vector3();
 geometry.setAttribute('normal',normal);const n=normal.array;
 for(let i=0;i<index.length;i+=3){
  const ia=index[i],ib=index[i+1],ic=index[i+2];a.fromBufferAttribute(position,ia);b.fromBufferAttribute(position,ib);c.fromBufferAttribute(position,ic);
  cb.subVectors(c,b);ab.subVectors(a,b);cb.cross(ab);
  for(const v of [ia,ib,ic]){const o=v*3;n[o]+=cb.x;n[o+1]+=cb.y;n[o+2]+=cb.z;}
  if(i%768===765)yield;
 }
 for(let i=0;i<position.count;i++){a.fromBufferAttribute(normal,i).normalize();normal.setXYZ(i,a.x,a.y,a.z);if(i%256===255)yield;}
 normal.needsUpdate=true;
}
