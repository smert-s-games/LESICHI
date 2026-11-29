create table public.support_reads (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  thread_id uuid not null references public.support_threads(id) on delete cascade,
  last_read_at timestamptz not null,
  primary key(profile_id, thread_id)
);

create index support_reads_thread_idx on public.support_reads(thread_id);
alter table public.support_reads enable row level security;
revoke all on public.support_reads from public, anon, authenticated;
grant select on public.support_reads to authenticated;
create policy support_reads_own on public.support_reads for select to authenticated
using (profile_id = (select auth.uid()));

-- There is no read state for conversations that predate the inbox.
with latest as (
  select t.id as thread_id, t.profile_id, max(m.created_at) as last_message
  from public.support_threads t join public.support_messages m on m.thread_id=t.id
  group by t.id
)
insert into public.support_reads(profile_id,thread_id,last_read_at)
select profile_id,thread_id,last_message from latest
union all
select a.user_id,l.thread_id,l.last_message
from latest l cross join public.admin_users a
where a.user_id <> l.profile_id;

create function public.support_unread()
returns table (unread_count bigint, thread_id uuid)
language sql stable security invoker set search_path = '' as $$
  select count(*) over (), t.id
  from public.support_threads t
  join public.support_messages m on m.thread_id=t.id
  left join public.support_reads r on r.thread_id=t.id and r.profile_id=(select auth.uid())
  where m.created_at > coalesce(r.last_read_at,'-infinity'::timestamptz)
    and case when t.profile_id = (select auth.uid()) then m.is_support
             else not m.is_support and (select public.is_admin()) end
  order by m.created_at desc, m.id desc
  limit 1;
$$;

create function public.mark_support_read(p_thread_id uuid, p_through timestamptz)
returns void language sql security definer set search_path = '' as $$
  insert into public.support_reads(profile_id,thread_id,last_read_at)
  select a.uid,t.id,m.created_at
  from (select auth.uid() as uid) a
  join public.support_threads t on t.id=p_thread_id
  join public.support_messages m on m.thread_id=t.id and m.created_at=p_through
  where a.uid is not null and (a.uid=t.profile_id or (select public.is_admin()))
  on conflict (profile_id,thread_id) do update set last_read_at=excluded.last_read_at
  where public.support_reads.last_read_at < excluded.last_read_at;
$$;

revoke all on function public.support_unread(), public.mark_support_read(uuid,timestamptz)
  from public, anon, authenticated;
grant execute on function public.support_unread(), public.mark_support_read(uuid,timestamptz) to authenticated;

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime'
                  and schemaname='public' and tablename='support_messages') then
      alter publication supabase_realtime add table public.support_messages;
    end if;
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime'
                  and schemaname='public' and tablename='support_threads') then
      alter publication supabase_realtime add table public.support_threads;
    end if;
  end if;
end;
$$;

create function public.crm_customer_stats(p_user_id uuid)
returns table (
  timezone text, paid_orders bigint, purchased_lessons bigint, spent_byn numeric, refunded_byn numeric,
  credits_left bigint, booked_count bigint, attended_count bigint, missed_count bigint, used_lessons bigint
)
language sql stable security invoker set search_path = '' as $$
  select p.timezone, sales.paid_orders, sales.purchased_lessons, sales.spent_byn, sales.refunded_byn,
    credits.credits_left, visits.booked_count, visits.attended_count, visits.missed_count, visits.used_lessons
  from public.profiles p
  cross join lateral (
    select count(*) filter (where pay.status='paid') as paid_orders,
      coalesce(sum(coalesce(pay.sessions_count, prior.sessions_total, plan.sessions_count))
        filter (where pay.status='paid'),0) as purchased_lessons,
      coalesce(sum(pay.amount_byn) filter (where pay.status='paid'),0) as spent_byn,
      coalesce(sum(pay.amount_byn) filter (where pay.status='refunded'),0) as refunded_byn
    from public.payments pay
    left join public.packages plan on plan.id=pay.package_id
    left join lateral (
      select max(u.sessions_total) as sessions_total from public.user_packages u
      where u.user_id=p.id and u.payment_id=pay.id
    ) prior on pay.sessions_count is null
    where pay.user_id=p.id
  ) sales
  cross join lateral (
    select coalesce(sum(u.sessions_left),0) as credits_left from public.user_packages u
    where u.user_id=p.id and (u.expires_at is null or u.expires_at>now())
  ) credits
  cross join lateral (
    select count(*) filter (where b.status='booked' and s.status in ('open','full','draft') and s.starts_at>now()) as booked_count,
      count(*) filter (where b.status='attended') as attended_count,
      count(*) filter (where b.status='no_show') as missed_count,
      count(*) filter (where b.status in ('attended','no_show','booked') and b.user_package_id is not null) as used_lessons
    from public.bookings b join public.sessions s on s.id=b.session_id
    where b.user_id=p.id
  ) visits
  where p.id=p_user_id and (select public.is_admin());
$$;

create function public.admin_update_customer(p_user_id uuid,p_full_name text,p_telegram text,p_level text,p_timezone text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode='42501'; end if;
  if coalesce(char_length(p_full_name),0)>100 or coalesce(char_length(p_telegram),0)>100
    or p_level is null or p_level not in ('unknown','beginner','intermediate','advanced')
    or not exists(select 1 from pg_timezone_names where name=p_timezone) then
    raise exception 'invalid profile';
  end if;
  update public.profiles set full_name=btrim(coalesce(p_full_name,'')),telegram=btrim(coalesce(p_telegram,'')),
    level=p_level,timezone=p_timezone where id=p_user_id;
  if not found then raise exception 'profile unavailable'; end if;
end;
$$;

create function public.admin_update_customer_balance(p_package_id uuid,p_sessions_left integer)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode='42501'; end if;
  update public.user_packages u set sessions_left=p_sessions_left
  where u.id=p_package_id and p_sessions_left between 0 and u.sessions_total
    and (p_sessions_left=0 or not exists(
      select 1 from public.payments where id=u.payment_id and status in ('refunded','failed')
    ));
  if not found then raise exception 'invalid balance'; end if;
end;
$$;

revoke all on function public.crm_customer_stats(uuid), public.admin_update_customer(uuid,text,text,text,text),
  public.admin_update_customer_balance(uuid,integer) from public, anon, authenticated;
grant execute on function public.crm_customer_stats(uuid), public.admin_update_customer(uuid,text,text,text,text),
  public.admin_update_customer_balance(uuid,integer) to authenticated;

notify pgrst, 'reload schema';
