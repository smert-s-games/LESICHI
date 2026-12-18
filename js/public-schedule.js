(function () {
  "use strict";

  const list = document.getElementById("meet-list");
  const level = document.getElementById("meet-level");
  const template = document.getElementById("meet-empty");
  const fullSchedule = document.getElementById("meet-full-schedule");
  const levels = [...level.options].map(option => option.value).filter(Boolean);
  const speaker = document.getElementById("meet-speaker");
  const params = new URLSearchParams(location.search);
  const desiredSpeaker = (params.get("speaker") || "").toLowerCase();
  let desiredLevel = params.get("level") || "";
  let meetings = [];
  let phase = "idle";

  function levelCodes(label) {
    if (/^(все уровни|любой уровень|для всех|без ограничений)$/i.test(label)) return new Set(levels);
    const letters = { "А": "A", "В": "B", "С": "C" };
    const normalized = label.toUpperCase().replace(/[АВС]/g, char => letters[char]);
    const codes = new Set(normalized.match(/(?<![A-Z0-9])[ABC][12](?![A-Z0-9])/g) || []);
    for (const range of normalized.matchAll(/(?<![A-Z0-9])([ABC][12])\s*(?:[-–—]|ДО)\s*([ABC]?[12])(?![A-Z0-9])/g)) {
      const first = levels.indexOf(range[1]);
      const last = levels.indexOf(range[2].length === 1 ? range[1][0] + range[2] : range[2]);
      levels.slice(Math.min(first, last), Math.max(first, last) + 1).forEach(code => codes.add(code));
    }
    const minimum = normalized.trim().match(/^([ABC][12])\s*\+$/);
    if (minimum) levels.slice(levels.indexOf(minimum[1])).forEach(code => codes.add(code));
    return codes;
  }

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value) node.textContent = value;
    return node;
  }

  function card(meeting) {
    const article = element("article", "meeting-card");
    const header = element("div", "meeting-card-header");
    const date = element("time", "meeting-date", LesichiSchedule.dateRange(meeting));
    date.dateTime = meeting.starts_at;
    header.append(element("span", "meeting-level", meeting.level || "Уровень уточняется"), date);
    const title = element("h3", "", meeting.title);
    const meta = element("p", "meeting-meta",
      [meeting.speaker_name || "Спикер уточняется", meeting.room].filter(Boolean).join(" · "));
    const footer = element("div", "meeting-card-footer");
    if (meeting.status === "open" && meeting.seats_left > 0) {
      const count = meeting.max_participants ? meeting.seats_left + " из " + meeting.max_participants : meeting.seats_left;
      const seats = element("span", "meeting-seats", "Свободно " + count);
      const booking = element("a", "btn", "Записаться");
      booking.href = "profile.html?session=" + encodeURIComponent(meeting.id) + "#meetings";
      booking.setAttribute("aria-label", "Записаться на встречу «" + meeting.title + "»");
      footer.append(seats, booking);
    } else {
      footer.append(element("span", "meeting-seats meeting-seats--full", "Мест нет"));
    }
    article.append(header, title, meta, footer);
    return article;
  }

  function updateFullSchedule() {
    if (!fullSchedule) return;
    fullSchedule.href = "schedule.html" + (level.value
      ? "?" + new URLSearchParams({ level: level.value }) + "#schedule-matches" : "");
  }

  function emptyState() {
    const state = template.content.cloneNode(true);
    if (level.value || speaker?.value) {
      state.querySelector("h3").textContent = speaker?.value
        ? "У выбранного спикера пока нет встреч" + (level.value ? " для уровня " + level.value : "")
        : "Для уровня " + level.value + " пока нет встреч";
      const reset = state.querySelector("button");
      reset.hidden = false;
      reset.onclick = () => {
        level.value = desiredLevel = "";
        if (speaker) speaker.value = "";
        saveFilters();
        render();
        level.focus();
      };
    }
    return state;
  }

  function render() {
    updateFullSchedule();
    if (phase === "error") {
      const status = element("div", "meeting-message", "Не удалось загрузить расписание.");
      const retry = element("button", "btn ghost", "Повторить загрузку");
      retry.type = "button";
      retry.onclick = () => {
        retry.disabled = true;
        load();
      };
      status.append(retry);
      list.replaceChildren(status);
      return;
    }
    if (phase !== "ready") return;
    const selected = level.value;
    const visible = meetings.filter(meeting =>
      (!speaker?.value || meeting.speaker_id === speaker.value) &&
      (!selected || meeting.level === selected || meeting.codes.has(selected)));
    const limit = Number(list.dataset.limit) || visible.length;
    list.replaceChildren(...(visible.length ? visible.slice(0, limit).map(card) : [emptyState()]));
  }

  async function load() {
    phase = "loading";
    list.setAttribute("aria-busy", "true");
    render();
    try {
      const since = new Date().toISOString();
      const pageSize = 200;
      const rows = [];
      let page;
      do {
        page = await LesichiPublicData.read("sessions_with_seats", {
          select: "id,title,room,speaker_name,speaker_id,level,starts_at,duration_min,max_participants,seats_left,status",
          status: "in.(open,full)",
          starts_at: "gte." + since,
          order: "starts_at.asc,id.asc",
          offset: rows.length,
          limit: pageSize
        });
        rows.push(...page);
      } while (page.length === pageSize);
      meetings = rows.map(row => {
        const label = (row.level || "").trim();
        return { ...row, level: label, codes: levelCodes(label) };
      });
      const additional = new Set(meetings.filter(row => row.level && !row.codes.size).map(row => row.level));
      level.replaceChildren(new Option("Все уровни", ""), ...levels.map(code => new Option(code, code)),
        ...[...additional].sort((a, b) => a.localeCompare(b, "ru")).map(label => new Option(label, label)));
      level.value = [...level.options].some(option => option.value === desiredLevel) ? desiredLevel : "";
      if (speaker) {
        const people = new Map();
        for (const row of meetings) {
          if (row.speaker_id) people.set(row.speaker_id, row.speaker_name || "Спикер уточняется");
        }
        if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(desiredSpeaker) && !people.has(desiredSpeaker)) {
          people.set(desiredSpeaker, "Спикер из профиля");
        }
        speaker.replaceChildren(new Option("Все спикеры", ""),
          ...Array.from(people, ([id, name]) => new Option(name, id)));
        speaker.value = people.has(desiredSpeaker) ? desiredSpeaker : "";
        speaker.disabled = !people.size;
      }
      phase = "ready";
      if (document.getElementById("schedule-matches")) {
        try { localStorage.setItem("lesichi.scheduleViewed", "1"); }
        catch { /* The schedule remains available when browser storage is blocked. */ }
      }
    } catch {
      phase = "error";
    } finally {
      list.removeAttribute("aria-busy");
    }
    render();
  }

  function saveFilters() {
    if (!speaker || phase !== "ready") return;
    const url = new URL(location.href);
    for (const [key, value] of [["level", level.value], ["speaker", speaker.value]]) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    try { history.replaceState(history.state, "", url); } catch { /* Filtering also works without history. */ }
  }

  speaker?.addEventListener("change", () => {
    saveFilters();
    render();
  });
  if (levels.includes(desiredLevel)) level.value = desiredLevel;
  level.addEventListener("change", () => {
    desiredLevel = level.value;
    saveFilters();
    if (phase === "ready") render();
    else updateFullSchedule();
  });
  load();
})();
