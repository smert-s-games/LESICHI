(function () {
  "use strict";

  const config = window.LESICHI_SUPABASE;
  const byId = id => document.getElementById(id);
  const status = byId("speaker-status");
  const dashboard = byId("speaker-dashboard");
  const retry = byId("speaker-retry");
  const refresh = byId("speaker-refresh");
  const cabinet = byId("speaker-cabinet");
  const name = byId("speaker-name");
  const login = "cabinet.html?next=speaker.html";
  const pageSize = 20;
  const sections = [
    { list: byId("speaker-upcoming"), note: byId("speaker-upcoming-note"), more: byId("speaker-more-upcoming"), history: false },
    { list: byId("speaker-history"), note: byId("speaker-history-note"), more: byId("speaker-more-history"), history: true }
  ];
  const labels = { open: "Запись открыта", full: "Группа заполнена", draft: "Черновик", done: "Завершено", cancelled: "Отменено" };
  let version = 0;

  if (!config?.url || !config?.anonKey || !window.supabase) {
    status.textContent = "Не удалось подключиться к сайту.";
    cabinet.hidden = false;
    return;
  }
  const sb = window.supabase.createClient(config.url, config.anonKey);

  function meetingCard(meeting, history) {
    const card = document.createElement("article");
    card.className = "card speaker-card";
    const top = document.createElement("div");
    top.className = "speaker-card-top";
    const title = document.createElement("h3");
    title.textContent = meeting.title;
    const state = document.createElement("span");
    state.className = "speaker-state";
    state.dataset.status = meeting.status;
    state.textContent = history && ["open", "full", "draft"].includes(meeting.status) ? "Прошло" : labels[meeting.status];
    top.append(title, state);

    const detail = document.createElement("p");
    detail.className = "muted";
    detail.textContent = LesichiSchedule.details(meeting, undefined, { showSpeaker: false, showCapacity: false });
    const count = document.createElement("p");
    count.textContent = "Записались " + meeting.registered + " из " + meeting.max_participants;
    card.append(top, detail, count);
    if (!history) {
      let room;
      try { room = new URL(meeting.zoom_url); } catch { /* An empty link is shown below. */ }
      if (room?.protocol === "https:" && !room.username && !room.password) {
        const link = document.createElement("a");
        link.className = "btn";
        link.href = room.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Открыть комнату";
        card.append(link);
      } else {
        const missing = document.createElement("p");
        missing.className = "muted";
        missing.textContent = "Администратор ещё не добавил ссылку на комнату.";
        card.append(missing);
      }
    }
    return card;
  }

  async function loadPage(section, offset, expected) {
    section.more.disabled = true;
    section.more.hidden = offset === 0;
    try {
      const { data, error } = await sb.rpc("speaker_sessions", { p_history: section.history, p_offset: offset });
      if (expected !== version) return;
      if (error) throw error;
      const rows = (data || []).slice(0, pageSize);
      const cards = rows.map(row => meetingCard(row, section.history));
      if (offset) section.list.append(...cards);
      else section.list.replaceChildren(...cards);
      section.note.textContent = !rows.length && !offset ? (section.history
        ? "История пока пуста."
        : "Ближайших занятий пока нет. Они появятся, когда администратор назначит тебя спикером встречи.") : "";
      section.offset = offset + rows.length;
      section.more.hidden = (data || []).length <= pageSize;
    } finally {
      if (expected === version) section.more.disabled = false;
    }
  }

  async function load() {
    const expected = ++version;
    dashboard.hidden = true;
    cabinet.hidden = true;
    retry.hidden = true;
    name.hidden = true;
    status.textContent = "Проверяем доступ…";
    try {
      const { data, error } = await sb.auth.getSession();
      if (expected !== version) return;
      if (error) throw error;
      if (!data.session) { location.replace(login); return; }
      const profile = await sb.rpc("speaker_name");
      if (expected !== version) return;
      if (profile.error) throw profile.error;
      if (profile.data === null) {
        status.textContent = "Кабинет откроется после того, как администратор назначит аккаунту роль спикера.";
        cabinet.hidden = false;
        return;
      }
      name.textContent = profile.data;
      name.hidden = false;
      status.textContent = "Загружаем занятия…";
      await Promise.all(sections.map(section => loadPage(section, 0, expected)));
      if (expected !== version) return;
      status.textContent = "";
      dashboard.hidden = false;
      window.LesichiSupportNotices?.start(sb, data.session.user.id);
    } catch {
      if (expected !== version) return;
      status.textContent = "Не удалось загрузить кабинет спикера.";
      retry.hidden = false;
    }
  }

  for (const section of sections) {
    section.more.addEventListener("click", async () => {
      const expected = version;
      try { await loadPage(section, section.offset, expected); }
      catch {
        if (expected === version) section.note.textContent = "Не удалось загрузить занятия. Попробуй ещё раз.";
      }
    });
  }
  retry.addEventListener("click", load);
  refresh.addEventListener("click", load);
  window.addEventListener("pageshow", event => { if (event.persisted) load(); });
  sb.auth.onAuthStateChange(event => { if (event === "SIGNED_OUT") location.replace(login); });
  load();
})();
