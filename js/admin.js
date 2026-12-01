(function () {
  var cfg = window.LESICHI_SUPABASE || {};
  var sb = cfg.url && window.supabase ? window.supabase.createClient(cfg.url, cfg.anonKey) : null;
  var tabs = [
    ["sessions", "Созвоны"],
    ["speakers", "Спикеры"],
    ["packages", "Цены"],
    ["bookings", "Записи"],
    ["leads", "Заявки"],
    ["clients", "CRM"],
    ["payments", "Оплаты"]
  ];
  var params = new URLSearchParams(location.search);
  var clientId = params.get("client");
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clientId || "")) clientId = null;
  var startInCrm = clientId || params.get("tab") === "clients";
  var startInSpeakers = params.get("tab") === "speakers";
  var current = startInCrm ? "clients" : (startInSpeakers ? "speakers" : "sessions");
  var renderVersion = 0;
  var clientPage = 0;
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
    el.className = bad ? "muted err" : "muted";
  }

  async function render() {
    var version = ++renderVersion;
    var target = document.getElementById("panel");
    var panel = document.createElement("div");
    target.textContent = "Загрузка…";
    try {
      await renderTab(panel, current);
      if (version === renderVersion) target.replaceChildren(...panel.childNodes);
    } catch (error) {
      if (version === renderVersion) target.textContent = "Раздел не загрузился. Попробуй открыть его ещё раз.";
    }
  }

  async function renderTab(panel, tab) {
    if (tab === "sessions") {
      var [rows, booked, linkRes, directory] = await Promise.all([
        sb.from("sessions").select("*").order("starts_at", { ascending: false }),
        sb.from("bookings").select("session_id,profiles(full_name,email,telegram)").eq("status", "booked"),
        sb.from("session_links").select("session_id,zoom_url"),
        sb.from("speakers").select("id,name,is_active").order("name")
      ]);
      if (rows.error || booked.error || linkRes.error || directory.error) throw Error("schedule load failed");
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
          controls = '<details><summary>Редактировать встречу</summary>' + sessionForm(directory.data, r, zoomBy[r.id]) + '</details>' +
            '<button type="button" class="btn" data-cancel="' + esc(r.id) + '" data-revision="' + r.revision + '">Отменить встречу</button>';
        } else if (live) {
          controls = '<form class="rowform" data-zoom="' + esc(r.id) + '"><label>Комната (HTTPS)' +
            '<input type="url" name="zoom_url" value="' + esc(zoomBy[r.id] || "") + '"></label>' +
            '<button class="btn">Сохранить ссылку</button></form>';
        }
        return '<article class="card session-card"><h2>' + esc(r.title) + '</h2><p class="muted">' +
          esc(LesichiSchedule.details(r)) + '</p><p>' + esc(labels[r.status] || r.status) +
          ' · Записано: ' + people.length + '</p>' + who + controls + '</article>';
      }).join("");
      panel.innerHTML = '<details class="card"><summary>Добавить встречу</summary>' + sessionForm(directory.data) + '</details>' +
        (list || "<p>Созвонов нет</p>");
      panel.querySelectorAll("form[data-session]").forEach(function (form) {
        form.onsubmit = saveSession;
        form.elements.speaker_id.onchange = function () {
          form.querySelector("[data-speaker-label]").hidden = Boolean(form.elements.speaker_id.value);
        };
      });
      panel.querySelectorAll("form[data-zoom]").forEach(function (form) {
        form.onsubmit = function (event) { event.preventDefault(); saveZoom(form.dataset.zoom, form.zoom_url.value); };
      });
      panel.querySelectorAll("[data-cancel]").forEach(function (button) {
        button.onclick = function () { cancelSession(button); };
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
        b.onclick = function () { remove("speakers", b.dataset.del); };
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
    } else if (tab === "bookings") {
      var b = await sb.from("bookings").select("id,status,created_at,profiles(full_name,email),sessions(title,starts_at,status)").order("created_at", { ascending: false });
      if (b.error) throw b.error;
      panel.innerHTML = "<div class='card'><table><tr><th>Кто</th><th>Созвон</th><th>Статус</th></tr>" +
        (b.data || []).map(function (r) {
          var who = (r.profiles && (r.profiles.full_name || r.profiles.email)) || "";
          var title = (r.sessions && r.sessions.title) || "";
          return "<tr><td>" + esc(who) + "</td><td>" + esc(title) + "</td><td><select aria-label='Посещение' " + (r.sessions && r.sessions.status === "cancelled" ? "disabled " : "") + "data-book='" + esc(r.id) + "'>" +
            Object.keys(bookingLabels).map(function (s) {
              return '<option value="' + s + '"' + (s === r.status ? " selected" : "") + ">" + bookingLabels[s] + "</option>";
            }).join("") + "</select></td></tr>";
        }).join("") + "</table></div>";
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
    } else if (tab === "payments") {
      var pay = await sb.from("payments").select("id,amount_byn,sessions_count,status,created_at,profiles(email),packages(title)").order("created_at", { ascending: false });
      if (pay.error) throw pay.error;
      panel.innerHTML = "<div class='card'><table><tr><th>Кто</th><th>Пакет</th><th>Занятий в заказе</th><th>Сумма</th><th>Статус</th><th>Дата заказа</th></tr>" +
        (pay.data || []).map(function (r) {
          return "<tr><td>" + esc(r.profiles?.email) + "</td><td>" + esc(r.packages?.title) + "</td><td>" + esc(r.sessions_count ?? "—") +
            "</td><td>" + esc(r.amount_byn) + " BYN</td><td><select data-pay='" + esc(r.id) + "' aria-label='Статус оплаты'>" +
            Object.keys(paymentLabels).map(function (s) {
              return '<option value="' + s + '"' + (s === r.status ? " selected" : "") + ">" + paymentLabels[s] + "</option>";
            }).join("") + "</select></td><td>" + esc(crmDate(r.created_at)) + "</td></tr>";
        }).join("") + "</table></div>";
      panel.querySelectorAll("[data-pay]").forEach(function (sel) {
        bindStatus(sel, function (status) {
          return sb.from("payments").update({ status: status }).eq("id", sel.dataset.pay).select("id").single();
        });
      });
    }
  }

  function bindStatus(select, save) {
    var previous = select.value;
    select.onchange = async function () {
      select.disabled = true;
      try {
        var result = await save(select.value);
        if (result.error) throw result.error;
        done(result);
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
      done(await sb.from("leads").insert({
        name: form.elements.lead_name.value.trim(),
        contact: contact,
        source: "admin"
      }));
    } catch (error) {
      msg("Заявка не сохранилась. Попробуй ещё раз.", true);
    } finally {
      button.disabled = false;
    }
  }

  async function renderClients(panel) {
    var start = clientPage * clientPageSize;
    var results = await Promise.all([
      sb.rpc("admin_crm_user_list", {
        p_query: String(crmFilters.query || "").trim().slice(0, 160),
        p_role: Object.hasOwn(crmRoles, crmFilters.role) ? crmFilters.role : "",
        p_level: Object.hasOwn(levelLabels, crmFilters.level) ? crmFilters.level : "",
        p_stage: Object.hasOwn(clientStages, crmFilters.stage) ? crmFilters.stage : "",
        p_state: Object.hasOwn(crmStates, crmFilters.state) ? crmFilters.state : "active",
        p_profile_id: clientId, p_offset: clientId ? 0 : start
      }),
      sb.from("leads").select("id,name,contact,crm_clients(profile_id)").is("crm_clients", null)
        // The old checkout wrote order records into leads. Only inquiries belong in this picker.
        .or("source.is.null,source.neq.order")
        .order("created_at", { ascending: false }).limit(100),
      clientId ? sb.from("profiles").select("timezone").eq("id", clientId).maybeSingle() : null
    ]);
    var clients = results[0];
    var leads = results[1];
    if (clients.error) throw clients.error;
    if (leads.error) throw leads.error;

    var options = leads.data.map(function (lead) {
      return '<option value="' + esc(lead.id) + '">' + esc([lead.name, lead.contact].filter(Boolean).join(" · ")) + '</option>';
    }).join("");
    var profile = results[2]?.data;
    panel.innerHTML = (clientId
      ? '<nav class="crm-direct-nav" aria-label="Клиенты"><a href="support.html">Пользователи поддержки</a><a href="admin.html?tab=clients">Все клиенты CRM</a></nav>'
      : crmSearchForm()) +
      clients.data.slice(0, clientPageSize).map(function (client) { return clientCard(client, options, profile?.timezone); }).join("") +
      (clients.data.length ? "" : '<p class="muted">' + (clientId ? "Карточка клиента недоступна." : "Пользователи по этим условиям не найдены.") + '</p>') +
      '<div class="crm-pages">' +
      (clientPage > 0 ? '<button class="btn ghost" type="button" data-client-page="-1">Назад</button>' : '') +
      (clients.data.length > clientPageSize ? '<button class="btn ghost" type="button" data-client-page="1">Дальше</button>' : '') + '</div>';

    panel.querySelectorAll("form[data-crm-profile]").forEach(function (form) { form.onsubmit = saveClient; });
    var search = panel.querySelector("#crm-search");
    if (search) {
      search.onsubmit = function (event) {
        event.preventDefault();
        applyCrmFilters(Object.fromEntries(new FormData(search)));
      };
      search.querySelector("[data-crm-reset]").onclick = function () { applyCrmFilters({ ...crmDefaults }); };
    }
    panel.querySelectorAll("[data-crm-archive]").forEach(function (button) {
      button.onclick = function () { archiveCrmUser(button); };
    });
    panel.querySelectorAll("[data-crm-delete]").forEach(function (button) {
      button.onclick = function () { openCrmDelete(button); };
    });
    panel.querySelectorAll("form[data-customer]").forEach(function (form) { form.onsubmit = saveCustomer; });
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
      button.onclick = function () { clientPage += Number(button.dataset.clientPage); render(); };
    });
  }

  function applyCrmFilters(filters) {
    crmFilters = filters;
    clientPage = 0;
    try { sessionStorage.setItem(crmFilterKey, JSON.stringify(filters)); } catch { /* Search also works without storage. */ }
    render();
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
    button.disabled = true;
    var status = button.closest("section").querySelector('[role="status"]');
    status.textContent = "Сохраняем…";
    try {
      var archived = button.dataset.archived !== "true";
      var result = await sb.rpc("admin_crm_archive_user", { p_user_id: button.dataset.crmArchive, p_archived: archived });
      if (result.error) throw result.error;
      await render();
      msg(archived ? "Карточка перемещена в архив." : "Карточка возвращена в работу.");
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
        try { sessionStorage.setItem("lesichi-crm-deleted", "1"); } catch { /* Optional success notice. */ }
        location.replace("admin.html?tab=clients");
      } catch (error) {
        status.textContent = error?.code === "P0001" ? error.message : "Не удалось удалить аккаунт. Попробуй ещё раз.";
      } finally { submit.disabled = cancel.disabled = false; }
    };
    dialog.showModal();
  }

  function clientCard(client, availableLeads, timezone) {
    var profileId = esc(client.profile_id);
    var override = client.stage_override;
    var trial = client.trial_status ? [client.trial_title, client.trial_speaker, bookingLabels[client.trial_status]].filter(Boolean).join(" · ") : "—";
    var payment = client.payment_status ? [client.package_title, client.amount_byn + " BYN", paymentLabels[client.payment_status]].filter(Boolean).join(" · ") : "—";
    var stageOptions = Object.keys(clientStages).map(function (value) {
      return '<option value="' + value + '"' + (override === value ? " selected" : "") + '>' + clientStages[value] + '</option>';
    }).join("");
    var linkedLead = client.lead_id ? '<option selected value="' + esc(client.lead_id) + '">' + esc(client.lead_contact) + '</option>' : "";
    var leadDisabled = !client.lead_id && !availableLeads;
    var emptyLeadLabel = client.lead_id ? "Отвязать заявку" : (availableLeads ? "Выбрать заявку" : "Нет свободных заявок");
    var name = esc(client.full_name || client.email || "Без имени");
    var title = clientId ? name : '<a href="admin.html?client=' + esc(encodeURIComponent(client.profile_id)) + '">' + name + '</a>';
    var role = [client.is_admin && "Администратор", client.is_speaker && "Спикер"].filter(Boolean).join(" · ") || "Участник";
    return '<article class="card"><h2>' + title + '</h2>' +
      '<p class="muted">' + esc([client.email, client.telegram, client.username && ("@" + client.username),
        levelLabels[client.level] || client.level].filter(Boolean).join(" · ")) + '</p>' +
      '<p class="crm-user-labels">' + esc([role, clientStages[override || client.suggested_stage], client.archived_at && "В архиве"].filter(Boolean).join(" · ")) + '</p>' +
      (clientId ? crmUserActions(client) : '<a href="admin.html?client=' + esc(encodeURIComponent(client.profile_id)) + '">Управление аккаунтом</a>') +
      '<dl class="crm-facts"><div><dt>Дата заявки</dt><dd>' + esc(crmDate(client.lead_created_at)) + '</dd></div>' +
      (clientId ? '<div><dt>Регистрация</dt><dd>' + esc(crmDate(client.created_at)) + '</dd></div>' +
        '<div><dt>Часовой пояс</dt><dd>' + esc(timezone || "—") + '</dd></div>' : '') +
      '<div><dt>Последнее пробное</dt><dd>' + esc(trial) + '</dd></div>' +
      '<div><dt>Последний заказ</dt><dd>' + esc(payment) + '</dd></div></dl>' +
      '<form class="rowform crm-form" data-crm-profile="' + profileId + '">' +
      '<div><label for="lead-' + profileId + '">Заявка</label><select class="crm-select" id="lead-' + profileId + '" name="lead_id"' + (leadDisabled ? ' disabled' : '') + '>' +
      '<option value="">' + emptyLeadLabel + '</option>' + linkedLead + availableLeads + '</select></div>' +
      '<div><label for="stage-' + profileId + '">Этап</label><select class="crm-select" id="stage-' + profileId + '" name="stage">' +
      '<option value="">Авто · ' + esc(clientStages[client.suggested_stage]) + '</option>' + stageOptions + '</select></div>' +
      '<button class="btn primary" type="submit">Сохранить</button></form>' +
      '<details class="crm-details" data-crm-detail="' + profileId + '"' + (clientId ? ' open' : '') + '><summary>Карточка клиента</summary>' +
      (clientId ? customerEditor(client, timezone) : '') +
      '<section class="crm-support" data-community><h3>Профиль клуба</h3>' +
      '<p class="muted" role="status">Загружаем профиль клуба…</p><div class="session-form-actions"></div></section>' +
      '<section data-customer-stats><h3>Покупки и посещения</h3><p role="status" class="muted">Загружаем сводку…</p></section>' +
      '<div class="crm-details-body"><section data-history="packs"><h3>Пакеты и остаток занятий</h3></section>' +
      '<section data-history="payments"><h3>История оплат</h3></section>' +
      '<section data-history="bookings"><h3>Записи и посещения</h3></section></div>' +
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
    return '<form class="form-fields crm-customer" data-customer="' + esc(client.profile_id) + '">' +
      '<h3>Профиль клиента</h3><div class="crm-customer-fields">' +
      '<label>Имя<input name="full_name" maxlength="100" value="' + esc(client.full_name) + '"></label>' +
      '<label>Email<input type="email" value="' + esc(client.email) + '" readonly></label>' +
      '<label>Telegram<input name="telegram" maxlength="100" value="' + esc(client.telegram) + '"></label>' +
      '<label>Уровень<select name="level">' + levelOptions + '</select></label>' +
      '<label>Часовой пояс<input name="timezone" required value="' + esc(timezone || "Europe/Minsk") + '"></label></div>' +
      '<button type="submit" class="btn primary">Сохранить профиль</button></form>' +
      '<form class="rowform crm-gift" data-crm-gift="' + esc(client.profile_id) + '">' +
      '<label>Количество занятий<input type="number" name="quantity" min="1" value="1" required></label>' +
      '<button type="submit" class="btn">Начислить занятия</button></form>';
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
      var result = await sb.rpc("admin_update_customer", {
        p_user_id: form.dataset.customer,
        p_full_name: fields.full_name.value.trim(),
        p_telegram: fields.telegram.value.trim(),
        p_level: fields.level.value,
        p_timezone: fields.timezone.value.trim()
      });
      if (result.error?.message === "invalid profile") {
        msg("Проверь поля профиля. Укажи часовой пояс в формате Europe/Minsk.", true);
      } else done(result);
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

  function clientHistory(section, query, entry, emptyLabel, bind) {
    section.insertAdjacentHTML("beforeend", '<ul class="crm-history"></ul><p class="muted" role="status"></p>' +
      '<button class="btn ghost" type="button" hidden>Показать ещё</button>');
    var list = section.querySelector("ul");
    var status = section.querySelector('[role="status"]');
    var button = section.querySelector("button");
    var offset = 0;

    async function more() {
      button.disabled = true;
      status.textContent = "Загрузка…";
      try {
        var result = await query().order("created_at", { ascending: false }).order("id", { ascending: false })
          .range(offset, offset + historyPageSize);
        if (result.error) throw result.error;
        var rows = result.data.slice(0, historyPageSize);
        list.insertAdjacentHTML("beforeend", rows.map(entry).join(""));
        if (bind) Array.from(list.children).slice(offset).forEach(bind);
        offset += rows.length;
        status.textContent = offset ? "" : emptyLabel;
        button.textContent = "Показать ещё";
        button.hidden = result.data.length <= historyPageSize;
      } catch {
        status.textContent = "Не удалось загрузить данные.";
        button.textContent = "Повторить загрузку";
        button.hidden = false;
      } finally {
        button.disabled = false;
      }
    }
    button.onclick = more;
    more();
  }

  async function loadCustomerStats(section, uid) {
    try {
      var result = await sb.rpc("crm_customer_stats", { p_user_id: uid }).maybeSingle();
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
      section.querySelector('[role="status"]').outerHTML = '<dl class="crm-facts crm-totals">' + items.map(function (item) {
        return '<div><dt>' + item[0] + '</dt><dd>' + esc(item[1]) + '</dd></div>';
      }).join("") + '</dl>';
    } catch {
      section.querySelector('[role="status"]').textContent = "Не удалось загрузить сводку клиента.";
    }
  }

  function loadClientDetails(details) {
    var uid = details.dataset.crmDetail;
    var editable = Boolean(clientId);
    loadCustomerStats(details.querySelector("[data-customer-stats]"), uid);
    clientHistory(details.querySelector('[data-history="packs"]'),
      function () { return sb.from("user_packages").select("id,source,sessions_total,sessions_left,expires_at,packages(title)").eq("user_id", uid); },
      function (pack) {
        var title = { welcome: "Пробное занятие", admin: "Начислено администратором" }[pack.source];
        var controls = editable ? '<form class="rowform crm-credit" data-credit="' + esc(pack.id) +
          '"><label>Остаток<input type="number" name="balance" min="0" max="' + esc(pack.sessions_total) +
          '" value="' + esc(pack.sessions_left) + '" required></label><button type="submit" class="btn">Сохранить остаток</button></form>' : "";
        return historyEntry(title || pack.packages?.title || "Пакет", [
          "Остаток " + pack.sessions_left + " из " + pack.sessions_total,
          pack.expires_at ? "До " + crmDate(pack.expires_at) : ""
        ], controls);
      }, "Пакетов пока нет.", function (item) {
        var form = item.querySelector("form[data-credit]");
        if (form) form.onsubmit = saveCredit;
      });
    clientHistory(details.querySelector('[data-history="payments"]'),
      function () { return sb.from("payments").select("id,amount_byn,currency,status,sessions_count,created_at,paid_at,packages(title,sessions_count)").eq("user_id", uid); },
      function (payment) { return historyEntry(payment.packages?.title || "Пакет", [
        payment.amount_byn + " " + (payment.currency || "BYN"), paymentLabels[payment.status] || payment.status,
        "Занятий: " + (payment.sessions_count ?? payment.packages?.sessions_count ?? "—"),
        "Заказ " + crmDate(payment.created_at), payment.paid_at ? "Оплата " + crmDate(payment.paid_at) : ""
      ], editable ? historyStatus(payment.id, "Статус оплаты", paymentLabels, payment.status, "data-crm-payment") : ""); },
      "Заказов пока нет.", function (item) {
        var select = item.querySelector("[data-crm-payment]");
        if (select) bindStatus(select, function (status) {
          return sb.from("payments").update({ status: status }).eq("id", select.dataset.crmPayment).select("id").single();
        });
      });
    clientHistory(details.querySelector('[data-history="bookings"]'),
      function () { return sb.from("bookings").select("id,status,sessions(title,starts_at,speaker_name,status,room,level),user_packages(source)").eq("user_id", uid); },
      function (booking) {
        var session = booking.sessions;
        var canEdit = editable && session?.status !== "cancelled";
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
        });
      });
    loadClientSupport(details.querySelector('[data-history="support"]'), uid);
    loadClientFeedback(details.querySelector("form.crm-feedback"), uid);
  }

  async function saveCredit(event) {
    event.preventDefault();
    var form = event.currentTarget;
    var button = form.querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    try {
      var result = await sb.rpc("admin_update_customer_balance", {
        p_package_id: form.dataset.credit, p_sessions_left: Number(form.elements.balance.value)
      });
      if (result.error?.message === "invalid balance") msg("Этот остаток нельзя установить для выбранного пакета.", true);
      else done(result);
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
        msg("Эту заявку уже связали с другим аккаунтом. Обнови список.", true);
      } else {
        done(result);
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
      '<button class="btn primary" type="submit">' + (email ? "Изменить привязку" : "Выдать роль") + '</button>' +
      (email ? '<button class="btn" type="button" data-revoke-speaker>Снять роль</button>' : '') +
      '</fieldset><p class="muted" role="status"></p></form>';
  }

  async function saveSpeakerAccess(form, email) {
    var fieldset = form.querySelector("fieldset");
    if (fieldset.disabled) return;
    fieldset.disabled = true;
    var feedback = form.querySelector('[role="status"]');
    feedback.textContent = "Сохраняем доступ…";
    try {
      var res = await sb.rpc("admin_set_speaker_account", { p_speaker_id: form.dataset.speakerAccess, p_email: email });
      if (res.error) throw res.error;
      await render();
      msg(email === null ? "Роль спикера снята." : "Роль спикера выдана.");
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
    done(await sb.from("speakers").insert(speakerFields(e.target)));
  }

  async function saveSpeaker(f) {
    done(await sb.from("speakers").update(speakerFields(f)).eq("id", f.dataset.id));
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
      var [saved] = await Promise.all([
        sb.from("sessions").select("status").eq("id", form.dataset.session).maybeSingle(),
        render()
      ]);
      if (saved.data?.status === "draft") msg("Черновик сохранён. Для показа на сайте выбери «Опубликовать встречу».");
      else if (saved.data?.status === "open" || saved.data?.status === "full") msg("Встреча опубликована в расписании. На главной показываются три ближайшие встречи.");
      else msg("Встреча сохранена. Статус указан в карточке.");
    } catch (error) {
      feedback.textContent = error.message || "Не удалось сохранить встречу. Попробуй снова.";
    } finally {
      buttons.forEach(function (button) { button.disabled = false; });
    }
  }

  async function saveZoom(sessionId, url) {
    url = (url || "").trim();
    if (url && !/^https:\/\//i.test(url)) { msg("Ссылка должна начинаться с https://", true); return; }
    if (!url) done(await sb.from("session_links").delete().eq("session_id", sessionId));
    else done(await sb.from("session_links").upsert({ session_id: sessionId, zoom_url: url, updated_at: new Date().toISOString() }));
  }

  async function cancelSession(button) {
    if (!confirm("Отменить встречу? Участники получат занятия обратно, а записи останутся в истории.")) return;
    button.disabled = true;
    try {
      var res = await sb.rpc("admin_cancel_session", { p_id: button.dataset.cancel, p_revision: Number(button.dataset.revision) });
      if (res.error) throw res.error;
      await render();
      msg("Встреча отменена. Возвращено занятий: " + res.data);
    } catch (error) {
      msg(error.message || "Не удалось отменить встречу.", true);
      button.disabled = false;
    }
  }

  async function savePack(f) {
    var res = await sb.from("packages").update({
      title: f.title.value,
      price_byn: Number(f.price_byn.value),
      sessions_count: Number(f.sessions_count.value),
      is_active: f.is_active.checked
    }).eq("id", f.dataset.id);
    done(res);
  }

  async function remove(tableName, id) {
    if (!confirm("Удалить?")) return;
    done(await sb.from(tableName).delete().eq("id", id));
  }

  async function gift(event) {
    event.preventDefault();
    var form = event.currentTarget;
    var count = Number(form.elements.quantity.value);
    if (!Number.isInteger(count) || count < 1) return;
    var button = form.querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    if (Number(form.dataset.amount) !== count) {
      form.dataset.amount = count;
      form.dataset.requestId = crypto.randomUUID();
    }
    try {
      var pack = await sb.from("packages").select("id").eq("code", "single").maybeSingle();
      if (pack.error) throw pack.error;
      var result = await sb.from("user_packages").upsert({
        id: form.dataset.requestId,
        user_id: form.dataset.crmGift,
        package_id: pack.data?.id || null,
        sessions_total: count,
        sessions_left: count,
        source: "admin"
      }, { onConflict: "id", ignoreDuplicates: true });
      done(result);
    } catch {
      msg("Не удалось начислить занятия.", true);
    } finally {
      button.disabled = false;
    }
  }

  function done(res) {
    if (res && res.error) msg(res.error.message, true);
    else { msg("Сохранено"); render(); }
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

  async function boot() {
    if (!sb) { deny(); return; }
    var session = await sb.auth.getSession();
    var user = session.data && session.data.session && session.data.session.user;
    if (!user) {
      var target = clientId ? "admin.html?client=" + encodeURIComponent(clientId)
        : (startInCrm ? "admin.html?tab=clients" : (startInSpeakers ? "admin.html?tab=speakers" : "admin.html"));
      location.replace("cabinet.html?next=" + encodeURIComponent(target));
      return;
    }
    var admin = await sb.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
    if (admin.error) { msg("Сервис временно недоступен. Обнови страницу через несколько минут.", true); return; }
    if (!admin.data) { deny(); return; }
    sb.auth.onAuthStateChange(function (_, session) {
      if (session?.user.id !== user.id) location.reload();
    });
    document.getElementById("app").hidden = false;
    try {
      if (sessionStorage.getItem("lesichi-crm-deleted")) {
        sessionStorage.removeItem("lesichi-crm-deleted");
        msg("Аккаунт удалён.");
      }
    } catch { /* The list remains available without the notification. */ }
    window.LesichiSupportNotices?.start(sb, user.id);
    var box = document.getElementById("tabs");
    box.innerHTML = tabs.map(function (t) {
      return '<button type="button" data-tab="' + t[0] + '"' + (t[0] === current ? ' class="on"' : "") + ">" + t[1] + "</button>";
    }).join("");
    box.onclick = function (e) {
      var id = e.target.dataset && e.target.dataset.tab;
      if (!id) return;
      current = id;
      box.querySelectorAll("button").forEach(function (b) { b.className = b.dataset.tab === id ? "on" : ""; });
      render();
    };
    document.getElementById("lead-notice").onclick = function () {
      box.querySelector('[data-tab="leads"]').click();
    };
    refreshLeadNotice();
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) refreshLeadNotice();
    });
    setInterval(function () { if (!document.hidden) refreshLeadNotice(); }, 30000);
    render();
  }

  function deny() {
    document.querySelector("h1").hidden = true;
    document.getElementById("hint").hidden = true;
    document.getElementById("denied").hidden = false;
  }

  boot().catch(function () {
    msg("Сервис временно недоступен. Обнови страницу через несколько минут.", true);
  });
})();
