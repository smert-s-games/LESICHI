create schema lesichi_telegram;
revoke all on schema lesichi_telegram from public, anon, authenticated;

create table lesichi_telegram.bot_state (
  singleton boolean primary key default true check (singleton),
  token_fingerprint text,
  bot_id bigint,
  username text,
  next_update bigint not null default 0
);
insert into lesichi_telegram.bot_state default values;

create table lesichi_telegram.links (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  bot_id bigint not null,
  chat_id bigint not null,
  connected_at timestamptz not null default now(),
  unique (bot_id, chat_id)
);

create table lesichi_telegram.link_codes (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  code uuid not null unique,
  expires_at timestamptz not null
);

create table lesichi_telegram.deliveries (
  event_key text not null,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  status text not null check (status in ('sending','sent','retry','failed','unknown')),
  attempted_at timestamptz not null default now(),
  retry_at timestamptz,
  primary key (event_key, profile_id)
);

create function public.telegram_status()
returns table (username text, connected boolean)
language sql stable security definer set search_path = ''
as $$
  select bot.username, exists (
    select 1 from lesichi_telegram.links link
    where link.profile_id = (select auth.uid()) and link.bot_id = bot.bot_id
  )
  from lesichi_telegram.bot_state bot
  where bot.username is not null and (select auth.uid()) is not null;
$$;

create function public.telegram_start_link()
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  account uuid := auth.uid();
  bot text;
  nonce uuid := gen_random_uuid();
begin
  if account is null then raise exception 'not authenticated'; end if;
  select username into bot from lesichi_telegram.bot_state;
  if bot is null then raise exception 'telegram unavailable'; end if;

  insert into lesichi_telegram.link_codes(profile_id,code,expires_at)
  values (account,nonce,now() + interval '15 minutes')
  on conflict (profile_id) do update set code = excluded.code, expires_at = excluded.expires_at;
  return 'https://t.me/' || bot || '?start=' || replace(nonce::text,'-','');
end;
$$;

create function public.telegram_disconnect()
returns void
language sql security definer set search_path = ''
as $$
  delete from lesichi_telegram.link_codes where profile_id = (select auth.uid());
  delete from lesichi_telegram.links where profile_id = (select auth.uid());
$$;

revoke all on function public.telegram_status(), public.telegram_start_link(), public.telegram_disconnect() from public, anon;
grant execute on function public.telegram_status(), public.telegram_start_link(), public.telegram_disconnect() to authenticated;

create function lesichi_telegram.handle_message(p_bot_id bigint, p_chat_id bigint, p_text text)
returns text
language plpgsql set search_path = ''
as $$
declare
  account uuid;
begin
  if p_text = '/stop' then
    delete from lesichi_telegram.links where bot_id = p_bot_id and chat_id = p_chat_id;
    return 'Уведомления LESICHI отключены.';
  end if;
  if p_text = '/start' then return 'Чтобы подключить уведомления, открой Telegram из личного кабинета LESICHI.'; end if;
  if p_text is null or p_text !~ '^/start [a-f0-9]{32}$' then return null; end if;

  delete from lesichi_telegram.link_codes
  where code = split_part(p_text, ' ', 2)::uuid and expires_at > now()
  returning profile_id into account;
  if account is null then return 'Ссылка устарела. Создай новую в кабинете LESICHI.'; end if;

  delete from lesichi_telegram.links
  where bot_id = p_bot_id and chat_id = p_chat_id and profile_id <> account;
  insert into lesichi_telegram.links(profile_id,bot_id,chat_id)
  values (account,p_bot_id,p_chat_id)
  on conflict (profile_id) do update
  set bot_id = excluded.bot_id, chat_id = excluded.chat_id, connected_at = excluded.connected_at;
  return 'Telegram подключён. Здесь будут уведомления LESICHI. Чтобы отключить их, отправь /stop.';
end;
$$;

create function lesichi_telegram.due_notices(p_bot_id bigint, p_now timestamptz)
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
    and (notice.minutes = 60 or s.starts_at > p_now + interval '1 hour');
$$;

create function lesichi_telegram.telegram_post(p_url text, p_body jsonb)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  reply record;
begin
  perform set_config('http.curlopt_timeout_msec','4000',true);
  select status, content into reply
  from extensions.http_post(p_url,p_body::text,'application/json');
  return jsonb_build_object('status',reply.status,'body',
    case when pg_input_is_valid(reply.content,'jsonb') then reply.content::jsonb end);
exception when others then
  return null;
end;
$$;

-- This procedure is called as a standalone, privileged Cron job.
create procedure lesichi_telegram.run_worker()
language plpgsql
as $$
declare
  token text;
  api text;
  bot lesichi_telegram.bot_state%rowtype;
  reply jsonb;
  body jsonb;
  update_row jsonb;
  chat bigint;
  answer text;
  acknowledgments jsonb := '[]'::jsonb;
  acknowledgment jsonb;
  notice record;
  code integer;
