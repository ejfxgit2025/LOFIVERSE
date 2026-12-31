// Redraw bookkeeping only. Detection events/expiry are owned by the existing
// enemy adapter; observing a frame must never extend a marker's lifetime.
export function createEnemyMarkerRedraw(){
 let paintedIds=new Set();
 return {
  check(state){
   const ids=new Set((state?.detected||[]).map(marker=>marker.id));
   return {active:ids.size>0,removed:[...paintedIds].some(id=>!ids.has(id))};
  },
  // Commit only after drawing, so throttled frames cannot lose a pending erase.
  painted(state){paintedIds=new Set((state?.detected||[]).map(marker=>marker.id));},
 };
}
