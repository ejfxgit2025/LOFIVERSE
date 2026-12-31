// Model residency only: body state, colliders, map markers and driving survive.
export const VEHICLE_MEMORY=Object.freeze({loadRadius:150,unloadRadius:250,graceMs:15_000});
// Phase 5 distant inactive models: swap to the supplied far asset when the
// vehicle is genuinely far OR projects tiny on screen, with hysteresis on both
// thresholds so a moving camera cannot flicker between hierarchies.
export const VEHICLE_LOD=Object.freeze({farStart:90,farHysteresis:0.85,screenFar:0.05,screenNear:0.075});
export function vehicleModelLevel({distance=0,screenFraction=1,occupied=false},current='near') {
  if(occupied)return 'near';
  if(current==='far')return distance<VEHICLE_LOD.farStart*VEHICLE_LOD.farHysteresis&&screenFraction>VEHICLE_LOD.screenNear?'near':'far';
  return distance>VEHICLE_LOD.farStart||screenFraction<VEHICLE_LOD.screenFar?'far':'near';
}
export function shouldReleaseVehicleModel(entry,focus,time,{occupiedBody=null,visible=false}={}) {
  const position=entry.body.position;
  if(entry.body===occupiedBody||visible||Math.hypot(position.x-focus.x,position.z-focus.z)<=VEHICLE_MEMORY.unloadRadius){
    entry.farSince=null;return false;
  }
  if(entry.farSince==null)entry.farSince=time;
  return time-entry.farSince>=VEHICLE_MEMORY.graceMs;
}
