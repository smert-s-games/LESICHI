begin;

create function pg_temp.check_achievement(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Achievement progress: %', step; end if;
end;
$$;

select pg_temp.check_achievement(
  not has_function_privilege('anon','public.community_achievements(text)','execute'),
  'Guest cannot read the achievement catalogue for any account');

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('88d476d1-bcd1-496a-9211-'||lpad(n::text,12,'0'))::uuid,
  'badges-'||n||'@example.invalid',now(),'{}'
from generate_series(1,3) n;

insert into lesichi_internal.community_profiles(user_id,username,display_name,bio,level) values
 ('88d476d1-bcd1-496a-9211-000000000001','badge_demo','Badge demo','A short bio','B2'),
 ('88d476d1-bcd1-496a-9211-000000000002','badge_friend','Badge friend','',''),
 ('88d476d1-bcd1-496a-9211-000000000003','badge_pending','Badge pending','','');
insert into lesichi_internal.community_friendships(member_a,member_b,requested_by,accepted_at) values
 ('88d476d1-bcd1-496a-9211-000000000001','88d476d1-bcd1-496a-9211-000000000002',
  '88d476d1-bcd1-496a-9211-000000000001',now()),
 ('88d476d1-bcd1-496a-9211-000000000001','88d476d1-bcd1-496a-9211-000000000003',
  '88d476d1-bcd1-496a-9211-000000000003',null);
insert into storage.objects(bucket_id,name,owner_id)
values ('community-avatars','88d476d1-bcd1-496a-9211-000000000001/avatar.webp','88d476d1-bcd1-496a-9211-000000000001');
insert into public.speakers(id,name) values
 ('88d476d1-bcd1-496a-9211-000000000011','First test speaker'),
 ('88d476d1-bcd1-496a-9211-000000000012','Second test speaker');
insert into public.sessions(id,title,starts_at,status,speaker_id)
select ('88d476d1-bcd1-496a-9211-'||lpad(n::text,12,'0'))::uuid,'Badge session '||n,day,'done',
  ('88d476d1-bcd1-496a-9211-'||lpad(speaker::text,12,'0'))::uuid
from (values (21,'2025-01-06 17:00+00'::timestamptz,11),(22,'2025-01-07 17:00+00',11),
  (23,'2025-01-20 17:00+00',12),(24,'2025-02-10 17:00+00',12),
  (25,'2025-02-17 17:00+00',12),(26,'2025-03-10 17:00+00',12)) sessions(n,day,speaker);
insert into public.bookings(session_id,user_id,status)
select id,'88d476d1-bcd1-496a-9211-000000000001',
  case when title='Badge session 25' then 'no_show' when title='Badge session 26' then 'cancelled' else 'attended' end
from public.sessions where id::text like '88d476d1-bcd1-496a-9211-00000000002%';

set local role authenticated;
select set_config('request.jwt.claim.sub','88d476d1-bcd1-496a-9211-000000000001',true);
with result as (select public.community_achievements(null) as data),
badges as (select jsonb_object_agg(b->>'code',b) as data from result,jsonb_array_elements(result.data->'badges') b)
select pg_temp.check_achievement(
  (select data->>'total'='20' and jsonb_array_length(data->'badges')=20 from result)
  and data#>>'{profile_ready,current}'='1' and data#>>'{profile_ready,target}'='2'
  and data#>>'{avatar_added,earned}'='true' and data#>>'{five_visits,current}'='4'
  and data#>>'{two_speakers,earned}'='true' and data#>>'{four_speakers,current}'='2'
  and data#>>'{three_weeks,earned}'='true' and data#>>'{three_months,current}'='2'
  and data#>>'{first_friend,earned}'='true' and data#>>'{three_friends,current}'='1',
  'Owner sees every target and progress from profile fields, verified attendance, distinct dates, speakers and accepted friendships')
from badges;

select set_config('request.jwt.claim.sub','88d476d1-bcd1-496a-9211-000000000002',true);
select pg_temp.check_achievement(public.community_achievements('badge_demo') is null,
  'Other participants cannot see achievements of a closed account');
select set_config('request.jwt.claim.sub','88d476d1-bcd1-496a-9211-000000000001',true);
select public.save_community_profile('badge_demo','Badge demo','A short bio','Learn more','B2',array['books'],true);
select set_config('request.jwt.claim.sub','88d476d1-bcd1-496a-9211-000000000002',true);
with result as (select public.community_achievements('badge_demo') as data)
select pg_temp.check_achievement(data->>'total'='20'
  and (data->>'earned')::int=jsonb_array_length(data->'badges')
  and exists(select from jsonb_array_elements(data->'badges') badge where badge->>'code'='profile_ready')
  and not exists(select from jsonb_array_elements(data->'badges') badge
    where badge->>'current' is not null or badge->>'earned'<>'true'),
  'Visitors of an open account see only awarded badges and the catalogue size')
from result;

select set_config('request.jwt.claim.sub','88d476d1-bcd1-496a-9211-000000000003',true);
select pg_temp.check_achievement(public.community_achievements(null)->>'earned'='0',
  'An empty profile with a pending friendship starts at zero');
rollback;

select 'Achievement progress checks passed' as result;
