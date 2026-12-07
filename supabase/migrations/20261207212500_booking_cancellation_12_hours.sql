begin;

-- Limit self-service cancellations without changing the separate administrator paths.
-- Acquire the meeting lock before its booking, as book_session and admin_cancel_session do.
CREATE OR REPLACE FUNCTION public.cancel_booking(p_booking_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
  v_row public.bookings%rowtype;
  v_starts timestamptz;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;

  select s.starts_at into v_starts
  from public.sessions s
  join public.bookings b on b.session_id = s.id
  where b.id = p_booking_id and b.user_id = v_user
  for update of s;

  select * into v_row
  from public.bookings
  where id = p_booking_id and user_id = v_user
  for update;
  if v_row.id is null then
    raise exception 'not found';
  end if;
  if v_row.status <> 'booked' then
    raise exception 'not booked';
  end if;

  if v_starts is null or v_starts <= now() then
    raise exception 'already started';
  end if;
  if v_starts - interval '12 hours' <= now() then
    raise exception 'too late to cancel';
  end if;

  update public.bookings set status = 'cancelled' where id = v_row.id;
  if v_row.user_package_id is not null then
    update public.user_packages
    set sessions_left = least(sessions_total, sessions_left + 1)
    where id = v_row.user_package_id;
  end if;
  perform public.recalc_session_status(v_row.session_id);
end;
$function$;

commit;
