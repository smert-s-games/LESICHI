(function () {
  var cfg = window.LESICHI_SUPABASE || {};
  var sb = cfg.url && window.supabase ? window.supabase.createClient(cfg.url, cfg.anonKey) : null;
  var workspace = window.LesichiAdminWorkspace;
  var route = workspace.route(location.href);
  var clientId = route.clientId;
  var current = route.tab;
  var renderVersion = 0;
  var clientPage = 0;
  var clientListScroll = 0;
  var clientPageSize = 30;
  var crmFilterKey = "lesichi-crm-filter";
  var crmDefaults = { query: "", role: "", level: "", stage: "", state: "active" };
  var crmRoles = { member: "Участники", speaker: "Спикеры", admin: "Администраторы" };
  var crmStates = { active: "В работе", archived: "Архив", all: "Все пользователи" };
  var historyPageSize = 10;
  var bookingLabels = { booked: "Записан", attended: "Посетил", no_show: "Не пришёл", cancelled: "Запись отменена" };
  var paymentLabels = { pending: "Ожидает оплаты", paid: "Оплачено", failed: "Не прошло", refunded: "Возвращено" };
  var leadLabels = { new: "Новая заявка", contacted: "Связались", converted: "Перешёл в CRM", closed: "Закрыта" };
  var leadSources = { site: "Главная", schedule: "Расписание", admin: "Админка", order: "Старый заказ" };
  var levelLabels = { unknown: "Не указан", beginner: "Начальный", intermediate: "Средний", advanced: "Уверенный" };
  var clientStages = {
    registered: "Зарегистрирован",
    new: "Новая заявка",
    contacted: "Связались",
    trial_booked: "Записан на пробное",
    trial_attended: "Посетил пробное",
    awaiting_payment: "Ожидает оплаты",
    paid: "Оплатил",
    active: "Активный клиент",
    lapsed: "Не продлил",
    returned: "Вернулся"
  };
  var crmFilters = { ...crmDefaults };
  try { Object.assign(crmFilters, JSON.parse(sessionStorage.getItem(crmFilterKey)) || {}); } catch { /* Optional storage. */ }

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function when(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d)) return "";
    var p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }
  function msg(text, bad) {
    var el = document.getElementById("hint");
    el.textContent = text;
    el.classList.toggle("err", Boolean(bad));
  }

  function showView() {
    var title = current === "overview" ? "Сегодня" : current === "margin" ? "Маржа встреч" : workspace.titles[current];
    document.getElementById("admin-title").textContent = title;
    document.title = title + " — LESICHI";
    var date = document.getElementById("admin-date");
    date.hidden = current !== "overview";
    if (!date.hidden) {
      date.textContent = new Intl.DateTimeFormat("ru-RU", {
        timeZone: "Europe/Minsk", weekday: "long", day: "numeric", month: "long"
      }).format(new Date());
    }
    var create = document.getElementById("admin-create");
    create.hidden = !["overview", "sessions"].includes(current);
    create.href = workspace.href("sessions", {
      ...(route.week ? { week: route.week } : {}), ...(route.all ? { view: "all" } : {}), create: "1"
    });
    var setup = document.getElementById("admin-mfa-setup");
    if (!setup.hidden) setup.href = loginUrl(true);
    document.querySelectorAll("#tabs [data-tab]").forEach(function (link) {
      if (link.dataset.tab === current) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  function keepScroll(update) {
    var left = window.scrollX;
    var top = window.scrollY;
    update();
    if (window.scrollX !== left || window.scrollY !== top) {
      window.scrollTo({ left: left, top: top, behavior: "instant" });
    }
  }

  async function render(retain) {
    var version = ++renderVersion;
    var target = document.getElementById("panel");
    var panel = document.createElement("div");
    if (!retain) target.textContent = "Загрузка…";
    target.setAttribute("aria-busy", "true");
    try {
      await renderTab(panel, current);
      if (version !== renderVersion) return false;
      if (retain) {
        var openMeetings = new Set(Array.from(target.querySelectorAll("details[open][data-session-editor]"), function (item) {
          return item.dataset.sessionEditor;
        }));
        panel.querySelectorAll("details[data-session-editor]").forEach(function (item) {
          if (openMeetings.has(item.dataset.sessionEditor)) item.open = true;
        });
        keepScroll(function () { target.replaceChildren(...panel.childNodes); });
      } else {
        target.replaceChildren(...panel.childNodes);
      }
      return true;
    } catch (error) {
      if (version === renderVersion) {
        if (retain) msg("Не удалось обновить данные. Попробуй открыть раздел ещё раз.", true);
        else target.textContent = "Раздел не загрузился. Попробуй открыть его ещё раз.";
      }
      return false;
    } finally {
      if (version === renderVersion) target.removeAttribute("aria-busy");
    }
  }

  async function navigateAdmin(url, push) {
    var next = workspace.route(url);
    var sameView = workspace.destination(next) === workspace.destination(route);
    if (current === "clients" && !clientId) clientListScroll = window.scrollY;
    route = next;
    clientId = next.clientId;
    current = next.tab;
    if (push && new URL(url, location.href).href !== location.href) history.pushState(null, "", url);
    setAdminMenu(false);
    if (!sameView) msg("");
    showView();
    if (await render(sameView) && !sameView) {
      var top = current === "clients" && !clientId ? clientListScroll : 0;
      window.scrollTo({ top: top, behavior: "instant" });
      if (!focusMeeting()) document.getElementById("admin-title").focus({ preventScroll: true });
    }
  }

  function focusMeeting() {
    if (current !== "sessions") return false;
    var card = route.create ? document.querySelector('[data-session-editor="new"] summary') :
      route.sessionId ? document.getElementById("meeting-" + route.sessionId) : null;
    if (!card) return false;
    card.scrollIntoView({ block: "start" });
    card.focus({ preventScroll: true });
    return true;
  }

  async function renderTab(panel, tab) {
    if (tab === "overview") {
      await workspace.overview(panel, sb, esc);
    } else if (tab === "sessions") {
      var view = route;
      var week = view.week;
      if (!view.all && !week && view.sessionId) {
        var target = await sb.from("sessions").select("starts_at").eq("id", view.sessionId).maybeSingle();
        if (target.error) throw target.error;
        if (target.data) week = workspace.weekOf(workspace.day(target.data.starts_at));
      }
      if (!week) week = workspace.weekOf(workspace.day(Date.now()));
      var orderedSessions = sb.from("sessions").select("*").order("starts_at", { ascending: !view.all });
      if (!view.all) orderedSessions = orderedSessions.gte("starts_at", workspace.start(week))
        .lt("starts_at", workspace.start(workspace.shift(week, 7)));
      var [rows, directory] = await Promise.all([orderedSessions, sb.from("speakers").select("id,name,is_active").order("name")]);
      if (rows.error || directory.error) throw Error("schedule load failed");
      var ids = rows.data.map(function (row) { return row.id; });
      var bookedQuery = sb.from("bookings").select("session_id,profiles(full_name,email,telegram)").eq("status", "booked");
      var linksQuery = sb.from("session_links").select("session_id,zoom_url");
      if (!view.all && ids.length) {
        bookedQuery = bookedQuery.in("session_id", ids);
        linksQuery = linksQuery.in("session_id", ids);
      }
      var [booked, linkRes] = ids.length ? await Promise.all([bookedQuery, linksQuery]) : [{ data: [] }, { data: [] }];
      if (booked.error || linkRes.error) throw Error("schedule load failed");
      var zoomBy = {};
      (linkRes.data || []).forEach(function (l) { zoomBy[l.session_id] = l.zoom_url; });
      var by = {};
      (booked.data || []).forEach(function (b) {
        if (!by[b.session_id]) by[b.session_id] = [];
        by[b.session_id].push(b);
      });
      var list = (rows.data || []).map(function (r) {
        var people = by[r.id] || [];
        var who = people.length ? people.map(function (p) {
          var pr = p.profiles || {};
          var name = pr.full_name || pr.email || "Без имени";
          return "<div>" + esc(name) +
            (pr.email && pr.full_name ? " · " + esc(pr.email) : "") +
            (pr.telegram ? " · " + esc(pr.telegram) : "") + "</div>";
        }).join("") : "<div class='muted'>Никто не записан</div>";
        var editable = ["open", "full", "draft"].includes(r.status) && Date.parse(r.starts_at) > Date.now();
        var live = ["open", "full", "draft"].includes(r.status) && !editable &&
          Date.parse(r.starts_at) + r.duration_min * 60000 > Date.now();
        var labels = { open: "Опубликована · запись открыта", full: "Опубликована · мест нет", draft: "Черновик", cancelled: "Отменена", done: "Завершена" };
        var controls = "";
        if (editable) {
          controls = '<details data-session-editor="' + esc(r.id) + '"><summary>Редактировать встречу</summary>' + sessionForm(directory.data, r, zoomBy[r.id]) + '</details>' +
            '<button type="button" class="btn" data-cancel="' + esc(r.id) + '" data-revision="' + r.revision + '">Отменить встречу</button>';
        } else if (live) {
          controls = '<form class="rowform" data-zoom="' + esc(r.id) + '"><label>Комната (HTTPS)' +
            '<input type="url" name="zoom_url" value="' + esc(zoomBy[r.id] || "") + '"></label>' +
            '<button class="btn">Сохранить ссылку</button></form>';
        }
        return '<article class="card session-card" id="meeting-' + esc(r.id) + '" tabindex="-1"><h2>' + esc(r.title) + '</h2><p class="muted">' +
          esc(LesichiSchedule.details(r)) + '</p><p>' + esc(labels[r.status] || r.status) +
          ' · Записано: ' + people.length + '</p>' + who +
          workspace.button("Все записи встречи", workspace.href("bookings", { session: r.id })) + controls +
          '<details class="session-finance" data-session-finance="' + esc(r.id) + '">' +
          '<summary>Расходы и маржа</summary><div data-finance-report></div></details></article>';
      }).join("");
      panel.innerHTML = '<div class="admin-view-actions">' + (view.all ?
        workspace.button("Календарь недели", workspace.href("sessions")) :
        workspace.button("Все встречи", workspace.href("sessions", { view: "all" }))) + '</div>' +
        (view.create ? '<details class="card admin-meeting-create" data-session-editor="new" open>' +
          '<summary>Добавить встречу</summary>' + sessionForm(directory.data) + '</details>' : '') +
        (view.all ? '' : workspace.calendar(week, rows.data, by, view.sessionId, esc)) +
        (list ? '<div class="admin-session-list">' + list + '</div>' : view.all ? '<p class="muted">Созвонов нет</p>' : '');
      panel.querySelectorAll("form[data-session]").forEach(function (form) {
        form.onsubmit = saveSession;
        form.elements.speaker_id.onchange = function () {
          form.querySelector("[data-speaker-label]").hidden = Boolean(form.elements.speaker_id.value);
        };
      });
      panel.querySelectorAll("form[data-zoom]").forEach(function (form) {
        form.onsubmit = function (event) { event.preventDefault(); saveZoom(form); };
      });
      panel.querySelectorAll("[data-cancel]").forEach(function (button) {
        button.onclick = function () { cancelSession(button); };
      });
      panel.querySelectorAll("[data-session-finance]").forEach(function (details) {
        window.LesichiSessionFinance.render(details, sb);
      });
    } else if (tab === "speakers") {
      var [speakers, access] = await Promise.all([
        sb.from("speakers").select("*").order("name"),
        sb.rpc("admin_speaker_accounts")
      ]);
      if (speakers.error) {
        panel.innerHTML = "<p class='err'>Таблица speakers ещё не создана. Выполни supabase/speakers.sql в SQL Editor.</p>";
        return;
      }
      var linked = new Map((access.data || []).map(function (row) { return [row.speaker_id, row.email]; }));
      panel.innerHTML = speakerForm() + (access.error ? '<p class="err">Не удалось загрузить доступ к кабинетам спикеров.</p>' : '') +
        ((speakers.data || []).map(function (p) {
        return '<article class="card speaker-admin-card"><h2>' + esc(p.name) + '</h2>' +
          '<form class="rowform" data-id="' + esc(p.id) + '">' +
          '<input name="name" aria-label="Имя спикера" value="' + esc(p.name) + '" required>' +
          '<input name="origin" value="' + esc(p.origin) + '" placeholder="Откуда">' +
          '<input name="topic" value="' + esc(p.topic) + '" placeholder="Тема">' +
          '<input name="bio" value="' + esc(p.bio) + '" placeholder="Коротко">' +
          '<label><input name="is_active" type="checkbox"' + (p.is_active ? " checked" : "") + '> на сайте</label>' +
          '<button class="btn primary" type="submit">Сохранить</button>' +
          '<button class="btn" type="button" data-del="' + esc(p.id) + '">Удалить</button></form>' +
          (access.error ? '' : speakerAccessForm(p.id, linked.get(p.id))) + '</article>';
      }).join("") || "<p class='muted'>Спикеров пока нет</p>");
      panel.querySelector("#add-speaker").onsubmit = addSpeaker;
      panel.querySelectorAll("form[data-id]").forEach(function (f) {
        f.onsubmit = function (e) { e.preventDefault(); saveSpeaker(f); };
      });
      panel.querySelectorAll("[data-del]").forEach(function (b) {
        b.onclick = function () { remove("speakers", b.dataset.del, b); };
      });
      panel.querySelectorAll("form[data-speaker-access]").forEach(function (form) {
        form.onsubmit = function (event) {
          event.preventDefault();
          saveSpeakerAccess(form, form.elements.email.value.trim());
        };
        var revoke = form.querySelector("[data-revoke-speaker]");
        if (revoke) revoke.onclick = function () { saveSpeakerAccess(form, null); };
      });
    } else if (tab === "packages") {
      var packs = await sb.from("packages").select("*").order("price_byn");
      panel.innerHTML = (packs.data || []).map(function (p) {
        return '<form class="card rowform" data-id="' + p.id + '">' +
          '<input name="title" value="' + esc(p.title) + '">' +
          '<input name="price_byn" type="number" step="0.01" value="' + esc(p.price_byn) + '">' +
          '<input name="sessions_count" type="number" value="' + esc(p.sessions_count) + '">' +
          '<label><input name="is_active" type="checkbox"' + (p.is_active ? " checked" : "") + '> на сайте</label>' +
          '<button class="btn primary" type="submit">Сохранить</button></form>';
      }).join("") || "<p>Пакетов нет</p>";
      panel.querySelectorAll("form").forEach(function (f) {
        f.onsubmit = function (e) { e.preventDefault(); savePack(f); };
      });
    } else if (tab === "promos") {
      await renderPromos(panel);
    } else if (tab === "bookings") {
      var bookingsView = route;
      var b;
      if (bookingsView.status === "unmarked") {
        b = await workspace.unmarked(sb, Date.now(), bookingsView.sessionId, true);
      } else {
        var query = sb.from("bookings").select("id,status,created_at,profiles(full_name,email),sessions(title,starts_at,status)").order("created_at", { ascending: false });
        if (bookingsView.sessionId) query = query.eq("session_id", bookingsView.sessionId);
        b = await query;
      }
      if (b.error) throw b.error;
      var scope = bookingsView.sessionId ? { session: bookingsView.sessionId } : {};
      panel.innerHTML = '<div class="admin-view-actions">' +
        workspace.button("Все записи", workspace.href("bookings", scope), bookingsView.status ? "" : "is-selected") +
        workspace.button("Без отметки о посещении", workspace.href("bookings", { ...scope, status: "unmarked" }), bookingsView.status ? "is-selected" : "") +
        (bookingsView.sessionId ? workspace.button("Снять фильтр по встрече", workspace.href("bookings")) : '') +
        '</div>' + (!b.data?.length ? '<div class="card"><p class="muted">Записей в этом списке нет.</p></div>' :
        "<div class='card'><table><tr><th>Кто</th><th>Созвон</th><th>Статус</th></tr>" +
        (b.data || []).map(function (r) {
          var who = (r.profiles && (r.profiles.full_name || r.profiles.email)) || "";
          var title = (r.sessions && r.sessions.title) || "";
          return "<tr><td>" + esc(who) + "</td><td>" + esc(title) + "</td><td><select aria-label='Посещение' " + (r.sessions && r.sessions.status === "cancelled" ? "disabled " : "") + "data-book='" + esc(r.id) + "'>" +
            Object.keys(bookingLabels).map(function (s) {
              return '<option value="' + s + '"' + (s === r.status ? " selected" : "") + ">" + bookingLabels[s] + "</option>";
            }).join("") + "</select></td></tr>";
        }).join("") + "</table></div>");
      panel.querySelectorAll("[data-book]").forEach(function (sel) {
        bindStatus(sel, function (status) {
          return sb.rpc("admin_set_booking_status", { p_booking_id: sel.dataset.book, p_status: status });
        });
      });
    } else if (tab === "leads") {
      var leads = await sb.from("leads")
        .select("id,name,contact,contact_channel,level,source,created_at,message,status,sessions(title,starts_at)")
        .order("created_at", { ascending: false });
      if (leads.error) throw leads.error;
      var fields = ["Имя", "Контакт", "Уровень", "Встреча", "Источник и дата", "Текст", "Статус"];
      panel.innerHTML = '<form class="card rowform" id="add-lead">' +
        '<input name="lead_name" aria-label="Имя" placeholder="Имя" maxlength="100">' +
        '<input name="contact" aria-label="Email или Telegram" placeholder="Email или Telegram" maxlength="200" required>' +
        '<button class="btn primary" type="submit">Добавить заявку</button></form>' +
        '<div class="card leads-card"><table class="leads-table" role="table" aria-label="Заявки"><thead role="rowgroup"><tr role="row">' +
        fields.map(function (field) { return '<th scope="col" role="columnheader">' + field + '</th>'; }).join("") +
        '</tr></thead><tbody role="rowgroup">' + leads.data.map(function (r) {
          var channel = { email: "Email", telegram: "Telegram" }[r.contact_channel];
          var contact = [channel, r.contact].filter(Boolean).join(" · ");
          var meeting = r.sessions ? [r.sessions.title, crmDate(r.sessions.starts_at)].join(" · ") : "—";
          var source = [leadSources[r.source] || r.source, crmDate(r.created_at)].filter(Boolean).join(" · ");
          var status = '<select data-lead="' + esc(r.id) + '" aria-label="Статус заявки">' +
            Object.keys(leadLabels).map(function (s) {
              return '<option value="' + s + '"' + (s === r.status ? " selected" : "") + ">" + leadLabels[s] + "</option>";
            }).join("") + "</select>";
          var cells = [r.name, contact, levelLabels[r.level], meeting, source, r.message]
            .map(function (value) { return esc(value || "—"); });
          cells.push(status);
          return '<tr role="row">' + cells.map(function (cell, index) {
            return '<td role="cell"><span class="lead-field" aria-hidden="true">' + fields[index] + '</span>' + cell + '</td>';
          }).join("") + '</tr>';
        }).join("") + "</tbody></table></div>";
      panel.querySelector("#add-lead").onsubmit = addLead;
      panel.querySelectorAll("[data-lead]").forEach(function (sel) {
        bindStatus(sel, async function (status) {
          var result = await sb.from("leads").update({ status: status }).eq("id", sel.dataset.lead).select("id").single();
          if (!result.error) refreshLeadNotice();
          return result;
        });
      });
    } else if (tab === "clients") {
      await renderClients(panel);
    } else if (tab === "funnel") {
      renderFunnel(panel);
    } else if (tab === "margin") {
      await renderMargin(panel, route.sessionId);
    } else if (tab === "payments") {
      var filterPending = route.status === "pending";
      var paymentQuery = sb.from("payments").select("id,amount_byn,sessions_count,status,created_at,promo_code,promo_discount_percent,profiles(email),packages(title)").order("created_at", { ascending: false });
      if (filterPending) paymentQuery = paymentQuery.eq("status", "pending");
      var pay = await paymentQuery;
      if (pay.error) throw pay.error;
      panel.innerHTML = '<div class="admin-view-actions">' +
        workspace.button("Все оплаты", workspace.href("payments"), filterPending ? "" : "is-selected") +
        workspace.button("Ожидают подтверждения", workspace.href("payments", { status: "pending" }), filterPending ? "is-selected" : "") +
        '</div>' + (!pay.data?.length ? '<div class="card"><p class="muted">Оплат в этом списке нет.</p></div>' :
        "<div class='card'><table><tr><th>Кто</th><th>Пакет</th><th>Встреч</th><th>Сумма</th><th>Промокод</th><th>Статус</th><th>Дата заказа</th></tr>" +
        (pay.data || []).map(function (r) {
          return "<tr><td>" + esc(r.profiles?.email) + "</td><td>" + esc(r.packages?.title) + "</td><td>" + esc(r.sessions_count ?? "—") +
            "</td><td>" + esc(r.amount_byn) + " BYN</td><td>" +
            (r.promo_code ? esc(r.promo_code + " · −" + r.promo_discount_percent + "%") : "—") +
            "</td><td>" + paymentStatusControl(r) + "</td><td>" + esc(crmDate(r.created_at)) + "</td></tr>";
        }).join("") + "</table></div>");
      panel.querySelectorAll("[data-payment-status]").forEach(function (select) {
        bindPaymentStatus(select);
      });
    }
  }

  async function renderMargin(panel, sessionId) {
    var fields = "id,title,starts_at,duration_min,status";
    var meetings = await sb.from("sessions").select(fields).order("starts_at", { ascending: false });
    if (meetings.error) throw meetings.error;
    var choices = meetings.data || [];
    var selected = choices.find(meeting => meeting.id === sessionId);
    if (sessionId && !selected) {
      var linked = await sb.from("sessions").select(fields).eq("id", sessionId).maybeSingle();
      if (linked.error) throw linked.error;
      if (!linked.data) {
        panel.innerHTML = '<section class="card"><p>Встреча не найдена.</p>' +
          workspace.button("Выбрать встречу", workspace.href("margin")) + '</section>';
        return;
      }
      selected = linked.data;
      choices.push(selected);
    }
    if (!selected) {
      var now = Date.now();
      selected = choices.filter(meeting => ["open", "full"].includes(meeting.status) && Date.parse(meeting.starts_at) >= now).pop() ||
        choices.find(meeting => meeting.status !== "cancelled") || choices[0];
    }
    if (!selected) {
      panel.innerHTML = '<section class="card"><p>Встреч пока нет.</p>' +
        workspace.button("Открыть расписание", workspace.href("sessions")) + '</section>';
      return;
    }
    panel.innerHTML = '<section class="card admin-margin"><div class="admin-panel-heading">' +
      '<div class="admin-margin-picker"><label for="admin-margin-meeting">Встреча</label><select id="admin-margin-meeting">' + choices.map(function (meeting) {
        return '<option value="' + esc(meeting.id) + '"' + (meeting.id === selected.id ? ' selected' : '') + '>' +
          esc(meeting.title + " · " + LesichiSchedule.dateRange(meeting)) + '</option>';
      }).join("") + '</select></div>' + workspace.button("Открыть в расписании", workspace.meetingLink(selected)) +
      '</div><details class="session-finance" open data-session-finance="' + esc(selected.id) +
      '"><summary>Расчёт и расходы</summary><div data-finance-report></div></details></section>';
    panel.querySelector("#admin-margin-meeting").onchange = async function (event) {
      var id = event.target.value;
      await navigateAdmin(workspace.href("margin", { session: id }), true);
      if (current === "margin" && route.sessionId === id) document.getElementById("admin-margin-meeting")?.focus({ preventScroll: true });
    };
    window.LesichiSessionFinance.render(panel.querySelector("[data-session-finance]"), sb);
  }

  async function renderPromos(panel) {
    const result = await sb.rpc("admin_list_purchase_promos");
    if (result.error) throw result.error;
    function editor(promo) {
      const creating = !promo;
      const title = creating ? "Новый промокод" : "Промокод " + promo.code;
      return '<form class="card promo-admin" data-promo-id="' + esc(promo?.id || "") + '">' +
        '<h3>' + esc(title) + '</h3><div class="rowform">' +
        '<label>Код<input name="code" value="' + esc(promo?.code || "") +
        '" required minlength="3" maxlength="32" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>' +
        '<label>Скидка, %<input name="percent" type="number" min="1" max="99" step="1" value="' +
        esc(promo?.discount_percent ?? "") + '" required></label>' +
        '<button class="btn primary" type="submit">' + (creating ? "Добавить промокод" : "Сохранить") + '</button>' +
        '</div><p class="muted" role="status"></p></form>';
    }
    panel.innerHTML = '<div class="stack">' + editor(null) +
      (result.data.length ? result.data.map(editor).join("") : '<p class="muted">Промокодов пока нет.</p>') + '</div>';
    panel.querySelectorAll("form[data-promo-id]").forEach(form => {
      form.onsubmit = async event => {
        event.preventDefault();
        const code = form.elements.code.value.trim().toUpperCase();
        const percent = form.elements.percent.valueAsNumber;
        const button = form.querySelector('button[type="submit"]');
        const status = form.querySelector('[role="status"]');
        if (button.disabled) return;
        if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code) || !Number.isInteger(percent) || percent < 1 || percent > 99) {
          status.textContent = "Укажи код из 3–32 латинских символов и скидку от 1 до 99.";
          return;
        }
        button.disabled = true;
        status.textContent = "Сохраняем…";
        try {
          const saved = await sb.rpc("admin_save_purchase_promo", {
            p_id: form.dataset.promoId || null, p_code: code, p_percent: percent
          });
          if (saved.error) throw saved.error;
          if (form.isConnected && await render(true)) msg("Промокод " + code + " сохранён.");
        } catch (error) {
          status.textContent = error?.code === "23505" ? "Этот код уже существует." : "Не удалось сохранить промокод.";
        } finally { button.disabled = false; }
      };
    });
  }

  function renderFunnel(panel) {
    const steps = [
      ["ordered", "Оформили заказ"], ["paid", "Оплатили"], ["booked", "Записались"],
      ["attended", "Посетили"], ["bought_again_after_visit", "Купили снова после встречи"]
    ];
    let version = 0;
    panel.innerHTML = '<section class="card"><h2>Воронка первой покупки</h2>' +
      '<p class="muted">Учитываются клиенты, чей первый заказ пришёлся на выбранный период. Возвращённые оплаты и отменённые брони исключены из соответствующих этапов.</p>' +
      '<div class="rowform funnel-period"><label>Период первого заказа ' +
      '<select><option value="7">7 дней</option><option value="30" selected>30 дней</option><option value="90">90 дней</option></select></label></div>' +
      '<p class="muted" role="status"></p><div data-funnel-summary></div><div class="funnel-by-source"></div>' +
      '<details><summary>Внести расходы на продвижение</summary>' +
      '<p class="muted">Укажи общую сумму за день по одному источнику. Повторное сохранение заменит сумму за тот же день и источник.</p>' +
      '<form class="rowform" data-acquisition-spend><label>Дата по Минску <input name="day" type="date" required></label>' +
      '<label>Источник (utm_source) <input name="source" placeholder="telegram" maxlength="64" required></label>' +
      '<label>Расходы, BYN <input name="amount" type="number" min="0" max="9999999999.99" step="0.01" required></label>' +
      '<button class="btn" type="submit">Сохранить</button><span data-spend-status aria-live="polite"></span></form></details></section>';
    const period = panel.querySelector("select");
    const status = panel.querySelector('[role="status"]');
    const summary = panel.querySelector("[data-funnel-summary]");
    const sources = panel.querySelector(".funnel-by-source");
    const spendForm = panel.querySelector("[data-acquisition-spend]");
    const spendStatus = panel.querySelector("[data-spend-status]");
    const format = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
    const money = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
    const asPercent = (count, base) => base > 0 ? Math.min(100, Number(count) * 100 / base) : 0;
    const sourceLabel = source => source.startsWith("utm:") ? source.slice(4) :
      ({ "lead:site": "Заявка с сайта", "lead:schedule": "Заявка из расписания", "lead:admin": "Ручная заявка",
        "lead:order": "Старый заказ" }[source] || "Источник неизвестен");

    async function load() {
      const request = ++version;
      status.textContent = "Загружаем воронку…";
      summary.replaceChildren();
      sources.replaceChildren();
      let result;
      try {
        result = await sb.rpc("admin_customer_funnel", { p_days: Number(period.value) });
      } catch {
        if (request === version) status.textContent = "Не удалось загрузить воронку.";
        return;
      }
      if (request !== version) return;
      if (result.error || !result.data?.totals) {
        status.textContent = result.error?.code === "PGRST202" ? "Воронка появится после обновления базы." : "Не удалось загрузить воронку.";
        return;
      }
      const totals = result.data.totals;
      const ordered = Number(totals.ordered);
      status.textContent = ordered ? "" : "За этот период первых заказов нет.";
      summary.innerHTML = '<ol class="funnel-steps">' + steps.map(([key, label]) => {
        const percent = asPercent(totals[key], ordered);
        return '<li><span>' + label + '</span><strong>' + format.format(totals[key]) +
          ' · ' + format.format(percent) + '%</strong><progress aria-label="' + label +
          '" max="100" value="' + percent + '"></progress></li>';
      }).join("") + '</ol><dl class="crm-facts"><div><dt>Повторно оплатили в любой момент</dt><dd>' +
        format.format(totals.repeat_buyers) + ' · ' + format.format(asPercent(totals.repeat_buyers, totals.paid)) +
        '% от оплативших</dd></div><div><dt>Среднее время до оплаты</dt><dd>' +
        (totals.seconds_to_first_payment == null ? "—" : format.format(totals.seconds_to_first_payment / 3600) + " ч") + '</dd></div></dl>';
      if (!result.data.sources?.length) return;
      sources.innerHTML = '<h3>По источникам</h3><div class="funnel-table"><table><thead><tr><th scope="col">Источник</th>' +
        steps.map(([, label]) => '<th scope="col">' + label + '</th>').join("") +
        '<th scope="col">Внесённые расходы, BYN</th><th scope="col">Расходы на нового клиента, BYN</th></tr></thead><tbody>' +
        result.data.sources.map(row => '<tr><th scope="row">' + esc(sourceLabel(row.source)) + '</th>' +
          steps.map(([key]) => '<td>' + format.format(row[key]) + '</td>').join("") +
          '<td>' + (row.spend_byn == null ? "—" : money.format(row.spend_byn)) + '</td><td>' +
          (row.acquisition_cost_byn == null ? "—" : money.format(row.acquisition_cost_byn)) + '</td></tr>').join("") +
        '</tbody></table></div>';
    }

    const minskDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Minsk", dateStyle: "short" }).format(new Date());
    spendForm.elements.day.value = minskDate;
    spendForm.elements.day.max = minskDate;
    spendForm.onsubmit = async event => {
      event.preventDefault();
      const { day, source, amount } = spendForm.elements;
      const code = source.value.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(code)) {
        spendStatus.textContent = "Проверь значение utm_source. Пример — telegram.";
        return;
      }
      const button = spendForm.querySelector("button");
      button.disabled = true;
      spendStatus.textContent = "Сохраняем расходы…";
      try {
        const result = await sb.rpc("admin_save_acquisition_spend", {
          p_date: day.value, p_source: code, p_amount_byn: Number(amount.value)
        });
        if (result.error) throw result.error;
        spendStatus.textContent = "Расходы сохранены.";
        await load();
      } catch (error) {
        spendStatus.textContent = error?.code === "PGRST202" ? "Учёт расходов появится после обновления базы." : "Не удалось сохранить расходы.";
      } finally {
        button.disabled = false;
      }
    };

    period.onchange = load;
    load();
  }

  function paymentStatusControl(payment) {
    var actions = {
      pending: '<option value="paid">Подтвердить оплату</option><option value="failed">Отметить как не прошедшую</option>',
      paid: '<option value="refunded">Отметить возврат</option><option value="correct-failed">Исправить ошибочное подтверждение</option>',
      failed: '<option value="correct-paid">Исправить статус на «Оплачено»</option>',
      refunded: '<option value="correct-paid">Исправить ошибочный возврат</option>'
    };
    return '<select aria-label="Статус оплаты" data-payment-status="' + esc(payment.status) + '" data-payment-id="' +
      esc(payment.id) + '"><option value="">' + esc(paymentLabels[payment.status]) + '</option>' +
      (actions[payment.status] || '') + '</select>';
  }

  function bindPaymentStatus(select, histories) {
    select.onchange = async function () {
      var action = select.value;
      if (!action) return;
      select.disabled = true;
      try {
        var correction = action.startsWith("correct-");
        var status = correction ? action.slice("correct-".length) : action;
        var reason = correction || status === "refunded"
          ? window.prompt("Укажи причину изменения статуса оплаты") : paymentLabels[status];
        if (reason === null) return;
        if (!reason.trim() || reason.trim().length > 500) throw new Error("Укажи причину длиной до 500 символов.");
        var params = {
          p_payment_id: select.dataset.paymentId,
          p_expected_status: select.dataset.paymentStatus,
          p_status: status,
          p_correction: correction,
          p_reason: reason.trim()
        };
        var result = await sb.rpc("admin_change_payment_status", params);
        if (result.error?.code === "PGRST202") {
          // GitHub Pages can pick up this frontend before Supabase receives the migration.
          if (correction) throw new Error("Исправление оплаты станет доступно после обновления базы.");
          result = await sb.from("payments").update({ status: status })
            .eq("id", params.p_payment_id).eq("status", params.p_expected_status).select("id").single();
        }
        if (result.error?.code === "LSP01") {
          var balance = window.prompt("Сверь историю заказа и укажи остаток занятий, который надо восстановить.");
          if (balance === null) return;
          if (!/^\d+$/.test(balance.trim()) || Number(balance) > 2147483647) {
            throw new Error("Укажи остаток целым числом от нуля.");
          }
          result = await sb.rpc("admin_change_payment_status", { ...params, p_legacy_sessions_left: Number(balance) });
        }
        if (result.error) throw result.error;
        select.options[0].textContent = paymentLabels[status];
        select.dataset.paymentStatus = status;
        select.length = 1;
        await done(result, select, histories);
      } catch (error) {
        msg(error.message || "Статус оплаты не сохранился.", true);
      } finally {
        select.value = "";
        select.disabled = false;
      }
    };
  }

  function bindStatus(select, save, histories) {
    var previous = select.value;
    select.onchange = async function () {
      select.disabled = true;
      try {
        var result = await save(select.value);
        if (result.error) throw result.error;
        previous = select.value;
        await done(result, select, histories);
      } catch (error) {
        select.value = previous;
        msg(error.message || "Статус не сохранился. Попробуй ещё раз.", true);
      } finally {
        select.disabled = false;
      }
    };
  }

  async function addLead(event) {
    event.preventDefault();
    var form = event.currentTarget;
    var contact = form.elements.contact.value.trim();
    if (!contact) { msg("Укажи Email или Telegram.", true); return; }
    var button = form.querySelector("button");
    button.disabled = true;
    try {
      await done(await sb.from("leads").insert({
        name: form.elements.lead_name.value.trim(),
        contact: contact,
        source: "admin"
      }), form);
    } catch (error) {
      msg("Заявка не сохранилась. Попробуй ещё раз.", true);
    } finally {
      button.disabled = false;
    }
  }

  function fetchCrmUsers(id, page) {
    return sb.rpc("admin_crm_user_list", {
      p_query: id ? "" : String(crmFilters.query || "").trim().slice(0, 160),
      p_role: !id && Object.hasOwn(crmRoles, crmFilters.role) ? crmFilters.role : "",
      p_level: !id && Object.hasOwn(levelLabels, crmFilters.level) ? crmFilters.level : "",
      p_stage: !id && Object.hasOwn(clientStages, crmFilters.stage) ? crmFilters.stage : "",
      p_state: !id && Object.hasOwn(crmStates, crmFilters.state) ? crmFilters.state : "active",
      p_profile_id: id, p_offset: id ? 0 : page * clientPageSize
    });
  }

  function fetchCrmLeads() {
    // The old checkout wrote order records into leads. Only inquiries belong in this picker.
    return sb.from("leads").select("id,name,contact,crm_clients(profile_id)").is("crm_clients", null)
      .or("source.is.null,source.neq.order").order("created_at", { ascending: false }).limit(100);
  }

  async function renderClients(panel) {
    var id = clientId;
    var page = clientPage;
    var results = await Promise.all([
      fetchCrmUsers(id, page),
      id ? fetchCrmLeads() : null,
      id ? sb.from("profiles").select("timezone").eq("id", id).maybeSingle() : null
    ]);
    var clients = results[0];
    var leads = results[1];
    if (clients.error) throw clients.error;
    if (leads?.error) throw leads.error;

    panel.innerHTML = (id
      ? '<nav class="crm-direct-nav" aria-label="Клиенты"><a data-crm-link href="admin.html?tab=clients">Все клиенты CRM</a></nav>'
      : crmSearchForm()) +
      clients.data.slice(0, clientPageSize).map(function (client) {
        return id ? clientCard(client, leads.data, results[2]?.data?.timezone) : clientListCard(client);
      }).join("") +
      (clients.data.length ? "" : '<p class="muted">' + (id ? "Карточка клиента недоступна." : "Пользователи по этим условиям не найдены.") + '</p>') +
      (id ? "" : '<div class="crm-pages">' +
        (page > 0 ? '<button class="btn ghost" type="button" data-client-page="-1">Назад</button>' : '') +
        (clients.data.length > clientPageSize ? '<button class="btn ghost" type="button" data-client-page="1">Дальше</button>' : '') + '</div>');

    panel.querySelectorAll("form[data-crm-profile]").forEach(function (form) { form.onsubmit = saveClient; });
    var search = panel.querySelector("#crm-search");
    if (search) {
      search.onsubmit = function (event) {
        event.preventDefault();
        applyCrmFilters(Object.fromEntries(new FormData(search)));
      };
      search.querySelector("[data-crm-reset]").onclick = function () { applyCrmFilters({ ...crmDefaults }); };
    }
    panel.querySelectorAll("form[data-customer]").forEach(function (form) {
      LesichiTimezoneSelect.fill(form.elements.timezone, form.dataset.timezone);
      form.onsubmit = saveCustomer;
    });
    panel.querySelectorAll("form[data-crm-gift]").forEach(function (form) { form.onsubmit = gift; });
    panel.querySelectorAll("details[data-crm-detail]").forEach(function (details) {
      details.ontoggle = function () {
        if (!details.open) return;
        details.ontoggle = null;
        loadClientDetails(details);
        loadCommunityControls(details);
      };
      if (details.open) details.ontoggle();
    });
    panel.querySelectorAll("[data-client-page]").forEach(function (button) {
      button.onclick = function () {
        if (document.getElementById("panel").hasAttribute("aria-busy")) return;
        clientPage += Number(button.dataset.clientPage);
        render(true);
      };
    });
  }

  function applyCrmFilters(filters) {
    crmFilters = filters;
    clientPage = 0;
    try { sessionStorage.setItem(crmFilterKey, JSON.stringify(filters)); } catch { /* Search also works without storage. */ }
    render(true);
  }

  function crmSearchForm() {
    function select(name, label, options, empty) {
      return '<label>' + label + '<select name="' + name + '">' +
        (empty ? '<option value="">' + empty + '</option>' : '') +
        Object.entries(options).map(function ([key, value]) {
          return '<option value="' + key + '"' + (crmFilters[name] === key ? ' selected' : '') + '>' + esc(value) + '</option>';
        }).join("") + '</select></label>';
    }
    return '<form id="crm-search" class="card crm-search"><div class="crm-search-grid">' +
      '<label>Поиск пользователей<input name="query" type="search" maxlength="160" placeholder="Имя, email, Telegram или ник" value="' +
      esc(crmFilters.query) + '"></label>' +
      select("role", "Роль", crmRoles, "Все роли") + select("level", "Уровень", levelLabels, "Все уровни") +
      select("stage", "Этап CRM", clientStages, "Все этапы") + select("state", "Список", crmStates, "") + '</div>' +
      '<div class="session-form-actions"><button type="submit" class="btn primary">Найти</button>' +
      '<button type="button" class="btn ghost" data-crm-reset>Сбросить</button></div></form>';
  }

  function crmUserActions(client) {
    var archived = Boolean(client.archived_at);
    return '<section class="crm-user-actions" aria-label="Управление аккаунтом">' +
      '<p class="muted">Архив скрывает карточку из списка «В работе». История и доступ к аккаунту сохраняются.</p>' +
      '<div class="session-form-actions"><button type="button" class="btn ghost" data-crm-archive="' +
      esc(client.profile_id) + '" data-archived="' + archived + '">' + (archived ? 'Вернуть из архива' : 'В архив') + '</button>' +
      (client.deletion_reason ? '' : '<button type="button" class="btn ghost crm-danger" data-crm-delete="' +
        esc(client.profile_id) + '" data-confirmation="' + esc(client.login_email || client.profile_id) + '">Удалить аккаунт</button>') +
      '</div>' + (client.deletion_reason ? '<p class="muted">' + esc(client.deletion_reason) + '</p>' : '') +
      '<p class="muted" role="status"></p></section>';
  }

  async function archiveCrmUser(button) {
    if (button.disabled) return;
    button.disabled = true;
    var status = button.closest("section").querySelector('[role="status"]');
    status.textContent = "Сохраняем…";
    try {
      var archived = button.dataset.archived !== "true";
      var result = await sb.rpc("admin_crm_archive_user", { p_user_id: button.dataset.crmArchive, p_archived: archived });
      if (result.error) throw result.error;
      if (button.isConnected) {
        var card = button.closest("[data-client-card]");
        card.overviewVersion = (card.overviewVersion || 0) + 1;
        keepScroll(function () {
          var label = card.querySelector(".crm-user-labels");
          label.textContent = label.textContent.replace(/ · В архиве$/, "") + (archived ? " · В архиве" : "");
          button.dataset.archived = String(archived);
          button.textContent = archived ? "Вернуть из архива" : "В архив";
          status.textContent = archived ? "Карточка перемещена в архив." : "Карточка возвращена в работу.";
        });
      }
    } catch { status.textContent = "Не удалось изменить архив. Попробуй ещё раз."; }
    finally { button.disabled = false; }
  }

  function openCrmDelete(button) {
    var dialog = document.getElementById("crm-delete-dialog");
    var form = document.getElementById("crm-delete-form");
    var status = document.getElementById("crm-delete-status");
    var cancel = document.getElementById("crm-delete-cancel");
    var submit = form.querySelector('[type="submit"]');
    var input = form.elements.confirmation;
    var confirmation = button.dataset.confirmation;
    document.getElementById("crm-delete-identity").textContent = confirmation;
    form.reset();
    status.textContent = "";
    cancel.onclick = function () { dialog.close(); };
    dialog.oncancel = function (event) { if (submit.disabled) event.preventDefault(); };
    form.onsubmit = async function (event) {
      event.preventDefault();
      if (submit.disabled) return;
      if (input.value.trim().toLowerCase() !== confirmation.toLowerCase()) {
        status.textContent = "Подтверждение не совпадает с аккаунтом.";
        return;
      }
      submit.disabled = cancel.disabled = true;
      status.textContent = "Удаляем аккаунт…";
      try {
        var result = await sb.rpc("admin_crm_delete_user", {
          p_user_id: button.dataset.crmDelete, p_confirmation: input.value.trim()
        });
        if (result.error) throw result.error;
        dialog.close();
        if (button.isConnected) {
          await navigateAdmin("admin.html?tab=clients", true);
          msg("Аккаунт удалён.");
        }
      } catch (error) {
        status.textContent = error?.code === "P0001" ? error.message : "Не удалось удалить аккаунт. Попробуй ещё раз.";
      } finally { submit.disabled = cancel.disabled = false; }
    };
    dialog.showModal();
  }

  function clientHeading(client, href) {
    var name = esc(client.full_name || client.email || "Без имени");
    var handle = client.username ? "@" + client.username : client.telegram;
    var role = [client.is_admin && "Администратор", client.is_speaker && "Спикер"].filter(Boolean).join(" · ") || "Участник";
    return '<h2>' + (href ? '<a data-crm-link href="' + href + '">' + name + '</a>' : name) + '</h2>' +
      '<p class="muted crm-contact">' + esc([client.email, handle, levelLabels[client.level] || client.level].filter(Boolean).join(" · ")) + '</p>' +
      '<p class="crm-user-labels">' + esc([role, clientStages[client.stage_override || client.suggested_stage],
        client.archived_at && "В архиве"].filter(Boolean).join(" · ")) + '</p>';
  }

  function clientListCard(client) {
    var href = "admin.html?client=" + encodeURIComponent(client.profile_id);
    return '<article class="card crm-list-card">' + clientHeading(client, href) +
      '<a data-crm-link href="' + href + '">Управление аккаунтом</a></article>';
  }

  function clientFacts(client, timezone) {
    var trial = client.trial_status ? [client.trial_title, client.trial_speaker, bookingLabels[client.trial_status]].filter(Boolean).join(" · ") : "—";
    var payment = client.payment_status ? [client.package_title, client.amount_byn + " BYN", paymentLabels[client.payment_status]].filter(Boolean).join(" · ") : "—";
    return '<div><dt>Дата заявки</dt><dd>' + esc(crmDate(client.lead_created_at)) + '</dd></div>' +
      '<div><dt>Регистрация</dt><dd>' + esc(crmDate(client.created_at)) + '</dd></div>' +
      '<div><dt>Часовой пояс</dt><dd data-crm-timezone>' + esc(timezone || "—") + '</dd></div>' +
      '<div><dt>Последнее пробное</dt><dd>' + esc(trial) + '</dd></div>' +
      '<div><dt>Последний заказ</dt><dd>' + esc(payment) + '</dd></div>';
  }

  function clientStageFields(client, leads) {
    var profileId = esc(client.profile_id);
    var override = client.stage_override;
    var stageOptions = Object.keys(clientStages).map(function (value) {
      return '<option value="' + value + '"' + (override === value ? " selected" : "") + '>' + clientStages[value] + '</option>';
    }).join("");
    var availableLeads = leads.map(function (lead) {
      return '<option value="' + esc(lead.id) + '">' + esc([lead.name, lead.contact].filter(Boolean).join(" · ")) + '</option>';
    }).join("");
    var linkedLead = client.lead_id ? '<option selected value="' + esc(client.lead_id) + '">' + esc(client.lead_contact) + '</option>' : "";
    var leadDisabled = !client.lead_id && !availableLeads;
    var emptyLeadLabel = client.lead_id ? "Отвязать заявку" : (availableLeads ? "Выбрать заявку" : "Нет свободных заявок");
    return '<div><label for="lead-' + profileId + '">Заявка</label><select class="crm-select" id="lead-' + profileId + '" name="lead_id"' + (leadDisabled ? ' disabled' : '') + '>' +
      '<option value="">' + emptyLeadLabel + '</option>' + linkedLead + availableLeads + '</select></div>' +
      '<div><label for="stage-' + profileId + '">Этап</label><select class="crm-select" id="stage-' + profileId + '" name="stage">' +
      '<option value="">Авто · ' + esc(clientStages[client.suggested_stage]) + '</option>' + stageOptions + '</select></div>' +
      '<button class="btn primary" type="submit">Сохранить</button>';
  }

  function clientCard(client, leads, timezone) {
    var profileId = esc(client.profile_id);
    return '<article class="card" data-client-card="' + profileId + '">' +
      '<header data-crm-heading>' + clientHeading(client) + '</header>' +
      crmUserActions(client) +
      '<dl class="crm-facts" data-crm-facts>' + clientFacts(client, timezone) + '</dl>' +
      '<form class="rowform crm-form" data-crm-profile="' + profileId + '">' + clientStageFields(client, leads) + '</form>' +
      '<details class="crm-details" data-crm-detail="' + profileId + '" open><summary>Карточка клиента</summary>' +
      customerEditor(client, timezone) +
      '<section class="crm-support" data-community><h3>Профиль клуба</h3>' +
      '<p class="muted" role="status">Загружаем профиль клуба…</p><div class="session-form-actions"></div></section>' +
      '<section data-customer-stats><h3>Покупки и посещения</h3><p role="status" class="muted">Загружаем сводку…</p></section>' +
      '<div class="crm-details-body"><section data-history="packs"><h3>Пакеты и остаток занятий</h3></section>' +
      '<section data-history="payments"><h3>История оплат</h3></section>' +
      '<section data-history="bookings"><h3>Записи и посещения</h3></section></div>' +
      '<section class="crm-support" data-history="balance"><h3>Журнал баланса</h3></section>' +
      '<section class="crm-support" data-history="roles"><h3>Журнал ролей</h3></section>' +
      '<section class="crm-support" data-history="support"><h3>Обращения в поддержку</h3></section>' +
      '<form class="crm-feedback"><label for="feedback-' + profileId + '">Обратная связь</label>' +
      '<textarea id="feedback-' + profileId + '" name="feedback" rows="4" maxlength="4000" disabled></textarea>' +
      '<p class="muted" role="status"></p><button type="submit" class="btn" disabled>Сохранить обратную связь</button></form>' +
      '</details></article>';
  }

  function customerEditor(client, timezone) {
    var levelOptions = Object.keys(levelLabels).map(function (level) {
      return '<option value="' + level + '"' + (client.level === level ? " selected" : "") + '>' + levelLabels[level] + '</option>';
    }).join("");
    return '<form class="form-fields crm-customer" data-customer="' + esc(client.profile_id) + '" data-timezone="' + esc(timezone || "Europe/Minsk") + '">' +
      '<h3>Профиль клиента</h3><div class="crm-customer-fields">' +
      '<label>Имя<input name="full_name" maxlength="100" value="' + esc(client.full_name) + '"></label>' +
      '<label>Email<input type="email" value="' + esc(client.email) + '" readonly></label>' +
      '<label>Telegram<input name="telegram" maxlength="100" value="' + esc(client.telegram) + '"></label>' +
      '<label>Уровень<select name="level">' + levelOptions + '</select></label>' +
      '<label>Часовой пояс<select name="timezone" aria-label="Часовой пояс" required></select></label></div>' +
      '<button type="submit" class="btn primary">Сохранить профиль</button></form>' +
      '<form class="rowform crm-gift" data-crm-gift="' + esc(client.profile_id) + '">' +
      '<label>Количество занятий<input type="number" name="quantity" min="1" value="1" required></label>' +
      balanceReasonField() +
      '<button type="submit" class="btn">Начислить занятия</button></form>';
  }

  function balanceReasonField() {
    return '<label class="crm-balance-reason">Причина<input type="text" name="reason" maxlength="500" required></label>';
  }

  function balanceRequestId(form, fields) {
    var signature = JSON.stringify(fields);
    if (form.dataset.balanceRequest !== signature) {
      form.dataset.balanceRequest = signature;
      form.dataset.requestId = crypto.randomUUID();
    }
    return form.dataset.requestId;
  }

  async function loadCommunityControls(details) {
    var section = details.querySelector("[data-community]");
    var status = section.querySelector('[role="status"]');
    var controls = section.querySelector(".session-form-actions");
    var id = details.dataset.crmDetail;
    try {
      var result = await sb.rpc("community_profile", { p_username: null, p_admin_user: id });
      if (result.error) throw result.error;
      var profile = result.data;
      if (!profile) {
        status.textContent = "Профиль клуба ещё не заполнен.";
        return;
      }
      var open = document.createElement("a");
      open.className = "btn ghost";
      open.href = "profile.html?admin=" + encodeURIComponent(id);
      open.textContent = "Открыть профиль";
      var toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "btn ghost";
      function showStatus() {
        status.textContent = profile.hidden_by_admin ? "Администратор скрыл профиль." :
          profile.visible_to_club ? "Профиль виден участникам клуба." : "Владелец закрыл профиль.";
        toggle.textContent = profile.hidden_by_admin ? "Снять ограничение" : "Скрыть профиль";
      }
      toggle.onclick = async function () {
        var hidden = !profile.hidden_by_admin;
        toggle.disabled = true;
        try {
          var saved = await sb.rpc("admin_hide_community_profile", { p_user_id: id, p_hidden: hidden });
          if (saved.error) throw saved.error;
          profile.hidden_by_admin = hidden;
          showStatus();
        } catch { status.textContent = "Не удалось изменить видимость. Попробуй ещё раз."; }
        finally { toggle.disabled = false; }
      };
      controls.replaceChildren(open, toggle);
      showStatus();
    } catch { status.textContent = "Не удалось загрузить профиль клуба."; }
  }

  async function saveCustomer(event) {
    event.preventDefault();
    var form = event.currentTarget;
    var button = form.querySelector("button");
    if (button.disabled) return;
    var fields = form.elements;
    button.disabled = true;
    try {
      var timezone = fields.timezone.value.trim();
      var result = await sb.rpc("admin_update_customer", {
        p_user_id: form.dataset.customer,
        p_full_name: fields.full_name.value.trim(),
        p_telegram: fields.telegram.value.trim(),
        p_level: fields.level.value,
        p_timezone: timezone
      });
      if (result.error?.message === "invalid profile") {
        msg("Проверь поля профиля и выбор часового пояса.", true);
      } else if (result.error) {
        msg(result.error.message, true);
      } else if (form.isConnected) {
        form.closest("[data-client-card]").querySelector("[data-crm-timezone]").textContent = timezone;
        await done(result, form);
      }
    } catch {
      msg("Не удалось сохранить профиль клиента.", true);
    } finally {
      button.disabled = false;
    }
  }

  function crmDate(value) {
    return value ? new Date(value).toLocaleDateString("ru-RU", { timeZone: "Europe/Minsk" }) : "—";
  }

  function historyEntry(title, details, controls) {
    return '<li><strong>' + esc(title) + '</strong><p class="muted">' + esc(details.filter(Boolean).join(" · ")) + '</p>' +
      (controls || "") + '</li>';
  }

  function historyStatus(id, label, choices, selected, data) {
    return '<label class="crm-history-status">' + label + '<select ' + data + '="' + esc(id) + '">' +
      Object.keys(choices).map(function (value) {
        return '<option value="' + value + '"' + (value === selected ? " selected" : "") + '>' + choices[value] + '</option>';
      }).join("") + '</select></label>';
  }

  function clientHistory(section, query, entry, emptyLabel, bind, unavailableLabel) {
    section.insertAdjacentHTML("beforeend", '<ul class="crm-history"></ul><p class="muted" role="status"></p>' +
      '<button class="btn ghost" type="button" hidden>Показать ещё</button>');
    var list = section.querySelector("ul");
    var status = section.querySelector('[role="status"]');
    var button = section.querySelector("button");
    var offset = 0;
    var pending = 0;
    var appendNext = false;

    async function load(append) {
      var request = ++pending;
      var start = append ? offset : 0;
      var count = append ? historyPageSize : Math.max(offset, historyPageSize);
      button.disabled = true;
      if (!offset) status.textContent = "Загрузка…";
      try {
        var result = await query().order("created_at", { ascending: false }).order("id", { ascending: false })
          .range(start, start + count);
        if (request !== pending) return;
        if (result.error) throw result.error;
        var rows = result.data.slice(0, count);
        keepScroll(function () {
          if (!append) list.replaceChildren();
          list.insertAdjacentHTML("beforeend", rows.map(entry).join(""));
          if (bind) Array.from(list.children).slice(start).forEach(bind);
          offset = start + rows.length;
          status.textContent = offset ? "" : emptyLabel;
          button.textContent = "Показать ещё";
          button.hidden = result.data.length <= count;
          appendNext = true;
        });
      } catch (error) {
        if (request === pending) {
          status.textContent = unavailableLabel && ["PGRST205", "42P01"].includes(error?.code)
            ? unavailableLabel : "Не удалось загрузить данные.";
          button.textContent = "Повторить загрузку";
          button.hidden = false;
          appendNext = append;
        }
      } finally {
        if (request === pending) button.disabled = false;
      }
    }
    button.onclick = function () { load(appendNext); };
    section.refreshHistory = function () { return load(false); };
    load(false);
  }

  async function loadCustomerStats(section, uid) {
    var version = (section.statsVersion || 0) + 1;
    section.statsVersion = version;
    try {
      var result = await sb.rpc("crm_customer_stats", { p_user_id: uid }).maybeSingle();
      if (section.statsVersion !== version) return;
      if (result.error || !result.data) throw result.error || Error();
      var stats = result.data;
      var money = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      var items = [
        ["Оплачено заказов", stats.paid_orders],
        ["Куплено занятий", stats.purchased_lessons],
        ["Потрачено", money.format(stats.spent_byn) + " BYN"],
        ["Возвращено", money.format(stats.refunded_byn) + " BYN"],
        ["Списано занятий", stats.used_lessons],
        ["Доступно занятий", stats.credits_left],
        ["Предстоящие записи", stats.booked_count],
        ["Посетил", stats.attended_count],
        ["Пропустил", stats.missed_count]
      ];
      keepScroll(function () {
        var view = section.querySelector(".crm-totals");
        var markup = '<dl class="crm-facts crm-totals">' + items.map(function (item) {
          return '<div><dt>' + item[0] + '</dt><dd>' + esc(item[1]) + '</dd></div>';
        }).join("") + '</dl>';
        if (view) view.outerHTML = markup;
        else section.insertAdjacentHTML("beforeend", markup);
        section.querySelector('[role="status"]').textContent = "";
      });
    } catch {
      if (section.statsVersion === version) {
        section.querySelector('[role="status"]').textContent = "Не удалось загрузить сводку клиента.";
      }
    }
  }

  async function refreshClient(card, source, histories) {
    var id = card.dataset.clientCard;
    var stageForm = card.querySelector("form[data-crm-profile]");
    var reloadLeads = stageForm === source;
    var version = (card.overviewVersion || 0) + 1;
    card.overviewVersion = version;
    var [overview, leads] = await Promise.all([
      fetchCrmUsers(id), reloadLeads ? fetchCrmLeads() : null,
      histories?.length ? loadCustomerStats(card.querySelector("[data-customer-stats]"), id) : null,
      ...(histories || []).map(function (name) {
        return card.querySelector('[data-history="' + name + '"]').refreshHistory();
      })
    ]);
    if (!card.isConnected) return;
    var client = overview.data?.[0];
    if (!client || overview.error || leads?.error) {
      msg("Сохранено, но не удалось обновить сводку клиента.", true);
      return;
    }
    keepScroll(function () {
      if (version === card.overviewVersion) {
        var timezone = card.querySelector("[data-crm-timezone]").textContent;
        card.querySelector("[data-crm-heading]").innerHTML = clientHeading(client);
        card.querySelector("[data-crm-facts]").innerHTML = clientFacts(client, timezone);
        stageForm.elements.stage.options[0].textContent = "Авто · " + (clientStages[client.suggested_stage] || "");
      }
      if (reloadLeads && version === card.overviewVersion) stageForm.innerHTML = clientStageFields(client, leads.data);
    });
  }

  function loadClientDetails(details) {
    var uid = details.dataset.crmDetail;
    loadCustomerStats(details.querySelector("[data-customer-stats]"), uid);
    clientHistory(details.querySelector('[data-history="packs"]'),
      function () { return sb.from("user_packages").select("id,source,sessions_total,sessions_left,expires_at,packages(title)").eq("user_id", uid); },
      function (pack) {
        var title = { welcome: "Пробное занятие", admin: "Начислено администратором" }[pack.source];
        var controls = '<form class="rowform crm-credit" data-credit="' + esc(pack.id) +
          '" data-initial-balance="' + esc(pack.sessions_left) +
          '"><label>Остаток<input type="number" name="balance" min="0" max="' + esc(pack.sessions_total) +
          '" value="' + esc(pack.sessions_left) + '" required></label>' + balanceReasonField() +
          '<button type="submit" class="btn">Сохранить остаток</button></form>';
        return historyEntry(title || pack.packages?.title || "Пакет", [
          "Остаток " + pack.sessions_left + " из " + pack.sessions_total,
          pack.expires_at ? "До " + crmDate(pack.expires_at) : ""
        ], controls);
      }, "Пакетов пока нет.", function (item) {
        var form = item.querySelector("form[data-credit]");
        if (form) form.onsubmit = saveCredit;
      });
    clientHistory(details.querySelector('[data-history="balance"]'),
      function () {
        return sb.from("customer_balance_history")
          .select("id,operation,balance_before,balance_after,reason,actor_label,created_at").eq("user_id", uid);
      },
      function (row) {
        var changedAt = new Date(row.created_at).toLocaleString("ru-RU", {
          timeZone: "Europe/Minsk", dateStyle: "short", timeStyle: "short"
        });
        return historyEntry(row.operation === "grant" ? "Начисление занятий" : "Корректировка пакета", [
          changedAt, row.actor_label, "Остаток пакета " + row.balance_before + " → " + row.balance_after, row.reason
        ]);
      }, "Ручных изменений пока нет.", null, "Журнал начнёт заполняться после обновления базы.");
    clientHistory(details.querySelector('[data-history="roles"]'),
      function () {
        return sb.from("account_role_history").select("id,role_name,operation,speaker_name,actor_label,reason,created_at")
          .eq("user_id", uid);
      },
      function (row) {
        var role = row.role_name === "admin" ? "Администратор" : "Спикер";
        var changedAt = new Date(row.created_at).toLocaleString("ru-RU", {
          timeZone: "Europe/Minsk", dateStyle: "short", timeStyle: "short"
        });
        return historyEntry((row.operation === "grant" ? "Роль выдана · " : "Роль снята · ") + role, [
          changedAt, row.actor_label, row.speaker_name, row.reason || "Причина не указана"
        ]);
      }, "Изменений ролей пока нет.", null, "Журнал начнёт заполняться после обновления базы.");
    clientHistory(details.querySelector('[data-history="payments"]'),
      function () { return sb.from("payments").select("id,amount_byn,currency,status,sessions_count,created_at,paid_at,packages(title,sessions_count)").eq("user_id", uid); },
      function (payment) { return historyEntry(payment.packages?.title || "Пакет", [
        payment.amount_byn + " " + (payment.currency || "BYN"), paymentLabels[payment.status] || payment.status,
        "Занятий: " + (payment.sessions_count ?? payment.packages?.sessions_count ?? "—"),
        "Заказ " + crmDate(payment.created_at), payment.paid_at ? "Оплата " + crmDate(payment.paid_at) : ""
      ], paymentStatusControl(payment)); },
      "Заказов пока нет.", function (item) {
        bindPaymentStatus(item.querySelector("[data-payment-status]"), ["packs", "payments"]);
      });
    clientHistory(details.querySelector('[data-history="bookings"]'),
      function () { return sb.from("bookings").select("id,status,sessions(title,starts_at,speaker_name,status,room,level),user_packages(source)").eq("user_id", uid); },
      function (booking) {
        var session = booking.sessions;
        var canEdit = session?.status !== "cancelled";
        return historyEntry(session?.title || "Встреча", [
          session?.starts_at ? LesichiSchedule.deadline(new Date(session.starts_at), "Europe/Minsk") : "",
          session?.room, session?.level, session?.speaker_name ? "Спикер: " + session.speaker_name : "Спикер не указан",
          booking.user_packages?.source === "welcome" ? "Пробное" : "",
          session?.status === "cancelled" ? "Встреча отменена клубом" : bookingLabels[booking.status] || booking.status
        ], canEdit ? historyStatus(booking.id, "Посещение", bookingLabels, booking.status, "data-crm-booking") : "");
      }, "Записей на встречи пока нет.", function (item) {
        var select = item.querySelector("[data-crm-booking]");
        if (select) bindStatus(select, function (status) {
          return sb.rpc("admin_set_booking_status", { p_booking_id: select.dataset.crmBooking, p_status: status });
        }, ["packs", "bookings"]);
      });
    loadClientSupport(details.querySelector('[data-history="support"]'), uid);
    loadClientFeedback(details.querySelector("form.crm-feedback"), uid);
  }

  async function saveCredit(event) {
    event.preventDefault();
    var form = event.currentTarget;
    var button = form.querySelector("button");
    if (button.disabled) return;
    var previous = Number(form.dataset.initialBalance);
    var balance = Number(form.elements.balance.value);
    var reason = form.elements.reason.value.trim();
    if (!reason) { msg("Укажи причину изменения остатка.", true); return; }
    button.disabled = true;
    try {
      var result = await sb.rpc("admin_adjust_customer_balance", {
        p_package_id: form.dataset.credit, p_expected_sessions_left: previous, p_sessions_left: balance,
        p_reason: reason, p_request_id: balanceRequestId(form, [previous, balance, reason])
      });
      if (result.error?.code === "PGRST202") {
        result = await sb.rpc("admin_update_customer_balance", {
          p_package_id: form.dataset.credit, p_sessions_left: balance
        });
      } else if (!result.error && result.data === null) {
        msg("Остаток уже равен указанному значению.");
        return;
      }
      await done(result, form, ["packs", "balance"]);
    } catch {
      msg("Не удалось сохранить остаток занятий.", true);
    } finally {
      button.disabled = false;
    }
  }

  function loadClientSupport(section, uid) {
    var support = window.LesichiSupport;
    if (!support) {
      section.insertAdjacentHTML("beforeend", '<p>Не удалось открыть историю. <a href="support.html">Все обращения</a></p>');
      return;
    }
    clientHistory(section,
      function () { return sb.from("support_threads").select("id,subject,category,status,created_at,waiting_for_support").eq("profile_id", uid); },
      function (row) {
        return '<li><details data-support-thread="' + esc(row.id) + '"><summary>' + esc(row.subject) +
          ' <span class="support-state' + (row.status === "closed" ? ' support-state--closed' : '') + '">' +
          esc(support.threadLabel(row)) + '</span></summary>' +
          '<p class="muted">' + esc([support.categoryLabel(row.category), crmDate(row.created_at)].join(" · ")) + '</p>' +
          '<p><a href="' + esc(support.chatUrl(row.id)) + '">Открыть диалог</a></p><div data-chat-history></div></details></li>';
      }, "Обращений пока нет.");
    section.addEventListener("toggle", function (event) {
      var thread = event.target;
      if (!thread.matches("details[data-support-thread]") || !thread.open) return;
      if (thread.historyView) thread.historyView.refresh();
      else thread.historyView = support.mountHistory(sb, thread.querySelector("[data-chat-history]"), thread.dataset.supportThread);
    }, true);
  }

  async function loadClientFeedback(form, uid) {
    var field = form.elements.feedback;
    var status = form.querySelector('[role="status"]');
    var button = form.querySelector("button");
    button.disabled = true;
    status.textContent = "Загрузка…";
    try {
      var result = await sb.from("crm_clients").select("feedback").eq("profile_id", uid).maybeSingle();
      if (result.error) throw result.error;
      field.value = result.data?.feedback || "";
      field.disabled = false;
      status.textContent = "";
      button.textContent = "Сохранить обратную связь";
      button.type = "submit";
      button.onclick = null;
      form.onsubmit = async function (event) {
        event.preventDefault();
        button.disabled = true;
        var feedback = field.value;
        field.disabled = true;
        try {
          var save = await sb.from("crm_clients").upsert({ profile_id: uid, feedback: feedback }, { onConflict: "profile_id" });
          if (save.error) throw save.error;
          status.textContent = "Обратная связь сохранена.";
        } catch {
          status.textContent = "Не удалось сохранить обратную связь. Попробуй ещё раз.";
        } finally {
          button.disabled = false;
          field.disabled = false;
        }
      };
    } catch {
      status.textContent = "Не удалось загрузить обратную связь.";
      button.type = "button";
      button.textContent = "Повторить загрузку";
      button.onclick = function () { loadClientFeedback(form, uid); };
    } finally {
      button.disabled = false;
    }
  }

  async function saveClient(event) {
    event.preventDefault();
    var form = event.currentTarget;
    var button = form.querySelector("button");
    button.disabled = true;
    try {
      var result = await sb.from("crm_clients").upsert({
        profile_id: form.dataset.crmProfile,
        lead_id: form.elements.lead_id.value || null,
        stage: form.elements.stage.value || null
      }, { onConflict: "profile_id" });
      if (result.error && result.error.code === "23505") {
        msg("Эту заявку уже связали с другим аккаунтом. Выбери другую заявку.", true);
      } else {
        await done(result, form);
      }
    } catch (error) {
      msg("Изменения не сохранились. Попробуй ещё раз.", true);
    } finally {
      button.disabled = false;
    }
  }

  function table(rows, cols, extra) {
    rows = rows || [];
    return "<div class='card'><table><tr>" + cols.map(function (c) { return "<th>" + c + "</th>"; }).join("") + "<th></th></tr>" +
      rows.map(function (r) {
        return "<tr>" + cols.map(function (c) { return "<td>" + esc(c === "starts_at" ? new Date(r[c]).toLocaleString("ru-RU") : r[c]) + "</td>"; }).join("") +
          "<td>" + extra(r) + "</td></tr>";
      }).join("") + "</table></div>";
  }

  function sessionForm(directory, meeting, zoom) {
    var s = meeting || { id: crypto.randomUUID(), duration_min: 60, max_participants: 6, status: "draft" };
    var listed = s.status === "open" || s.status === "full";
    var publishButton = '<button class="btn primary" type="submit" value="public">' +
      (listed ? "Сохранить в расписании" : "Опубликовать встречу") + '</button>';
    var draftButton = '<button class="btn ghost" type="submit" value="draft">' +
      (listed ? "Снять с публикации" : "Сохранить черновик") + '</button>';
    function field(name, label, type, value, attributes) {
      return '<label>' + esc(label) + '<input name="' + name + '" type="' + type + '" value="' +
        esc(value) + '" ' + (attributes || "") + '></label>';
    }
    var speakerOptions = '<option value="">Без привязки</option>' + (directory || []).map(function (person) {
      return '<option value="' + esc(person.id) + '"' + (person.id === s.speaker_id ? " selected" : "") + '>' +
        esc(person.name + (person.is_active ? "" : " · скрыт на сайте")) + '</option>';
    }).join("");
    return '<form class="session-form" data-session="' + esc(s.id) + '" data-revision="' + esc(s.revision) +
      '" data-listed="' + listed + '">' +
      field("title", "Тема", "text", s.title, "required") + field("room", "Название комнаты", "text", s.room) +
      field("level", "Уровень группы", "text", s.level) +
      '<label>Спикер из справочника<select name="speaker_id">' + speakerOptions + '</select></label>' +
      '<div data-speaker-label' + (s.speaker_id ? " hidden" : "") + '>' +
      field("speaker_name", "Имя спикера на сайте", "text", s.speaker_name) + '</div>' +
      field("starts_at", "Начало (" + Intl.DateTimeFormat().resolvedOptions().timeZone + ")", "datetime-local", when(s.starts_at), "required step=1") +
      field("duration_min", "Длительность, минут", "number", s.duration_min, "required min=1") +
      field("max_participants", "Мест в группе", "number", s.max_participants, "required min=1") +
      field("zoom_url", "Ссылка на комнату (HTTPS)", "url", zoom, 'pattern="https://.+"') +
      '<div class="session-form-actions">' + (listed ? publishButton + draftButton : draftButton + publishButton) +
      '</div><p role="status"></p></form>';
  }

  function speakerForm() {
    return '<form class="card rowform" id="add-speaker"><input name="name" placeholder="Имя" required><input name="origin" placeholder="Откуда"><input name="topic" placeholder="Тема"><input name="bio" placeholder="Коротко"><button class="btn primary" type="submit">Добавить спикера</button></form>';
  }

  function speakerAccessForm(id, email) {
    return '<form class="speaker-access-form" data-speaker-access="' + esc(id) + '">' +
      '<fieldset><legend>Доступ в кабинет спикера</legend><label>Email аккаунта LESICHI' +
      '<input type="email" name="email" autocomplete="off" required value="' + esc(email) + '"></label>' +
      '<label>Причина изменения роли<input type="text" name="role_reason" maxlength="500" required></label>' +
      '<button class="btn primary" type="submit">' + (email ? "Изменить привязку" : "Выдать роль") + '</button>' +
      (email ? '<button class="btn" type="button" data-revoke-speaker>Снять роль</button>' : '') +
      '</fieldset><p class="muted" role="status"></p></form>';
  }

  async function saveSpeakerAccess(form, email) {
    var fieldset = form.querySelector("fieldset");
    if (fieldset.disabled) return;
    var feedback = form.querySelector('[role="status"]');
    var reason = form.elements.role_reason.value.trim();
    if (!reason) {
      feedback.textContent = "Укажи причину изменения роли.";
      form.elements.role_reason.focus();
      return;
    }
    fieldset.disabled = true;
    feedback.textContent = "Сохраняем доступ…";
    try {
      var args = { p_speaker_id: form.dataset.speakerAccess, p_email: email };
      var res = await sb.rpc("admin_set_speaker_account", { ...args, p_reason: reason });
      if (res.error?.code === "PGRST202") res = await sb.rpc("admin_set_speaker_account", args);
      if (res.error) throw res.error;
      if (form.isConnected && await render(true)) msg(email === null ? "Роль спикера снята." : "Роль спикера выдана.");
    } catch (error) {
      feedback.textContent = error.message || "Не удалось изменить доступ. Попробуй ещё раз.";
    } finally {
      fieldset.disabled = false;
    }
  }

  function speakerFields(f) {
    return {
      name: f.name.value.trim(),
      origin: f.origin.value.trim(),
      topic: f.topic.value.trim(),
      bio: f.bio.value.trim(),
      is_active: f.is_active ? f.is_active.checked : true
    };
  }

  async function addSpeaker(e) {
    e.preventDefault();
    var form = e.currentTarget;
    await done(await sb.from("speakers").insert(speakerFields(form)), form);
  }

  async function saveSpeaker(f) {
    await done(await sb.from("speakers").update(speakerFields(f)).eq("id", f.dataset.id), f);
  }

  async function saveSession(event) {
    event.preventDefault();
    var form = event.currentTarget;
    var fields = form.elements;
    var buttons = Array.from(form.querySelectorAll('button[type="submit"]'));
    if (buttons.some(function (button) { return button.disabled; })) return;
    var listed = event.submitter ? event.submitter.value === "public" : form.dataset.listed === "true";
    var feedback = form.querySelector('[role="status"]');
    buttons.forEach(function (button) { button.disabled = true; });
    feedback.textContent = "Сохраняем…";
    try {
      var res = await sb.rpc("admin_save_session", {
        p_id: form.dataset.session, p_revision: form.dataset.revision === "" ? null : Number(form.dataset.revision),
        p_title: fields.namedItem("title").value, p_room: fields.room.value, p_level: fields.level.value,
        p_speaker: fields.speaker_name.value, p_start: new Date(fields.starts_at.value).toISOString(),
        p_duration: Number(fields.duration_min.value), p_capacity: Number(fields.max_participants.value),
        p_listed: listed, p_zoom: fields.zoom_url.value.trim(), p_speaker_id: fields.speaker_id.value || null
      });
      if (res.error) throw res.error;
      if (!form.isConnected) return;
      var [saved, refreshed] = await Promise.all([
        sb.from("sessions").select("status").eq("id", form.dataset.session).maybeSingle(),
        render(true)
      ]);
      if (!refreshed) return;
      if (saved.data?.status === "draft") msg("Черновик сохранён. Для показа на сайте выбери «Опубликовать встречу».");
      else if (saved.data?.status === "open" || saved.data?.status === "full") msg("Встреча опубликована в расписании. На главной показываются три ближайшие встречи.");
      else msg("Встреча сохранена. Статус указан в карточке.");
    } catch (error) {
      feedback.textContent = error.message || "Не удалось сохранить встречу. Попробуй снова.";
    } finally {
      buttons.forEach(function (button) { button.disabled = false; });
    }
  }

  async function saveZoom(form) {
    var sessionId = form.dataset.zoom;
    var url = form.elements.zoom_url.value.trim();
    if (url && !/^https:\/\//i.test(url)) { msg("Ссылка должна начинаться с https://", true); return; }
    var result = url
      ? await sb.from("session_links").upsert({ session_id: sessionId, zoom_url: url, updated_at: new Date().toISOString() })
      : await sb.from("session_links").delete().eq("session_id", sessionId);
    await done(result, form);
  }

  async function cancelSession(button) {
    if (!confirm("Отменить встречу? Участники получат занятия обратно, а записи останутся в истории.")) return;
    button.disabled = true;
    try {
      var res = await sb.rpc("admin_cancel_session", { p_id: button.dataset.cancel, p_revision: Number(button.dataset.revision) });
      if (res.error) throw res.error;
      if (button.isConnected && await render(true)) msg("Встреча отменена. Возвращено занятий: " + res.data);
    } catch (error) {
      msg(error.message || "Не удалось отменить встречу.", true);
      button.disabled = false;
    }
  }

  async function savePack(f) {
    var price = Number(f.price_byn.value);
    if (f.is_active.checked && !(price > 0)) {
      msg("Укажи цену больше нуля для активного пакета.", true);
      return;
    }
    var res = await sb.from("packages").update({
      title: f.title.value,
      price_byn: price,
      sessions_count: Number(f.sessions_count.value),
      is_active: f.is_active.checked
    }).eq("id", f.dataset.id);
    await done(res, f);
  }

  async function remove(tableName, id, button) {
    if (!confirm("Удалить?")) return;
    await done(await sb.from(tableName).delete().eq("id", id), button);
  }

  async function gift(event) {
    event.preventDefault();
    var form = event.currentTarget;
    var count = Number(form.elements.quantity.value);
    if (!Number.isInteger(count) || count < 1 || count > 2147483647) return;
    var button = form.querySelector("button");
    if (button.disabled) return;
    var reason = form.elements.reason.value.trim();
    if (!reason) { msg("Укажи причину начисления занятий.", true); return; }
    button.disabled = true;
    try {
      var requestId = balanceRequestId(form, [count, reason]);
      var result = await sb.rpc("admin_grant_customer_credits", {
        p_user_id: form.dataset.crmGift, p_sessions: count, p_reason: reason,
        p_request_id: requestId
      });
      if (result.error?.code === "PGRST202") {
        var pack = await sb.from("packages").select("id").eq("code", "single").maybeSingle();
        if (pack.error) throw pack.error;
        result = await sb.from("user_packages").upsert({
          id: requestId, user_id: form.dataset.crmGift, package_id: pack.data?.id || null,
          sessions_total: count, sessions_left: count, source: "admin"
        }, { onConflict: "id", ignoreDuplicates: true });
      }
      if (!result.error) {
        delete form.dataset.balanceRequest;
        delete form.dataset.requestId;
        form.reset();
      }
      await done(result, form, ["packs", "balance"]);
    } catch {
      msg("Не удалось начислить занятия.", true);
    } finally {
      button.disabled = false;
    }
  }

  async function done(result, source, histories) {
    if (!source.isConnected) return;
    if (result?.error) { msg(result.error.message, true); return; }
    msg("Сохранено");
    var client = source.closest("[data-client-card]");
    if (!client) { await render(true); return; }
    try { await refreshClient(client, source, histories); }
    catch { if (client.isConnected) msg("Сохранено, но не удалось обновить сводку клиента.", true); }
  }

  async function refreshLeadNotice() {
    try {
      var result = await sb.from("leads").select("id", { count: "exact", head: true })
        .in("source", ["site", "schedule"]).eq("status", "new");
      if (result.error || !Number.isFinite(result.count)) return;
      var notice = document.getElementById("lead-notice");
      var label = "Новые заявки с сайта · " + result.count;
      if (notice.textContent !== label) notice.textContent = label;
      notice.hidden = !result.count;
    } catch { /* A failed refresh leaves the last known count visible. */ }
  }

  function loginUrl(setupMfa) {
    return "login.html?next=" + encodeURIComponent(workspace.destination(route)) + (setupMfa ? "&mfa=setup" : "");
  }

  function setAdminMenu(open) {
    document.getElementById("admin-shell").toggleAttribute("data-nav-open", open);
    document.getElementById("admin-menu").setAttribute("aria-expanded", String(open));
  }

  async function boot() {
    if (!sb) { deny(); return; }
    var session = await sb.auth.getSession();
    var user = session.data && session.data.session && session.data.session.user;
    if (!user) { location.replace(loginUrl()); return; }
    var admin = await sb.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
    if (admin.error) { msg("Сервис временно недоступен. Обнови страницу через несколько минут.", true); return; }
    if (!admin.data) { deny(); return; }
    var access = await sb.rpc("is_admin");
    if (access.error) throw access.error;
    var assurance = await sb.auth.mfa.getAuthenticatorAssuranceLevel(session.data.session.access_token);
    if (assurance.error) throw assurance.error;
    if (assurance.data.currentLevel !== "aal2" &&
        (assurance.data.nextLevel === "aal2" || !access.data)) {
      location.replace(loginUrl(!access.data));
      return;
    }
    if (!access.data) { deny(); return; }
    if (assurance.data.nextLevel !== "aal2") {
      var setup = document.getElementById("admin-mfa-setup");
      setup.href = loginUrl(true);
      setup.hidden = false;
    }
    sb.auth.onAuthStateChange(function (_, session) {
      if (session?.user.id !== user.id) location.reload();
    });
    document.getElementById("app").hidden = false;
    document.getElementById("admin-sidebar").hidden = false;
    document.getElementById("admin-menu").hidden = false;
    document.getElementById("admin-profile").hidden = false;
    document.getElementById("admin-shell").setAttribute("data-ready", "");
    window.LesichiSupportNotices?.start(sb, user.id);
    document.getElementById("tabs").innerHTML = workspace.navigation();
    showView();
    var menu = document.getElementById("admin-menu");
    menu.onclick = function () {
      var open = menu.getAttribute("aria-expanded") !== "true";
      setAdminMenu(open);
      if (open) document.querySelector('#tabs [aria-current="page"]')?.focus();
    };
    document.getElementById("admin-shell").addEventListener("keydown", function (event) {
      if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
        setAdminMenu(false);
        menu.focus();
      }
    });
    document.getElementById("admin-shell").addEventListener("click", function (event) {
      var link = event.target.closest("a[data-admin-link],a[data-crm-link]");
      if (!event.target.closest("#admin-sidebar,#admin-menu")) setAdminMenu(false);
      if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateAdmin(link.href, true);
    });
    document.getElementById("panel").onclick = function (event) {
      var archive = event.target.closest("[data-crm-archive]");
      if (archive) archiveCrmUser(archive);
      var removeUser = event.target.closest("[data-crm-delete]");
      if (removeUser) openCrmDelete(removeUser);
    };
    window.addEventListener("popstate", function () { navigateAdmin(location.href, false); });
    document.getElementById("lead-notice").onclick = function () {
      navigateAdmin(workspace.href("leads"), true);
    };
    refreshLeadNotice();
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) refreshLeadNotice();
    });
    setInterval(function () { if (!document.hidden) refreshLeadNotice(); }, 30000);
    if (await render()) focusMeeting();
  }

  function deny() {
    document.getElementById("denied").hidden = false;
  }

  boot().catch(function () {
    msg("Сервис временно недоступен. Обнови страницу через несколько минут.", true);
  });
})();
