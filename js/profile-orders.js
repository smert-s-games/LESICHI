(function () {
  "use strict";

  const statuses = { pending: "Ожидает оплаты", paid: "Оплачено", failed: "Оплата не прошла", refunded: "Возвращено" };
  const pageSize = 20;
  const amountFormat = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
  const dateFormat = new Intl.DateTimeFormat("ru", { dateStyle: "long", timeZone: "Europe/Minsk" });

  function create(db) {
    const list = document.getElementById("orders-list");
    const feedback = document.getElementById("orders-status");
    const refresh = document.getElementById("orders-refresh");
    const more = document.getElementById("orders-more");
    const pendingNote = document.getElementById("orders-pending");
    let owner;
    let version = 0;
    let offset = 0;
    const seen = new Set();
    let hasPending = false;

    function orderItem(order) {
      const item = document.createElement("li");
      const detail = document.createElement("div");
      const title = document.createElement("h3");
      const count = order.sessions_count ?? order.packages?.sessions_count;
      title.textContent = order.packages?.title || (count > 0 ? LesichiPackageLabel(count) : "Заказ");
      const date = document.createElement("p");
      date.className = "muted";
      date.textContent = dateFormat.format(new Date(order.created_at));
      detail.append(title, date);
      const summary = document.createElement("div");
      const status = document.createElement("strong");
      status.textContent = Object.hasOwn(statuses, order.status) ? statuses[order.status] : "Статус недоступен";
      const amount = document.createElement("p");
      amount.textContent = amountFormat.format(order.amount_byn) + " " + order.currency;
      summary.append(status, amount);
      item.append(detail, summary);
      return item;
    }

    async function load(append = false) {
      if (!owner) return;
      const request = ++version;
      const start = append ? offset : 0;
      refresh.disabled = more.disabled = true;
      feedback.textContent = "Загружаем заказы…";
      try {
        const { data, error } = await db.from("payments")
          .select("id,status,amount_byn,currency,created_at,sessions_count,packages(title,sessions_count)")
          .eq("user_id", owner).order("created_at", { ascending: false }).order("id", { ascending: false })
          .range(start, start + pageSize);
        if (request !== version) return;
        if (error) throw error;
        if (!append) {
          list.replaceChildren();
          seen.clear();
          hasPending = false;
        }
        for (const order of data.slice(0, pageSize)) {
          if (seen.has(order.id)) continue;
          seen.add(order.id);
          list.append(orderItem(order));
          hasPending ||= order.status === "pending";
        }
        offset = start + pageSize;
        more.hidden = data.length <= pageSize;
        pendingNote.hidden = !hasPending;
        feedback.textContent = seen.size ? "" : "Заказов пока нет.";
      } catch {
        if (request === version) feedback.textContent = "Не удалось загрузить заказы. Попробуй обновить список.";
      } finally {
        if (request === version) refresh.disabled = more.disabled = false;
      }
    }

    function show(userId) {
      if (userId === owner) return;
      owner = userId;
      version += 1;
      list.replaceChildren();
      seen.clear();
      hasPending = false;
      pendingNote.hidden = more.hidden = true;
      if (owner) load();
    }

    if (window.LesichiWebpayTest) pendingNote.textContent = "Статус обновится после действия в симуляторе WEBPAY.";
    refresh.onclick = () => load();
    more.onclick = () => load(true);
    return { show };
  }

  window.LesichiProfileOrders = { create };
})();
