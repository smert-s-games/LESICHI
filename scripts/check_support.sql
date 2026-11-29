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
select pg_temp.check_support((select count(*) = 2 and bool_and(chat_id=45678 and message not like '%Private%')
  from extensions.telegram_requests
  where message like '%support.html?thread=b39e0000-3033-4000-8000-000000000001'), 'Only two direct links sent to the connected admin');
select pg_temp.check_support((select count(*) = 2 from lesichi_telegram.deliveries
  where event_key like 'support:b39e0000%' and status='sent'), 'No outbound duplicates or alert for a staff reply');
