// Device-only coin claims live IN the existing profile, atomically with LG.
export const COIN_RESPAWN_MS=15*60*1000;
export function coinState(profile,box){
  const saved=profile?.coinBoxes?.[box.id];
  if(!saved)return {position:0,collectedAt:0,readyAt:0};
  // Unknown/corrupt claims fail closed; never reset an existing cooldown.
  if(!Number.isInteger(saved.position)||!box.positions[saved.position]
    ||!Number.isFinite(saved.collectedAt)||!Number.isFinite(saved.readyAt)
    ||saved.readyAt<saved.collectedAt+COIN_RESPAWN_MS)return null;
  return saved;
}
export function applyCoinClaim(profile,box,time,canOccupy=()=>true){
  if(!profile||!/^coin-\d{2}$/.test(box?.id)||![50,100,150,200].includes(box.reward)
    ||!Array.isArray(box.positions)||box.positions.length<2||!Number.isFinite(time))return null;
  const state=coinState(profile,box);
  if(!state||state.readyAt>time)return null;
  let position=-1;
  for(let n=1;n<box.positions.length;n++){
    const next=(state.position+n)%box.positions.length,p=box.positions[next];
    if(canOccupy(p.x,p.z)){position=next;break;}
  }
  if(position<0)return null;
  const p=profile.progress&&typeof profile.progress==='object'?profile.progress:profile;
  const keys=['lofiGold','gold','lg'],flat=keys.find(k=>k in profile);
  const owner=flat?profile:p,key=flat||keys.find(k=>k in p)||'lofiGold';
  const before=Number(owner[key]??0),after=before+box.reward;
  if(!Number.isSafeInteger(before)||before<0||!Number.isSafeInteger(after))return null;
  owner[key]=after;
  profile.coinBoxes={...profile.coinBoxes,[box.id]:{position,collectedAt:time,readyAt:time+COIN_RESPAWN_MS}};
  return {profile,gold:box.reward};
}
