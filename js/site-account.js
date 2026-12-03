(function () {
  "use strict";

  const link = document.querySelector("[data-site-account]");
  const login = "login.html?next=profile.html";
  const config = window.LESICHI_SUPABASE;
  let storageKey;
  let lastPing = 0;
  try {
    const project = new URL(config?.url).hostname.split(".")[0];
    storageKey = "sb-" + project + "-auth-token";
  } catch { /* The link works as a sign-in link without configuration. */ }

  function getSession() {
    if (!storageKey) return null;
    try {
      const session = JSON.parse(localStorage.getItem(storageKey));
      return session?.user?.id && session.access_token && session.refresh_token ? session : null;
    } catch { return null; }
  }

  function refresh() {
    if (!link) return;
    const signedIn = Boolean(getSession());
    link.href = signedIn ? "profile.html" : login;
    link.textContent = signedIn ? "Профиль" : "Войти";
  }

  function ping() {
    if (document.hidden || !config?.anonKey) return;
    const session = getSession();
    const now = Date.now();
    if (!session || session.expires_at * 1000 <= now) return;
    const key = "lesichi-presence-" + session.user.id;
    if (now - lastPing < 45000) return;
    try {
      if (now - Number(localStorage.getItem(key)) < 45000) return;
      localStorage.setItem(key, String(now));
    } catch { /* The in-memory throttle is sufficient in this tab. */ }
    lastPing = now;
    fetch(new URL("/rest/v1/rpc/community_presence_ping", config.url), {
      method: "POST",
      headers: {
        apikey: config.anonKey,
        Authorization: "Bearer " + session.access_token,
        "Content-Type": "application/json"
      },
      body: "{}"
    }).catch(() => {});
  }

  window.LesichiSiteAccount = { refresh, ping };
  window.addEventListener("pageshow", () => { refresh(); ping(); });
  window.addEventListener("storage", event => {
    if (!event.key || event.key === storageKey) { refresh(); ping(); }
  });
  document.addEventListener("visibilitychange", ping);
  window.setInterval(ping, 60000);
  refresh();
  ping();
})();
