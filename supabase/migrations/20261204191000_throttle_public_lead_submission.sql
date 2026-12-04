begin;

create index leads_public_submission_created_at_idx on public.leads (created_at)
  where source in ('site','schedule');

create or replace function public.submit_lead(
  p_id uuid, p_name text, p_contact_channel text, p_contact text, p_level text, p_session_id uuid, p_source text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  applicant text := btrim(coalesce(p_name, ''));
  contact_value text := btrim(coalesce(p_contact, ''));
  contact_key text := lower(ltrim(contact_value, '@'));
  submitted_at timestamptz;
begin
  if p_id is null or char_length(applicant) not between 1 and 100
    or char_length(contact_value) not between 3 and 200
    or coalesce(p_contact_channel,'') not in ('email','telegram')
    or coalesce(p_level,'') not in ('unknown','beginner','intermediate','advanced')
    or coalesce(p_source,'') not in ('site','schedule')
    or (p_contact_channel = 'email' and contact_value !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
    or (p_contact_channel = 'telegram' and contact_value !~ '^@?[a-zA-Z0-9_]{3,32}$') then
    raise exception 'invalid lead';
  end if;

  -- A retry can succeed even if the originally selected meeting has since closed.
  if exists (select 1 from public.leads where id = p_id) then return; end if;
  -- Keep retries outside the rate limit and serialize new submissions across callers.
  perform pg_advisory_xact_lock(35654, 1);
  if exists (select 1 from public.leads where id = p_id) then return; end if;
  submitted_at := clock_timestamp();
  if (select count(*) from public.leads where source in ('site','schedule')
      and created_at >= submitted_at - interval '10 minutes') >= 30
    or (select count(*) from public.leads where source in ('site','schedule')
      and created_at >= submitted_at - interval '1 day') >= 150
    or (select count(*) from public.leads where source in ('site','schedule')
      and created_at >= submitted_at - interval '1 hour' and contact_channel = p_contact_channel
      and lower(ltrim(contact, '@')) = contact_key) >= 3 then
    raise exception 'Слишком много заявок. Попробуй позже.' using errcode = 'PT429';
  end if;
  if p_session_id is not null and not exists (
    select 1 from public.sessions
    where id = p_session_id and status in ('open','full') and starts_at > now()
  ) then
    raise exception 'meeting unavailable';
  end if;

  insert into public.leads(id,name,contact_channel,contact,level,session_id,source,created_at)
  values (
    p_id, applicant, p_contact_channel,
    case when p_contact_channel = 'telegram' then '@' || ltrim(contact_value,'@') else contact_value end,
    p_level, p_session_id, p_source, submitted_at
  )
  on conflict (id) do nothing;
end;
$$;

notify pgrst, 'reload schema';
commit;
