(function () {
  "use strict";

  const pageSize = 20;
  const labels = { incoming: "Входящая заявка", outgoing: "Заявка отправлена", friends: "В друзьях" };
  const actionTitles = { send: "Добавить в друзья", accept: "Принять", decline: "Отклонить",
    cancel: "Отозвать заявку", remove: "Удалить из друзей" };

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
        byId("profile-friends-list").replaceChildren(...entries.map(item => {
          const row = document.createElement("li");
          const label = document.createElement("div");
          const person = document.createElement(item.username ? "a" : "span");
          person.textContent = item.display_name;
          if (item.username) person.href = "profile.html?u=" + encodeURIComponent(item.username);
          const state = document.createElement("small");
          state.textContent = labels[item.state];
          label.append(person, state);
          const buttons = document.createElement("div");
          buttons.className = "profile-actions";
          buttons.append(...controls(item, friendsStatus, data.viewer_open && Boolean(item.username)));
          row.append(label, buttons);
          return row;
        }));
        friendsStatus.textContent = entries.length ? "" : "Друзей и заявок пока нет.";
        more.textContent = "Показать ещё";
        more.hidden = !hasMore;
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
    return {
      show(card) {
        subject = card;
        version += 1;
        data = null;
        loading = more.disabled = false;
        entries = [];
        more.hidden = true;
        friendsStatus.textContent = "";
        relationshipStatus.textContent = "";
        showRelationship();
        if (subject && (!subject.is_owner || friendsOpen)) load(0);
      },
      showFriends(visible) {
        friendsOpen = visible;
        if (visible && subject?.is_owner && !data && !loading) load(0);
      }
    };
  }

  window.LesichiProfileSocial = { create };
})();
