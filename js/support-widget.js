(function () {
  "use strict";

  const root = new URL("../", document.currentScript.src);
  const notices = window.LesichiSupportNotices;
  const widget = document.createElement("aside");
  widget.className = "support-widget";
  widget.setAttribute("aria-label", "Поддержка");
  widget.innerHTML = `
    <button class="support-widget-launch" type="button" aria-controls="support-widget-panel" aria-expanded="false" aria-label="Открыть чат поддержки">
      <img width="144" height="137" alt="" decoding="async">
      <span class="support-widget-unread" hidden></span>
    </button>
    <section class="support-widget-panel" id="support-widget-panel" role="dialog" aria-labelledby="support-widget-title" hidden>
      <header class="support-widget-header">
        <img width="144" height="137" alt="" decoding="async">
        <div>
          <h2 id="support-widget-title">Поддержка LESICHI</h2>
          <p>Напиши, чем помочь</p>
        </div>
        <button class="support-widget-close" type="button" aria-label="Закрыть чат">×</button>
      </header>
      <nav class="support-widget-links" aria-label="Обращения">
        <a data-widget-all>Все обращения</a>
        <a data-widget-unread hidden>Новые сообщения</a>
        <button type="button" data-widget-new hidden>Новый вопрос</button>
      </nav>
      <div class="support-widget-main">
        <div class="support-widget-intro">
          <p>Привет! Здесь можно задать вопрос команде LESICHI.</p>
          <a data-widget-login class="btn" hidden>Войти, чтобы написать</a>
        </div>
        <div class="support-widget-thread" hidden>
          <p class="support-widget-topic"></p>
          <p class="support-widget-state muted"></p>
          <div class="support-widget-history"></div>
        </div>
      </div>
      <div class="support-widget-footer">
        <p class="support-widget-feedback muted" role="status"></p>
        <button class="btn ghost" type="button" data-widget-retry hidden>Повторить загрузку</button>
        <form class="support-widget-compose" hidden>
          <textarea name="body" aria-label="Сообщение для поддержки" rows="2" maxlength="4000" placeholder="Напиши сообщение…" required></textarea>
          <button type="submit" class="btn" aria-label="Отправить сообщение">↑</button>
        </form>
      </div>
    </section>
  `;
  document.body.append(widget);
  document.body.classList.add("has-support-widget");
  widget.querySelectorAll("img").forEach(image => {
    image.src = new URL("image/site/support-lesik.webp", root).href;
  });

  const $ = selector => widget.querySelector(selector);
  const launch = $(".support-widget-launch");
  const count = $(".support-widget-unread");
  const panel = $(".support-widget-panel");
  const close = $(".support-widget-close");
  const intro = $(".support-widget-intro");
  const login = $("[data-widget-login]");
  const all = $("[data-widget-all]");
  const unreadLink = $("[data-widget-unread]");
  const newQuestion = $("[data-widget-new]");
  const retry = $("[data-widget-retry]");
  const threadPanel = $(".support-widget-thread");
  const historyRoot = $(".support-widget-history");
  const feedback = $(".support-widget-feedback");
  const form = $(".support-widget-compose");
  const field = form.elements.body;
  const send = form.querySelector("button");
  const supportUrl = new URL("support.html", root);
  all.href = supportUrl.href;
  login.href = new URL("login.html?next=support.html", root).href;

  let inbox;
  let thread;
  let history;
  let readThrough;
  let loadingHistory;
  let write;
  let loadVersion = 0;
  let sending = false;
  let refreshing = false;
  let timer;

  function labelLauncher() {
    const unread = notices.current()?.unread?.count;
    const label = panel.hidden ? "Открыть чат поддержки" : "Закрыть чат поддержки";
    launch.setAttribute("aria-label", panel.hidden && unread ? label + " · новых сообщений: " + unread : label);
  }

  function setOpen(open) {
    panel.hidden = !open;
    launch.setAttribute("aria-expanded", String(open));
    labelLauncher();
    clearInterval(timer);
    if (open) {
      close.focus();
      openWidget();
      timer = setInterval(refresh, 15000);
    } else launch.focus();
  }

  function scriptHistory() {
    if (window.LesichiSupport?.createWriter) return Promise.resolve();
    if (!loadingHistory) {
      loadingHistory = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = new URL("js/support-history.js?v=4", root).href;
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      }).finally(() => { loadingHistory = null; });
    }
    return loadingHistory;
  }

  function showState(row) {
    thread = row;
    $(".support-widget-topic").textContent = row.subject;
    const label = LesichiSupport.threadLabel(row);
    const status = $(".support-widget-state");
    if (status.textContent !== label) status.textContent = label;
    form.hidden = row.status === "closed";
    newQuestion.hidden = false;
  }

  function showThread(row) {
    if (!inbox) return;
    intro.hidden = true;
    threadPanel.hidden = false;
    readThrough = null;
    showState(row);
    const sender = inbox;
    history = LesichiSupport.mountHistory(inbox.db, historyRoot, row.id, async through => {
      if (panel.hidden || inbox !== sender || thread?.id !== row.id || readThrough === through) return;
      readThrough = through;
      if (!await notices.markRead(row.id, through) && readThrough === through) readThrough = null;
    });
  }

  function clearThread() {
    thread = history = readThrough = null;
    intro.hidden = false;
    threadPanel.hidden = true;
    historyRoot.replaceChildren();
    form.hidden = true;
    newQuestion.hidden = true;
  }

  function showGuest() {
    clearThread();
    login.hidden = false;
    feedback.textContent = "";
  }

  async function openWidget() {
    if (inbox) { refresh(); return; }
    const version = ++loadVersion;
    retry.hidden = true;
    login.hidden = true;
    feedback.textContent = "Проверяем вход…";
    try {
      const connected = await notices.connect();
      if (version !== loadVersion) return;
      if (!connected) { showGuest(); return; }
      await scriptHistory();
      const columns = "id,subject,status,waiting_for_support";
      const noticeThread = connected.unread?.thread;
      let query = connected.db.from("support_threads").select(columns).eq("profile_id", connected.userId);
      if (noticeThread) query = query.eq("id", noticeThread);
      else query = query.order("updated_at", { ascending: false }).limit(1);
      let result = await query.maybeSingle();
      if (!result.error && noticeThread && !result.data) {
        result = await connected.db.from("support_threads").select(columns).eq("profile_id", connected.userId)
          .order("updated_at", { ascending: false }).limit(1).maybeSingle();
      }
      if (version !== loadVersion || connected.userId !== notices.current()?.userId) return;
      if (result.error) throw result.error;
      inbox = connected;
      write = LesichiSupport.createWriter(inbox.db);
      feedback.textContent = "";
      if (result.data) showThread(result.data);
      else form.hidden = false;
    } catch {
      if (version !== loadVersion) return;
      feedback.textContent = "Не удалось открыть чат.";
      retry.hidden = false;
    }
  }

  async function refresh() {
    if (panel.hidden || document.hidden || !inbox || !thread || refreshing) return;
    const id = thread.id;
    refreshing = true;
    try {
      const pending = history?.refresh();
      const { data, error } = await inbox.db.from("support_threads").select("id,subject,status,waiting_for_support")
        .eq("profile_id", inbox.userId).eq("id", id).maybeSingle();
      if (!error && data && thread?.id === id) showState(data);
      await pending;
    } catch { /* The next refresh can recover without losing the draft. */ }
    finally { refreshing = false; }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    const body = field.value.trim();
    if (!body || !inbox || !write || sending || thread?.status === "closed") return;
    const context = inbox;
    const current = thread;
    sending = send.disabled = newQuestion.disabled = field.readOnly = true;
    feedback.textContent = "Отправляем…";
    try {
      if (current) await write("reply_to_support_thread", { p_thread_id: current.id, p_body: body });
      else {
        const subject = "Вопрос из чата сайта";
        const id = await write("open_support_thread", {
          p_subject: subject, p_category: "other", p_body: body, p_session_id: null
        });
        if (inbox === context) showThread({ id, subject, status: "open", waiting_for_support: true });
      }
      if (inbox !== context) return;
      field.value = "";
      feedback.textContent = "Сообщение отправлено.";
      refresh();
    } catch (error) {
      if (inbox !== context) return;
      feedback.textContent = error?.message === "support thread closed"
        ? "Обращение закрыто. Текст сохранён для нового вопроса."
        : "Не удалось отправить. Текст остался в поле.";
      if (error?.message === "support thread closed") refresh();
    } finally { sending = send.disabled = newQuestion.disabled = field.readOnly = false; }
  };

  function updateUnread() {
    const active = notices.current();
    const unread = active?.unread;
    count.hidden = !unread?.count;
    count.textContent = unread?.count > 99 ? "99+" : unread?.count || "";
    labelLauncher();
    unreadLink.hidden = !unread?.thread;
    if (unread?.thread) unreadLink.href = new URL("support.html?thread=" + encodeURIComponent(unread.thread), root).href;
    if (inbox && inbox.userId !== active?.userId) {
      inbox = write = null;
      loadVersion += 1;
      field.value = "";
      showGuest();
    }
  }

  launch.onclick = () => setOpen(panel.hidden);
  close.onclick = () => setOpen(false);
  retry.onclick = openWidget;
  newQuestion.onclick = () => {
    clearThread();
    feedback.textContent = "";
    form.hidden = false;
    write = LesichiSupport.createWriter(inbox.db);
    field.focus();
  };
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); setOpen(false); }
  });
  document.addEventListener("visibilitychange", refresh);
  document.addEventListener("lesichi-support-inbox", updateUnread);
  document.addEventListener("lesichi-support-change", event => {
    if (!event.detail || event.detail === thread?.id) refresh();
  });
  window.visualViewport?.addEventListener("resize", () => {
    const covered = Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop);
    widget.style.setProperty("--support-keyboard", covered + "px");
  });
  updateUnread();
})();
