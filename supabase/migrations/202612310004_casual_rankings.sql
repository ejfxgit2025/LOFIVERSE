-- CASUAL, PLAYER-REPORTED rankings only. Never promote a backup into verified tables.
-- Apply after 001/002/003. This migration does not change competitive policies/RPCs.
begin;
do $$ begin
 if (select competitive_enabled from frost_private.settings where id=true) is distinct from false then
  raise exception 'Verified competition must remain disabled; review settings before deploying casual rankings';
 end if;
end $$;

create table frost_private.casual_scores (
 owner_id uuid primary key references public.frost_profiles(owner_id) on delete cascade,
 source_revision bigint not null check(source_revision>0),
 snapshot jsonb not null,
 updated_at timestamptz not null default now()
);
create table frost_private.casual_projection_status (
 owner_id uuid primary key references public.frost_profiles(owner_id) on delete cascade,
 source_revision bigint not null,
 status text not null check(status in ('eligible','invalid_snapshot','rate_limited')),
 updated_at timestamptz not null default now()
);
alter table frost_private.casual_scores enable row level security;
alter table frost_private.casual_projection_status enable row level security;
revoke all on frost_private.casual_scores,frost_private.casual_projection_status from public,anon,authenticated;

-- Missing values stay NULL; non-integral, negative and oversized inputs are rejected.
create function frost_private.casual_integer(v jsonb, maximum bigint) returns bigint
language plpgsql immutable set search_path='' as $$
declare t text; n numeric; begin
 if v is null or v='null'::jsonb then return null; end if;
 if jsonb_typeof(v) not in ('number','string') then raise exception 'Invalid score' using errcode='22023'; end if;
 t:=v#>>'{}';
 if length(t)>16 or t !~ '^[0-9]+$' then raise exception 'Invalid score' using errcode='22023'; end if;
 n:=t::numeric;
 if n>maximum then raise exception 'Score out of range' using errcode='22023'; end if;
 return n::bigint;
end $$;

