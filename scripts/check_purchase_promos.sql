begin;
create function pg_temp.check_promo(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Purchase promo: %', step; end if;
end;
$$;
select pg_temp.check_promo(
  not has_function_privilege('anon','public.promo_order_quote(text,text)','execute')
  and not has_table_privilege('authenticated','lesichi_internal.purchase_promos','select'),'promo validity and list require authorization');

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('3a07e5cd-c2f1-452b-b898-'||lpad((300+n)::text,12,'0'))::uuid,
  'purchase-promo-test-'||n||'@example.invalid',now(),jsonb_build_object('full_name','Promo check '||n)
from generate_series(1,3) n;
insert into public.admin_users(user_id) values ('3a07e5cd-c2f1-452b-b898-000000000301');
insert into public.packages(code,title,sessions_count,price_byn,is_active)
values ('promo_test_pack','Test package',4,99.99,true), ('promo_test_penny','Rounding test',1,0.01,true);
set local role authenticated;
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000301',true);
select public.admin_save_purchase_promo(null,' P_TEST20 ',20);
select public.admin_save_purchase_promo(null,'P_TEST99',99);
do $$ begin
  perform public.admin_save_purchase_promo(null,'P_TESTFREE',100);
  raise exception '100 percent discount was accepted';
exception when check_violation then null;
end; $$;
select set_config('lesichi_test.promo',(select item->>'id' from jsonb_array_elements(public.admin_list_purchase_promos()) item where item->>'code'='P_TEST20'),true);
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000302',true);
do $$ begin
  perform public.admin_save_purchase_promo(null,'P_UNAUTHORIZED',20);
  raise exception 'Member created a promo';
exception when insufficient_privilege then null;
end; $$;
select pg_temp.check_promo(public.promo_order_quote('promo_test_pack',' p_test20 ') @> '{"price":99.99,"total":79.99,"sessions":4,"percent":20}',
  'case insensitive server quote rounds to cents');
do $$ begin
  perform public.promo_order_quote('promo_test_penny','P_TEST99');
  raise exception 'Rounded zero order was quoted';
exception when raise_exception then
  if sqlerrm<>'invalid promo' then raise; end if;
end; $$;
do $$ begin
  perform public.create_promo_order('promo_test_pack','P_TEST20',99.99,4,20,0,'3a07e5cd-c2f1-452b-b898-000000000311');
  raise exception 'Tampered quote accepted';
exception when raise_exception then
  if sqlerrm<>'offer changed' then raise; end if;
end; $$;
select public.create_promo_order('promo_test_pack','P_TEST20',99.99,4,20,79.99,'3a07e5cd-c2f1-452b-b898-000000000311');
select pg_temp.check_promo(public.create_promo_order('promo_test_pack','P_TEST20',99.99,4,20,79.99,'3a07e5cd-c2f1-452b-b898-000000000311') =
  '3a07e5cd-c2f1-452b-b898-000000000311','same request creates only one order');
do $$ begin
  perform public.promo_order_quote('promo_test_pack','P_TEST20');
  raise exception 'Promo used twice';
exception when raise_exception then
  if sqlerrm<>'promo used' then raise; end if;
end; $$;
select public.create_order('promo_test_pack',99.99,4,'3a07e5cd-c2f1-452b-b898-000000000312');
select pg_temp.check_promo((select count(*)=2 from public.payments where user_id=auth.uid() and
  ((amount_byn=79.99 and list_price_byn=99.99 and promo_discount_percent=20) or (amount_byn=99.99 and promo_id is null))),
  'normal order remains full price and discounted snapshot is stored');
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000301',true);
select public.admin_save_purchase_promo(current_setting('lesichi_test.promo')::uuid,'P_TEST20',30);
select public.admin_change_payment_status('3a07e5cd-c2f1-452b-b898-000000000311','pending','failed',false,'Test status change');
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000302',true);
select pg_temp.check_promo(public.promo_order_quote('promo_test_pack','P_TEST20') @> '{"total":69.99,"percent":30}',
  'an unpaid failed attempt releases discount and future purchases get edited percent');
select public.create_promo_order('promo_test_pack','P_TEST20',99.99,4,30,69.99,'3a07e5cd-c2f1-452b-b898-000000000313');
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000301',true);
select public.admin_change_payment_status('3a07e5cd-c2f1-452b-b898-000000000313','pending','paid',false,'Test status change');
select pg_temp.check_promo((select sessions_total=4 from public.user_packages where payment_id='3a07e5cd-c2f1-452b-b898-000000000313'),
  'discount leaves meeting credits unchanged');
select public.admin_change_payment_status('3a07e5cd-c2f1-452b-b898-000000000313','paid','refunded',false,'Test status change');
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000302',true);
do $$ begin
  perform public.promo_order_quote('promo_test_pack','P_TEST20');
  raise exception 'Paid promo reused after refund';
exception when raise_exception then
  if sqlerrm<>'promo used' then raise; end if;
end; $$;
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000303',true);
select pg_temp.check_promo(public.promo_order_quote('promo_test_pack','P_TEST20') @> '{"total":69.99}', 'another member can use same code');
reset role;
select 'purchase promo checks passed' as result;
rollback;
