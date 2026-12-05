begin;

-- Keep the old RPC callable for cached profiles without granting a new credit.
create or replace function public.claim_welcome_session()
returns boolean language sql stable security invoker set search_path = '' as $$
  select false;
$$;

alter table public.packages add constraint active_packages_require_positive_price
  check (not is_active or price_byn > 0) not valid;
alter table lesichi_internal.purchase_promos add constraint purchase_promos_require_paid_balance
  check (discount_percent < 100) not valid;

-- Historical orders may still be read, retried and updated under their original terms.
create function lesichi_internal.require_positive_order_amount()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.amount_byn <= 0 then raise exception 'paid package required' using errcode = '23514'; end if;
  return new;
end;
$$;
create trigger require_positive_order_amount before insert on public.payments
  for each row execute function lesichi_internal.require_positive_order_amount();
revoke all on function lesichi_internal.require_positive_order_amount() from public, anon, authenticated;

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
  payable := round(offer.price_byn * (100 - discount.discount_percent) / 100, 2);
  if payable <= 0 then raise exception 'invalid promo'; end if;
  if exists (select 1 from public.payments p where p.user_id=buyer and p.promo_id=discount.id
    and (p.status<>'failed' or p.paid_at is not null)) then
    raise exception 'promo used';
  end if;
  return jsonb_build_object(
    'package_id',offer.id,'promo_id',discount.id,'code',discount.code,
    'price',offer.price_byn,'sessions',offer.sessions_count,'percent',discount.discount_percent,
    'total',payable
  );
end;
$$;

notify pgrst, 'reload schema';
commit;
