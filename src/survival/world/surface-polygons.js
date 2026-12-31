// Construction-time polygon operations. Vertices carry x/z and optional u/v;
// all cuts interpolate UVs, preserving the existing road texture at seams.
export function cutPolygon(poly, distance) {
  const inside=[],outside=[];
  for(let i=0;i<poly.length;i++){
    const a=poly[i],b=poly[(i+1)%poly.length],da=distance(a),db=distance(b);
    if(da>=0)inside.push(a);
    if(da<=0)outside.push(a);
    if((da>0&&db<0)||(da<0&&db>0)){
      const t=da/(da-db),p={x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t};
      if(a.u!==undefined){p.u=a.u+(b.u-a.u)*t;p.v=a.v+(b.v-a.v)*t;}
      inside.push(p);outside.push(p);
    }
  }
  return [inside,outside];
}
export function polygonArea(poly){let a=0;for(let i=0;i<poly.length;i++){const p=poly[i],q=poly[(i+1)%poly.length];a+=p.x*q.z-q.x*p.z;}return a/2;}
export function subtractPolygon(poly,mask){
  const sign=Math.sign(polygonArea(mask)),pieces=[];let remainder=poly;
  for(let i=0;i<mask.length&&remainder.length>=3;i++){
    const a=mask[i],b=mask[(i+1)%mask.length];
    const [inside,outside]=cutPolygon(remainder,p=>sign*((b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x)));
    if(outside.length>=3&&Math.abs(polygonArea(outside))>1e-8)pieces.push(outside);
    remainder=inside;
  }
  return pieces;
}
export function polygonBounds(poly){return {minX:Math.min(...poly.map(p=>p.x)),maxX:Math.max(...poly.map(p=>p.x)),minZ:Math.min(...poly.map(p=>p.z)),maxZ:Math.max(...poly.map(p=>p.z))};}
export const boundsOverlap=(a,b)=>a.minX<b.maxX&&a.maxX>b.minX&&a.minZ<b.maxZ&&a.maxZ>b.minZ;
// Split at BOTH grid lines and each terrain-cell diagonal. Each resulting
// polygon lies on one terrain plane, not merely at correct-height corners.
export function* terrainPolygons(poly,c,segments){
  const step=(c.maxX-c.minX)/segments,b=polygonBounds(poly);
  const x0=Math.max(0,Math.floor((b.minX-c.minX)/step)),x1=Math.min(segments-1,Math.floor((b.maxX-c.minX)/step));
  const z0=Math.max(0,Math.floor((b.minZ-c.minZ)/step)),z1=Math.min(segments-1,Math.floor((b.maxZ-c.minZ)/step));
  for(let iz=z0;iz<=z1;iz++)for(let ix=x0;ix<=x1;ix++){
    const x=c.minX+ix*step,z=c.minZ+iz*step;let p=poly;
    for(const d of [v=>v.x-x,v=>x+step-v.x,v=>v.z-z,v=>z+step-v.z])p=cutPolygon(p,d)[0];
    if(p.length<3)continue;
    for(const q of cutPolygon(p,v=>x+z+step-v.x-v.z))if(q.length>=3&&Math.abs(polygonArea(q))>1e-8)yield q;
  }
}
