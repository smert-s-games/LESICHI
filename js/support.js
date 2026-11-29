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

  function bindSend(form, rpc, getFields, sent) {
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
      } catch {
        notice.textContent = "Не удалось отправить. Текст сохранён в форме. Попробуй ещё раз.";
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
      document.getElementById("support-list-title").textContent = "Обращения клиентов";
    } else {
      const form = document.getElementById("support-form");
      const category = params.get("topic");
      if (Array.from(form.elements.category.options).some(option => option.value === category)) {
        form.elements.category.value = category;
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
        const selected = "id,subject,category,updated_at,waiting_for_support";
        let query = db.from("support_threads").select(selected + (admin ? ",profiles(full_name,email)" : ""));
        if (admin) query = query.order("waiting_for_support", { ascending: false });
        else query = query.eq("profile_id", user.id);
        const result = await query.order("updated_at", { ascending: false }).order("id", { ascending: false })
          .range(offset, offset + pageSize);
        if (result.error) throw result.error;
        const rows = result.data.slice(0, pageSize);
        for (const row of rows) {
          const item = document.createElement("li");
          const link = document.createElement("a");
          link.href = support.chatUrl(row.id);
          link.textContent = row.subject;
          const description = document.createElement("p");
          description.className = "muted";
          description.textContent = [
            row.profiles?.full_name || row.profiles?.email,
            support.categoryLabel(row.category),
            row.waiting_for_support ? "Ждёт ответа" : "Есть ответ",
            support.formatDate(row.updated_at)
          ].filter(Boolean).join(" · ");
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
      "id,subject,category,sessions(title)" + (admin ? ",profiles(full_name,email)" : "")
    ).eq("id", threadId).maybeSingle();
    if (result.error) throw result.error;
    const thread = result.data;
    if (!thread) {
      status.textContent = "Обращение недоступно.";
      return;
    }

    document.getElementById("chat-title").textContent = thread.subject;
    document.getElementById("chat-context").textContent = [
      thread.profiles?.full_name || thread.profiles?.email,
      support.categoryLabel(thread.category), thread.sessions?.title
    ].filter(Boolean).join(" · ");
    document.getElementById("support-admin-link").hidden = !admin;
    document.getElementById("support-chat").hidden = false;

    const history = support.mountHistory(db, document.getElementById("chat-history"), thread.id);
    const form = document.getElementById("reply-form");
    bindSend(form, "reply_to_support_thread", values => ({
      p_thread_id: thread.id,
      p_body: values.get("body").trim()
    }), () => {
      form.elements.body.value = "";
      history.refresh();
    });

    setInterval(() => { if (!document.hidden) history.refresh(); }, 15000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) history.refresh(); });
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
    if (params.has("thread")) await showChat(Boolean(result.data));
    else await showIndex(user, Boolean(result.data));
  }

  retry.addEventListener("click", () => location.reload());
  boot().catch(() => {
    status.textContent = "Не удалось открыть поддержку.";
    retry.hidden = false;
  });
})();
