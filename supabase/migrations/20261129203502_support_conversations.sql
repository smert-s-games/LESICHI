create table public.support_threads (
  id uuid primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  subject text not null check (char_length(subject) between 3 and 120 and subject ~ '[^[:space:]]'),
  category text not null check (category in ('zoom','booking','payment','other')),
  session_id uuid references public.sessions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  waiting_for_support boolean not null default true
);

create table public.support_messages (
  id uuid primary key,
  thread_id uuid not null references public.support_threads(id) on delete cascade,
  is_support boolean not null,
  body text not null check (char_length(body) between 1 and 4000 and body ~ '[^[:space:]]'),
  created_at timestamptz not null,
  unique(thread_id, created_at)
);

create index support_threads_profile_history on public.support_threads(profile_id, created_at desc, id desc);
create index support_threads_queue on public.support_threads(waiting_for_support desc, updated_at desc, id desc);
create index support_threads_session on public.support_threads(session_id) where session_id is not null;
create index support_messages_member_notifications on public.support_messages(created_at) where not is_support;

alter table public.support_threads enable row level security;
alter table public.support_messages enable row level security;
revoke all on public.support_threads, public.support_messages from public, anon, authenticated;
grant select on public.support_threads, public.support_messages to authenticated;

create policy support_threads_read on public.support_threads for select to authenticated
using (profile_id = (select auth.uid()) or (select public.is_admin()));

create policy support_messages_read on public.support_messages for select to authenticated
using (exists (select 1 from public.support_threads t where t.id = thread_id));

-- Keep the question and its first message atomic and safe to retry.
create function public.open_support_thread(
  p_id uuid, p_subject text, p_category text, p_body text, p_session_id uuid
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  meeting_id uuid;
  posted_at timestamptz;
begin
  perform 1 from public.profiles where id = actor for no key update;
  if not found then raise exception 'support unavailable'; end if;

  if exists (
    select 1 from public.support_threads where id = p_id and profile_id = actor
  ) then
    return p_id;
  end if;

  if p_session_id is not null then
    select s.id into meeting_id from public.sessions s where s.id = p_session_id
      and (s.status in ('open','full') or exists (
        select 1 from public.bookings b where b.session_id = s.id and b.user_id = actor
      ));
  end if;

  posted_at := clock_timestamp();
  insert into public.support_threads(id,profile_id,subject,category,session_id,created_at,updated_at)
  values (p_id,actor,btrim(p_subject),p_category,meeting_id,posted_at,posted_at);
  insert into public.support_messages(id,thread_id,is_support,body,created_at)
  values (p_id,p_id,false,btrim(p_body),posted_at);
  return p_id;
end;
$$;

create function public.reply_to_support_thread(p_thread_id uuid, p_id uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  thread public.support_threads%rowtype;
  from_support boolean;
  posted_at timestamptz;
begin
  select * into thread from public.support_threads
  where id = p_thread_id and actor is not null and (profile_id = actor or public.is_admin())
  for update;
  if not found then raise exception 'support unavailable'; end if;

  from_support := thread.profile_id <> actor;
  posted_at := greatest(clock_timestamp(), thread.updated_at + interval '1 microsecond');
  insert into public.support_messages(id,thread_id,is_support,body,created_at)
  values (p_id,p_thread_id,from_support,btrim(p_body),posted_at)
  on conflict (id) do nothing;
  if not found then
    if exists (
      select 1 from public.support_messages
      where id = p_id and thread_id = p_thread_id and is_support = from_support and body = btrim(p_body)
    ) then return; end if;
    raise exception 'support unavailable';
  end if;

  update public.support_threads set updated_at = posted_at, waiting_for_support = not from_support
  where id = p_thread_id;
end;
$$;

revoke all on function public.open_support_thread(uuid,text,text,text,uuid),
  public.reply_to_support_thread(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.open_support_thread(uuid,text,text,text,uuid),
  public.reply_to_support_thread(uuid,uuid,text) to authenticated;

create or replace function lesichi_telegram.due_notices(p_bot_id bigint, p_now timestamptz)
returns table (event_key text, profile_id uuid, chat_id bigint, message text)
language sql stable set search_path = ''
as $$
  select 'lead:' || l.id, t.profile_id, t.chat_id,
    'Новая заявка LESICHI. Открой раздел «Заявки» в админке.' || chr(10) ||
    'https://smert-s-games.github.io/LESICHI/admin.html'
  from public.leads l
  join public.admin_users a on true
  join lesichi_telegram.links t on t.profile_id = a.user_id
    and t.bot_id = p_bot_id and l.created_at >= t.connected_at
  where l.source in ('site','schedule') and l.status = 'new'
  union all
  select 'booking:' || b.id || ':' || notice.minutes || ':' || extract(epoch from s.starts_at)::text,
    t.profile_id, t.chat_id, 'Встреча LESICHI «' || left(s.title,160) || '» ' ||
    case notice.minutes when 60 then 'начнётся в течение часа.' else 'начнётся в течение суток.' end || chr(10) ||
    to_char(s.starts_at at time zone 'Europe/Minsk','DD.MM.YYYY HH24:MI') || ' (Минск, UTC+3)' || chr(10) ||
    'Кабинет и ссылка на комнату:' || chr(10) ||
    'https://smert-s-games.github.io/LESICHI/cabinet.html?session=' || s.id
  from public.bookings b
  join public.sessions s on s.id = b.session_id
  join lesichi_telegram.links t on t.profile_id = b.user_id and t.bot_id = p_bot_id
  cross join (values (1440),(60)) notice(minutes)
  where b.status = 'booked' and s.status in ('open','full')
    and s.starts_at > p_now and s.starts_at <= p_now + make_interval(mins => notice.minutes)
    and (notice.minutes = 60 or s.starts_at > p_now + interval '1 hour')
  union all
  select 'support:' || m.id, t.profile_id, t.chat_id,
    case when m.id = m.thread_id then 'Новый вопрос в поддержку LESICHI.' else 'Новое сообщение в поддержке LESICHI.' end || chr(10) ||
    'https://smert-s-games.github.io/LESICHI/support.html?thread=' || m.thread_id
  from public.support_messages m
  join lesichi_telegram.links t on t.bot_id = p_bot_id and m.created_at >= t.connected_at
  join public.admin_users a on a.user_id = t.profile_id
  where not m.is_support;
$$;

notify pgrst, 'reload schema';
