-- REAL PostgreSQL assertions. Run manually in a STAGING Supabase SQL Editor.
-- Never applied here: no project credentials/database access were supplied.
-- Fixtures and enabling the competition gate are transaction-local and rolled back.
begin;
insert into auth.users(id,role,aud,is_anonymous) values
 ('10000000-0000-4000-8000-000000000001','authenticated','authenticated',true),
 ('10000000-0000-4000-8000-000000000002','authenticated','authenticated',true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.frost_register('Frost_SQL_A');
-- Guests must not write cloud saves or finalize an unconverted anonymous auth user.
do $$ begin
 begin perform public.frost_finalize_binding(); raise exception 'TEST_FAILED: anonymous bound';
 exception when others then if sqlerrm like 'TEST_FAILED:%' then raise; end if; end;
 if public.frost_nickname_available('frost_sql_a')<>'available' then raise exception 'Own nickname unavailable'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
 if public.frost_nickname_available('frost_sql_a')<>'taken' then raise exception 'Uniqueness failed'; end if;
 begin perform public.frost_register('frost_sql_a'); raise exception 'TEST_FAILED: duplicate accepted'; exception when others then if sqlerrm like 'TEST_FAILED:%' then raise; end if; end;
 begin perform public.frost_register('f_u_c_k'); raise exception 'TEST_FAILED: profanity accepted'; exception when others then if sqlerrm like 'TEST_FAILED:%' then raise; end if; end;
 if exists(select 1 from public.frost_profiles where owner_id='10000000-0000-4000-8000-000000000001') then raise exception 'Cross-account profile read'; end if;
 if has_table_privilege('authenticated','public.frost_progression','UPDATE') or has_table_privilege('authenticated','public.frost_reward_receipts','INSERT') then raise exception 'Unexpected authority'; end if;
 if has_function_privilege('authenticated','public.frost_trusted_reward(uuid,uuid,bigint,bigint,bigint,bigint)','EXECUTE') then raise exception 'Reward API exposed'; end if;
 if has_function_privilege('authenticated','public.frost_stage_code(uuid,text)','EXECUTE') then raise exception 'Auth support exposed'; end if;
end $$;
select public.frost_register('Frost_SQL_B');
reset role;
-- SQL fixture only. Real anonymous conversion is separately tested through GoTrue.
update auth.users set is_anonymous=false,email='frost-sql-a@frost.invalid',email_confirmed_at=now() where id='10000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.frost_finalize_binding();
do $$ declare payload jsonb:='{"version":1,"accountType":"guest","playerId":"10000000-0000-4000-8000-000000000011","gold":100}'; r jsonb; begin
 r:=public.frost_save(payload,0,'10000000-0000-4000-8000-000000000021');if (r->>'revision')::int<>1 then raise exception 'Initial revision'; end if;
 r:=public.frost_save(payload,0,'10000000-0000-4000-8000-000000000021');if r->>'duplicate'<>'true' then raise exception 'Dedup failed'; end if;
 r:=public.frost_save(payload,0,'10000000-0000-4000-8000-000000000022');if r->>'conflict'<>'true' then raise exception 'CAS failed'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin if exists(select 1 from public.frost_cloud_saves) then raise exception 'Cross-account save read'; end if; end $$;
reset role;
-- Reward receipts: exercise trusted worker only against disposable verified fixture.
update frost_private.settings set competitive_enabled=true;
update public.frost_progression set verified=true where owner_id='10000000-0000-4000-8000-000000000001';
set local role service_role;
do $$ begin
 if not public.frost_trusted_reward('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000031',20,5,1,0) then raise exception 'First reward rejected'; end if;
 if public.frost_trusted_reward('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000031',20,5,1,0) then raise exception 'Duplicate reward accepted'; end if;
end $$;
reset role;
do $$ begin if (select total_xp from public.frost_progression where owner_id='10000000-0000-4000-8000-000000000001')<>20 then raise exception 'Duplicate XP'; end if; end $$;
set local role anon;
do $$ declare r jsonb; begin
 r:=public.frost_rankings('overall',0);
 if jsonb_array_length(r->'rows')<>1 then raise exception 'Leaderboard fixture missing'; end if;
 if (r->'rows'->0) ? 'owner_id' then raise exception 'Private auth ID exposed'; end if;
 if has_table_privilege('anon','public.frost_cloud_saves','SELECT') then raise exception 'Anonymous private access'; end if;
end $$;
reset role;
rollback;
