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

create function pg_temp.check_flow(ok boolean, step text)
returns void language plpgsql as $$
begin
  if ok is not true then
    raise exception 'CRM flow: %', step;
  end if;
end;
$$;

call lesichi_telegram.run_worker();

-- The administrator publishes a fixture meeting and links Telegram before the inquiry arrives.
insert into auth.users(id,email,raw_user_meta_data) values
('b39a0000-3033-4000-8000-000000000001','tg-admin@example.invalid','{}');
insert into public.admin_users(user_id) values ('b39a0000-3033-4000-8000-000000000001');
set role authenticated;
select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000001',false);
select public.admin_save_session('b39b0000-3033-4000-8000-000000000001',null,'QA 24 hour',
  'Stories','B1','QA speaker',now()+interval '23 hours 59 minutes',60,2,true,'https://example.invalid/qa-room');
select public.telegram_start_link();
reset role;

insert into extensions.telegram_updates(update_id,message)
select 1,jsonb_build_object('chat',jsonb_build_object('type','private','id',45678),
  'text','/start ' || replace(code::text,'-',''))
from lesichi_telegram.link_codes;
call lesichi_telegram.run_worker();

set role anon;
select pg_temp.check_flow((select seats_left = 2 from public.sessions_with_seats
  where id='b39b0000-3033-4000-8000-000000000001'), 'Two public seats before booking');
reset role;
select public.submit_lead('b39c0000-3033-4000-8000-000000000001','Notification QA',
  'email','tg-member@example.invalid','intermediate','b39b0000-3033-4000-8000-000000000001','schedule');
select public.submit_lead('b39c0000-3033-4000-8000-000000000001','Notification QA',
  'email','tg-member@example.invalid','intermediate','b39b0000-3033-4000-8000-000000000001','schedule');
call lesichi_telegram.run_worker();

-- Simulate Supabase Auth finishing registration with confirmed email.
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values
('b39a0000-3033-4000-8000-000000000002','tg-member@example.invalid',now(),'{"full_name":"Notification QA"}');

-- A credit issued before paid-only checkout remains usable.
insert into public.user_packages(user_id,package_id,sessions_total,sessions_left,source)
select 'b39a0000-3033-4000-8000-000000000002',id,1,1,'welcome' from public.packages where code='single';

set role authenticated;
select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000001',false);
select pg_temp.check_flow((select count(*) = 1 from public.leads
  where contact='tg-member@example.invalid' and status='new' and source='schedule'
    and session_id='b39b0000-3033-4000-8000-000000000001'), 'New inquiry with meeting, no duplicate from retry');
insert into public.crm_clients(profile_id,lead_id) values
('b39a0000-3033-4000-8000-000000000002','b39c0000-3033-4000-8000-000000000001');
select pg_temp.check_flow((select suggested_stage = 'new' from public.crm_client_overview
  where profile_id='b39a0000-3033-4000-8000-000000000002'), 'New stage on the linked account');
update public.leads set status='contacted' where id='b39c0000-3033-4000-8000-000000000001';
select pg_temp.check_flow((select suggested_stage = 'contacted' from public.crm_client_overview
  where profile_id='b39a0000-3033-4000-8000-000000000002'), 'Contacted stage');

select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000002',false);
select pg_temp.check_flow(not exists(select 1 from public.session_links
  where session_id='b39b0000-3033-4000-8000-000000000001'), 'No room link before booking');
select pg_temp.check_flow(not exists(select 1 from public.crm_client_overview)
  and not exists(select 1 from public.crm_clients), 'CRM and notes are private');
select pg_temp.check_flow(not public.claim_welcome_session(), 'No new welcome credit is issued');
select public.book_session('b39b0000-3033-4000-8000-000000000001');
select pg_temp.check_flow((select seats_left = 1 from public.sessions_with_seats
  where id='b39b0000-3033-4000-8000-000000000001'), 'One remaining seat after booking');
select pg_temp.check_flow((select sum(sessions_left) = 0 from public.user_packages
  where user_id=auth.uid() and source='welcome'), 'One welcome credit spent on booking');
select pg_temp.check_flow((select zoom_url = 'https://example.invalid/qa-room' from public.session_links
  where session_id='b39b0000-3033-4000-8000-000000000001'), 'Room link available after booking');
select public.telegram_start_link();
reset role;

insert into extensions.telegram_updates(update_id,message)
select 2,jsonb_build_object('chat',jsonb_build_object('type','private','id',34567),
  'text','/start ' || replace(code::text,'-',''))
from lesichi_telegram.link_codes;

