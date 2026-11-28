alter table public.payments add column sessions_count integer check (sessions_count > 0);

create function public.create_order(
  p_code text, p_expected_price numeric, p_expected_sessions integer, p_request_id uuid
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  buyer uuid := auth.uid();
  offer public.packages%rowtype;
  order_id uuid;
begin
  if buyer is null then raise exception 'not authenticated'; end if;

  -- Serialize requests from one buyer, including retries after a lost response.
  perform 1 from public.profiles where id = buyer for no key update;
  select p.id into order_id
  from public.payments p
  join public.packages plan on plan.id = p.package_id
  where p.id = p_request_id and p.user_id = buyer and plan.code = p_code
    and p.amount_byn = p_expected_price and p.sessions_count = p_expected_sessions;
  if found then return order_id; end if;

  select * into offer from public.packages where code = p_code and is_active;
  if not found then raise exception 'unknown package'; end if;
  if (p_expected_price is not null and p_expected_price <> offer.price_byn)
    or (p_expected_sessions is not null and p_expected_sessions <> offer.sessions_count) then
    raise exception 'offer changed';
  end if;
  if (select count(*) from public.payments where user_id = buyer and status = 'pending') >= 5 then
    raise exception 'too many pending orders';
  end if;

  insert into public.payments (id,user_id,package_id,amount_byn,sessions_count,status,provider)
  values (coalesce(p_request_id, gen_random_uuid()),buyer,offer.id,offer.price_byn,offer.sessions_count,'pending','manual')
  on conflict (id) do nothing returning id into order_id;
  if not found then raise exception 'could not create order'; end if;
  return order_id;
end;
$$;

-- Older copies of the checkout still use the one-parameter call.
create or replace function public.create_order(p_code text)
returns uuid language sql security invoker set search_path = '' as $$
  select public.create_order(p_code, null::numeric, null::integer, null::uuid);
$$;

revoke all on function public.create_order(text,numeric,integer,uuid) from public, anon;
grant execute on function public.create_order(text,numeric,integer,uuid) to authenticated;

create or replace function public.payments_apply_status()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  credits integer;
begin
  if new.status = 'paid' and old.status <> 'paid' and new.package_id is not null then
    if not exists (select 1 from public.user_packages where payment_id = new.id) then
      -- Historical orders created before the snapshot column still use the catalog.
      credits := coalesce(new.sessions_count, (select sessions_count from public.packages where id = new.package_id));
      insert into public.user_packages (user_id,package_id,sessions_total,sessions_left,source,payment_id)
      values (new.user_id,new.package_id,credits,credits,'purchase',new.id);
    end if;
  elsif new.status in ('refunded','failed') and old.status = 'paid' then
    update public.user_packages set sessions_left = 0 where payment_id = new.id;
  end if;
  return new;
end;
$$;

create function public.keep_refunded_package_empty()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.payments where id = old.payment_id and status in ('refunded','failed')) then
    new.sessions_left := 0;
  end if;
  return new;
end;
$$;

create trigger keep_refunded_package_empty
before update of sessions_left on public.user_packages
for each row when (old.payment_id is not null and new.sessions_left > old.sessions_left)
execute function public.keep_refunded_package_empty();

revoke all on function public.keep_refunded_package_empty() from public, anon, authenticated;

notify pgrst, 'reload schema';
