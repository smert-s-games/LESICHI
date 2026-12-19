begin;
create or replace function lesichi_internal.admin_profile_conversion(p_days integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare since_at timestamptz;
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode='42501';
  end if;
  if p_days is null or p_days not in (7,30,90) then raise exception 'Недопустимый период'; end if;
  since_at := ((now() at time zone 'Europe/Minsk')::date - (p_days - 1))::timestamp at time zone 'Europe/Minsk';
  return (
    with cohort as (
      select u.id, count(p.id)>0 as ordered,
        count(p.id) filter(where p.status='paid')>0 as paid
      from public.profiles u
      left join public.payments p on p.user_id=u.id and p.amount_byn>0
        and p.created_at between u.created_at and now()
      where u.created_at between since_at and now()
        and not exists(select 1 from public.admin_users a where a.user_id=u.id)
      group by u.id
    )
    select jsonb_build_object('profiles',count(*),'ordered',count(*) filter(where ordered),
      'paid',count(*) filter(where paid)) from cohort
  );
end;
$$;
create or replace function public.admin_profile_conversion(p_days integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.admin_profile_conversion(p_days);
$$;
revoke all on function public.admin_profile_conversion(integer), lesichi_internal.admin_profile_conversion(integer) from public,anon,authenticated;
grant execute on function public.admin_profile_conversion(integer), lesichi_internal.admin_profile_conversion(integer) to authenticated;
notify pgrst, 'reload schema';
commit;
