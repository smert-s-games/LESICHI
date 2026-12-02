(function () {
  "use strict";

  const groups = { profile: "Профиль", meetings: "Встречи", community: "Общение" };
  const filters = { all: "Все", progress: "В процессе", new: "Ещё не начаты", earned: "Получены" };

  function badgeState(badge) {
    if (badge.earned) return "earned";
    return badge.current > 0 ? "progress" : "new";
  }

  function tile(badge, own, tag = "li") {
    const item = document.createElement(tag);
    item.className = "achievement-tile";
    item.dataset.state = badgeState(badge);
    item.dataset.badge = badge.code;

    const top = document.createElement("div");
    top.className = "achievement-tile-top";
    const icon = document.createElement("img");
    icon.className = "achievement-icon";
    icon.src = "image/achievements/" + encodeURIComponent(badge.code) + ".webp";
    icon.addEventListener("error", () => {
      icon.src = "image/icons/" + encodeURIComponent(badge.icon) + ".webp";
    }, { once: true });
    icon.alt = "";
    icon.width = icon.height = 56;
    icon.loading = "lazy";
    const title = document.createElement("strong");
    title.className = "achievement-name";
    title.textContent = badge.title;
    top.append(icon, title);

    const criterion = document.createElement("p");
    criterion.className = "achievement-goal";
    criterion.textContent = badge.goal;
    const status = document.createElement("p");
    status.className = "achievement-status";
    status.textContent = badge.earned ? "Получено" : badge.current + " из " + badge.target;
    item.append(top, criterion, status);
    if (own && !badge.earned) {
      const progress = document.createElement("progress");
      progress.className = "achievement-meter";
      progress.max = badge.target;
      progress.value = badge.current;
      progress.setAttribute("aria-label", "Прогресс: " + badge.title);
      item.append(progress);
    }
    return item;
  }

  function create(db) {
    const byId = id => document.getElementById(id);
    const count = byId("profile-achievement-count");
    const meter = byId("profile-achievement-progress");
    const filterBar = byId("profile-achievement-filters");
    const groupList = byId("profile-achievement-groups");
    const status = byId("profile-achievements-status");
    const retry = byId("profile-achievements-retry");
    const next = byId("profile-next-achievement");
    let subject;
    let result;
    let filter = "all";
    let preview = false;
    let version = 0;

    function render() {
      if (!result) return;
      const own = subject.is_owner && !preview;
      const badges = result.badges.filter(badge => own || badge.earned);
      const activeFilter = own ? filter : "all";
      count.textContent = result.earned + " из " + result.total + " получено";
      count.hidden = false;
      meter.max = result.total;
      meter.value = result.earned;
      meter.hidden = false;
      filterBar.hidden = !own;
      filterBar.querySelectorAll("button").forEach(button => {
        const key = button.dataset.achievementFilter;
        const total = key === "all" ? badges.length : badges.filter(badge => badgeState(badge) === key).length;
        button.textContent = filters[key] + " · " + total;
        button.setAttribute("aria-pressed", String(key === activeFilter));
      });

      const visible = badges.filter(badge => activeFilter === "all" || badgeState(badge) === activeFilter);
      groupList.replaceChildren();
      status.textContent = visible.length ? "" : own ? "В этом списке пока нет достижений." : "Пока нет полученных достижений.";
      for (const [category, label] of Object.entries(groups)) {
        const entries = visible.filter(badge => badge.category === category);
        if (!entries.length) continue;
        const group = document.createElement("section");
        group.className = "achievement-group";
        const heading = document.createElement("h3");
        heading.textContent = label;
        const list = document.createElement("ul");
        list.className = "profile-achievements-list";
        list.append(...entries.map(badge => tile(badge, own)));
        group.append(heading, list);
        groupList.append(group);
      }

      const nearest = own && badges.filter(badge => !badge.earned)
        .sort((a, b) => b.current / b.target - a.current / a.target)[0];
      next.hidden = !nearest;
      if (nearest) byId("profile-next-card").replaceChildren(tile(nearest, true, "div"));
    }

    async function load() {
      const request = ++version;
      result = null;
      groupList.replaceChildren();
      count.hidden = meter.hidden = filterBar.hidden = retry.hidden = next.hidden = true;
      status.textContent = subject ? "Загружаем достижения…" : "";
      if (!subject) return;
      try {
        const response = await db.rpc("community_achievements", { p_username: subject.is_owner ? null : subject.username });
        if (request !== version) return;
        if (response.error || !response.data) throw response.error || Error();
        result = response.data;
        render();
      } catch {
        if (request !== version) return;
        status.textContent = "Не удалось загрузить достижения.";
        retry.hidden = false;
      }
    }

    filterBar.addEventListener("click", event => {
      const button = event.target.closest("[data-achievement-filter]");
      if (!button) return;
      filter = button.dataset.achievementFilter;
      render();
    });
    retry.addEventListener("click", load);

    return {
      show(card) { subject = card; load(); },
      preview(visible) { preview = visible; render(); },
      refresh: load
    };
  }

  window.LesichiProfileAchievements = { create };
})();
