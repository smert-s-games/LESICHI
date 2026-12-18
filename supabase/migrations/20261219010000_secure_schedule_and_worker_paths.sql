-- Aggregate only booked counts for published meetings in a non-API schema.
-- Client RLS on bookings must never turn a global seat count into a personal one.
create or replace view lesichi_internal.published_booking_counts
with (security_barrier=true) as
select b.session_id, count(*) as cnt
from public.bookings b join public.sessions s on s.id=b.session_id
where b.status='booked' and s.status <> 'draft'
group by b.session_id;
revoke all on lesichi_internal.published_booking_counts from public, anon, authenticated;
grant select on lesichi_internal.published_booking_counts to anon, authenticated, service_role;
create or replace view public.sessions_with_seats with (security_invoker=true) as
select s.id,s.title,s.room,s.speaker_name,s.speaker_id,s.starts_at,s.duration_min,
 s.max_participants,s.status,s.created_at,
 (s.max_participants - coalesce(b.cnt,0::bigint))::integer as seats_left,s.level
from public.sessions s left join lesichi_internal.published_booking_counts b on b.session_id=s.id
where s.status <> 'draft' and (s.status <> 'cancelled' or public.is_admin());
revoke all on public.sessions_with_seats from public,anon,authenticated;
grant select on public.sessions_with_seats to anon,authenticated;
revoke truncate,trigger,references on public.sessions from anon,authenticated;
do $$
begin
 -- run_worker commits between sends and must not have a procedure SET clause.
 if to_regprocedure('public.set_english_progress_updated_at()') is not null then
   alter function public.set_english_progress_updated_at() set search_path = pg_catalog, pg_temp;
 end if;
end $$;
