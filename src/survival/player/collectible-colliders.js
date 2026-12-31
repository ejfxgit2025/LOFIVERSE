// Lightweight collision for collectible boxes (health, coin, ammo).
//
// Reuses the runtime's dynamic collider registry — the exact same shape
// format and resolver the streamed trees and world props use — so Lofi's
// capsule, the camera boom and vehicles all treat a collectible box like any
// other small solid, with no new physics code and no per-frame cost.
//
// One small cylinder per VISIBLE box, added when the box's instance batch
// shows it and removed the moment it is collected, claimed by another device
// state or hidden. Pickup detection stays pure distance checks and is never
// consulted by collision: every pickup range (2.3–2.65 m) is far larger than
// the ~0.8 m stop distance these radii produce, so Lofi always collects
// before touching the boundary.

// Footprint radii measured from the shipped GLBs after the runtime's
// normalization (coin/health: scaled into 0.9 x 0.9 x 0.8; ammo: 0.8 scale),
// rounded up slightly so the capsule never visibly clips the mesh.
export const COLLECTIBLE_RADIUS={ 'coin-box':0.40, 'health-box':0.40, 'ammo-box':0.36 };
export const COLLECTIBLE_HEIGHT={ 'coin-box':0.82, 'health-box':0.92, 'ammo-box':0.45 };

export function createCollectibleColliders({ kind='collectible', addCollider=()=>null, removeCollider=()=>{} }={}){
  const r=COLLECTIBLE_RADIUS[kind]??0.4,h=COLLECTIBLE_HEIGHT[kind]??0.8;
  const active=new Map(); // box id -> registered shape
  return {
    // `items`: iterable of {id,x,z,y} for the boxes currently visible.
    // Idempotent: unchanged boxes keep their shape, changed ones sync.
    sync(items){
      const keep=new Set();
      for(const it of items){
        keep.add(it.id);
        if(!active.has(it.id)){
          const shape={ id:`collectible:${kind}:${it.id}`, asset:'collectible', collectible:true,
            kind:'cylinder', x:it.x, z:it.z, y:it.y, h, r };
          const registered=addCollider(shape);
          if(registered)active.set(it.id,registered);else active.set(it.id,shape);
        }
      }
      for(const [id,shape] of [...active])if(!keep.has(id)){removeCollider(shape);active.delete(id);}
    },
    clear(){
      for(const shape of active.values())removeCollider(shape);
      active.clear();
    },
    has:id=>active.has(id),
    count:()=>active.size,
    shapeFor:id=>active.get(id)||null,
  };
}
