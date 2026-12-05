begin;

create function pg_temp.check_paid(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Paid sessions: %', step; end if;
end;
$$;

select pg_temp.check_paid(
  not has_function_privilege('anon','public.submit_lead(uuid,text,text,text,text,uuid,text)','execute')
  and not has_function_privilege('authenticated','public.submit_lead(uuid,text,text,text,text,uuid,text)','execute')
  and not has_table_privilege('anon','public.leads','insert'), 'Legacy lead writes are closed to browsers');

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
values ('7a1d0000-0000-4000-8000-000000000001','paid-sessions-qa@example.invalid',now(),'{}');
insert into public.sessions(id,title,starts_at)
values ('7a1d0000-0000-4000-8000-000000000002','Paid sessions QA',now()+interval '1 day');
insert into public.packages (code,title,sessions_count,price_byn,is_active)
values ('qa_archived_free','Archived zero price',1,0,false);

do $$begin
  update public.packages set is_active=true where code='qa_archived_free';
  raise exception 'A zero-price package was made active';
exception when check_violation then null;
end$$;
do $$begin
  insert into public.payments(user_id,package_id,amount_byn,status)
  select '7a1d0000-0000-4000-8000-000000000001',id,0,'pending' from public.packages where code='single';
  raise exception 'A zero-amount order was created';
exception when check_violation then null;
end$$;

set local role authenticated;
select set_config('request.jwt.claim.sub','7a1d0000-0000-4000-8000-000000000001',true);
select pg_temp.check_paid(not public.claim_welcome_session() and not public.claim_welcome_session(),
  'Cached profiles cannot claim a welcome credit');
select pg_temp.check_paid(not exists(select 1 from public.user_packages where user_id=auth.uid()),
  'New account starts without a package');
do $$begin
  perform public.book_session('7a1d0000-0000-4000-8000-000000000002');
  raise exception 'A booking without credit was accepted';
exception when raise_exception then
  if sqlerrm <> 'no sessions left' then raise; end if;
end$$;
select pg_temp.check_paid(public.create_order('single',15,1,'7a1d0000-0000-4000-8000-000000000003')
  = '7a1d0000-0000-4000-8000-000000000003', 'An ordinary one-session order still works');
reset role;
select 'paid sessions and legacy leads checks passed' as result;
rollback;
