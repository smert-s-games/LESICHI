begin;

-- Edge Functions authenticate the customer before calling this server-only entry point.
create function public.create_verified_checkout_order(
  p_buyer uuid, p_code text, p_price numeric, p_sessions integer, p_request_id uuid,
  p_session_id uuid, p_promo text, p_percent integer, p_total numeric, p_source text
)
returns uuid language plpgsql security invoker set search_path = '' as $$
begin
  if p_buyer is null then raise insufficient_privilege using message = 'not authenticated'; end if;
  perform set_config('request.jwt.claim.sub', p_buyer::text, true);
  return lesichi_internal.create_checkout_order(
    p_code, p_price, p_sessions, p_request_id, p_session_id, p_promo, p_percent, p_total, p_source
  );
end;
$$;

revoke all on function public.create_verified_checkout_order(uuid,text,numeric,integer,uuid,uuid,text,integer,numeric,text)
  from public, anon, authenticated;
grant usage on schema lesichi_internal to service_role;
grant execute on function lesichi_internal.create_checkout_order(text,numeric,integer,uuid,uuid,text,integer,numeric,text),
  public.create_verified_checkout_order(uuid,text,numeric,integer,uuid,uuid,text,integer,numeric,text) to service_role;

notify pgrst, 'reload schema';
commit;
