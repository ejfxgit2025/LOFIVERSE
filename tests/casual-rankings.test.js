import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {ACHIEVEMENTS} from '../src/survival/journal/achievement-config.js';
import {xpRequired} from '../src/survival/progression/progression-config.js';
import {createGuestStore,GUEST_PROFILE_KEY} from '../src/player/guest-profile.js';
import {recordEarnedLG} from '../src/player/earned-lg.js';

const uid=i=>`10000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
const profile=(extra={})=>({version:1,accountType:'guest',playerId:uid(900),nickname:'LocalNameIgnored',createdAt:'2026-01-01T00:00:00Z',economyVersion:2,level:4,xp:10,gold:1200,survivorProgress:{version:1},survivorSave:{version:2,journal:{defeats:9,enemies:{runner:6,bear:2,king:1},bosses:{bear:99,king:99}},achievements:{'first-steps':{completedAt:123,xp:20,gold:50}}},...extra});
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create table auth.users(id uuid primary key,role text,aud text,is_anonymous boolean default true,email text,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
 grant usage on schema auth to anon,authenticated,service_role;grant execute on function auth.uid() to anon,authenticated,service_role;`);
 for(const file of fs.readdirSync('supabase/migrations').sort().filter(f=>f<'202612310004'))await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
 const before=(await db.query(`select pg_get_functiondef('public.frost_trusted_reward(uuid,uuid,bigint,bigint,bigint,bigint)'::regprocedure) as def`)).rows[0].def;
 async function register(i,bound=true){await db.query('insert into auth.users(id,is_anonymous) values($1,$2)',[uid(i),!bound]);await db.query("insert into public.frost_profiles(owner_id,nickname,account_type,survivor_uid) values($1,$2,$3,$1)",[uid(i),'Survivor_'+i,bound?'frost':'guest']);await db.query('insert into public.frost_progression(owner_id) values($1)',[uid(i)]);await db.query('insert into public.frost_lifetime_stats(owner_id) values($1)',[uid(i)]);}
 async function save(i,p,revision=1){await db.query(`insert into public.frost_cloud_saves(owner_id,revision,profile,request_id) values($1,$2,$3,$4) on conflict(owner_id) do update set revision=excluded.revision,profile=excluded.profile,request_id=excluded.request_id`,[uid(i),revision,JSON.stringify(p),uid(1000+i+revision)]);}
 await register(1);await save(1,profile());await register(2,false);await save(2,profile());
 const rawBefore=(await db.query('select profile from public.frost_cloud_saves where owner_id=$1',[uid(1)])).rows[0].profile;
 await db.exec(fs.readFileSync('supabase/migrations/202612310004_casual_rankings.sql','utf8'));
 const board=async(category='overall',page=0)=>(await db.query('select public.frost_casual_rankings($1,$2) as result',[category,page])).rows[0].result;
 const snapshot=async p=>(await db.query('select frost_private.casual_snapshot($1) as result',[JSON.stringify(p)])).rows[0].result;
 return {db,register,save,board,snapshot,before,rawBefore};
}

