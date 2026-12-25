(function () {
  var cfg = window.LESICHI_SUPABASE || {};
  var sb = cfg.url && window.supabase ? window.supabase.createClient(cfg.url, cfg.anonKey) : null;
  var workspace = window.LesichiAdminWorkspace;
  var meetings = window.LesichiAdminSchedule.create({ sb, workspace, esc, refresh: render, done, msg });
  var route = workspace.route(location.href);
  var current = route.tab;
  var renderVersion = 0;
  var supportView;
  var clientListScroll = 0;
  var bookingLabels = { booked: "Записан", attended: "Посетил", no_show: "Не пришёл", cancelled: "Запись отменена" };
  var payments = window.LesichiAdminPayments.create({ sb, workspace, esc, crmDate, done, msg });
  var crm = window.LesichiAdminCrm.create({
    sb, workspace, esc, keepScroll, crmDate, bookingLabels,
    paymentLabels: window.LesichiAdminPayments.labels,
    payments, bindStatus, done, msg, refresh: render, navigateAdmin
  });

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function crmDate(value) {
    return value ? new Date(value).toLocaleDateString("ru-RU", { timeZone: "Europe/Minsk" }) : "—";
  }

  function msg(text, bad) {
    var el = document.querySelector(".crm-dialog[open] [data-crm-notice]") || document.getElementById("hint");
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
    supportView?.abort();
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
      if (current === "support") {
        supportView = new AbortController();
        window.LesichiSupportPanel.mount(target, sb, {
          params: new URL(workspace.destination(route), location.href).searchParams,
          admin: true, signal: supportView.signal
        });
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
    if (current === "clients" && !route.clientId) clientListScroll = window.scrollY;
    route = next;
    current = next.tab;
    if (push && new URL(url, location.href).href !== location.href) history.pushState(null, "", url);
    setAdminMenu(false);
    if (!sameView) msg("");
    showView();
    if (await render(sameView) && !sameView) {
      var top = current === "clients" && !route.clientId ? clientListScroll : 0;
      window.scrollTo({ top: top, behavior: "instant" });
      if (!meetings.focusMeeting(route)) document.getElementById("admin-title").focus({ preventScroll: true });
    }
  }

  async function renderTab(panel, tab) {
    if (tab === "overview") {
      await workspace.overview(panel, sb, esc);
    } else if (tab === "sessions") {
      await meetings.render(panel, route);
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
      await window.LesichiAdminPromos.render(panel, sb, esc, async code => {
        if (await render(true)) msg("Промокод " + code + " сохранён.");
      });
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
    } else if (tab === "support") {
      panel.append(document.getElementById("admin-support-template").content.cloneNode(true));
    } else if (tab === "clients") {
      await crm.render(panel, route.clientId);
    } else if (tab === "funnel") {
      renderFunnel(panel);
    } else if (tab === "margin") {
      await renderMargin(panel, route.sessionId);
    } else if (tab === "payments") {
      await payments.render(panel, route.status === "pending");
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
      '<p class="muted" role="status"></p><div data-profile-conversion></div><div data-funnel-summary></div><div class="funnel-by-source"></div>' +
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

    const profileStats = panel.querySelector("[data-profile-conversion]");
    async function loadProfiles(request, days) {
      profileStats.textContent = "Проверяем новые профили…";
      try {
        const { data, error } = await sb.rpc("admin_profile_conversion", { p_days: days });
        if (request !== version) return;
        if (error || !data) throw new Error();
        const metric = (label, value) => '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>';
        const share = (n, base) => base ? format.format(asPercent(n, base)) + "%" : "—";
        profileStats.innerHTML = '<h3>Новые профили за период</h3>' +
          '<p class="muted">По дате создания профиля, без администраторов. Учитываются заказы на положительную сумму. Проценты рассчитаны от всех новых профилей.</p>' +
          '<dl class="crm-facts">' + metric("Создано", format.format(data.profiles)) +
          metric("Оформили заказ", format.format(data.ordered) + " · " + share(data.ordered, data.profiles)) +
          metric("Оплатили", format.format(data.paid) + " · " + share(data.paid, data.profiles)) +
          metric("Пока без заказа", format.format(data.profiles - data.ordered)) + '</dl>';
        if (data.entries?.length) {
          const names = { home: "Главная", about: "О клубе", schedule: "Расписание", speakers: "Спикеры",
            quiz: "Тест уровня", blog: "Блог", word: "Статья «Забыл слово»", order: "Оформление", policy: "Политика" };
          profileStats.insertAdjacentHTML("beforeend", '<h3>Откуда пришли новые клиенты</h3>' +
            '<p class="muted">Первая страница во вкладке за 30 минут до регистрации. Гости без профиля сюда не входят. Для старых профилей страница может быть неизвестна.</p>' +
            '<div class="funnel-table"><table><thead><tr><th scope="col">Страница</th><th scope="col">Регистрации</th>' +
            '<th scope="col">Заказали</th><th scope="col">Оплатили</th><th scope="col">Доля оплат</th></tr></thead><tbody>' +
            data.entries.map(row => '<tr><th scope="row">' + esc(names[row.page] || "Нет данных") + '</th><td>' +
              format.format(row.profiles) + '</td><td>' + format.format(row.ordered) + '</td><td>' +
              format.format(row.paid) + '</td><td>' + share(row.paid, row.profiles) + '</td></tr>').join("") +
            '</tbody></table></div>');
        }
      } catch {
        if (request === version) profileStats.textContent = "Не удалось загрузить данные новых профилей.";
      }
    }

    async function load() {
      const request = ++version;
      loadProfiles(request, Number(period.value));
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
      summary.innerHTML = '<h3>Клиенты по дате первого заказа</h3><ol class="funnel-steps">' + steps.map(([key, label], index) => {
        const previous = index && Number(totals[steps[index - 1][0]]);
        const transition = previous ? '<small>От предыдущего этапа · ' + format.format(asPercent(totals[key], previous)) + '%</small>' : '';
        const percent = asPercent(totals[key], ordered);
        return '<li><span>' + label + '</span><strong>' + format.format(totals[key]) +
          ' · ' + format.format(percent) + '%</strong><progress aria-label="' + label +
          '" max="100" value="' + percent + '"></progress>' + transition + '</li>';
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

  function table(rows, cols, extra) {
    rows = rows || [];
    return "<div class='card'><table><tr>" + cols.map(function (c) { return "<th>" + c + "</th>"; }).join("") + "<th></th></tr>" +
      rows.map(function (r) {
        return "<tr>" + cols.map(function (c) { return "<td>" + esc(c === "starts_at" ? new Date(r[c]).toLocaleString("ru-RU") : r[c]) + "</td>"; }).join("") +
          "<td>" + extra(r) + "</td></tr>";
      }).join("") + "</table></div>";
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

  async function done(result, source, histories) {
    if (!source.isConnected) return;
    if (result?.error) { msg(result.error.message, true); return; }
    msg("Сохранено");
    var client = source.closest("[data-client-card]");
    if (!client) { await render(true); return; }
    try { await crm.refreshClient(client, histories); }
    catch { if (client.isConnected) msg("Сохранено, но не удалось обновить сводку клиента.", true); }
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
    window.addEventListener("popstate", function () { navigateAdmin(location.href, false); });
    if (await render()) meetings.focusMeeting(route);
  }

  function deny() {
    document.getElementById("denied").hidden = false;
  }

  boot().catch(function () {
    msg("Сервис временно недоступен. Обнови страницу через несколько минут.", true);
  });
})();
