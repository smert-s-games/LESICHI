(function () {
  const defaultZone = "Europe/Minsk";

  function details(session, zone = defaultZone) {
    let formatter;
    const options = { timeZone: zone || defaultZone, year: "numeric", month: "short",
      day: "numeric", hour: "2-digit", minute: "2-digit" };
    try {
      formatter = new Intl.DateTimeFormat("ru-RU", options);
    } catch {
      formatter = new Intl.DateTimeFormat("ru-RU", { ...options, timeZone: defaultZone });
    }
    const tz = formatter.resolvedOptions().timeZone;
    const start = new Date(session.starts_at);
    const end = new Date(start.getTime() + session.duration_min * 60000);
    const time = formatter.formatRange(start, end) + " (" + (tz === defaultZone ? "Минск, UTC+3" : tz) + ")";
    return [time, session.level || "Уровень уточняется", session.speaker_name || "Спикер уточняется",
      session.room, "Мест в группе: " + session.max_participants].filter(Boolean).join(" · ");
  }

  window.LesichiSchedule = { details };
})();
