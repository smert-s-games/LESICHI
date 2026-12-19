(function () {
  "use strict";

  const cancellationHours = 12;
  const cancellationWindow = cancellationHours * 60 * 60 * 1000;
  const cancellationClosed = "Самостоятельная отмена закрыта за " + cancellationHours + " часов до начала встречи.";
  const labels = { attended: "Посетил", no_show: "Пропуск", cancelled: "Запись отменена", booked: "Встреча прошла" };

  function withTimeout(promise, ms = 12000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("timeout")), ms);
      promise.then(resolve, reject).finally(() => clearTimeout(timer));
    });
  }

  function messageFor(error) {
    const text = error?.message || "";
    if (/duplicate key|already booked/i.test(text)) return "Ты уже записан на эту встречу.";
    if (/no sessions left/i.test(text)) return "На балансе закончились занятия.";
    if (/too late to cancel/i.test(text)) return cancellationClosed;
    if (/no seats/i.test(text)) return "На эту встречу уже нет свободных мест.";
    if (/already started|session unavailable/i.test(text)) return "Эта встреча больше недоступна для записи.";
    return "Не удалось выполнить действие. Проверь список встреч и попробуй ещё раз.";
  }

  function create(db, onActivity) {
    const byId = id => document.getElementById(id);
    const section = byId("meetings");
    const status = byId("meetings-status");
    const selection = byId("meetings-selection");
    const retry = byId("meetings-retry");
    const payments = document.createElement("div");
    payments.className = "meeting-note";
    payments.hidden = true;
    retry.before(payments);
    const dialog = byId("booking-dialog");
    const historyList = byId("meetings-history");
    const historyDetails = historyList.parentElement;
    let active = false;
    let account;
    let selectedId;
    let prompted = false;
    let loadVersion = 0;
    let loading = false;
    let mutating = false;
    let pending;
    let data;

    function note(text, error = false) {
      status.textContent = text;
      status.toggleAttribute("data-error", error);
    }

    function pane(name) {
      section.querySelectorAll("[data-meeting-pane]").forEach(node => { node.hidden = node.dataset.meetingPane !== name; });
      section.querySelectorAll("[data-meeting-tab]").forEach(button => {
        button.setAttribute("aria-pressed", String(button.dataset.meetingTab === name));
      });
    }

    async function balance(uid, now) {
      const result = await withTimeout(db.from("user_packages").select("sessions_left").eq("user_id", uid)
        .or("expires_at.is.null,expires_at.gt." + now));
      if (result.error) throw result.error;
      return (result.data || []).reduce((sum, pack) => sum + Number(pack.sessions_left), 0);
    }

    function card(meeting) {
      const item = document.createElement("article");
      item.className = "profile-meeting";
      const description = document.createElement("div");
      const title = document.createElement("h3");
      title.textContent = meeting.title || "Встреча";
      const details = document.createElement("p");
      details.className = "muted";
      details.textContent = LesichiSchedule.details(meeting, data.zone);
      description.append(title, details);
      item.append(description);
      const actions = document.createElement("div");
      actions.className = "profile-actions";
      return { item, description, details, actions };
    }

    function button(label, fn, className = "btn ghost") {
      const element = document.createElement("button");
      element.type = "button";
      element.className = className;
      element.textContent = label;
      element.onclick = fn;
      return element;
    }

    function paragraph(text) {
      const item = document.createElement("p");
      item.className = "muted";
      item.textContent = text;
      return item;
    }

    function singleOrder(session) {
      return "order.html?pack=single&session=" + encodeURIComponent(session);
    }

    function available(meeting) {
      const row = card(meeting);
      row.details.append(" · Свободно: " + meeting.seats_left);
      if (data.left < 1 && meeting.id !== data.choice) {
        const buy = document.createElement("a");
        buy.className = "btn ghost";
        buy.href = singleOrder(meeting.id);
        buy.textContent = "Купить занятие";
        row.actions.append(buy);
      } else {
        const book = button("Записаться", () => confirm(meeting, book), "btn");
        book.disabled = data.left < 1;
        row.actions.append(book);
      }
      row.item.append(row.actions);
      return row.item;
    }

    function booked(booking, past) {
      const meeting = booking.sessions;
      const row = card(meeting);
      if (past) {
        row.description.append(paragraph(meeting.status === "cancelled" ? "Встреча отменена клубом" : labels[booking.status]));
        return row.item;
      }
      let room;
      try { room = new URL(data.links.get(booking.session_id)); } catch { /* The room can be assigned later. */ }
      if (room?.protocol === "https:" && !room.username && !room.password) {
        const link = document.createElement("a");
        link.className = "btn";
        link.href = room.href;
        link.rel = "noopener noreferrer";
        link.target = "_blank";
        link.textContent = "Открыть Zoom";
        row.actions.append(link);
      } else {
        row.description.append(paragraph(data.roomError ? "Ссылка не загрузилась. Попробуй обновить список." : "Ссылка появится перед встречей."));
      }
      const deadline = Date.parse(meeting.starts_at) - cancellationWindow;
      const deadlineNote = paragraph("");
      const cancel = button("Отменить запись", () => {
        if (Date.now() >= deadline) { showDeadline(); return; }
        confirm(meeting, cancel, { id: booking.id, deadline });
      });
      function showDeadline() {
        cancel.disabled = Date.now() >= deadline;
        deadlineNote.textContent = cancel.disabled ? cancellationClosed
          : "Отменить можно до " + LesichiSchedule.deadline(new Date(deadline), data.zone) + ".";
      }
      showDeadline();
      const help = document.createElement("a");
      help.href = "support.html?topic=zoom&session=" + encodeURIComponent(booking.session_id);
      help.textContent = "Нужна помощь со входом?";
      row.description.append(deadlineNote, help);
      row.actions.append(cancel);
      row.item.append(row.actions);
      return row.item;
    }

    function renderPayments() {
      payments.replaceChildren();
      payments.hidden = data.orders?.length === 0;
      if (payments.hidden) return;
      if (!data.orders) {
        payments.append(paragraph("Статус оплаты не загрузился. Обнови список перед повторным заказом."));
      } else {
        const title = document.createElement("strong");
        title.textContent = "Ждём подтверждения оплаты";
        payments.append(title);
        const amounts = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
        for (const order of data.orders) {
          const number = order.id.slice(0, 8).toUpperCase();
          const count = order.sessions_count ? " · Занятий: " + order.sessions_count : "";
          const item = paragraph("№ " + number + " · " + amounts.format(order.amount_byn) + " BYN" + count);
          const session = data.available.find(meeting => meeting.id === order.requested_session_id);
          if (session) item.append(" · " + session.title);
          payments.append(item);
        }
        payments.append(paragraph("После начисления занятий подтверди запись отдельно. Оплата не резервирует место."));
      }
      const help = document.createElement("a");
      help.href = "support.html?topic=payment";
      help.textContent = "Помощь с оплатой";
      payments.append(help);
    }

    function render() {
      renderPayments();
      byId("meetings-balance").textContent = String(data.left);
      byId("meetings-no-credit").hidden = data.left > 0;
      const chosen = data.available.some(meeting => meeting.id === data.choice);
      const single = byId("meeting-buy-single");
      single.hidden = !chosen || data.left > 0 || data.waitingForPayment;
      single.href = chosen ? singleOrder(data.choice) : "order.html?pack=single";
      byId("meeting-buy-pack").href = chosen
        ? "index.html?session=" + encodeURIComponent(data.choice) + "#pricing" : "index.html#pricing";
      byId("meetings-available-list").replaceChildren(...(data.available.length ? data.available.map(available)
        : [paragraph("Свободных встреч пока нет.")]));
      byId("meetings-booked-list").replaceChildren(...(data.upcoming.length ? data.upcoming.map(row => booked(row, false))
        : [paragraph("Предстоящих записей пока нет.")]));
      historyDetails.hidden = !data.past.length;
      historyList.replaceChildren(...data.past.map(row => booked(row, true)));
    }

    function highlightSelection() {
      if (!active || !data) return;
      if (!data.choice) { selection.textContent = ""; return; }
      const explicit = data.choice === selectedId;
      const existing = data.upcoming.find(row => row.session_id === data.choice);
      const past = data.past.find(row => row.session_id === data.choice && row.status !== "cancelled");
      const meeting = data.available.find(row => row.id === data.choice);
      if (existing || past) {
        if (explicit && !prompted) pane("mine");
        if (explicit) prompted = true;
        if (past) historyDetails.open = true;
        selection.textContent = (existing ? "Твоя запись: " : "Встреча из истории: ") + (existing || past).sessions.title;
      } else if (meeting) {
        selection.textContent = "Выбрана встреча: " + meeting.title +
          (data.waitingForPayment && data.left < 1 ? ". Оплата ещё ожидает подтверждения." : "");
        if (explicit && !prompted) {
          pane("available");
          if (data.left > 0) {
            prompted = true;
            confirm(meeting);
          }
        }
      } else {
        selection.textContent = "Эта встреча больше недоступна для записи. Посмотри другие встречи.";
      }
    }

    async function load() {
      const version = ++loadVersion;
      const uid = account;
      const now = new Date();
      const timestamp = now.toISOString();
      loading = true;
      retry.hidden = false;
      retry.disabled = true;
      section.setAttribute("aria-busy", "true");
      if (!mutating) note("Загружаем встречи…");
      try {
        const [profile, left, sessions, bookings, room, order, unpaid] = await Promise.all([
          withTimeout(db.from("profiles").select("timezone").eq("id", uid).maybeSingle()),
          balance(uid, timestamp),
          withTimeout(db.from("sessions_with_seats")
            .select("id,title,room,speaker_name,level,starts_at,duration_min,max_participants,seats_left,status")
            .gte("starts_at", timestamp).in("status", ["open", "full"]).order("starts_at", { ascending: true })),
          withTimeout(db.from("bookings").select("id,status,session_id,sessions(title,room,speaker_name,level,starts_at,duration_min,max_participants,status)")
            .eq("user_id", uid).order("created_at", { ascending: false })),
          withTimeout(db.from("session_links").select("session_id,zoom_url"), 5000).catch(error => ({ error })),
          withTimeout(db.from("payments").select("requested_session_id,status").eq("user_id", uid)
            .not("requested_session_id", "is", null).in("status", ["pending", "paid"])
            .order("created_at", { ascending: false }).order("id", { ascending: false })
            .limit(1).maybeSingle(), 5000).catch(() => null),
          withTimeout(db.from("payments").select("id,amount_byn,sessions_count,requested_session_id")
            .eq("user_id", uid).eq("status", "pending")
            .order("created_at", { ascending: false }).order("id", { ascending: false }), 5000).catch(() => null)
        ]);
        if (version !== loadVersion) return false;
        if (profile.error || sessions.error || bookings.error) throw profile.error || sessions.error || bookings.error;
        const entries = (bookings.data || []).filter(row => row.sessions?.starts_at);
        const isUpcoming = ({ status, sessions: meeting }) => status === "booked" &&
          ["open", "full"].includes(meeting.status) && Date.parse(meeting.starts_at) + meeting.duration_min * 60000 > now.getTime();
        const upcoming = entries.filter(isUpcoming).sort((a, b) => Date.parse(a.sessions.starts_at) - Date.parse(b.sessions.starts_at));
        const bookedIds = new Set(upcoming.map(row => row.session_id));
        const slots = (sessions.data || []).filter(s => s.status === "open" && s.seats_left > 0 && !bookedIds.has(s.id));
        const remembered = order?.data?.requested_session_id;
        const alreadyBooked = entries.some(row => row.session_id === remembered && row.status !== "cancelled");
        const choice = selectedId || (alreadyBooked ? null : remembered);
        data = {
          zone: profile.data?.timezone, left, upcoming, past: entries.filter(row => !isUpcoming(row)),
          orders: unpaid?.data, choice,
          waitingForPayment: Boolean(choice && (unpaid?.data?.some(row => row.requested_session_id === choice)
            ?? (choice === remembered && order?.data?.status === "pending"))),
          available: [...slots.filter(s => s.id === choice), ...slots.filter(s => s.id !== choice)],
          links: new Map((room.data || []).map(row => [row.session_id, row.zoom_url])), roomError: room.error
        };
        render();
        loading = false;
        if (!mutating) note("");
        highlightSelection();
        return true;
      } catch {
        if (version === loadVersion) {
          note("Не удалось загрузить встречи.", true);
        }
        return false;
      } finally {
        if (version === loadVersion) {
          loading = false;
          retry.disabled = false;
          section.removeAttribute("aria-busy");
        }
      }
    }

    function confirm(meeting, control, cancellation) {
      if (loading || mutating || dialog.open || !active) return;
      pending = { id: cancellation?.id ?? meeting.id, control, cancellation };
      byId("booking-title").textContent = cancellation ? "Отменить запись?" : "Подтвердить запись";
      dialog.querySelector('[value="confirm"]').textContent = cancellation ? "Отменить запись" : "Подтвердить запись";
      byId("booking-description").textContent = meeting.title + " · " + LesichiSchedule.details(meeting, data.zone);
      byId("booking-cost").textContent = cancellation
        ? "Занятие вернётся на баланс. Освободившееся место сможет занять другой участник."
        : "Спишется одно занятие. Сейчас на балансе: " + data.left + ".";
      dialog.returnValue = "";
      dialog.showModal();
    }

    async function submit(action, id, control) {
      if (loading || mutating) return;
      mutating = true;
      if (control) control.disabled = true;
      const isBooking = action === "book";
      note(isBooking ? "Записываем на встречу…" : "Отменяем запись…");
      let error;
      try {
        const result = await withTimeout(isBooking ? db.rpc("book_session", { p_session_id: id })
          : db.rpc("cancel_booking", { p_booking_id: id }));
        error = result.error;
      } catch (failure) { error = failure; }
      const refreshed = await load();
      mutating = false;
      if (control?.isConnected) control.disabled = false;
      if (error) {
        note(messageFor(error), true);
        return;
      }
      const success = isBooking ? "Ты в группе. С баланса списано одно занятие." : "Запись отменена. Баланс обновлён.";
      note(success + (refreshed ? "" : " Список можно обновить кнопкой ниже."));
      selection.textContent = "";
      pane("mine");
      onActivity();
    }

    section.querySelectorAll("[data-meeting-tab]").forEach(tab => { tab.onclick = () => pane(tab.dataset.meetingTab); });
    function refresh() {
      if (active && !loading && !mutating && !dialog.open && !document.hidden) load();
    }
    // Check only active orders and Zoom links near a meeting. Refresh full data on change.
    let polling = false;
    async function poll() {
      if (polling || !active || !data || document.hidden || loading || mutating || dialog.open) return;
      const snapshot = data, uid = account, version = loadVersion;
      const imminent = snapshot.upcoming.filter(b =>
        Date.parse(b.sessions.starts_at) <= Date.now() + 2 * 3600000);
      if (!snapshot.orders?.length && !imminent.length) return;
      polling = true;
      try {
        const [paymentsNow, roomsNow] = await Promise.all([
          snapshot.orders?.length ? withTimeout(db.from("payments").select("id,status")
            .eq("user_id", uid).in("id", snapshot.orders.slice(0, 40).map(row => row.id)), 8000) : null,
          imminent.length ? withTimeout(db.from("session_links").select("session_id,zoom_url")
            .in("session_id", imminent.map(b => b.session_id)), 8000) : null
        ]);
        if (!active || uid !== account || version !== loadVersion || loading || mutating || dialog.open || document.hidden) return;
        const changes = paymentsNow?.data?.filter(p => p.status !== "pending") || [];
        const changedLink = roomsNow?.data && imminent.some(b =>
          snapshot.links.get(b.session_id) !== roomsNow.data.find(r => r.session_id === b.session_id)?.zoom_url);
        if (!changes.length && !changedLink) return;
        if (!await load() || !active || uid !== account || version+1 !== loadVersion) return;
        const messages = changes.map(p => "Заказ №" + p.id.slice(0,8).toUpperCase() +
          (p.status === "paid" ? " оплачен. Проверь запись на встречу." : " — статус изменился. Уточнить детали можно в поддержке."));
        if (changedLink) messages.push("Ссылка Zoom изменилась. Проверь раздел «Мои записи».");
        note(messages.join(" "));
      } catch { /* Transient errors leave the last confirmed state and manual refresh available. */ }
      finally { polling = false; }
    }
    window.setInterval(poll, 30000);
    retry.onclick = refresh;
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", event => { if (event.persisted) refresh(); });
    dialog.addEventListener("close", () => {
      const action = pending;
      pending = null;
      if (dialog.returnValue !== "confirm" || !action || !active) return;
      if (action.cancellation && Date.now() >= action.cancellation.deadline) {
        action.control.disabled = true;
        note(cancellationClosed, true);
        return;
      }
      submit(action.cancellation ? "cancel" : "book", action.id, action.control);
    });
    return {
      show(visible, uid, session) {
        if (!visible) {
          active = false;
          pending = null;
          if (dialog.open) dialog.close();
          return;
        }
        if (active && account === uid) return;
        active = true;
        if (account !== uid) {
          payments.replaceChildren();
          payments.hidden = true;
          data = null;
          account = uid;
          selectedId = session;
          prompted = false;
        }
        if (!mutating) load();
      }
    };
  }

  window.LesichiProfileMeetings = { create };
})();
