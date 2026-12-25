(function () {
  "use strict";

  const link = document.querySelector("[data-site-account]");
  const login = "login.html?next=profile.html";
  const config = window.LESICHI_SUPABASE;
  const orderSourceKey = "lesichi-order-source";
  const sourcePattern = /^[a-z0-9][a-z0-9._-]{0,63}$/;
  const sourceLifetime = 30 * 24 * 60 * 60 * 1000;
  let storageKey;
  let lastPing = 0;
  try {
    const project = new URL(config?.url).hostname.split(".")[0];
    storageKey = "sb-" + project + "-auth-token";
  } catch { /* The link works as a sign-in link without configuration. */ }

  function readOrderSource() {
    try {
      const saved = JSON.parse(localStorage.getItem(orderSourceKey));
      const age = Date.now() - saved?.time;
      if (sourcePattern.test(saved?.source || "") && age >= 0 && age < sourceLifetime) return saved.source;
      if (saved !== null) localStorage.removeItem(orderSourceKey);
      return null;
    } catch { return null; }
  }

  function clearOrderSource(source) {
    try {
      if (source && readOrderSource() === source) localStorage.removeItem(orderSourceKey);
    } catch { /* Checkout still works with storage disabled. */ }
  }

  // Session attribution only. Never copy a URL, query string or a profile ID.
  const entries = new Map([["", "home"], ["index.html", "home"], ["about.html", "about"],
    ["schedule.html", "schedule"], ["speakers.html", "speakers"], ["level-test.html", "quiz"],
    ["blog.html", "blog"], ["forgot-a-word.html", "word"], ["order.html", "order"], ["policy.html", "policy"]]);
  const entryKey = "lesichi-entry";
  function entryPage() {
    try {
      const now = Date.now();
      const saved = JSON.parse(sessionStorage.getItem(entryKey) || "null");
      if (saved && [...entries.values()].includes(saved.page) &&
          now >= saved.time && now - saved.time < 1800000) return saved.page;
      sessionStorage.removeItem(entryKey);
      const file = location.pathname.split("/").pop();
      const page = /^speaker-[a-z0-9-]+\.html$/.test(file) ? "speakers" : entries.get(file);
      if (page) sessionStorage.setItem(entryKey, JSON.stringify({ page, time: now }));
      return page;
    } catch { return undefined; }
  }
  entryPage();

  const currentSource = (new URLSearchParams(location.search).get("utm_source") || "").trim().toLowerCase();
  if (!readOrderSource() && sourcePattern.test(currentSource)) {
    try { localStorage.setItem(orderSourceKey, JSON.stringify({source: currentSource, time: Date.now()})); }
    catch { /* Attribution is optional for checkout. */ }
  }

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

  window.LesichiSiteAccount = { refresh, ping, entryPage, readOrderSource, clearOrderSource };
  window.addEventListener("pageshow", () => { refresh(); ping(); });
  window.addEventListener("storage", event => {
    if (!event.key || event.key === storageKey) { refresh(); ping(); }
  });
  document.addEventListener("visibilitychange", ping);
  window.setInterval(ping, 60000);
  refresh();
  ping();
})();
