begin;

create function pg_temp.check_speaker(ok boolean, step text)
returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'Speaker: %', step; end if;
end;
$$;

select pg_temp.check_speaker(not has_schema_privilege('anon','lesichi_internal','usage')
  and not has_table_privilege('authenticated','lesichi_internal.speaker_accounts','select')
  and not has_table_privilege('authenticated','lesichi_internal.speaker_accounts','insert')
  and not has_function_privilege('anon','public.speaker_sessions(boolean,integer)','execute')
  and not has_function_privilege('anon','public.speaker_session_participants(uuid,integer)','execute'),
  'Guest and direct table access are denied');

create function pg_temp.check_roster_denied(meeting_id uuid)
returns void language plpgsql as $$
begin
  perform * from public.speaker_session_participants(meeting_id,0);
  raise exception 'Unassigned account accessed the participant list';
exception when insufficient_privilege then
  null;
end;
$$;

insert into auth.users (id,email,email_confirmed_at,raw_user_meta_data) values
  ('7d8c1100-a28d-4274-8145-000000000001','speaker-test-admin@example.invalid', now(), '{}'),
  ('7d8c1100-a28d-4274-8145-000000000002','speaker-test-first@example.invalid', now(), '{}'),
  ('7d8c1100-a28d-4274-8145-000000000003','speaker-test-second@example.invalid', now(), '{}'),
  ('7d8c1100-a28d-4274-8145-000000000004','speaker-test-member@example.invalid', now(), '{}'),
  ('7d8c1100-a28d-4274-8145-000000000005','speaker-test-pending@example.invalid', null, '{}');
insert into public.admin_users (user_id) values ('7d8c1100-a28d-4274-8145-000000000001');
insert into public.speakers (id,name,is_active) values
  ('7d8c1200-a28d-4274-8145-000000000001','QA Speaker One',false),
  ('7d8c1200-a28d-4274-8145-000000000002','QA Speaker Two',true);

set local role authenticated;
select set_config('request.jwt.claim.sub','7d8c1100-a28d-4274-8145-000000000001',true);
select public.admin_set_speaker_account('7d8c1200-a28d-4274-8145-000000000001',' SPEAKER-TEST-FIRST@example.invalid ','Speaker account test');
select public.admin_set_speaker_account('7d8c1200-a28d-4274-8145-000000000002','speaker-test-second@example.invalid','Speaker account test');
select pg_temp.check_speaker((select email = 'speaker-test-first@example.invalid' from public.admin_speaker_accounts()
  where speaker_id = '7d8c1200-a28d-4274-8145-000000000001'), 'Admin sees authoritative login email');
do $$
begin
  begin
    perform public.admin_set_speaker_account('7d8c1200-a28d-4274-8145-000000000002','speaker-test-first@example.invalid','Speaker account test');
    raise exception 'Duplicate binding accepted';
  exception when raise_exception then
    if sqlerrm <> 'Этот аккаунт уже привязан к другому спикеру' then raise; end if;
  end;
  begin
    perform public.admin_set_speaker_account('7d8c1200-a28d-4274-8145-000000000002','speaker-test-pending@example.invalid','Speaker account test');
    raise exception 'Unconfirmed account accepted';
  exception when raise_exception then
    if sqlerrm <> 'Аккаунт с подтверждённым email не найден' then raise; end if;
  end;
end;
$$;

select public.admin_save_session('7d8c1300-a28d-4274-8145-000000000001',null,'QA Speaker Lesson','Travel','B1',
  'Stale label',now()+interval '1 day',60,6,true,'https://room.example.invalid/one','7d8c1200-a28d-4274-8145-000000000001');
select public.admin_save_session('7d8c1300-a28d-4274-8145-000000000001',null,'Duplicate retry','Travel','B1',
  null,now()+interval '1 day',60,6,true,'https://room.example.invalid/should-not-replace','7d8c1200-a28d-4274-8145-000000000002');
select public.admin_save_session('7d8c1300-a28d-4274-8145-000000000002',null,'QA Private Draft','Film','A2',
  null,now()+interval '2 days',45,6,false,'https://room.example.invalid/two','7d8c1200-a28d-4274-8145-000000000002');
select public.admin_save_session('7d8c1300-a28d-4274-8145-000000000003',null,'QA Name Only','Film','A2',
  'QA Speaker One',now()+interval '3 days',45,6,true,'https://room.example.invalid/text');
select public.admin_save_session('7d8c1300-a28d-4274-8145-000000000001',0,'QA Speaker Lesson','Travel','B1',
  'QA Speaker One',now()+interval '1 day',60,6,true,'https://room.example.invalid/one');
select pg_temp.check_speaker((select speaker_name = 'QA Speaker One' and speaker_id = '7d8c1200-a28d-4274-8145-000000000001'
  and revision = 1 from public.sessions where id = '7d8c1300-a28d-4274-8145-000000000001'),
  'Canonical name and assignment survive a retry and the old editor');

