create schema lesichi_internal;
revoke all on schema lesichi_internal from public, anon, authenticated;
grant usage on schema lesichi_internal to authenticated;

-- The public speaker directory stays separate from login identities.
create table lesichi_internal.speaker_accounts (
  speaker_id uuid primary key references public.speakers(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade
);
alter table lesichi_internal.speaker_accounts enable row level security;
revoke all on table lesichi_internal.speaker_accounts from public, anon, authenticated;

create index sessions_speaker_time_idx on public.sessions (speaker_id, starts_at, id);

create function lesichi_internal.set_speaker_account(p_speaker_id uuid, p_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  account_id uuid;
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode = '42501';
  end if;
  if not exists (select 1 from public.speakers where id = p_speaker_id) then
    raise exception 'Спикер не найден';
  end if;

  if p_email is null then
    delete from lesichi_internal.speaker_accounts where speaker_id = p_speaker_id;
    return;
  end if;

  begin
    select u.id into strict account_id
    from auth.users u
    where lower(u.email) = lower(btrim(p_email)) and u.email_confirmed_at is not null
      and nullif(btrim(p_email), '') is not null;
  exception
    when no_data_found then raise exception 'Аккаунт с подтверждённым email не найден';
    when too_many_rows then raise exception 'Найдено несколько аккаунтов с таким email';
  end;

  begin
    insert into lesichi_internal.speaker_accounts(speaker_id, user_id) values (p_speaker_id, account_id)
    on conflict (speaker_id) do update set user_id = excluded.user_id;
  exception when unique_violation then
    raise exception 'Этот аккаунт уже привязан к другому спикеру';
  end;
end;
$$;

create function lesichi_internal.speaker_accounts_for_admin()
returns table (speaker_id uuid, email text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode = '42501';
  end if;
  return query
    select a.speaker_id, u.email::text from lesichi_internal.speaker_accounts a
    join auth.users u on u.id = a.user_id;
end;
$$;

create function lesichi_internal.speaker_name()
returns text language sql stable security definer set search_path = '' as $$
  select sp.name from lesichi_internal.speaker_accounts a
  join public.speakers sp on sp.id = a.speaker_id
  where a.user_id = (select auth.uid());
$$;

create function lesichi_internal.speaker_sessions(p_history boolean, p_offset integer)
returns table (id uuid, title text, room text, level text, starts_at timestamptz,
  duration_min integer, max_participants integer, status text, registered integer, zoom_url text)
language sql stable security definer set search_path = '' as $$
  with page as (
    select s.id, s.title, s.room, s.level, s.starts_at, s.duration_min, s.max_participants, s.status
    from lesichi_internal.speaker_accounts a
    join public.sessions s on s.speaker_id = a.speaker_id
    where a.user_id = (select auth.uid())
      and p_history = (s.status in ('cancelled', 'done') or s.starts_at + make_interval(mins => s.duration_min) <= now())
    order by case when not p_history then s.starts_at end asc,
      case when p_history then s.starts_at end desc, s.id
    limit 21 offset greatest(coalesce(p_offset, 0), 0)
  )
  select p.id, p.title, p.room, p.level, p.starts_at, p.duration_min, p.max_participants, p.status,
    (select count(*)::integer from public.bookings b
      where b.session_id = p.id and b.status <> 'cancelled'),
    case when not p_history then l.zoom_url end
  from page p
  left join public.session_links l on l.session_id = p.id and not p_history
  order by case when not p_history then p.starts_at end asc,
    case when p_history then p.starts_at end desc, p.id;
$$;

create function public.admin_set_speaker_account(p_speaker_id uuid, p_email text)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.set_speaker_account(p_speaker_id, p_email);
$$;

create function public.admin_speaker_accounts()
returns table (speaker_id uuid, email text) language sql stable security invoker set search_path = '' as $$
  select * from lesichi_internal.speaker_accounts_for_admin();
$$;

create function public.speaker_name()
returns text language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.speaker_name();
$$;

create function public.speaker_sessions(p_history boolean, p_offset integer)
returns table (id uuid, title text, room text, level text, starts_at timestamptz,
  duration_min integer, max_participants integer, status text, registered integer, zoom_url text)
language sql stable security invoker set search_path = '' as $$
  select * from lesichi_internal.speaker_sessions(p_history, p_offset);
$$;

-- Both meeting editors share one transaction. The old signature retains its name-only behaviour.
create function lesichi_internal.save_session(p_id uuid, p_revision integer, p_title text, p_room text,
  p_level text, p_speaker text, p_start timestamptz, p_duration integer, p_capacity integer,
  p_listed boolean, p_zoom text, p_speaker_id uuid, p_keep_assignment boolean)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  meeting public.sessions%rowtype;
  booked integer;
  link text := nullif(btrim(p_zoom), '');
  resolved_speaker text := nullif(btrim(p_speaker), '');
begin
  if not public.is_admin() then raise exception 'Требуются права администратора' using errcode = '42501'; end if;
  if nullif(btrim(p_title), '') is null or p_start is null or p_start <= now()
    or coalesce(p_duration, 0) < 1 or coalesce(p_capacity, 0) < 1 or p_listed is null then
    raise exception 'Проверьте тему, время начала, длительность и число мест';
  end if;
  if link is not null and link !~* '^https://[^/[:space:]]+([/?#][^[:space:]]*)?$' then
    raise exception 'Для комнаты нужна полная HTTPS-ссылка';
  end if;
  if p_speaker_id is not null then
    select sp.name into resolved_speaker from public.speakers sp where sp.id = p_speaker_id for key share;
    if not found then raise exception 'Спикер не найден. Обновите список'; end if;
  end if;

  if p_revision is null then
    insert into public.sessions(id,title,room,level,speaker_name,speaker_id,starts_at,duration_min,max_participants,status)
    values (p_id,btrim(p_title),nullif(btrim(p_room),''),nullif(btrim(p_level),''),resolved_speaker,
      p_speaker_id,p_start,p_duration,p_capacity,case when p_listed then 'open' else 'draft' end)
    on conflict (id) do nothing;
    if not found then return; end if;
  else
    select * into strict meeting from public.sessions where id = p_id for update;
    if meeting.status not in ('open','full','draft') or meeting.starts_at <= now() then
      raise exception 'Редактировать можно только будущую встречу';
    end if;
    if meeting.revision <> p_revision then raise exception 'Встреча уже изменена. Обновите страницу'; end if;
    select count(*) into booked from public.bookings where session_id = p_id and status = 'booked';
    if p_capacity < booked then raise exception 'Число мест меньше количества записанных'; end if;
    update public.sessions set title = btrim(p_title), room = nullif(btrim(p_room),''),
      level = nullif(btrim(p_level),''), speaker_name = resolved_speaker,
      speaker_id = case when p_keep_assignment and meeting.speaker_name is not distinct from resolved_speaker
        then meeting.speaker_id else p_speaker_id end,
      starts_at = p_start, duration_min = p_duration, max_participants = p_capacity,
      status = case when not p_listed then 'draft' when booked >= p_capacity then 'full' else 'open' end,
      revision = revision + 1 where id = p_id;
  end if;

  if link is null then
    delete from public.session_links where session_id = p_id;
  else
    insert into public.session_links(session_id,zoom_url) values (p_id,link)
    on conflict (session_id) do update set zoom_url = excluded.zoom_url, updated_at = now();
  end if;
end;
$$;

create or replace function public.admin_save_session(p_id uuid, p_revision integer, p_title text, p_room text,
  p_level text, p_speaker text, p_start timestamptz, p_duration integer, p_capacity integer,
  p_listed boolean, p_zoom text)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.save_session(p_id,p_revision,p_title,p_room,p_level,p_speaker,p_start,
    p_duration,p_capacity,p_listed,p_zoom,null,true);
$$;

create function public.admin_save_session(p_id uuid, p_revision integer, p_title text, p_room text,
  p_level text, p_speaker text, p_start timestamptz, p_duration integer, p_capacity integer,
  p_listed boolean, p_zoom text, p_speaker_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.save_session(p_id,p_revision,p_title,p_room,p_level,p_speaker,p_start,
    p_duration,p_capacity,p_listed,p_zoom,p_speaker_id,false);
$$;

revoke all on all functions in schema lesichi_internal from public, anon, authenticated;
grant execute on function lesichi_internal.set_speaker_account(uuid,text),
  lesichi_internal.speaker_accounts_for_admin(), lesichi_internal.speaker_name(),
  lesichi_internal.speaker_sessions(boolean,integer),
  lesichi_internal.save_session(uuid,integer,text,text,text,text,timestamptz,integer,integer,boolean,text,uuid,boolean)
  to authenticated;

revoke all on function public.admin_set_speaker_account(uuid,text), public.admin_speaker_accounts(),
  public.speaker_name(), public.speaker_sessions(boolean,integer),
  public.admin_save_session(uuid,integer,text,text,text,text,timestamptz,integer,integer,boolean,text),
  public.admin_save_session(uuid,integer,text,text,text,text,timestamptz,integer,integer,boolean,text,uuid)
  from public, anon, authenticated;
grant execute on function public.admin_set_speaker_account(uuid,text), public.admin_speaker_accounts(),
  public.speaker_name(), public.speaker_sessions(boolean,integer),
  public.admin_save_session(uuid,integer,text,text,text,text,timestamptz,integer,integer,boolean,text),
  public.admin_save_session(uuid,integer,text,text,text,text,timestamptz,integer,integer,boolean,text,uuid)
  to authenticated;
