-- Client roles never manage table structure or bulk clearing.
-- Keep RLS and all per-row access unchanged. Include only LESICHI objects.
do $$
declare item record;
begin
 for item in select c.relname from pg_class c
 where c.relnamespace='public'::regnamespace and c.relkind in ('r','p')
 and c.relname in ('account_role_history','admin_users','bookings','crm_clients',
 'customer_balance_history','english_progress','leads','packages','payments',
 'profiles','session_links','sessions','speakers','support_messages','support_reads',
 'support_threads','user_packages','welcome_claims')
 loop
   execute format('revoke truncate, trigger, references on table public.%I from anon, authenticated',item.relname);
 end loop;
end $$;
