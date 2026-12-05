create function pg_temp.check_customer(ok boolean, step text)
returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'Customer tools: %',step; end if;
end;
$$;

select pg_temp.check_customer((select count(*)=2 from pg_publication_tables
  where pubname='supabase_realtime' and schemaname='public' and tablename in ('support_messages','support_threads')),
  'Both support tables published');
select pg_temp.check_customer(not has_function_privilege('anon','public.support_unread()','execute')
  and not has_function_privilege('anon','public.mark_support_read(uuid,timestamptz)','execute')
  and not has_function_privilege('anon','public.admin_update_customer(uuid,text,text,text,text)','execute')
  and not has_table_privilege('authenticated','public.support_reads','insert'), 'No anonymous inbox or direct read-state writes');
select set_config('lesichi_test.other_read_time', (select created_at::text from public.support_messages
  where id='c40e0000-3033-4000-8000-000000000002'), false);

set role authenticated;
select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000002',false);
select pg_temp.check_customer((select unread_count=1 and thread_id='b39e0000-3033-4000-8000-000000000001'
  from public.support_unread()), 'Customer only counts incoming staff messages');
select public.mark_support_read('c40e0000-3033-4000-8000-000000000002',current_setting('lesichi_test.other_read_time')::timestamptz);
select pg_temp.check_customer(not exists(select 1 from public.support_reads), 'Cannot mark a different customer conversation');
select public.mark_support_read('b39e0000-3033-4000-8000-000000000001',
  (select max(created_at) from public.support_messages where thread_id='b39e0000-3033-4000-8000-000000000001'));
select public.mark_support_read('b39e0000-3033-4000-8000-000000000001',
  (select min(created_at) from public.support_messages where thread_id='b39e0000-3033-4000-8000-000000000001'));
select pg_temp.check_customer(not exists(select 1 from public.support_unread()), 'The read position never moves backwards');
select pg_temp.check_customer(not exists(select 1 from public.crm_customer_stats('b39a0000-3033-4000-8000-000000000002')),
  'Only admins have access to CRM summaries');
do $$
begin
  perform public.admin_update_customer('b39a0000-3033-4000-8000-000000000002','Changed','','advanced','Europe/Minsk');
  raise exception 'Customer used administrative profile editor';
exception when insufficient_privilege then null;
end;
$$;

select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000001',false);
select pg_temp.check_customer((select unread_count=5 from public.support_unread()), 'Admin has a separate inbox across customers');
select pg_temp.check_customer(not exists(select 1 from public.support_reads), 'Read-state rows are private to each account');
select public.mark_support_read('b39e0000-3033-4000-8000-000000000001',
  (select max(created_at) from public.support_messages where thread_id='b39e0000-3033-4000-8000-000000000001'));
select pg_temp.check_customer((select unread_count=2 from public.support_unread()), 'Reading one chat preserves other unread chats');
select public.reply_to_support_thread('b39e0000-3033-4000-8000-000000000001',
  'c40e0000-3033-4000-8000-000000000004','New answer after the read mark');
select pg_temp.check_customer((select unread_count=2 from public.support_unread()), 'Admin does not count their outgoing reply');

select pg_temp.check_customer((select paid_orders=1 and purchased_lessons=4 and spent_byn=50
  and credits_left=4 and booked_count=1 and attended_count=1 and used_lessons=1
  from public.crm_customer_stats('b39a0000-3033-4000-8000-000000000002')), 'CRM totals agree with recorded transactions and visits');
select pg_temp.check_customer((select paid_orders=0 and spent_byn=0 and refunded_byn=90
  from public.crm_customer_stats('10000000-0000-4000-8000-000000000001')), 'Refunded order reported separately');

select public.admin_update_customer('b39a0000-3033-4000-8000-000000000002',
  'QA Client','@qa_client','advanced','Europe/Moscow');
select pg_temp.check_customer((select full_name='QA Client' and telegram='@qa_client' and level='advanced'
  and timezone='Europe/Moscow' and email='tg-member@example.invalid'
  from public.profiles where id='b39a0000-3033-4000-8000-000000000002'), 'Admin edits profile fields, login email preserved');
select public.admin_adjust_customer_balance(
  (select id from public.user_packages where payment_id='b39d0000-3033-4000-8000-000000000001'),
  4,2,'Customer tools test',gen_random_uuid());
select pg_temp.check_customer((select credits_left=2 and purchased_lessons=4 and used_lessons=1
  from public.crm_customer_stats('b39a0000-3033-4000-8000-000000000002')), 'Balance adjustments preserve purchase and attendance totals');

select set_config('request.jwt.claim.sub','b39a0000-3033-4000-8000-000000000002',false);
select pg_temp.check_customer((select unread_count=1 from public.support_unread()), 'New incoming reply appears after a read');
reset role;
