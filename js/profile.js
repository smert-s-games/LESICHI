(function () {
  "use strict";

  const byId = id => document.getElementById(id);
  const config = window.LESICHI_SUPABASE;
  const webpayTest = window.LesichiWebpayTest;
  const db = config?.url && config.anonKey && window.supabase?.createClient(config.url, config.anonKey);
  const status = byId("profile-status");
  const retry = byId("profile-retry");
  const content = byId("profile-content");
  const form = byId("profile-form");
  const saveFields = byId("profile-fields");
  const saveStatus = byId("profile-save-status");
  const avatarFields = byId("profile-avatar-fields");
  const avatarStatus = byId("profile-avatar-feedback");
  const upload = byId("profile-upload");
  const remove = byId("profile-remove");
  const photo = byId("profile-photo");
  const initials = byId("profile-initials");
  const copy = byId("profile-share");
  const edit = byId("profile-edit");
  const editor = byId("profile-editor");
  const feedback = byId("profile-feedback");
  const copyFallback = byId("profile-share-url");
  const params = new URLSearchParams(location.search);
  const nick = params.get("u");
  const adminUser = params.get("admin");
  const views = ["overview", "meetings", "orders", "achievements", "friends", "settings"];
  const scheduleViewedKey = "lesichi.scheduleViewed";
  let onboarding = params.get("setup") === "1" && !nick && !adminUser;
  const next = onboarding ? LesichiAccountReturn.target(params.get("next")) : "";
  const username = /^[a-z0-9_]{3,24}$/i;
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const sessionParam = params.get("session");
  const selectedSession = !nick && !adminUser && uuid.test(sessionParam || "") ? sessionParam.toLowerCase() : null;
  const interests = {
    travel: "Путешествия", movies: "Кино", books: "Книги", music: "Музыка",
    work: "Работа", technology: "Технологии", culture: "Культура", food: "Еда",
    games: "Игры", everyday: "Повседневная жизнь"
  };
  let user;
  let profile;
  let preview = false;
  let imageUrl;
  let imageRequest = 0;
  let loadVersion = 0;
  let stepVersion = 0;
  let suggestedLevel = !nick && !adminUser && /^[ABC][12]$/.test(params.get("level") || "") ? params.get("level") : "";

  if (!db) {
    status.textContent = "Не удалось подключиться к LESICHI.";
    return;
  }
  const avatars = db.storage.from("community-avatars");
  const achievements = LesichiProfileAchievements.create(db);
  const social = LesichiProfileSocial.create(db, () => achievements.refresh());
  const meetings = LesichiProfileMeetings.create(db, () => {
    achievements.refresh();
    if (!byId("overview").hidden) showNextStep();
  });
  const account = LesichiProfileAccount.create(db, showNextStep);
  const orders = LesichiProfileOrders.create(db);
  const forNick = handle => "profile.html?u=" + encodeURIComponent(handle);
  const avatarPath = () => user.id + "/avatar.webp";

  for (const [key, title] of Object.entries(interests)) {
    const label = document.createElement("label");
    const field = document.createElement("input");
    field.type = "checkbox";
    field.name = "interest";
    field.value = key;
    label.append(field, title);
    byId("profile-interests").append(label);
  }

  function setText(id, text) {
    const element = byId(id);
    element.textContent = text || "";
    return element;
  }

  function setBusy(busy) {
    saveFields.disabled = busy;
    avatarFields.disabled = busy;
    edit.disabled = busy;
    byId("profile-preview").disabled = busy;
  }

  function showView(name) {
    const owner = profile?.is_owner && !adminUser && !preview;
    const allowed = onboarding ? ["settings"] : adminUser ? ["overview"] : owner ? views : ["overview", "achievements"];
    const view = allowed.includes(name) ? name : allowed[0];
    byId("profile-navigation").hidden = allowed.length < 2;
    document.querySelectorAll("[data-profile-view]").forEach(link => {
      link.hidden = !allowed.includes(link.dataset.profileView);
      if (link.dataset.profileView === view) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-profile-panel]").forEach(panel => {
      panel.hidden = panel.dataset.profilePanel !== view;
    });
    social.showFriends(view === "friends");
    meetings.show(view === "meetings", user?.id, selectedSession);
    orders.show(view === "orders" ? user?.id : null);
    if (view === "overview") showNextStep();
  }

  async function showNextStep() {
    const request = ++stepVersion;
    const panel = byId("profile-next-step");
    panel.hidden = !profile?.is_owner || Boolean(adminUser || preview || onboarding);
    if (panel.hidden) return;
    const link = byId("profile-step-link");
    const schedule = "schedule.html#schedule-matches";
    const telegram = "https://t.me/lesichi_club";
    const update = (description, label, href, meetingTab) => {
      setText("profile-step-description", description);
      link.textContent = label;
      link.href = href;
      if (meetingTab) link.dataset.meetingTab = meetingTab;
      else delete link.dataset.meetingTab;
      if (href === telegram) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      } else {
        link.removeAttribute("target");
        link.removeAttribute("rel");
      }
    };
    if (profile.level) update("Найди встречу по теме и уровню.", "Посмотреть расписание", schedule);
    else update("Узнай примерный уровень, чтобы проще выбрать группу.", "Пройти тест", "level-test.html");
    try {
      const { data, error } = await db.rpc("member_next_step");
      if (request !== stepVersion || panel.hidden || error || !data) return;
      if (data.upcoming) {
        const options = { dateStyle: "long", timeStyle: "short" };
        let time;
        try { time = new Intl.DateTimeFormat("ru", { ...options, timeZone: data.timezone || "Europe/Minsk" }).format(new Date(data.upcoming.starts_at)); }
        catch { time = new Intl.DateTimeFormat("ru", { ...options, timeZone: "Europe/Minsk" }).format(new Date(data.upcoming.starts_at)); }
        update(data.upcoming.title + " · " + time, "Открыть мою запись", "#meetings", "mine");
      } else if (data.has_level) {
        let viewed = false;
        try { viewed = (localStorage.getItem(scheduleViewedKey) || sessionStorage.getItem(scheduleViewedKey)) === "1"; }
        catch { /* The schedule link works when browser storage is blocked. */ }
        if (viewed && data.available) {
          update("Есть свободные места. Выбери встречу, на которую хочешь записаться.", "Выбрать встречу", "#meetings", "available");
        } else if (viewed) {
          update("Свободных мест пока нет. Анонсы новых встреч публикуем в Telegram.", "Открыть Telegram", telegram);
        } else if (!data.available) {
          update("Свободных мест пока нет. В расписании можно посмотреть ближайшие встречи.", "Посмотреть расписание", schedule);
        }
      }
    } catch { /* The fallback action works independently of the booking summary. */ }
  }

  function requestedView() {
    return location.hash.slice(1) || (selectedSession ? "meetings" : profile?.is_owner && (!profile.username || suggestedLevel) ? "settings" : "overview");
  }

  function goToView(view, focusId) {
    const hash = view === "overview" ? "" : "#" + view;
    if (location.hash !== hash) history.pushState(null, "", location.pathname + location.search + hash);
    showView(view);
    if (focusId) byId(focusId).focus();
  }

  function showImage(blob) {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = blob ? URL.createObjectURL(blob) : null;
    if (imageUrl) photo.src = imageUrl;
    else photo.removeAttribute("src");
    photo.hidden = !imageUrl;
    initials.hidden = Boolean(imageUrl);
  }

  async function loadAvatar(path, accessToken) {
    const expected = ++imageRequest;
    showImage(null);
    if (!path) return;
    try {
      const response = await fetch(config.url + "/functions/v1/community-avatar", {
        method: "POST",
        headers: {
          apikey: config.anonKey,
          Authorization: "Bearer " + accessToken,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ username: nick, adminUser }),
        cache: "no-store"
      });
      if (!response.ok) return;
      const blob = await response.blob();
      if (expected === imageRequest) showImage(blob);
    } catch { /* The initials remain available if the image cannot be loaded. */ }
  }

  function render(card) {
    const owner = profile.is_owner && !adminUser && !preview;
    const shareable = owner && profile.username && profile.visible_to_club && !profile.hidden_by_admin;
    setText("profile-name", card.display_name || "Мой профиль");
    setText("profile-handle", card.username ? "@" + card.username : "");
    setText("profile-initials", (card.display_name || "LESICHI").trim().split(/\s+/).slice(0, 2)
      .map(word => [...word][0] || "").join("").toUpperCase());
    byId("profile-speaker").hidden = !profile.is_speaker;
    byId("profile-admin").hidden = profile.is_admin !== true;
    setText("profile-level", card.level && "Английский · " + card.level).hidden = !card.level;
    byId("profile-badges").hidden = profile.is_admin !== true && !profile.is_speaker && !card.level;
    setText("profile-bio", card.bio);
    byId("profile-about").hidden = !card.bio;
    setText("profile-goal", card.goal);
    byId("profile-aim").hidden = !card.goal;
    const tags = (card.interests || []).filter(key => Object.hasOwn(interests, key));
    byId("profile-tags").replaceChildren(...tags.map(key => {
      const tag = document.createElement("li");
      tag.className = "profile-tag";
      tag.textContent = interests[key];
      return tag;
    }));
    byId("profile-topics").hidden = !tags.length;
    setText("profile-overview-empty", owner
      ? "Добавь описание, цель и интересы в настройках профиля."
      : "О себе пока ничего не написано.").hidden = Boolean(card.bio || card.goal || tags.length);
    byId("profile-owner").hidden = !owner;
    byId("profile-admin-link").hidden = !owner || !card.is_admin;
    byId("profile-speaker-link").hidden = !owner || !card.is_speaker;
    byId("profile-speaker-edit").hidden = !owner || !card.is_speaker;
    byId("profile-preview-bar").hidden = !preview;
    copy.hidden = !shareable;
    copyFallback.hidden = true;
    feedback.textContent = "";
    remove.hidden = !profile.avatar;
    const caption = profile.hidden_by_admin ? "Администратор скрыл профиль от клуба."
      : profile.visible_to_club ? "Профиль виден вошедшим участникам клуба."
      : adminUser ? "Владелец сделал профиль личным." : "Профиль виден только тебе.";
    setText("profile-visibility", caption).hidden = !owner && !adminUser;
    const crm = byId("profile-crm");
    crm.hidden = !adminUser;
    if (adminUser) crm.href = "admin.html?client=" + encodeURIComponent(adminUser);
  }

  function fill() {
    for (const name of ["display_name", "username", "bio", "goal", "level"]) form.elements[name].value = profile[name] || "";
    form.elements.visible_to_club.checked = profile.visible_to_club;
    form.querySelectorAll('input[name="interest"]').forEach(field => { field.checked = profile.interests.includes(field.value); });
    saveStatus.textContent = "";
    if (suggestedLevel) {
      form.elements.level.value = suggestedLevel;
      saveStatus.textContent = "Уровень из теста подставлен. Сохрани профиль, чтобы применить его.";
    }
  }

  function showSetup() {
    setText("profile-editor-title", onboarding ? "Настрой свой профиль" : "Редактирование профиля");
    setText("profile-save-button", onboarding && next ? "Сохранить и продолжить" : "Сохранить профиль");
    byId("profile-setup-note").hidden = !onboarding;
    byId("profile-cancel").hidden = onboarding;
    byId("profile-preview").hidden = onboarding;
    byId("profile-settings-tools").hidden = onboarding;
    const later = byId("profile-setup-later");
    later.href = next || "profile.html";
    later.hidden = !onboarding;
  }

  function showEditor(open) {
    editor.hidden = !open;
    edit.setAttribute("aria-expanded", String(open));
    account.show(open && !onboarding, user);
  }

  function draft() {
    return {
      display_name: form.elements.display_name.value.trim(),
      username: form.elements.username.value.trim().toLowerCase(),
      bio: form.elements.bio.value.trim(),
      goal: form.elements.goal.value.trim(),
      level: form.elements.level.value,
      interests: [...form.querySelectorAll('input[name="interest"]:checked')].map(field => field.value),
      visible_to_club: form.elements.visible_to_club.checked
    };
  }

  async function load() {
    const expected = ++loadVersion;
    orders.show(null);
    imageRequest += 1;
    showImage(null);
    status.textContent = "Загружаем профиль…";
    retry.hidden = true;
    content.hidden = true;
    byId("profile-login").hidden = true;
    preview = false;
    try {
      const session = await db.auth.getSession();
      if (expected !== loadVersion) return;
      if (session.error) throw session.error;
      user = session.data.session?.user;
      if (!user) {
        const target = nick && username.test(nick) ? forNick(nick)
          : adminUser && uuid.test(adminUser) ? "profile.html?admin=" + encodeURIComponent(adminUser)
          : suggestedLevel ? "profile.html?level=" + suggestedLevel : "profile.html";
        const view = views.includes(location.hash.slice(1)) ? location.hash : "";
        const login = byId("profile-login");
        login.href = onboarding
          ? "login.html?profile_setup=1" + (next ? "&next=" + encodeURIComponent(next) : "")
          : "login.html?next=" + encodeURIComponent(selectedSession ? LesichiAccountReturn.meeting(selectedSession) : target + view);
        if (webpayTest) {
          const destination = selectedSession ? LesichiAccountReturn.meeting(selectedSession) : target + view;
          login.href = webpayTest.url("login.html?next=" + encodeURIComponent(destination));
        }
        if (selectedSession) { location.replace(login.href); return; }
        login.hidden = false;
        status.textContent = "Войди, чтобы открыть профиль LESICHI.";
        return;
      }
      if ((params.has("u") && !username.test(nick)) || (params.has("admin") && !uuid.test(adminUser))) {
        status.textContent = "Профиль недоступен.";
        return;
      }
      const result = onboarding
        ? await db.rpc("ensure_community_profile")
        : await db.rpc("community_profile", { p_username: nick, p_admin_user: adminUser });
      if (expected !== loadVersion) return;
      if (result.error) throw result.error;
      if (!result.data) {
        status.textContent = "Профиль недоступен.";
        return;
      }
      profile = result.data;
      window.LesichiSupportNotices?.start(db, user.id);
      render(profile);
      showSetup();
      showEditor(profile.is_owner && !adminUser && (onboarding || !profile.username || Boolean(suggestedLevel)));
      if (profile.is_owner && !adminUser) fill();
      social.show(adminUser ? null : profile);
      achievements.preview(false);
      achievements.show(adminUser || onboarding ? null : profile);
      showView(requestedView());
      status.textContent = "";
      content.hidden = false;
      if (onboarding) byId("profile-editor-title").focus();
      loadAvatar(profile.avatar, session.data.session.access_token);
    } catch (error) {
      if (expected !== loadVersion) return;
      status.textContent = error?.code === "42501" ? "Профиль недоступен." : "Не удалось загрузить профиль.";
      retry.hidden = error?.code === "42501";
    }
  }

  upload.addEventListener("change", async () => {
    const file = upload.files[0];
    if (!file || avatarFields.disabled) return;
    setBusy(true);
    avatarStatus.textContent = "Сохраняем фото…";
    try {
      const blob = await LesichiProfilePhoto.square(file);
      const path = avatarPath();
      const { error } = await avatars.upload(path, blob, { upsert: true, contentType: blob.type, cacheControl: "0" });
      if (error) throw new Error("Не удалось сохранить фото. Попробуй загрузить ещё раз.");
      imageRequest += 1;
      profile.avatar = path;
      remove.hidden = false;
      showImage(blob);
      avatarStatus.textContent = "Фото сохранено.";
      if (!onboarding) achievements.refresh();
    } catch (error) {
      avatarStatus.textContent = error?.message || "Не удалось сохранить фото.";
    } finally {
      upload.value = "";
      setBusy(false);
    }
  });

  remove.addEventListener("click", async () => {
    setBusy(true);
    avatarStatus.textContent = "Удаляем фото…";
    try {
      const { error } = await avatars.remove([avatarPath()]);
      if (error) throw error;
      imageRequest += 1;
      profile.avatar = null;
      showImage(null);
      remove.hidden = true;
      avatarStatus.textContent = "Фото удалено.";
      if (!onboarding) achievements.refresh();
    } catch {
      avatarStatus.textContent = "Не удалось удалить фото. Попробуй ещё раз.";
    } finally { setBusy(false); }
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (saveFields.disabled) return;
    const values = draft();
    if (values.interests.length > 6) {
      saveStatus.textContent = "Выбери до шести интересов.";
      return;
    }
    setBusy(true);
    saveStatus.textContent = "Сохраняем профиль…";
    try {
      const data = Object.fromEntries(Object.entries(values).map(([field, value]) => ["p_" + field, value]));
      const result = await db.rpc("save_community_profile", data);
      if (result.error) throw result.error;
      profile = result.data;
      if (suggestedLevel) {
        suggestedLevel = "";
        params.delete("level");
        history.replaceState(null, "", "profile.html" + location.hash);
      }
      const completedSetup = onboarding;
      if (onboarding && next) { location.replace(next); return; }
      if (onboarding) {
        onboarding = false;
        history.replaceState(null, "", "profile.html");
      }
      fill();
      render(profile);
      showSetup();
      social.show(profile);
      achievements.show(profile);
      showEditor(false);
      feedback.textContent = "Профиль сохранён.";
      if (completedSetup) goToView("overview", "profile-nav-overview");
      else byId("profile-settings-title").focus();
    } catch (error) {
      saveStatus.textContent = ["23505", "P0001"].includes(error?.code) ? error.message
        : "Не удалось сохранить профиль. Изменения остались в форме.";
    } finally { setBusy(false); }
  });

  edit.addEventListener("click", () => {
    showEditor(true);
    byId("profile-editor-title").focus();
  });
  byId("profile-cancel").addEventListener("click", () => {
    if (suggestedLevel) {
      suggestedLevel = "";
      history.replaceState(null, "", "profile.html" + location.hash);
    }
    fill();
    showEditor(false);
    edit.focus();
  });
  byId("profile-preview").addEventListener("click", () => {
    preview = true;
    render(draft());
    achievements.preview(true);
    showView("overview");
    byId("profile-preview-back").focus();
  });
  byId("profile-preview-back").addEventListener("click", () => {
    preview = false;
    render(profile);
    achievements.preview(false);
    goToView("settings", "profile-editor-title");
  });
  copy.addEventListener("click", async () => {
    const url = new URL(forNick(profile.username), location.href).href;
    try {
      await navigator.clipboard.writeText(url);
      feedback.textContent = "Ссылка скопирована.";
    } catch {
      copyFallback.value = url;
      copyFallback.hidden = false;
      copyFallback.select();
      feedback.textContent = "Скопируй выделенную ссылку.";
    }
  });
  retry.addEventListener("click", load);
  content.addEventListener("click", event => {
    const link = event.target.closest('a[href^="#"]');
    const view = link?.hash.slice(1);
    if (!views.includes(view) || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (link.dataset.meetingTab) {
      byId("meetings").querySelector(`button[data-meeting-tab="${link.dataset.meetingTab}"]`).click();
    }
    const headings = { achievements: "profile-achievements-title", meetings: "meetings-title", orders: "orders-title" };
    goToView(view, link.closest("#profile-navigation") ? null : headings[view]);
  });
  window.addEventListener("hashchange", () => { if (profile) showView(requestedView()); });
  window.addEventListener("storage", event => {
    if (event.key === scheduleViewedKey && !byId("overview").hidden) showNextStep();
  });
  window.addEventListener("pageshow", event => { if (event.persisted) load(); });
  db.auth.onAuthStateChange(event => { if (event === "SIGNED_OUT") location.replace("login.html"); });
  load();
})();
