create function lesichi_internal.community_achievements(p_username text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
  subject uuid;
  is_owner boolean;
  card lesichi_internal.community_profiles%rowtype;
  progress jsonb;
begin
  if viewer is null or not lesichi_internal.crm_has_account() then return null; end if;
  if p_username is null then
    subject := viewer;
    select p.* into card from lesichi_internal.community_profiles p where p.user_id=viewer;
  else
    select p.* into card from lesichi_internal.community_profiles p
    where p.username=lower(btrim(p_username)) and
      (p.user_id=viewer or (p.visible_to_club and not p.hidden_by_admin));
    if not found then return null; end if;
    subject := card.user_id;
  end if;
  is_owner := subject=viewer;

  select jsonb_build_object(
    'details', (coalesce(card.bio,'')<>'')::int + (coalesce(cardinality(card.interests),0)>0)::int,
    'avatar', exists(select 1 from storage.objects o
      where o.bucket_id='community-avatars' and o.name=subject::text||'/avatar.webp')::int,
    'goal', (coalesce(card.goal,'')<>'')::int,
    'level', (coalesce(card.level,'')<>'')::int,
    'interests', coalesce(cardinality(card.interests),0),
    'open_profile', (coalesce(card.visible_to_club,false) and not coalesce(card.hidden_by_admin,false))::int,
    'bookings', count(*),
    'visits', count(*) filter (where b.status='attended'),
    'speakers', count(distinct s.speaker_id) filter (where b.status='attended'),
    'weeks', count(distinct date_trunc('week',s.starts_at at time zone 'Europe/Minsk')) filter (where b.status='attended'),
    'months', count(distinct date_trunc('month',s.starts_at at time zone 'Europe/Minsk')) filter (where b.status='attended'),
    'friends', (select count(*) from lesichi_internal.community_friendships f
      where (f.member_a=subject or f.member_b=subject) and f.accepted_at is not null)
  ) into progress
  from public.bookings b join public.sessions s on s.id=b.session_id
  where b.user_id=subject and b.status in ('booked','attended','no_show');

  return (
    with catalog(position,code,category,title,goal_text,icon,metric,target) as (values
      (1,'profile_ready','profile','Своя карточка','Заполни раздел «О себе» и выбери хотя бы один интерес.','notebook','details',2),
      (2,'avatar_added','profile','Знакомое лицо','Загрузи фото профиля.','camera','avatar',1),
      (3,'goal_set','profile','Есть цель','Напиши, зачем ты учишь английский.','compass','goal',1),
      (4,'level_set','profile','Точка отсчёта','Укажи свой уровень английского в профиле.','globe','level',1),
      (5,'three_interests','profile','Есть о чём поговорить','Выбери три разных интереса в профиле.','music','interests',3),
      (6,'first_booking','meetings','Первый шаг','Запишись на первую встречу.','calendar','bookings',1),
      (7,'first_visit','meetings','Первая встреча','Посети одну встречу.','dialogue','visits',1),
      (8,'three_visits','meetings','Вошёл в ритм','Посети три встречи.','video','visits',3),
      (9,'five_visits','meetings','Свой в клубе','Посети пять встреч.','group','visits',5),
      (10,'ten_visits','meetings','Легенда клуба','Посети десять встреч.','heart','visits',10),
      (11,'fifteen_visits','meetings','Уверенный собеседник','Посети пятнадцать встреч.','dialogue','visits',15),
      (12,'twentyfive_visits','meetings','Завсегдатай','Посети двадцать пять встреч.','fox','visits',25),
      (13,'two_speakers','meetings','Разные голоса','Посети встречи двух разных спикеров из списка клуба.','group','speakers',2),
      (14,'four_speakers','meetings','Открываешь новое','Посети встречи четырёх разных спикеров из списка клуба.','travel','speakers',4),
      (15,'three_weeks','meetings','Хорошая привычка','Посети встречи в три разные календарные недели.','calendar','weeks',3),
      (16,'three_months','meetings','В клубе надолго','Посети встречи в три разных календарных месяца.','compass','months',3),
      (17,'club_profile','community','На связи','Открой профиль для вошедших участников клуба.','globe','open_profile',1),
      (18,'first_friend','community','Первый друг','Добавь одного друга. Заявка должна быть принята.','heart','friends',1),
      (19,'three_friends','community','Своя компания','Добавь трёх друзей. Заявки должны быть приняты.','group','friends',3),
      (20,'five_friends','community','Круг общения','Добавь пятерых друзей. Заявки должны быть приняты.','globe','friends',5)
    ), evaluated as (
      select c.*, least((progress->>c.metric)::bigint,c.target) as completed
      from catalog c
    )
    select jsonb_build_object(
      'total',count(*),
      'earned',count(*) filter (where e.completed>=e.target),
      'badges',coalesce(jsonb_agg(jsonb_build_object(
        'code',e.code,'category',e.category,'title',e.title,'goal',e.goal_text,'icon',e.icon,
        'target',e.target,'earned',e.completed>=e.target,
        'current',case when is_owner then e.completed end
      ) order by e.position) filter (where is_owner or e.completed>=e.target),'[]'::jsonb)
    )
    from evaluated e
  );
end;
$$;

create function public.community_achievements(p_username text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select lesichi_internal.community_achievements(p_username);
$$;

revoke all on function lesichi_internal.community_achievements(text),public.community_achievements(text)
  from public,anon,authenticated;
grant execute on function lesichi_internal.community_achievements(text),public.community_achievements(text)
  to authenticated;
