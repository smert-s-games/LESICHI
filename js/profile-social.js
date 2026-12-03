(function () {
  "use strict";

  const pageSize = 20;
  const labels = { incoming: "Входящая заявка", outgoing: "Заявка отправлена", friends: "В друзьях" };
  const actionTitles = { send: "Добавить в друзья", accept: "Принять", decline: "Отклонить",
    cancel: "Отозвать заявку", remove: "Удалить из друзей" };
  const relative = new Intl.RelativeTimeFormat("ru", { numeric: "auto" });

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
    const actions = byId("profile-relationship-actions");
    const relationshipStatus = byId("profile-relationship-status");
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

    function showRelationship() {
      relationship.hidden = !data || subject?.is_owner;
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

    function controls(item, note, canAccept) {
      if (item.state === "incoming") {
        return [
          ...(canAccept ? [actionButton("accept", item, note)] : []),
          actionButton("decline", item, note)
        ];
      }
      return [actionButton(item.state === "friends" ? "remove" : "cancel", item, note)];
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
          buttons.append(...controls(item, friendsStatus, data.viewer_open && Boolean(item.username)));
          row.append(label, buttons);
          return row;
        }));
        friendsStatus.textContent = entries.length ? "" : "Друзей и заявок пока нет.";
        more.textContent = "Показать ещё";
        more.hidden = !hasMore;
        refreshActivity();
      } else {
        actions.replaceChildren();
        if (data.relationship) {
          const state = document.createElement("span");
          state.className = "profile-tag";
          state.textContent = labels[data.relationship.state];
          actions.append(state, ...controls(data.relationship, relationshipStatus, data.viewer_open));
        } else if (data.viewer_open) {
          actions.append(actionButton("send", null, relationshipStatus));
        } else {
          const link = document.createElement("a");
          link.href = "profile.html";
          link.textContent = "Открой свой профиль, чтобы добавлять друзей";
          actions.append(link);
        }
      }
      showRelationship();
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
        showRelationship();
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
