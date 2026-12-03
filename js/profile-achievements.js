(function () {
  "use strict";

  const groups = { profile: "Профиль", meetings: "Встречи", community: "Общение" };
  const filters = { all: "Все", progress: "В процессе", new: "Ещё не начаты", earned: "Получены" };

  function badgeState(badge) {
    if (badge.earned) return "earned";
    return badge.current > 0 ? "progress" : "new";
  }

  function featuredBadge(badge, compact = false) {
    const item = document.createElement("li");
    const icon = document.createElement("img");
    icon.src = "image/achievements/" + encodeURIComponent(badge.code) + ".webp";
    icon.width = icon.height = compact ? 34 : 56;
    icon.loading = "lazy";
    icon.alt = compact ? badge.title : "";
    item.title = badge.title;
    item.append(icon);
    if (!compact) {
      const title = document.createElement("span");
      title.textContent = badge.title;
      item.append(title);
    }
    return item;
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
    const showcase = byId("profile-showcase");
    const featuredList = byId("profile-showcase-list");
    const showcaseNote = byId("profile-showcase-note");
    const showcaseEdit = byId("profile-showcase-edit");
    const pinStatus = byId("profile-pin-status");
    let subject;
    let result;
    let filter = "all";
    let preview = false;
    let version = 0;
    let saving = false;

    async function togglePin(badge, button) {
      if (saving || !result || !subject?.is_owner || preview) return;
      const codes = (result.featured || []).map(item => item.code);
      const pinned = codes.includes(badge.code);
      if (!pinned && codes.length === 3) {
        pinStatus.textContent = "На витрине уже три значка. Сначала открепи один из них.";
        return;
      }
      const request = version;
      saving = button.disabled = true;
      try {
        const { error } = await db.rpc("save_community_showcase", {
          p_codes: pinned ? codes.filter(code => code !== badge.code) : [...codes, badge.code]
        });
        if (error) throw error;
        if (request !== version) { load(); return; }
        result.featured = pinned ? result.featured.filter(item => item.code !== badge.code)
          : [...(result.featured || []), { code: badge.code, title: badge.title }];
        render();
        pinStatus.textContent = pinned ? "Значок откреплён." : "Значок добавлен на витрину.";
        groupList.querySelector('[data-pin="' + badge.code + '"]')?.focus();
      } catch {
        pinStatus.textContent = "Не удалось обновить витрину. Попробуй ещё раз.";
      } finally { saving = button.disabled = false; }
    }

    function badgeTile(badge, own) {
      const row = tile(badge, own);
      if (own && badge.earned) {
        const pinned = result.featured?.some(item => item.code === badge.code) || false;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn ghost achievement-pin";
        button.dataset.pin = badge.code;
        button.textContent = pinned ? "Открепить" : "Закрепить";
        button.setAttribute("aria-label", button.textContent + " «" + badge.title + "»");
        button.onclick = () => togglePin(badge, button);
        row.append(button);
      }
      return row;
    }

    function render() {
      if (!result) return;
      const own = subject.is_owner && !preview;
      const badges = result.badges.filter(badge => own || badge.earned);
      const featured = result.featured || [];
      showcase.hidden = !own && !featured.length;
      showcasedFeatured(featured, own);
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
        list.append(...entries.map(badge => badgeTile(badge, own)));
        group.append(heading, list);
        groupList.append(group);
      }

      const nearest = own && badges.filter(badge => !badge.earned)
        .sort((a, b) => b.current / b.target - a.current / a.target)[0];
      next.hidden = !nearest;
      if (nearest) byId("profile-next-card").replaceChildren(tile(nearest, true, "div"));
    }

    function showcasedFeatured(featured, own) {
      featuredList.replaceChildren(...featured.map(badge => featuredBadge(badge)));
      featuredList.hidden = featured.length === 0;
      showcaseNote.hidden = !own || featured.length > 0;
      showcaseEdit.hidden = !own;
      showcaseEdit.textContent = featured.length ? "Изменить витрину" : "Выбрать достижения";
    }

    async function load() {
      const request = ++version;
      result = null;
      groupList.replaceChildren();
      count.hidden = meter.hidden = filterBar.hidden = retry.hidden = next.hidden = showcase.hidden = true;
      pinStatus.textContent = "";
      status.textContent = subject ? "Загружаем достижения…" : "";
      if (!subject) return;
      try {
        const response = await db.rpc("community_achievement_shelf", { p_username: subject.is_owner ? null : subject.username });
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
    showcaseEdit.addEventListener("click", () => { filter = "earned"; render(); });

    return {
      show(card) { subject = card; load(); },
      preview(visible) { preview = visible; render(); },
      refresh: load
    };
  }

  window.LesichiProfileAchievements = { create, featuredBadge };
})();
