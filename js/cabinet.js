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
  var bookingDialog = document.getElementById("booking-dialog");
  var pendingBooking;
  var cancellationWindow = 2 * 60 * 60 * 1000;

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
    if (m.indexOf("too late to cancel") !== -1) return "До встречи осталось 2 часа или меньше. Отмена закрыта.";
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
  var welcomeCheckedFor;

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error("timeout")); }, ms);
      promise.then(function (v) { clearTimeout(timer); resolve(v); }, function (e) { clearTimeout(timer); reject(e); });
    });
  }

  async function loadBalance(uid, nowIso) {
    var welcomeHint = "";
    if (welcomeCheckedFor !== uid) {
      try {
        var welcome = await withTimeout(sb.rpc("claim_welcome_session"), 5000);
        if (welcome.error) welcomeHint = mapError(welcome.error);
        else if (user?.id === uid) welcomeCheckedFor = uid;
      } catch { /* Balance remains available if the welcome request fails. */ }
    }
    var packs = await withTimeout(sb.from("user_packages").select("sessions_left").eq("user_id", uid)
      .or("expires_at.is.null,expires_at.gt." + nowIso), 12000);
    if (packs.error) throw packs.error;
    var left = (packs.data || []).reduce(function (total, pack) { return total + pack.sessions_left; }, 0);
    return { left: left, welcomeHint: welcomeHint };
  }

  async function loadApp() {
    var gen = ++loadGen;
    setMsg(appMsg, "Загружаю…", false);
    try {
      var uid = user.id;
      var nowIso = new Date().toISOString();
      var [profileRes, balance, admin, sessions, mine, linkRes] = await Promise.all([
        withTimeout(sb.from("profiles").select("full_name,telegram,level,timezone").eq("id", uid).maybeSingle(), 12000),
        loadBalance(uid, nowIso),
        withTimeout(sb.from("admin_users").select("user_id").eq("user_id", uid).maybeSingle(), 5000)
          .catch(function () { return { data: null }; }),
        withTimeout(sb.from("sessions_with_seats")
          .select("id,title,room,speaker_name,level,starts_at,duration_min,max_participants,seats_left,status")
          .gte("starts_at", nowIso).in("status", ["open", "full"]).order("starts_at", { ascending: true }), 12000),
        withTimeout(sb.from("bookings")
          .select("id,status,session_id,sessions(title,room,speaker_name,level,starts_at,duration_min,max_participants,status)")
          .eq("user_id", uid).order("created_at", { ascending: false }), 12000),
        withTimeout(sb.from("session_links").select("session_id,zoom_url"), 5000)
          .catch(function (error) { return { error: error }; })
      ]);
      if (gen !== loadGen) return;
      if (profileRes.error) throw profileRes.error;
      if (sessions.error) throw sessions.error;
      if (mine.error) throw mine.error;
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

      var left = balance.left;
      var welcomeHint = balance.welcomeHint;
      document.getElementById("balance").textContent = String(left);
      document.getElementById("no-credit").hidden = left > 0;
      document.getElementById("admin-link").hidden = !admin.data;

      var bookedIds = {};
      (mine.data || []).forEach(function (b) { if (b.status === "booked") bookedIds[b.session_id] = true; });

      // Zoom-ссылки отдаются только тем, кто записан (RLS на session_links)
      var links = {};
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
        btn.disabled = !!bookedIds[s.id] || !available || left < 1;
        btn.addEventListener("click", function () { confirmBooking(s, profile.timezone, left, btn); });
        row.innerHTML = "<div><strong>" + escapeHtml(s.title) + "</strong><div class='muted'>" +
          escapeHtml(LesichiSchedule.details(s, profile.timezone)) + seats + "</div></div>";
        row.appendChild(btn);
        if (s.id === selectedSession) list.prepend(row);
        else list.appendChild(row);
      });
      if (selectedSession) {
        var selection = document.createElement("p");
        selection.textContent = selected ? "Выбранная встреча: " + selected.title + ". На балансе: " + left + "."
          : "Выбранная встреча недоступна для записи.";
        list.prepend(selection);
        list.scrollIntoView({ block: "nearest" });
      }
      if (!(sessions.data || []).length) {
        list.insertAdjacentHTML("beforeend", "<p class='muted'>Ближайших созвонов пока нет. <a href='index.html#contacts'>Узнать о следующих встречах</a></p>");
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
        var deadline = Date.parse(s.starts_at) - cancellationWindow;
        var deadlineNote = document.createElement("p");
        deadlineNote.className = "muted";
        btn.disabled = Date.now() >= deadline;
        deadlineNote.textContent = btn.disabled ? "Отмена закрыта." :
          "Отменить с возвратом занятия можно до " + LesichiSchedule.deadline(new Date(deadline), profile.timezone) + ".";
        row.firstElementChild.appendChild(deadlineNote);
        btn.addEventListener("click", function () {
          if (Date.now() >= deadline) {
            btn.disabled = true;
            deadlineNote.textContent = "Отмена закрыта.";
            return;
          }
          cancel(b.id, btn);
        });
        row.appendChild(btn);
        my.appendChild(row);
      });
      history.parentElement.hidden = !history.children.length;
      if (!my.children.length) {
        my.innerHTML = "<p class='muted'>Записей пока нет." + (welcomeHint ? " " + escapeHtml(welcomeHint) + "." : "") + "</p>";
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

  function confirmBooking(session, zone, left, button) {
    pendingBooking = { id: session.id, button: button };
    document.getElementById("booking-description").textContent = session.title + " · " + LesichiSchedule.details(session, zone);
    document.getElementById("booking-cost").textContent = "Спишется одно занятие. Сейчас на балансе: " + left + ".";
    bookingDialog.returnValue = "";
    bookingDialog.showModal();
  }

  bookingDialog.addEventListener("close", function () {
    if (bookingDialog.returnValue === "confirm" && pendingBooking) book(pendingBooking.id, pendingBooking.button);
    pendingBooking = null;
  });

  async function book(id, btn) {
    if (btn) { btn.disabled = true; btn.textContent = "Записываю…"; }
    try {
      var res = await withTimeout(sb.rpc("book_session", { p_session_id: id }), 12000);
      var ok = await loadApp();
      if (res.error) setMsg(appMsg, mapError(res.error), true);
      else if (ok) setMsg(appMsg, "Ты в группе. С баланса списано одно занятие.", false);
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
    welcomeCheckedFor = null;
    loadGen += 1;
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
