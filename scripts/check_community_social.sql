begin;

create function pg_temp.check_social(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Community social: %', step; end if;
end;
$$;

select pg_temp.check_social(
  not has_function_privilege('anon','public.ensure_community_profile()','execute')
  and not has_function_privilege('anon','public.community_social(text,integer)','execute')
  and not has_function_privilege('anon','public.update_community_friendship(text,text,uuid)','execute'),
  'Guest cannot read or modify social data');

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('0db52e13-0df3-4f69-8599-'||lpad(n::text,12,'0'))::uuid,
  'social-'||n||'@example.invalid',now(),jsonb_build_object('full_name','Social member '||n)
from generate_series(1,3) n;

set local role authenticated;
select set_config('request.jwt.claim.sub','0db52e13-0df3-4f69-8599-000000000001',true);
with created as (select public.ensure_community_profile() as data)
select pg_temp.check_social(data->>'display_name'='Social member 1'
  and data->>'username' ~ '^fox_[a-f0-9]{20}$' and data->>'visible_to_club'='false',
  'Registration creates a private profile with the chosen name') from created;
select public.save_community_profile('social_alex','Alex','Likes books','','B1',array['books'],true);
select pg_temp.check_social(public.ensure_community_profile()->>'username'='social_alex'
  and public.community_social(null,0)->'achievements' ? 'profile_ready',
  'Reopening setup keeps edits and completing the profile grants a badge');

select set_config('request.jwt.claim.sub','0db52e13-0df3-4f69-8599-000000000002',true);
select public.ensure_community_profile();
select pg_temp.check_social(public.community_social('social_alex',0)->>'viewer_open'='false',
  'Private account can see published achievements without opening their own profile');
do $$
begin
  perform public.update_community_friendship('send','social_alex',null);
  raise exception 'Private actor sent a request';
exception when raise_exception then
  if sqlerrm='Private actor sent a request' then raise; end if;
end;
$$;
select public.save_community_profile('social_bob','Bob','','','',null,true);
select public.update_community_friendship('send','social_alex',null);
select public.update_community_friendship('send','social_alex',null);
select set_config('lesichi_test.friendship',public.community_social('social_alex',0)#>>'{relationship,id}',true);
select pg_temp.check_social(
  public.community_social('social_alex',0)#>>'{relationship,state}'='outgoing'
  and jsonb_array_length(public.community_social(null,0)->'friends')=1,
  'Repeated friend requests produce one pending record');

select set_config('request.jwt.claim.sub','0db52e13-0df3-4f69-8599-000000000003',true);
select public.save_community_profile('social_third','Third','','','',null,true);
do $$
begin
  perform public.update_community_friendship('accept',null,current_setting('lesichi_test.friendship')::uuid);
  raise exception 'Third party accepted a request';
exception when raise_exception then
  if sqlerrm='Third party accepted a request' then raise; end if;
end;
$$;
select pg_temp.check_social(public.community_social('social_alex',0)->>'friends' is null,
  'Visitors cannot read another account’s friends');

select set_config('request.jwt.claim.sub','0db52e13-0df3-4f69-8599-000000000001',true);
select pg_temp.check_social(public.community_social(null,0)#>>'{friends,0,state}'='incoming',
  'The recipient sees the incoming request');
select public.update_community_friendship('accept',null,current_setting('lesichi_test.friendship')::uuid);
select pg_temp.check_social(public.community_social('social_bob',0)#>>'{relationship,state}'='friends',
  'Recipient can accept');

select set_config('request.jwt.claim.sub','0db52e13-0df3-4f69-8599-000000000002',true);
select public.save_community_profile('social_bob','Bob','','','',null,false);
select set_config('request.jwt.claim.sub','0db52e13-0df3-4f69-8599-000000000001',true);
select pg_temp.check_social(public.community_social('social_bob',0) is null
  and public.community_social(null,0)#>>'{friends,0,username}' is null,
  'Closing a profile hides social data and friend names from other accounts');
select public.update_community_friendship('remove',null,current_setting('lesichi_test.friendship')::uuid);
select pg_temp.check_social(jsonb_array_length(public.community_social(null,0)->'friends')=0,
  'A friend can remove a relationship with a closed profile');

reset role;
insert into public.sessions(id,title,starts_at,status)
select ('0db52e13-0df3-4f69-8599-'||lpad((20+n)::text,12,'0'))::uuid,
  'Attendance badge '||n,now()-interval '1 day','done' from generate_series(1,10) n;
insert into public.bookings(session_id,user_id,status)
select id,'0db52e13-0df3-4f69-8599-000000000001','attended'
from public.sessions where title like 'Attendance badge %';
set local role authenticated;
select pg_temp.check_social(
  public.community_social(null,0)->'achievements' ?& array['first_booking','first_visit','five_visits','ten_visits'],
  'Verified attendance grants each meeting milestone');
rollback;

select 'Community social checks passed' as result;
