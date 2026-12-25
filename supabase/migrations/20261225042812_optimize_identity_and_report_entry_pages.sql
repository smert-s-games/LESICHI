begin;
-- Keep optional legacy tables optional. Do not change staging checkout grants.
set local lock_timeout = '4s';
create index if not exists bookings_user_package_fk_idx on public.bookings(user_package_id);
create index if not exists deliveries_profile_fk_idx on lesichi_telegram.deliveries(profile_id);
create index if not exists leads_session_fk_idx on public.leads(session_id);
create index if not exists payment_status_history_payment_fk_idx on lesichi_internal.payment_status_history(payment_id);
create index if not exists payments_package_fk_idx on public.payments(package_id);
create index if not exists payments_requested_session_fk_idx on public.payments(requested_session_id);
create index if not exists user_packages_package_fk_idx on public.user_packages(package_id);
create index if not exists user_packages_payment_fk_idx on public.user_packages(payment_id);
create index if not exists welcome_claims_user_fk_idx on public.welcome_claims(user_id);
create index if not exists profiles_created_idx on public.profiles(created_at);
create index if not exists deliveries_attention_idx on lesichi_telegram.deliveries(attempted_at) where status <> 'sent';

-- Evaluate the request identity once. Preserve all predicates, roles and command types.
do $$
declare p record; clauses text;
begin
  for p in select * from pg_catalog.pg_policies
    where schemaname='public' and policyname in (
      'bookings_select_own','english_progress_insert_own','english_progress_select_own',
      'english_progress_update_own','payments_select_own','profiles_insert_own',
      'profiles_select_own_or_admin','profiles_update_own','session_links_select',
      'user_packages_select_own','admin_users_select_admin')
  loop
    clauses := coalesce(' using (' || p.qual || ')', '') ||
               coalesce(' with check (' || p.with_check || ')', '');
    if clauses like '%auth.uid()%' and clauses not ilike '%select auth.uid()%' then
      execute format('alter policy %I on public.%I %s', p.policyname,p.tablename,
        replace(clauses, 'auth.uid()', '(select auth.uid())'));
    end if;
  end loop;
end $$;

-- Existing SECURITY INVOKER wrapper and its grants stay unchanged.
-- Client-provided page codes are reporting hints only, never authorization inputs.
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
    ), grouped as (
      select case when a.raw_user_meta_data->>'entry_page' in
        ('home','about','schedule','speakers','quiz','blog','word','order','policy')
        then a.raw_user_meta_data->>'entry_page' else 'unknown' end as page,
        count(*) as profiles,count(*) filter(where c.ordered) as ordered,
        count(*) filter(where c.paid) as paid
      from cohort c left join auth.users a on a.id=c.id group by 1
    )
    select jsonb_build_object('profiles',coalesce(sum(profiles),0),
      'ordered',coalesce(sum(ordered),0),'paid',coalesce(sum(paid),0),
      'entries',coalesce(jsonb_agg(to_jsonb(g) order by profiles desc,page),'[]'::jsonb)) from grouped g
  );
end;
$$;

create function lesichi_internal.admin_delivery_health()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode='42501';
  end if;
  return (select jsonb_build_object(
    'failed',count(*) filter(where status in ('failed','unknown')),
    'delayed',count(*) filter(where (status='sending' and attempted_at < now()-interval '10 minutes')
           or (status='retry' and coalesce(retry_at,attempted_at) < now()-interval '10 minutes')))
    from lesichi_telegram.deliveries
    where status <> 'sent' and attempted_at >= now()-interval '7 days');
end;
$$;
create function public.admin_delivery_health()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.admin_delivery_health();
$$;
revoke all on function public.admin_delivery_health(), lesichi_internal.admin_delivery_health() from public,anon,authenticated;
grant execute on function public.admin_delivery_health(), lesichi_internal.admin_delivery_health() to authenticated;
notify pgrst, 'reload schema';
commit;
