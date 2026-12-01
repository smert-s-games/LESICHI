(function () {
  "use strict";

  const params = new URLSearchParams(location.search);
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const threadId = params.get("thread");
  const status = document.getElementById("support-status");
  const retry = document.getElementById("support-retry");
  const support = window.LesichiSupport;
  const config = window.LESICHI_SUPABASE;
  const db = config?.url && config.anonKey && window.supabase?.createClient(config.url, config.anonKey);
  const pageSize = 20;

  function login() {
    location.replace("cabinet.html?next=" + encodeURIComponent("support.html" + location.search));
  }

  function bindSend(form, rpc, getFields, sent, refreshOnClosed) {
    const fieldset = form.querySelector("fieldset");
    const notice = form.querySelector('[role="status"]');
    let pending;

    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (fieldset.disabled) return;
      const fields = getFields(new FormData(form));
      if (!fields.p_body || ("p_subject" in fields && fields.p_subject.length < 3)) {
        notice.textContent = "Укажи тему из трёх или более символов и напиши сообщение.";
        if (!("p_subject" in fields)) notice.textContent = "Напиши сообщение.";
        return;
      }

      const key = JSON.stringify(fields);
      if (pending?.key !== key) pending = { key, id: crypto.randomUUID() };
      fieldset.disabled = true;
      notice.textContent = "Отправляем…";
      try {
        const result = await db.rpc(rpc, { p_id: pending.id, ...fields });
        if (result.error) throw result.error;
        pending = null;
        notice.textContent = "Отправлено.";
        sent(result.data);
      } catch (error) {
        notice.textContent = error?.message === "support thread closed"
          ? "Вопрос закрыт. Текст сохранён в форме."
          : "Не удалось отправить. Текст сохранён в форме. Попробуй ещё раз.";
        if (error?.message === "support thread closed") refreshOnClosed?.();
      } finally {
        fieldset.disabled = false;
      }
    });
  }

  function showIndex(user, admin) {
    const create = document.getElementById("support-new");
    const list = document.getElementById("support-list");
    const listStatus = document.getElementById("support-list-status");
    const more = document.getElementById("support-more");
    let offset = 0;

    if (admin) {
      create.hidden = true;
      document.getElementById("support-list-title").textContent = "Пользователи поддержки";
    } else {
      const form = document.getElementById("support-form");
      const category = params.get("topic");
      if (Array.from(form.elements.category.options).some(option => option.value === category)) {
        form.elements.category.value = category;
        create.open = true;
      }
      const reportedProfile = params.get("profile");
      if (/^[a-z0-9_]{3,24}$/i.test(reportedProfile || "")) {
        form.elements.subject.value = "Жалоба на профиль @" + reportedProfile;
        create.open = true;
      }
      const session = params.get("session");
      bindSend(form, "open_support_thread", values => ({
        p_subject: values.get("subject").trim(),
        p_category: values.get("category"),
        p_body: values.get("body").trim(),
        p_session_id: uuid.test(session || "") ? session : null
      }), id => location.replace(support.chatUrl(id)));
    }

    async function load() {
      if (more.disabled) return;
      more.disabled = true;
      listStatus.textContent = "Загружаем обращения…";
      try {
        const query = admin
          ? db.from("support_contacts").select("profile_id,full_name,email,open_count,closed_count,last_activity")
            .order("open_count", { ascending: false }).order("last_activity", { ascending: false }).order("profile_id")
          : db.from("support_threads").select("id,subject,category,status,updated_at,waiting_for_support")
            .eq("profile_id", user.id).order("updated_at", { ascending: false }).order("id", { ascending: false });
        const result = await query.range(offset, offset + pageSize);
        if (result.error) throw result.error;
        const rows = result.data.slice(0, pageSize);
        for (const row of rows) {
          const item = document.createElement("li");
          const link = document.createElement("a");
          link.href = admin ? support.clientUrl(row.profile_id) : support.chatUrl(row.id);
          link.textContent = admin ? (row.full_name || row.email || "Без имени") : row.subject;
          const description = document.createElement("p");
          description.className = "muted";
          description.textContent = admin
            ? [row.full_name ? row.email : "", "Открытых: " + row.open_count, "Закрытых: " + row.closed_count,
              support.formatDate(row.last_activity)].filter(Boolean).join(" · ")
            : [support.categoryLabel(row.category), support.threadLabel(row), support.formatDate(row.updated_at)].join(" · ");
          item.append(link, description);
          list.append(item);
        }
        offset += rows.length;
        listStatus.textContent = offset ? "" : "Обращений пока нет.";
        more.textContent = "Показать ещё";
        more.hidden = result.data.length <= pageSize;
      } catch {
        listStatus.textContent = "Не удалось загрузить обращения.";
        more.textContent = "Повторить загрузку";
        more.hidden = false;
      } finally {
        more.disabled = false;
      }
    }

    more.addEventListener("click", load);
    document.getElementById("support-index").hidden = false;
    return load();
  }

  async function showChat(admin) {
    if (!uuid.test(threadId || "")) {
      status.textContent = "Обращение недоступно.";
      return;
    }
    const result = await db.from("support_threads").select(
      "id,profile_id,subject,category,status,waiting_for_support,sessions!support_threads_session_id_fkey(title)" +
      (admin ? ",profiles!support_threads_profile_id_fkey(full_name,email)" : "")
    ).eq("id", threadId).maybeSingle();
    if (result.error) throw result.error;
    const thread = result.data;
    if (!thread) {
      status.textContent = "Обращение недоступно.";
      return;
    }

    document.getElementById("chat-title").textContent = thread.subject;
    document.getElementById("chat-context").textContent = [
      support.categoryLabel(thread.category), thread.sessions?.title
    ].filter(Boolean).join(" · ");
    if (admin) {
      const client = document.getElementById("support-client-link");
      client.href = support.clientUrl(thread.profile_id);
      client.textContent = thread.profiles?.full_name || thread.profiles?.email || "Карточка клиента";
      client.hidden = false;
    }

    const form = document.getElementById("reply-form");
    const label = document.getElementById("chat-thread-state");
    const change = document.getElementById("chat-change-state");
    const notice = document.getElementById("chat-state-notice");
    let saving = false;
    let checking = false;
    let revision = 0;

    function showState(row) {
      thread.status = row.status;
      thread.waiting_for_support = row.waiting_for_support;
      const closed = row.status === "closed";
      const text = support.threadLabel(row);
      if (label.textContent !== text) label.textContent = text;
      label.classList.toggle("support-state--closed", closed);
      form.hidden = closed;
      change.textContent = closed ? "Открыть снова" : "Закрыть вопрос";
    }

    async function refreshState() {
      if (saving || checking) return;
      checking = true;
      const startedAt = revision;
      try {
        const fresh = await db.from("support_threads").select("status,waiting_for_support").eq("id", thread.id).maybeSingle();
        if (!fresh.error && fresh.data && startedAt === revision) showState(fresh.data);
      } catch { /* Keep the current status until the next successful refresh. */ }
      finally { checking = false; }
    }

    if (admin) {
      change.hidden = false;
      change.addEventListener("click", async () => {
        if (saving) return;
        saving = true;
        change.disabled = true;
        revision += 1;
        notice.textContent = "";
        try {
          const nextState = thread.status === "closed" ? "open" : "closed";
          const changed = await db.rpc("set_support_thread_status", { p_thread_id: thread.id, p_status: nextState });
          if (changed.error) throw changed.error;
          showState({ status: changed.data, waiting_for_support: thread.waiting_for_support });
        } catch {
          notice.textContent = "Не удалось сохранить статус. Попробуй ещё раз.";
        } finally {
          saving = false;
          change.disabled = false;
          refreshState();
        }
      });
    }

    showState(thread);
    document.getElementById("support-chat").hidden = false;
    let lastRead;
    const reading = new Set();
    const history = support.mountHistory(db, document.getElementById("chat-history"), thread.id, async through => {
      if (document.hidden || lastRead === through || reading.has(through)) return;
      reading.add(through);
      if (await window.LesichiSupportNotices?.markRead(thread.id, through)) lastRead = through;
      reading.delete(through);
    });
    function refresh() {
      if (document.hidden) return;
      history.refresh();
      refreshState();
    }

    bindSend(form, "reply_to_support_thread", values => ({
      p_thread_id: thread.id,
      p_body: values.get("body").trim()
    }), () => {
      form.elements.body.value = "";
      refresh();
    }, refreshState);

    setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    document.addEventListener("lesichi-support-change", event => {
      if (!event.detail || event.detail === thread.id) refresh();
    });
  }

  async function boot() {
    if (!db || !support) throw Error("support unavailable");
    const auth = await db.auth.getSession();
    if (auth.error) throw auth.error;
    const user = auth.data.session?.user;
    if (!user) {
      login();
      return;
    }
    db.auth.onAuthStateChange((_, session) => {
      if (session?.user.id !== user.id) location.reload();
    });

    const result = await db.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
    if (result.error) throw result.error;
    status.textContent = "";
    window.LesichiSupportNotices?.start(db, user.id);
    if (params.has("thread")) await showChat(Boolean(result.data));
    else await showIndex(user, Boolean(result.data));
  }

  retry.addEventListener("click", () => location.reload());
  boot().catch(() => {
    status.textContent = "Не удалось открыть поддержку.";
    retry.hidden = false;
  });
})();
