-- Apply in order. No client is granted table writes or ownership controls.
create schema if not exists frost_private;
revoke all on schema frost_private from public, anon, authenticated;
create table public.frost_profiles (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 survivor_uid uuid not null unique default gen_random_uuid(),
 nickname text not null, account_type text not null default 'guest' check(account_type in ('guest','frost')),
 created_at timestamptz not null default now()
);
create table public.frost_nicknames (
 name_key text primary key, owner_id uuid not null unique references public.frost_profiles(owner_id) on delete cascade,
 check (name_key ~ '^[a-z0-9_]{3,16}$')
);
create table public.frost_progression (
 owner_id uuid primary key references public.frost_profiles(owner_id) on delete cascade,
 verified boolean not null default false, level bigint not null default 1 check(level between 1 and 100000),
 total_xp bigint not null default 0 check(total_xp between 0 and 1000000000000),
 current_lg bigint not null default 0 check(current_lg between 0 and 1000000000000)
);
create table public.frost_lifetime_stats (
 owner_id uuid primary key references public.frost_profiles(owner_id) on delete cascade,
 lg_earned bigint not null default 0 check(lg_earned between 0 and 1000000000000),
 enemies bigint not null default 0 check(enemies between 0 and 1000000000000),
 bosses bigint not null default 0 check(bosses between 0 and 1000000000000),
 achievements bigint not null default 0 check(achievements between 0 and 1000000)
);
create table public.frost_cloud_saves (
 owner_id uuid primary key references public.frost_profiles(owner_id) on delete cascade,
 revision bigint not null check(revision>0), schema_version integer not null default 2 check(schema_version=2),
 profile jsonb not null, request_id uuid not null, updated_at timestamptz not null default now(),
 provenance text not null default 'unverified-client' check(provenance='unverified-client'),
 check(jsonb_typeof(profile)='object' and octet_length(profile::text)<=2097152)
);
create table frost_private.save_requests (
 owner_id uuid not null references public.frost_profiles(owner_id) on delete cascade,
 request_id uuid not null, revision bigint not null, primary key(owner_id,request_id)
);
create table public.frost_reward_receipts (
 owner_id uuid not null references public.frost_profiles(owner_id) on delete cascade,
 event_id uuid not null, created_at timestamptz not null default now(), primary key(owner_id,event_id)
);
create table frost_private.auth_pending (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 digest text not null, expires_at timestamptz not null, committing boolean not null default false
);
create table frost_private.rate_limits (bucket text primary key, starts_at timestamptz not null, attempts integer not null);
create table frost_private.settings (id boolean primary key default true check(id), competitive_enabled boolean not null default false);
insert into frost_private.settings values(true,false);
-- All private records are owner-read only, including unverified cloud backups.
do $$ declare t text; begin
 foreach t in array array['frost_profiles','frost_progression','frost_lifetime_stats','frost_cloud_saves','frost_reward_receipts'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public, anon, authenticated',t);
 execute format('grant select on public.%I to authenticated',t);
 execute format('create policy owner_read on public.%I for select to authenticated using (owner_id = (select auth.uid()))',t);
 end loop;
end $$;
alter table public.frost_nicknames enable row level security;
revoke all on public.frost_nicknames from public,anon,authenticated;
alter table frost_private.auth_pending enable row level security;
alter table frost_private.rate_limits enable row level security;
alter table frost_private.save_requests enable row level security;
alter table frost_private.settings enable row level security;

create function frost_private.valid_nickname(n text) returns boolean language plpgsql immutable set search_path='' as $$
declare s text; token text; banned text[]:=array['fuck','shit','bitch','cunt','niger','niga','fagot','fag','whore','slut','rape','rapist','nazi','hitler','porn','sex','cock','dick','ashole','motherfucker','fucker','fucking','fuk','bulshit','bastard','douche','twat','pusy','penis','vagina','kike','chink','gok','spic','trany','retard','con','dyke'];
begin
 if n is null or n !~ '^[A-Za-z0-9_]{3,16}$' then return false; end if;
 s:=translate(lower(n),'0123456789','oizeasgtbg');
 foreach token in array string_to_array(lower(n),'_') loop
  token:=translate(regexp_replace(token,'(^[0-9]+|[0-9]+$)','','g'),'0123456789','oizeasgtbg');
  if regexp_replace(token,'(.)\1+','\1','g')=any(banned) then return false; end if;
 end loop;
 s:=regexp_replace(replace(s,'_',''),'(.)\1+','\1','g');
 return not (s=any(banned) or s ~ '^(fuck|niger|niga|fagot|cunt|admin|moderator|suport|developer|system|staf|lofiverse|oficial)' or s ~ '(oficial|admin|moderator|suport|developer|staf)$' or lower(n) ~ '^(mod|dev|frostid)([0-9_].*)?$');
end $$;
create function public.frost_nickname_available(n text) returns text language sql security definer set search_path='' as $$
 select case when not frost_private.valid_nickname(n) then 'invalid'
 when exists(select 1 from public.frost_nicknames where name_key=lower(n) and owner_id is distinct from auth.uid()) then 'taken' else 'available' end
$$;
create function public.frost_register(n text) returns public.frost_profiles language plpgsql security definer set search_path='' as $$
declare p public.frost_profiles; id uuid:=auth.uid(); begin
 if id is null then raise exception 'Authentication required'; end if;
 -- serialize registration for this auth subject; nickname registry arbitrates across subjects.
 perform pg_advisory_xact_lock(hashtextextended(id::text,0));
 select * into p from public.frost_profiles where owner_id=id;
 if found then return p; end if;
 if not frost_private.valid_nickname(n) then raise exception 'Invalid nickname'; end if;
 insert into public.frost_profiles(owner_id,nickname) values(id,n) returning * into p;
 insert into public.frost_nicknames values(lower(n),id);
 insert into public.frost_progression(owner_id) values(id);
 insert into public.frost_lifetime_stats(owner_id) values(id);
 return p;
 exception when unique_violation then raise exception 'Nickname unavailable';
end $$;
-- Authenticated anonymous guests may finalize only after GoTrue has converted the SAME auth user.
create function public.frost_finalize_binding() returns public.frost_profiles language plpgsql security definer set search_path='' as $$
declare p public.frost_profiles; begin
 if auth.uid() is null or not exists(select 1 from auth.users where id=auth.uid() and is_anonymous=false and email_confirmed_at is not null) then raise exception 'Binding incomplete'; end if;
 update public.frost_profiles set account_type='frost' where owner_id=auth.uid() returning * into p;
 if not found then raise exception 'Register first'; end if;
 return p;
end $$;
revoke all on function public.frost_nickname_available(text),public.frost_register(text),public.frost_finalize_binding() from public,anon,authenticated;
grant execute on function public.frost_nickname_available(text) to anon,authenticated;
grant execute on function public.frost_register(text),public.frost_finalize_binding() to authenticated;
