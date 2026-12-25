(function () {
  "use strict";

  const sections = [
    { items: [["overview", "Обзор"]] },
    { label: "Встречи", items: [["sessions", "Расписание"], ["bookings", "Записи"], ["speakers", "Спикеры"]] },
    { label: "Клиенты", items: [["clients", "CRM"], ["support", "Поддержка"]] },
    { label: "Финансы", items: [["payments", "Оплаты"], ["packages", "Тарифы"], ["promos", "Промокоды"]] },
    { label: "Аналитика", items: [["funnel", "Воронка"], ["margin", "Маржа"]] }
  ];
  const titles = Object.fromEntries(sections.flatMap(section => section.items));
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const region = "Europe/Minsk";
  const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: region, dateStyle: "short" });
  const timeFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: region, hour: "2-digit", minute: "2-digit" });
  const dateFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "long" });
  const shortDateFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "short" });
  const weekdayFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", weekday: "short" });
  const amountFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
  const published = ["open", "full"];

  function day(value) {
    return dayFormat.format(new Date(value));
  }

  function shift(key, by) {
    const date = new Date(key + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + by);
    return date.toISOString().slice(0, 10);
  }

  function weekOf(key) {
    return shift(key, -((new Date(key).getUTCDay() + 6) % 7));
  }

  function validDay(key) {
    return /^\d{4}-\d{2}-\d{2}$/.test(key || "") && !isNaN(Date.parse(key)) && shift(key, 0) === key;
  }

  function start(key) {
    // LESICHI's operating timezone is Europe/Minsk (UTC+03:00).
    return new Date(key + "T00:00:00+03:00").toISOString();
  }

  function href(tab, params = {}) {
    if (tab === "overview") return "admin.html";
    return "admin.html?" + new URLSearchParams({ tab, ...params });
  }

  function route(url) {
    const params = new URL(url, location.href).searchParams;
    const clientId = uuid.test(params.get("client") || "") ? params.get("client") : null;
    const requested = params.get("tab");
    const tab = clientId ? "clients" : Object.hasOwn(titles, requested) ? requested : "overview";
    const sessionId = ["sessions", "bookings", "margin"].includes(tab) && uuid.test(params.get("session") || "") ? params.get("session") : null;
    const status = (tab === "payments" && params.get("status") === "pending") ||
      (tab === "bookings" && params.get("status") === "unmarked") ? params.get("status") : null;
    const week = tab === "sessions" && validDay(params.get("week")) ? weekOf(params.get("week")) : null;
    const thread = tab === "support" && uuid.test(params.get("thread") || "") ? params.get("thread") : null;
    const customer = tab === "support" && uuid.test(params.get("customer") || "") ? params.get("customer") : null;
    return { clientId, tab, sessionId, status, week, thread, customer, all: tab === "sessions" && params.get("view") === "all",
      create: tab === "sessions" && params.get("create") === "1" };
  }

  function destination(view) {
    if (view.clientId) return "admin.html?" + new URLSearchParams({ client: view.clientId });
    const options = {};
    if (view.sessionId) options.session = view.sessionId;
    if (view.week) options.week = view.week;
    if (view.status) options.status = view.status;
    if (view.thread) options.thread = view.thread;
    if (view.customer) options.customer = view.customer;
    if (view.all) options.view = "all";
    if (view.create) options.create = "1";
    return href(view.tab, options);
  }

  function navigation() {
    return sections.map(section =>
      '<div class="admin-nav-group">' + (section.label ? '<p>' + section.label + '</p>' : '') +
      section.items.map(([key, title]) =>
        '<a href="' + href(key) + '" data-tab="' + key + '" data-admin-link>' + title + '</a>'
      ).join("") + '</div>'
    ).join("");
  }

  function meetingLink(meeting) {
    return href("sessions", { week: weekOf(day(meeting.starts_at)), session: meeting.id });
  }

  function activeBookings(bookings) {
    const counts = new Map();
    for (const booking of bookings) counts.set(booking.session_id, (counts.get(booking.session_id) || 0) + 1);
    return counts;
  }

  function stillNeedsAttendance(meeting, now) {
    return meeting.status !== "cancelled" &&
      (meeting.status === "done" || Date.parse(meeting.starts_at) + meeting.duration_min * 60000 <= now);
  }

  async function unmarked(db, now, sessionId, withPeople) {
    const bookings = [];
    const batch = 500;
    const fields = "id,status,sessions!inner(title,starts_at,status,duration_min)" +
      (withPeople ? ",profiles(full_name,email)" : "");
    for (let offset = 0; ; offset += batch) {
      let query = db.from("bookings").select(fields).eq("status", "booked")
        .neq("sessions.status", "cancelled").lte("sessions.starts_at", new Date(now).toISOString());
      if (sessionId) query = query.eq("session_id", sessionId);
      const { data, error } = await query.order("created_at", { ascending: false }).order("id").range(offset, offset + batch - 1);
      if (error) return { error };
      for (const booking of data) {
        if (stillNeedsAttendance(booking.sessions, now)) bookings.push(booking);
      }
      if (data.length < batch) return { data: bookings };
    }
  }

  function button(label, url, kind = "") {
    return '<a class="admin-link-button' + (kind ? " " + kind : "") + '" data-admin-link href="' +
      url.replaceAll("&", "&amp;") + '"' + (kind === "is-selected" ? ' aria-current="true"' : '') + '>' + label + '</a>';
  }

  function occupancy(count, capacity, esc) {
    return '<span class="admin-occupancy"><progress value="' + count + '" max="' + capacity +
      '" aria-label="Заполненность встречи"></progress><span>' + esc(count + " из " + capacity) + '</span></span>';
  }

  async function pastMeetings(db, now, esc, stats) {
    const batch = 500;
    const finished = [];
    for (let offset = 0; ; offset += batch) {
      const { data, error } = await db.from("sessions").select("id,title,status,starts_at,duration_min")
        .in("status", published).lte("starts_at", new Date(now).toISOString())
        .order("starts_at", { ascending: false }).order("id").range(offset, offset + batch - 1);
      if (error || !data) {
        return '<a data-admin-link href="' + href("sessions", { view: "all" }) +
          '"><span>Не удалось проверить прошедшие встречи</span></a>';
      }
      for (const row of data) {
        if (published.includes(row.status) && Number(row.duration_min) > 0 &&
          Date.parse(row.starts_at) + row.duration_min * 60000 <= now) finished.push(row);
      }
      if (data.length < batch) break;
    }
    stats["встречи без закрытия"] = finished.length;
    if (!finished.length) return "";
    const format = new Intl.DateTimeFormat("ru-RU", {
      timeZone: region, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
    });
    return '<details><summary>Прошедшие встречи без закрытия · ' + finished.length + '</summary>' +
      '<p class="muted">Проверь посещаемость и статус встречи. Время начала по Минску.</p>' +
      '<div style="max-height:16rem;overflow:auto;overflow-wrap:anywhere">' +
      finished.map(row => '<a style="display:block;padding:0.6rem 0" data-admin-link href="' + meetingLink(row).replaceAll("&", "&amp;") +
        '"><span>' + esc(format.format(new Date(row.starts_at))) + ' · ' + esc(row.title) + '</span></a>'
      ).join("") + '</div></details>';
  }

  // The router builds the panel off-screen, then moves its child nodes into #panel.
  let stopOverview;
  async function overview(panel, db, esc) {
    let previous = await renderOverview(panel, db, esc);
    const root = panel.querySelector(".admin-overview");
    if (!root) return;
    const message = document.createElement("p");
    message.className = "muted";
    message.setAttribute("role", "status");
    message.setAttribute("aria-atomic", "true");
    message.textContent = "Автопроверка каждые 2 минуты";
    root.querySelector(".admin-queue").append(message);
    setTimeout(() => {
      if (!root.isConnected) return;
      stopOverview?.();
      let busy = false;
      const observer = new MutationObserver(() => { if (!root.isConnected) stop(); });
      const timer = setInterval(refresh, 120000);
      function stop() {
        clearInterval(timer);
        observer.disconnect();
        document.removeEventListener("visibilitychange", refresh);
        window.removeEventListener("pageshow", restored);
        if (stopOverview === stop) stopOverview = null;
      }
      function restored(event) { if (event.persisted) refresh(); }
      async function refresh() {
        if (!root.isConnected) return stop();
        if (busy || document.hidden) return;
        busy = true;
        try {
          const temp = document.createElement("div");
          const current = await renderOverview(temp, db, esc);
          if (!root.isConnected || stopOverview !== stop) return;
          if (Object.keys(current).filter(key => !key.endsWith("Telegram")).length < 5) throw new Error("Incomplete overview");
          const changed = Object.keys(current).filter(key => current[key] > previous[key]);
          const live = root.querySelector(".admin-queue");
          const fresh = temp.querySelector(".admin-queue");
          // Keep the live region mounted, preserve disclosure state, focus and scroll.
          const details = live.querySelector("details");
          const next = fresh.querySelector("details");
          if (details && next) next.open = details.open;
          const scroll = details?.querySelector("div")?.scrollTop || 0;
          const focused = document.activeElement;
          const hadFocus = live.contains(focused);
          const links = Array.from(fresh.querySelectorAll("a"));
          const target = hadFocus && (focused.tagName === "SUMMARY" ? fresh.querySelector("summary") :
            links.find(link => link.href === focused.href && link.querySelector("span")?.textContent === focused.querySelector("span")?.textContent)
              || links.find(link => link.href === focused.href));
          for (const child of Array.from(live.children)) if (child !== message) child.remove();
          for (const child of Array.from(fresh.children)) live.insertBefore(child, message);
          if (next && scroll) next.querySelector("div").scrollTop = scroll;
          if (hadFocus) (target || links[0])?.focus({ preventScroll: true });
          for (const selector of [".admin-nearest", ".admin-metrics", ".admin-agenda", ".admin-trend"]) {
            const old = root.querySelector(selector);
            const replacement = temp.querySelector(selector);
            if (!old.contains(focused) && old.outerHTML !== replacement.outerHTML) old.replaceWith(replacement);
          }
          const time = timeFormat.format(new Date());
          message.textContent = changed.length ? "Новые задачи · " + time + " · " +
            changed.map(key => key + " +" + (current[key] - previous[key])).join(", ") :
            "Проверено в " + time + " · каждые 2 минуты";
          previous = current;
        } catch {
          message.textContent = "Не удалось обновить обзор. Повторим через 2 минуты.";
        } finally {
          busy = false;
        }
      }
      stopOverview = stop;
      observer.observe(root.parentNode, { childList: true });
      document.addEventListener("visibilitychange", refresh);
      window.addEventListener("pageshow", restored);
    }, 0);
  }

  async function renderOverview(panel, db, esc) {
    const now = Date.now();
    const today = day(now);
    const stats = {};
    const agendaEnd = shift(today, 7);
    const trendStart = shift(today, -6);
    const [meetings, reservations, pending, attendance, payments, overdue, available, pastNote, delivery] = await Promise.all([
      db.from("sessions").select("id,title,speaker_name,starts_at,duration_min,max_participants,status")
        .in("status", published).gte("starts_at", start(today)).lt("starts_at", start(agendaEnd)).order("starts_at"),
      db.from("bookings").select("session_id,sessions!inner(starts_at,status)")
        .eq("status", "booked").in("sessions.status", published)
        .gte("sessions.starts_at", start(today)).lt("sessions.starts_at", start(shift(today, 1))),
      db.from("payments").select("id", { count: "exact", head: true }).eq("status", "pending"),
      unmarked(db, now, null, false),
      db.from("payments").select("amount_byn,paid_at").eq("status", "paid")
        .gte("paid_at", start(trendStart)).lt("paid_at", start(shift(today, 1))),
      db.from("payments").select("id", { count: "exact", head: true })
        .eq("status", "pending").lt("created_at", new Date(now - 48 * 3600000).toISOString()),
      db.from("sessions_with_seats").select("id").eq("status", "open").gt("seats_left", 0)
        .gt("starts_at", new Date(now).toISOString()).lt("starts_at", new Date(now + 7 * 86400000).toISOString()).limit(1),
      pastMeetings(db, now, esc, stats),
      Promise.resolve().then(() => db.rpc("admin_delivery_health")).catch(() => null)
    ]);
    const rows = meetings.data || [];
    const todayRows = rows.filter(meeting => day(meeting.starts_at) === today);
    const next = rows.filter(meeting => Date.parse(meeting.starts_at) + meeting.duration_min * 60000 > now).slice(0, 4);
    const reserved = activeBookings(reservations.data || []);
    const nextIds = next.filter(meeting => day(meeting.starts_at) !== today).map(meeting => meeting.id);
    let laterReservations;
    if (nextIds.length) {
      laterReservations = await db.from("bookings").select("session_id").eq("status", "booked").in("session_id", nextIds);
      for (const [id, count] of activeBookings(laterReservations.data || [])) reserved.set(id, count);
    }
    const free = todayRows.filter(meeting => meeting.status === "open" && Date.parse(meeting.starts_at) > now).reduce(
      (sum, meeting) => sum + Math.max(0, meeting.max_participants - (reserved.get(meeting.id) || 0)), 0
    );
    const unmarkedTotal = attendance.error ? "—" : attendance.data.length;
    const pendingTotal = pending.error || pending.count == null ? "—" : pending.count;
    const overdueNote = overdue.error || overdue.count == null
      ? '<span>Не удалось проверить срок ожидания оплаты</span>'
      : overdue.count > 0 ? '<span>Ждут проверки более 48 ч</span><strong>' + esc(overdue.count) + '</strong>' : "";
    const scheduleNote = available.error || !available.data
      ? "Не удалось проверить свободные места"
      : !available.data.length ? "Нет мест для записи на ближайшие 7 дней" : "";
    const metrics = [
      ["Встречи сегодня", meetings.error ? "—" : todayRows.length, href("sessions"), "lilac"],
      ["Оплаты к проверке", pendingTotal, href("payments", { status: "pending" }), "peach"],
      ["Свободно сегодня", meetings.error || reservations.error ? "—" : free, href("sessions"), "mint"]
    ];
    const nearest = next.find(meeting => Date.parse(meeting.starts_at) > now) || next[0];
    const empty = '<p class="muted">' + (meetings.error
      ? 'Не удалось загрузить встречи.' : 'На ближайшие семь дней опубликованных встреч нет.') + '</p>';
    function meetingRow(meeting) {
      const date = day(meeting.starts_at);
      const count = reserved.get(meeting.id) || 0;
      const missing = date === today ? reservations.error : laterReservations?.error;
      const dateLabel = Date.parse(meeting.starts_at) <= now ? "Идёт сейчас" :
        date === today ? "Сегодня" : shortDateFormat.format(new Date(date));
      return '<div class="admin-agenda-time"><strong>' + esc(timeFormat.format(new Date(meeting.starts_at))) +
        '</strong><span>' + esc(dateLabel) +
        '</span></div><div class="admin-agenda-info"><strong>' + esc(meeting.title) + '</strong>' +
        (meeting.speaker_name ? '<span class="muted">' + esc(meeting.speaker_name) + '</span>' : '') +
        (missing ? '<span class="muted">Нет данных о записях</span>' : occupancy(count, meeting.max_participants, esc)) +
        '</div>' + button("Открыть", meetingLink(meeting));
    }

    const health = delivery?.data;
    const deliveryNote = !health || delivery.error
      ? '<p class="muted">Не удалось проверить доставку в Telegram.</p>'
      : health.failed || health.delayed
        ? '<p role="status">Telegram за 7 дней. Ошибки или статус неизвестен — ' + esc(health.failed) +
          '. Задержка более 10 мин — ' + esc(health.delayed) + '. Проверь работу бота перед повторной отправкой.</p>'
        : "";
    panel.innerHTML = '<div class="admin-overview"><section class="card admin-nearest">' +
      '<div class="admin-panel-heading"><h2>Ближайшая встреча</h2></div>' +
      (nearest ? '<div class="admin-meeting-line">' + meetingRow(nearest) + '</div>' : empty) +
      '</section><section class="card admin-queue"><h2>Требует внимания</h2>' +
      '<a data-admin-link href="' + href("payments", { status: "pending" }).replaceAll("&", "&amp;") +
      '"><span>Подтвердить оплату</span><strong>' + pendingTotal + '</strong></a>' +
      (overdueNote ? '<a data-admin-link href="' + href("payments", { status: "pending" }).replaceAll("&", "&amp;") +
        '">' + overdueNote + '</a>' : '') +
      (scheduleNote ? '<a data-admin-link href="' + href("sessions") + '"><span>' + scheduleNote + '</span></a>' : '') +
      deliveryNote + '<a data-admin-link href="' + href("bookings", { status: "unmarked" }).replaceAll("&", "&amp;") +
      '"><span>Отметить посещение</span><strong>' + unmarkedTotal + '</strong></a>' + pastNote + '</section>' +
      '<div class="admin-metrics">' + metrics.map(([label, total, url, color]) =>
      '<a class="admin-metric admin-tone-' + color + '" data-admin-link href="' + url + '"><span>' + label +
      '</span><strong>' + esc(total) + '</strong></a>'
    ).join("") + '</div><section class="card admin-agenda"' + (next.length < 2 ? ' data-mobile-empty' : '') + '>' +
      '<div class="admin-panel-heading"><h2>Ближайшие встречи</h2>' + button("Расписание", href("sessions")) + '</div>' +
      (next.length ? '<ul>' + next.map(meeting =>
        '<li class="admin-meeting-line"' + (meeting === nearest ? ' data-featured-meeting' : '') + '>' +
        meetingRow(meeting) + '</li>'
      ).join("") + '</ul>' : empty) + '</section>' +
      '<section class="card admin-trend"><div class="admin-panel-heading"><h2>Подтверждённые оплаты за 7 дней</h2>' +
      button("Все оплаты", href("payments")) + '</div>' + paymentTrend(payments, trendStart, esc) + '</section></div>';
    if (health && !delivery.error) {
      stats["сбои Telegram"] = health.failed;
      stats["задержки Telegram"] = health.delayed;
    }
    if (!pending.error && pending.count != null) stats["оплаты"] = pending.count;
    if (!overdue.error && overdue.count != null) stats["старше 48 ч"] = overdue.count;
    if (!available.error && available.data) stats["нет мест на неделю"] = Number(!available.data.length);
    if (!attendance.error) stats["посещаемость"] = attendance.data.length;
    return stats;
  }

  function paymentTrend(result, from, esc) {
    if (result.error) return '<p class="muted">Не удалось загрузить оплаты.</p>';
    const days = new Map(Array.from({ length: 7 }, (_, index) => [shift(from, index), 0]));
    for (const payment of result.data || []) {
      const key = day(payment.paid_at);
      if (days.has(key)) days.set(key, days.get(key) + Math.round(Number(payment.amount_byn) * 100));
    }
    const totals = [...days.values()];
    const sum = totals.reduce((total, value) => total + value, 0);
    if (!sum) return '<p class="muted">Подтверждённых оплат за этот период пока нет.</p>';
    const max = Math.max(...totals);
    return '<strong class="admin-trend-total">' + esc(amountFormat.format(sum / 100)) + ' BYN</strong>' +
      '<ul class="admin-trend-bars">' + [...days].map(([key, value]) => {
        const label = dateFormat.format(new Date(key)) + " · " + amountFormat.format(value / 100) + " BYN";
        return '<li title="' + esc(label) + '"><span class="admin-trend-bar" aria-hidden="true" style="--value:' +
          value / max * 100 + '%"></span><span class="admin-visually-hidden">' + esc(label) + '</span>' +
          '<span aria-hidden="true">' + esc(weekdayFormat.format(new Date(key))) + '</span></li>';
      }).join("") + '</ul>';
  }

  function calendar(week, rows, booked, selected, esc) {
    const today = day(Date.now());
    const last = shift(week, 6);
    const dates = dateFormat.formatRange(new Date(week), new Date(last));
    const statuses = { draft: "Черновик", cancelled: "Отменена", done: "Завершена" };
    const days = new Map(Array.from({ length: 7 }, (_, index) => [shift(week, index), []]));
    for (const meeting of rows) days.get(day(meeting.starts_at))?.push(meeting);
    return '<section class="card admin-calendar"><div class="admin-panel-heading"><div><h2>' + esc(dates) +
      '</h2><p class="muted">Время по Минску</p></div><div class="admin-calendar-nav">' +
      '<a class="admin-link-button" aria-label="Предыдущая неделя" data-admin-link href="' +
      href("sessions", { week: shift(week, -7) }).replaceAll("&", "&amp;") + '">‹</a>' +
      button("Эта неделя", href("sessions")) +
      '<a class="admin-link-button" aria-label="Следующая неделя" data-admin-link href="' +
      href("sessions", { week: shift(week, 7) }).replaceAll("&", "&amp;") + '">›</a>' +
      '</div></div><div class="admin-calendar-grid">' + [...days].map(([key, meetings]) => {
        const date = new Date(key);
        const list = meetings.map(meeting => {
          const count = (booked[meeting.id] || []).length;
          return '<a class="admin-calendar-event" data-state="' + esc(meeting.status) + '" data-admin-link href="' +
            meetingLink(meeting).replaceAll("&", "&amp;") + '"' + (selected === meeting.id ? ' aria-current="true"' : '') + '>' +
            '<time datetime="' + esc(meeting.starts_at) + '">' + esc(timeFormat.format(new Date(meeting.starts_at))) + '</time><strong>' +
            esc(meeting.title) + '</strong><span>' + esc(statuses[meeting.status] || count + " из " + meeting.max_participants) + '</span></a>';
        }).join("");
        return '<section class="admin-calendar-day' + (key === today ? ' admin-calendar-today' : '') +
          '"' + (meetings.length ? "" : " data-empty") + '><h3><time datetime="' + key + '"' + (key === today ? ' aria-current="date"' : '') + '>' +
          esc(weekdayFormat.format(date)) + '<strong>' + date.getUTCDate() + '</strong></time></h3>' + list + '</section>';
      }).join("") + '</div>' + (rows.length ? '' : '<p class="muted admin-calendar-empty">На этой неделе встреч нет.</p>') + '</section>';
  }

  window.LesichiAdminWorkspace = {
    route, href, destination, navigation, titles, day, weekOf, shift, start, overview, unmarked, calendar, button, meetingLink
  };
})();
