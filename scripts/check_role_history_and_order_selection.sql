begin;
create function pg_temp.check_roles_and_selection(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Roles and order selection: %', step; end if;
end;
$$;

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
values ('5a1c0000-0000-4000-8000-000000000001','roles-qa-admin@example.invalid',now(),'{}'),
  ('5a1c0000-0000-4000-8000-000000000002','roles-qa-buyer@example.invalid',now(),'{}'),
  ('5a1c0000-0000-4000-8000-000000000003','roles-qa-other@example.invalid',now(),'{}');
select set_config('lesichi.role_change_reason','Set up QA administrator',true);
insert into public.admin_users(user_id) values ('5a1c0000-0000-4000-8000-000000000001');
select set_config('lesichi.role_change_reason','',true);
insert into public.speakers(id,name) values ('5a1c0000-0000-4000-8000-000000000004','QA Speaker');
insert into public.sessions(id,title,starts_at,status) values
 ('5a1c0000-0000-4000-8000-000000000005','Selected meeting',now()+interval '1 day','open'),
 ('5a1c0000-0000-4000-8000-000000000006','Other meeting',now()+interval '1 day','open'),
 ('5a1c0000-0000-4000-8000-000000000007','Draft meeting',now()+interval '1 day','draft');
update lesichi_internal.admin_security_settings set require_mfa=true;

select pg_temp.check_roles_and_selection(
  not has_table_privilege('anon','public.account_role_history','select')
  and not has_table_privilege('authenticated','public.account_role_history','insert')
  and not has_function_privilege('authenticated','public.admin_set_speaker_account(uuid,text)','execute')
  and not has_function_privilege('anon','public.create_order_for_session(text,numeric,integer,uuid,uuid,text,integer,numeric)','execute'),
  'Permissions for both new operations are scoped');

set local role authenticated;
select set_config('request.jwt.claim.sub','5a1c0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"5a1c0000-0000-4000-8000-000000000001","aal":"aal1"}',true);
select pg_temp.check_roles_and_selection(not exists(select 1 from public.account_role_history),
  'An admin without MFA cannot read role history');
select set_config('request.jwt.claims','{"sub":"5a1c0000-0000-4000-8000-000000000001","aal":"aal2"}',true);
select pg_temp.check_roles_and_selection((select operation='grant' and actor_id is null and reason='Set up QA administrator'
  from public.account_role_history where user_id=auth.uid() and role_name='admin'), 'SQL grant is attributed');
select public.admin_save_purchase_promo(null,'QA_ROLE20',20);
do $$begin
  perform public.admin_set_speaker_account('5a1c0000-0000-4000-8000-000000000004','roles-qa-buyer@example.invalid',' ');
  raise exception 'A reasonless role change passed';
exception when raise_exception then
  if sqlerrm not like 'Укажи причину%' then raise; end if;
end$$;
select public.admin_set_speaker_account('5a1c0000-0000-4000-8000-000000000004','roles-qa-buyer@example.invalid','First assignment');
select public.admin_set_speaker_account('5a1c0000-0000-4000-8000-000000000004','roles-qa-buyer@example.invalid','Repeated save');
select public.admin_set_speaker_account('5a1c0000-0000-4000-8000-000000000004','roles-qa-other@example.invalid','Reassignment');
select public.admin_set_speaker_account('5a1c0000-0000-4000-8000-000000000004',null,'Speaker left');
select pg_temp.check_roles_and_selection(
  (select count(*)=4 and count(*) filter (where reason='Reassignment')=2
    and bool_and(actor_id=auth.uid() and actor_label='roles-qa-admin@example.invalid')
    from public.account_role_history where speaker_id='5a1c0000-0000-4000-8000-000000000004'),
  'Reassignment records a revoke and a grant and unchanged saves are ignored');

select set_config('request.jwt.claim.sub','5a1c0000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"5a1c0000-0000-4000-8000-000000000002","aal":"aal1"}',true);
select pg_temp.check_roles_and_selection(not exists(select 1 from public.account_role_history),
  'A user cannot read role history about their own account');
select set_config('lesichi_test.single_price',(select price_byn::text from public.packages where code='single'),true);
select public.create_order_for_session('single',current_setting('lesichi_test.single_price')::numeric,1,
 '5a1c0000-0000-4000-8000-000000000008','5a1c0000-0000-4000-8000-000000000005',null,null,null);
select public.create_order_for_session('single',current_setting('lesichi_test.single_price')::numeric,1,
 '5a1c0000-0000-4000-8000-000000000008','5a1c0000-0000-4000-8000-000000000006',null,null,null);
select pg_temp.check_roles_and_selection((select status='pending' and
  requested_session_id='5a1c0000-0000-4000-8000-000000000005'
  from public.payments where id='5a1c0000-0000-4000-8000-000000000008'), 'Order retry preserves the selected meeting');
select pg_temp.check_roles_and_selection(not exists(select 1 from public.bookings where user_id=auth.uid()),
  'Checkout does not create a booking');
select public.create_order_for_session('single',current_setting('lesichi_test.single_price')::numeric,1,
 '5a1c0000-0000-4000-8000-000000000009','5a1c0000-0000-4000-8000-000000000007',null,null,null);
select pg_temp.check_roles_and_selection((select requested_session_id is null
  from public.payments where id='5a1c0000-0000-4000-8000-000000000009'), 'Draft meeting is not attached to an order');
select public.create_order_for_session('single',current_setting('lesichi_test.single_price')::numeric,1,
 '5a1c0000-0000-4000-8000-000000000010','5a1c0000-0000-4000-8000-000000000005',
 'QA_ROLE20',20,round(current_setting('lesichi_test.single_price')::numeric * 0.8,2));
select pg_temp.check_roles_and_selection((select promo_code='QA_ROLE20' and
  requested_session_id='5a1c0000-0000-4000-8000-000000000005'
  from public.payments where id='5a1c0000-0000-4000-8000-000000000010'), 'A discounted order also preserves the meeting');

select set_config('request.jwt.claim.sub','5a1c0000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"5a1c0000-0000-4000-8000-000000000003","aal":"aal1"}',true);
select pg_temp.check_roles_and_selection(not exists(select 1 from public.payments
  where id='5a1c0000-0000-4000-8000-000000000008'), 'Another participant cannot see the order preference');
select set_config('request.jwt.claim.sub','5a1c0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"5a1c0000-0000-4000-8000-000000000001","aal":"aal2"}',true);
select public.admin_change_payment_status('5a1c0000-0000-4000-8000-000000000008','pending','paid',false,'QA payment');
select set_config('request.jwt.claim.sub','5a1c0000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"5a1c0000-0000-4000-8000-000000000002","aal":"aal1"}',true);
select public.book_session((select requested_session_id from public.payments where id='5a1c0000-0000-4000-8000-000000000008'));
select pg_temp.check_roles_and_selection((select count(*)=1 from public.bookings
  where session_id='5a1c0000-0000-4000-8000-000000000005' and status='booked'), 'Payment funds an explicit booking');
reset role;
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{}',true);
select set_config('lesichi.role_change_reason','End of QA shift',true);
delete from public.admin_users where user_id='5a1c0000-0000-4000-8000-000000000001';
select pg_temp.check_roles_and_selection(exists(select 1 from public.account_role_history
  where user_id='5a1c0000-0000-4000-8000-000000000001' and role_name='admin'
    and operation='revoke' and actor_id is null and reason='End of QA shift'), 'SQL revoke is attributed');
select 'role history and order selection checks passed' as result;
rollback;
