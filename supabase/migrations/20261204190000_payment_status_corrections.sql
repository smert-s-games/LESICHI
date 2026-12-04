begin;

create table lesichi_internal.held_payment_credits (
  user_package_id uuid primary key references public.user_packages(id) on delete cascade,
  sessions_left integer not null check (sessions_left >= 0)
);

create table lesichi_internal.payment_status_history (
  id bigint generated always as identity primary key,
  payment_id uuid not null references public.payments(id),
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  previous_status text not null,
  new_status text not null,
  is_correction boolean not null,
  reason text not null,
  legacy_sessions_left integer
);

alter table lesichi_internal.held_payment_credits enable row level security;
alter table lesichi_internal.payment_status_history enable row level security;
revoke all on lesichi_internal.held_payment_credits, lesichi_internal.payment_status_history
  from public, anon, authenticated;

create or replace function public.payments_apply_status()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  credits integer;
begin
  if new.status = 'paid' and old.status <> 'paid' and new.package_id is not null then
    if not exists (select 1 from public.user_packages where payment_id = new.id) then
      credits := coalesce(new.sessions_count, (select sessions_count from public.packages where id = new.package_id));
      insert into public.user_packages (user_id,package_id,sessions_total,sessions_left,source,payment_id)
      values (new.user_id,new.package_id,credits,credits,'purchase',new.id);
    else
      update public.user_packages p set sessions_left = least(p.sessions_total, held.sessions_left)
      from lesichi_internal.held_payment_credits held
      where p.payment_id = new.id and p.id = held.user_package_id;

      delete from lesichi_internal.held_payment_credits held
      using public.user_packages p
      where p.payment_id = new.id and p.id = held.user_package_id;
    end if;
  elsif new.status in ('refunded','failed') and old.status = 'paid' then
    insert into lesichi_internal.held_payment_credits(user_package_id, sessions_left)
    select id, sessions_left from public.user_packages where payment_id = new.id;
    update public.user_packages set sessions_left = 0 where payment_id = new.id;
  end if;
  return new;
end;
$$;

create or replace function public.keep_refunded_package_empty()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.payments where id = old.payment_id and status in ('refunded','failed')) then
    -- Booking cancellations can return credits while the package is suspended.
    update lesichi_internal.held_payment_credits
    set sessions_left = least(old.sessions_total, sessions_left + (new.sessions_left - old.sessions_left))
    where user_package_id = old.id;
    new.sessions_left := 0;
  end if;
  return new;
end;
$$;

create function public.admin_change_payment_status(
  p_payment_id uuid, p_expected_status text, p_status text, p_correction boolean,
  p_reason text, p_legacy_sessions_left integer default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  payment public.payments%rowtype;
  reason text := nullif(btrim(p_reason), '');
  missing_package public.user_packages%rowtype;
begin
  if actor is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode = '42501';
  end if;
  if p_status is null or p_correction is null then
    raise exception 'Укажи новый статус оплаты';
  end if;

  select * into payment from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Заказ не найден'; end if;
  if payment.status = p_status then return payment.id; end if;
  if payment.status is distinct from p_expected_status then
    raise exception 'Статус заказа изменился. Обнови страницу';
  end if;

  if p_correction then
    if not ((payment.status = 'paid' and p_status = 'failed') or
            (payment.status in ('failed','refunded') and p_status = 'paid')) then
      raise exception 'Это исправление статуса недоступно';
    end if;
  elsif not ((payment.status = 'pending' and p_status in ('paid','failed')) or
             (payment.status = 'paid' and p_status = 'refunded')) then
    raise exception 'Этот переход статуса недоступен';
  end if;

  if reason is null or char_length(reason) > 500 then
    raise exception 'Укажи причину изменения длиной до 500 символов';
  end if;

  -- Lock balances before changing the status, so concurrent bookings and
  -- cancellations either finish first or see the final package state.
  perform 1 from public.user_packages where payment_id = payment.id order by id for update;

  if p_correction and p_status = 'paid' then
    select p.* into missing_package from public.user_packages p
    where p.payment_id = payment.id and not exists (
      select 1 from lesichi_internal.held_payment_credits held where held.user_package_id = p.id
    ) order by p.id limit 1;

    if found then
      if (select count(*) from public.user_packages where payment_id = payment.id) <> 1 then
        raise exception 'У заказа несколько пакетов. Сначала сверь их остатки';
      end if;
      if p_legacy_sessions_left is null then
        raise exception 'Для старого заказа нужен сверенный остаток' using errcode = 'LSP01';
      end if;
      if p_legacy_sessions_left not between 0 and missing_package.sessions_total then
        raise exception 'Сверенный остаток должен быть от 0 до %', missing_package.sessions_total;
      end if;
      insert into lesichi_internal.held_payment_credits(user_package_id, sessions_left)
      values (missing_package.id, p_legacy_sessions_left);
    elsif p_legacy_sessions_left is not null then
      raise exception 'У заказа есть сохранённый остаток. Обнови страницу';
    end if;
  elsif p_legacy_sessions_left is not null then
    raise exception 'Для этого перехода ручной остаток недоступен';
  end if;

  update public.payments set status = p_status where id = payment.id;
  insert into lesichi_internal.payment_status_history(
    payment_id, changed_by, previous_status, new_status, is_correction, reason, legacy_sessions_left
  ) values (payment.id, actor, payment.status, p_status, p_correction, reason, p_legacy_sessions_left);
  return payment.id;
end;
$$;

drop policy if exists "payments_admin_update" on public.payments;
drop policy if exists "payments_admin_insert" on public.payments;
revoke insert, update on public.payments from public, anon, authenticated;
revoke all on function public.admin_change_payment_status(uuid,text,text,boolean,text,integer) from public, anon;
grant execute on function public.admin_change_payment_status(uuid,text,text,boolean,text,integer) to authenticated;

notify pgrst, 'reload schema';
commit;
