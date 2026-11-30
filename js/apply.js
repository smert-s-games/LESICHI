(function () {
  const form = document.getElementById("lead-form");
  const fields = form.elements;
  const group = fields.session;
  const fieldset = form.querySelector("fieldset");
  const status = document.getElementById("lead-status");
  const groupHint = document.getElementById("lead-group-hint");
  const params = new URLSearchParams(location.search);
  const source = params.get("from") === "schedule" ? "schedule" : "site";
  const storageKey = "lesichi-lead-draft-" + source;
  let draft;
  try {
    draft = JSON.parse(sessionStorage.getItem(storageKey));
  } catch { /* The form also works when browser storage is unavailable. */ }

  function setContactField() {
    const email = fields.channel.value === "email";
    document.getElementById("lead-contact-label").textContent = email ? "Email" : "Имя пользователя в Telegram";
    fields.contact.type = email ? "email" : "text";
    fields.contact.autocomplete = email ? "email" : "off";
    fields.contact.placeholder = email ? "" : "@username";
    if (email) fields.contact.removeAttribute("pattern");
    else fields.contact.pattern = "@?[a-zA-Z0-9_]{3,32}";
  }

  if (draft?.payload) {
    fields.lead_name.value = draft.payload.p_name;
    fields.channel.value = draft.payload.p_contact_channel;
    fields.level.value = draft.payload.p_level;
  } else {
    const suggestedLevel = params.get("level");
    if (["beginner", "intermediate", "advanced"].includes(suggestedLevel)) fields.level.value = suggestedLevel;
  }
  setContactField();
  if (draft?.payload) fields.contact.value = draft.payload.p_contact;
  fields.channel.addEventListener("change", setContactField);
  const previousGroup = draft?.payload?.p_session_id;
  if (previousGroup) group.add(new Option("Ранее выбранная встреча", previousGroup, false, true));

  async function loadGroups() {
    group.disabled = true;
    groupHint.textContent = "Загружаем ближайшие встречи…";
    try {
      const meetings = await LesichiPublicData.read("sessions_with_seats", {
        select: "id,title,room,speaker_name,level,starts_at,duration_min,max_participants,seats_left,status",
        status: "in.(open,full)",
        starts_at: "gt." + new Date().toISOString(),
        order: "starts_at.asc,id.asc",
        limit: 100
      });
      for (const meeting of meetings) {
        const availability = meeting.seats_left > 0 ? "" : " · Мест нет";
        const option = new Option(meeting.title + " · " + LesichiSchedule.details(meeting) + availability, meeting.id);
        if (meeting.id === previousGroup) group.options[1].replaceWith(option);
        else group.add(option);
      }
      const selected = draft?.payload?.p_session_id || params.get("session");
      if (meetings.some(meeting => meeting.id === selected)) group.value = selected;
      groupHint.textContent = meetings.length ? "" : "Оставь заявку, и мы поможем подобрать встречу.";
    } catch {
      groupHint.textContent = "Расписание временно недоступно. Можно оставить заявку для подбора группы.";
    } finally {
      group.disabled = false;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (fieldset.disabled) return;
    const payload = {
      p_name: fields.lead_name.value.trim(),
      p_contact_channel: fields.channel.value,
      p_contact: fields.contact.value.trim(),
      p_level: fields.level.value,
      p_session_id: group.value || null,
      p_source: source
    };
    if (!payload.p_name) {
      status.textContent = "Укажи имя.";
      fields.lead_name.focus();
      return;
    }
    if (!draft || JSON.stringify(payload) !== JSON.stringify(draft.payload)) {
      draft = { id: crypto.randomUUID(), payload };
    }
    try { sessionStorage.setItem(storageKey, JSON.stringify(draft)); } catch { /* Retry works in this tab without storage. */ }
    const submit = document.getElementById("lead-submit");
    fieldset.disabled = true;
    submit.textContent = "Отправляем…";
    status.textContent = "";
    try {
      await LesichiPublicData.submitLead({ p_id: draft.id, ...payload });
      try { sessionStorage.removeItem(storageKey); } catch { /* Nothing to clear. */ }
      form.hidden = true;
      const done = document.getElementById("lead-done");
      done.hidden = false;
      done.querySelector("h2").focus();
    } catch (error) {
      if (error.message === "meeting unavailable") {
        group.selectedOptions[0]?.remove();
        group.value = "";
        status.textContent = "Выбранная встреча уже недоступна. Выбери другую или оставь заявку для подбора группы.";
      } else if (error.message === "invalid lead") {
        status.textContent = "Проверь имя и контакт, затем попробуй ещё раз.";
      } else {
        status.textContent = "Не удалось отправить заявку. Попробуй ещё раз.";
      }
    } finally {
      fieldset.disabled = false;
      submit.textContent = "Отправить заявку";
    }
  });

  loadGroups();
})();
