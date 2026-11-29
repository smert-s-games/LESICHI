alter table public.support_threads
  add column status text not null default 'open'
  constraint support_threads_status_check check (status in ('open','closed'));

create view public.support_contacts
with (security_invoker = true)
as
select
  p.id as profile_id,
  p.full_name,
  p.email,
  count(*) filter (where t.status = 'open') as open_count,
  count(*) filter (where t.status = 'closed') as closed_count,
  max(t.updated_at) as last_activity
from public.support_threads t
join public.profiles p on p.id = t.profile_id
where (select public.is_admin())
group by p.id;

revoke all on public.support_contacts from public, anon, authenticated;
grant select on public.support_contacts to authenticated;

create function public.set_support_thread_status(p_thread_id uuid, p_status text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('open','closed') then
    raise exception 'invalid support status';
  end if;

  update public.support_threads set status = p_status where id = p_thread_id;
  if not found then raise exception 'support unavailable'; end if;
  return p_status;
end;
$$;

revoke all on function public.set_support_thread_status(uuid,text) from public, anon, authenticated;
grant execute on function public.set_support_thread_status(uuid,text) to authenticated;

create or replace function public.reply_to_support_thread(p_thread_id uuid, p_id uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  thread public.support_threads%rowtype;
  from_support boolean;
  posted_at timestamptz;
begin
  select * into thread from public.support_threads
  where id = p_thread_id and actor is not null and (profile_id = actor or public.is_admin())
  for update;
  if not found then raise exception 'support unavailable'; end if;

  from_support := thread.profile_id <> actor;
  if exists (
    select 1 from public.support_messages
    where id = p_id and thread_id = p_thread_id and is_support = from_support and body = btrim(p_body)
  ) then return; end if;
  if thread.status = 'closed' then raise exception 'support thread closed'; end if;

  posted_at := greatest(clock_timestamp(), thread.updated_at + interval '1 microsecond');
  insert into public.support_messages(id,thread_id,is_support,body,created_at)
  values (p_id,p_thread_id,from_support,btrim(p_body),posted_at)
  on conflict (id) do nothing;
  if not found then raise exception 'support unavailable'; end if;

  update public.support_threads set updated_at = posted_at, waiting_for_support = not from_support
  where id = p_thread_id;
end;
$$;

notify pgrst, 'reload schema';
