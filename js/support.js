(function () {
  "use strict";

  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const support = window.LesichiSupport;
  const pageSize = 20;
  const adminUrl = params => "admin.html?" + new URLSearchParams({ tab: "support", ...params });

  function mount(root, db, { params, user, admin = false, signal } = {}) {
    const threadId = params.get("thread");
    const customer = params.get("customer");
    const byId = id => root.querySelector("#" + id);
    const status = byId("support-status");
    const retry = byId("support-retry");

    function bindSend(form, rpc, getFields, sent, refreshOnClosed) {
      const fieldset = form.querySelector("fieldset");
      const notice = form.querySelector('[role="status"]');
      const write = support.createWriter(db);

      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (fieldset.disabled) return;
        const fields = getFields(new FormData(form));
        if (!fields.p_body || ("p_subject" in fields && fields.p_subject.length < 3)) {
          notice.textContent = "Укажи тему из трёх или более символов и напиши сообщение.";
          if (!("p_subject" in fields)) notice.textContent = "Напиши сообщение.";
          return;
        }

        fieldset.disabled = true;
        notice.textContent = "Отправляем…";
        try {
          const id = await write(rpc, fields);
          notice.textContent = "Отправлено.";
          sent(id);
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

    function showIndex() {
      const create = byId("support-new");
      const list = byId("support-list");
      const listStatus = byId("support-list-status");
      const more = byId("support-more");
      let offset = 0;

      const directory = admin && !uuid.test(customer || "");
      if (admin) {
        if (create) create.hidden = true;
        byId("support-list-title").textContent = directory ? "Пользователи поддержки" : "Обращения клиента";
        if (!directory) {
          const back = byId("support-directory");
          back.hidden = false;
          back.href = adminUrl({});
        }
      } else {
        const form = byId("support-form");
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
          const query = directory
            ? db.from("support_contacts").select("profile_id,full_name,email,open_count,closed_count,last_activity")
              .order("open_count", { ascending: false }).order("last_activity", { ascending: false }).order("profile_id")
            : db.from("support_threads").select("id,subject,category,status,updated_at,waiting_for_support")
              .eq("profile_id", admin ? customer : user.id).order("updated_at", { ascending: false }).order("id", { ascending: false });
          const result = await query.range(offset, offset + pageSize);
          if (result.error) throw result.error;
          const rows = result.data.slice(0, pageSize);
          for (const row of rows) {
            const item = document.createElement("li");
            const link = document.createElement("a");
            link.href = directory ? adminUrl({ customer: row.profile_id }) :
              admin ? adminUrl({ thread: row.id }) : support.chatUrl(row.id);
            if (admin) link.dataset.adminLink = "";
            link.textContent = directory ? (row.full_name || row.email || "Без имени") : row.subject;
            const description = document.createElement("p");
            description.className = "muted";
            description.textContent = directory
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
      byId("support-index").hidden = false;
      return load();
    }

    async function showChat() {
      if (!uuid.test(threadId || "")) {
        status.textContent = "Обращение недоступно.";
        return;
      }
      const result = await db.from("support_threads").select(
        "id,profile_id,subject,category,status,waiting_for_support,sessions!support_threads_session_id_fkey(title)" +
        (admin ? ",profiles!support_threads_profile_id_fkey(full_name,email)" : "")
      ).eq("id", threadId).maybeSingle();
      if (result.error) throw result.error;
      if (signal?.aborted) return;
      const thread = result.data;
      if (!thread) {
        status.textContent = "Обращение недоступно.";
        return;
      }

      byId("chat-title").textContent = thread.subject;
      byId("chat-context").textContent = [
        support.categoryLabel(thread.category), thread.sessions?.title
      ].filter(Boolean).join(" · ");
      if (admin) {
        const back = byId("support-chat-back");
        back.href = adminUrl({ customer: thread.profile_id });
        back.dataset.adminLink = "";
        const client = byId("support-client-link");
        client.dataset.crmLink = "";
        client.href = support.clientUrl(thread.profile_id);
        client.textContent = thread.profiles?.full_name || thread.profiles?.email || "Карточка клиента";
        client.hidden = false;
      }

      const form = byId("reply-form");
      const label = byId("chat-thread-state");
      const change = byId("chat-change-state");
      const notice = byId("chat-state-notice");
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
      byId("support-chat").hidden = false;
      let lastRead;
      const reading = new Set();
      const history = support.mountHistory(db, byId("chat-history"), thread.id, async through => {
        if (signal?.aborted || document.hidden || lastRead === through || reading.has(through)) return;
        reading.add(through);
        if (await window.LesichiSupportNotices?.markRead(thread.id, through)) lastRead = through;
        reading.delete(through);
      });
      function refresh() {
        if (signal?.aborted || document.hidden) return;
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

      const timer = setInterval(refresh, 15000);
      signal?.addEventListener("abort", () => clearInterval(timer), { once: true });
      document.addEventListener("visibilitychange", refresh, { signal });
      document.addEventListener("lesichi-support-change", event => {
        if (!event.detail || event.detail === thread.id) refresh();
      }, { signal });
    }

    async function load() {
      status.textContent = "";
      retry.hidden = true;
      try {
        if (params.has("thread")) await showChat();
        else await showIndex();
      } catch {
        status.textContent = "Не удалось открыть поддержку.";
        retry.hidden = false;
      }
    }

    retry.addEventListener("click", load);
    return load();
  }

  window.LesichiSupportPanel = { mount };
  if (!document.getElementById("support-status")) return;
  const params = new URLSearchParams(location.search);
  const config = window.LESICHI_SUPABASE;
  const db = config?.url && config.anonKey && window.supabase?.createClient(config.url, config.anonKey);
  function login() {
    location.replace("login.html?next=" + encodeURIComponent("support.html" + location.search));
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
    const assurance = await db.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error) throw assurance.error;
    if (assurance.data.currentLevel !== "aal2" && assurance.data.nextLevel === "aal2") {
      login();
      return;
    }
    db.auth.onAuthStateChange((_, session) => {
      if (session?.user.id !== user.id) location.reload();
    });

    const result = await db.rpc("is_admin");
    if (result.error) throw result.error;
    if (result.data) {
      const thread = params.get("thread");
      location.replace(adminUrl(uuid.test(thread || "") ? { thread } : {}));
      return;
    }
    window.LesichiSupportNotices?.start(db, user.id);
    await mount(document, db, { params, user });
  }

  boot().catch(() => {
    document.getElementById("support-status").textContent = "Не удалось открыть поддержку.";
    const retry = document.getElementById("support-retry");
    retry.hidden = false;
    retry.onclick = () => location.reload();
  });
})();
