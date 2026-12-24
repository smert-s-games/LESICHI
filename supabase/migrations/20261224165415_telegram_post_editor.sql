-- Private editor per linked administrator and bot. Never exposed as an RPC.
create table lesichi_telegram.post_editor (
  owner_id uuid references public.admin_users(user_id) on delete cascade,
  bot_id bigint not null,
  channel_id bigint,
  channel_name text,
  body text not null default '',
  entities jsonb not null default '[]',
  photo text,
  buttons jsonb not null default '[]',
  saved_buttons jsonb not null default '[]',
  silent boolean not null default false,
  previews boolean not null default false,
  step text not null default 'closed',
  active_chat bigint,
  expires timestamptz,
  confirmation text,
  primary key (owner_id,bot_id)
);
alter table lesichi_telegram.post_editor enable row level security;
revoke all on lesichi_telegram.post_editor from public, anon, authenticated;

create function lesichi_telegram.post_keys(mode text, code text default null)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('resize_keyboard',true,'keyboard',
   case mode
     when 'confirm' then jsonb_build_array(jsonb_build_array('✅ Опубликовать '||code),jsonb_build_array('↩️ К посту'))
     when 'closed' then '[["📅 Мои встречи","🎟 Баланс"],["🗓 Расписание","💬 Поддержка"],["⚙️ Настройки","📝 Посты"]]'::jsonb
     when 'menu' then '[["✍️ Текст","📷 Фото","🔗 Кнопки"],["👀 Предпросмотр","📣 Канал"],["🦊 Шаблон","⚙ Параметры"],["🆕 Новый пост","🚪 Выйти"]]'::jsonb
     when 'options' then '[["🔔 Звук","🌐 Превью ссылок"],["🗑 Убрать фото","🗑 Убрать текст"],["↩️ К посту"]]'::jsonb
     when 'buttons' then '[["💾 Запомнить кнопки","📋 Мои кнопки"],["🗑 Убрать кнопки"],["↩️ К посту"]]'::jsonb
     when 'reset' then '[["Да, новый пост"],["↩️ К посту"]]'::jsonb
     when 'template' then '[["Вставить шаблон"],["↩️ К посту"]]'::jsonb
     else '[["↩️ К посту"]]'::jsonb end)
$$;

create function lesichi_telegram.post_channel(b bigint, target text)
returns jsonb language plpgsql set search_path='' as $$
declare api text; info jsonb; member jsonb;
begin
  if target !~ '^(@[A-Za-z0-9_]{5,32}|-100[0-9]{5,16})$' then return null; end if;
  select 'https://api.telegram.org/bot'||btrim(decrypted_secret)||'/' into api
    from vault.decrypted_secrets where name='lesichi_telegram_bot_token'
      and split_part(btrim(decrypted_secret),':',1)=b::text;
  if api is null then return null; end if;
  info:=lesichi_telegram.telegram_post(api||'getChat',jsonb_build_object('chat_id',target))#>'{body,result}';
  if info->>'type' is distinct from 'channel' then return null; end if;
  member:=lesichi_telegram.telegram_post(api||'getChatMember',
    jsonb_build_object('chat_id',info->'id','user_id',b))#>'{body,result}';
  if member->>'can_post_messages' is distinct from 'true' then return null; end if;
  return jsonb_build_object('id',info->'id','name',left(info->>'title',128));
end $$;

