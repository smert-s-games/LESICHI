begin;
-- No browser operation uses this ledger. Server-side grants and historical rows stay intact.
set local lock_timeout = '4s';
revoke all on public.welcome_claims from public, anon, authenticated;

-- The existing SELECT rules already include staff. Replacing admin ALL with
-- command-specific rules avoids evaluating a second SELECT policy for every role.
-- Keep private meeting access separate: only authenticated callers can read bookings.
alter policy sessions_select_public on public.sessions
  using (status <> 'draft' or (select public.is_admin()));
alter policy sessions_select_private on public.sessions
  using (exists (select 1 from public.bookings b
    where b.session_id=sessions.id and b.user_id=(select auth.uid())));
alter policy bookings_select_own on public.bookings
  using (user_id=(select auth.uid()) or (select public.is_admin()));
alter policy packages_select_all on public.packages
  using (is_active or (select public.is_admin()));
alter policy speakers_select_public on public.speakers
  using (is_active or (select public.is_admin()));
alter policy session_links_select on public.session_links
  using ((select public.is_admin()) or exists (
    select 1 from public.bookings b where b.session_id=session_links.session_id
      and b.user_id=(select auth.uid()) and b.status='booked'
  ));

do $$
declare p record;
begin
  for p in select * from (values
    ('bookings','bookings_admin_write'),('packages','packages_admin_all'),
    ('sessions','sessions_admin_write'),('session_links','session_links_admin_write'),
    ('speakers','speakers_admin_write')) as rules(tbl,rule_name)
  loop
    if not exists (select 1 from pg_catalog.pg_policies
      where schemaname='public' and tablename=p.tbl and policyname=p.rule_name
        and cmd='ALL' and permissive='PERMISSIVE' and roles='{public}'
        and qual in ('is_admin()','public.is_admin()') and with_check=qual) then
      raise exception 'Unexpected staff policy on %',p.tbl;
    end if;
    execute format('create policy %I on public.%I for insert with check ((select public.is_admin()))',
      p.tbl||'_staff_insert',p.tbl);
    execute format('create policy %I on public.%I for update using ((select public.is_admin())) with check ((select public.is_admin()))',
      p.tbl||'_staff_update',p.tbl);
    execute format('create policy %I on public.%I for delete using ((select public.is_admin()))',
      p.tbl||'_staff_delete',p.tbl);
    execute format('drop policy %I on public.%I',p.rule_name,p.tbl);
  end loop;
end $$;

-- Two permissive UPDATE policies were OR-ed independently for USING and WITH CHECK.
create policy profiles_update_self_or_admin on public.profiles for update
  using (id=(select auth.uid()) or (select public.is_admin()))
  with check (id=(select auth.uid()) or (select public.is_admin()));
drop policy profiles_update_admin on public.profiles;
drop policy profiles_update_own on public.profiles;
commit;
