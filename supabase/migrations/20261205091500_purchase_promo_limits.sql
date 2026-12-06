begin;

alter table lesichi_internal.purchase_promos
  add column valid_through date check (isfinite(valid_through)),
  add column max_uses integer check (max_uses > 0);

create function lesichi_internal.promo_usage_count(p_promo_id uuid)
returns bigint language sql stable set search_path = '' as $$
  select count(*) from public.payments
  where promo_id=p_promo_id and (status <> 'failed' or paid_at is not null);
$$;
revoke all on function lesichi_internal.promo_usage_count(uuid) from public, anon, authenticated;

create or replace function lesichi_internal.promo_quote(p_package text, p_promo text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  buyer uuid := (select auth.uid());
  offer public.packages%rowtype;
  discount lesichi_internal.purchase_promos%rowtype;
  payable numeric;
begin
  if buyer is null or not lesichi_internal.crm_has_account() then
    raise exception 'not authenticated' using errcode='42501';
  end if;
  select * into offer from public.packages where code=p_package and is_active;
  if not found then raise exception 'unknown package'; end if;
  select * into discount from lesichi_internal.purchase_promos where code=upper(btrim(p_promo));
  if not found then raise exception 'invalid promo'; end if;
  if discount.valid_through is not null and (now() at time zone 'Europe/Minsk')::date > discount.valid_through then
    raise exception 'promo expired';
  end if;
  payable := round(offer.price_byn * (100 - discount.discount_percent) / 100, 2);
  if payable <= 0 then raise exception 'invalid promo'; end if;
  if exists (select 1 from public.payments p where p.user_id=buyer and p.promo_id=discount.id
    and (p.status<>'failed' or p.paid_at is not null)) then
    raise exception 'promo used';
  end if;
  if discount.max_uses is not null and lesichi_internal.promo_usage_count(discount.id) >= discount.max_uses then
    raise exception 'promo exhausted';
  end if;
  return jsonb_build_object(
    'package_id',offer.id,'promo_id',discount.id,'code',discount.code,
    'price',offer.price_byn,'sessions',offer.sessions_count,'percent',discount.discount_percent,
    'total',payable
  );
end;
$$;

create or replace function lesichi_internal.create_promo_order(
  p_package text,p_promo text,p_price numeric,p_sessions integer,p_percent integer,p_total numeric,p_request_id uuid
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  buyer uuid := (select auth.uid());
  offer jsonb;
  order_id uuid;
  valid_through date;
begin
  if buyer is null or not lesichi_internal.crm_has_account() then
    raise exception 'not authenticated' using errcode='42501';
  end if;
  if p_request_id is null then raise exception 'missing request id'; end if;
  perform 1 from public.profiles where id=buyer for no key update;
  select p.id into order_id from public.payments p
  join public.packages plan on plan.id=p.package_id
  where p.id=p_request_id and p.user_id=buyer and plan.code=p_package
    and p.promo_code=upper(btrim(p_promo)) and p.list_price_byn=p_price
    and p.promo_discount_percent=p_percent and p.sessions_count=p_sessions and p.amount_byn=p_total;
  if found then return order_id; end if;
  -- All checkouts for a code serialize before reading the remaining quota.
  select d.valid_through into valid_through from lesichi_internal.purchase_promos d
  where d.code=upper(btrim(p_promo)) for no key update;
  if not found then raise exception 'invalid promo'; end if;
  if valid_through is not null and (clock_timestamp() at time zone 'Europe/Minsk')::date > valid_through then
    raise exception 'promo expired';
  end if;
  offer := lesichi_internal.promo_quote(p_package,p_promo);
  if p_price is distinct from (offer->>'price')::numeric or p_sessions is distinct from (offer->>'sessions')::integer
    or p_percent is distinct from (offer->>'percent')::integer or p_total is distinct from (offer->>'total')::numeric then
    raise exception 'offer changed';
  end if;
  if (select count(*) from public.payments where user_id=buyer and status='pending') >= 5 then
    raise exception 'too many pending orders';
  end if;
  insert into public.payments(id,user_id,package_id,amount_byn,sessions_count,status,provider,promo_id,promo_code,promo_discount_percent,list_price_byn)
  values (p_request_id,buyer,(offer->>'package_id')::uuid,p_total,p_sessions,'pending','manual',
    (offer->>'promo_id')::uuid,offer->>'code',p_percent,p_price)
  on conflict (id) do nothing returning id into order_id;
  if not found then raise exception 'could not create order'; end if;
  return order_id;
end;
$$;

-- An unpaid failure releases its reservation. Correcting it later needs a new slot.
create function lesichi_internal.check_promo_reactivation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  allowed integer;
begin
  select max_uses into allowed from lesichi_internal.purchase_promos
  where id=old.promo_id for no key update;
  if allowed is not null and lesichi_internal.promo_usage_count(old.promo_id) >= allowed then
    raise exception 'Лимит применений промокода исчерпан';
  end if;
  return new;
end;
$$;
create trigger check_promo_reactivation before update of status on public.payments
  for each row when (old.promo_id is not null and old.status='failed' and old.paid_at is null and new.status<>'failed')
  execute function lesichi_internal.check_promo_reactivation();
revoke all on function lesichi_internal.check_promo_reactivation() from public, anon, authenticated;

create or replace function lesichi_internal.admin_list_purchase_promos()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'admin required' using errcode='42501';
  end if;
  return (select coalesce(jsonb_agg(
    to_jsonb(p) || jsonb_build_object('uses',lesichi_internal.promo_usage_count(p.id)) order by p.code
  ),'[]'::jsonb) from lesichi_internal.purchase_promos p);
end;
$$;

create function lesichi_internal.admin_save_purchase_promo_limits(
  p_id uuid,p_code text,p_percent integer,p_valid_through date,p_max_uses integer
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  promo_id uuid;
begin
  perform lesichi_internal.admin_save_purchase_promo(p_id,p_code,p_percent);
  select id into promo_id from lesichi_internal.purchase_promos
  where code=upper(btrim(p_code));
  if p_max_uses is not null and (p_max_uses < 1 or p_max_uses < lesichi_internal.promo_usage_count(promo_id)) then
    raise exception 'Лимит должен быть положительным и не меньше уже занятых применений';
  end if;
  update lesichi_internal.purchase_promos
  set valid_through=p_valid_through,max_uses=p_max_uses where id=promo_id;
end;
$$;

create function public.admin_save_purchase_promo(
  p_id uuid,p_code text,p_percent integer,p_valid_through date,p_max_uses integer
)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.admin_save_purchase_promo_limits(p_id,p_code,p_percent,p_valid_through,p_max_uses);
$$;
revoke all on function public.admin_save_purchase_promo(uuid,text,integer,date,integer),
  lesichi_internal.admin_save_purchase_promo_limits(uuid,text,integer,date,integer) from public, anon, authenticated;
grant execute on function public.admin_save_purchase_promo(uuid,text,integer,date,integer),
  lesichi_internal.admin_save_purchase_promo_limits(uuid,text,integer,date,integer) to authenticated;

notify pgrst, 'reload schema';
commit;
