(function () {
  const list = document.getElementById("meet-list");
  const level = document.getElementById("meet-level");
  const retry = document.getElementById("meet-retry");
  const config = window.LESICHI_SUPABASE || {};
  const client = config.url && window.supabase && window.supabase.createClient(config.url, config.anonKey);
  let meetings = [];

  function card(meeting) {
    const article = document.createElement("article");
    article.className = "card event visible";
    const info = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = meeting.title;
    const meta = document.createElement("p");
    meta.className = "muted event-meta";
    meta.textContent = LesichiSchedule.details(meeting);
    info.append(title, meta);
    article.append(info);
    if (meeting.status === "open" && meeting.seats_left > 0) {
      meta.append(" · Свободно: " + meeting.seats_left);
      const booking = document.createElement("a");
      booking.className = "btn";
      booking.href = "cabinet.html?session=" + encodeURIComponent(meeting.id);
      booking.textContent = "Записаться";
      article.append(booking);
    } else {
      const full = document.createElement("strong");
      full.textContent = "Мест нет";
      article.append(full);
    }
    return article;
  }

  function render() {
    let visible = meetings.filter(s => !level.value || s.level === level.value);
    if (list.dataset.limit) visible = visible.slice(0, Number(list.dataset.limit));
    list.replaceChildren(...visible.map(card));
    if (!visible.length) {
      const empty = document.createElement("p");
      empty.textContent = "Подходящих встреч пока нет. ";
      const contact = document.createElement("a");
      contact.href = "index.html#contacts";
      contact.textContent = "Узнать о следующих встречах";
      empty.append(contact);
      list.append(empty);
    }
  }

  async function load() {
    list.textContent = "Загружаем расписание…";
    retry.hidden = true;
    level.disabled = true;
    try {
      if (!client) throw Error("unavailable");
      const since = new Date().toISOString();
      const pageSize = 200;
      meetings = [];
      let page;
      do {
        const result = await client.from("sessions_with_seats")
          .select("id,title,room,speaker_name,level,starts_at,duration_min,max_participants,seats_left,status")
          .in("status", ["open", "full"]).gte("starts_at", since)
          .order("starts_at").order("id").range(meetings.length, meetings.length + pageSize - 1);
        if (result.error) throw result.error;
        page = result.data;
        meetings.push(...page);
      } while (page.length === pageSize);
      level.replaceChildren(new Option("Все уровни", ""));
      Array.from(new Set(meetings.map(s => s.level).filter(Boolean))).sort()
        .forEach(value => level.add(new Option(value, value)));
      level.disabled = level.options.length === 1;
      render();
    } catch {
      list.textContent = "Не удалось загрузить расписание.";
      retry.hidden = false;
    }
  }

  level.addEventListener("change", render);
  retry.addEventListener("click", () => client ? load() : location.reload());
  load();
})();
