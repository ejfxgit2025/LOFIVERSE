// Renderer-independent, session-local state. Views/resources are owned by the
// adapter; later health/reward/infection services may subscribe to events.
import {enemyRegionContains,enemySafeAt} from './enemy-config.js';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function createEnemyState(spawn,config){
  return {id:spawn.id,type:spawn.type,region:spawn.region,home:{x:spawn.x,z:spawn.z},
    x:spawn.x,y:0,z:spawn.z,yaw:spawn.yaw||0,speed:0,vx:0,vz:0,
    state:'idle',time:0,health:config.health,attackUsed:false,roam:null,cycle:0,
    cooldown:0,strikes:0,removed:false,active:false};
}
export function transitionEnemy(e,state,emit=()=>{}){
  if(e.state===state)return;e.state=state;e.time=0;e.attackUsed=false;
  if(['detection','attack','hit','death'].includes(state)){e.speed=0;e.vx=e.vz=0;}
  emit({kind:'state',id:e.id,type:e.type,state});
}
export function damageEnemy(e,config,amount,emit=()=>{}){
  if(!e.active||e.removed||e.state==='death'||!Number.isFinite(amount)||amount<=0)return false;
  e.health=Math.max(0,e.health-amount);e.speed=0;e.vx=e.vz=0;
  emit({kind:'hit',id:e.id,type:e.type,amount,health:e.health});
  // Repeated hits never reset death or grant multiple death events.
  if(e.health===0){transitionEnemy(e,'death',emit);emit({kind:'death',id:e.id,type:e.type,region:e.region});}
  else {transitionEnemy(e,'hit',emit);e.time=0;}
  return true;
}
export function stepEnemy(e,c,dt,{region,target,ground,canOccupy,hasSight=()=>true,emit=()=>{}}){
  if(!e.active||e.removed)return;
  const step=clamp(dt||0,0,.05);e.time+=step;e.cooldown=Math.max(0,e.cooldown-step);
  const change=s=>transitionEnemy(e,s,emit);
  if(e.state==='death'){
    e.speed=0;e.vx=e.vz=0;if(e.time>=c.corpseDuration)e.removed=true;return;
  }
  if(e.state==='hit'){if(e.time>=c.hitDuration)change('idle');return;}
  const valid=target&&!target.dead&&enemyRegionContains(region,target.x,target.z,.5)&&!enemySafeAt(target.x,target.z,1);
  const distance=valid?Math.hypot(target.x-e.x,target.z-e.z):Infinity;
  const reach=valid&&Number.isFinite(target.reach)?Math.max(0,target.reach):0;
  const vertical=valid?Math.abs(target.y-e.y):Infinity;
  const seen=valid&&distance<=c.loseRange&&vertical<c.height+1&&hasSight(e,target);
  if(e.state==='attack'){
    e.speed=0;e.vx=e.vz=0;
    if(!e.attackUsed&&e.time>=c.attackWindup){
      e.attackUsed=true;
      if(seen&&distance<=c.attackRange+.15+reach&&Math.abs(Math.atan2(Math.sin(Math.atan2(target.x-e.x,target.z-e.z)-e.yaw),Math.cos(Math.atan2(target.x-e.x,target.z-e.z)-e.yaw)))<1)
        emit({kind:'attack',id:e.id,type:e.type,region:e.region,amount:c.attackIntent,poison:c.poison,strike:++e.strikes,target:'lofi',healthApplied:false});
    }
    if(e.time>=c.attackWindup+c.attackRecovery){e.cooldown=c.attackCooldown;change('idle');}
    return;
  }
  if(seen&&distance<=c.detectRange&&(e.state==='idle'||e.state==='move'))change('detection');
  if(e.state==='detection'){
    if(!seen)change('idle');else if(e.time>=c.detectionDuration)change('chase');
  }
  if(e.state==='chase'&&!seen)change('idle');
  if(e.state==='chase'&&distance<=c.attackRange+reach&&e.cooldown===0){change('attack');e.speed=0;e.vx=e.vz=0;return;}
  if(e.state==='idle'&&e.time>2+(e.id.charCodeAt(e.id.length-1)%3)){
    // Deterministic independent wander, not an unbounded/random spawn loop.
    const a=++e.cycle*2.399+e.home.x*.13;
    e.roam={x:e.home.x+Math.sin(a)*c.roamRadius,z:e.home.z+Math.cos(a)*c.roamRadius};change('move');
  }
  let goal=e.state==='chase'?target:e.state==='move'?e.roam:null;
  if(goal&&Math.hypot(goal.x-e.x,goal.z-e.z)<.35){change('idle');goal=null;}
  if(e.state==='move'&&e.time>10){change('idle');goal=null;}
  let speed=goal?(e.state==='chase'?c.chaseSpeed:c.walkSpeed):0;
  // Slow down within striking distance; never run through LOFI.
  if(e.state==='chase')speed*=clamp((distance-(c.attackRange+reach)*.8)/1.4,0,1);
  if(goal){
    let desired=Math.atan2(goal.x-e.x,goal.z-e.z);
    // Short local feelers steer around trunks/other actors. No global path
    // search or permission to cross an unstreamed/unsafe destination.
    const probe=Math.max(.8,c.radius*1.8),side=e.home.x%2===0?1:-1;
    for(const offset of [0,.6*side,-.6*side,1.1*side,-1.1*side]){
      const yaw=desired+offset,x=e.x+Math.sin(yaw)*probe,z=e.z+Math.cos(yaw)*probe,y=ground(x,z);
      if(enemyRegionContains(region,x,z,c.radius)&&Number.isFinite(y)&&Math.abs(y-e.y)<=probe*c.maxSlope&&canOccupy(e,x,y,z)){
        desired=yaw;break;
      }
    }
    const delta=Math.atan2(Math.sin(desired-e.yaw),Math.cos(desired-e.yaw));
    e.yaw+=clamp(delta,-c.turnSpeed*step,c.turnSpeed*step);
    speed*=Math.max(0,Math.cos(delta));
  }
  const blend=1-Math.exp(-c.acceleration*step);
  e.speed+=(speed-e.speed)*blend;
  e.vx+=(Math.sin(e.yaw)*e.speed-e.vx)*blend;e.vz+=(Math.cos(e.yaw)*e.speed-e.vz)*blend;
  const dx=e.vx*step,dz=e.vz*step;
  function move(x,z){
    if(!enemyRegionContains(region,x,z,c.radius))return false;
    const y=ground(x,z),travel=Math.hypot(x-e.x,z-e.z);
    if(!Number.isFinite(y)||Math.abs(y-e.y)>Math.max(.02,travel*c.maxSlope)||!canOccupy(e,x,y,z))return false;
    e.x=x;e.y=y;e.z=z;return true;
  }
  if(Math.abs(dx)+Math.abs(dz)>1e-6&&!move(e.x+dx,e.z+dz)){
    // Conservative wall slide, not teleporting or pathfinding through houses.
    if(!move(e.x+dx,e.z)&&!move(e.x,e.z+dz)){e.speed=0;e.vx=e.vz=0;}
  }
}
// Exact swept segment vs upright cylinder or oriented box. Returns first
// fraction [0,1], including height; no tunnelling through enemies or scenery.
export function segmentShape(a,b,shape,pad=0){
  const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
  let lo=0,hi=1;
  const slab=(p,d,min,max)=>{
    if(Math.abs(d)<1e-10)return p>=min&&p<=max;
    let t0=(min-p)/d,t1=(max-p)/d;if(t0>t1)[t0,t1]=[t1,t0];
    lo=Math.max(lo,t0);hi=Math.min(hi,t1);return lo<=hi;
  };
  if(!slab(a.y,dy,(shape.y??-Infinity)-pad,(shape.y??0)+(shape.h??Infinity)+pad))return null;
  const x=a.x-shape.x,z=a.z-shape.z;
  if(shape.r!==undefined){
    const r=shape.r+pad,A=dx*dx+dz*dz,C=x*x+z*z-r*r;
    if(A<1e-12){if(C>0)return null;}
    else {const B=2*(x*dx+z*dz),D=B*B-4*A*C;if(D<0)return null;
      lo=Math.max(lo,(-B-Math.sqrt(D))/(2*A));hi=Math.min(hi,(-B+Math.sqrt(D))/(2*A));}
  }else if(shape.halfW!==undefined){
    const c=Math.cos(shape.yaw||0),s=Math.sin(shape.yaw||0);
    if(!slab(x*c-z*s,dx*c-dz*s,-shape.halfW-pad,shape.halfW+pad)||!slab(x*s+z*c,dx*s+dz*c,-shape.halfD-pad,shape.halfD+pad))return null;
  }else return null;
  return lo<=hi&&hi>=0&&lo<=1?Math.max(0,lo):null;
}
