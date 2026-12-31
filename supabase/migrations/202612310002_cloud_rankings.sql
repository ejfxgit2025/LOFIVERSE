create function public.frost_save(p_profile jsonb, expected_revision bigint, operation_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare id uuid:=auth.uid(); cur public.frost_cloud_saves; old_revision bigint; result public.frost_cloud_saves;
begin
 if id is null or not exists(select 1 from public.frost_profiles where owner_id=id and account_type='frost') then raise exception 'Bind Frost ID first'; end if;
 if p_profile is null or jsonb_typeof(p_profile)!='object' or octet_length(p_profile::text)>2097152 or p_profile->>'version' is distinct from '1' or p_profile->>'accountType' is distinct from 'guest' or coalesce(p_profile->>'playerId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' or expected_revision is null or expected_revision<0 or operation_id is null then raise exception 'Invalid save'; end if;
 perform pg_advisory_xact_lock(hashtextextended(id::text,1));
 select revision into old_revision from frost_private.save_requests where owner_id=id and request_id=operation_id;
 if found then return jsonb_build_object('duplicate',true,'revision',old_revision); end if;
 select * into cur from public.frost_cloud_saves where owner_id=id;
 if coalesce(cur.revision,0)<>expected_revision then return jsonb_build_object('conflict',true,'revision',coalesce(cur.revision,0)); end if;
 insert into public.frost_cloud_saves(owner_id,revision,profile,request_id) values(id,expected_revision+1,p_profile,operation_id)
 on conflict(owner_id) do update set revision=excluded.revision,profile=excluded.profile,request_id=excluded.request_id,updated_at=now() returning * into result;
 insert into frost_private.save_requests values(id,operation_id,result.revision);
 -- bounded dedup history; very old retries conflict instead of being applied twice.
 delete from frost_private.save_requests where owner_id=id and revision<result.revision-256;
 return jsonb_build_object('revision',result.revision,'updated_at',result.updated_at);
end $$;
revoke all on function public.frost_save(jsonb,bigint,uuid) from public,anon,authenticated;
grant execute on function public.frost_save(jsonb,bigint,uuid) to authenticated;

-- No verified gameplay producer exists. This gate stays OFF. Backups never feed this query.
create function public.frost_rankings(category text default 'overall', page integer default 0) returns jsonb language plpgsql security definer stable set search_path='' as $$
declare result jsonb; me jsonb; begin
 if category not in ('overall','wealth','combat','boss','achievements') or page is null or page<0 or page>4 then raise exception 'Invalid page'; end if;
 if not (select competitive_enabled from frost_private.settings where id=true) then return jsonb_build_object('enabled',false,'rows','[]'::jsonb,'personal',null); end if;
 with ranked as (
 select row_number() over(order by
 case category when 'overall' then g.level when 'wealth' then s.lg_earned when 'combat' then s.enemies when 'boss' then s.bosses else s.achievements end desc,
 g.total_xp desc,p.survivor_uid) as rank,
 p.owner_id,p.survivor_uid,p.nickname,g.level,g.total_xp,g.current_lg,s.lg_earned,s.enemies,s.bosses,s.achievements
 from public.frost_profiles p join public.frost_progression g using(owner_id) join public.frost_lifetime_stats s using(owner_id)
 where p.account_type='frost' and g.verified=true
 ), approved as (select (to_jsonb(r)-'owner_id')||jsonb_build_object('is_me',owner_id=auth.uid()) as item,rank,owner_id from ranked r)
 select coalesce(jsonb_agg(item order by rank) filter(where rank>page*20 and rank<=least(100,(page+1)*20)),'[]'::jsonb),
 (jsonb_agg(item) filter(where owner_id=auth.uid()))->0 into result,me from approved;
 return jsonb_build_object('enabled',true,'rows',result,'personal',me);
end $$;
revoke all on function public.frost_rankings(text,integer) from public,anon,authenticated;
grant execute on function public.frost_rankings(text,integer) to anon,authenticated;

-- Future trusted worker ONLY. Not an API for browser-submitted rewards. No caller is deployed.
-- Amounts must come from a trusted server-authored event, never a client total.
create function public.frost_trusted_reward(player uuid,event uuid,xp bigint,lg bigint,enemies bigint,bosses bigint) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not (select competitive_enabled from frost_private.settings where id=true) then raise exception 'Trusted gameplay not enabled'; end if;
 if player is null or event is null or xp is null or lg is null or enemies is null or bosses is null or xp<0 or xp>10000 or lg<0 or lg>100000 or enemies<0 or enemies>100 or bosses<0 or bosses>1 then raise exception 'Invalid trusted event'; end if;
 insert into public.frost_reward_receipts(owner_id,event_id) values(player,event) on conflict do nothing;
 if not found then return false; end if;
 update public.frost_progression set total_xp=total_xp+xp,current_lg=current_lg+lg where owner_id=player and verified=true;
 if not found then raise exception 'Verified progression required'; end if;
 update public.frost_lifetime_stats s set lg_earned=s.lg_earned+lg,enemies=s.enemies+frost_trusted_reward.enemies,bosses=s.bosses+frost_trusted_reward.bosses where owner_id=player;
 return true;
end $$;
revoke all on function public.frost_trusted_reward(uuid,uuid,bigint,bigint,bigint,bigint) from public,anon,authenticated;
grant execute on function public.frost_trusted_reward(uuid,uuid,bigint,bigint,bigint,bigint) to service_role;