test('executed PostgreSQL: casual projection, privacy, validation, all categories, dedup, rates and unchanged competitive gate',async t=>{
 const f=await fixture(),{db}=f;
 try{
 await t.test('backfill preserves cloud payload and never touches verified progression',async()=>{
  assert.deepEqual((await db.query('select profile from public.frost_cloud_saves where owner_id=$1',[uid(1)])).rows[0].profile,f.rawBefore);
  assert.deepEqual((await db.query('select verified,level,total_xp,current_lg from public.frost_progression where owner_id=$1',[uid(1)])).rows[0],{verified:false,level:1,total_xp:0,current_lg:0});
  assert.equal((await db.query('select competitive_enabled from frost_private.settings')).rows[0].competitive_enabled,false);
  assert.equal((await db.query(`select pg_get_functiondef('public.frost_trusted_reward(uuid,uuid,bigint,bigint,bigint,bigint)'::regprocedure) as def`)).rows[0].def,f.before);
  assert.equal((await db.query("select public.frost_rankings('overall',0) as r")).rows[0].r.enabled,false);
  assert.equal((await db.query('select count(*)::int as n from public.frost_reward_receipts')).rows[0].n,0);
 });
 await t.test('all five categories use real recorded fields; boss encounters do not count as defeats',async()=>{
  for(const [category,field,expected]of [['overall','level',4],['wealth','lg_earned',50],['combat','enemies',9],['boss','bosses',3],['achievements','achievements',1]]){
   const r=await f.board(category);assert.equal(r.mode,'casual');assert.equal(r.rows.length,1);assert.equal(r.rows[0][field],expected);assert.equal(r.rows[0].nickname,'Survivor_1');assert.equal(r.rows[0].total_xp,1035);assert.equal(r.rows[0].wealth_complete,false);
   for(const secret of ['owner_id','profile','source_revision','checkpoint','email'])assert.equal(secret in r.rows[0],false);
  }
 });
 await t.test('missing historical stats remain absent, not made-up zero scores',async()=>{
  const r=await f.snapshot(profile({survivorSave:undefined,earnedLG:undefined}));assert.equal(r.enemies,null);assert.equal(r.bosses,null);assert.equal(r.achievements,null);assert.equal(r.lg_earned,null);
  await f.register(3);await f.save(3,profile({survivorSave:undefined}));assert.equal((await f.board()).rows.length,2);assert.equal((await f.board('wealth')).rows.length,1);
 });
 await t.test('XP curve matches existing progression; legacy fixed thresholds and LG migration stay compatible',async()=>{
  for(const level of [1,2,4,10,50,1000]){let earned=0;for(let l=1;l<level;l++)earned+=xpRequired(l);const r=await f.snapshot(profile({level,xp:7}));assert.equal(r.total_xp,earned+7);}
  const legacy=await f.snapshot(profile({economyVersion:1,gold:120,level:3,xp:40,xpRequired:1000,survivorProgress:undefined,survivorSave:{version:2,journal:{defeats:0,enemies:{}},achievements:{'first-steps':{completedAt:123,xp:20,gold:5}}}}));assert.equal(legacy.current_lg,1200);assert.equal(legacy.lg_earned,50);assert.equal(legacy.total_xp,2040);
  const nested=await f.snapshot({version:1,accountType:'guest',playerId:uid(900),economyVersion:2,progress:{level:3,xp:40,lg:50,xpRequired:1000}});assert.equal(nested.level,3);assert.equal(nested.current_lg,50);
 });
 await t.test('server catalogue matches every existing achievement reward',async()=>{
  for(const a of ACHIEVEMENTS){const p=profile();p.survivorSave.achievements={[a.id]:{completedAt:123,xp:a.xp,gold:a.gold}};const r=await f.snapshot(p);assert.equal(r.achievements,1);assert.equal(r.lg_earned,a.gold);}
 });
 await t.test('bad scores are excluded without destroying or rejecting cloud backups',async()=>{
  const bad=[profile({level:1001}),profile({xp:-1}),profile({xp:xpRequired(4)}),profile({gold:'NaN'}),profile({earnedLG:{version:1,amount:100,complete:true}}),profile({earnedLG:{version:1,amount:1,complete:true}}),profile({earnedLG:{version:1,amount:1e11,complete:false}}),profile({earnedLG:{version:1,amount:50,complete:'yes'}}),profile({economyVersion:99}),profile({survivorSave:{version:2,journal:{defeats:1,enemies:{bear:2}},achievements:{}}}),profile({survivorSave:{version:2,journal:{defeats:0,enemies:{}},achievements:{fake:{completedAt:123,xp:1,gold:1}}}})];
  for(const [i,p]of bad.entries()){await f.register(10+i);await f.save(10+i,p);const s=(await db.query('select status from frost_private.casual_projection_status where owner_id=$1',[uid(10+i)])).rows[0].status;assert.equal(s,'invalid_snapshot');assert.equal((await db.query('select profile from public.frost_cloud_saves where owner_id=$1',[uid(10+i)])).rows.length,1);}
  await f.save(1,profile({level:999999}),2);assert.equal((await f.board()).rows.some(p=>p.survivor_uid===uid(1)),false);await f.save(1,profile(),3);
 });
 await t.test('successful cloud RPC updates ranks atomically; duplicates and stale revisions never add scores',async()=>{
  await db.exec(`set role authenticated;select set_config('request.jwt.claims','{"sub":"${uid(1)}","role":"authenticated"}',false);`);
  const p=profile({earnedLG:{version:1,amount:10000,complete:false}}),operation=uid(5000);
  const call=async(expected,id)=> (await db.query('select public.frost_save($1,$2,$3) as r',[JSON.stringify(p),expected,id])).rows[0].r;
  assert.equal((await call(3,operation)).revision,4);assert.equal((await call(3,operation)).duplicate,true);assert.equal((await call(3,uid(5001))).conflict,true);
  const r=await f.board('wealth');assert.equal(r.personal.lg_earned,10000);assert.equal(r.personal.is_me,true);assert.equal(r.rows[0].lg_earned,10000);
  await db.exec('reset role;');
 });
 await t.test('guests/cross-account writes/private reads/direct projection/trusted rewards are denied',async()=>{
  await db.exec(`set role authenticated;select set_config('request.jwt.claims','{"sub":"${uid(2)}","role":"authenticated"}',false);`);
  await assert.rejects(db.query('select public.frost_save($1,1,$2)',[JSON.stringify(profile()),uid(6000)]));
  for(const sql of ["select * from frost_private.casual_scores","delete from frost_private.casual_scores",`select frost_private.project_casual_save('${uid(1)}',999,'{}',false)`,`update public.frost_progression set verified=true`,`select public.frost_trusted_reward('${uid(1)}','${uid(6001)}',1,1,0,0)`])await assert.rejects(db.exec(sql));
  assert.deepEqual((await db.query('select * from public.frost_cloud_saves where owner_id=$1',[uid(1)])).rows,[]);
  await db.exec('reset role;set role anon;');assert.equal((await f.board()).enabled,true);await assert.rejects(db.exec('select * from frost_private.casual_scores'));await db.exec('reset role;');
 });
 await t.test('pagination/top 100/personal rank outside top 100 and deterministic ties',async()=>{
  for(let i=100;i<205;i++){await f.register(i);await f.save(i,profile({level:10,xp:10,earnedLG:{version:1,amount:50,complete:false}}));}
  const all=[];for(let page=0;page<5;page++){const r=await f.board('overall',page);assert.equal(r.rows.length,20);all.push(...r.rows);}
  assert.equal(new Set(all.map(p=>p.survivor_uid)).size,100);assert.equal(all[0].rank,1);assert.equal(all[99].rank,100);assert.equal(all[0].survivor_uid,uid(100));
  await db.exec(`select set_config('request.jwt.claims','{"sub":"${uid(1)}"}',false);`);const r=await f.board();assert.ok(r.personal.rank>100);assert.equal(r.personal.is_me,true);
  await assert.rejects(f.board('fake'));await assert.rejects(f.board('overall',5));await assert.rejects(f.board(null));await assert.rejects(f.board('overall',null));
 });
 await t.test('per-owner save rate limit suppresses rankings, not successful backups; read limit enforced',async()=>{
  await db.query("insert into frost_private.rate_limits values($1,now(),600) on conflict(bucket) do update set starts_at=now(),attempts=600",['casual-save:'+uid(1)]);
  await f.save(1,profile(),5);assert.equal((await db.query('select status from frost_private.casual_projection_status where owner_id=$1',[uid(1)])).rows[0].status,'rate_limited');assert.equal((await f.board()).rows.some(p=>p.survivor_uid===uid(1)),false);
  await db.query("update frost_private.rate_limits set starts_at=now()-interval '16 minutes' where bucket=$1",['casual-save:'+uid(1)]);await f.save(1,profile(),6);assert.equal((await db.query('select status from frost_private.casual_projection_status where owner_id=$1',[uid(1)])).rows[0].status,'eligible');
  await db.query("insert into frost_private.rate_limits values($1,now(),2000) on conflict(bucket) do update set attempts=2000,starts_at=now()",['casual-read:'+uid(1)]);await assert.rejects(f.board());
 });
 }finally{await db.close();}
});

