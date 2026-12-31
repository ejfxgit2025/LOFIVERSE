-- Only the Edge Function service credential can invoke these support functions.
create function public.frost_rate(bucket_key text, maximum integer) returns boolean language plpgsql security definer set search_path='' as $$
declare count_now integer; begin
 insert into frost_private.rate_limits as r values(bucket_key,now(),1)
 on conflict(bucket) do update set starts_at=case when r.starts_at<now()-interval '15 minutes' then now() else r.starts_at end,
 attempts=case when r.starts_at<now()-interval '15 minutes' then 1 else r.attempts+1 end returning attempts into count_now;
 delete from frost_private.rate_limits where starts_at<now()-interval '1 day';
 return count_now<=maximum;
end $$;
create function public.frost_stage_code(subject uuid,hash text) returns void language plpgsql security definer set search_path='' as $$
begin
 insert into frost_private.auth_pending as p(owner_id,digest,expires_at) values(subject,hash,now()+interval '10 minutes') on conflict(owner_id) do update set digest=excluded.digest,expires_at=excluded.expires_at,committing=false where not p.committing or p.expires_at<now();
 if not found then raise exception 'Code operation in progress'; end if;
end $$;
create function public.frost_check_code(subject uuid,hash text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 update frost_private.auth_pending set committing=true where owner_id=subject and digest=hash and expires_at>now() and not committing;
 return found;
end $$;
create function public.frost_finish_code(subject uuid,hash text) returns void language sql security definer set search_path='' as $$
 update frost_private.auth_pending set committing=false where owner_id=subject and digest=hash
$$;
revoke all on function public.frost_finish_code(uuid,text) from public,anon,authenticated;
grant execute on function public.frost_finish_code(uuid,text) to service_role;
create function public.frost_clear_code(subject uuid) returns void language sql security definer set search_path='' as $$ delete from frost_private.auth_pending where owner_id=subject $$;
revoke all on function public.frost_rate(text,integer),public.frost_stage_code(uuid,text),public.frost_check_code(uuid,text),public.frost_clear_code(uuid) from public,anon,authenticated;
grant execute on function public.frost_rate(text,integer),public.frost_stage_code(uuid,text),public.frost_check_code(uuid,text),public.frost_clear_code(uuid) to service_role;
grant select on public.frost_profiles to service_role;
-- Future migrations must revoke default public function EXECUTE explicitly, as above.