reset role;
update public.profiles set full_name = 'Мария Тестовая'
where id = '7d8c1100-a28d-4274-8145-000000000004';
update public.profiles set full_name = ' '
where id = '7d8c1100-a28d-4274-8145-000000000005';
insert into public.sessions (id,title,starts_at,status,speaker_id)
values ('7d8c1300-a28d-4274-8145-000000000004','QA Speaker History',now()-interval '1 day','done','7d8c1200-a28d-4274-8145-000000000001');
insert into public.session_links (session_id,zoom_url)
values ('7d8c1300-a28d-4274-8145-000000000004','https://room.example.invalid/history');
insert into public.bookings (session_id,user_id,status) values
  ('7d8c1300-a28d-4274-8145-000000000001','7d8c1100-a28d-4274-8145-000000000004','booked'),
  ('7d8c1300-a28d-4274-8145-000000000001','7d8c1100-a28d-4274-8145-000000000005','cancelled'),
  ('7d8c1300-a28d-4274-8145-000000000004','7d8c1100-a28d-4274-8145-000000000005','attended');

set local role authenticated;
select set_config('request.jwt.claim.sub','7d8c1100-a28d-4274-8145-000000000002',true);
select pg_temp.check_speaker(public.speaker_name() = 'QA Speaker One' and not public.is_admin(),
  'Speaker permission is separate from the public directory and administration');
select pg_temp.check_speaker((select count(*) = 1 and min(registered) = 1 and min(zoom_url) = 'https://room.example.invalid/one'
  from public.speaker_sessions(false,0)), 'Filters assignments by ID, returns booking count and current room');
select pg_temp.check_speaker((select id = '7d8c1300-a28d-4274-8145-000000000004' and zoom_url is null
  from public.speaker_sessions(true,0)), 'History retains the lesson and omits the room link');
select pg_temp.check_speaker((
  select count(*) = 1 and min(display_name) = 'Мария Тестовая' and min(status) = 'booked'
  from public.speaker_session_participants('7d8c1300-a28d-4274-8145-000000000001',0)
) and not exists(select 1 from public.speaker_session_participants('7d8c1300-a28d-4274-8145-000000000001',1)),
  'Roster shows current names and booking statuses, skips cancellations and supports paging');
select pg_temp.check_speaker((
  select display_name = 'Имя не указано' and status = 'attended'
  from public.speaker_session_participants('7d8c1300-a28d-4274-8145-000000000004',0)
), 'History shows attendance and handles an empty profile name');
select pg_temp.check_roster_denied('7d8c1300-a28d-4274-8145-000000000002');
select pg_temp.check_speaker(not exists(select 1 from public.speaker_sessions(false,1))
  and not exists(select 1 from public.session_links where session_id = '7d8c1300-a28d-4274-8145-000000000002')
  and not exists(select 1 from public.bookings where session_id = '7d8c1300-a28d-4274-8145-000000000001'),
  'No access to other rooms or attendee profiles');
do $$
begin
  begin
    perform public.admin_set_speaker_account('7d8c1200-a28d-4274-8145-000000000002','speaker-test-first@example.invalid','Speaker account test');
    raise exception 'Speaker changed account bindings';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.admin_speaker_accounts();
    raise exception 'Speaker read account emails';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_save_session('7d8c1300-a28d-4274-8145-000000000001',1,'Unauthorized update','Travel','B1',
      null,now()+interval '1 day',60,6,true,null,'7d8c1200-a28d-4274-8145-000000000001');
    raise exception 'Speaker modified a session';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub','7d8c1100-a28d-4274-8145-000000000003',true);
select pg_temp.check_speaker((select status = 'draft' and zoom_url = 'https://room.example.invalid/two'
  from public.speaker_sessions(false,0)), 'Assigned speaker sees their draft');
select pg_temp.check_speaker(not exists(select 1 from public.speaker_session_participants(
  '7d8c1300-a28d-4274-8145-000000000002',0)), 'An assigned lesson may have no participants');

select set_config('request.jwt.claim.sub','7d8c1100-a28d-4274-8145-000000000004',true);
select pg_temp.check_speaker(public.speaker_name() is null and not exists(select 1 from public.speaker_sessions(false,0)),
  'A member without a binding has no speaker access');
select pg_temp.check_roster_denied('7d8c1300-a28d-4274-8145-000000000001');

select set_config('request.jwt.claim.sub','7d8c1100-a28d-4274-8145-000000000001',true);
select public.admin_save_session('7d8c1300-a28d-4274-8145-000000000001',1,'QA Speaker Lesson','Travel','B1',
  null,now()+interval '1 day',60,6,true,'https://room.example.invalid/one','7d8c1200-a28d-4274-8145-000000000002');
select set_config('request.jwt.claim.sub','7d8c1100-a28d-4274-8145-000000000002',true);
select pg_temp.check_speaker(not exists(select 1 from public.speaker_sessions(false,0)), 'Reassignment takes effect immediately');
select pg_temp.check_roster_denied('7d8c1300-a28d-4274-8145-000000000001');
select set_config('request.jwt.claim.sub','7d8c1100-a28d-4274-8145-000000000003',true);
select pg_temp.check_speaker((select count(*) = 1 from public.speaker_session_participants(
  '7d8c1300-a28d-4274-8145-000000000001',0)), 'Newly assigned speaker can view the roster');
select set_config('request.jwt.claim.sub','7d8c1100-a28d-4274-8145-000000000001',true);
select public.admin_set_speaker_account('7d8c1200-a28d-4274-8145-000000000001',null,'Speaker account test');
select set_config('request.jwt.claim.sub','7d8c1100-a28d-4274-8145-000000000002',true);
select pg_temp.check_speaker(public.speaker_name() is null and not exists(select 1 from public.speaker_sessions(true,0)),
  'Role revocation hides prior assignments');
select pg_temp.check_roster_denied('7d8c1300-a28d-4274-8145-000000000004');
rollback;

select 'Speaker role checks passed' as result;
