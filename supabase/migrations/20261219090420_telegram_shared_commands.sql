CREATE OR REPLACE FUNCTION lesichi_telegram.handle_message(p_bot_id bigint, p_chat_id bigint, p_text text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  account uuid;
  site constant text := 'https://smert-s-games.github.io/LESICHI/';
  connect_hint constant text := 'Открой настройки профиля → «Подключить Telegram» → «Открыть бота».' || chr(10) || site || 'profile.html#settings';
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
    when '💬 Поддержка' then '/support'
    when '⚙️ Настройки' then '/settings'
    else p_text end;
  if p_text in ('/start','/help','/meetings','/balance','/schedule','/support','/settings') then
    select l.profile_id into account from lesichi_telegram.links l
      where l.bot_id=p_bot_id and l.chat_id=p_chat_id;
    if p_text in ('/start','/help') then
      return '🦊 Привет! Я Лесич, помощник клуба.' || chr(10) ||
        case when account is null then connect_hint else 'Уведомления подключены.' end ||
        E'\n\n/meetings — мои встречи\n/balance — остаток занятий\n/schedule — расписание и запись\n/support — написать в поддержку\n/settings — уведомления';
    elsif p_text='/support' then
      return '💬 Напиши в поддержку через кабинет. Ответ появится там же.' || chr(10) || site || 'support.html';
    elsif p_text='/schedule' then
      select string_agg(to_char(x.starts_at at time zone 'Europe/Minsk','DD.MM HH24:MI') || ' · ' ||
        left(x.title,80) || ' · мест ' || x.seats_left,chr(10) order by x.starts_at) into items
        from (select starts_at,title,seats_left from public.sessions_with_seats
          where status='open' and starts_at>now() and seats_left>0 order by starts_at,id limit 5) x;
      return coalesce('🗓 Ближайшие встречи по Минску' || chr(10) || items,'Пока нет встреч со свободными местами.') ||
        chr(10) || 'Расписание и запись' || chr(10) || site || 'schedule.html';
    elsif account is null then return connect_hint;
    elsif p_text='/settings' then
      return '🔔 Уведомления включены. Чтобы отключить их и отвязать Telegram, отправь /stop.' || chr(10) || site || 'profile.html#settings';
    elsif p_text='/balance' then
      select coalesce(sum(sessions_left),0) into credits from public.user_packages
        where user_id=account and (expires_at is null or expires_at>now());
      return '🎟 Занятий на балансе — ' || credits || chr(10) || site || 'profile.html#meetings';
    else
      select string_agg(to_char(x.starts_at at time zone 'Europe/Minsk','DD.MM HH24:MI') ||
        ' · ' || left(x.title,80),chr(10) order by x.starts_at) into items
        from (select s.title,s.starts_at from public.bookings b join public.sessions s on s.id=b.session_id
          where b.user_id=account and b.status='booked' and s.status in ('open','full')
            and s.starts_at + make_interval(mins=>s.duration_min)>now() order by s.starts_at,s.id limit 5) x;
      return coalesce('📅 Твои встречи по Минску' || chr(10) || items,'У тебя пока нет активных записей.') ||
        chr(10) || 'Мои записи и вход в Zoom' || chr(10) || site || 'profile.html#meetings';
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
$function$;

