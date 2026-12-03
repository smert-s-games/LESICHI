(function () {
  "use strict";

  const categories = {
    booking: "Запись на встречу",
    zoom: "Вход в Zoom",
    payment: "Оплата и баланс",
    other: "Другое"
  };
  const dateTime = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short" });
  const pageSize = 30;

  function chatUrl(id) {
    return "support.html?thread=" + encodeURIComponent(id);
  }

  function clientUrl(id) {
    return "admin.html?client=" + encodeURIComponent(id);
  }

  function threadLabel(thread) {
    if (thread.status === "closed") return "Закрыт";
    return thread.waiting_for_support ? "Открыт · Ждёт ответа" : "Открыт · Есть ответ";
  }

  function categoryLabel(value) {
    return categories[value] || categories.other;
  }

  function formatDate(value) {
    return dateTime.format(new Date(value));
  }

  function messageItem(row) {
    const item = document.createElement("li");
    item.className = row.is_support ? "support-message support-message--staff" : "support-message";
    const header = document.createElement("strong");
    header.textContent = row.is_support ? "Поддержка" : "Участник";
    const time = document.createElement("time");
    time.dateTime = row.created_at;
    time.textContent = formatDate(row.created_at);
    const body = document.createElement("p");
    body.textContent = row.body;
    item.append(header, " · ", time, body);
    return item;
  }

  function createWriter(db) {
    let pending;
    return async (rpc, fields) => {
      const key = JSON.stringify([rpc, fields]);
      if (pending?.key !== key) pending = { key, id: crypto.randomUUID() };
      const result = await db.rpc(rpc, { p_id: pending.id, ...fields });
      if (result.error) throw result.error;
      pending = null;
      return result.data;
    };
  }

  function mountHistory(db, root, id, onRead) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn ghost";
    button.hidden = true;
    const status = document.createElement("p");
    status.className = "muted support-history-status";
    status.setAttribute("role", "status");
    const list = document.createElement("ul");
    list.className = "support-messages";
    list.setAttribute("aria-label", "Сообщения");
    if (onRead) list.setAttribute("aria-live", "polite");
    root.replaceChildren(button, status, list);
    let oldest;
    let newest;
    let more = false;
    let retry;
    let pending;

    function nearBottom() {
      return list.scrollHeight - list.clientHeight - list.scrollTop < 48;
    }

    function seen() {
      if (onRead && newest && nearBottom()) onRead(newest);
    }

    if (onRead) list.addEventListener("scroll", seen, { passive: true });

    async function load(mode) {
      button.disabled = true;
      try {
        let query = db.from("support_messages").select("created_at,is_support,body").eq("thread_id", id)
          .order("created_at", { ascending: mode === "new" }).limit(pageSize + 1);
        if (mode === "older") query = query.lt("created_at", oldest);
        if (mode === "new") query = query.gt("created_at", newest);
        const result = await query;
        if (result.error) throw result.error;

        const rows = result.data.slice(0, pageSize);
        const scrollHeight = list.scrollHeight;
        const follow = onRead && (mode === "initial" || nearBottom());
        if (mode === "new") {
          if (rows.length) newest = rows.at(-1).created_at;
          list.append(...rows.map(messageItem));
        } else {
          rows.reverse();
          if (rows.length) {
            oldest = rows[0].created_at;
            newest ||= rows.at(-1).created_at;
            list.prepend(...rows.map(messageItem));
          }
          more = result.data.length > pageSize;
        }
        if (onRead) {
          if (mode === "older") list.scrollTop += list.scrollHeight - scrollHeight;
          else if (follow) list.scrollTop = list.scrollHeight;
          seen();
        }
        if (retry === mode) retry = null;
        status.textContent = retry ? "Не удалось загрузить переписку." : (newest ? "" : "Сообщений пока нет.");
      } catch {
        retry = mode;
        status.textContent = "Не удалось загрузить переписку.";
      } finally {
        button.textContent = retry ? "Повторить загрузку" : "Показать более ранние сообщения";
        button.hidden = !retry && !more;
        button.disabled = false;
      }
    }

    function request(mode) {
      if (!pending) pending = load(mode).finally(() => { pending = null; });
      return pending;
    }

    button.addEventListener("click", () => request(retry || "older"));
    status.textContent = "Загружаем сообщения…";
    request("initial");
    return {
      async refresh() {
        await pending;
        if (root.isConnected) await request(newest ? "new" : "initial");
      }
    };
  }

  window.LesichiSupport = { chatUrl, clientUrl, threadLabel, categoryLabel, formatDate, mountHistory, createWriter };
})();
