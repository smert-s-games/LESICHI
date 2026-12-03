create table lesichi_internal.purchase_promos (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'),
  discount_percent integer not null check (discount_percent between 1 and 100)
);
alter table lesichi_internal.purchase_promos enable row level security;
revoke all on lesichi_internal.purchase_promos from public, anon, authenticated;

alter table public.payments
  add column promo_id uuid references lesichi_internal.purchase_promos(id),
  add column promo_code text,
  add column promo_discount_percent integer,
  add column list_price_byn numeric(10,2),
  add constraint payments_promo_snapshot check (
    (promo_id is null and promo_code is null and promo_discount_percent is null and list_price_byn is null)
    or (
      promo_id is not null and promo_code is not null and promo_code ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'
      and promo_discount_percent is not null and promo_discount_percent between 1 and 100
      and list_price_byn is not null and list_price_byn >= 0
      and amount_byn = round(list_price_byn * (100 - promo_discount_percent) / 100, 2)
    )
  );
create index payments_promo_id_idx on public.payments(promo_id) where promo_id is not null;
create unique index payments_one_promo_per_account
  on public.payments(user_id, promo_id)
  where promo_id is not null and (status <> 'failed' or paid_at is not null);

-- Keep a discount spent after a paid order is refunded or marked failed.
create function lesichi_internal.keep_promo_paid_date()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.promo_id is not null then
    new.paid_at := coalesce(old.paid_at, new.paid_at,
      case when new.status = 'paid' or old.status = 'paid' then now() end);
  end if;
  return new;
end;
$$;
create trigger keep_promo_paid_date before update of status,paid_at on public.payments
for each row execute function lesichi_internal.keep_promo_paid_date();
revoke all on function lesichi_internal.keep_promo_paid_date() from public, anon, authenticated;

create function lesichi_internal.promo_quote(p_package text, p_promo text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  buyer uuid := (select auth.uid());
  offer public.packages%rowtype;
  discount lesichi_internal.purchase_promos%rowtype;
begin
  if buyer is null or not lesichi_internal.crm_has_account() then
    raise exception 'not authenticated' using errcode='42501';
  end if;
  select * into offer from public.packages where code=p_package and is_active;
  if not found then raise exception 'unknown package'; end if;
  select * into discount from lesichi_internal.purchase_promos where code=upper(btrim(p_promo));
  if not found then raise exception 'invalid promo'; end if;
  if exists (select 1 from public.payments p where p.user_id=buyer and p.promo_id=discount.id
    and (p.status<>'failed' or p.paid_at is not null)) then
    raise exception 'promo used';
  end if;
  return jsonb_build_object(
    'package_id',offer.id,'promo_id',discount.id,'code',discount.code,
    'price',offer.price_byn,'sessions',offer.sessions_count,'percent',discount.discount_percent,
    'total',round(offer.price_byn * (100 - discount.discount_percent) / 100, 2)
  );
end;
$$;

create function lesichi_internal.create_promo_order(
  p_package text,p_promo text,p_price numeric,p_sessions integer,p_percent integer,p_total numeric,p_request_id uuid
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  buyer uuid := (select auth.uid());
  offer jsonb;
  order_id uuid;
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

create function lesichi_internal.admin_list_purchase_promos()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'admin required' using errcode='42501';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(p) order by p.code),'[]'::jsonb) from lesichi_internal.purchase_promos p);
end;
$$;

create function lesichi_internal.admin_save_purchase_promo(p_id uuid,p_code text,p_percent integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  normalized text := upper(btrim(p_code));
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'admin required' using errcode='42501';
  end if;
  if normalized is null or normalized !~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'
    or p_percent is null or p_percent not between 1 and 100 then
    raise exception 'invalid promo settings';
  end if;
  if p_id is null then
    insert into lesichi_internal.purchase_promos(code,discount_percent) values (normalized,p_percent);
  else
    update lesichi_internal.purchase_promos set code=normalized,discount_percent=p_percent where id=p_id;
    if not found then raise exception 'invalid promo'; end if;
  end if;
end;
$$;

create function public.promo_order_quote(p_package text,p_promo text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.promo_quote(p_package,p_promo) - 'package_id' - 'promo_id';
$$;

create function public.create_promo_order(
  p_package text,p_promo text,p_price numeric,p_sessions integer,p_percent integer,p_total numeric,p_request_id uuid
)
returns uuid language sql security invoker set search_path = '' as $$
  select lesichi_internal.create_promo_order(p_package,p_promo,p_price,p_sessions,p_percent,p_total,p_request_id);
$$;

create function public.admin_list_purchase_promos()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.admin_list_purchase_promos();
$$;

create function public.admin_save_purchase_promo(p_id uuid,p_code text,p_percent integer)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.admin_save_purchase_promo(p_id,p_code,p_percent);
$$;

revoke all on function
  public.promo_order_quote(text,text),lesichi_internal.promo_quote(text,text),
  public.create_promo_order(text,text,numeric,integer,integer,numeric,uuid),
  lesichi_internal.create_promo_order(text,text,numeric,integer,integer,numeric,uuid),
  public.admin_list_purchase_promos(),lesichi_internal.admin_list_purchase_promos(),
  public.admin_save_purchase_promo(uuid,text,integer),lesichi_internal.admin_save_purchase_promo(uuid,text,integer)
from public, anon, authenticated;
grant execute on function
  public.promo_order_quote(text,text),lesichi_internal.promo_quote(text,text),
  public.create_promo_order(text,text,numeric,integer,integer,numeric,uuid),
  lesichi_internal.create_promo_order(text,text,numeric,integer,integer,numeric,uuid),
  public.admin_list_purchase_promos(),lesichi_internal.admin_list_purchase_promos(),
  public.admin_save_purchase_promo(uuid,text,integer),lesichi_internal.admin_save_purchase_promo(uuid,text,integer)
to authenticated;
