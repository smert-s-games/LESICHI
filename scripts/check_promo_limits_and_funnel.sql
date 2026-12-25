begin;
create function pg_temp.check_campaign(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Campaign: %', step; end if;
end;
$$;

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('9f2a0000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  'campaign-qa-'||n||'@example.invalid',now(),'{}'
from generate_series(1,5) n;
insert into public.admin_users(user_id) values ('9f2a0000-0000-4000-8000-000000000001');
insert into public.packages(code,title,sessions_count,price_byn,is_active)
values ('campaign_qa','Campaign QA',4,50,true);

set local role authenticated;
select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000001","aal":"aal2"}',true);
select public.admin_save_purchase_promo(null,'QA_CAMPAIGN',20,(now() at time zone 'Europe/Minsk')::date,1);
select public.admin_save_purchase_promo(null,'QA_EXPIRED',20,(now() at time zone 'Europe/Minsk')::date - 1,null);
select set_config('lesichi_test.campaign_id',(select item->>'id' from jsonb_array_elements(public.admin_list_purchase_promos()) item
  where item->>'code'='QA_CAMPAIGN'),true);

select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000002","aal":"aal1"}',true);
do $$begin
  perform public.admin_customer_funnel(30);
  raise exception 'A member accessed the funnel';
exception when insufficient_privilege then null;
end$$;
do $$begin
  perform public.admin_save_acquisition_spend((now() at time zone 'Europe/Minsk')::date,'qa-funnel',91);
  raise exception 'A member wrote acquisition spend';
exception when insufficient_privilege then null;
end$$;
do $$begin
  perform public.promo_order_quote('campaign_qa','QA_EXPIRED');
  raise exception 'Expired code was quoted';
exception when raise_exception then
  if sqlerrm<>'promo expired' then raise; end if;
end$$;
select public.create_checkout_order('campaign_qa',50,4,'9f2a0000-0000-4000-8000-000000000011',
  null,'QA_CAMPAIGN',20,40,' QA-Funnel ');
select pg_temp.check_campaign((select acquisition_source='qa-funnel' from public.payments
  where id='9f2a0000-0000-4000-8000-000000000011'), 'Order saves normalized campaign attribution');

select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000003","aal":"aal1"}',true);
do $$begin
  perform public.create_promo_order('campaign_qa','QA_CAMPAIGN',50,4,20,40,'9f2a0000-0000-4000-8000-000000000012');
  raise exception 'A second order took the occupied slot';
exception when raise_exception then
  if sqlerrm<>'promo exhausted' then raise; end if;
end$$;

select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000001","aal":"aal2"}',true);
select pg_temp.check_campaign((select item->>'uses'='1' from jsonb_array_elements(public.admin_list_purchase_promos()) item
  where item->>'code'='QA_CAMPAIGN'), 'Admin sees a pending reservation in usage');
select public.admin_change_payment_status('9f2a0000-0000-4000-8000-000000000011','pending','failed',false,'QA unpaid');

select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000003","aal":"aal1"}',true);
select public.create_promo_order('campaign_qa','QA_CAMPAIGN',50,4,20,40,'9f2a0000-0000-4000-8000-000000000012');

select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000001","aal":"aal2"}',true);
do $$begin
  perform public.admin_change_payment_status('9f2a0000-0000-4000-8000-000000000011','failed','paid',true,'QA error');
  raise exception 'Failed order was reactivated above quota';
exception when raise_exception then
  if sqlerrm<>'Лимит применений промокода исчерпан' then raise; end if;
end$$;
select public.admin_save_purchase_promo(current_setting('lesichi_test.campaign_id')::uuid,'QA_CAMPAIGN',20,
  (now() at time zone 'Europe/Minsk')::date-1,1);
select public.admin_change_payment_status('9f2a0000-0000-4000-8000-000000000012','pending','paid',false,'QA paid after expiry');
select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000003","aal":"aal1"}',true);
select pg_temp.check_campaign(
  public.create_promo_order('campaign_qa','QA_CAMPAIGN',50,4,20,40,'9f2a0000-0000-4000-8000-000000000012')
  ='9f2a0000-0000-4000-8000-000000000012', 'Retry returns original order even after expiry');

reset role;
-- QA orders with preserved dates establish a complete funnel and exclude older repeat customers.
insert into public.payments(id,user_id,package_id,amount_byn,status,created_at,paid_at,acquisition_source)
select d.id::uuid,d.uid::uuid,p.id,d.amount,d.status,now()-d.created_ago,now()-d.paid_ago,d.source
from public.packages p
cross join (values
 ('9f2a0000-0000-4000-8000-000000000013','9f2a0000-0000-4000-8000-000000000004',50,'paid',interval '5 days',interval '4 days','qa-funnel'),
 ('9f2a0000-0000-4000-8000-000000000014','9f2a0000-0000-4000-8000-000000000004',50,'paid',interval '1 day',interval '1 day',null),
 ('9f2a0000-0000-4000-8000-000000000015','9f2a0000-0000-4000-8000-000000000005',50,'paid',interval '100 days',interval '99 days','qa-funnel'),
 ('9f2a0000-0000-4000-8000-000000000016','9f2a0000-0000-4000-8000-000000000005',50,'paid',interval '1 day',interval '1 day',null)
) d(id,uid,amount,status,created_ago,paid_ago,source) where p.code='campaign_qa';
insert into public.sessions(id,title,starts_at,status)
values ('9f2a0000-0000-4000-8000-000000000020','Campaign QA visit',now()-interval '2 days','done');
insert into public.user_packages(user_id,package_id,sessions_total,sessions_left,payment_id)
select p.user_id,p.package_id,4,3,p.id from public.payments p where p.id='9f2a0000-0000-4000-8000-000000000013';
insert into public.bookings(session_id,user_id,user_package_id,status,created_at)
select '9f2a0000-0000-4000-8000-000000000020',u.user_id,u.id,'attended',now()-interval '3 days'
from public.user_packages u where payment_id='9f2a0000-0000-4000-8000-000000000013';

set local role authenticated;
select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000001","aal":"aal2"}',true);
select public.admin_save_acquisition_spend((now() at time zone 'Europe/Minsk')::date,' QA-Funnel ',100);
select public.admin_save_acquisition_spend((now() at time zone 'Europe/Minsk')::date,'qa-funnel',23.49);
select public.admin_save_acquisition_spend((now() at time zone 'Europe/Minsk')::date-1,'qa-funnel',1.50);
select public.admin_save_acquisition_spend((now() at time zone 'Europe/Minsk')::date-30,'qa-funnel',200);
select public.admin_save_acquisition_spend((now() at time zone 'Europe/Minsk')::date,'qa-spend-only',50);
select pg_temp.check_campaign((select item @> '{"ordered":2,"paid":1,"booked":1,"attended":1,"bought_again_after_visit":1,"repeat_buyers":1,"seconds_to_first_payment":86400,"spend_byn":24.99,"acquisition_cost_byn":24.99}'
  from jsonb_array_elements(public.admin_customer_funnel(30)->'sources') item where item->>'source'='utm:qa-funnel'),
  'First-order cohort follows conversion and excludes customers first seen outside the period');
select pg_temp.check_campaign((select item @> '{"ordered":0,"paid":0,"spend_byn":50,"acquisition_cost_byn":null}'
  from jsonb_array_elements(public.admin_customer_funnel(30)->'sources') item where item->>'source'='utm:qa-spend-only'),
  'Report keeps spend for a source without paying clients without reporting a zero acquisition cost');
select pg_temp.check_campaign(not has_function_privilege('anon','public.admin_customer_funnel(integer)','execute'),
  'Anonymous roles cannot read the report');
reset role;
select 'promo limits and customer funnel checks passed' as result;
rollback;

-- Check reports and RLS again with isolated, temporary signup fixtures.
begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('9f2a0000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  'campaign-qa-'||n||'@example.invalid',now(),case when n=2 then '{"entry_page":"quiz"}'::jsonb else '{"entry_page":"other_private_data"}'::jsonb end
from generate_series(1,3) n;
insert into public.admin_users(user_id) values ('9f2a0000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000002","aal":"aal1"}',true);
do $$begin
  perform public.admin_delivery_health();
  raise exception 'Unexpected member access to delivery data';
exception when insufficient_privilege then null; end$$;
do $$begin
  perform public.admin_profile_conversion(7);
  raise exception 'Unexpected member access to conversion data';
exception when insufficient_privilege then null; end$$;
do $$begin
 if (select count(*) from public.profiles)<>1 then raise exception 'Profile isolation changed'; end if;
end$$;
select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000001","aal":"aal2"}',true);
do $$declare report jsonb:=public.admin_profile_conversion(7);begin
 if not (public.admin_delivery_health() ?& array['failed','delayed'])
    or has_function_privilege('anon','public.admin_delivery_health()','execute')
    or report::text like '%other_private_data%'
    or not (report->'entries' @> '[{"page":"quiz"}]'::jsonb)
    or (report->>'profiles')::int <> (select sum((item->>'profiles')::int) from jsonb_array_elements(report->'entries') item)
 then raise exception 'Unexpected admin report'; end if;
end$$;
select 'ok' as result;
rollback;

-- Historical credits have no direct browser access. Keep staff actions behind MFA.
begin;
do $$begin
  if has_table_privilege('anon','public.welcome_claims','select,update,insert,delete')
    or has_table_privilege('authenticated','public.welcome_claims','select,update,insert,delete') then
    raise exception 'Direct access to historical ledger';
  end if;
end$$;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('9f2a0000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  'campaign-qa-'||n||'@example.invalid',now(),'{}'
from generate_series(1,2) n;
insert into public.admin_users(user_id) values ('9f2a0000-0000-4000-8000-000000000001');
insert into public.sessions(id,title,starts_at,status) values
('9f2a0000-0000-4000-8000-000000000010','Staff QA draft',now()+interval '10 days','draft');
set local role anon;
do $$begin
 if exists(select 1 from public.sessions where id='9f2a0000-0000-4000-8000-000000000010') then raise exception 'Draft exposed'; end if;
end$$;
reset role;
update lesichi_internal.admin_security_settings set require_mfa=true;
set local role authenticated;
select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000002","aal":"aal2"}',true);
do $$begin
 if exists(select 1 from public.sessions where id='9f2a0000-0000-4000-8000-000000000010') then raise exception 'Draft exposed'; end if;
end$$;
select set_config('request.jwt.claim.sub','9f2a0000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000001","aal":"aal1"}',true);
do $$begin
 if exists(select 1 from public.sessions where id='9f2a0000-0000-4000-8000-000000000010') then raise exception 'Draft exposed before MFA'; end if;
end$$;
select set_config('request.jwt.claims','{"sub":"9f2a0000-0000-4000-8000-000000000001","aal":"aal2"}',true);
do $$begin
 update public.sessions set title='Staff QA update' where id='9f2a0000-0000-4000-8000-000000000010';
 if not found then raise exception 'Staff update blocked'; end if;
end$$;
select 'ok' as result;
rollback;
