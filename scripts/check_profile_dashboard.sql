begin;

create function pg_temp.check_dashboard(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Profile dashboard: %', step; end if;
end;
$$;
select pg_temp.check_dashboard(
  not has_function_privilege('anon','public.community_friend_activity(uuid[])','execute')
  and not has_table_privilege('authenticated','lesichi_internal.community_profile_extras','select'),
  'direct access and guest activity are denied');
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('3a07e5cd-c2f1-452b-b898-'||lpad(n::text,12,'0'))::uuid,
  'dashboard-check-'||n||'@example.invalid',now(),jsonb_build_object('full_name','Dashboard check '||n)
from generate_series(1,3) n;
set local role authenticated;
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000001',true);
select public.save_community_profile('dashboard_check_alex','Alex','Likes books','Speak more','B1',array['books'],true);
select public.save_community_showcase(array['profile_ready','goal_set','level_set']);
select pg_temp.check_dashboard(public.community_achievement_shelf(null)#>>'{featured,1,code}'='goal_set',
  'showcase preserves order and three earned awards');
do $$
begin
  perform public.save_community_showcase(array['five_friends']);
  raise exception 'unearned award accepted';
exception when raise_exception then
  if sqlerrm='unearned award accepted' then raise; end if;
end;
$$;
select public.community_presence_ping();
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000002',true);
select public.save_community_profile('dashboard_check_bob','Bob','','','',null,true);
select public.update_community_friendship('send','dashboard_check_alex',null);
select set_config('lesichi_test.friendship',public.community_social('dashboard_check_alex',0)#>>'{relationship,id}',true);
select pg_temp.check_dashboard(jsonb_array_length(public.community_friend_activity(array[current_setting('lesichi_test.friendship')::uuid]))=0,
  'pending friendship does not reveal presence');
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000001',true);
select public.update_community_friendship('accept',null,current_setting('lesichi_test.friendship')::uuid);
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000002',true);
with response as (select public.community_friend_activity(array[current_setting('lesichi_test.friendship')::uuid]) as row)
select pg_temp.check_dashboard(row#>>'{0,online}'='true' and row#>>'{0,featured,2,code}'='level_set',
  'accepted friend sees current activity and showcase') from response;
select pg_temp.check_dashboard(public.member_next_step()->>'has_level'='false','new member without level can be guided to test');
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000003',true);
select pg_temp.check_dashboard(jsonb_array_length(public.community_friend_activity(array[current_setting('lesichi_test.friendship')::uuid]))=0,
  'unrelated user cannot read presence');
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000001',true);
select public.community_presence_settings(false);
select public.community_presence_ping();
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000002',true);
with response as (select public.community_friend_activity(array[current_setting('lesichi_test.friendship')::uuid]) as row)
select pg_temp.check_dashboard(row#>>'{0,last_seen}' is null and row#>>'{0,online}'='false'
  and jsonb_array_length(row#>'{0,featured}')=3,'turning off presence clears activity and preserves showcase') from response;
reset role;
insert into public.sessions(id,title,starts_at,status)
values ('3a07e5cd-c2f1-452b-b898-000000000004','Dashboard test meeting',now()+interval '1 day','open');
insert into public.bookings(session_id,user_id,status)
values ('3a07e5cd-c2f1-452b-b898-000000000004','3a07e5cd-c2f1-452b-b898-000000000002','booked');
set local role authenticated;
select pg_temp.check_dashboard(public.member_next_step()#>>'{upcoming,title}'='Dashboard test meeting',
  'an existing booking takes priority over an unset level');
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000003',true);
select pg_temp.check_dashboard(public.member_next_step()->>'upcoming' is null,
  'the booking summary reveals only the signed-in member’s bookings');
reset role;
select 'dashboard checks passed' as result;

rollback;
