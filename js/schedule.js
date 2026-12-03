(function () {
  const defaultZone = "Europe/Minsk";

  function dateTimeFormat(zone, showSeconds = false) {
    const options = { timeZone: zone || defaultZone, year: "numeric", month: "short",
      day: "numeric", hour: "2-digit", minute: "2-digit" };
    if (showSeconds) options.second = "2-digit";
    try {
      return new Intl.DateTimeFormat("ru-RU", options);
    } catch {
      return new Intl.DateTimeFormat("ru-RU", { ...options, timeZone: defaultZone });
    }
  }

  function timeZoneLabel(formatter) {
    const tz = formatter.resolvedOptions().timeZone;
    return tz === defaultZone ? "Минск, UTC+3" : tz;
  }

  function dateRange(session, zone = defaultZone) {
    const formatter = dateTimeFormat(zone);
    const start = new Date(session.starts_at);
    const end = new Date(start.getTime() + session.duration_min * 60000);
    return formatter.formatRange(start, end) + " (" + timeZoneLabel(formatter) + ")";
  }

  function details(session, zone = defaultZone, { showSpeaker = true, showCapacity = true } = {}) {
    return [dateRange(session, zone), session.level || "Уровень уточняется",
      showSpeaker && (session.speaker_name || "Спикер уточняется"),
      session.room, showCapacity && ("Мест в группе: " + session.max_participants)].filter(Boolean).join(" · ");
  }

  function deadline(date, zone) {
    const formatter = dateTimeFormat(zone, date.getUTCSeconds() !== 0);
    return formatter.format(date) + " (" + timeZoneLabel(formatter) + ")";
  }

  window.LesichiSchedule = { dateRange, details, deadline };
})();
