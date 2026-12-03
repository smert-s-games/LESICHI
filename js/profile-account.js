
(function () {
  "use strict";

  const byId = id => document.getElementById(id);
  function create(db, onSave) {
    const container = byId("profile-account");
    const form = byId("member-account-form");
    const fields = byId("member-account-fields");
    const status = byId("member-account-status");
    const retry = byId("member-account-retry");
    const visibility = byId("member-presence");
    const presenceStatus = byId("member-presence-status");
    const telegramCard = byId("telegram-card");
    const telegramStatus = byId("telegram-status");
    const telegramStart = byId("telegram-start");
    const telegramLink = byId("telegram-link");
    const telegramStop = byId("telegram-stop");
    let telegramTimer;
    let user;
    let loaded;
    let loading;

    async function refreshTelegram() {
      const account = user?.id;
      if (!account) return;
      try {
        const result = await db.rpc("telegram_status").maybeSingle();
        if (user?.id !== account || result.error) return;
        telegramCard.hidden = !result.data?.username;
        if (telegramCard.hidden) return;
        const connected = result.data.connected;
        telegramStart.hidden = connected;
        telegramStop.hidden = !connected;
        if (connected) {
          clearTimeout(telegramTimer);
          telegramLink.hidden = true;
          telegramStatus.textContent = "Telegram подключён.";
        } else if (telegramLink.hidden) {
          telegramStatus.textContent = "Подключи бота, чтобы получать напоминания о встречах.";
        }
      } catch { /* Account settings can still be edited. */ }
    }

    telegramStart.onclick = async () => {
      telegramStart.disabled = true;
      try {
        const result = await db.rpc("telegram_start_link");
        if (result.error || !result.data) throw result.error || Error();
        telegramLink.href = result.data;
        telegramLink.hidden = false;
        telegramStatus.textContent = "Открой бота и нажми «Старт».";
      } catch {
        telegramStatus.textContent = "Не удалось получить ссылку. Попробуй ещё раз.";
      } finally { telegramStart.disabled = false; }
    };

    telegramLink.onclick = () => {
      clearTimeout(telegramTimer);
      const until = Date.now() + 180000;
      async function check() {
        if (!document.hidden && !container.closest("[hidden]")) await refreshTelegram();
        if (!telegramLink.hidden && Date.now() < until) telegramTimer = setTimeout(check, 8000);
      }
      telegramTimer = setTimeout(check, 8000);
    };

    telegramStop.onclick = async () => {
      telegramStop.disabled = true;
      try {
        const result = await db.rpc("telegram_disconnect");
        if (result.error) throw result.error;
        await refreshTelegram();
      } catch {
        telegramStatus.textContent = "Не удалось отключить Telegram. Попробуй ещё раз.";
      } finally { telegramStop.disabled = false; }
    };

    async function load() {
      if (!user || loading) return;
      loading = true;
      retry.hidden = true;
      fields.disabled = visibility.disabled = true;
      status.textContent = "Загружаем настройки…";
      try {
        const [account, presence] = await Promise.all([
          db.from("profiles").select("full_name,telegram,level,timezone").eq("id", user.id).single(),
          db.rpc("community_presence_settings", { p_visible: null })
        ]);
        if (account.error) throw account.error;
        byId("member-email").value = user.email || "";
        const data = account.data;
        form.elements.full_name.value = data.full_name || "";
        form.elements.telegram.value = data.telegram || "";
        form.elements.level.value = data.level || "unknown";
        LesichiTimezoneSelect.fill(form.elements.timezone, data.timezone);
        visibility.checked = presence.data === true;
        visibility.disabled = Boolean(presence.error);
        presenceStatus.textContent = presence.error ? "Статус пока недоступен." : "";
        fields.disabled = false;
        loaded = true;
        status.textContent = "";
      } catch {
        status.textContent = "Не удалось загрузить данные аккаунта.";
        retry.hidden = false;
      } finally { loading = false; }
    }

    form.onsubmit = async event => {
      event.preventDefault();
      if (fields.disabled || !user) return;
      const patch = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
      if (!patch.full_name) { status.textContent = "Укажи имя для записей."; return; }
      fields.disabled = true;
      status.textContent = "Сохраняем…";
      try {
        const result = await db.from("profiles").update(patch).eq("id", user.id).select("id").single();
        if (result.error) throw result.error;
        status.textContent = "Данные аккаунта сохранены.";
        onSave();
      } catch {
        status.textContent = "Не удалось сохранить данные. Изменения остались в форме.";
      } finally { fields.disabled = false; }
    };

    visibility.onchange = async () => {
      const visible = visibility.checked;
      visibility.disabled = true;
      presenceStatus.textContent = "Сохраняем…";
      try {
        const result = await db.rpc("community_presence_settings", { p_visible: visible });
        if (result.error) throw result.error;
        if (visible) window.LesichiSiteAccount?.ping();
        presenceStatus.textContent = visible ? "Статус виден друзьям." : "Статус скрыт.";
      } catch {
        visibility.checked = !visible;
        presenceStatus.textContent = "Не удалось изменить видимость статуса.";
      } finally { visibility.disabled = false; }
    };

    byId("profile-logout").onclick = async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await db.auth.signOut();
        if (result.error) throw result.error;
        location.replace("login.html");
      } catch {
        byId("profile-feedback").textContent = "Не удалось выйти. Попробуй ещё раз.";
        button.disabled = false;
      }
    };
    retry.onclick = load;

    return {
      show(visible, member) {
        container.hidden = !visible;
        if (!visible || !member) return;
        user = member;
        if (!loaded) load();
        refreshTelegram();
      }
    };
  }

  window.LesichiProfileAccount = { create };
})();
