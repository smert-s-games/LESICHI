-- No historic payment or support reply backlog. Existing delivery keys are preserved.
CREATE OR REPLACE FUNCTION lesichi_telegram.due_notices(p_bot_id bigint, p_now timestamp with time zone)
 RETURNS TABLE(event_key text, profile_id uuid, chat_id bigint, message text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select 'booking:' || b.id || ':' || notice.minutes || ':' || extract(epoch from s.starts_at)::text,
    t.profile_id, t.chat_id, 'Встреча LESICHI «' || left(s.title,160) || '» ' ||
    case notice.minutes when 60 then 'начнётся в течение часа.' else 'начнётся в течение суток.' end || chr(10) ||
    to_char(s.starts_at at time zone 'Europe/Minsk','DD.MM.YYYY HH24:MI') || ' (Минск, UTC+3)' || chr(10) ||
    'Кабинет и ссылка на комнату:' || chr(10) ||
    'https://smert-s-games.github.io/LESICHI/profile.html?session=' || s.id || '#meetings'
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
    'https://smert-s-games.github.io/LESICHI/admin.html?tab=support&thread=' || m.thread_id
  from public.support_messages m
  join lesichi_telegram.links t on t.bot_id = p_bot_id and m.created_at >= t.connected_at
  join public.admin_users a on a.user_id = t.profile_id
  where not m.is_support
  union all
  select 'support-reply:' || m.id, t.profile_id, t.chat_id,
    'Поддержка LESICHI ответила на твоё обращение.' || chr(10) ||
    'https://smert-s-games.github.io/LESICHI/support.html?thread=' || m.thread_id
  from public.support_messages m
  join public.support_threads h on h.id = m.thread_id
  join lesichi_telegram.links t on t.profile_id = h.profile_id and t.bot_id = p_bot_id
  where m.is_support and m.created_at >= greatest(t.connected_at, timestamptz '2026-12-19 01:22:00+00')
    and m.created_at <= p_now
  union all
  select 'payment-pending:' || p.id, t.profile_id, t.chat_id,
    'Новая оплата LESICHI ожидает проверки.' || chr(10) ||
    'https://smert-s-games.github.io/LESICHI/admin.html?tab=payments&status=pending'
  from public.payments p
  join public.admin_users a on true
  join lesichi_telegram.links t on t.profile_id = a.user_id and t.bot_id = p_bot_id
  where p.status = 'pending' and p.created_at >= greatest(t.connected_at, timestamptz '2026-12-19 01:22:00+00')
    and p.created_at <= p_now
  union all
  select 'payment-paid:' || p.id, t.profile_id, t.chat_id,
    'Оплата LESICHI подтверждена. Проверь баланс и подтверди запись на встречу.' || chr(10) ||
    'https://smert-s-games.github.io/LESICHI/profile.html#meetings'
  from public.payments p
  join lesichi_telegram.links t on t.profile_id = p.user_id and t.bot_id = p_bot_id
  where p.status = 'paid' and p.paid_at >= greatest(t.connected_at, timestamptz '2026-12-19 01:22:00+00')
    and p.paid_at <= p_now;
$function$;

CREATE OR REPLACE PROCEDURE lesichi_telegram.run_worker()
 LANGUAGE plpgsql
AS $procedure$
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
      end, retry_at = case when code = 429 then now() + make_interval(secs => greatest(60,
        case when (reply #>> '{body,parameters,retry_after}') ~ '^[0-9]{1,9}$'
          then (reply #>> '{body,parameters,retry_after}')::integer else 60 end)) end
    where event_key = notice.event_key and profile_id = notice.profile_id;
    commit;
  end loop;
end;
$procedure$;
