create table lesichi_internal.community_profile_extras (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  pinned text[] not null default '{}' check (cardinality(pinned) <= 3),
  show_presence boolean not null default true,
  last_seen timestamptz
);
alter table lesichi_internal.community_profile_extras enable row level security;
revoke all on lesichi_internal.community_profile_extras from public, anon, authenticated;

create function lesichi_internal.featured_community_badges(p_badges jsonb, p_codes text[])
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'code', badge->>'code', 'title', badge->>'title'
  ) order by pin.position), '[]'::jsonb)
  from unnest(p_codes) with ordinality as pin(code, position)
  join jsonb_array_elements(p_badges) as badge
    on badge->>'code'=pin.code and badge->>'earned'='true';
$$;
revoke all on function lesichi_internal.featured_community_badges(jsonb,text[]) from public, anon, authenticated;

create function lesichi_internal.community_achievement_shelf(p_username text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb := lesichi_internal.community_achievements(p_username);
  codes text[];
begin
  if result is null then return null; end if;
  select e.pinned into codes
  from lesichi_internal.community_profile_extras e
  where e.user_id=case when p_username is null then (select auth.uid()) else (
    select p.user_id from lesichi_internal.community_profiles p where p.username=lower(btrim(p_username))
  ) end;
  return result || jsonb_build_object('featured',lesichi_internal.featured_community_badges(result->'badges',codes));
end;
$$;

create function lesichi_internal.save_community_showcase(p_codes text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  result jsonb;
begin
  if viewer is null or not lesichi_internal.crm_has_account() then
    raise exception 'Войди, чтобы закрепить достижения' using errcode='42501';
  end if;
  if p_codes is null or cardinality(p_codes)>3
    or cardinality(p_codes)<>(select count(distinct code) from unnest(p_codes) as code) then
    raise exception 'Можно закрепить до трёх разных достижений';
  end if;
  result := lesichi_internal.community_achievements(null);
  if jsonb_array_length(lesichi_internal.featured_community_badges(result->'badges',p_codes)) <> cardinality(p_codes) then
    raise exception 'Закреплять можно только полученные достижения';
  end if;
  insert into lesichi_internal.community_profile_extras(user_id,pinned) values (viewer,p_codes)
  on conflict (user_id) do update set pinned=excluded.pinned;
end;
$$;

create function lesichi_internal.community_presence_ping()
returns void language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
begin
  if viewer is null or not lesichi_internal.crm_has_account() then return; end if;
  insert into lesichi_internal.community_profile_extras as e(user_id,last_seen) values (viewer,now())
  on conflict (user_id) do update set last_seen=excluded.last_seen
    where e.show_presence and (e.last_seen is null or e.last_seen < now()-interval '45 seconds');
end;
$$;

create function lesichi_internal.community_presence_settings(p_visible boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  current_setting boolean;
begin
  if viewer is null or not lesichi_internal.crm_has_account() then
    raise exception 'Войди, чтобы настроить статус' using errcode='42501';
  end if;
  if p_visible is not null then
    insert into lesichi_internal.community_profile_extras as e(user_id,show_presence) values (viewer,p_visible)
    on conflict (user_id) do update set show_presence=excluded.show_presence,
      last_seen=case when excluded.show_presence then e.last_seen else null end;
    return p_visible;
  end if;
  select e.show_presence into current_setting from lesichi_internal.community_profile_extras e where e.user_id=viewer;
  return coalesce(current_setting,true);
end;
$$;

create function lesichi_internal.community_friend_activity(p_friendships uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',f.id,
    'last_seen',case when e.show_presence then e.last_seen end,
    'online',coalesce(e.show_presence and e.last_seen >= now()-interval '120 seconds',false),
    'featured',case when cardinality(e.pinned)>0
      then lesichi_internal.featured_community_badges(
        lesichi_internal.community_achievements(p.username)->'badges',e.pinned)
      else '[]'::jsonb end
  )), '[]'::jsonb)
  from lesichi_internal.community_friendships f
  join lesichi_internal.community_profiles p
    on p.user_id=case when f.member_a=(select auth.uid()) then f.member_b else f.member_a end
    and p.visible_to_club and not p.hidden_by_admin and p.username is not null
  left join lesichi_internal.community_profile_extras e on e.user_id=p.user_id
  where cardinality(p_friendships) <= 100 and f.id=any(p_friendships)
    and (select auth.uid()) in (f.member_a,f.member_b) and f.accepted_at is not null
    and lesichi_internal.crm_has_account();
$$;

create function lesichi_internal.member_next_step()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  zone text;
  level_code text;
  upcoming jsonb;
  available boolean;
begin
  if viewer is null or not lesichi_internal.crm_has_account() then return null; end if;
  select p.timezone,c.level into zone,level_code from public.profiles p
    left join lesichi_internal.community_profiles c on c.user_id=p.id where p.id=viewer;
  select jsonb_build_object('title',s.title,'starts_at',s.starts_at) into upcoming
    from public.bookings b join public.sessions s on s.id=b.session_id
    where b.user_id=viewer and b.status='booked' and s.status in ('open','full')
      and s.starts_at+s.duration_min*interval '1 minute'>now()
    order by s.starts_at,s.id limit 1;
  select exists (select 1 from public.sessions_with_seats s
    where s.status='open' and s.starts_at>now() and s.seats_left>0) into available;
  return jsonb_build_object('upcoming',upcoming,'timezone',zone,'has_level',coalesce(level_code,'')<>'','available',available);
end;
$$;

create function public.community_achievement_shelf(p_username text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.community_achievement_shelf(p_username);
$$;
create function public.save_community_showcase(p_codes text[])
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.save_community_showcase(p_codes);
$$;
create function public.community_presence_ping()
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.community_presence_ping();
$$;
create function public.community_presence_settings(p_visible boolean)
returns boolean language sql security invoker set search_path = '' as $$
  select lesichi_internal.community_presence_settings(p_visible);
$$;
create function public.community_friend_activity(p_friendships uuid[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.community_friend_activity(p_friendships);
$$;
create function public.member_next_step()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.member_next_step();
$$;

revoke all on function
  lesichi_internal.community_achievement_shelf(text), public.community_achievement_shelf(text),
  lesichi_internal.save_community_showcase(text[]), public.save_community_showcase(text[]),
  lesichi_internal.community_presence_ping(), public.community_presence_ping(),
  lesichi_internal.community_presence_settings(boolean), public.community_presence_settings(boolean),
  lesichi_internal.community_friend_activity(uuid[]), public.community_friend_activity(uuid[]),
  lesichi_internal.member_next_step(), public.member_next_step()
from public, anon, authenticated;
grant execute on function
  lesichi_internal.community_achievement_shelf(text), public.community_achievement_shelf(text),
  lesichi_internal.save_community_showcase(text[]), public.save_community_showcase(text[]),
  lesichi_internal.community_presence_ping(), public.community_presence_ping(),
  lesichi_internal.community_presence_settings(boolean), public.community_presence_settings(boolean),
  lesichi_internal.community_friend_activity(uuid[]), public.community_friend_activity(uuid[]),
  lesichi_internal.member_next_step(), public.member_next_step()
to authenticated;
