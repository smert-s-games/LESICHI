(function () {
  "use strict";

  const pageSize = 20;
  const labels = { incoming: "Входящая заявка", outgoing: "Заявка отправлена", friends: "В друзьях" };
  const actionTitles = { send: "Добавить в друзья", accept: "Принять", decline: "Отклонить",
    cancel: "Отозвать заявку", remove: "Удалить из друзей" };
  const relative = new Intl.RelativeTimeFormat("ru", { numeric: "auto" });
  let menuNumber = 0;
  const praiseLabel = new Intl.PluralRules("ru");

  function reportLink(username) {
    const link = document.createElement("a");
    link.href = "support.html?topic=other&profile=" + encodeURIComponent(username);
    link.textContent = "Пожаловаться на профиль";
    return link;
  }

  function actionsMenu(label, items) {
    const wrap = document.createElement("div");
    const toggle = document.createElement("button");
    const panel = document.createElement("div");
    toggle.type = "button";
    toggle.className = "profile-more-button";
    toggle.textContent = "⋯";
    toggle.setAttribute("aria-label", label);
    panel.id = "profile-more-" + ++menuNumber;
    panel.className = "profile-more-panel";
    panel.setAttribute("popover", "auto");
    toggle.setAttribute("popovertarget", panel.id);
    panel.append(...items);
    panel.addEventListener("beforetoggle", event => {
      if (event.newState !== "open") return;
      const box = toggle.getBoundingClientRect();
      panel.style.setProperty("--profile-menu-right", (innerWidth - box.right) + "px");
      const above = innerHeight - box.bottom < 12 + items.length * 52 && box.top > innerHeight / 2;
      panel.style.top = above ? "auto" : (box.bottom + 5) + "px";
      panel.style.bottom = above ? (innerHeight - box.top + 5) + "px" : "auto";
    });
    panel.addEventListener("toggle", () => toggle.setAttribute("aria-expanded", String(panel.matches(":popover-open"))));
    panel.addEventListener("click", event => {
      if (event.target.closest("a, button")) panel.hidePopover();
    });
    wrap.append(toggle, panel);
    return wrap;
  }

  function presenceLabel(item) {
    if (item.online) return "В сети";
    if (!item.last_seen) return "";
    const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(item.last_seen)) / 60000));
    if (minutes < 1) return "Был(а) в сети только что";
    if (minutes < 60) return "Был(а) в сети " + relative.format(-minutes, "minute");
    if (minutes < 1440) return "Был(а) в сети " + relative.format(-Math.floor(minutes / 60), "hour");
    return "Был(а) в сети " + relative.format(-Math.floor(minutes / 1440), "day");
  }

  function create(db, onFriendshipChange) {
    const byId = id => document.getElementById(id);
    const relationship = byId("profile-relationship");
    const relationshipStatus = byId("profile-relationship-status");
    const praise = byId("profile-praise");
    const praiseCount = byId("profile-praise-count");
    const praiseStatus = byId("profile-praise-status");
    const friendsStatus = byId("profile-friends-status");
    const more = byId("profile-friends-more");
    let subject;
    let data;
    let entries = [];
    let hasMore = false;
    let version = 0;
    let saving = false;
    let loading = false;
    let friendsOpen = false;
    let activityRunning = false;
    let praiseRevision = 0;
    let praised = false;
    const friendDetails = new Map();

    async function refreshActivity() {
      if (!friendsOpen || document.hidden || !friendDetails.size || activityRunning) return;
      activityRunning = true;
      const request = version;
      const ids = [...friendDetails.keys()];
      try {
        for (let offset = 0; offset < ids.length; offset += 100) {
          const batch = ids.slice(offset, offset + 100);
          const response = await db.rpc("community_friend_activity", { p_friendships: batch });
          if (request !== version || !friendsOpen || response.error) return;
          const activity = new Map(response.data.map(item => [item.id, item]));
          for (const id of batch) {
            const { state, badges } = friendDetails.get(id);
            const item = activity.get(id);
            const label = item && presenceLabel(item);
            state.textContent = label || labels.friends;
            state.classList.toggle("profile-online", item?.online === true);
            const featured = item?.featured || [];
            badges.replaceChildren(...featured.map(badge => LesichiProfileAchievements.featuredBadge(badge, true)));
            badges.hidden = featured.length === 0;
          }
        }
      } catch { /* Friends and friendship actions can still be displayed. */ }
      finally {
        activityRunning = false;
        if (request !== version) refreshActivity();
      }
    }

    function renderPraise(row) {
      const total = Number(row.total);
      praised = row.given === true;
      praise.hidden = !row.can_praise;
      praise.setAttribute("aria-pressed", String(praised));
      praise.textContent = praised ? "Похвала поставлена" : "Похвалить";
      const form = { one: "похвала", few: "похвалы", many: "похвал", other: "похвал" };
      praiseCount.textContent = "♥ " + total + " " + form[praiseLabel.select(total)];
      praiseCount.hidden = !total && !row.can_praise;
    }

    async function loadPraise(enabled) {
      const card = subject;
      if (!card || (!card.username && !card.is_owner)) return;
      const request = ++praiseRevision;
      praise.disabled = true;
      try {
        const { data: row, error } = await db.rpc("community_praise", {
          p_username: card.is_owner ? null : card.username,
          p_enabled: enabled
        });
        if (error || !row) throw error || Error();
        if (request === praiseRevision) renderPraise(row);
      } catch {
        if (request === praiseRevision && enabled !== null) {
          praiseStatus.textContent = "Не удалось изменить похвалу. Попробуй ещё раз.";
        }
      } finally { if (request === praiseRevision) praise.disabled = false; }
    }

    function actionButton(action, item, note) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = action === "send" || action === "accept" ? "btn" : "btn ghost";
      button.textContent = actionTitles[action];
      button.onclick = async () => {
        if (saving) return;
        saving = button.disabled = true;
        note.textContent = "Сохраняем…";
        try {
          const result = await db.rpc("update_community_friendship", {
            p_action: action, p_username: action === "send" ? subject.username : null,
            p_friendship_id: item?.id || null
          });
          if (result.error) throw result.error;
          if (action === "accept" || action === "remove") onFriendshipChange();
          note.textContent = "";
          await load(0);
        } catch (error) {
          note.textContent = error?.code === "P0001" ? error.message : "Не удалось выполнить действие. Попробуй ещё раз.";
        } finally { saving = button.disabled = false; }
      };
      return button;
    }

    function addControls(target, item, note, canAccept, displayName, username) {
      const extra = [];
      if (item) {
        if (item.state === "incoming" && canAccept) target.append(actionButton("accept", item, note));
        const action = { incoming: "decline", outgoing: "cancel", friends: "remove" }[item.state];
        if (action) extra.push(actionButton(action, item, note));
      }
      if (username) extra.push(reportLink(username));
      if (extra.length) target.append(actionsMenu("Действия · " + displayName, extra));
    }

    function renderRelationship() {
      relationship.replaceChildren();
      relationship.hidden = !subject || subject.is_owner || !subject.username;
      if (relationship.hidden) return;
      const relation = data?.relationship;
      if (relation) {
        const state = document.createElement("span");
        state.className = "profile-tag";
        state.textContent = labels[relation.state];
        relationship.append(state);
      } else if (data?.viewer_open) {
        relationship.append(actionButton("send", null, relationshipStatus));
      } else if (data) {
        const link = document.createElement("a");
        link.href = "profile.html";
        link.textContent = "Открой свой профиль, чтобы добавлять друзей";
        relationship.append(link);
      }
      addControls(relationship, relation, relationshipStatus, data?.viewer_open, subject.display_name, subject.username);
    }

    function render() {
      if (subject.is_owner) {
        friendDetails.clear();
        byId("profile-friends-list").replaceChildren(...entries.map(item => {
          const row = document.createElement("li");
          const label = document.createElement("div");
          const person = document.createElement(item.username ? "a" : "span");
          person.textContent = item.display_name;
          if (item.username) person.href = "profile.html?u=" + encodeURIComponent(item.username);
          const state = document.createElement("small");
          state.textContent = labels[item.state];
          label.append(person, state);
          if (item.state === "friends" && item.username) {
            const badges = document.createElement("ul");
            badges.className = "profile-featured profile-featured--compact";
            badges.setAttribute("aria-label", "Закреплённые достижения");
            badges.hidden = true;
            label.append(badges);
            friendDetails.set(item.id, { state, badges });
          }
          const buttons = document.createElement("div");
          buttons.className = "profile-actions";
          addControls(buttons, item, friendsStatus, data.viewer_open && Boolean(item.username), item.display_name, item.username);
          row.append(label, buttons);
          return row;
        }));
        friendsStatus.textContent = entries.length ? "" : "Друзей и заявок пока нет.";
        more.textContent = "Показать ещё";
        more.hidden = !hasMore;
        refreshActivity();
      } else renderRelationship();
    }

    async function load(offset) {
      if (!subject) return;
      const request = ++version;
      loading = more.disabled = true;
      const note = subject.is_owner ? friendsStatus : relationshipStatus;
      try {
        const result = await db.rpc("community_social", {
          p_username: subject.is_owner ? null : subject.username, p_offset: offset
        });
        if (request !== version) return;
        if (result.error) throw result.error;
        if (!result.data) return;
        data = result.data;
        const rows = data.friends || [];
        entries = [...(offset ? entries : []), ...rows.slice(0, pageSize)];
        hasMore = rows.length > pageSize;
        render();
      } catch {
        if (request !== version) return;
        note.textContent = "Не удалось загрузить друзей. Попробуй ещё раз.";
        if (subject.is_owner) {
          more.textContent = "Повторить";
          more.hidden = false;
        }
      } finally { if (request === version) loading = more.disabled = false; }
    }

    byId("profile-find-friend").onsubmit = event => {
      event.preventDefault();
      const handle = event.currentTarget.elements.handle.value.trim().replace(/^@/, "").toLowerCase();
      if (/^[a-z0-9_]{3,24}$/.test(handle)) location.href = "profile.html?u=" + encodeURIComponent(handle);
    };
    more.onclick = () => load(entries.length);
    praise.onclick = () => {
      praiseStatus.textContent = "";
      loadPraise(!praised);
    };
    window.setInterval(refreshActivity, 45000);
    document.addEventListener("visibilitychange", refreshActivity);
    return {
      show(card) {
        subject = card;
        version += 1;
        data = null;
        loading = more.disabled = false;
        entries = [];
        friendDetails.clear();
        more.hidden = true;
        friendsStatus.textContent = "";
        relationshipStatus.textContent = "";
        praiseRevision += 1;
        praise.hidden = praiseCount.hidden = true;
        praiseStatus.textContent = "";
        renderRelationship();
        loadPraise(null);
        if (subject && (!subject.is_owner || friendsOpen)) load(0);
      },
      showFriends(visible) {
        friendsOpen = visible;
        if (visible && subject?.is_owner && !data && !loading) load(0);
        else if (visible) refreshActivity();
      }
    };
  }

  window.LesichiProfileSocial = { create };
})();
