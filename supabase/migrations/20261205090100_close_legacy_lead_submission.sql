begin;

-- The public inquiry form was replaced by account-based meeting booking.
revoke execute on function public.submit_lead(uuid,text,text,text,text,uuid,text) from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
