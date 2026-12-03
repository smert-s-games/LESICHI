begin;

create function pg_temp.check_praise(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Profile praise: %', step; end if;
end;
$$;
select pg_temp.check_praise(not has_function_privilege('anon','public.community_praise(text,boolean)','execute')
  and not has_table_privilege('authenticated','lesichi_internal.community_praises','select'), 'anonymous and direct reads denied');
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('3a07e5cd-c2f1-452b-b898-'||lpad((20+n)::text,12,'0'))::uuid,
  'praise-check-'||n||'@example.invalid',now(),jsonb_build_object('full_name','Praise check '||n)
from generate_series(1,3) n;
set local role authenticated;
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000021',true);
select public.save_community_profile('praise_check_a','Alex','','','',null,true);
do $$ begin
  perform public.community_praise('praise_check_a',true);
  raise exception 'self praise accepted';
exception when insufficient_privilege then null;
end; $$;
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000022',true);
select public.ensure_community_profile();
select public.community_praise('praise_check_a',true);
select pg_temp.check_praise(public.community_praise('praise_check_a',true) @> '{"total":1,"given":true}', 'retry remains one praise');
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000023',true);
select public.ensure_community_profile();
select pg_temp.check_praise(public.community_praise('praise_check_a',false) @> '{"total":1,"given":false}', 'cannot remove another member praise');
select public.community_praise('praise_check_a',true);
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000021',true);
select pg_temp.check_praise(public.community_praise(null,null) @> '{"total":2,"can_praise":false}', 'owner sees aggregate');
select public.save_community_profile('praise_check_a','Alex','','','',null,false);
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000022',true);
select pg_temp.check_praise(public.community_praise('praise_check_a',null) is null, 'private profile praise hidden');
reset role;
select 'praise checks passed' as result;
rollback;
