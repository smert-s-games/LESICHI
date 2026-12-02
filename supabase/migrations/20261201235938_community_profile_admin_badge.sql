create or replace function lesichi_internal.get_community_profile(p_username text, p_admin_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  subject uuid;
  card lesichi_internal.community_profiles%rowtype;
  avatar text;
begin
  if viewer is null then return null; end if;

  if p_admin_user is not null then
    if not public.is_admin() then
      raise exception 'Требуются права администратора' using errcode = '42501';
    end if;
    subject := p_admin_user;
    select * into card from lesichi_internal.community_profiles p where p.user_id = subject;
    if not found then return null; end if;
  elsif p_username is not null then
    select * into card from lesichi_internal.community_profiles p where p.username = lower(btrim(p_username));
    if not found or (card.user_id <> viewer and (not card.visible_to_club or card.hidden_by_admin)) then
      return null;
    end if;
    subject := card.user_id;
  else
    subject := viewer;
    select * into card from lesichi_internal.community_profiles p where p.user_id = viewer;
  end if;

  select o.name into avatar from storage.objects o
    where o.bucket_id = 'community-avatars' and o.name = subject::text || '/avatar.webp';
  return jsonb_build_object(
    'username', card.username, 'display_name', card.display_name,
    'bio', coalesce(card.bio,''), 'goal', coalesce(card.goal,''), 'level', coalesce(card.level,''),
    'interests', coalesce(card.interests,'{}'::text[]), 'avatar', avatar,
    'is_speaker', exists (select 1 from lesichi_internal.speaker_accounts a where a.user_id = subject),
    'is_admin', exists (select 1 from public.admin_users a where a.user_id = subject),
    'visible_to_club', coalesce(card.visible_to_club,false),
    'hidden_by_admin', coalesce(card.hidden_by_admin,false),
    'is_owner', subject = viewer
  );
end;
$$;