test('recorded LG counts earnings once, never balances, purchases, imports or economic migration as income',()=>{
 const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
 const store=createGuestStore({getStorage:()=>storage,randomUUID:()=>uid(900),onChange:()=>{}});
 let p=store.save('Starter');assert.deepEqual(p.earnedLG,{version:1,amount:0,complete:true});
 const box={id:'coin-01',reward:50,positions:[{x:0,z:0},{x:1,z:1}]};
 p=store.collectCoin(box,1000).profile;assert.equal(p.earnedLG.amount,50);assert.equal(store.collectCoin(box,1000),null);assert.equal(store.load().earnedLG.amount,50);
 store.importSave(store.exportSave());assert.equal(store.load().earnedLG.amount,50);
 const old={version:1,accountType:'guest',playerId:uid(900),nickname:'OldPlayer',createdAt:'2026-01-01T00:00:00Z',gold:300,level:1,xp:0};
 map.set(GUEST_PROFILE_KEY,JSON.stringify(old));p=store.load();assert.equal(p.gold,3000);assert.equal(p.earnedLG,undefined);
 p=store.save('OldPlayer');assert.deepEqual(p.earnedLG,{version:1,amount:0,complete:false});
 p=store.armoryTransaction({kind:'weapons',id:'frost-rage',operation:'buy',confirmed:true}).profile;assert.equal(p.gold,1500);assert.equal(p.earnedLG.amount,0);
 p=store.collectCoin(box,2000).profile;assert.equal(p.earnedLG.amount,50);assert.equal(p.earnedLG.complete,false);
 store.survivorProgress({kind:'resume',session:'earned-lg'});
 const upgraded=store.survivorProgress({kind:'purchase',id:'health',expected:0});
 assert.equal(upgraded.profile.earnedLG.amount,100,'an achievement earned during spending still counts its 50 LG');
 const before={gold:1000,economyVersion:2,survivorSave:{achievements:{'first-steps':{xp:20,gold:50,completedAt:1}}}},after={...before,gold:1100};recordEarnedLG(after,before);assert.equal(after.earnedLG.amount,150);
 const stale={gold:1000,earnedLG:{version:1,amount:50,complete:true}},repaired={...stale,gold:1050};recordEarnedLG(repaired,stale);assert.deepEqual(repaired.earnedLG,{version:1,amount:100,complete:false},'older-client gaps downgrade completeness without treating the wallet as income');
 assert.throws(()=>store.importSave(JSON.stringify({...old,economyVersion:2,earnedLG:{version:1,amount:-1,complete:true}})));
});
