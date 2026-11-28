alter table public.sessions add column revision integer not null default 0;
alter table public.sessions drop constraint sessions_status_check,
  add constraint sessions_status_check check (status in ('draft', 'open', 'full', 'done', 'cancelled'));

-- A hidden meeting keeps its bookings and remains visible to the people who booked it.
drop policy sessions_select_public on public.sessions;
create policy sessions_select_public on public.sessions for select
  using (status <> 'draft');
create policy sessions_select_private on public.sessions for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.bookings b where b.session_id = sessions.id and b.user_id = (select auth.uid())
  ));

create or replace view public.sessions_with_seats as
select s.id, s.title, s.room, s.speaker_name, s.speaker_id, s.starts_at,
  s.duration_min, s.max_participants, s.status, s.created_at,
  (s.max_participants - coalesce(b.cnt, 0))::int as seats_left, s.level
from public.sessions s
left join (
  select session_id, count(*) as cnt from public.bookings where status = 'booked' group by session_id
) b on b.session_id = s.id
where s.status <> 'draft';

-- A stable id for a new form makes retries after a lost response safe.
create function public.admin_save_session(p_id uuid, p_revision integer, p_title text, p_room text,
  p_level text, p_speaker text, p_start timestamptz, p_duration integer, p_capacity integer,
  p_listed boolean, p_zoom text)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  meeting public.sessions%rowtype;
  booked integer;
  link text := nullif(btrim(p_zoom), '');
begin
  if not public.is_admin() then raise exception 'Требуются права администратора'; end if;
  if nullif(btrim(p_title), '') is null or p_start is null or p_start <= now()
    or coalesce(p_duration, 0) < 1 or coalesce(p_capacity, 0) < 1 or p_listed is null then
    raise exception 'Проверьте тему, время начала, длительность и число мест';
  end if;
  if link is not null and link !~* '^https://[^/[:space:]]+([/?#][^[:space:]]*)?$' then
    raise exception 'Для комнаты нужна полная HTTPS-ссылка';
  end if;

  if p_revision is null then
    insert into public.sessions(id,title,room,level,speaker_name,starts_at,duration_min,max_participants,status)
    values (p_id,btrim(p_title),nullif(btrim(p_room),''),nullif(btrim(p_level),''),
      nullif(btrim(p_speaker),''),p_start,p_duration,p_capacity,case when p_listed then 'open' else 'draft' end)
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
      level = nullif(btrim(p_level),''), speaker_name = nullif(btrim(p_speaker),''),
      speaker_id = case when speaker_name is not distinct from nullif(btrim(p_speaker),'') then speaker_id end,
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

create function public.admin_cancel_session(p_id uuid, p_revision integer)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  meeting public.sessions%rowtype;
  cancellations integer;
begin
  if not public.is_admin() then raise exception 'Требуются права администратора'; end if;
  select * into strict meeting from public.sessions where id = p_id for update;
  if meeting.status = 'cancelled' then return 0; end if;
  if meeting.status = 'done' or meeting.starts_at <= now() then raise exception 'Встреча уже началась'; end if;
  if meeting.revision is distinct from p_revision then raise exception 'Встреча уже изменена. Обновите страницу'; end if;
  update public.sessions set status = 'cancelled', revision = revision + 1 where id = p_id;
  with cancelled as (
    update public.bookings set status = 'cancelled' where session_id = p_id and status = 'booked'
    returning user_package_id
  ), refunds as (
    update public.user_packages p set sessions_left = least(p.sessions_total, p.sessions_left + credits.n)
    from (select user_package_id, count(*)::int as n from cancelled group by user_package_id) credits
    where p.id = credits.user_package_id
  )
  select count(*) into cancellations from cancelled;
  delete from public.session_links where session_id = p_id;
  return cancellations;
end;
$$;

-- Also cover administrative booking changes made through the existing attendance UI.
create function public.check_session_accepts_booking()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.sessions where id = new.session_id and status in ('open','full') for share) then
    raise exception 'Запись на эту встречу закрыта';
  end if;
  return new;
end;
$$;
create trigger booking_requires_open_session before insert or update of status on public.bookings
  for each row when (new.status = 'booked') execute function public.check_session_accepts_booking();

revoke all on function public.check_session_accepts_booking() from public, anon, authenticated;
revoke all on function public.admin_save_session(uuid,integer,text,text,text,text,timestamptz,integer,integer,boolean,text),
  public.admin_cancel_session(uuid,integer) from public, anon;
grant execute on function public.admin_save_session(uuid,integer,text,text,text,text,timestamptz,integer,integer,boolean,text),
  public.admin_cancel_session(uuid,integer) to authenticated;
