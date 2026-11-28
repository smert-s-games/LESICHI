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
  if v_starts - interval '2 hours' <= now() then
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

CREATE OR REPLACE FUNCTION public.admin_set_booking_status(p_booking_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b public.bookings%rowtype;
  v_max int;
  v_taken int;
  v_pkg uuid;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_status not in ('booked', 'cancelled', 'attended', 'no_show') then
    raise exception 'bad status';
  end if;

  select s.max_participants into v_max
  from public.sessions s
  join public.bookings booking on booking.session_id = s.id
  where booking.id = p_booking_id
  for update of s;

  select * into b from public.bookings where id = p_booking_id for update;
  if b.id is null then
    raise exception 'not found';
  end if;
  if b.status = p_status then
    return;
  end if;

  if b.status = 'booked' and p_status = 'cancelled' then
    if b.user_package_id is not null then
      update public.user_packages
      set sessions_left = least(sessions_total, sessions_left + 1)
      where id = b.user_package_id;
    end if;
  elsif b.status = 'cancelled' then
    if p_status <> 'booked' then
      raise exception 'invalid transition';
    end if;
    select count(*)::int into v_taken
    from public.bookings where session_id = b.session_id and status = 'booked';
    if v_taken >= v_max then
      raise exception 'no seats';
    end if;
    update public.user_packages
    set sessions_left = sessions_left - 1
    where id = b.user_package_id and sessions_left > 0
    returning id into v_pkg;
    if v_pkg is null then
      raise exception 'no sessions left';
    end if;
  end if;

  update public.bookings set status = p_status where id = b.id;
  perform public.recalc_session_status(b.session_id);
end;
$function$;
