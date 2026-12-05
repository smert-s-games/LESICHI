begin;

create table public.account_role_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  role_name text not null check (role_name in ('admin','speaker')),
  operation text not null check (operation in ('grant','revoke')),
  speaker_id uuid,
  speaker_name text,
  actor_id uuid,
  actor_label text not null,
  reason text,
  created_at timestamptz not null default now()
);
create index account_role_history_user_idx on public.account_role_history(user_id,created_at desc,id desc);
alter table public.account_role_history enable row level security;
revoke all on public.account_role_history from public, anon, authenticated;
grant select on public.account_role_history to authenticated;
create policy account_role_history_admin_read on public.account_role_history
  for select to authenticated using ((select public.is_admin()));

create function lesichi_internal.log_account_role_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  previous_user uuid := case when tg_op <> 'INSERT' then old.user_id end;
  next_user uuid := case when tg_op <> 'DELETE' then new.user_id end;
  previous_speaker uuid := case when tg_op <> 'INSERT' then (to_jsonb(old)->>'speaker_id')::uuid end;
  next_speaker uuid := case when tg_op <> 'DELETE' then (to_jsonb(new)->>'speaker_id')::uuid end;
  actor uuid := (select auth.uid());
  change_reason text := nullif(btrim(current_setting('lesichi.role_change_reason', true)), '');
  role_key text := case when tg_table_name = 'admin_users' then 'admin' else 'speaker' end;
  actor_name text;
begin
  if previous_user is not distinct from next_user and previous_speaker is not distinct from next_speaker then
    return null;
  end if;
  select nullif(btrim(email), '') into actor_name from auth.users where id = actor;
  actor_name := coalesce(actor_name, actor::text, 'SQL · ' || session_user);

  if previous_user is not null then
    if change_reason is null then
      if not exists (select 1 from auth.users where id=previous_user) then
        change_reason := 'Удалён аккаунт';
      elsif previous_speaker is not null and not exists (select 1 from public.speakers where id=previous_speaker) then
        change_reason := 'Удалена карточка спикера';
      end if;
    end if;
    insert into public.account_role_history(user_id,role_name,operation,speaker_id,speaker_name,actor_id,actor_label,reason)
    values (previous_user,role_key,'revoke',previous_speaker,
      (select name from public.speakers where id=previous_speaker),actor,actor_name,change_reason);
  end if;
  if next_user is not null then
    insert into public.account_role_history(user_id,role_name,operation,speaker_id,speaker_name,actor_id,actor_label,reason)
    values (next_user,role_key,'grant',next_speaker,
      (select name from public.speakers where id=next_speaker),actor,actor_name,change_reason);
  end if;
  return null;
end;
$$;
revoke all on function lesichi_internal.log_account_role_change() from public, anon, authenticated;
create trigger admin_role_history after insert or update or delete on public.admin_users
  for each row execute function lesichi_internal.log_account_role_change();
create trigger speaker_role_history after insert or update or delete on lesichi_internal.speaker_accounts
  for each row execute function lesichi_internal.log_account_role_change();

create function lesichi_internal.set_speaker_account_with_reason(p_speaker_id uuid,p_email text,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  previous_reason text := current_setting('lesichi.role_change_reason',true);
  change_reason text := nullif(btrim(p_reason,E' \t\n\r'),'');
begin
  if (select auth.uid()) is null or not public.is_admin() then
    raise exception 'Требуются права администратора' using errcode='42501';
  end if;
  if change_reason is null or char_length(change_reason)>500 then
    raise exception 'Укажи причину изменения роли длиной до 500 символов';
  end if;
  perform set_config('lesichi.role_change_reason',change_reason,true);
  perform lesichi_internal.set_speaker_account(p_speaker_id,p_email);
  perform set_config('lesichi.role_change_reason',coalesce(previous_reason,''),true);
end;
$$;

create function public.admin_set_speaker_account(p_speaker_id uuid,p_email text,p_reason text)
returns void language sql security invoker set search_path = '' as $$
  select lesichi_internal.set_speaker_account_with_reason(p_speaker_id,p_email,p_reason);
$$;
revoke all on function public.admin_set_speaker_account(uuid,text),
  lesichi_internal.set_speaker_account(uuid,text), public.admin_set_speaker_account(uuid,text,text),
  lesichi_internal.set_speaker_account_with_reason(uuid,text,text) from public, anon, authenticated;
grant execute on function public.admin_set_speaker_account(uuid,text,text),
  lesichi_internal.set_speaker_account_with_reason(uuid,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