create function lesichi_telegram.post_route(b bigint, msg jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  c bigint; actor uuid; v text:=coalesce(msg->>'text',''); note text; data jsonb;
  s lesichi_telegram.post_editor%rowtype;
  line text; label text; url text; color text; beside boolean; n int; btn jsonb; grid jsonb;
  action text:='menu'; botname text; source text;
begin
  if msg#>>'{chat,type}' is distinct from 'private' or msg#>>'{from,id}' is distinct from msg#>>'{chat,id}'
     or msg#>>'{from,is_bot}'='true' then return null; end if;
  c:=(msg#>>'{chat,id}')::bigint;
  select l.profile_id into actor from lesichi_telegram.links l
    join public.admin_users a on a.user_id=l.profile_id where l.bot_id=b and l.chat_id=c;
  if actor is null then return null; end if;
  if v in ('/start','/help') then
    update lesichi_telegram.post_editor set step='closed',confirmation=null where owner_id=actor and bot_id=b;
    return jsonb_build_object('action','menu','chat',c,'owner',actor,'text',
      lesichi_telegram.handle_message(b,c,v)||E'\n/post — конструктор постов','keys',lesichi_telegram.post_keys('closed'));
  end if;
  if v like '/%' and v not in ('/post','/posts','/cancel') or
      v in ('📅 Мои встречи','🎟 Баланс','🗓 Расписание','💬 Поддержка','⚙️ Настройки','Техподдержка','💬 Техподдержка','🛟 Техподдержка') then
    update lesichi_telegram.post_editor set step='closed',confirmation=null where owner_id=actor and bot_id=b;
    return null;
  end if;
  if v in ('/post','/posts','📝 Посты') then
    insert into lesichi_telegram.post_editor(owner_id,bot_id) values(actor,b) on conflict do nothing;
  end if;
  select * into s from lesichi_telegram.post_editor where owner_id=actor and bot_id=b for update;
  if not found then return null; end if;
  if v in ('/post','/posts','📝 Посты') then
    s.step:='menu'; s.active_chat:=c;
  elsif s.active_chat is distinct from c or s.step='closed' then return null;
  elsif v in ('/cancel','🚪 Выйти') or s.expires<clock_timestamp() then
    s.step:='closed'; note:='Черновик сохранён. Открыть снова — /post.';
  elsif v='↩️ К посту' then s.step:='menu';
  elsif v like '✅ Опубликовать %' then
    if s.step='confirm' and s.confirmation is not null and v='✅ Опубликовать '||s.confirmation
       and s.channel_id is not null and not (msg ? 'forward_origin') then
      action:='publish'; s.step:='menu';
    else
      note:='Подтверждение устарело. Откройте предпросмотр заново.'; s.step:='menu';
    end if;
  elsif v='📣 Канал' then
    s.step:='channel'; note:='Пришлите @имя канала, числовой ID -100… или перешлите пост из канала. Боту нужно право публикации.';
  elsif v='✍️ Текст' then
    s.step:='text'; note:='Пришлите новый текст одним сообщением. Выделите жирный, курсив или ссылки средствами Telegram. Фото и кнопки сохранятся.';
  elsif v='📷 Фото' then
    s.step:='photo'; note:='Пришлите одно фото. Подпись заменит текст, без подписи останется текущий текст.';
  elsif v='🔗 Кнопки' then
    s.step:='buttons';
    note:=E'Пришлите все кнопки одним сообщением. Каждая строка создаёт ряд. Знак + ставит кнопку рядом. Цвет по желанию — 🔵 🟢 🔴.\n\n🟢 Анкета | https://example.com\nЧат | https://t.me/example\n+ Бот | https://t.me/lesichi_bot';
    select string_agg(case when j>1 then '+ ' else '' end ||
      case item->>'style' when 'primary' then '🔵 ' when 'success' then '🟢 ' when 'danger' then '🔴 ' else '' end ||
      (item->>'text')||' | '||(item->>'url'),chr(10) order by i,j) into source
    from jsonb_array_elements(s.buttons) with ordinality r(rowval,i)
    cross join lateral jsonb_array_elements(rowval) with ordinality k(item,j);
    if source is not null then note:=note||E'\n\nТекущие кнопки для копирования\n'||source; end if;
  elsif v='💾 Запомнить кнопки' then
    s.saved_buttons:=s.buttons; s.step:='menu'; note:='Этот набор будет добавляться к новым постам.';
  elsif v='📋 Мои кнопки' then
    s.buttons:=s.saved_buttons; s.step:='menu'; note:='Сохранённый набор применён.';
  elsif v='🗑 Убрать кнопки' then s.buttons:='[]'; s.step:='menu';
  elsif v='🆕 Новый пост' then s.step:='reset'; note:='Заменить черновик пустым постом? Канал и сохранённые кнопки останутся.';
  elsif v='Да, новый пост' and s.step='reset' then
    s.body:=''; s.entities:='[]'; s.photo:=null; s.buttons:=s.saved_buttons; s.step:='menu';
  elsif v='🦊 Шаблон' then s.step:='template'; note:='Заменить текст и кнопки шаблоном LESICHI? Текущее фото останется. Ссылку на чат можно добавить в разделе кнопок.';
  elsif v='Вставить шаблон' and s.step='template' then
    select username into botname from lesichi_telegram.bot_state where bot_id=b;
    s.body:=E'🦊 LESICHI | Всё самое важное в одном месте\n\nСобрали полезные ссылки нашего разговорного клуба. Сохраняйте, чтобы не потерять!\n\n📸 В Instagram делимся мемами и фразами для живого общения.\n🤖 В боте можно посмотреть расписание и баланс занятий.\n\nЗаполните анкету предзаписи, чтобы первыми узнать о встречах. До встречи в Zoom! 🧡';
    s.entities:='[]'; s.buttons:=jsonb_build_array(
      jsonb_build_array(jsonb_build_object('text','🔥 Анкета предзаписи','style','success','url','https://docs.google.com/forms/d/e/1FAIpQLScY3Cnmt9iUsLvNaJNxFOzV1m8RSTexoglk41wUAEfJ0CWdRA/viewform?usp=dialog')),
      jsonb_build_array(jsonb_build_object('text','📸 Instagram','url','https://www.instagram.com/lesichi_club/'),
                        jsonb_build_object('text','🤖 Наш бот','url','https://t.me/'||coalesce(botname,'lesichi_bot'))));
    s.step:='menu'; note:='Проверьте ссылки и добавьте чат в разделе «🔗 Кнопки».';
  elsif v in ('⚙ Параметры','🔔 Звук','🌐 Превью ссылок','🗑 Убрать фото','🗑 Убрать текст') then
    if v='🔔 Звук' then s.silent:=not s.silent;
    elsif v='🌐 Превью ссылок' then s.previews:=not s.previews;
    elsif v='🗑 Убрать фото' then s.photo:=null;
    elsif v='🗑 Убрать текст' then s.body:='';s.entities:='[]';end if;
    s.step:='options'; note:='Звук '||case when s.silent then 'выключен' else 'включён' end||
      '. Превью ссылок в тексте '||case when s.previews then 'включено.' else 'выключено.' end;
  elsif v='👀 Предпросмотр' then
    s.step:='menu';
    if s.photo is null and btrim(s.body)='' then note:='Сначала добавьте текст или фото.';
    elsif s.photo is not null and length(s.body)>1024 then note:='Сократите подпись до 1024 символов или уберите фото.';
    else
      action:='preview';
      if s.channel_id is not null then
        s.step:='confirm'; s.confirmation:=left(replace(gen_random_uuid()::text,'-',''),10);
        note:='Опубликовать в «'||s.channel_name||'» ('||s.channel_id||')? Подтверждение действует 10 минут.';
      else note:='Это личный предпросмотр. Для публикации выберите «📣 Канал».'; end if;
    end if;
  elsif s.step='channel' then
    source:=case when msg#>>'{forward_origin,type}'='channel' then msg#>>'{forward_origin,chat,id}' else btrim(v) end;
    data:=lesichi_telegram.post_channel(b,source);
    if data is null then note:='Не удалось проверить канал. Проверьте адрес и право бота публиковать сообщения. Прежний канал сохранён.';
    else s.channel_id:=(data->>'id')::bigint; s.channel_name:=data->>'name'; s.step:='menu'; note:='Канал сохранён.'; end if;
  elsif s.step='buttons' then
    grid:='[]'; n:=0;
    for line in select btrim(x) from regexp_split_to_table(v,E'\n') x where btrim(x)<>'' loop
      beside:=left(line,1)='+';
      if beside then line:=btrim(substr(line,2)); end if;
      color:=case left(line,1) when '🔵' then 'primary' when '🟢' then 'success' when '🔴' then 'danger' end;
      if color is not null then line:=btrim(substr(line,2)); end if;
      label:=btrim(split_part(line,'|',1)); url:=btrim(split_part(line,'|',2));
      if length(label) not between 1 and 64 or url !~ '^https?://[^/[:space:]|?#]+[^[:space:]|]*$'
         or split_part(line,'|',3)<>'' or length(line)-length(replace(line,'|',''))<>1
         or (beside and (n=0 or jsonb_array_length(grid->(n-1))>=8)) or (not beside and n>=20) then
        note:='Проверьте формат «Название | https://…». До 8 кнопок в ряду и 20 рядов. Прежние кнопки сохранены.'; exit;
      end if;
      btn:=jsonb_strip_nulls(jsonb_build_object('text',label,'url',url,'style',color));
      if beside then grid:=jsonb_set(grid,array[(n-1)::text],(grid->(n-1))||btn);
      else grid:=grid||jsonb_build_array(jsonb_build_array(btn)); n:=n+1; end if;
    end loop;
    if note is null and n>0 and (select sum(jsonb_array_length(value)) from jsonb_array_elements(grid))<=100 then
      s.buttons:=grid; s.step:='menu'; note:='Кнопки добавлены. В разделе «🔗 Кнопки» их можно запомнить для новых постов.';
    else note:=coalesce(note,'Пришлите от 1 до 100 кнопок.'); end if;
  elsif s.step in ('text','photo','menu') and (msg ? 'photo' or v<>'') then
    if msg ? 'media_group_id' then note:='Альбомы не поддерживаются. Отправьте одно фото.';
    elsif s.step='photo' and not (msg ? 'photo') then note:='Отправьте фото как изображение.';
    else
      if msg ? 'photo' then s.photo:=msg#>>'{photo,-1,file_id}'; end if;
      if msg ? 'caption' or v<>'' then
        s.body:=coalesce(msg->>'caption',v); s.entities:=coalesce(msg->'caption_entities',msg->'entities','[]'::jsonb);
      end if;
      s.step:='menu'; note:='Черновик сохранён.';
    end if;
  else s.step:='menu';note:='Используйте кнопки редактора.';end if;
  if s.step<>'confirm' then s.confirmation:=null; end if;
  s.expires:=clock_timestamp()+case when s.step='confirm' then interval '10 minutes' else interval '30 minutes' end;
  update lesichi_telegram.post_editor set channel_id=s.channel_id, channel_name=s.channel_name,
    body=s.body,entities=s.entities,photo=s.photo,buttons=s.buttons,saved_buttons=s.saved_buttons,
    step=s.step,active_chat=s.active_chat,expires=s.expires,confirmation=s.confirmation,silent=s.silent,previews=s.previews
  where owner_id=actor and bot_id=b;
  if action='menu' and s.step='menu' then
    note:=coalesce(note||E'\n\n','')||'🦊 Посты LESICHI'||chr(10)||'Канал — '||coalesce(s.channel_name,'выберите один раз')||
      chr(10)||'Текст — '||length(s.body)||' симв. · Фото — '||case when s.photo is null then 'нет' else 'есть' end||
      ' · Кнопок — '||(select coalesce(sum(jsonb_array_length(value)),0) from jsonb_array_elements(s.buttons))||
      case when s.silent then E'\n🔕 Без звука' else '' end||E'\n\nПришлите текст или одно фото с подписью. Для проверки нажмите «👀 Предпросмотр».';
  end if;
  data:=jsonb_build_object('action',action,'chat',c,'owner',actor,'text',left(note,4096),'keys',lesichi_telegram.post_keys(s.step,s.confirmation));
  if action in ('preview','publish') then
    data:=data||jsonb_build_object('payload',jsonb_build_object('chat_id',case when action='preview' then c else s.channel_id end,
      'disable_notification',s.silent) ||
      case when s.photo is null then jsonb_build_object('text',s.body,'entities',s.entities,'link_preview_options',jsonb_build_object('is_disabled',not s.previews))
        else jsonb_build_object('photo',s.photo,'caption',s.body,'caption_entities',s.entities) end ||
      case when s.buttons='[]' then '{}'::jsonb else jsonb_build_object('reply_markup',jsonb_build_object('inline_keyboard',s.buttons)) end);
  end if;
  return data;
exception when others then
  return jsonb_build_object('action','menu','chat',c,'owner',actor,'text','Не удалось обработать сообщение. Откройте /post заново.');
end $$;

-- Run only AFTER the transaction consuming this update/confirmation has committed.
create function lesichi_telegram.post_deliver(b bigint, job jsonb)
returns void language plpgsql set search_path='' as $$
declare
  api text; result jsonb; payload jsonb:=job->'payload'; keys jsonb:=job->'keys';
  note text:=job->>'text'; c bigint:=(job->>'chat')::bigint; actor uuid:=(job->>'owner')::uuid;
begin
  if not exists(select 1 from lesichi_telegram.links l join public.admin_users a on a.user_id=l.profile_id
    where l.chat_id=c and l.bot_id=b and l.profile_id=actor) then return; end if;
  select 'https://api.telegram.org/bot'||btrim(decrypted_secret)||'/' into api
    from vault.decrypted_secrets where name='lesichi_telegram_bot_token'
      and split_part(btrim(decrypted_secret),':',1)=b::text;
  if api is null then return; end if;
  if job->>'action' in ('preview','publish') then
    if job->>'action'='publish' and not exists(select 1 from lesichi_telegram.post_editor
      where owner_id=actor and bot_id=b and channel_id=(payload->>'chat_id')::bigint) then
      note:='Канал изменился. Откройте предпросмотр заново.';
    else
      result:=lesichi_telegram.telegram_post(api||case when payload ? 'photo' then 'sendPhoto' else 'sendMessage' end,payload);
      if result#>>'{body,ok}' is distinct from 'true' then
        keys:=lesichi_telegram.post_keys('menu');
        note:=case when (result->>'status')::int between 400 and 499
          then 'Telegram отклонил сообщение. Проверьте права бота, ссылки и форматирование. Черновик сохранён.'
          when job->>'action'='publish' then 'Подтверждение не получено. Проверьте канал перед повторной отправкой.'
          else 'Не удалось показать пост. Повторите предпросмотр.' end;
      elsif job->>'action'='publish' then
        note:='✅ Пост опубликован. Сообщение №'||coalesce(result#>>'{body,result,message_id}','?')||'.';
      end if;
    end if;
  end if;
  perform lesichi_telegram.telegram_post(api||'sendMessage',jsonb_strip_nulls(jsonb_build_object('chat_id',c,'text',note,
    'reply_markup',keys,'link_preview_options',jsonb_build_object('is_disabled',true))));
end $$;

revoke all on function lesichi_telegram.post_route(bigint,jsonb), lesichi_telegram.post_keys(text,text),
  lesichi_telegram.post_channel(bigint,text), lesichi_telegram.post_deliver(bigint,jsonb) from public, anon, authenticated;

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
  editor jsonb;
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
          editor := lesichi_telegram.post_route(bot.bot_id,update_row->'message');
          if editor is not null then
            acknowledgments := acknowledgments || jsonb_build_object('editor',editor);
            continue;
          end if;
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
    if acknowledgment ? 'editor' then
      perform lesichi_telegram.post_deliver(bot.bot_id,acknowledgment->'editor');
    else
      perform lesichi_telegram.telegram_post(api || 'sendMessage',acknowledgment);
    end if;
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
