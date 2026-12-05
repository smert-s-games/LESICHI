begin;

create table public.customer_balance_history (
  id uuid primary key,
  user_id uuid not null,
  user_package_id uuid not null,
  actor_id uuid not null,
  actor_label text not null,
  operation text not null check (operation in ('adjustment','grant')),
  balance_before integer not null check (balance_before >= 0),
  balance_after integer not null check (balance_after >= 0),
  reason text not null check (char_length(btrim(reason, E' \t\n\r')) between 1 and 500),
  created_at timestamptz not null default now()
);
create index customer_balance_history_user_idx
  on public.customer_balance_history(user_id, created_at desc, id desc);
alter table public.customer_balance_history enable row level security;
revoke all on public.customer_balance_history from public, anon, authenticated;
grant select on public.customer_balance_history to authenticated;
create policy "customer_balance_history_admin_read"
  on public.customer_balance_history for select to authenticated
  using ((select public.is_admin()));

create function lesichi_internal.admin_adjust_customer_balance(
  p_package_id uuid, p_expected_sessions_left integer, p_sessions_left integer, p_reason text, p_request_id uuid
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  change_reason text := nullif(btrim(p_reason, E' \t\n\r'), '');
  pack public.user_packages%rowtype;
  previous public.customer_balance_history%rowtype;
  actor_name text;
begin
  if actor is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode = '42501';
  end if;
  if p_request_id is null or change_reason is null or char_length(change_reason) > 500 then
    raise exception 'Укажи причину изменения длиной до 500 символов';
  end if;

  select * into pack from public.user_packages where id = p_package_id for update;
  if not found then raise exception 'Пакет не найден'; end if;

  select * into previous from public.customer_balance_history where id = p_request_id;
  if found then
    if previous.actor_id = actor and previous.user_package_id = pack.id
      and previous.operation = 'adjustment' and previous.balance_before = p_expected_sessions_left
      and previous.balance_after = p_sessions_left and previous.reason = change_reason then
      return previous.id;
    end if;
    raise exception 'Идентификатор изменения уже использован';
  end if;

  if pack.sessions_left is distinct from p_expected_sessions_left then
    raise exception 'Остаток изменился. Обнови данные клиента и попробуй снова';
  end if;
  if p_sessions_left is null or p_sessions_left not between 0 and pack.sessions_total
    or (p_sessions_left > 0 and exists (
      select 1 from public.payments where id = pack.payment_id and status in ('refunded','failed')
    )) then
    raise exception 'Этот остаток нельзя установить для выбранного пакета';
  end if;
  if pack.sessions_left = p_sessions_left then return null; end if;

  select nullif(btrim(email), '') into actor_name from auth.users where id = actor;

  update public.user_packages set sessions_left = p_sessions_left where id = pack.id;
  insert into public.customer_balance_history(
    id, user_id, user_package_id, actor_id, actor_label, operation, balance_before, balance_after, reason
  ) values (p_request_id, pack.user_id, pack.id, actor, coalesce(actor_name, actor::text),
    'adjustment', pack.sessions_left, p_sessions_left, change_reason);
  return p_request_id;
end;
$$;

create function lesichi_internal.admin_grant_customer_credits(
  p_user_id uuid, p_sessions integer, p_reason text, p_request_id uuid
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  change_reason text := nullif(btrim(p_reason, E' \t\n\r'), '');
  actor_name text;
begin
  if actor is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode = '42501';
  end if;
  if p_request_id is null or change_reason is null or char_length(change_reason) > 500 then
    raise exception 'Укажи причину изменения длиной до 500 символов';
  end if;
  if p_sessions is null or p_sessions < 1 then raise exception 'Укажи количество занятий'; end if;

  insert into public.user_packages(id,user_id,package_id,sessions_total,sessions_left,source)
  values (p_request_id,p_user_id,(select id from public.packages where code = 'single'),p_sessions,p_sessions,'admin')
  on conflict (id) do nothing;
  if not found then
    if exists (
      select 1 from public.customer_balance_history where id = p_request_id and actor_id = actor
      and operation = 'grant' and user_id = p_user_id and balance_after = p_sessions and reason = change_reason
    ) then return p_request_id; end if;
    raise exception 'Идентификатор начисления уже использован';
  end if;

  select nullif(btrim(email), '') into actor_name from auth.users where id = actor;

  insert into public.customer_balance_history(
    id, user_id, user_package_id, actor_id, actor_label, operation, balance_before, balance_after, reason
  ) values (p_request_id, p_user_id, p_request_id, actor, coalesce(actor_name, actor::text),
    'grant', 0, p_sessions, change_reason);
  return p_request_id;
end;
$$;

-- Cancellation already checks the administrator role and uses qualified tables.
-- It needs to restore credits after browser-level package writes are closed.
alter function public.admin_cancel_session(uuid,integer) security definer;
drop policy if exists "user_packages_admin_write" on public.user_packages;
revoke insert, update, delete, truncate on public.user_packages from public, anon, authenticated;
revoke all on function public.admin_update_customer_balance(uuid,integer) from public, anon, authenticated;

create function public.admin_adjust_customer_balance(
  p_package_id uuid, p_expected_sessions_left integer, p_sessions_left integer, p_reason text, p_request_id uuid
)
returns uuid language sql security invoker set search_path = '' as $$
  select lesichi_internal.admin_adjust_customer_balance(
    p_package_id, p_expected_sessions_left, p_sessions_left, p_reason, p_request_id
  );
$$;

create function public.admin_grant_customer_credits(
  p_user_id uuid, p_sessions integer, p_reason text, p_request_id uuid
)
returns uuid language sql security invoker set search_path = '' as $$
  select lesichi_internal.admin_grant_customer_credits(p_user_id, p_sessions, p_reason, p_request_id);
$$;

revoke all on function public.admin_adjust_customer_balance(uuid,integer,integer,text,uuid),
  public.admin_grant_customer_credits(uuid,integer,text,uuid),
  lesichi_internal.admin_adjust_customer_balance(uuid,integer,integer,text,uuid),
  lesichi_internal.admin_grant_customer_credits(uuid,integer,text,uuid) from public, anon, authenticated;
grant execute on function public.admin_adjust_customer_balance(uuid,integer,integer,text,uuid),
  public.admin_grant_customer_credits(uuid,integer,text,uuid),
  lesichi_internal.admin_adjust_customer_balance(uuid,integer,integer,text,uuid),
  lesichi_internal.admin_grant_customer_credits(uuid,integer,text,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