begin
  if not pg_try_advisory_xact_lock(671002418001) then return; end if;
  select btrim(decrypted_secret) into token from vault.decrypted_secrets where name = 'lesichi_telegram_bot_token';
  if token is null or token !~ '^[0-9]+:[A-Za-z0-9_-]+$' then return; end if;
  api := 'https://api.telegram.org/bot' || token || '/';

  select * into bot from lesichi_telegram.bot_state;
  if bot.token_fingerprint is distinct from md5(token) then
    bot.token_fingerprint := md5(token);
    bot.bot_id := null;
    bot.username := null;
    bot.next_update := 0;
  end if;

  if bot.bot_id is null then
    body := lesichi_telegram.telegram_post(api || 'getMe','{}')->'body';
    if body->>'ok' = 'true' and (body #>> '{result,username}') ~ '^[a-zA-Z0-9_]+$' then
      bot.bot_id := (body #>> '{result,id}')::bigint;
      bot.username := body #>> '{result,username}';
    end if;
  else
    body := lesichi_telegram.telegram_post(api || 'getUpdates',jsonb_build_object(
      'offset',bot.next_update,'allowed_updates',jsonb_build_array('message'),'timeout',0,'limit',20
    ))->'body';
    if body->>'ok' = 'true' and jsonb_typeof(body->'result') = 'array' then
      for update_row in select value from jsonb_array_elements(body->'result') loop
        bot.next_update := greatest(bot.next_update, (update_row->>'update_id')::bigint + 1);
        if update_row #>> '{message,chat,type}' = 'private' then
          chat := (update_row #>> '{message,chat,id}')::bigint;
          answer := lesichi_telegram.handle_message(bot.bot_id,chat,update_row #>> '{message,text}');
          if answer is not null then
            acknowledgments := acknowledgments || jsonb_build_object('chat_id',chat,'text',answer);
          end if;
        end if;
      end loop;
    end if;
  end if;

  update lesichi_telegram.bot_state
  set token_fingerprint = bot.token_fingerprint, bot_id = bot.bot_id,
      username = bot.username, next_update = bot.next_update
  where singleton;
  update lesichi_telegram.deliveries set status = 'unknown'
  where status = 'sending' and attempted_at < now() - interval '10 minutes';
  if bot.bot_id is null then return; end if;
  commit;

  for acknowledgment in select value from jsonb_array_elements(acknowledgments) loop
    perform lesichi_telegram.telegram_post(api || 'sendMessage',acknowledgment);
  end loop;

  for attempt in 1..20 loop
    select n.* into notice from lesichi_telegram.due_notices(bot.bot_id,now()) n
    left join lesichi_telegram.deliveries d using (event_key,profile_id)
    where d.event_key is null or (d.status = 'retry' and d.retry_at <= now())
    order by n.event_key,n.profile_id limit 1;
    exit when not found;

    insert into lesichi_telegram.deliveries(event_key,profile_id,status)
    values (notice.event_key,notice.profile_id,'sending')
    on conflict (event_key,profile_id) do update
      set status = 'sending', attempted_at = now(), retry_at = null
      where deliveries.status = 'retry' and deliveries.retry_at <= now();
    continue when not found;

    -- Persist delivery intent before the external call. An unknown result isn't retried.
    commit;
    reply := lesichi_telegram.telegram_post(api || 'sendMessage',
      jsonb_build_object('chat_id',notice.chat_id,'text',notice.message));
    code := (reply->>'status')::integer;
    update lesichi_telegram.deliveries
    set status = case
        when code = 200 and reply #>> '{body,ok}' = 'true' then 'sent'
        when code = 429 then 'retry'
        when code between 400 and 499 then 'failed'
        else 'unknown'
      end, retry_at = case when code = 429 then now() + interval '1 minute' end
    where event_key = notice.event_key and profile_id = notice.profile_id;
    commit;
  end loop;
end;
$$;

revoke all on procedure lesichi_telegram.run_worker() from public, anon, authenticated;
revoke all on function lesichi_telegram.telegram_post(text,jsonb) from public, anon, authenticated;

-- Plain PostgreSQL in CI uses a simulated Bot API for this procedure.
do $$
begin
  if (select count(*) from pg_available_extensions where name in ('pg_cron','http','supabase_vault')) = 3 then
    create extension if not exists http with schema extensions;
    create extension if not exists pg_cron;
    perform cron.schedule('lesichi-telegram','* * * * *','call lesichi_telegram.run_worker()');
  end if;
end;
$$;

notify pgrst, 'reload schema';