create function frost_private.casual_snapshot(p jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
 nested jsonb; j jsonb; awards jsonb; ledger jsonb; rec jsonb; item jsonb;
 lvl bigint; xp bigint; needed bigint; total bigint; wallet bigint; scale bigint;
 defeats bigint; boss_count bigint; bear bigint; king bigint; count_awards bigint;
 wealth bigint; known_gold bigint:=0; full_wealth boolean:=false; n bigint; enemy_total bigint:=0; enemy record;
 catalog constant jsonb:='[
 ["first-steps",20,50],["wayfarer",40,100],["cartographer",80,200],["military-scout",35,80],["peak-scout",40,100],
 ["first-clear",40,100],["clear-three",70,150],["clear-ten",120,250],["first-defeat",20,50],["defeat-25",70,150],
 ["defeat-100",150,300],["wolf-10",60,120],["armored-5",60,120],["toxic-5",60,120],["bear-encounter",25,50],
 ["king-encounter",40,100],["bear-defeat",100,250],["king-defeat",180,400],["ten-minutes",35,80],["one-hour",100,200],
 ["level-three",35,80],["level-six",75,150],["first-upgrade",25,50],["hoops-ten",50,100],["launch-five",50,100]]';
 begin
 if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>2097152
  or p->>'version' is distinct from '1' or p->>'accountType' is distinct from 'guest'
  or coalesce(p->>'playerId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 then raise exception 'Invalid profile' using errcode='22023'; end if;
 nested:=coalesce(nullif(p->'progress','null'::jsonb),'{}'::jsonb);
 if jsonb_typeof(nested)<>'object' then raise exception 'Invalid progress' using errcode='22023'; end if;
 lvl:=coalesce(frost_private.casual_integer(coalesce(nullif(p->'level','null'::jsonb),nested->'level'),1000),1);
 xp:=coalesce(frost_private.casual_integer(coalesce(nullif(p->'xp','null'::jsonb),nested->'xp'),1000000000),0);
 if lvl<1 then raise exception 'Invalid level' using errcode='22023'; end if;
 n:=lvl-1;
 if p ? 'survivorProgress' and (jsonb_typeof(p->'survivorProgress') is distinct from 'object' or p#>>'{survivorProgress,version}' is distinct from '1') then raise exception 'Unknown progression' using errcode='22023'; end if;
 if p#>>'{survivorProgress,version}'='1' then
  -- Same xpRequired(level) as progression-config.js, summed over completed levels.
  needed:=200+100*n+25*n*n;
  total:=200*n+50*n*(n-1)+(25*n*(n-1)*(2*n-1))/6+xp;
 else
  -- Before Survivor progression, legacy Hoops used its saved fixed XP threshold.
  needed:=coalesce(frost_private.casual_integer(coalesce(nullif(p->'xpToNextLevel','null'::jsonb),nullif(p->'xpRequired','null'::jsonb),nullif(nested->'xpToNextLevel','null'::jsonb),nested->'xpRequired'),1000000),1000);
  total:=n*needed+xp;
 end if;
 if needed<1 or xp>=needed or total>10000000000 then raise exception 'Invalid XP' using errcode='22023'; end if;
 scale:=case when p->>'economyVersion'='2' then 1 else 10 end;
 if p ? 'economyVersion' and coalesce(p->>'economyVersion','') not in ('1','2') then raise exception 'Unknown economy' using errcode='22023'; end if;
 wallet:=coalesce(frost_private.casual_integer(coalesce(nullif(p->'lofiGold','null'::jsonb),nullif(p->'gold','null'::jsonb),nullif(p->'lg','null'::jsonb),nullif(nested->'lofiGold','null'::jsonb),nullif(nested->'gold','null'::jsonb),nested->'lg'),10000000000/scale),0)*scale;
 if p ? 'survivorSave' then
  if jsonb_typeof(p->'survivorSave') is distinct from 'object' or coalesce(p#>>'{survivorSave,version}','') not in ('1','2') then raise exception 'Invalid journal' using errcode='22023'; end if;
  j:=p#>'{survivorSave,journal}';awards:=p#>'{survivorSave,achievements}';
  if jsonb_typeof(j) is distinct from 'object' then raise exception 'Invalid journal' using errcode='22023'; end if;
  defeats:=frost_private.casual_integer(j->'defeats',100000000);
  -- Boss ENCOUNTERS live in journal.bosses; defeats live in journal.enemies.
  if j ? 'enemies' then
   if jsonb_typeof(j->'enemies') is distinct from 'object' then raise exception 'Invalid enemies' using errcode='22023'; end if;
   for enemy in select key,value from jsonb_each(j->'enemies') loop
    if enemy.key not in ('runner','wolf','armored','toxic','bear','king') then raise exception 'Unknown enemy' using errcode='22023'; end if;
    n:=frost_private.casual_integer(enemy.value,100000000);
    if n is null then raise exception 'Invalid enemy count' using errcode='22023'; end if;
    enemy_total:=enemy_total+n;
   end loop;
   if enemy_total is distinct from defeats then raise exception 'Inconsistent defeat counts' using errcode='22023'; end if;
   bear:=coalesce(frost_private.casual_integer(j#>'{enemies,bear}',1000000),0);
   king:=coalesce(frost_private.casual_integer(j#>'{enemies,king}',1000000),0);
   boss_count:=bear+king;
   if defeats is null or boss_count>defeats then raise exception 'Invalid boss defeats' using errcode='22023'; end if;
  end if;
 end if;
 -- Receipts count only actual known unlocked achievements; never infer unlocks.
 if awards is not null then
  if jsonb_typeof(awards)<>'object' then raise exception 'Invalid achievements' using errcode='22023'; end if;
  count_awards:=0;
  for item in select value from jsonb_array_elements(catalog) loop
   rec:=awards->(item->>0);
   if rec is not null then
    if jsonb_typeof(rec)<>'object' or frost_private.casual_integer(rec->'completedAt',10000000000000000) is null
     or frost_private.casual_integer(rec->'xp',10000) is distinct from (item->>1)::bigint
     or frost_private.casual_integer(rec->'gold',100000/scale)*scale is distinct from (item->>2)::bigint
    then raise exception 'Invalid achievement receipt' using errcode='22023'; end if;
    count_awards:=count_awards+1;known_gold:=known_gold+(item->>2)::bigint;
   end if;
  end loop;
  if (select count(*) from jsonb_object_keys(awards))<>count_awards then raise exception 'Unknown achievement' using errcode='22023'; end if;
 end if;
 ledger:=p->'earnedLG';
 if ledger is not null then
  if jsonb_typeof(ledger)<>'object' or ledger->>'version' is distinct from '1' or scale<>1
   or jsonb_typeof(ledger->'complete') is distinct from 'boolean' then raise exception 'Invalid LG ledger' using errcode='22023'; end if;
  wealth:=frost_private.casual_integer(ledger->'amount',10000000000);
  if wealth is null or wealth<known_gold then raise exception 'Invalid earned LG' using errcode='22023'; end if;
  full_wealth:=(ledger->>'complete')::boolean;
  if full_wealth and wealth<wallet then raise exception 'Inconsistent complete LG ledger' using errcode='22023'; end if;
 elsif count_awards>0 then
  -- Only these explicit reward receipts are known. Balance/purchases are not an earnings ledger.
  wealth:=known_gold;
 end if;
 return jsonb_build_object('level',lvl,'total_xp',total,'current_lg',wallet,'lg_earned',wealth,
  'wealth_complete',full_wealth,'enemies',defeats,'bosses',boss_count,'achievements',count_awards);
end $$;

create function frost_private.project_casual_save(subject uuid, revision bigint, profile jsonb, enforce_rate boolean default true)
returns void language plpgsql security definer set search_path='' as $$
declare value jsonb; old frost_private.casual_scores; reason text:='eligible'; begin
 if not exists(select 1 from public.frost_profiles where owner_id=subject and account_type='frost') then return; end if;
 select * into old from frost_private.casual_scores where owner_id=subject;
 if old.source_revision>=revision then return; end if;
 if enforce_rate and not public.frost_rate('casual-save:'||subject::text,600) then
  reason:='rate_limited';
 else
  begin value:=frost_private.casual_snapshot(profile);
  exception when sqlstate '22023' or invalid_text_representation or numeric_value_out_of_range then reason:='invalid_snapshot'; end;
 end if;
 if reason='eligible' then
  insert into frost_private.casual_scores(owner_id,source_revision,snapshot) values(subject,revision,value)
  on conflict(owner_id) do update set source_revision=excluded.source_revision,snapshot=excluded.snapshot,updated_at=now()
   where frost_private.casual_scores.source_revision<excluded.source_revision;
 else
  -- Fail closed for rankings, not cloud backups. Never leave rejected latest totals published.
  delete from frost_private.casual_scores where owner_id=subject and source_revision<revision;
 end if;
 insert into frost_private.casual_projection_status(owner_id,source_revision,status) values(subject,revision,reason)
 on conflict(owner_id) do update set source_revision=excluded.source_revision,status=excluded.status,updated_at=now();
end $$;

create function frost_private.on_casual_cloud_save() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform frost_private.project_casual_save(new.owner_id,new.revision,new.profile);
 return new;
end $$;
create trigger frost_casual_cloud_save after insert or update of profile,revision on public.frost_cloud_saves
for each row execute function frost_private.on_casual_cloud_save();

-- Additive, read-only projection of existing bound accounts. No save, UID, wallet,
-- competitive table, receipt, or verification flag is rewritten by this backfill.
do $$ declare saved record; begin
 for saved in select c.owner_id,c.revision,c.profile from public.frost_cloud_saves c
  join public.frost_profiles p using(owner_id) where p.account_type='frost'
 loop perform frost_private.project_casual_save(saved.owner_id,saved.revision,saved.profile,false); end loop;
end $$;

create function public.frost_casual_rankings(category text default 'overall',page integer default 0) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; me jsonb; metric text; begin
 if category is null or category not in ('overall','wealth','combat','boss','achievements') or page is null or page<0 or page>4 then raise exception 'Invalid page'; end if;
 if not public.frost_rate('casual-read-global',30000) then raise exception 'Rankings busy; try again later'; end if;
 if not public.frost_rate('casual-read:'||coalesce(auth.uid()::text,'visitors'),case when auth.uid() is null then 10000 else 2000 end) then raise exception 'Rankings busy; try again later'; end if;
 metric:=case category when 'overall' then 'level' when 'wealth' then 'lg_earned' when 'combat' then 'enemies' when 'boss' then 'bosses' else 'achievements' end;
 with ranked as (
  select row_number() over(order by (s.snapshot->>metric)::bigint desc,(s.snapshot->>'total_xp')::bigint desc,p.survivor_uid) as rank,
   p.owner_id,p.survivor_uid,p.nickname,s.snapshot
  from frost_private.casual_scores s join public.frost_profiles p using(owner_id)
  where p.account_type='frost' and s.snapshot->>metric is not null
 ), approved as (
  select snapshot||jsonb_build_object('rank',rank,'survivor_uid',survivor_uid,'nickname',nickname,'is_me',owner_id=auth.uid()) as item,rank,owner_id from ranked
 )
 select coalesce(jsonb_agg(item order by rank) filter(where rank>page*20 and rank<=least(100,(page+1)*20)),'[]'::jsonb),
 (jsonb_agg(item) filter(where owner_id=auth.uid()))->0 into result,me from approved;
 return jsonb_build_object('enabled',true,'mode','casual','rows',result,'personal',me);
end $$;

revoke all on function frost_private.casual_integer(jsonb,bigint),frost_private.casual_snapshot(jsonb),frost_private.project_casual_save(uuid,bigint,jsonb,boolean),frost_private.on_casual_cloud_save() from public,anon,authenticated;
revoke all on function public.frost_casual_rankings(text,integer) from public,anon,authenticated;
grant execute on function public.frost_casual_rankings(text,integer) to anon,authenticated;
commit;
