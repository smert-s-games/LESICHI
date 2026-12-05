begin;

create table lesichi_internal.session_expenses (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  speaker_byn numeric(10,2) check (speaker_byn between 0 and 99999999.99),
  fees_byn numeric(10,2) check (fees_byn between 0 and 99999999.99),
  other_byn numeric(10,2) check (other_byn between 0 and 99999999.99),
  revision integer not null default 1
);
alter table lesichi_internal.session_expenses enable row level security;
revoke all on lesichi_internal.session_expenses from public, anon, authenticated;

create function lesichi_internal.admin_session_finance(p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  meeting public.sessions%rowtype;
  expenses lesichi_internal.session_expenses%rowtype;
  total_expenses numeric;
  revenue numeric;
  report jsonb;
  tariffs jsonb;
  elapsed boolean;
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode = '42501';
  end if;
  select * into meeting from public.sessions where id = p_session_id;
  if not found then raise exception 'Встреча не найдена'; end if;
  select * into expenses from lesichi_internal.session_expenses where session_id = meeting.id;
  -- The sum stays unknown until each cost has been confirmed, including an explicit zero.
  total_expenses := expenses.speaker_byn + expenses.fees_byn + expenses.other_byn;
  elapsed := meeting.status = 'done' or meeting.starts_at + make_interval(mins => meeting.duration_min) <= now();

  with seat_values as (
    select b.status, p.status as payment_status, p.amount_byn, p.list_price_byn,
      coalesce(p.sessions_count,u.sessions_total) as purchased_seats,
      u.source, p.id as payment_id, prior.seats as prior_seats
    from public.bookings b
    left join public.user_packages u on u.id = b.user_package_id and u.user_id = b.user_id
    left join public.payments p on p.id = u.payment_id and p.user_id = b.user_id
    left join lateral (
      -- Manual balance adjustments can create more bookings than a payment originally bought.
      -- Attribute at most the purchased number of seats across all credits linked to that payment.
      select count(*) as seats
      from public.bookings used
      join public.sessions s on s.id = used.session_id and s.status <> 'cancelled'
      join public.user_packages credits on credits.id = used.user_package_id and credits.payment_id = p.id
      where used.user_id = b.user_id and used.status <> 'cancelled'
        and (s.starts_at,s.id) < (meeting.starts_at,meeting.id)
    ) prior on p.id is not null and p.amount_byn > 0
    where b.session_id = meeting.id and b.status <> 'cancelled' and meeting.status <> 'cancelled'
  ), classified as (
    select *,
      case
        when payment_status in ('paid','refunded') and amount_byn > 0 and prior_seats < purchased_seats then
          payment_status
        when (payment_status = 'paid' and amount_byn = 0)
          or (payment_id is null and source in ('welcome','admin'))
          or (payment_status = 'paid' and amount_byn > 0 and prior_seats >= purchased_seats) then 'credit'
        else 'unverified'
      end as seat_kind
    from seat_values
  )
  select jsonb_build_object(
    'paid_seats', count(*) filter (where seat_kind = 'paid'),
    'credit_seats', count(*) filter (where seat_kind = 'credit'),
    'refunded_seats', count(*) filter (where seat_kind = 'refunded'),
    'unverified_seats', count(*) filter (where seat_kind = 'unverified'),
    'unmarked_seats', count(*) filter (where elapsed and status = 'booked'),
    'refunded_byn', coalesce(round(sum(amount_byn / purchased_seats) filter (where seat_kind = 'refunded'),2),0),
    'discount_byn', coalesce(round(sum(greatest(list_price_byn - amount_byn,0) / purchased_seats)
      filter (where seat_kind = 'paid'),2),0)
  ), coalesce(round(sum(amount_byn / purchased_seats) filter (where seat_kind = 'paid'),2),0)
  into report, revenue
  from classified;

  select coalesce(jsonb_agg(jsonb_build_object(
    'title',plan.title, 'seats',plan.sessions_count,
    'seat_price_byn',round(plan.price_byn / plan.sessions_count,2),
    'break_even_seats',ceil(total_expenses * plan.sessions_count / plan.price_byn)
  ) order by plan.price_byn / plan.sessions_count desc,plan.code),'[]'::jsonb) into tariffs
  from public.packages plan where plan.is_active and plan.price_byn > 0;

  return report || jsonb_build_object(
    'speaker_byn',expenses.speaker_byn,'fees_byn',expenses.fees_byn,'other_byn',expenses.other_byn,
    'revision',coalesce(expenses.revision,0), 'total_expenses_byn',total_expenses,
    'revenue_byn',revenue,'margin_byn',revenue-total_expenses,
    'capacity',meeting.max_participants, 'tariffs',tariffs,
    'state',case when meeting.status = 'cancelled' then 'cancelled' when elapsed then 'ended' else 'planned' end
  );
end;
$$;

create function lesichi_internal.admin_save_session_expenses(
  p_session_id uuid,p_revision integer,p_speaker_byn numeric,p_fees_byn numeric,p_other_byn numeric
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode = '42501';
  end if;
  if p_revision is null or p_revision < 0 or exists (
    select 1 from unnest(array[p_speaker_byn,p_fees_byn,p_other_byn]) as input(amount)
    where amount is not null and (not (amount between 0 and 99999999.99) or amount <> round(amount,2))
  ) then
    raise exception 'Проверь суммы расходов, укажи до двух знаков после запятой' using errcode = '22023';
  end if;

  if p_revision = 0 then
    insert into lesichi_internal.session_expenses(session_id,speaker_byn,fees_byn,other_byn)
    values (p_session_id,p_speaker_byn,p_fees_byn,p_other_byn)
    on conflict (session_id) do nothing;
  else
    update lesichi_internal.session_expenses
    set speaker_byn=p_speaker_byn, fees_byn=p_fees_byn, other_byn=p_other_byn, revision=revision+1
    where session_id=p_session_id and revision=p_revision;
  end if;
  if not found then
    raise exception 'Расходы уже изменились. Открой расчёт заново' using errcode = '40001';
  end if;
  return lesichi_internal.admin_session_finance(p_session_id);
end;
$$;

create function public.admin_session_finance(p_session_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.admin_session_finance(p_session_id);
$$;

create function public.admin_save_session_expenses(
  p_session_id uuid,p_revision integer,p_speaker_byn numeric,p_fees_byn numeric,p_other_byn numeric
)
returns jsonb language sql security invoker set search_path = '' as $$
  select lesichi_internal.admin_save_session_expenses(p_session_id,p_revision,p_speaker_byn,p_fees_byn,p_other_byn);
$$;

revoke all on function public.admin_session_finance(uuid),lesichi_internal.admin_session_finance(uuid),
  public.admin_save_session_expenses(uuid,integer,numeric,numeric,numeric),
  lesichi_internal.admin_save_session_expenses(uuid,integer,numeric,numeric,numeric) from public, anon, authenticated;
grant execute on function public.admin_session_finance(uuid),lesichi_internal.admin_session_finance(uuid),
  public.admin_save_session_expenses(uuid,integer,numeric,numeric,numeric),
  lesichi_internal.admin_save_session_expenses(uuid,integer,numeric,numeric,numeric) to authenticated;

notify pgrst, 'reload schema';
commit;
