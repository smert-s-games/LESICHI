begin;

create function pg_temp.check_finance(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Session finance: %', step; end if;
end;
$$;

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('9f2b0000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  'session-finance-qa-'||n||'@example.invalid',now(),'{}'
from generate_series(1,6) n;
insert into public.admin_users(user_id) values ('9f2b0000-0000-4000-8000-000000000001');
insert into public.packages(code,title,sessions_count,price_byn,is_active)
values ('session_finance_qa','Session Finance QA',4,100,true);
insert into public.sessions(id,title,starts_at,status,max_participants)
values ('9f2b0000-0000-4000-8000-000000000020','Session Finance QA',now()+interval '1 day','open',4),
       ('9f2b0000-0000-4000-8000-000000000021','Session Finance QA · future',now()+interval '1 day','open',4),
       ('9f2b0000-0000-4000-8000-000000000022','Session Finance QA · cancelled',now()+interval '1 day','open',4);
insert into lesichi_internal.purchase_promos(id,code,discount_percent)
values ('9f2b0000-0000-4000-8000-000000000030','QA_FINANCE_10',10);
insert into public.payments(id,user_id,package_id,sessions_count,amount_byn,
  list_price_byn,status,promo_id,promo_code,promo_discount_percent)
select seed.id::uuid,seed.user_id::uuid,p.id,seed.seats,seed.amount,
  seed.list_price,seed.status,promo.id,promo.code,promo.discount_percent
from public.packages p
cross join (values
 ('9f2b0000-0000-4000-8000-000000000011','9f2b0000-0000-4000-8000-000000000002',4,89.99,99.99,'paid'),
 ('9f2b0000-0000-4000-8000-000000000012','9f2b0000-0000-4000-8000-000000000003',1,9.99,null,'paid'),
 ('9f2b0000-0000-4000-8000-000000000013','9f2b0000-0000-4000-8000-000000000004',4,50,null,'refunded')
) seed(id,user_id,seats,amount,list_price,status)
left join lesichi_internal.purchase_promos promo on seed.list_price is not null
  and promo.id='9f2b0000-0000-4000-8000-000000000030'
where p.code='session_finance_qa';

insert into public.user_packages(user_id,package_id,sessions_total,sessions_left,payment_id)
select user_id,package_id,sessions_count,0,id from public.payments
where id in ('9f2b0000-0000-4000-8000-000000000011','9f2b0000-0000-4000-8000-000000000012',
             '9f2b0000-0000-4000-8000-000000000013');
insert into public.user_packages(user_id,sessions_total,sessions_left,source)
values ('9f2b0000-0000-4000-8000-000000000005',1,0,'welcome'),
       ('9f2b0000-0000-4000-8000-000000000006',1,0,'purchase');
insert into public.bookings(session_id,user_id,user_package_id,status)
select '9f2b0000-0000-4000-8000-000000000020',u.user_id,u.id,
  case when u.user_id='9f2b0000-0000-4000-8000-000000000003' then 'booked' else 'attended' end
from public.user_packages u where u.user_id in (
  '9f2b0000-0000-4000-8000-000000000002','9f2b0000-0000-4000-8000-000000000003','9f2b0000-0000-4000-8000-000000000004',
  '9f2b0000-0000-4000-8000-000000000005','9f2b0000-0000-4000-8000-000000000006'
) and (u.payment_id is not null or u.source in ('welcome','purchase') and u.sessions_left=0);
insert into public.bookings(session_id,user_id,user_package_id,status)
select session.id,p.user_id,p.id,'booked'
from public.user_packages p cross join (values
  ('9f2b0000-0000-4000-8000-000000000021'::uuid),('9f2b0000-0000-4000-8000-000000000022'::uuid)
) session(id)
where p.payment_id='9f2b0000-0000-4000-8000-000000000012';

update public.sessions set status='done',starts_at=now()-interval '3 days'
where id='9f2b0000-0000-4000-8000-000000000020';
update public.sessions set status='cancelled',starts_at=now()-interval '5 days'
where id='9f2b0000-0000-4000-8000-000000000022';

update lesichi_internal.admin_security_settings set require_mfa=true;
set local role authenticated;
select set_config('request.jwt.claim.sub','9f2b0000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"9f2b0000-0000-4000-8000-000000000002","aal":"aal2"}',true);
do $$begin
  perform public.admin_session_finance('9f2b0000-0000-4000-8000-000000000020');
  raise exception 'Member accessed revenue';
exception when insufficient_privilege then null;
end$$;

select set_config('request.jwt.claim.sub','9f2b0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"9f2b0000-0000-4000-8000-000000000001","aal":"aal1"}',true);
do $$begin
  perform public.admin_save_session_expenses('9f2b0000-0000-4000-8000-000000000020',0,40,1.25,8.75);
  raise exception 'Low assurance changed expenses';
exception when insufficient_privilege then null;
end$$;

select set_config('request.jwt.claims','{"sub":"9f2b0000-0000-4000-8000-000000000001","aal":"aal2"}',true);
select pg_temp.check_finance(public.admin_session_finance('9f2b0000-0000-4000-8000-000000000020') @>
  '{"state":"ended","revenue_byn":32.49,"margin_byn":null,"total_expenses_byn":null,"revision":0,"discount_byn":2.50,
    "paid_seats":2,"credit_seats":1,"refunded_seats":1,"refunded_byn":12.50,"unverified_seats":1,"unmarked_seats":1}',
  'Revenue uses purchase prices and marks unpaid, refunded and unverified seats separately');
select pg_temp.check_finance(public.admin_session_finance('9f2b0000-0000-4000-8000-000000000021') @>
  '{"state":"planned","paid_seats":0,"credit_seats":1,"revenue_byn":0}',
  'An additional booking cannot recognise the same payment twice');
select pg_temp.check_finance(public.admin_save_session_expenses('9f2b0000-0000-4000-8000-000000000022',0,20,0,0) @>
  '{"state":"cancelled","paid_seats":0,"revenue_byn":0,"margin_byn":-20}',
  'A cancelled meeting only recognises expenses');
select pg_temp.check_finance(public.admin_save_session_expenses('9f2b0000-0000-4000-8000-000000000020',0,40,null,8.75) @>
  '{"revision":1,"speaker_byn":40,"total_expenses_byn":null,"tariffs":[{"title":"Session Finance QA","break_even_seats":null}]}',
  'Partial expense data must not produce a margin or a threshold');
select pg_temp.check_finance(public.admin_save_session_expenses('9f2b0000-0000-4000-8000-000000000020',1,40,1.25,8.76) @>
  '{"revision":2,"total_expenses_byn":50.01,"margin_byn":-17.52,"tariffs":[{"title":"Session Finance QA","seat_price_byn":25,"break_even_seats":3}]}',
  'Threshold rounds up and margin subtracts actual costs');
do $$begin
  perform public.admin_save_session_expenses('9f2b0000-0000-4000-8000-000000000020',1,0,0,0);
  raise exception 'Stale data overwrote expenses';
exception when serialization_failure then null;
end$$;
do $$begin
  perform public.admin_save_session_expenses('9f2b0000-0000-4000-8000-000000000020',2,1.003,0,0);
  raise exception 'Fractional kopecks silently rounded';
exception when invalid_parameter_value then null;
end$$;
select pg_temp.check_finance(
  not has_function_privilege('anon','public.admin_session_finance(uuid)','execute')
  and not has_table_privilege('authenticated','lesichi_internal.session_expenses','select'),
  'Expenses are private and accessed through staff-only operations');
reset role;

select 'session finance checks passed' as result;
rollback;
