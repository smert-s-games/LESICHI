begin;

-- Apply after the published checkout calls protected-checkout.
-- Keep the simulator's separate testing project on its original RPCs.
revoke execute on function
  public.create_checkout_order(text,numeric,integer,uuid,uuid,text,integer,numeric,text),
  public.create_order(text,numeric,integer,uuid),
  public.create_order(text),
  public.create_order_for_session(text,numeric,integer,uuid,uuid,text,integer,numeric),
  public.create_promo_order(text,text,numeric,integer,integer,numeric,uuid),
  lesichi_internal.create_checkout_order(text,numeric,integer,uuid,uuid,text,integer,numeric,text),
  lesichi_internal.create_order_for_session(text,numeric,integer,uuid,uuid,text,integer,numeric),
  lesichi_internal.create_promo_order(text,text,numeric,integer,integer,numeric,uuid)
from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
