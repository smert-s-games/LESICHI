begin;

alter table public.payments add column requested_session_id uuid references public.sessions(id) on delete set null;
create index payments_requested_session_by_user_idx on public.payments(user_id,created_at desc,id desc)
  where requested_session_id is not null;

create function lesichi_internal.create_order_for_session(
  p_code text, p_price numeric, p_sessions integer, p_request_id uuid, p_session_id uuid,
  p_promo text, p_percent integer, p_total numeric
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  buyer uuid := (select auth.uid());
  order_id uuid;
begin
  if buyer is null or not lesichi_internal.crm_has_account() then
    raise exception 'not authenticated' using errcode='42501';
  end if;
  if p_request_id is null or p_session_id is null then raise exception 'missing order context'; end if;

  if p_promo is null then
    order_id := public.create_order(p_code,p_price,p_sessions,p_request_id);
  else
    order_id := lesichi_internal.create_promo_order(
      p_code,p_promo,p_price,p_sessions,p_percent,p_total,p_request_id
    );
  end if;

  -- Remember a published future meeting. A seat is only taken by book_session.
  perform 1 from public.sessions
    where id=p_session_id and status in ('open','full') and starts_at>now() for key share;
  if found then
    update public.payments set requested_session_id=p_session_id
    where id=order_id and user_id=buyer and requested_session_id is null;
  end if;
  return order_id;
end;
$$;

create function public.create_order_for_session(
  p_code text, p_price numeric, p_sessions integer, p_request_id uuid, p_session_id uuid,
  p_promo text, p_percent integer, p_total numeric
)
returns uuid language sql security invoker set search_path = '' as $$
  select lesichi_internal.create_order_for_session(
    p_code,p_price,p_sessions,p_request_id,p_session_id,p_promo,p_percent,p_total
  );
$$;
revoke all on function public.create_order_for_session(text,numeric,integer,uuid,uuid,text,integer,numeric),
  lesichi_internal.create_order_for_session(text,numeric,integer,uuid,uuid,text,integer,numeric) from public, anon, authenticated;
grant execute on function public.create_order_for_session(text,numeric,integer,uuid,uuid,text,integer,numeric),
  lesichi_internal.create_order_for_session(text,numeric,integer,uuid,uuid,text,integer,numeric) to authenticated;

notify pgrst, 'reload schema';
commit;
