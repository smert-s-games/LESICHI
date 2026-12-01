(function () {
  "use strict";

  const pageSize = 20;
  const badges = {
    profile_ready: ["Своя карточка", "Заполнил «О себе» и выбрал интересы", "notebook"],
    first_booking: ["Первый шаг", "Записался на встречу", "calendar"],
    first_visit: ["Первая встреча", "Посетил одну встречу", "dialogue"],
    five_visits: ["Свой в клубе", "Посетил пять встреч", "compass"],
    ten_visits: ["Легенда клуба", "Посетил десять встреч", "heart"]
  };
  const labels = { incoming: "Входящая заявка", outgoing: "Заявка отправлена", friends: "В друзьях" };
  const actionTitles = { send: "Добавить в друзья", accept: "Принять", decline: "Отклонить",
    cancel: "Отозвать заявку", remove: "Удалить из друзей" };

  function create(db) {
    const byId = id => document.getElementById(id);
    const achievementSection = byId("profile-achievements");
    const friendsSection = byId("profile-friends");
    const relationship = byId("profile-relationship");
    const actions = byId("profile-relationship-actions");
    const relationshipStatus = byId("profile-relationship-status");
    const friendsStatus = byId("profile-friends-status");
    const more = byId("profile-friends-more");
    let subject;
    let data;
    let entries = [];
    let browsingPreview = false;
    let hasMore = false;
    let version = 0;
    let saving = false;

    function showSections() {
      const owner = subject?.is_owner;
      achievementSection.hidden = !data || (!data.achievements?.length && (!owner || browsingPreview));
      friendsSection.hidden = !owner || browsingPreview;
      relationship.hidden = !data || owner || browsingPreview;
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
      const tags = (data.achievements || []).filter(key => Object.hasOwn(badges, key));
      byId("profile-achievements-list").replaceChildren(...tags.map(key => {
        const [title, description, icon] = badges[key];
        const tile = document.createElement("li");
        const image = document.createElement("img");
        image.src = "image/icons/" + icon + ".webp";
        image.alt = "";
        image.width = image.height = 36;
        image.loading = "lazy";
        const label = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = title;
        const hint = document.createElement("small");
        hint.textContent = description;
        label.append(name, hint);
        tile.append(image, label);
        return tile;
      }));
      byId("profile-achievements-empty").hidden = tags.length > 0;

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
      showSections();
    }

    async function load(offset) {
      if (!subject) return;
      const request = ++version;
      more.disabled = true;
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
      } finally { if (request === version) more.disabled = false; }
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
        entries = [];
        more.hidden = true;
        friendsStatus.textContent = "";
        relationshipStatus.textContent = "";
        showSections();
        load(0);
      },
      preview(visible) {
        browsingPreview = visible;
        showSections();
      }
    };
  }

  window.LesichiProfileSocial = { create };
})();
