import { createClient } from 'npm:@supabase/supabase-js@2';
// Deployment requires ALLOWED_ORIGINS and AUTH_RATE_SALT secrets. Never log bodies or codes.
const url=Deno.env.get('SUPABASE_URL')!;
const key=Deno.env.get('SUPABASE_ANON_KEY')!;
const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const digest=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))).map(x=>x.toString(16).padStart(2,'0')).join('');
const codePattern=/^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/;
Deno.serve(async req=>{
 const origin=req.headers.get('origin')||'';
 const allowed=(Deno.env.get('ALLOWED_ORIGINS')||'').split(',').map(s=>s.trim());
 const headers={'Access-Control-Allow-Origin':allowed.includes(origin)?origin:'null','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin','Cache-Control':'no-store','Content-Type':'application/json'};
 const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
 if(!allowed.includes(origin))return reply({error:'Request unavailable.'},403);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply({error:'Request unavailable.'},405);
 let claimed:{subject:string,hash:string}|null=null;
 try{
  const salt=Deno.env.get('AUTH_RATE_SALT');if(!salt)throw Error('configuration');
  const reader=req.body?.getReader();if(!reader)return reply({error:'Request unavailable.'},400);
  const bytes:number[]=[];
  while(true){const chunk=await reader.read();if(chunk.done)break;if(bytes.length+chunk.value.length>4096){await reader.cancel();return reply({error:'Request unavailable.'},400);}bytes.push(...chunk.value);}
  const body=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes))),action=body.action;
  // Last gateway-appended hop; also global and subject buckets, independent of IP trust.
  const ip=(req.headers.get('x-forwarded-for')||'unknown').split(',').at(-1)!.trim();
  const rate=async(bucket:string,max:number)=>{const r=await admin.rpc('frost_rate',{bucket_key:await digest(salt+bucket),maximum:max});if(r.error||!r.data)throw Error('limited');};
  await rate('global',2000);await rate('ip:'+ip,60);
  const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  if(action==='login'){
   const match=typeof body.code==='string'&&body.code.trim().match(codePattern);
   if(!match)return reply({error:'Login unavailable. Check your code or try again later.'},400);
   await rate('uid:'+match[1],20);
   const lookup=await admin.from('frost_profiles').select('owner_id').eq('survivor_uid',match[1]).maybeSingle();
   // Always perform a password flow, including unknown UID. GoTrue owns password hashing.
   const email=`${lookup.data?.owner_id||'00000000-0000-4000-8000-000000000000'}@frost.invalid`;
   const result=await client.auth.signInWithPassword({email,password:match[2]});
   if(result.error||!result.data.session)return reply({error:'Login unavailable. Check your code or try again later.'},400);
   return reply({session:result.data.session});
  }
  const jwt=(req.headers.get('authorization')||'').replace(/^Bearer /i,'');
  const verified=await admin.auth.getUser(jwt);if(verified.error||!verified.data.user)throw Error('unauthorized');
  const user=verified.data.user;await rate('subject:'+user.id,30);
  const profile=await admin.from('frost_profiles').select('survivor_uid').eq('owner_id',user.id).single();if(profile.error)throw Error('register');
  if(action==='stage'){
   const bytes=crypto.getRandomValues(new Uint8Array(32));
   const secret=btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
   const code=`${profile.data.survivor_uid}.${secret}`;
   const staged=await admin.rpc('frost_stage_code',{subject:user.id,hash:await digest(code)});if(staged.error)throw staged.error;
   return reply({code});
  }
  if(action==='commit'){
   const match=typeof body.code==='string'&&body.code.match(codePattern);
   if(!match||match[1]!==profile.data.survivor_uid)throw Error('invalid');
   const check=await admin.rpc('frost_check_code',{subject:user.id,hash:await digest(body.code)});
   if(check.error||!check.data)throw Error('expired');
   claimed={subject:user.id,hash:await digest(body.code)};
   // Serializes through GoTrue. Same secret can be retried if the response is lost.
   const changed=await admin.auth.admin.updateUserById(user.id,{email:`${user.id}@frost.invalid`,email_confirm:true,password:match[2]});
   if(changed.error)throw changed.error;
   const signed=await client.auth.signInWithPassword({email:`${user.id}@frost.invalid`,password:match[2]});
   if(signed.error||!signed.data.session)throw Error('session');
   const finalClient=createClient(url,key,{global:{headers:{Authorization:`Bearer ${signed.data.session.access_token}`}},auth:{persistSession:false}});
   const final=await finalClient.rpc('frost_finalize_binding');if(final.error)throw final.error;
   // Revoke refresh tokens on other devices. Already-issued JWTs expire normally.
   const revoked=await admin.auth.admin.signOut(signed.data.session.access_token,'others');if(revoked.error)throw revoked.error;
   // Keep the digest for its 10-minute expiry to allow response-loss retry. No plaintext is stored.
   return reply({session:signed.data.session,profile:final.data});
  }
  return reply({error:'Request unavailable.'},400);
 }catch{return reply({error:'Account request unavailable. Check your connection or try again later.'},400);}
 finally{if(claimed)await admin.rpc('frost_finish_code',claimed);}
});
