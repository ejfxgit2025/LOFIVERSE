// Opt-in real Supabase/GoTrue/RLS/Edge integration. Creates TWO disposable accounts.
// Never uses a service key. Run only on an isolated staging project after deployment.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
const url=process.env.TEST_SUPABASE_URL,key=process.env.TEST_SUPABASE_PUBLISHABLE_KEY,origin=process.env.TEST_ALLOWED_ORIGIN;
test('LIVE Supabase: duplicate names, binding, rotation, isolation, save CAS/dedup and leaderboard permissions',{skip:!url||!key||!origin},async()=>{
 const make=()=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},global:{headers:{Origin:origin}}});const a=make(),b=make();
 const suffix=crypto.randomUUID().replaceAll('-','').slice(0,9),name='QA_'+suffix;
 const authA=await a.auth.signInAnonymously(),authB=await b.auth.signInAnonymously();assert.ifError(authA.error);assert.ifError(authB.error);
 console.info('Disposable staging auth user IDs (delete via dashboard after test):',authA.data.user.id,authB.data.user.id);
 let p=await a.rpc('frost_register',{n:name});assert.ifError(p.error);const uid=p.data.survivor_uid;
 assert.equal((await b.rpc('frost_nickname_available',{n:name.toLowerCase()})).data,'taken');assert.ok((await b.rpc('frost_register',{n:name.toLowerCase()})).error);
 assert.ok((await b.rpc('frost_register',{n:'f_u_c_k'})).error);
 const pb=await b.rpc('frost_register',{n:'QB_'+suffix});assert.ifError(pb.error);
 const edge=async(c,action,code)=>{const r=await c.functions.invoke('frost-auth',{body:{action,code}});assert.ifError(r.error);assert.equal(r.data.error,undefined);return r.data;};
 const staged=await edge(a,'stage');assert.ok(staged.code.startsWith(uid+'.'));const committed=await edge(a,'commit',staged.code);assert.equal(committed.profile.survivor_uid,uid);assert.equal(committed.profile.owner_id,authA.data.user.id);assert.equal(committed.profile.account_type,'frost');assert.ifError((await a.auth.setSession(committed.session)).error);
 const save={version:1,accountType:'guest',playerId:crypto.randomUUID(),nickname:name,createdAt:new Date().toISOString(),level:1,xp:0};const request=crypto.randomUUID();
 let r=await a.rpc('frost_save',{p_profile:save,expected_revision:0,operation_id:request});assert.ifError(r.error);assert.equal(r.data.revision,1);
 r=await a.rpc('frost_save',{p_profile:save,expected_revision:0,operation_id:request});assert.equal(r.data.duplicate,true);assert.equal(r.data.revision,1);
 r=await a.rpc('frost_save',{p_profile:save,expected_revision:0,operation_id:crypto.randomUUID()});assert.equal(r.data.conflict,true);
 assert.deepEqual((await b.from('frost_cloud_saves').select('*').eq('owner_id',authA.data.user.id)).data,[]);
 assert.ok((await b.from('frost_progression').update({total_xp:99999}).eq('owner_id',authB.data.user.id)).error);
 assert.ok((await b.from('frost_reward_receipts').insert({owner_id:authB.data.user.id,event_id:crypto.randomUUID()})).error);
 assert.ok((await b.rpc('frost_trusted_reward',{player:authB.data.user.id,event:crypto.randomUUID(),xp:1,lg:1,enemies:0,bosses:0})).error);
 const viewer=make(),board=await viewer.rpc('frost_rankings',{category:'overall',page:0});assert.ifError(board.error);assert.equal(board.data.enabled,false);assert.deepEqual(board.data.rows,[]);
 const rotated=await edge(a,'stage'),rotation=await edge(a,'commit',rotated.code);assert.ifError((await a.auth.setSession(rotation.session)).error);
 const wrong=await viewer.functions.invoke('frost-auth',{body:{action:'login',code:staged.code}});assert.ok(wrong.error||wrong.data?.error);
 const login=await edge(viewer,'login',rotated.code);assert.equal(login.session.user.id,authA.data.user.id);
 assert.equal(login.session.user.is_anonymous,false);
 await a.auth.signOut({scope:'local'});await b.auth.signOut({scope:'local'});
});
