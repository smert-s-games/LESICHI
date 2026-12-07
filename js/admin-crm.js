(function () {
  "use strict";

  function create({ sb, workspace, esc, keepScroll, crmDate, bookingLabels, paymentLabels, payments,
    bindStatus, done, msg, refresh, navigateAdmin }) {
    var clientPage = 0;
    var clientPageSize = 30;
    var crmFilterKey = "lesichi-crm-filter";
    var crmDefaults = { query: "", role: "", level: "", stage: "", state: "active" };
    var crmRoles = { member: "Участники", speaker: "Спикеры", admin: "Администраторы" };
    var crmStates = { active: "В работе", archived: "Архив", all: "Все пользователи" };
    var historyPageSize = 10;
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

    async function render(panel, id) {
      var page = clientPage;
      var results = await Promise.all([
        fetchCrmUsers(id, page),
        id ? sb.from("profiles").select("timezone").eq("id", id).maybeSingle() : null
      ]);
      var clients = results[0];
      if (clients.error) throw clients.error;

      panel.innerHTML = (id
        ? '<nav class="crm-direct-nav" aria-label="Клиенты"><a data-crm-link href="admin.html?tab=clients">Все клиенты CRM</a></nav>'
        : crmSearchForm()) +
        clients.data.slice(0, clientPageSize).map(function (client) {
          return id ? clientCard(client, results[1]?.data?.timezone) : clientListCard(client);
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
      panel.querySelectorAll("[data-crm-detail]").forEach(function (details) {
        loadClientDetails(details);
        whenDialogOpens(details.querySelector("[data-community]"), function () { loadCommunityControls(details); });
        details.querySelectorAll("[data-crm-open]").forEach(function (button) {
          var dialog = button.nextElementSibling;
          button.onclick = function () {
            dialog.querySelector("[data-crm-notice]").textContent = "";
            dialog.showModal();
            dialog.dispatchEvent(new Event("crm-open"));
          };
          dialog.querySelector("[data-crm-close]").onclick = function () { dialog.close(); };
        });
      });
      panel.querySelectorAll("[data-crm-archive]").forEach(function (button) {
        button.onclick = function () { archiveCrmUser(button); };
      });
      panel.querySelectorAll("[data-crm-delete]").forEach(function (button) {
        button.onclick = function () { openCrmDelete(button); };
      });
      panel.querySelectorAll("[data-client-page]").forEach(function (button) {
        button.onclick = function () {
          if (document.getElementById("panel").hasAttribute("aria-busy")) return;
          clientPage += Number(button.dataset.clientPage);
          refresh(true);
        };
      });
    }

    function applyCrmFilters(filters) {
      crmFilters = filters;
      clientPage = 0;
      try { sessionStorage.setItem(crmFilterKey, JSON.stringify(filters)); } catch { /* Search also works without storage. */ }
      refresh(true);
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
      return '<div><dt>Регистрация</dt><dd>' + esc(crmDate(client.created_at)) + '</dd></div>' +
        '<div><dt>Часовой пояс</dt><dd data-crm-timezone>' + esc(timezone || "—") + '</dd></div>' +
        '<div><dt>Последнее пробное</dt><dd>' + esc(trial) + '</dd></div>' +
        '<div><dt>Последний заказ</dt><dd>' + esc(payment) + '</dd></div>';
    }

    function clientStageFields(client) {
      var profileId = esc(client.profile_id);
      var override = client.stage_override;
      var stageOptions = Object.keys(clientStages).map(function (value) {
        return '<option value="' + value + '"' + (override === value ? " selected" : "") + '>' + clientStages[value] + '</option>';
      }).join("");
      return '<div><label for="stage-' + profileId + '">Этап</label><select class="crm-select" id="stage-' + profileId + '" name="stage">' +
        '<option value="">Авто · ' + esc(clientStages[client.suggested_stage]) + '</option>' + stageOptions + '</select></div>' +
        '<button class="btn primary" type="submit">Сохранить</button>';
    }

    function clientCard(client, timezone) {
      var profileId = esc(client.profile_id);
      return '<article class="card" data-client-card="' + profileId + '">' +
        '<header data-crm-heading>' + clientHeading(client) + '</header>' +
        crmUserActions(client) +
        '<dl class="crm-facts" data-crm-facts>' + clientFacts(client, timezone) + '</dl>' +
        '<form class="rowform crm-form" data-crm-profile="' + profileId + '">' + clientStageFields(client) + '</form>' +
        '<div class="crm-details" data-crm-detail="' + profileId + '">' +
        '<section data-customer-stats><h3>Покупки и посещения</h3><p role="status" class="muted">Загружаем сводку…</p></section>' +
        '<div class="crm-section-buttons">' + crmSection("Профиль клиента", customerEditor(client, timezone)) +
        crmSection("Профиль клуба", '<section data-community><p class="muted" role="status">Загружаем профиль клуба…</p><div class="session-form-actions"></div></section>') +
        crmSection("Пакеты и начисления", giftForm(profileId) + '<section data-history="packs"></section>') +
        crmSection("История оплат", '<section data-history="payments"></section>') +
        crmSection("Записи и посещения", '<section data-history="bookings"></section>') +
        crmSection("Журнал баланса", '<section data-history="balance"></section>') +
        crmSection("Журнал ролей", '<section data-history="roles"></section>') +
        crmSection("Обращения в поддержку", '<section data-history="support"></section>') +
        crmSection("Обратная связь", '<form class="crm-feedback"><label for="feedback-' + profileId + '">Заметка о клиенте</label>' +
        '<textarea id="feedback-' + profileId + '" name="feedback" rows="4" maxlength="4000" disabled></textarea>' +
        '<p class="muted" role="status"></p><button type="submit" class="btn" disabled>Сохранить обратную связь</button></form>') +
        '</div></div></article>';
    }

    function crmSection(title, body) {
      return '<button class="admin-link-button" type="button" aria-haspopup="dialog" data-crm-open>' + esc(title) + '</button>' +
        '<dialog class="crm-dialog" aria-label="' + esc(title) + '"><header class="crm-dialog-header"><h3>' + esc(title) + '</h3>' +
        '<button class="admin-link-button" type="button" data-crm-close autofocus>Закрыть</button></header>' +
        '<div class="crm-dialog-body"><p class="admin-message" role="status" data-crm-notice></p>' + body + '</div></dialog>';
    }

    function whenDialogOpens(section, load) {
      section.closest("dialog").addEventListener("crm-open", load, { once: true });
    }

    function customerEditor(client, timezone) {
      var levelOptions = Object.keys(levelLabels).map(function (level) {
        return '<option value="' + level + '"' + (client.level === level ? " selected" : "") + '>' + levelLabels[level] + '</option>';
      }).join("");
      return '<form class="form-fields crm-customer" data-customer="' + esc(client.profile_id) + '" data-timezone="' + esc(timezone || "Europe/Minsk") + '">' +
        '<div class="crm-customer-fields">' +
        '<label>Имя<input name="full_name" maxlength="100" value="' + esc(client.full_name) + '"></label>' +
        '<label>Email<input type="email" value="' + esc(client.email) + '" readonly></label>' +
        '<label>Telegram<input name="telegram" maxlength="100" value="' + esc(client.telegram) + '"></label>' +
        '<label>Уровень<select name="level">' + levelOptions + '</select></label>' +
        '<label>Часовой пояс<select name="timezone" aria-label="Часовой пояс" required></select></label></div>' +
        '<button type="submit" class="btn primary">Сохранить профиль</button></form>';
    }

    function giftForm(profileId) {
      return '<form class="rowform crm-gift" data-crm-gift="' + profileId + '">' +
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

    async function refreshClient(card, histories) {
      var id = card.dataset.clientCard;
      var stageForm = card.querySelector("form[data-crm-profile]");
      var version = (card.overviewVersion || 0) + 1;
      card.overviewVersion = version;
      var [overview] = await Promise.all([
        fetchCrmUsers(id),
        histories?.length ? loadCustomerStats(card.querySelector("[data-customer-stats]"), id) : null,
        ...(histories || []).map(function (name) {
          return card.querySelector('[data-history="' + name + '"]').refreshHistory?.();
        })
      ]);
      if (!card.isConnected) return;
      var client = overview.data?.[0];
      if (!client || overview.error) {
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
      });
    }

    function loadClientDetails(details) {
      function deferHistory(section, ...args) {
        whenDialogOpens(section, function () { clientHistory(section, ...args); });
      }
      var uid = details.dataset.crmDetail;
      loadCustomerStats(details.querySelector("[data-customer-stats]"), uid);
      deferHistory(details.querySelector('[data-history="packs"]'),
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
          ], '<details class="crm-credit-editor"><summary>Изменить остаток</summary>' + controls + '</details>');
        }, "Пакетов пока нет.", function (item) {
          var form = item.querySelector("form[data-credit]");
          if (form) form.onsubmit = saveCredit;
        });
      deferHistory(details.querySelector('[data-history="balance"]'),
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
      deferHistory(details.querySelector('[data-history="roles"]'),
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
      deferHistory(details.querySelector('[data-history="payments"]'),
        function () { return sb.from("payments").select("id,amount_byn,currency,status,sessions_count,created_at,paid_at,packages(title,sessions_count)").eq("user_id", uid); },
        function (payment) { return historyEntry(payment.packages?.title || "Пакет", [
          payment.amount_byn + " " + (payment.currency || "BYN"), paymentLabels[payment.status] || payment.status,
          "Занятий: " + (payment.sessions_count ?? payment.packages?.sessions_count ?? "—"),
          "Заказ " + crmDate(payment.created_at), payment.paid_at ? "Оплата " + crmDate(payment.paid_at) : ""
        ], payments.paymentStatusControl(payment)); },
        "Заказов пока нет.", function (item) {
          payments.bindPaymentStatus(item.querySelector("[data-payment-status]"), ["packs", "payments"]);
        });
      deferHistory(details.querySelector('[data-history="bookings"]'),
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
      var support = details.querySelector('[data-history="support"]');
      whenDialogOpens(support, function () { loadClientSupport(support, uid); });
      var feedback = details.querySelector("form.crm-feedback");
      whenDialogOpens(feedback, function () { loadClientFeedback(feedback, uid); });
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
        section.insertAdjacentHTML("beforeend", '<p>Не удалось открыть историю. <a data-admin-link href="admin.html?tab=support">Все обращения</a></p>');
        return;
      }
      clientHistory(section,
        function () { return sb.from("support_threads").select("id,subject,category,status,created_at,waiting_for_support").eq("profile_id", uid); },
        function (row) {
          return '<li><details data-support-thread="' + esc(row.id) + '"><summary>' + esc(row.subject) +
            ' <span class="support-state' + (row.status === "closed" ? ' support-state--closed' : '') + '">' +
            esc(support.threadLabel(row)) + '</span></summary>' +
            '<p class="muted">' + esc([support.categoryLabel(row.category), crmDate(row.created_at)].join(" · ")) + '</p>' +
            '<p><a data-admin-link href="' + esc(workspace.href("support", { thread: row.id })) + '">Открыть диалог</a></p><div data-chat-history></div></details></li>';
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
          stage: form.elements.stage.value || null
        }, { onConflict: "profile_id" });
        await done(result, form);
      } catch (error) {
        msg("Изменения не сохранились. Попробуй ещё раз.", true);
      } finally {
        button.disabled = false;
      }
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

    return { render, refreshClient };
  }

  window.LesichiAdminCrm = { create };
})();
