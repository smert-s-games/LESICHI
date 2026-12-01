create function lesichi_internal.speaker_session_participants(p_session_id uuid, p_offset integer)
returns table (display_name text, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1
    from lesichi_internal.speaker_accounts a
    join public.sessions s on s.speaker_id = a.speaker_id
    where a.user_id = (select auth.uid()) and s.id = p_session_id
  ) then
    raise exception 'Список доступен назначенному спикеру' using errcode = '42501';
  end if;

  return query
    select coalesce(nullif(btrim(p.full_name), ''), 'Имя не указано'), b.status
    from public.bookings b
    join public.profiles p on p.id = b.user_id
    where b.session_id = p_session_id and b.status <> 'cancelled'
    order by b.created_at, b.id
    limit 21 offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

create function public.speaker_session_participants(p_session_id uuid, p_offset integer)
returns table (display_name text, status text)
language sql stable security invoker set search_path = '' as $$
  select * from lesichi_internal.speaker_session_participants(p_session_id, p_offset);
$$;

revoke all on function lesichi_internal.speaker_session_participants(uuid,integer),
  public.speaker_session_participants(uuid,integer) from public, anon, authenticated;
grant execute on function lesichi_internal.speaker_session_participants(uuid,integer),
  public.speaker_session_participants(uuid,integer) to authenticated;
