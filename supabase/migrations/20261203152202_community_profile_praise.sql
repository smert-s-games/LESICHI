create table lesichi_internal.community_praises (
  giver_id uuid not null references lesichi_internal.community_profiles(user_id) on delete cascade,
  recipient_id uuid not null references lesichi_internal.community_profiles(user_id) on delete cascade,
  primary key (giver_id, recipient_id),
  check (giver_id <> recipient_id)
);
create index community_praises_recipient_idx on lesichi_internal.community_praises(recipient_id);
alter table lesichi_internal.community_praises enable row level security;
revoke all on lesichi_internal.community_praises from public, anon, authenticated;

create function lesichi_internal.community_praise(p_username text, p_enabled boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  subject uuid;
  eligible boolean;
begin
  if viewer is null or not lesichi_internal.crm_has_account() then return null; end if;
  select p.user_id into subject
  from lesichi_internal.community_profiles p
  where (p_username is null and p.user_id=viewer)
    or (p.username=lower(btrim(p_username))
      and (p.user_id=viewer or (p.visible_to_club and not p.hidden_by_admin)));
  if subject is null then return null; end if;

  eligible := subject<>viewer and exists (
    select 1 from lesichi_internal.community_profiles p where p.user_id=viewer
  );
  if p_enabled is not null then
    if not eligible then raise exception 'Нельзя поставить похвалу этому профилю' using errcode='42501'; end if;
    if p_enabled then
      insert into lesichi_internal.community_praises(giver_id,recipient_id) values (viewer,subject)
      on conflict do nothing;
    else
      delete from lesichi_internal.community_praises where giver_id=viewer and recipient_id=subject;
    end if;
  end if;
  return (
    select jsonb_build_object('total',count(*),'given',coalesce(bool_or(giver_id=viewer),false),'can_praise',eligible)
    from lesichi_internal.community_praises where recipient_id=subject
  );
end;
$$;

create function public.community_praise(p_username text, p_enabled boolean)
returns jsonb language sql security invoker set search_path = '' as $$
  select lesichi_internal.community_praise(p_username,p_enabled);
$$;

revoke all on function lesichi_internal.community_praise(text,boolean),public.community_praise(text,boolean)
  from public, anon, authenticated;
grant execute on function lesichi_internal.community_praise(text,boolean),public.community_praise(text,boolean)
  to authenticated;
