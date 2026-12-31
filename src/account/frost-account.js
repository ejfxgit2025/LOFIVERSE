import {createClient} from '@supabase/supabase-js';
import {nicknameProblem} from './rules.js';
import {createCloudSync} from './cloud-sync.js';
const env=import.meta.env||{};
const url=env.VITE_SUPABASE_URL,key=env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const supabase=url?.startsWith('https://')&&key&&!key.includes('PASTE')?createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}}):null;
export function createFrostAccount({store,client=supabase,storage={getItem:k=>globalThis.localStorage.getItem(k),setItem:(k,v)=>globalThis.localStorage.setItem(k,v)},profileKey='lofiverse.guest.v1',onChange=()=>{}}){
 const supabase=client;
 const metaKey=profileKey+'.frost';
 let user=null,publicProfile=null,cloud=null,status=supabase?'Not synchronized':'Cloud unavailable — Supabase not configured',busy=false;
 const readMeta=()=>{try{const m=JSON.parse(storage.getItem(metaKey)||'{}');return m&&typeof m==='object'&&!Array.isArray(m)?m:{unavailable:true};}catch{return {unavailable:true};}};
 const writeMeta=m=>storage.setItem(metaKey,JSON.stringify(m));
 const emit=()=>{onChange(snapshot());document.dispatchEvent(new CustomEvent('lofiverse:account-changed'));};
 const local=()=>store.load();
 const owned=()=>!!publicProfile&&!!user&&readMeta().owner===user.id&&readMeta().playerId===local()?.playerId;
 function snapshot(){return {configured:!!supabase,user,profile:publicProfile,owned:owned(),type:owned()?publicProfile?.account_type:'guest',uid:owned()?publicProfile?.survivor_uid:`PROVISIONAL · ${local()?.playerId||'not registered'}`,status,lastSync:readMeta().lastSync,dirty:cloud?.dirty||false,conflict:cloud?.conflict,busy};}
 async function call(action,code){if(!supabase)throw Error('Supabase is not configured. Offline progress remains on this device.');const {data,error}=await supabase.functions.invoke('frost-auth',{body:{action,code}});if(error||data?.error)throw Error(data?.error||'Account service unavailable. Try again later.');return data;}
 async function fetchProfile(){if(!user)return null;const r=await supabase.from('frost_profiles').select('*').eq('owner_id',user.id).maybeSingle();if(r.error)throw r.error;publicProfile=r.data;return publicProfile;}
 function archive(){const raw=storage.getItem(profileKey);if(!raw)return;const current=storage.getItem(`${profileKey}.recovery.current`);if(current)storage.setItem(`${profileKey}.recovery.previous`,current);storage.setItem(`${profileKey}.recovery.current`,raw);const metadata=storage.getItem(metaKey);if(metadata)storage.setItem(`${metaKey}.recovery`,metadata);}
 function attach(){cloud?.stop();cloud=null;if(!owned()||publicProfile?.account_type!=='frost'){emit();return;}
  cloud=createCloudSync({adapter:{async read(){const r=await supabase.from('frost_cloud_saves').select('revision,profile,updated_at').eq('owner_id',user.id).maybeSingle();if(r.error)throw r.error;return r.data;},async write(p){const r=await supabase.rpc('frost_save',{p_profile:p.profile,expected_revision:p.expected,operation_id:p.id});if(r.error)throw r.error;return r.data;}},
   canRestore:()=>!document.querySelector('#survival:not([hidden])'),readLocal:local,restoreLocal:async p=>{archive();store.importSave(JSON.stringify(p));document.dispatchEvent(new CustomEvent('lofiverse:save-imported'));},loadMeta:readMeta,saveMeta:writeMeta,onStatus:s=>{status=s.status;emit();}});
  emit();cloud.queue();
 }
 const ready=(async()=>{if(!supabase)return;try{const r=await supabase.auth.getSession();user=r.data.session?.user||null;await fetchProfile();attach();}catch{status='Offline — local progress retained';emit();}})();
 async function availability(n){const problem=nicknameProblem(n);if(problem)return {state:'invalid',message:problem};if(!supabase||!navigator.onLine)return {state:'offline',message:'Offline — nickname is provisional until registered.'};try{const r=await supabase.rpc('frost_nickname_available',{n});if(r.error)throw r.error;return {state:r.data,message:{available:'Nickname available.',taken:'Nickname taken. Choose another.',invalid:'Nickname is invalid or reserved.'}[r.data]};}catch{return {state:'offline',message:'Availability unavailable — nickname remains provisional.'};}}
 async function register(n,{offline=false}={}){await ready;const problem=nicknameProblem(n);if(problem)throw Error(problem);
  const existing=local();if(existing&&existing.nickname!==n&&readMeta().owner&&!readMeta().pendingRegistration)throw Error('This save is already registered. Keep its registered nickname.');
  if(existing&&readMeta().owner&&!owned()&&!readMeta().pendingRegistration){status='Local-only session — login to resume this Frost ID';emit();return existing;}
  if(offline||!supabase||!navigator.onLine){const p=store.save(n);status='Offline guest — provisional identity and nickname';emit();return p;}
  if(readMeta().unavailable)throw Error('Local account metadata unavailable. Progress retained; use Frost ID login to recover cloud access.');
  if(!user){const r=await supabase.auth.signInAnonymously();if(r.error)throw Error('Online guest unavailable. Try offline or try again later.');user=r.data.user;}
  await fetchProfile();
  if(publicProfile&&!owned()&&existing&&!(readMeta().pendingRegistration&&readMeta().owner===user.id&&readMeta().playerId===existing.playerId))throw Error('A different account session is active. Log out before registering this local save.');
  if(!publicProfile){const provisional=existing||store.save(n),m=readMeta();if(m.owner&&m.owner!==user.id)throw Error('Account mismatch. Local progress retained.');writeMeta({...m,owner:user.id,playerId:provisional.playerId,pendingRegistration:true});const r=await supabase.rpc('frost_register',{n});if(r.error)throw Error(/nickname/i.test(r.error.message)||r.error.code==='23505'?'Nickname unavailable. Choose another.':'Registration unavailable. Local progress unchanged.');publicProfile=r.data;}
  const p=store.save(publicProfile.nickname);
  const old=readMeta();if(old.owner&&old.owner!==user.id)throw Error('Account mismatch. Local progress retained.');
  writeMeta({...old,owner:user.id,playerId:p.playerId,pendingRegistration:false});attach();return p;
 }
 async function stage(){await ready;if(!supabase||!navigator.onLine)throw Error('Connect to bind or manage your login code.');if(readMeta().owner&&!owned()&&!readMeta().pendingRegistration)throw Error('Log in to this save’s Frost ID before managing its code.');if(!owned())await register(local()?.nickname);if(!owned())throw Error('Guest registration required.');return (await call('stage')).code;}
 async function commit(code){await ready;const previous=cloud;await previous?.pause();try{const r=await call('commit',code);const s=await supabase.auth.setSession(r.session);if(s.error)throw s.error;user=s.data.user;publicProfile=r.profile;attach();try{await cloud?.sync();}catch{status='Frost ID bound — cloud sync pending; keep your code';}emit();}catch(error){if(cloud===previous&&owned())previous?.resume();throw error;}}
 async function login(code){await ready;await cloud?.pause();const oldMeta=readMeta(),oldUserId=user?.id;archive();
  try{const r=await call('login',code);const s=await supabase.auth.setSession(r.session);if(s.error)throw s.error;user=s.data.user;await fetchProfile();
   if(publicProfile?.account_type==='guest'&&user?.is_anonymous===false){const finalized=await supabase.rpc('frost_finalize_binding');if(finalized.error)throw finalized.error;publicProfile=finalized.data;}
   const saved=await supabase.from('frost_cloud_saves').select('revision,profile,updated_at').eq('owner_id',user.id).maybeSingle();if(saved.error)throw saved.error;
   if(saved.data){store.importSave(JSON.stringify(saved.data.profile));writeMeta({owner:user.id,playerId:local().playerId,revision:saved.data.revision,baseline:JSON.stringify(local()),lastSync:saved.data.updated_at});}
   else if(oldMeta.owner===user.id&&local()){writeMeta(oldMeta);}
   else{throw Error('This Frost ID has no cloud save yet. Sync it from its original device. Your local save is retained.');}
   document.dispatchEvent(new CustomEvent('lofiverse:save-imported'));attach();return local();
  }catch(error){if(user?.id===oldUserId&&owned())cloud?.resume();status='Login/restore incomplete — local recovery retained';emit();throw error;}
 }
 async function logout(){await ready;await cloud?.pause();archive();if(supabase){const r=await supabase.auth.signOut({scope:'local'});if(r.error){cloud?.resume();throw Error('Logout unavailable. Your session and local save are retained.');}}
  user=null;publicProfile=null;cloud=null;status='Logged out — local progress retained; login to resume cloud synchronization';emit();}
 document.addEventListener('lofiverse:profile-changed',e=>{if(e.detail?.key===profileKey&&owned())cloud?.queue();});
 window.addEventListener('online',()=>{cloud?.resume();emit();});
 window.addEventListener('storage',e=>{if(e.key===metaKey||e.key===profileKey){status='Another tab changed progress. Synchronization paused; reload before continuing.';cloud?.stop();emit();}});
 async function guard(fn){if(busy)throw Error('Account operation in progress.');busy=true;try{return await fn();}finally{busy=false;emit();}}
 return {ready,snapshot,availability,register:(...a)=>guard(()=>register(...a)),stage:()=>guard(stage),commit:code=>guard(()=>commit(code)),login:code=>guard(()=>login(code)),logout:()=>guard(logout),archive,async sync(){if(!cloud||!owned())throw Error('Bind this guest to enable cloud saves.');return cloud.sync();},async resolve(choice){if(!cloud)throw Error('No cloud session');await cloud.resolve(choice);emit();},async rankings(category,page){if(!supabase||!navigator.onLine)throw Error('Rankings unavailable offline or Supabase not configured.');const r=await supabase.rpc('frost_casual_rankings',{category,page});if(r.error)throw Error('Rankings unavailable. Try again later.');return r.data;}};
}
