begin;

create function pg_temp.check_balance(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Balance history: %', step; end if;
end;
$$;

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
values ('be150000-0000-4000-8000-000000000001','balance-qa-admin@example.invalid',now(),'{}'),
  ('be150000-0000-4000-8000-000000000002','balance-qa-member@example.invalid',now(),'{}');
insert into public.admin_users(user_id) values ('be150000-0000-4000-8000-000000000001');
insert into public.sessions(id,title,starts_at)
values ('be150000-0000-4000-8000-000000000003','Balance history QA',now()+interval '1 day');
update lesichi_internal.admin_security_settings set require_mfa=true;

select pg_temp.check_balance(
  not has_table_privilege('anon','public.customer_balance_history','select')
  and not has_table_privilege('authenticated','public.user_packages','update')
  and not has_table_privilege('authenticated','public.user_packages','insert')
  and not has_function_privilege('authenticated','public.admin_update_customer_balance(uuid,integer)','execute'),
  'Direct writes and unaudited legacy operation are closed');

set local role authenticated;
select set_config('request.jwt.claim.sub','be150000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"be150000-0000-4000-8000-000000000001","aal":"aal1"}',true);
do $$begin
  perform public.admin_grant_customer_credits('be150000-0000-4000-8000-000000000002',3,'Goodwill',gen_random_uuid());
  raise exception 'Password-only administrator changed a balance';
exception when insufficient_privilege then null;
end$$;

select set_config('request.jwt.claims','{"sub":"be150000-0000-4000-8000-000000000001","aal":"aal2"}',true);
select public.admin_grant_customer_credits(
  'be150000-0000-4000-8000-000000000002',3,'  Goodwill  ','be150000-0000-4000-8000-000000000004');
select public.admin_grant_customer_credits(
  'be150000-0000-4000-8000-000000000002',3,'Goodwill','be150000-0000-4000-8000-000000000004');
select pg_temp.check_balance((select operation='grant' and balance_before=0 and balance_after=3
  and actor_id=auth.uid() and actor_label='balance-qa-admin@example.invalid' and reason='Goodwill'
  from public.customer_balance_history where id='be150000-0000-4000-8000-000000000004'),
  'Retry creates a single attributed grant');

select public.admin_adjust_customer_balance(
  'be150000-0000-4000-8000-000000000004',3,2,'First fix','be150000-0000-4000-8000-000000000005');
select public.admin_adjust_customer_balance(
  'be150000-0000-4000-8000-000000000004',2,1,'Second fix','be150000-0000-4000-8000-000000000006');
select public.admin_adjust_customer_balance(
  'be150000-0000-4000-8000-000000000004',3,2,'First fix','be150000-0000-4000-8000-000000000005');
select pg_temp.check_balance((select sessions_left=1 from public.user_packages
  where id='be150000-0000-4000-8000-000000000004'), 'Replaying a past change preserves newer state');
select pg_temp.check_balance((select balance_before=3 and balance_after=2 and reason='First fix' and operation='adjustment'
  from public.customer_balance_history where id='be150000-0000-4000-8000-000000000005'),
  'Adjustment records both balances and its reason');

do $$begin
  perform public.admin_adjust_customer_balance(
    'be150000-0000-4000-8000-000000000004',2,0,'Stale form',gen_random_uuid());
  raise exception 'Stale adjustment passed';
exception when raise_exception then
  if sqlerrm not like 'Остаток изменился%' then raise; end if;
end$$;

select pg_temp.check_balance(public.admin_adjust_customer_balance(
  'be150000-0000-4000-8000-000000000004',1,1,'No change',gen_random_uuid()) is null,
  'An unchanged balance creates no entry');

select set_config('request.jwt.claim.sub','be150000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"be150000-0000-4000-8000-000000000002","aal":"aal2"}',true);
select pg_temp.check_balance(not exists(select 1 from public.customer_balance_history),
  'Members cannot see the audit even for their own balance');
select public.book_session('be150000-0000-4000-8000-000000000003');

select set_config('request.jwt.claim.sub','be150000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"be150000-0000-4000-8000-000000000001","aal":"aal2"}',true);
select pg_temp.check_balance(public.admin_cancel_session('be150000-0000-4000-8000-000000000003',0)=1,
  'Meeting cancellation retains the ability to refund credits');
select pg_temp.check_balance((select sessions_left=1 from public.user_packages
  where id='be150000-0000-4000-8000-000000000004'), 'Cancellation returns one credit');
select pg_temp.check_balance((select count(*)=3 from public.customer_balance_history
  where user_id='be150000-0000-4000-8000-000000000002'), 'Only manual changes are logged');

reset role;
select 'balance history checks passed' as result;
rollback;
