alter table public.leads
  add column contact_channel text check (contact_channel in ('email','telegram')),
  add column level text check (level in ('unknown','beginner','intermediate','advanced')),
  add column session_id uuid references public.sessions(id) on delete set null;

-- Route public submissions through the validated, write-only operation.
drop policy if exists leads_insert_public on public.leads;
revoke insert on public.leads from anon;

create function public.submit_lead(
  p_id uuid, p_name text, p_contact_channel text, p_contact text, p_level text, p_session_id uuid, p_source text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  applicant text := btrim(coalesce(p_name, ''));
  contact_value text := btrim(coalesce(p_contact, ''));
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
  if p_session_id is not null and not exists (
    select 1 from public.sessions
    where id = p_session_id and status in ('open','full') and starts_at > now()
  ) then
    raise exception 'meeting unavailable';
  end if;

  insert into public.leads(id,name,contact_channel,contact,level,session_id,source)
  values (
    p_id, applicant, p_contact_channel,
    case when p_contact_channel = 'telegram' then '@' || ltrim(contact_value,'@') else contact_value end,
    p_level, p_session_id, p_source
  )
  on conflict (id) do nothing;
end;
$$;

revoke all on function public.submit_lead(uuid,text,text,text,text,uuid,text) from public;
grant execute on function public.submit_lead(uuid,text,text,text,text,uuid,text) to anon, authenticated;

notify pgrst, 'reload schema';
