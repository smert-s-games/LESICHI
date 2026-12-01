alter table public.crm_clients add column archived_at timestamptz;

create function lesichi_internal.crm_deletion_reason(p_user_id uuid)
returns text language sql stable security invoker set search_path = '' as $$
  select case
    when exists(select 1 from public.admin_users a where a.user_id=p_user_id)
      then 'Аккаунт администратора защищён.'
    when exists(select 1 from lesichi_internal.speaker_accounts a where a.user_id=p_user_id)
      then 'Сначала сними роль спикера.'
    when exists(select 1 from public.bookings b where b.user_id=p_user_id)
      or exists(select 1 from public.payments p where p.user_id=p_user_id)
      or exists(select 1 from public.user_packages p where p.user_id=p_user_id and p.source is distinct from 'welcome')
      or exists(select 1 from public.support_threads t where t.profile_id=p_user_id)
      then 'Для аккаунта с историей записей, покупок или поддержки доступен архив.'
    when exists(select 1 from storage.objects o where o.owner_id=p_user_id::text
      or (o.bucket_id='community-avatars' and o.name=p_user_id::text||'/avatar.webp'))
      then 'Аккаунт хранит файлы. Удали их из профиля перед удалением аккаунта.'
  end;
$$;

create function lesichi_internal.crm_user_list(p_query text,p_level text,p_stage text,p_role text,
  p_state text,p_profile_id uuid,p_offset integer)
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  needle text := lower(btrim(left(coalesce(p_query,''),160)));
  handle text := ltrim(needle,'@');
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode='42501';
  end if;
  return query
    with matches as (
      select v.*,c.archived_at, social.username,u.email as login_email,
        a.user_id is not null as is_admin,s.user_id is not null as is_speaker
      from public.crm_client_overview v
      join auth.users u on u.id=v.profile_id
      left join public.crm_clients c on c.profile_id=v.profile_id
      left join lesichi_internal.community_profiles social on social.user_id=v.profile_id
      left join public.admin_users a on a.user_id=v.profile_id
      left join lesichi_internal.speaker_accounts s on s.user_id=v.profile_id
      where (p_profile_id is not null and v.profile_id=p_profile_id) or (
        p_profile_id is null
        and (p_state='all' or (p_state='active' and c.archived_at is null)
          or (p_state='archived' and c.archived_at is not null))
        and (needle='' or strpos(lower(coalesce(v.full_name,'')),needle)>0
          or strpos(lower(coalesce(v.email,'')),needle)>0 or strpos(lower(coalesce(u.email,'')),needle)>0
          or (handle<>'' and strpos(lower(ltrim(btrim(coalesce(v.telegram,'')),'@')),handle)>0)
          or (handle<>'' and strpos(coalesce(social.username,''),handle)>0))
        and (nullif(p_level,'') is null or coalesce(v.level,'unknown')=p_level)
        and (nullif(p_stage,'') is null or coalesce(v.stage_override,v.suggested_stage)=p_stage)
        and (nullif(p_role,'') is null or (p_role='admin' and a.user_id is not null)
          or (p_role='speaker' and s.user_id is not null)
          or (p_role='member' and a.user_id is null and s.user_id is null))
      )
      order by v.created_at desc,v.profile_id
      limit 31 offset greatest(coalesce(p_offset,0),0)
    )
    select to_jsonb(m) || jsonb_build_object('deletion_reason',
      case when p_profile_id is not null then lesichi_internal.crm_deletion_reason(m.profile_id) end)
    from matches m
    order by m.created_at desc,m.profile_id;
end;
$$;

create function lesichi_internal.crm_archive_user(p_user_id uuid,p_archived boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode='42501';
  end if;
  if p_archived is null or not exists(select 1 from public.profiles p where p.id=p_user_id) then
    raise exception 'Пользователь не найден';
  end if;
  insert into public.crm_clients(profile_id,archived_at)
  values (p_user_id,case when p_archived then now() end)
  on conflict(profile_id) do update set archived_at=excluded.archived_at;
end;
$$;

create function lesichi_internal.crm_delete_user(p_user_id uuid,p_confirmation text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  login_email text;
  blocked text;
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode='42501';
  end if;
  select u.email into login_email from auth.users u where u.id=p_user_id for update;
  if not found then return; end if;
  perform 1 from public.profiles p where p.id=p_user_id for update;
  if not found then raise exception 'Пользователь не найден'; end if;
  if lower(btrim(coalesce(p_confirmation,''))) <> lower(coalesce(nullif(login_email,''),p_user_id::text)) then
    raise exception 'Подтверждение не совпадает с аккаунтом';
  end if;
  blocked := lesichi_internal.crm_deletion_reason(p_user_id);
  if blocked is not null then raise exception '%',blocked; end if;
  delete from auth.users where id=p_user_id;
end;
$$;

-- An issued token may outlive deletion from Auth. Club visibility requires a current account.
create function lesichi_internal.crm_has_account()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from auth.users u where u.id=(select auth.uid()));
$$;

-- Serialize avatar writes with account deletion so an upload cannot leave an orphan.
create function lesichi_internal.crm_lock_account()
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists(select 1 from auth.users u where u.id=(select auth.uid()) for key share);
$$;

create or replace function public.community_profile(p_username text,p_admin_user uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select case when lesichi_internal.crm_has_account()
    then lesichi_internal.get_community_profile(p_username,p_admin_user) end;
$$;

create policy community_avatars_current_account on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'community-avatars' or (select lesichi_internal.crm_has_account()))
  with check (bucket_id <> 'community-avatars' or (select lesichi_internal.crm_lock_account()));

create function public.admin_crm_user_list(p_query text,p_level text,p_stage text,p_role text,
  p_state text,p_profile_id uuid,p_offset integer)
returns setof jsonb language sql stable security invoker set search_path = '' as $$
  select * from lesichi_internal.crm_user_list(p_query,p_level,p_stage,p_role,p_state,p_profile_id,p_offset);
$$;
create function public.admin_crm_archive_user(p_user_id uuid,p_archived boolean)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.crm_archive_user(p_user_id,p_archived);
$$;
create function public.admin_crm_delete_user(p_user_id uuid,p_confirmation text)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.crm_delete_user(p_user_id,p_confirmation);
$$;

revoke all on function lesichi_internal.crm_deletion_reason(uuid) from public,anon,authenticated;
revoke all on function lesichi_internal.crm_user_list(text,text,text,text,text,uuid,integer),
  lesichi_internal.crm_archive_user(uuid,boolean),lesichi_internal.crm_delete_user(uuid,text),
  lesichi_internal.crm_has_account(),lesichi_internal.crm_lock_account(),
  public.admin_crm_user_list(text,text,text,text,text,uuid,integer),
  public.admin_crm_archive_user(uuid,boolean),public.admin_crm_delete_user(uuid,text) from public,anon,authenticated;
grant execute on function lesichi_internal.crm_user_list(text,text,text,text,text,uuid,integer),
  lesichi_internal.crm_archive_user(uuid,boolean),lesichi_internal.crm_delete_user(uuid,text),
  lesichi_internal.crm_has_account(),lesichi_internal.crm_lock_account(),
  public.admin_crm_user_list(text,text,text,text,text,uuid,integer),
  public.admin_crm_archive_user(uuid,boolean),public.admin_crm_delete_user(uuid,text) to authenticated;
