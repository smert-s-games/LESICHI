create table lesichi_internal.community_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'
    and username not in ('admin','administrator','cabinet','lesichi','moderator','profile','speaker','support')),
  display_name text not null check (char_length(btrim(display_name)) between 2 and 50),
  bio text not null default '' check (char_length(bio) <= 360),
  goal text not null default '' check (char_length(goal) <= 120),
  level text not null default '' check (level in ('','A1','A2','B1','B2','C1','C2')),
  interests text[] not null default '{}' check (cardinality(interests) <= 6
    and array_position(interests,null) is null
    and interests <@ array['travel','movies','books','music','work','technology','culture','food','games','everyday']::text[]),
  visible_to_club boolean not null default false,
  hidden_by_admin boolean not null default false
);
alter table lesichi_internal.community_profiles enable row level security;
revoke all on table lesichi_internal.community_profiles from public, anon, authenticated;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('community-avatars','community-avatars',false,524288,array['image/webp']);

-- Storage checks the same club visibility as the profile reader.
create function lesichi_internal.can_read_community_avatar(p_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  owner_id uuid;
begin
  if viewer is null or p_path is null
    or p_path !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/avatar\.webp$' then return false; end if;
  owner_id := split_part(p_path,'/',1)::uuid;
  return viewer = owner_id or public.is_admin() or exists (
    select 1 from lesichi_internal.community_profiles p
    where p.user_id = owner_id and p.visible_to_club and not p.hidden_by_admin
  );
end;
$$;
revoke all on function lesichi_internal.can_read_community_avatar(text) from public, anon, authenticated;
grant execute on function lesichi_internal.can_read_community_avatar(text) to authenticated;

create policy community_avatars_read on storage.objects for select to authenticated
  using (bucket_id = 'community-avatars' and (
    ((select storage.allow_only_operation('object.get_authenticated')) and lesichi_internal.can_read_community_avatar(name))
    or (name = (select auth.uid())::text || '/avatar.webp' and
      (select storage.allow_any_operation(array['object.upload','object.upload_update','object.delete','object.delete_many'])))
  ));
create policy community_avatars_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'community-avatars' and name = (select auth.uid())::text || '/avatar.webp');
create policy community_avatars_update on storage.objects for update to authenticated
  using (bucket_id = 'community-avatars' and name = (select auth.uid())::text || '/avatar.webp')
  with check (bucket_id = 'community-avatars' and name = (select auth.uid())::text || '/avatar.webp');
create policy community_avatars_delete on storage.objects for delete to authenticated
  using (bucket_id = 'community-avatars' and name = (select auth.uid())::text || '/avatar.webp');

