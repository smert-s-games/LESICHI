-- Used in the disposable PostgreSQL CI service with no external network transport.
create schema if not exists vault;
create schema if not exists extensions;
create table vault.decrypted_secrets(name text, decrypted_secret text);
insert into vault.decrypted_secrets values ('lesichi_telegram_bot_token','723456789:fixture_only');

create table extensions.telegram_updates(update_id bigint primary key, message jsonb);
create table extensions.telegram_requests(chat_id bigint, message text);

create function extensions.http_post(request_url varchar, request_body varchar, request_type varchar)
returns table (status integer, content text)
language plpgsql
as $$
declare
  data jsonb := $2::jsonb;
begin
  if $1 like '%/getMe' then
    return query select 200,'{"ok":true,"result":{"id":723456789,"username":"LesichiQABot"}}'::text;
  elsif $1 like '%/getUpdates' then
    return query select 200,jsonb_build_object('ok',true,'result',coalesce(jsonb_agg(to_jsonb(u) order by u.update_id),'[]'::jsonb))::text
    from extensions.telegram_updates u where u.update_id >= (data->>'offset')::bigint;
  elsif $1 like '%/sendMessage' then
    insert into extensions.telegram_requests values ((data->>'chat_id')::bigint,data->>'text');
    return query select 200,'{"ok":true,"result":{"message_id":1}}'::text;
  else
    raise exception 'Unexpected Bot API request';
  end if;
end;
$$;

call lesichi_telegram.run_worker();

insert into auth.users(id,email,raw_user_meta_data) values
('b39a0000-3033-4000-8000-000000000001','tg-admin@example.invalid','{}'),
('b39a0000-3033-4000-8000-000000000002','tg-member@example.invalid','{}');
insert into public.admin_users(user_id) values ('b39a0000-3033-4000-8000-000000000001');
set role authenticated;
select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000001',false);
select public.telegram_start_link();
select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000002',false);
select public.telegram_start_link();
reset role;

insert into extensions.telegram_updates(update_id,message)
select row_number() over (order by profile_id),
  jsonb_build_object('chat',jsonb_build_object('type','private','id',case when profile_id::text like '%001' then 45678 else 34567 end),
    'text','/start ' || replace(code::text,'-',''))
from lesichi_telegram.link_codes;
call lesichi_telegram.run_worker();

insert into public.sessions(id,title,starts_at) values
('b39b0000-3033-4000-8000-000000000001','QA 24 hour',now()+interval '23 hours 59 minutes'),
('b39b0000-3033-4000-8000-000000000002','QA 1 hour',now()+interval '59 minutes'),
('b39b0000-3033-4000-8000-000000000003','QA booking cancelled',now()+interval '58 minutes'),
('b39b0000-3033-4000-8000-000000000004','QA meeting cancelled',now()+interval '57 minutes');
insert into public.bookings(session_id,user_id,status) values
('b39b0000-3033-4000-8000-000000000001','b39a0000-3033-4000-8000-000000000002','booked'),
('b39b0000-3033-4000-8000-000000000002','b39a0000-3033-4000-8000-000000000002','booked'),
('b39b0000-3033-4000-8000-000000000003','b39a0000-3033-4000-8000-000000000002','cancelled'),
('b39b0000-3033-4000-8000-000000000004','b39a0000-3033-4000-8000-000000000002','booked');
update public.sessions set status='cancelled' where id='b39b0000-3033-4000-8000-000000000004';

set role anon;
select public.submit_lead('b39c0000-3033-4000-8000-000000000001','Notification QA','email','tg-lead@example.invalid','unknown',null,'site');
select public.submit_lead('b39c0000-3033-4000-8000-000000000001','Notification QA','email','tg-lead@example.invalid','unknown',null,'site');
reset role;

call lesichi_telegram.run_worker();
call lesichi_telegram.run_worker();
do $$begin
  if (select count(*) from lesichi_telegram.deliveries where status='sent')<>3 then
    raise exception 'Expected one administrator notice and two participant reminders';
  end if;
  if (select count(*) from extensions.telegram_requests)<>5 then
    raise exception 'Expected two binding acknowledgments and three notices exactly once';
  end if;
  if not exists(select 1 from extensions.telegram_requests where chat_id=45678 and message like 'Новая заявка%admin.html')
    or not exists(select 1 from extensions.telegram_requests where chat_id=34567
      and message like '%суток.%cabinet.html?session=b39b0000-3033-4000-8000-000000000001')
    or not exists(select 1 from extensions.telegram_requests where chat_id=34567
      and message like '%часа.%cabinet.html?session=b39b0000-3033-4000-8000-000000000002') then
    raise exception 'Wrong recipients or message content';
  end if;
  if exists(select 1 from extensions.telegram_requests where message like '%cancelled%') then
    raise exception 'Cancellation not respected';
  end if;
  if not exists (select 1 from lesichi_telegram.due_notices(723456789,now()+interval '23 hours')
    where message like '%часа.%cabinet.html?session=b39b0000-3033-4000-8000-000000000001') then
    raise exception 'The same meeting must become eligible for its second reminder';
  end if;
  if exists(select 1 from lesichi_telegram.link_codes) then
    raise exception 'Link codes not consumed';
  end if;
  if has_function_privilege('anon','public.telegram_start_link()','execute')
    or has_schema_privilege('authenticated','lesichi_telegram','usage') then
    raise exception 'Telegram internals exposed';
  end if;
end$$;

insert into extensions.telegram_updates values (3,'{"chat":{"id":34567,"type":"private"},"text":"/stop"}');
call lesichi_telegram.run_worker();
do $$begin
  if exists(select 1 from lesichi_telegram.links where chat_id=34567) then
    raise exception 'Telegram opt-out did not disconnect';
  end if;
end$$;
