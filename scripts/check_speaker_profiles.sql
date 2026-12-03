begin;
create function pg_temp.check_speaker_profile(ok boolean, step text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Speaker profile: %', step; end if;
end;
$$;
select pg_temp.check_speaker_profile(not has_function_privilege('anon','public.my_speaker_profile()','execute'),'guest cannot open editor');
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
select ('3a07e5cd-c2f1-452b-b898-'||lpad((600+n)::text,12,'0'))::uuid,
  'speaker-profile-test-'||n||'@example.invalid',now(),jsonb_build_object('full_name','Speaker check '||n)
from generate_series(1,3) n;
insert into public.speakers(id,name,is_active) values
  ('3a07e5cd-c2f1-452b-b898-000000000610','Directory test speaker',true),
  ('3a07e5cd-c2f1-452b-b898-000000000611','Unlisted test speaker',false);
insert into lesichi_internal.speaker_accounts(speaker_id,user_id) values
  ('3a07e5cd-c2f1-452b-b898-000000000610','3a07e5cd-c2f1-452b-b898-000000000601'),
  ('3a07e5cd-c2f1-452b-b898-000000000611','3a07e5cd-c2f1-452b-b898-000000000602');
set local role authenticated;
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000603',true);
select pg_temp.check_speaker_profile(public.my_speaker_profile() is null,'member without assignment has no editor');
do $$ begin
  perform public.save_my_speaker_profile('Denied','Place','','','',null,null,null);
  raise exception 'Ordinary member edited speaker';
exception when insufficient_privilege then null;
end $$;
select set_config('request.jwt.claim.sub','3a07e5cd-c2f1-452b-b898-000000000601',true);
select pg_temp.check_speaker_profile(
  lesichi_internal.can_write_speaker_photo('3a07e5cd-c2f1-452b-b898-000000000610/3a07e5cd-c2f1-452b-b898-000000000621.webp',false)
  and not lesichi_internal.can_write_speaker_photo('3a07e5cd-c2f1-452b-b898-000000000611/3a07e5cd-c2f1-452b-b898-000000000621.webp',false),
  'speaker can upload only to own folder');
insert into storage.objects(bucket_id,name) values
  ('speaker-photos','3a07e5cd-c2f1-452b-b898-000000000610/3a07e5cd-c2f1-452b-b898-000000000621.webp');
select public.save_my_speaker_profile('Public Alex','London','About','Travel','English, Spanish',
  'https://www.youtube-nocookie.com/embed/abcdefghijk',
  '3a07e5cd-c2f1-452b-b898-000000000610/3a07e5cd-c2f1-452b-b898-000000000621.webp',null);
select pg_temp.check_speaker_profile(
  public.my_speaker_profile()->>'profile_name'='Public Alex' and public.speaker_name()='Directory test speaker'
  and not lesichi_internal.can_write_speaker_photo('3a07e5cd-c2f1-452b-b898-000000000610/3a07e5cd-c2f1-452b-b898-000000000621.webp',true),
  'published profile readback and active photo cannot be deleted');
do $$ begin
  perform public.save_my_speaker_profile('Public Alex','London','About','Travel','English','https://example.invalid/page',null,null);
  raise exception 'Unvalidated video allowed';
exception when raise_exception then
  if sqlerrm<>'Добавь ссылку YouTube или прямую HTTPS-ссылку на MP4' then raise; end if;
end $$;
select public.save_my_speaker_profile('Public Alex','London','About','Travel','English',
  'https://example.invalid/profile.mp4?token=sample',null,
  '3a07e5cd-c2f1-452b-b898-000000000610/3a07e5cd-c2f1-452b-b898-000000000621.webp');
select pg_temp.check_speaker_profile(
  lesichi_internal.can_write_speaker_photo('3a07e5cd-c2f1-452b-b898-000000000610/3a07e5cd-c2f1-452b-b898-000000000621.webp',true),
  'photo can be removed after unpublishing it');
reset role;
set local role anon;
select pg_temp.check_speaker_profile(
  exists(select 1 from public.speakers where id='3a07e5cd-c2f1-452b-b898-000000000610' and profile_name='Public Alex')
  and not exists(select 1 from public.speakers where id='3a07e5cd-c2f1-452b-b898-000000000611'),
  'public directory returns published rows only');
reset role;
select 'speaker profile checks passed' as result;
rollback;
