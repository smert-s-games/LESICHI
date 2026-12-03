alter table public.speakers
  add column profile_name text check (char_length(profile_name) between 2 and 70),
  add column languages text check (char_length(languages) <= 120),
  add column intro_video text check (char_length(intro_video) <= 1000),
  add column photo_path text check (photo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.]webp$');

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('speaker-photos','speaker-photos',true,524288,array['image/webp']);

-- Photos are public for the speaker directory. Only an assigned account can write its files.
create function lesichi_internal.can_write_speaker_photo(p_path text,p_remove boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from lesichi_internal.speaker_accounts a
    join public.speakers sp on sp.id=a.speaker_id
    where a.user_id=(select auth.uid())
      and lesichi_internal.crm_has_account()
      and p_path ~ ('^'||a.speaker_id::text||'/[0-9a-f-]{36}[.]webp$')
      and (not p_remove or sp.photo_path is distinct from p_path)
  );
$$;

create policy speaker_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id='speaker-photos' and lesichi_internal.can_write_speaker_photo(name,false));
create policy speaker_photos_remove_read on storage.objects for select to authenticated
  using (bucket_id='speaker-photos'
    and (select storage.allow_any_operation(array['object.delete','object.delete_many']))
    and lesichi_internal.can_write_speaker_photo(name,true));
create policy speaker_photos_remove on storage.objects for delete to authenticated
  using (bucket_id='speaker-photos' and lesichi_internal.can_write_speaker_photo(name,true));

create function lesichi_internal.my_speaker_profile()
returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(sp)
  from lesichi_internal.speaker_accounts a join public.speakers sp on sp.id=a.speaker_id
  where a.user_id=(select auth.uid()) and lesichi_internal.crm_has_account();
$$;

create function lesichi_internal.save_my_speaker_profile(
  p_profile_name text,p_origin text,p_bio text,p_topic text,p_languages text,
  p_intro_video text,p_photo_path text,p_expected_photo_path text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  person uuid;
  current_profile public.speakers;
  result public.speakers;
  display text := nullif(btrim(p_profile_name),'');
  origin_text text := nullif(btrim(p_origin),'');
  bio_text text := nullif(btrim(p_bio),'');
  topic_text text := nullif(btrim(p_topic),'');
  languages_text text := nullif(btrim(p_languages),'');
  video text := nullif(btrim(p_intro_video),'');
begin
  if actor is null or not lesichi_internal.crm_has_account() then
    raise exception 'Управлять карточкой может её спикер' using errcode='42501';
  end if;
  select a.speaker_id into person from lesichi_internal.speaker_accounts a
    where a.user_id=actor for share;
  if not found then
    raise exception 'Управлять карточкой может её спикер' using errcode='42501';
  end if;
  select * into current_profile from public.speakers where id=person for update;
  if not found then raise exception 'Карточка недоступна'; end if;

  if char_length(display) not between 2 and 70 or char_length(origin_text)>100
    or char_length(bio_text)>1800 or char_length(topic_text)>220 or char_length(languages_text)>120 then
    raise exception 'Проверь длину полей карточки';
  end if;
  if video is not null and (char_length(video)>1000 or (
    video !~ '^https://www[.]youtube-nocookie[.]com/embed/[A-Za-z0-9_-]{11}$'
    and video !~* '^https://[a-z0-9][a-z0-9.-]*(:[0-9]+)?/[^[:space:]?#]*[.]mp4([?][^[:space:]#]*)?$'
  )) then
    raise exception 'Добавь ссылку YouTube или прямую HTTPS-ссылку на MP4';
  end if;
  if current_profile.photo_path is distinct from p_expected_photo_path
    and current_profile.photo_path is distinct from p_photo_path then
    raise exception 'Фото уже изменилось. Обнови редактор и повтори сохранение';
  end if;
  if p_photo_path is not null and (
    p_photo_path !~ ('^'||person::text||'/[0-9a-f-]{36}[.]webp$')
    or not exists (select 1 from storage.objects o where o.bucket_id='speaker-photos' and o.name=p_photo_path)
  ) then raise exception 'Фото не найдено'; end if;

  update public.speakers set profile_name=display,origin=origin_text,bio=bio_text,topic=topic_text,
    languages=languages_text,intro_video=video,photo_path=p_photo_path
  where id=person returning * into result;
  return to_jsonb(result);
end;
$$;

create function public.my_speaker_profile()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.my_speaker_profile();
$$;

create function public.save_my_speaker_profile(
  p_profile_name text,p_origin text,p_bio text,p_topic text,p_languages text,
  p_intro_video text,p_photo_path text,p_expected_photo_path text
)
returns jsonb language sql security invoker set search_path = '' as $$
  select lesichi_internal.save_my_speaker_profile(
    p_profile_name,p_origin,p_bio,p_topic,p_languages,p_intro_video,p_photo_path,p_expected_photo_path
  );
$$;

revoke all on function lesichi_internal.can_write_speaker_photo(text,boolean),
  lesichi_internal.my_speaker_profile(), public.my_speaker_profile(),
  lesichi_internal.save_my_speaker_profile(text,text,text,text,text,text,text,text),
  public.save_my_speaker_profile(text,text,text,text,text,text,text,text)
from public, anon, authenticated;
grant execute on function lesichi_internal.can_write_speaker_photo(text,boolean),
  lesichi_internal.my_speaker_profile(), public.my_speaker_profile(),
  lesichi_internal.save_my_speaker_profile(text,text,text,text,text,text,text,text),
  public.save_my_speaker_profile(text,text,text,text,text,text,text,text)
to authenticated;
