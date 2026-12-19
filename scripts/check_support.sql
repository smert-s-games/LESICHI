-- Runs after the simulated Telegram checks in the isolated CI database.
create function pg_temp.check_support(ok boolean, step text)
returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'Support: %', step; end if;
end;
$$;

select pg_temp.check_support(not has_table_privilege('anon','public.support_threads','select')
  and not has_table_privilege('anon','public.support_messages','select')
  and not has_function_privilege('anon','public.open_support_thread(uuid,text,text,text,uuid)','execute')
  and not has_function_privilege('anon','public.reply_to_support_thread(uuid,uuid,text)','execute')
  and not has_table_privilege('authenticated','public.support_messages','insert'), 'Private reads and RPC-only writes');

set role authenticated;
select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000002',false);
select public.open_support_thread('b39e0000-3033-4000-8000-000000000001',
  'Room access','zoom','Private question', 'b39b0000-3033-4000-8000-000000000001');
select public.open_support_thread('b39e0000-3033-4000-8000-000000000001',
  'Room access','zoom','Private question', 'b39b0000-3033-4000-8000-000000000001');
select pg_temp.check_support((select waiting_for_support and session_id = 'b39b0000-3033-4000-8000-000000000001'
  from public.support_threads where id='b39e0000-3033-4000-8000-000000000001'), 'Question belongs to the signed-in customer and meeting');
select pg_temp.check_support((select count(*) = 1 from public.support_messages
  where thread_id='b39e0000-3033-4000-8000-000000000001'), 'Retry does not duplicate the question');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
select pg_temp.check_support(not exists(select 1 from public.support_threads)
  and not exists(select 1 from public.support_messages), 'Other customers cannot read the conversation');
do $$
begin
  perform public.reply_to_support_thread('b39e0000-3033-4000-8000-000000000001',
    'b39e0000-3033-4000-8000-000000000004','Another customer');
  raise exception 'Unauthorized reply was accepted';
exception when raise_exception then
  if sqlerrm <> 'support unavailable' then raise; end if;
end;
$$;

select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000001',false);
select pg_temp.check_support((select subject = 'Room access' from public.support_threads
  where profile_id='b39a0000-3033-4000-8000-000000000002'), 'Question visible in the right CRM profile');
select public.reply_to_support_thread('b39e0000-3033-4000-8000-000000000001',
  'b39e0000-3033-4000-8000-000000000002','Staff reply');
select public.reply_to_support_thread('b39e0000-3033-4000-8000-000000000001',
  'b39e0000-3033-4000-8000-000000000002','Staff reply');
select pg_temp.check_support((select not waiting_for_support from public.support_threads
  where id='b39e0000-3033-4000-8000-000000000001'), 'Staff response marks the question answered');

select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000002',false);
select pg_temp.check_support((select array_agg(body order by created_at) = array['Private question','Staff reply']
  from public.support_messages where thread_id='b39e0000-3033-4000-8000-000000000001'), 'Customer sees both messages in order');
select public.reply_to_support_thread('b39e0000-3033-4000-8000-000000000001',
  'b39e0000-3033-4000-8000-000000000003','Private follow-up');
select pg_temp.check_support((select waiting_for_support from public.support_threads
  where id='b39e0000-3033-4000-8000-000000000001'), 'Follow-up waits for support again');
reset role;

call lesichi_telegram.run_worker();
call lesichi_telegram.run_worker();
select pg_temp.check_support((select count(*) = 2 and bool_and(chat_id=45678 and message like '%Private%')
  from extensions.telegram_requests
  where message like '%admin.html?client=b39a0000-3033-4000-8000-000000000002'), 'Admin receives both questions with the sender CRM link');
select pg_temp.check_support(lesichi_telegram.handle_message(723456789,45678,'💬 Поддержка') like '%@lesichiclub%', 'Support contact');
select pg_temp.check_support((select count(*) = 2 from lesichi_telegram.deliveries
  where event_key like 'support:b39e0000%' and status='sent'), 'No duplicate administrator notifications');

-- Each customer has one support directory entry and independent question statuses.
select pg_temp.check_support(not has_table_privilege('anon','public.support_contacts','select')
  and not has_function_privilege('anon','public.set_support_thread_status(uuid,text)','execute')
  and not has_table_privilege('authenticated','public.support_threads','update'), 'Directory and status writes are private');

set role authenticated;
select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000002',false);
select public.open_support_thread('c40e0000-3033-4000-8000-000000000001',
  'Another topic','payment','A separate question',null);
select pg_temp.check_support(not exists(select 1 from public.support_contacts), 'Members cannot read the staff directory');
do $$
begin
  perform public.set_support_thread_status('b39e0000-3033-4000-8000-000000000001','closed');
  raise exception 'A member changed the status';
exception when insufficient_privilege then null;
end;
$$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
select public.open_support_thread('c40e0000-3033-4000-8000-000000000002',
  'Independent profile','other','Another customer question',null);
select pg_temp.check_support((select count(*) = 1 from public.support_threads), 'Member sees only their question');

select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000001',false);
select pg_temp.check_support(public.set_support_thread_status('b39e0000-3033-4000-8000-000000000001','closed') = 'closed',
  'Administrator closes one question');
select pg_temp.check_support(public.set_support_thread_status('b39e0000-3033-4000-8000-000000000001','closed') = 'closed',
  'Retry of the close action is idempotent');
select pg_temp.check_support((select count(*) = 2 from public.support_contacts), 'One row for each customer');
select pg_temp.check_support((select open_count = 1 and closed_count = 1 from public.support_contacts
  where profile_id='b39a0000-3033-4000-8000-000000000002'), 'Closing one question preserves the status of the other');

select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000002',false);
select pg_temp.check_support((select count(*) = 3 from public.support_messages
  where thread_id='b39e0000-3033-4000-8000-000000000001'), 'Participant can read the closed conversation');
select public.reply_to_support_thread('b39e0000-3033-4000-8000-000000000001',
  'b39e0000-3033-4000-8000-000000000003','Private follow-up');
do $$
begin
  perform public.reply_to_support_thread('b39e0000-3033-4000-8000-000000000001',
    'c40e0000-3033-4000-8000-000000000003','Reply to closed question');
  raise exception 'Closed question accepted a new reply';
exception when raise_exception then
  if sqlerrm <> 'support thread closed' then raise; end if;
end;
$$;

select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000001',false);
select pg_temp.check_support(public.set_support_thread_status('b39e0000-3033-4000-8000-000000000001','open') = 'open',
  'Administrator reopens a question');
select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000002',false);
select public.reply_to_support_thread('b39e0000-3033-4000-8000-000000000001',
  'c40e0000-3033-4000-8000-000000000003','Reply after reopening');
select pg_temp.check_support((select count(*) = 4 from public.support_messages
  where thread_id='b39e0000-3033-4000-8000-000000000001'), 'Reopened question accepts replies and preserves history');
reset role;

