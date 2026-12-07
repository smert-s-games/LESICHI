(function () {
  "use strict";

  function when(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d)) return "";
    var p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }

  function focusMeeting(route) {
    if (route.tab !== "sessions") return false;
    var card = route.create ? document.querySelector('[data-session-editor="new"] summary') :
      route.sessionId ? document.getElementById("meeting-" + route.sessionId) : null;
    if (!card) return false;
    card.scrollIntoView({ block: "start" });
    card.focus({ preventScroll: true });
    return true;
  }

  function create({ sb, workspace, esc, refresh, done, msg }) {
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
          refresh(true)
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
        if (button.isConnected && await refresh(true)) msg("Встреча отменена. Возвращено занятий: " + res.data);
      } catch (error) {
        msg(error.message || "Не удалось отменить встречу.", true);
        button.disabled = false;
      }
    }

    async function render(panel, view) {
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
    }

    return { render, focusMeeting };
  }

  window.LesichiAdminSchedule = { create };
})();
