begin;

create function pg_temp.check_profile(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Profile: %', step; end if;
end;
$$;

select pg_temp.check_profile(not has_function_privilege('anon','public.community_profile(text,uuid)','execute')
  and not has_table_privilege('authenticated','lesichi_internal.community_profiles','select'),
  'Profile rows stay private and guest RPC is disabled');
select pg_temp.check_profile((select not public and file_size_limit = 524288
  from storage.buckets where id = 'community-avatars'), 'Avatar bucket is private and size is limited');

insert into auth.users (id,email,email_confirmed_at,raw_user_meta_data) values
 ('64c6e99f-7251-4d15-9b56-000000000001','profile-test-owner@example.invalid',now(),'{"is_admin":true}'),
 ('64c6e99f-7251-4d15-9b56-000000000002','profile-test-speaker@example.invalid',now(),'{}'),
 ('64c6e99f-7251-4d15-9b56-000000000003','profile-test-admin@example.invalid',now(),'{}');
insert into public.admin_users (user_id) values ('64c6e99f-7251-4d15-9b56-000000000003');
insert into public.speakers (id,name) values ('64c6e99f-7251-4d15-9b56-000000000004','Profile test host');
insert into lesichi_internal.speaker_accounts (speaker_id,user_id) values
 ('64c6e99f-7251-4d15-9b56-000000000004','64c6e99f-7251-4d15-9b56-000000000002');
insert into public.sessions (id,title,starts_at,speaker_id)
values ('64c6e99f-7251-4d15-9b56-000000000005','Profile roster test',now()+interval '1 day','64c6e99f-7251-4d15-9b56-000000000004');
insert into public.bookings (session_id,user_id)
values ('64c6e99f-7251-4d15-9b56-000000000005','64c6e99f-7251-4d15-9b56-000000000001');
insert into storage.objects (bucket_id,name)
values ('community-avatars','64c6e99f-7251-4d15-9b56-000000000001/avatar.webp');

set local role authenticated;
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000001',true);
select pg_temp.check_profile(public.community_profile(null,null)->>'username' is null, 'Existing account receives empty owner profile');
select pg_temp.check_profile(public.community_profile(null,null)->>'is_admin'='false',
  'Profile metadata cannot grant an administrator badge');
select pg_temp.check_profile(public.save_community_profile('QA_Club_Profile','Test name','About me','Travel','B1',array['travel','movies'],null)->>'username'
  = 'qa_club_profile', 'Profile save returns normalized username');
select set_config('storage.operation','object.upload',true);
select pg_temp.check_profile((select count(*)=1 from storage.objects where bucket_id='community-avatars'),
  'Owner can upsert their avatar');
select set_config('storage.operation','object.get_authenticated_info',true);
select pg_temp.check_profile(exists(select 1 from storage.objects where bucket_id='community-avatars' and name like '64c6e99f%'),
  'Owner can read metadata for a private avatar');
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000002',true);
select set_config('storage.operation','object.get_authenticated',true);
select pg_temp.check_profile(public.community_profile('qa_club_profile',null) is null
  and not exists(select 1 from storage.objects where bucket_id='community-avatars' and name like '64c6e99f%')
  and (select username is null from public.speaker_community_roster('64c6e99f-7251-4d15-9b56-000000000005',0)),
  'Private defaults hide the card, avatar and roster link');
select set_config('storage.operation','object.get_authenticated_info',true);
select pg_temp.check_profile(not exists(select 1 from storage.objects where bucket_id='community-avatars' and name like '64c6e99f%'),
  'Other participants cannot read private avatar metadata');
select pg_temp.check_profile((public.community_profile(null,null)->>'is_speaker')::boolean, 'Speaker badge comes from account role');
do $$
begin
  begin
    perform public.save_community_profile('QA_CLUB_PROFILE','Different name','','','',null,false);
    raise exception 'Duplicate username accepted';
  exception when unique_violation then null;
  end;
  begin
    perform public.admin_hide_community_profile('64c6e99f-7251-4d15-9b56-000000000001',true);
    raise exception 'Ordinary account moderated a profile';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000001',true);
select public.save_community_profile('qa_club_profile','Test name','About me','Travel','B1',array['travel'],true);
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000002',true);
select pg_temp.check_profile(public.community_profile('QA_CLUB_PROFILE',null)->>'display_name' = 'Test name'
  and not (public.community_profile('QA_CLUB_PROFILE',null) ?| array['email','telegram','bookings','notes'])
  and (select username = 'qa_club_profile' from public.speaker_community_roster('64c6e99f-7251-4d15-9b56-000000000005',0)),
  'Club view returns display fields and enables roster links');
select set_config('storage.operation','object.get_authenticated',true);
select pg_temp.check_profile(not exists(select 1 from storage.objects where bucket_id='community-avatars' and name like '64c6e99f%'),
  'Club viewers cannot read avatar bytes through the Storage CDN');
select set_config('storage.operation','object.get_authenticated_info',true);
select pg_temp.check_profile(not exists(select 1 from storage.objects where bucket_id='community-avatars' and name like '64c6e99f%')
  and public.community_profile('qa_club_profile',null)->>'avatar' = '64c6e99f-7251-4d15-9b56-000000000001/avatar.webp',
  'The profile RPC authorizes the avatar path without granting direct CDN access');
select set_config('storage.operation','object.list',true);
select pg_temp.check_profile(not exists(select 1 from storage.objects where bucket_id='community-avatars' and name like '64c6e99f%'),
  'Viewers cannot list avatar files');
select set_config('storage.operation','object.sign',true);
select pg_temp.check_profile(not exists(select 1 from storage.objects where bucket_id='community-avatars' and name like '64c6e99f%'),
  'Viewers cannot create signed links');

select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000003',true);
select pg_temp.check_profile(public.community_profile(null,'64c6e99f-7251-4d15-9b56-000000000001')->>'username' = 'qa_club_profile',
  'Admin can open the card from CRM');
select pg_temp.check_profile(public.community_profile(null,null)->>'is_admin'='true'
  and public.community_profile(null,'64c6e99f-7251-4d15-9b56-000000000001')->>'is_admin'='false',
  'Administrator badge belongs to the account displayed');
select public.save_community_profile('qa_club_admin','Club admin','','','',null,false);
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000002',true);
select pg_temp.check_profile(public.community_profile('qa_club_admin',null) is null,
  'Administrator role stays private with the rest of the closed profile');
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000003',true);
select public.save_community_profile('qa_club_admin','Club admin','','','',null,true);
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000002',true);
select pg_temp.check_profile(public.community_profile('qa_club_admin',null)->>'is_admin'='true',
  'Visitors of an open profile see the real administrator badge');
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000003',true);
select public.admin_hide_community_profile('64c6e99f-7251-4d15-9b56-000000000001',true);
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000001',true);
select public.save_community_profile('qa_club_profile','Edited while hidden','','','C1',null,true);
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000002',true);
select set_config('storage.operation','object.get_authenticated',true);
select pg_temp.check_profile(public.community_profile('qa_club_profile',null) is null
  and not exists(select 1 from storage.objects where bucket_id='community-avatars' and name like '64c6e99f%')
  and (select username is null from public.speaker_community_roster('64c6e99f-7251-4d15-9b56-000000000005',0)),
  'Moderation removes direct access, photos and roster links even after the owner edits');
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000003',true);
select public.admin_hide_community_profile('64c6e99f-7251-4d15-9b56-000000000001',false);
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000001',true);
select public.save_community_profile('qa_club_profile','Personal again','','','C1',null,false);
select set_config('request.jwt.claim.sub','64c6e99f-7251-4d15-9b56-000000000002',true);
select pg_temp.check_profile(public.community_profile('qa_club_profile',null) is null
  and not exists(select 1 from storage.objects where bucket_id='community-avatars' and name like '64c6e99f%')
  and (select username is null from public.speaker_community_roster('64c6e99f-7251-4d15-9b56-000000000005',0)),
  'Owner can close the profile again');
rollback;

select 'Community profile checks passed' as result;
