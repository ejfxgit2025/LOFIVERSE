// Bounded deterministic variation: generation changes composition and sites.
// Candidates are only proposals; the streamed adapter must validate every one.
export function encounterCandidates(region,generation=0,attempts=20){
 const out=[];
 for(let i=0;i<attempts;i++){
  const angle=(i+generation*7+1)*2.399963229728653;
  const radius=region.radius*(.24+.56*((i*7+generation*3)%17)/16);
  out.push({x:region.x+Math.sin(angle)*radius,z:region.z+Math.cos(angle)*radius,yaw:angle+Math.PI});
 }
 return out;
}
