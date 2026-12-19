CREATE OR REPLACE FUNCTION lesichi_telegram.due_notices(p_bot_id bigint, p_now timestamp with time zone)
 RETURNS TABLE(event_key text, profile_id uuid, chat_id bigint, message text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select 'booking:' || b.id || ':' || notice.minutes || ':' || extract(epoch from s.starts_at)::text,
    t.profile_id, t.chat_id, 'Встреча LESICHI «' || left(s.title,160) || '» ' ||
    case notice.minutes when 60 then 'начнётся в течение часа.' else 'начнётся в течение суток.' end || chr(10) ||
    to_char(s.starts_at at time zone 'Europe/Minsk','DD.MM.YYYY HH24:MI') || ' (Минск, UTC+3)'
  from public.bookings b
  join public.sessions s on s.id = b.session_id
  join lesichi_telegram.links t on t.profile_id = b.user_id and t.bot_id = p_bot_id
  cross join (values (1440),(60)) notice(minutes)
  where b.status = 'booked' and s.status in ('open','full')
    and s.starts_at > p_now and s.starts_at <= p_now + make_interval(mins => notice.minutes)
    and (notice.minutes = 60 or s.starts_at > p_now + interval '1 hour')
  union all
  select 'support:' || m.id, t.profile_id, t.chat_id,
    case when length(m.body) <= 3960 then '💬 Вопрос в поддержку LESICHI' || chr(10) else '' end ||
    m.body || chr(10) || 'https://smert-s-games.github.io/LESICHI/admin.html?client=' || h.profile_id
  from public.support_messages m
  join public.support_threads h on h.id = m.thread_id
  join lesichi_telegram.links t on t.bot_id = p_bot_id and m.created_at >= t.connected_at
  join public.admin_users a on a.user_id = t.profile_id
  where not m.is_support and m.created_at >= a.created_at and m.created_at <= p_now
  union all
  select 'support-reply:' || m.id, t.profile_id, t.chat_id,
    '💬 Ответ поддержки LESICHI' || chr(10) || m.body
  from public.support_messages m
  join public.support_threads h on h.id = m.thread_id
  join lesichi_telegram.links t on t.profile_id = h.profile_id and t.bot_id = p_bot_id
  where m.is_support and m.created_at >= greatest(t.connected_at, timestamptz '2026-12-19 01:22:00+00')
    and m.created_at <= p_now
  union all
  select 'payment-pending:' || p.id, t.profile_id, t.chat_id,
    'Новая оплата LESICHI ожидает проверки.'
  from public.payments p
  join public.admin_users a on true
  join lesichi_telegram.links t on t.profile_id = a.user_id and t.bot_id = p_bot_id
  where p.status = 'pending' and p.created_at >= greatest(t.connected_at, timestamptz '2026-12-19 01:22:00+00')
    and p.created_at <= p_now
  union all
  select 'payment-paid:' || p.id, t.profile_id, t.chat_id,
    'Оплата LESICHI подтверждена. Проверь баланс и подтверди запись на встречу.'
  from public.payments p
  join lesichi_telegram.links t on t.profile_id = p.user_id and t.bot_id = p_bot_id
  where p.status = 'paid' and p.paid_at >= greatest(t.connected_at, timestamptz '2026-12-19 01:22:00+00')
    and p.paid_at <= p_now;
$function$
;

CREATE OR REPLACE FUNCTION lesichi_telegram.handle_message(p_bot_id bigint, p_chat_id bigint, p_text text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  account uuid;
  connect_hint constant text := 'Открой настройки профиля → «Подключить Telegram» → «Открыть бота».';
  items text;
  credits bigint;
begin
  if p_text = '/stop' then
    delete from lesichi_telegram.links where bot_id = p_bot_id and chat_id = p_chat_id;
    return 'Уведомления LESICHI отключены.';
  end if;
  p_text := case p_text
    when '📅 Мои встречи' then '/meetings'
    when '🎟 Баланс' then '/balance'
    when '🗓 Расписание' then '/schedule'
    when 'Техподдержка' then '/support'
    when '💬 Техподдержка' then '/support'
    when '🛟 Техподдержка' then '/support'
    when '💬 Поддержка' then '/support'
    when '⚙️ Настройки' then '/settings'
    else p_text end;
  if p_text in ('/start','/help','/meetings','/balance','/schedule','/support','/settings') then
    select l.profile_id into account from lesichi_telegram.links l
      where l.bot_id=p_bot_id and l.chat_id=p_chat_id;
    if p_text in ('/start','/help') then
      return '🦊 Привет! Я Лесич, помощник клуба.' || chr(10) ||
        case when account is null then connect_hint else 'Уведомления подключены.' end ||
        E'\n\n/meetings — мои встречи\n/balance — остаток занятий\n/schedule — расписание\n/support — написать в поддержку\n/settings — уведомления';
    elsif p_text='/support' then
      return '💬 Техподдержка — @lesichiclub';
    elsif p_text='/schedule' then
      select string_agg(to_char(x.starts_at at time zone 'Europe/Minsk','DD.MM HH24:MI') || ' · ' ||
        left(x.title,80) || ' · мест ' || x.seats_left,chr(10) order by x.starts_at) into items
        from (select starts_at,title,seats_left from public.sessions_with_seats
          where status='open' and starts_at>now() and seats_left>0 order by starts_at,id limit 5) x;
      return coalesce('🗓 Ближайшие встречи по Минску' || chr(10) || items,'Пока нет встреч со свободными местами.') ||
        chr(10) || 'Запись на сайте клуба.';
    elsif account is null then return connect_hint;
    elsif p_text='/settings' then
      return '🔔 Уведомления включены. Чтобы отключить их и отвязать Telegram, отправь /stop.';
    elsif p_text='/balance' then
      select coalesce(sum(sessions_left),0) into credits from public.user_packages
        where user_id=account and (expires_at is null or expires_at>now());
      return '🎟 Занятий на балансе — ' || credits;
    else
      select string_agg(to_char(x.starts_at at time zone 'Europe/Minsk','DD.MM HH24:MI') ||
        ' · ' || left(x.title,80),chr(10) order by x.starts_at) into items
        from (select s.title,s.starts_at from public.bookings b join public.sessions s on s.id=b.session_id
          where b.user_id=account and b.status='booked' and s.status in ('open','full')
            and s.starts_at + make_interval(mins=>s.duration_min)>now() order by s.starts_at,s.id limit 5) x;
      return coalesce('📅 Твои встречи по Минску' || chr(10) || items,'У тебя пока нет активных записей.') ||
        chr(10) || 'Вход в Zoom через «Мои встречи» на сайте.';
    end if;
  end if;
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
$function$
;
