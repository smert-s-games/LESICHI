begin;

create table lesichi_internal.admin_security_settings (
  singleton boolean primary key default true check (singleton),
  require_mfa boolean not null default false
);

insert into lesichi_internal.admin_security_settings default values;
alter table lesichi_internal.admin_security_settings enable row level security;
revoke all on lesichi_internal.admin_security_settings from public, anon, authenticated;

-- Enable after all admins have successfully enrolled TOTP in the matching frontend.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.admin_users where user_id = (select auth.uid())
  ) and (
    coalesce((select (auth.jwt()->>'aal') = 'aal2'), false)
    or exists (
      select 1 from lesichi_internal.admin_security_settings where not require_mfa
    )
  );
$$;

notify pgrst, 'reload schema';
commit;
