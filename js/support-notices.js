(function () {
  "use strict";

  const publicPage = document.currentScript.hasAttribute("data-public");
  const root = new URL("../", document.currentScript.src);
  let active;
  let authClient;
  let connecting;

  const notice = document.createElement("div");
  notice.className = "support-inbox-notice";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  const link = document.createElement("a");
  notice.append(link);
  document.body.append(notice);

  function chatUrl(id) {
    const page = document.getElementById("admin-shell") ? "admin.html?tab=support&thread=" : "support.html?thread=";
    return new URL(page + encodeURIComponent(id), root).href;
  }

  function notifyWidget() {
    document.dispatchEvent(new Event("lesichi-support-inbox"));
  }

  function stop() {
    if (!active) return;
    clearInterval(active.timer);
    if (active.channel) active.db.removeChannel(active.channel).catch(() => {});
    active = null;
    notice.hidden = true;
    notifyWidget();
  }

  async function refresh() {
    const inbox = active;
    if (!inbox || document.hidden) return;
    if (inbox.loading) {
      inbox.refreshAgain = true;
      return;
    }
    inbox.loading = true;
    try {
      const result = await inbox.db.rpc("support_unread").maybeSingle();
      if (inbox !== active || result.error) return;
      const count = Number(result.data?.unread_count || 0);
      inbox.unread = { count, thread: result.data?.thread_id || null };
      if (count > 0 && result.data?.thread_id) {
        link.href = chatUrl(result.data.thread_id);
        const label = "Поддержка · Новых сообщений: " + count;
        if (link.textContent !== label) link.textContent = label;
        notice.hidden = false;
      } else {
        notice.hidden = true;
      }
      notifyWidget();
    } catch { /* Keep the last count until the connection recovers. */ }
    finally {
      inbox.loading = false;
      if (inbox === active && inbox.refreshAgain) {
        inbox.refreshAgain = false;
        refresh();
      }
    }
  }

  function emit(threadId) {
    document.dispatchEvent(new CustomEvent("lesichi-support-change", { detail: threadId }));
  }

  function start(db, userId) {
    if (!userId) return stop();
    if (active?.userId === userId) return;
    stop();
    const inbox = { db, userId, timer: setInterval(refresh, 30000) };
    active = inbox;
    notifyWidget();
    if (authClient !== db) {
      authClient = db;
      db.auth.onAuthStateChange((event, session) => {
        if (authClient !== db) return;
        if (event === "SIGNED_OUT" || (active && session?.user.id !== active.userId)) stop();
        if (publicPage && session?.user.id) setTimeout(() => start(db, session.user.id), 0);
      });
    }

    try {
      inbox.channel = db.channel("lesichi-support")
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "support_messages" }, event => {
          if (active !== inbox) return;
          emit(event.new.thread_id);
          refresh();
        })
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "support_threads" }, event => {
          if (active === inbox) emit(event.new.id);
        })
        .subscribe(status => {
          if (active === inbox && status === "SUBSCRIBED") {
            emit();
            refresh();
          }
        });
    } catch { /* Polling also covers blocked WebSockets and reconnects. */ }
    refresh();
  }

  async function markRead(thread, through) {
    const inbox = active;
    if (!inbox || !through || document.hidden) return false;
    try {
      const result = await inbox.db.rpc("mark_support_read", { p_thread_id: thread, p_through: through });
      if (inbox !== active || result.error) return false;
      refresh();
      return true;
    } catch { return false; }
  }

  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
  function connect() {
    if (active) return Promise.resolve(active);
    if (connecting) return connecting;
    const config = window.LESICHI_SUPABASE;
    if (!config?.url || !config.anonKey) return Promise.reject(Error("support unavailable"));
    try {
      const project = new URL(config.url).hostname.split(".")[0];
      if (!localStorage.getItem("sb-" + project + "-auth-token")) return Promise.resolve(null);
    } catch { return Promise.resolve(null); }
    connecting = (async () => {
      if (!window.supabase) {
        await new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = new URL("js/vendor/supabase-2.119.0.min.js", root).href;
          script.onload = resolve;
          script.onerror = reject;
          document.head.append(script);
        });
      }
      const db = authClient || window.supabase.createClient(config.url, config.anonKey);
      const { data, error } = await db.auth.getSession();
      if (error) throw error;
      if (!active && data.session) start(db, data.session.user.id);
      return active;
    })().finally(() => { connecting = null; });
    return connecting;
  }

  window.LesichiSupportNotices = { start, stop, markRead, connect, current: () => active };
  if (publicPage) connect().catch(() => {});
})();
