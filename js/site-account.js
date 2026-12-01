(function () {
  "use strict";

  const link = document.querySelector("[data-site-account]");
  const login = "cabinet.html?next=profile.html";
  let storageKey;
  try {
    const project = new URL(window.LESICHI_SUPABASE?.url).hostname.split(".")[0];
    storageKey = "sb-" + project + "-auth-token";
  } catch { /* The link works as a sign-in link without configuration. */ }

  function hasSession() {
    if (!storageKey) return false;
    try {
      const session = JSON.parse(localStorage.getItem(storageKey));
      return Boolean(session?.user?.id && session.access_token && session.refresh_token);
    } catch { return false; }
  }

  function refresh() {
    if (!link) return;
    const signedIn = hasSession();
    link.href = signedIn ? "profile.html" : login;
    link.textContent = signedIn ? "Профиль" : "Войти";
  }

  window.LesichiSiteAccount = { refresh };
  window.addEventListener("pageshow", refresh);
  window.addEventListener("storage", event => {
    if (!event.key || event.key === storageKey) refresh();
  });
  refresh();
})();
