(function () {
  var cfg = window.LESICHI_SUPABASE || {};
  var sb = null;
  var user = null;
  var selectedSession = new URLSearchParams(location.search).get("session");
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(selectedSession || "")) selectedSession = null;

  var setupEl = document.getElementById("setup");
  var authEl = document.getElementById("auth");
  var appEl = document.getElementById("app");
  var authMsg = document.getElementById("auth-msg");
  var appMsg = document.getElementById("app-msg");

  function show(el) {
    setupEl.hidden = el !== "setup";
    authEl.hidden = el !== "auth";
    appEl.hidden = el !== "app";
  }

  function setMsg(node, text, isError) {
    node.textContent = text || "";
    node.style.color = isError ? "#B42318" : "#2B1B5E";
  }

  function mapError(err) {
    var m = (err && err.message) || "Что-то пошло не так";
    if (/failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout/i.test(m)) {
      return "Сервис временно недоступен. Попробуй ещё раз через несколько минут.";
    }
    if (m.indexOf("duplicate key") !== -1 || m.indexOf("bookings_session_id_user_id") !== -1) return "Эта запись уже была. Обнови страницу и попробуй ещё раз.";
    if (m.indexOf("already booked") !== -1) return "Ты уже записан на этот созвон";
    if (m.indexOf("no sessions left") !== -1) return "Закончились занятия в пакете";
    if (m.indexOf("already started") !== -1) return "Созвон уже начался";
    if (m.indexOf("too late to cancel") !== -1) return "Отмена возможна не позднее чем за 2 часа до начала";
    if (m.indexOf("no seats") !== -1) return "Мест на этот созвон уже нет";
    if (m.indexOf("session unavailable") !== -1) return "Этот созвон недоступен";
    if (m.indexOf("email not confirmed") !== -1) return "Подтверди почту, чтобы получить бесплатное занятие";
    if (m.indexOf("Invalid login") !== -1) return "Неверная почта или пароль";
    if (m.indexOf("User already registered") !== -1) return "Такой email уже зарегистрирован";
    return m;
  }

  function ready() {
    return cfg.url && cfg.anonKey && window.supabase;
  }

  var loadGen = 0;

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error("timeout")); }, ms);
      promise.then(function (v) { clearTimeout(timer); resolve(v); }, function (e) { clearTimeout(timer); reject(e); });
    });
  }

  async function loadApp() {
    var gen = ++loadGen;
    setMsg(appMsg, "Загружаю…", false);
    try {
      var uid = user.id;
      var profileRes = await withTimeout(sb.from("profiles").select("*").eq("id", uid).maybeSingle(), 12000);
      if (gen !== loadGen) return;
      if (profileRes.error) throw profileRes.error;
      var profile = profileRes.data || {
        full_name: "",
        telegram: "",
        level: "unknown",
        timezone: "Europe/Minsk",
        email: user.email
      };
      document.getElementById("f-name").value = profile.full_name || "";
      document.getElementById("f-tg").value = profile.telegram || "";
      document.getElementById("f-level").value = profile.level || "unknown";
      document.getElementById("f-tz").value = profile.timezone || "Europe/Minsk";
      document.getElementById("who").textContent = profile.full_name || user.email;

      // Бесплатное занятие: один раз на почту и только после подтверждения email
      var welcomeHint = "";
      try {
        var wl = await withTimeout(sb.rpc("claim_welcome_session"), 12000);
        if (gen !== loadGen) return;
        if (wl.error) welcomeHint = mapError(wl.error);
      } catch (e) { /* не критично, баланс загрузится ниже */ }

      var packs = await withTimeout(sb.from("user_packages").select("sessions_left, sessions_total, source").eq("user_id", uid), 12000);
      if (gen !== loadGen) return;
      if (packs.error) throw packs.error;
      var left = 0;
      (packs.data || []).forEach(function (p) { left += p.sessions_left || 0; });
      document.getElementById("balance").textContent = String(left);
      var admin = await withTimeout(sb.from("admin_users").select("user_id").eq("user_id", uid).maybeSingle(), 12000);
      var link = document.getElementById("admin-link");
      if (link && admin.data) link.hidden = false;

      var nowIso = new Date().toISOString();
      var sessions = await withTimeout(sb.from("sessions_with_seats")
        .select("id,title,room,speaker_name,level,starts_at,duration_min,max_participants,seats_left,status")
        .gte("starts_at", nowIso)
        .in("status", ["open", "full"])
        .order("starts_at", { ascending: true }), 12000);
      if (gen !== loadGen) return;
      if (sessions.error) throw sessions.error;

      var mine = await withTimeout(sb.from("bookings")
        .select("id, status, session_id, sessions(title,room,speaker_name,level,starts_at,duration_min,max_participants,status)")
        .eq("user_id", uid)
        .order("created_at", { ascending: false }), 12000);
      if (gen !== loadGen) return;
      if (mine.error) throw mine.error;

      var bookedIds = {};
      (mine.data || []).forEach(function (b) { if (b.status === "booked") bookedIds[b.session_id] = true; });

      // Zoom-ссылки отдаются только тем, кто записан (RLS на session_links)
      var links = {};
      var linkRes = await withTimeout(sb.from("session_links").select("session_id, zoom_url"), 12000);
      if (gen !== loadGen) return;
      (linkRes.data || []).forEach(function (l) { links[l.session_id] = l.zoom_url; });

      var list = document.getElementById("sessions");
      var selected = (sessions.data || []).find(function (s) { return s.id === selectedSession; });
      list.innerHTML = "";
      (sessions.data || []).forEach(function (s) {
        var row = document.createElement("div");
        row.className = "row";
        var available = s.status === "open" && s.seats_left > 0;
        var seats = " · Свободно: " + (available ? s.seats_left : 0);
        var btn = document.createElement("button");
        btn.className = "btn btn-orange";
        btn.type = "button";
        btn.textContent = bookedIds[s.id] ? "Уже записан" : (available ? "Записаться" : "Мест нет");
        btn.disabled = !!bookedIds[s.id] || !available;
        btn.addEventListener("click", function () { book(s.id, btn); });
        row.innerHTML = "<div><strong>" + escapeHtml(s.title) + "</strong><div class='muted'>" +
          escapeHtml(LesichiSchedule.details(s, profile.timezone)) + seats + "</div></div>";
        row.appendChild(btn);
        if (s.id === selectedSession) list.prepend(row);
        else list.appendChild(row);
      });
      if (selectedSession) {
        var selection = document.createElement("p");
        selection.textContent = selected ? "Выбранная встреча: " + selected.title + ". На балансе: " + left + "."
          : "Выбранная встреча недоступна для записи. Посмотри другие даты ниже.";
        list.prepend(selection);
        list.scrollIntoView({ block: "nearest" });
      }
      if (!(sessions.data || []).length && !selectedSession) {
        list.innerHTML = "<p class='muted'>Ближайших созвонов пока нет.</p>";
      }

      var my = document.getElementById("bookings");
      my.innerHTML = "";
      var history = document.getElementById("booking-history");
      history.replaceChildren();
      var bookingLabels = { attended: "Посетил", no_show: "Пропуск", cancelled: "Запись отменена", booked: "Встреча прошла" };
      (mine.data || []).forEach(function (b) {
        var s = b.sessions || {};
        var row = document.createElement("div");
        row.className = "row";
        if (!s.starts_at) return;
        var meta = LesichiSchedule.details(s, profile.timezone);
        var ended = Date.parse(s.starts_at) + s.duration_min * 60000 <= Date.now();
        if (b.status !== "booked" || ended || s.status === "cancelled" || s.status === "done") {
          var status = s.status === "cancelled" ? "Встреча отменена клубом" : bookingLabels[b.status];
          row.innerHTML = "<div><strong>" + escapeHtml(s.title) + "</strong><p class='muted'>" +
            escapeHtml(meta) + "</p>" + escapeHtml(status) + "</div>";
          history.appendChild(row);
          return;
        }
        var zoomUrl = links[b.session_id];
        var zoom = document.createElement("span");
        zoom.textContent = linkRes.error ? "Ссылка не загрузилась. Обнови страницу." : "Ссылка появится перед встречей.";
        if (zoomUrl && /^https:\/\//i.test(zoomUrl)) {
          var zoomLink = document.createElement("a");
          zoomLink.href = zoomUrl;
          zoomLink.target = "_blank";
          zoomLink.rel = "noopener";
          zoomLink.textContent = "Открыть Zoom";
          zoom.replaceChildren(zoomLink);
        }
        row.innerHTML = "<div><strong>" + escapeHtml(s.title || "Созвон") + "</strong><div class='muted'>" +
          escapeHtml(meta) + "</div></div>";
        row.firstElementChild.appendChild(zoom);
        var btn = document.createElement("button");
        btn.className = "btn ghost";
        btn.type = "button";
        btn.textContent = "Отменить";
        btn.title = "Отмена возможна не позднее чем за 2 часа до начала";
        btn.addEventListener("click", function () { cancel(b.id, btn); });
        row.appendChild(btn);
        my.appendChild(row);
      });
      history.parentElement.hidden = !history.children.length;
      if (!my.children.length) {
        my.innerHTML = "<p class='muted'>Записей пока нет." + (welcomeHint ? " " + escapeHtml(welcomeHint) + "." : "") + "</p>";
      } else {
        var note = document.createElement("p");
        note.className = "muted";
        note.textContent = "Отмена — не позднее чем за 2 часа до начала, занятие вернётся на баланс.";
        my.appendChild(note);
      }
      if (gen === loadGen) setMsg(appMsg, "", false);
    } catch (e) {
      if (gen === loadGen) setMsg(appMsg, mapError(e), true);
      return false;
    }
    return true;
  }

  function escapeHtml(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  async function book(id, btn) {
    if (btn) { btn.disabled = true; btn.textContent = "Записываю…"; }
    try {
      var res = await withTimeout(sb.rpc("book_session", { p_session_id: id }), 12000);
      var ok = await loadApp();
      if (res.error) setMsg(appMsg, mapError(res.error), true);
      else if (ok) setMsg(appMsg, "Ты в группе. Место списано с пакета.", false);
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = "Записаться"; }
      setMsg(appMsg, mapError(e), true);
    }
  }

  async function cancel(id, btn) {
    if (btn) { btn.disabled = true; btn.textContent = "Отменяю…"; }
    try {
      var res = await withTimeout(sb.rpc("cancel_booking", { p_booking_id: id }), 12000);
      var ok = await loadApp();
      if (res.error) setMsg(appMsg, mapError(res.error), true);
      else if (ok) setMsg(appMsg, "Запись отменена, занятие вернулось на баланс.", false);
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = "Отменить"; }
      setMsg(appMsg, mapError(e), true);
    }
  }

  function setTab(mode) {
    var login = mode === "login";
    document.getElementById("reg-extra").hidden = login;
    document.getElementById("auth-submit").textContent = login ? "Войти" : "Создать аккаунт";
    document.getElementById("auth-mode").value = mode;
    document.getElementById("tab-login").className = login ? "on" : "";
    document.getElementById("tab-reg").className = login ? "" : "on";
  }
  document.getElementById("tab-login").onclick = function () { setTab("login"); };
  document.getElementById("tab-reg").onclick = function () { setTab("register"); };

  document.getElementById("auth-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    setMsg(authMsg, "", false);
    var email = document.getElementById("email").value.trim();
    var password = document.getElementById("password").value;
    var mode = document.getElementById("auth-mode").value;
    var res;
    if (mode === "register") {
      res = await sb.auth.signUp({
        email: email,
        password: password,
        options: {
          data: { full_name: document.getElementById("reg-name").value.trim() },
          emailRedirectTo: new URL(selectedSession ? "cabinet.html?session=" + selectedSession : "cabinet.html", location.href).href
        }
      });
    } else {
      res = await sb.auth.signInWithPassword({ email: email, password: password });
    }
    if (res.error) {
      setMsg(authMsg, mapError(res.error), true);
      return;
    }
    if (mode === "register" && res.data && !res.data.session) {
      setMsg(authMsg, "Аккаунт создан. Если включено подтверждение почты — открой письмо и войди ещё раз.", false);
      return;
    }
    user = res.data.user || (res.data.session && res.data.session.user);
    var next = new URLSearchParams(location.search).get("next") || "";
    if (next.indexOf("order.html?pack=") === 0 || next === "admin.html") {
      location.href = next;
      return;
    }
    show("app");
    loadApp();
  });

  document.getElementById("profile-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    var patch = {
      full_name: document.getElementById("f-name").value.trim(),
      telegram: document.getElementById("f-tg").value.trim(),
      level: document.getElementById("f-level").value,
      timezone: document.getElementById("f-tz").value.trim() || "Europe/Minsk"
    };
    var res = await sb.from("profiles").update(patch).eq("id", user.id);
    if (res.error) setMsg(appMsg, mapError(res.error), true);
    else {
      if (await loadApp()) setMsg(appMsg, "Профиль сохранён.", false);
    }
  });

  document.getElementById("logout").addEventListener("click", async function () {
    await sb.auth.signOut();
    user = null;
    show("auth");
  });

  async function boot() {
    if (!ready()) {
      show("setup");
      return;
    }
    sb = window.supabase.createClient(cfg.url, cfg.anonKey);
    var session = await sb.auth.getSession();
    user = session.data && session.data.session && session.data.session.user;
    if (user) {
      var next = new URLSearchParams(location.search).get("next") || "";
      if (next.indexOf("order.html?pack=") === 0 || next === "admin.html") {
        location.href = next;
        return;
      }
      show("app");
      loadApp();
    } else {
      show("auth");
    }
  }

  boot();
})();