create function lesichi_internal.get_community_profile(p_username text, p_admin_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  subject uuid;
  card lesichi_internal.community_profiles%rowtype;
  avatar text;
begin
  if viewer is null then return null; end if;

  if p_admin_user is not null then
    if not public.is_admin() then
      raise exception 'Требуются права администратора' using errcode = '42501';
    end if;
    subject := p_admin_user;
    select * into card from lesichi_internal.community_profiles p where p.user_id = subject;
    if not found then return null; end if;
  elsif p_username is not null then
    select * into card from lesichi_internal.community_profiles p where p.username = lower(btrim(p_username));
    if not found or (card.user_id <> viewer and (not card.visible_to_club or card.hidden_by_admin)) then
      return null;
    end if;
    subject := card.user_id;
  else
    subject := viewer;
    select * into card from lesichi_internal.community_profiles p where p.user_id = viewer;
  end if;

  select o.name into avatar from storage.objects o
    where o.bucket_id = 'community-avatars' and o.name = subject::text || '/avatar.webp';
  return jsonb_build_object(
    'username', card.username, 'display_name', card.display_name,
    'bio', coalesce(card.bio,''), 'goal', coalesce(card.goal,''), 'level', coalesce(card.level,''),
    'interests', coalesce(card.interests,'{}'::text[]), 'avatar', avatar,
    'is_speaker', exists (select 1 from lesichi_internal.speaker_accounts a where a.user_id = subject),
    'visible_to_club', coalesce(card.visible_to_club,false),
    'hidden_by_admin', coalesce(card.hidden_by_admin,false),
    'is_owner', subject = viewer
  );
end;
$$;

create function lesichi_internal.save_community_profile(p_username text, p_display_name text, p_bio text,
  p_goal text, p_level text, p_interests text[], p_visible_to_club boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  nick text := lower(btrim(coalesce(p_username,'')));
  chosen_name text := btrim(coalesce(p_display_name,''));
  chosen_bio text := btrim(coalesce(p_bio,''));
  chosen_goal text := btrim(coalesce(p_goal,''));
  chosen_level text := coalesce(p_level,'');
  chosen_interests text[] := coalesce(p_interests,'{}'::text[]);
begin
  if viewer is null then raise exception 'Войди, чтобы сохранить профиль' using errcode = '42501'; end if;
  if nick !~ '^[a-z0-9_]{3,24}$'
    or nick in ('admin','administrator','cabinet','lesichi','moderator','profile','speaker','support') then
    raise exception 'Выбери ник из 3–24 латинских букв, цифр или знаков подчёркивания. Служебные ники заняты.';
  end if;
  if char_length(chosen_name) not between 2 and 50 or char_length(chosen_bio) > 360 or char_length(chosen_goal) > 120 then
    raise exception 'Имя должно содержать 2–50 символов. Сократи описание или цель, если они не помещаются.';
  end if;
  if chosen_level not in ('','A1','A2','B1','B2','C1','C2')
    or cardinality(chosen_interests) > 6 or array_position(chosen_interests,null) is not null
    or not (chosen_interests <@ array['travel','movies','books','music','work','technology','culture','food','games','everyday']::text[]) then
    raise exception 'Проверь уровень и выбери до шести интересов.';
  end if;

  begin
    insert into lesichi_internal.community_profiles(user_id,username,display_name,bio,goal,level,interests,visible_to_club)
    values (viewer,nick,chosen_name,chosen_bio,chosen_goal,chosen_level,
      array(select distinct item from unnest(chosen_interests) as item),coalesce(p_visible_to_club,false))
    on conflict (user_id) do update set username=excluded.username,display_name=excluded.display_name,
      bio=excluded.bio,goal=excluded.goal,level=excluded.level,interests=excluded.interests,visible_to_club=excluded.visible_to_club;
  exception when unique_violation then
    raise exception 'Этот ник уже занят. Выбери другой.' using errcode = '23505';
  end;
  return lesichi_internal.get_community_profile(null,null);
end;
$$;

create function lesichi_internal.moderate_community_profile(p_user_id uuid, p_hidden boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode = '42501';
  end if;
  if p_hidden is null then raise exception 'Укажи видимость профиля'; end if;
  update lesichi_internal.community_profiles set hidden_by_admin = p_hidden where user_id = p_user_id;
  if not found then raise exception 'Профиль ещё не заполнен'; end if;
end;
$$;

create function public.community_profile(p_username text, p_admin_user uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.get_community_profile(p_username,p_admin_user);
$$;
create function public.save_community_profile(p_username text, p_display_name text, p_bio text,
  p_goal text, p_level text, p_interests text[], p_visible_to_club boolean)
returns jsonb language sql security invoker set search_path = '' as $$
  select lesichi_internal.save_community_profile(p_username,p_display_name,p_bio,p_goal,p_level,p_interests,p_visible_to_club);
$$;
create function public.admin_hide_community_profile(p_user_id uuid,p_hidden boolean)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.moderate_community_profile(p_user_id,p_hidden);
$$;

-- The original roster RPC keeps the same columns for cached clients.
create function lesichi_internal.speaker_community_roster(p_session_id uuid, p_offset integer)
returns table (display_name text,status text,username text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from lesichi_internal.speaker_accounts a
    join public.sessions s on s.speaker_id = a.speaker_id
    where a.user_id = (select auth.uid()) and s.id = p_session_id
  ) then
    raise exception 'Список доступен назначенному спикеру' using errcode = '42501';
  end if;

  return query
    select coalesce(nullif(btrim(p.full_name),''),'Имя не указано'),b.status,c.username
    from public.bookings b
    join public.profiles p on p.id = b.user_id
    left join lesichi_internal.community_profiles c on c.user_id = p.id and c.visible_to_club and not c.hidden_by_admin
    where b.session_id = p_session_id and b.status <> 'cancelled'
    order by b.created_at,b.id
    limit 21 offset greatest(coalesce(p_offset,0),0);
end;
$$;
create or replace function lesichi_internal.speaker_session_participants(p_session_id uuid, p_offset integer)
returns table (display_name text, status text)
language sql stable security invoker set search_path = '' as $$
  select r.display_name,r.status from lesichi_internal.speaker_community_roster(p_session_id,p_offset) r;
$$;
create function public.speaker_community_roster(p_session_id uuid,p_offset integer)
returns table (display_name text,status text,username text)
language sql stable security invoker set search_path = '' as $$
  select * from lesichi_internal.speaker_community_roster(p_session_id,p_offset);
$$;

revoke all on function lesichi_internal.get_community_profile(text,uuid),
  lesichi_internal.save_community_profile(text,text,text,text,text,text[],boolean),
  lesichi_internal.moderate_community_profile(uuid,boolean), lesichi_internal.speaker_community_roster(uuid,integer),
  public.community_profile(text,uuid),public.save_community_profile(text,text,text,text,text,text[],boolean),
  public.admin_hide_community_profile(uuid,boolean),public.speaker_community_roster(uuid,integer)
  from public, anon, authenticated;
grant execute on function lesichi_internal.get_community_profile(text,uuid),
  lesichi_internal.save_community_profile(text,text,text,text,text,text[],boolean),
  lesichi_internal.moderate_community_profile(uuid,boolean), lesichi_internal.speaker_community_roster(uuid,integer),
  public.community_profile(text,uuid),public.save_community_profile(text,text,text,text,text,text[],boolean),
  public.admin_hide_community_profile(uuid,boolean),public.speaker_community_roster(uuid,integer) to authenticated;
