begin;

alter table public.payments add column acquisition_source text
  check (acquisition_source ~ '^[a-z0-9][a-z0-9._-]{0,63}$');
create index payments_positive_by_user_created_idx on public.payments(user_id,created_at,id)
  where amount_byn>0;

create table lesichi_internal.acquisition_spend (
  spend_date date not null,
  source text not null check (source ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
  amount_byn numeric(12,2) not null check (amount_byn >= 0 and amount_byn <> 'NaN'::numeric),
  primary key (spend_date,source)
);
alter table lesichi_internal.acquisition_spend enable row level security;
revoke all on lesichi_internal.acquisition_spend from public, anon, authenticated;

create function lesichi_internal.admin_save_acquisition_spend(p_date date,p_source text,p_amount_byn numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare
  source_code text := lower(btrim(p_source));
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode='42501';
  end if;
  if p_date is null or not isfinite(p_date) or p_date>(now() at time zone 'Europe/Minsk')::date
    or source_code is null or source_code !~ '^[a-z0-9][a-z0-9._-]{0,63}$'
    or p_amount_byn is null or not (p_amount_byn between 0 and 9999999999.99)
    or p_amount_byn<>round(p_amount_byn,2) then
    raise exception 'Недопустимые данные о расходах';
  end if;
  insert into lesichi_internal.acquisition_spend(spend_date,source,amount_byn)
    values(p_date,source_code,p_amount_byn)
  on conflict (spend_date,source) do update set amount_byn=excluded.amount_byn;
end;
$$;

create function public.admin_save_acquisition_spend(p_date date,p_source text,p_amount_byn numeric)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.admin_save_acquisition_spend(p_date,p_source,p_amount_byn);
$$;

create function lesichi_internal.create_checkout_order(
  p_code text,p_price numeric,p_sessions integer,p_request_id uuid,p_session_id uuid,
  p_promo text,p_percent integer,p_total numeric,p_source text
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  buyer uuid := (select auth.uid());
  source text := lower(btrim(p_source));
  order_id uuid;
begin
  if buyer is null or not lesichi_internal.crm_has_account() then
    raise exception 'not authenticated' using errcode='42501';
  end if;
  if p_request_id is null then raise exception 'missing request id'; end if;

  if p_session_id is not null then
    order_id := lesichi_internal.create_order_for_session(
      p_code,p_price,p_sessions,p_request_id,p_session_id,p_promo,p_percent,p_total
    );
  elsif p_promo is not null then
    order_id := lesichi_internal.create_promo_order(
      p_code,p_promo,p_price,p_sessions,p_percent,p_total,p_request_id
    );
  else
    order_id := public.create_order(p_code,p_price,p_sessions,p_request_id);
  end if;

  if source ~ '^[a-z0-9][a-z0-9._-]{0,63}$' then
    update public.payments set acquisition_source=source
    where id=order_id and user_id=buyer and acquisition_source is null;
  end if;
  return order_id;
end;
$$;

create function public.create_checkout_order(
  p_code text,p_price numeric,p_sessions integer,p_request_id uuid,p_session_id uuid,
  p_promo text,p_percent integer,p_total numeric,p_source text
)
returns uuid language sql security invoker set search_path = '' as $$
  select lesichi_internal.create_checkout_order(
    p_code,p_price,p_sessions,p_request_id,p_session_id,p_promo,p_percent,p_total,p_source
  );
$$;

create function lesichi_internal.admin_customer_funnel(p_days integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  first_day date;
  since timestamptz;
  report jsonb;
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode='42501';
  end if;
  if p_days is null or p_days not in (7,30,90) then raise exception 'Недопустимый период'; end if;
  first_day := (now() at time zone 'Europe/Minsk')::date - (p_days - 1);
  since := first_day::timestamp at time zone 'Europe/Minsk';

  with recent_buyers as (
    select distinct p.user_id from public.payments p where p.created_at >= since and p.amount_byn>0
  ), cohort as (
    select r.user_id,first_order.created_at as first_order_at,
      coalesce('utm:' || first_order.acquisition_source,
        case when l.source in ('site','schedule','admin','order') then 'lead:' || l.source end, 'unknown') as source
    from recent_buyers r
    cross join lateral (
      select p.created_at,p.acquisition_source from public.payments p
      where p.user_id=r.user_id and p.amount_byn>0 order by p.created_at,p.id limit 1
    ) first_order
    left join public.crm_clients c on c.profile_id=r.user_id
    left join public.leads l on l.id=c.lead_id
    where first_order.created_at >= since
  ), progress as (
    select c.source,c.first_order_at,paid.orders, paid.first_paid_at, paid.last_paid_at, visits.has_booking, visits.first_attended_end
    from cohort c
    cross join lateral (
      select count(*) as orders, min(coalesce(p.paid_at,p.created_at)) as first_paid_at,
        max(coalesce(p.paid_at,p.created_at)) as last_paid_at
      from public.payments p where p.user_id=c.user_id and p.amount_byn>0 and p.status='paid'
    ) paid
    cross join lateral (
      select count(*)>0 as has_booking,
        min(s.starts_at+make_interval(mins=>s.duration_min)) filter (
          where b.status='attended' and s.starts_at<=now()
        ) as first_attended_end
      from public.bookings b
      join public.sessions s on s.id=b.session_id
      join public.user_packages u on u.id=b.user_package_id and u.user_id=b.user_id
      join public.payments p on p.id=u.payment_id and p.user_id=b.user_id and p.amount_byn>0 and p.status='paid'
      where b.user_id=c.user_id and b.created_at>=paid.first_paid_at
        and b.status in ('booked','attended','no_show') and s.status<>'cancelled'
    ) visits
  ), metrics as (
    select source, grouping(source) as is_total, count(*) as ordered,
      count(*) filter (where orders>0) as paid,
      count(*) filter (where has_booking) as booked,
      count(*) filter (where first_attended_end is not null) as attended,
      count(*) filter (where orders>1 and last_paid_at>first_attended_end) as bought_again_after_visit,
      count(*) filter (where orders>1) as repeat_buyers,
      avg(extract(epoch from first_paid_at - first_order_at)) filter (where first_paid_at>=first_order_at) as seconds_to_first_payment
    from progress
    group by grouping sets ((), (source))
  ), spend as (
    select 'utm:' || source as source, sum(amount_byn) as spend_byn
    from lesichi_internal.acquisition_spend where spend_date>=first_day
    group by source
  ), source_rows as (
    select coalesce(m.source,s.source) as source, coalesce(m.ordered,0) as ordered, coalesce(m.paid,0) as paid,
      coalesce(m.booked,0) as booked,coalesce(m.attended,0) as attended,
      coalesce(m.bought_again_after_visit,0) as bought_again_after_visit,
      coalesce(m.repeat_buyers,0) as repeat_buyers,m.seconds_to_first_payment,s.spend_byn,
      round(s.spend_byn/nullif(m.paid,0),2) as acquisition_cost_byn
    from (select * from metrics where is_total=0) m full join spend s using (source)
  )
  select jsonb_build_object(
    'totals',(select to_jsonb(m) - 'source' - 'is_total' from metrics m where is_total=1),
    'sources',coalesce((select jsonb_agg(to_jsonb(s) order by s.ordered desc,s.source)
      from source_rows s),'[]'::jsonb)
  ) into report;
  return report;
end;
$$;

create function public.admin_customer_funnel(p_days integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.admin_customer_funnel(p_days);
$$;

revoke all on function public.create_checkout_order(text,numeric,integer,uuid,uuid,text,integer,numeric,text),
  lesichi_internal.create_checkout_order(text,numeric,integer,uuid,uuid,text,integer,numeric,text),
  public.admin_customer_funnel(integer),lesichi_internal.admin_customer_funnel(integer),
  public.admin_save_acquisition_spend(date,text,numeric),lesichi_internal.admin_save_acquisition_spend(date,text,numeric)
  from public, anon, authenticated;
grant execute on function public.create_checkout_order(text,numeric,integer,uuid,uuid,text,integer,numeric,text),
  lesichi_internal.create_checkout_order(text,numeric,integer,uuid,uuid,text,integer,numeric,text),
  public.admin_customer_funnel(integer),lesichi_internal.admin_customer_funnel(integer),
  public.admin_save_acquisition_spend(date,text,numeric),lesichi_internal.admin_save_acquisition_spend(date,text,numeric)
  to authenticated;

notify pgrst, 'reload schema';
commit;