-- Additional fixtures exercise the one-hour reminder and cancellation branches.
insert into public.sessions(id,title,starts_at) values
('b39b0000-3033-4000-8000-000000000002','QA 1 hour',now()+interval '59 minutes'),
('b39b0000-3033-4000-8000-000000000003','QA booking cancelled',now()+interval '58 minutes'),
('b39b0000-3033-4000-8000-000000000004','QA meeting cancelled',now()+interval '57 minutes');
insert into public.bookings(session_id,user_id,status) values
('b39b0000-3033-4000-8000-000000000002','b39a0000-3033-4000-8000-000000000002','booked'),
('b39b0000-3033-4000-8000-000000000003','b39a0000-3033-4000-8000-000000000002','cancelled'),
('b39b0000-3033-4000-8000-000000000004','b39a0000-3033-4000-8000-000000000002','booked');
update public.sessions set status='cancelled' where id='b39b0000-3033-4000-8000-000000000004';

call lesichi_telegram.run_worker();
call lesichi_telegram.run_worker();
do $$begin
  if (select count(*) from lesichi_telegram.deliveries where status='sent')<>2 then
    raise exception 'Expected two participant reminders';
  end if;
  if (select count(*) from extensions.telegram_requests)<>4 then
    raise exception 'Expected two binding acknowledgments and two reminders exactly once';
  end if;
  if exists(select 1 from extensions.telegram_requests where message like 'Новая заявка%')
    or not exists(select 1 from extensions.telegram_requests where chat_id=34567
      and message like '%суток.%profile.html?session=b39b0000-3033-4000-8000-000000000001#meetings')
    or not exists(select 1 from extensions.telegram_requests where chat_id=34567
      and message like '%часа.%profile.html?session=b39b0000-3033-4000-8000-000000000002#meetings') then
    raise exception 'Wrong recipients or message content';
  end if;
  if exists(select 1 from extensions.telegram_requests where message like '%cancelled%') then
    raise exception 'Cancellation not respected';
  end if;
  if not exists (select 1 from lesichi_telegram.due_notices(723456789,now()+interval '23 hours')
    where message like '%часа.%profile.html?session=b39b0000-3033-4000-8000-000000000001#meetings') then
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

-- Move the fixture into the past to record attendance, then exercise the real order and payment paths.
update public.sessions set starts_at=now()-interval '2 hours' where id='b39b0000-3033-4000-8000-000000000001';
set role authenticated;
select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000001',false);
select pg_temp.check_flow((select suggested_stage = 'trial_booked' and trial_speaker = 'QA speaker'
  from public.crm_client_overview where profile_id='b39a0000-3033-4000-8000-000000000002'), 'Booked trial and speaker in CRM');
select public.admin_set_booking_status(
  (select id from public.bookings where session_id='b39b0000-3033-4000-8000-000000000001'
    and user_id='b39a0000-3033-4000-8000-000000000002'), 'attended');
select pg_temp.check_flow((select suggested_stage = 'trial_attended' and trial_status = 'attended'
  from public.crm_client_overview where profile_id='b39a0000-3033-4000-8000-000000000002'), 'Trial attendance in CRM');

select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000002',false);
select public.create_order('pack4',50,4,'b39d0000-3033-4000-8000-000000000001');
select pg_temp.check_flow((select sum(sessions_left) = 0 from public.user_packages where user_id=auth.uid()),
  'Pending order grants no credits');
reset role;
call lesichi_telegram.run_worker();
call lesichi_telegram.run_worker();
select pg_temp.check_flow((select count(*)=1 from extensions.telegram_requests where chat_id=45678 and message like 'Новая оплата LESICHI%'), 'Admin pending payment once');
set role authenticated;

select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000001',false);
select pg_temp.check_flow((select suggested_stage = 'awaiting_payment' and payment_status = 'pending'
  and amount_byn = 50 from public.crm_client_overview where profile_id='b39a0000-3033-4000-8000-000000000002'),
  'Pending order with original amount in CRM');
select public.admin_change_payment_status('b39d0000-3033-4000-8000-000000000001','pending','paid',false,'Test status change');
select pg_temp.check_flow((select suggested_stage = 'paid' and payment_status = 'paid'
  and trial_status = 'attended' and lead_id = 'b39c0000-3033-4000-8000-000000000001'
  from public.crm_client_overview where profile_id='b39a0000-3033-4000-8000-000000000002'),
  'Paid stage keeps the original inquiry and attendance');
select pg_temp.check_flow((select count(*) = 1 and sum(sessions_left) = 4
  from public.user_packages where payment_id='b39d0000-3033-4000-8000-000000000001'), 'Confirmed payment adds four credits once');
reset role;

call lesichi_telegram.run_worker();
call lesichi_telegram.run_worker();
select pg_temp.check_flow((select count(*)=1 from extensions.telegram_requests where chat_id=34567 and message like 'Оплата LESICHI подтверждена%'), 'Client paid notice once');
insert into extensions.telegram_updates values (3,'{"chat":{"id":34567,"type":"private"},"text":"/stop"}');
call lesichi_telegram.run_worker();
do $$begin
  if exists(select 1 from lesichi_telegram.links where chat_id=34567) then
    raise exception 'Telegram opt-out did not disconnect';
  end if;
end$$;

