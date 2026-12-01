create table lesichi_internal.community_friendships (
  id uuid primary key default gen_random_uuid(),
  member_a uuid not null references lesichi_internal.community_profiles(user_id) on delete cascade,
  member_b uuid not null references lesichi_internal.community_profiles(user_id) on delete cascade,
  requested_by uuid not null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  unique (member_a,member_b),
  check (member_a < member_b and requested_by in (member_a,member_b))
);
create index community_friendships_member_b_idx on lesichi_internal.community_friendships(member_b);
alter table lesichi_internal.community_friendships enable row level security;
revoke all on table lesichi_internal.community_friendships from public,anon,authenticated;

create function lesichi_internal.ensure_community_profile()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
begin
  if viewer is null or not lesichi_internal.crm_has_account() then
    raise exception 'Войди, чтобы создать профиль' using errcode = '42501';
  end if;
  insert into lesichi_internal.community_profiles(user_id,username,display_name)
  select viewer,'fox_'||left(md5(viewer::text),20),
    case when char_length(btrim(p.full_name))>=2 then left(btrim(p.full_name),50) else 'Участник LESICHI' end
  from public.profiles p where p.id=viewer
  on conflict (user_id) do nothing;
  return lesichi_internal.get_community_profile(null,null);
end;
$$;

create function lesichi_internal.community_social(p_username text,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  subject uuid;
  viewer_open boolean;
  completed boolean;
  signed_up boolean;
  attended bigint;
  relationship jsonb;
  friends jsonb;
begin
  if viewer is null or not lesichi_internal.crm_has_account() then return null; end if;

  if p_username is null then
    subject := viewer;
  else
    select p.user_id into subject from lesichi_internal.community_profiles p
    where p.username=lower(btrim(p_username)) and (p.user_id=viewer or (p.visible_to_club and not p.hidden_by_admin));
    if not found then return null; end if;
  end if;

  select exists (select 1 from lesichi_internal.community_profiles p
    where p.user_id=viewer and p.visible_to_club and not p.hidden_by_admin),
    exists (select 1 from lesichi_internal.community_profiles p
    where p.user_id=subject and p.bio<>'' and cardinality(p.interests)>0)
    into viewer_open,completed;
  select count(*)>0,count(*) filter (where status='attended') into signed_up,attended
    from public.bookings where user_id=subject and status in ('booked','attended','no_show');

  if subject=viewer then
    select coalesce(jsonb_agg(jsonb_build_object('id',listed.id,'state',listed.state,
      'username',listed.username,'display_name',listed.display_name)
      order by listed.priority,listed.created_at desc,listed.id),'[]'::jsonb) into friends
    from (
      select f.id,f.created_at,p.username,coalesce(p.display_name,'Закрытый профиль') as display_name,
        case when f.accepted_at is not null then 'friends'
          when f.requested_by=viewer then 'outgoing' else 'incoming' end as state,
        case when f.accepted_at is not null then 2 when f.requested_by=viewer then 1 else 0 end as priority
      from lesichi_internal.community_friendships f
      left join lesichi_internal.community_profiles p on p.user_id=case when f.member_a=viewer then f.member_b else f.member_a end
        and p.visible_to_club and not p.hidden_by_admin
      where viewer in (f.member_a,f.member_b)
      order by priority,f.created_at desc,f.id
      limit 21 offset greatest(coalesce(p_offset,0),0)
    ) listed;
  else
    select jsonb_build_object('id',f.id,'state',case when f.accepted_at is not null then 'friends'
      when f.requested_by=viewer then 'outgoing' else 'incoming' end)
      into relationship from lesichi_internal.community_friendships f
    where f.member_a=least(viewer,subject) and f.member_b=greatest(viewer,subject);
  end if;

  return jsonb_build_object('viewer_open',viewer_open,'relationship',relationship,'friends',friends,
    'achievements',array_remove(array[
      case when completed then 'profile_ready' end,
      case when signed_up then 'first_booking' end,
      case when attended>=1 then 'first_visit' end,
      case when attended>=5 then 'five_visits' end,
      case when attended>=10 then 'ten_visits' end],null));
end;
$$;

create function lesichi_internal.update_community_friendship(p_action text,p_username text,p_friendship_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  subject uuid;
begin
  if viewer is null or not lesichi_internal.crm_has_account() then
    raise exception 'Войди, чтобы управлять друзьями' using errcode = '42501';
  end if;

  if p_action in ('send','accept') then
    perform 1 from lesichi_internal.community_profiles p
    where p.user_id=viewer and p.visible_to_club and not p.hidden_by_admin for share;
    if not found then raise exception 'Открой свой профиль, чтобы добавлять друзей.'; end if;
  end if;

  if p_action='send' then
    select p.user_id into subject from lesichi_internal.community_profiles p
    where p.username=lower(btrim(p_username)) and p.user_id<>viewer and p.visible_to_club and not p.hidden_by_admin;
    if not found then raise exception 'Профиль недоступен.'; end if;
    insert into lesichi_internal.community_friendships(member_a,member_b,requested_by)
    values(least(viewer,subject),greatest(viewer,subject),viewer)
    on conflict(member_a,member_b) do nothing;
  elsif p_action='accept' then
    update lesichi_internal.community_friendships f set accepted_at=now()
    where f.id=p_friendship_id and viewer in (f.member_a,f.member_b)
      and f.requested_by<>viewer and f.accepted_at is null
      and exists (select 1 from lesichi_internal.community_profiles p
        where p.user_id=f.requested_by and p.visible_to_club and not p.hidden_by_admin);
    if not found then raise exception 'Заявка недоступна.'; end if;
  elsif p_action in ('cancel','decline','remove') then
    delete from lesichi_internal.community_friendships f
    where f.id=p_friendship_id and viewer in (f.member_a,f.member_b) and (
      (p_action='remove' and f.accepted_at is not null)
      or (f.accepted_at is null and ((p_action='cancel' and f.requested_by=viewer)
        or (p_action='decline' and f.requested_by<>viewer)))
    );
  else
    raise exception 'Действие недоступно.';
  end if;
end;
$$;

create function public.ensure_community_profile()
returns jsonb language sql security invoker set search_path = '' as $$
  select lesichi_internal.ensure_community_profile();
$$;
create function public.community_social(p_username text,p_offset integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.community_social(p_username,p_offset);
$$;
create function public.update_community_friendship(p_action text,p_username text,p_friendship_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.update_community_friendship(p_action,p_username,p_friendship_id);
$$;

revoke all on function lesichi_internal.ensure_community_profile(),lesichi_internal.community_social(text,integer),
  lesichi_internal.update_community_friendship(text,text,uuid),public.ensure_community_profile(),
  public.community_social(text,integer),public.update_community_friendship(text,text,uuid)
  from public,anon,authenticated;
grant execute on function lesichi_internal.ensure_community_profile(),lesichi_internal.community_social(text,integer),
  lesichi_internal.update_community_friendship(text,text,uuid),public.ensure_community_profile(),
  public.community_social(text,integer),public.update_community_friendship(text,text,uuid)
  to authenticated;
