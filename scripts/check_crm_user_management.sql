begin;

create function pg_temp.check_crm_user(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'CRM users: %', step; end if;
end;
$$;

select pg_temp.check_crm_user(
  not has_function_privilege('anon','public.admin_crm_user_list(text,text,text,text,text,uuid,integer)','execute')
  and not has_function_privilege('anon','public.admin_crm_delete_user(uuid,text)','execute'),
  'Guest cannot use CRM management');

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values
 ('a8c23310-222a-4888-8444-000000000001','crm-qa-admin@example.invalid',now(),'{}'),
 ('a8c23310-222a-4888-8444-000000000002','crm-qa-history@example.invalid',now(),'{}'),
 ('a8c23310-222a-4888-8444-000000000003','crm-qa-empty@example.invalid',now(),'{}'),
 ('a8c23310-222a-4888-8444-000000000004','crm-qa-speaker@example.invalid',now(),'{}');
insert into public.admin_users(user_id) values ('a8c23310-222a-4888-8444-000000000001');
insert into public.speakers(id,name) values ('a8c23310-222a-4888-8444-000000000005','CRM QA Speaker');
insert into lesichi_internal.speaker_accounts(speaker_id,user_id) values
 ('a8c23310-222a-4888-8444-000000000005','a8c23310-222a-4888-8444-000000000004');
update public.profiles set full_name='Иван Тестовый',telegram='@CrmQaTravel',level='intermediate'
where id='a8c23310-222a-4888-8444-000000000002';
insert into public.crm_clients(profile_id,stage) values ('a8c23310-222a-4888-8444-000000000002','contacted');
insert into lesichi_internal.community_profiles(user_id,username,display_name,visible_to_club)
values ('a8c23310-222a-4888-8444-000000000002','crm_qa_travel','Иван',true);
insert into public.sessions(id,title,starts_at) values
 ('a8c23310-222a-4888-8444-000000000006','CRM history',now()+interval '1 day');
insert into public.bookings(session_id,user_id) values
 ('a8c23310-222a-4888-8444-000000000006','a8c23310-222a-4888-8444-000000000002');

set local role authenticated;
select set_config('request.jwt.claim.sub','a8c23310-222a-4888-8444-000000000002',true);
do $$
begin
  begin
    perform * from public.admin_crm_user_list('', '', '', '', 'active', null, 0);
    raise exception 'Ordinary account read CRM';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_crm_archive_user('a8c23310-222a-4888-8444-000000000002',true);
    raise exception 'Ordinary account archived a user';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_crm_delete_user('a8c23310-222a-4888-8444-000000000003','crm-qa-empty@example.invalid');
    raise exception 'Ordinary account deleted a user';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub','a8c23310-222a-4888-8444-000000000001',true);
select pg_temp.check_crm_user((select count(*)=1 from public.admin_crm_user_list('иван тест','intermediate','contacted','member','active',null,0))
  and (select count(*)=1 from public.admin_crm_user_list('@crmqatravel','','','','active',null,0))
  and (select count(*)=1 from public.admin_crm_user_list('@crm_qa_travel','','','','active',null,0))
  and (select count(*)=1 from public.admin_crm_user_list('CRM-QA-SPEAKER','unknown','','speaker','active',null,0)),
  'Case-insensitive searching and combined filters use the full database');
select pg_temp.check_crm_user(not exists(select 1 from public.admin_crm_user_list('%_qa','','','','active',null,0))
  and not exists(select 1 from public.admin_crm_user_list('crm-qa','','','member','active',null,2)),
  'Search treats punctuation literally and results are paged');

select public.admin_crm_archive_user('a8c23310-222a-4888-8444-000000000002',true);
select pg_temp.check_crm_user(
  not exists(select 1 from public.admin_crm_user_list('CRM-QA-HISTORY','','','','active',null,0))
  and (select count(*)=1 from public.admin_crm_user_list('CRM-QA-HISTORY','','contacted','','archived',null,0))
  and (select item->>'archived_at' is not null and item->>'deletion_reason' is not null
    from public.admin_crm_user_list('unrelated','unknown','','admin','active','a8c23310-222a-4888-8444-000000000002',0) as item),
  'Archive keeps stage and history, and direct links still work');
select public.admin_crm_archive_user('a8c23310-222a-4888-8444-000000000002',false);
select pg_temp.check_crm_user(exists(select 1 from public.admin_crm_user_list('CRM-QA-HISTORY','','contacted','','active',null,0)),
  'Archive is reversible');

do $$
declare
  account record;
begin
  for account in select * from (values
    ('a8c23310-222a-4888-8444-000000000001'::uuid,'crm-qa-admin@example.invalid'),
    ('a8c23310-222a-4888-8444-000000000002'::uuid,'crm-qa-history@example.invalid'),
    ('a8c23310-222a-4888-8444-000000000004'::uuid,'crm-qa-speaker@example.invalid'),
    ('a8c23310-222a-4888-8444-000000000003'::uuid,'wrong@example.invalid')
  ) as checked(id,email) loop
    begin
      perform public.admin_crm_delete_user(account.id,account.email);
      raise exception 'Unexpected deletion';
    exception when raise_exception then
      if sqlerrm='Unexpected deletion' then raise; end if;
    end;
  end loop;
end;
$$;

select set_config('request.jwt.claim.sub','a8c23310-222a-4888-8444-000000000003',true);
insert into storage.objects(bucket_id,name,owner_id) values
 ('community-avatars','a8c23310-222a-4888-8444-000000000003/avatar.webp','a8c23310-222a-4888-8444-000000000003');
select set_config('request.jwt.claim.sub','a8c23310-222a-4888-8444-000000000001',true);
select pg_temp.check_crm_user((select item->>'deletion_reason' like '%файлы%'
  from public.admin_crm_user_list('','','','','all','a8c23310-222a-4888-8444-000000000003',0) as item),
  'Accounts that own files cannot be deleted');
select set_config('request.jwt.claim.sub','a8c23310-222a-4888-8444-000000000003',true);
select set_config('storage.operation','object.delete_many',true);
delete from storage.objects where name='a8c23310-222a-4888-8444-000000000003/avatar.webp';
select set_config('request.jwt.claim.sub','a8c23310-222a-4888-8444-000000000001',true);
select public.admin_crm_delete_user('a8c23310-222a-4888-8444-000000000003','CRM-QA-EMPTY@example.invalid');
select public.admin_crm_delete_user('a8c23310-222a-4888-8444-000000000003','CRM-QA-EMPTY@example.invalid');
select pg_temp.check_crm_user(not exists(select 1 from public.admin_crm_user_list('crm-qa-empty','','','','all',null,0)),
  'Confirmed deletion is idempotent and removes the account from CRM');
select set_config('request.jwt.claim.sub','a8c23310-222a-4888-8444-000000000003',true);
select pg_temp.check_crm_user(public.community_profile('crm_qa_travel',null) is null,
  'Deleted account cannot use a previously issued token to read profiles');
do $$
begin
  insert into storage.objects(bucket_id,name,owner_id) values
   ('community-avatars','a8c23310-222a-4888-8444-000000000003/avatar.webp','a8c23310-222a-4888-8444-000000000003');
  raise exception 'Deleted account uploaded an avatar';
exception when insufficient_privilege then null;
end;
$$;
reset role;
select pg_temp.check_crm_user(not exists(select 1 from auth.users where id='a8c23310-222a-4888-8444-000000000003')
  and exists(select 1 from public.bookings where user_id='a8c23310-222a-4888-8444-000000000002'),
  'Auth account was removed while booking history was preserved');
rollback;

select 'CRM user management checks passed' as result;
