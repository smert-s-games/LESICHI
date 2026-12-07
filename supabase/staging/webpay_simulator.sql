begin;

-- Install only in lesichi-staging. The simulator is outside the production migration directory.
create or replace function public.staging_apply_webpay_event(
  p_payment_id uuid, p_buyer uuid, p_amount numeric, p_currency text,
  p_transaction_id text, p_status text
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  payment public.payments%rowtype;
begin
  if p_status is null or p_status not in ('pending','paid','failed')
    or p_transaction_id is distinct from ('mock-webpay-' || p_payment_id::text)
    or p_currency is distinct from 'BYN' or p_amount is null or p_amount <= 0 then
    raise exception 'Invalid simulated payment' using errcode = '22023';
  end if;

  select * into payment from public.payments where id = p_payment_id and user_id = p_buyer for update;
  if not found or payment.package_id is null or payment.currency is distinct from p_currency
    or payment.amount_byn is distinct from p_amount then
    raise exception 'Simulated payment does not match the order' using errcode = '22023';
  end if;

  if payment.provider = 'webpay_mock' and payment.provider_payment_id = p_transaction_id
    and payment.status = p_status then
    return jsonb_build_object('status',payment.status,'duplicate',true);
  end if;

  if payment.status <> 'pending'
    or payment.provider is null or payment.provider not in ('manual','webpay_mock')
    or (payment.provider_payment_id is not null and payment.provider_payment_id <> p_transaction_id)
    or exists (select 1 from public.user_packages where payment_id = payment.id) then
    raise exception 'Simulated payment cannot change this order' using errcode = '22023';
  end if;

  update public.payments set provider='webpay_mock', provider_payment_id=p_transaction_id, status=p_status
    where id=payment.id;
  return jsonb_build_object('status',p_status,'duplicate',false);
end;
$$;

revoke all on function public.staging_apply_webpay_event(uuid,uuid,numeric,text,text,text)
  from public, anon, authenticated;
grant execute on function public.staging_apply_webpay_event(uuid,uuid,numeric,text,text,text)
  to service_role;
notify pgrst, 'reload schema';

commit;
