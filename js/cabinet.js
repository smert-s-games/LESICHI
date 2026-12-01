(function () {
  var cfg = window.LESICHI_SUPABASE || {};
  var sb = null;
  var user = null;
  var params = new URLSearchParams(location.search);
  var callback = new URLSearchParams(location.hash.slice(1));
  var callbackError = callback.get("error_code") || params.get("error_code") || callback.get("error") || params.get("error");
  var recoveryLink = callback.get("type") === "recovery" && callback.has("access_token");
  var recoveryPage = params.get("recovery") === "1" || recoveryLink;
  var recoveryKey = "lesichi-password-recovery";
  var recoverySessionId;
  var selectedSession = params.get("session");
  var uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if (!uuid.test(selectedSession || "")) selectedSession = null;
  var next = returnTarget(params.get("next"));

  var setupEl = document.getElementById("setup");
  var authEl = document.getElementById("auth");
  var appEl = document.getElementById("app");
  var authMsg = document.getElementById("auth-msg");
  var loginPassword = document.getElementById("password");
  var loginPasswordToggle = document.querySelector('.password-toggle[aria-controls="password"]');
  var recoverEl = document.getElementById("recover");
  var recoverEmail = document.getElementById("recover-email");
  var recoverStatus = document.getElementById("recover-status");
  var resetEl = document.getElementById("reset");
  var resetStatus = document.getElementById("reset-status");
  var appMsg = document.getElementById("app-msg");
  var retryApp = document.getElementById("retry-app");
  var bookingDialog = document.getElementById("booking-dialog");
  var pendingBooking;
  var cancellationWindow = 2 * 60 * 60 * 1000;
  var telegramCard = document.getElementById("telegram-card");
  var telegramStatus = document.getElementById("telegram-status");
  var telegramStart = document.getElementById("telegram-start");
  var telegramLink = document.getElementById("telegram-link");
  var telegramStop = document.getElementById("telegram-stop");
  var telegramTimer;

  function returnTarget(value) {
    if (["admin.html", "admin.html?tab=clients", "admin.html?tab=speakers", "support.html", "speaker.html", "profile.html"].includes(value)) return value;
    if (value?.startsWith("profile.html?")) {
      var profile = new URLSearchParams(value.slice("profile.html?".length));
      var handle = profile.get("u");
      var admin = profile.get("admin");
      if (/^[a-z0-9_]{3,24}$/i.test(handle || "")) return "profile.html?u=" + encodeURIComponent(handle);
      return uuid.test(admin || "") ? "profile.html?admin=" + encodeURIComponent(admin) : "";
    }
    if (value?.startsWith("admin.html?")) {
      var client = new URLSearchParams(value.slice("admin.html?".length)).get("client");
      return uuid.test(client || "") ? "admin.html?client=" + encodeURIComponent(client) : "";
    }
    if (value?.startsWith("support.html?")) {
      var source = new URLSearchParams(value.slice("support.html?".length));
      var target = new URLSearchParams();
      var topic = source.get("topic");
      if (["other", "zoom", "booking", "payment"].includes(topic)) target.set("topic", topic);
      var reportedProfile = source.get("profile");
      if (/^[a-z0-9_]{3,24}$/i.test(reportedProfile || "")) target.set("profile", reportedProfile);
      for (var key of ["thread", "session"]) {
        var id = source.get(key);
        if (uuid.test(id || "")) target.set(key, id);
      }
      return target.size ? "support.html?" + target : "support.html";
    }
    if (!value || !value.startsWith("order.html?")) return "";
    var pack = new URLSearchParams(value.slice("order.html?".length)).get("pack");
    return pack ? "order.html?pack=" + encodeURIComponent(pack) : "";
  }

  function confirmationUrl() {
    var url = new URL("cabinet.html", location.href);
    if (selectedSession) url.searchParams.set("session", selectedSession);
    if (next) url.searchParams.set("next", next);
    return url.href;
  }

  function openCabinet() {
    if (next) {
      location.replace(next);
      return;
    }
    show("app");
    window.LesichiSupportNotices?.start(sb, user.id);
    loadApp();
    refreshSpeakerLink();
    refreshTelegram();
  }

  async function refreshSpeakerLink() {
    var account = user.id;
    var link = document.getElementById("speaker-link");
    link.hidden = true;
    try {
      var res = await sb.rpc("speaker_name");
      if (user?.id === account && !res.error) link.hidden = res.data === null;
    } catch { /* The member cabinet can load independently. */ }
  }

  async function refreshTelegram() {
    var account = user?.id;
    if (!account) return;
    try {
      var result = await sb.rpc("telegram_status").maybeSingle();
      if (user?.id !== account || result.error) return;
      telegramCard.hidden = !result.data?.username;
      if (telegramCard.hidden) return;
      var connected = result.data.connected;
      telegramStart.hidden = connected;
      telegramStop.hidden = !connected;
      if (connected) {
        clearTimeout(telegramTimer);
        telegramLink.hidden = true;
        telegramStatus.textContent = "Telegram подключён.";
      } else if (telegramLink.hidden) {
        telegramStatus.textContent = "Подключи бота, чтобы получать напоминания о своих встречах.";
      }
    } catch { /* The cabinet remains usable when notification settings are unavailable. */ }
  }

  telegramStart.onclick = async function () {
    var account = user?.id;
    telegramStart.disabled = true;
    try {
      var result = await sb.rpc("telegram_start_link");
      if (user?.id !== account) return;
      if (result.error || !result.data) throw result.error || Error("telegram unavailable");
      telegramLink.href = result.data;
      telegramLink.hidden = false;
      telegramStatus.textContent = "Открой бота и нажми «Старт». Статус обновится после привязки.";
    } catch {
      telegramStatus.textContent = "Не удалось получить ссылку. Попробуй ещё раз.";
    } finally {
      telegramStart.disabled = false;
    }
  };

  telegramLink.onclick = function () {
    clearTimeout(telegramTimer);
    var until = Date.now() + 3 * 60 * 1000;
    async function check() {
      if (!document.hidden) await refreshTelegram();
      if (!telegramLink.hidden && Date.now() < until) telegramTimer = setTimeout(check, 8000);
    }
    telegramTimer = setTimeout(check, 8000);
  };

  telegramStop.onclick = async function () {
    telegramStop.disabled = true;
    try {
      var result = await sb.rpc("telegram_disconnect");
      if (result.error) throw result.error;
      await refreshTelegram();
    } catch {
      telegramStatus.textContent = "Не удалось отключить Telegram. Попробуй ещё раз.";
    } finally {
      telegramStop.disabled = false;
    }
  };

  function show(el) {
    setupEl.hidden = el !== "setup";
    authEl.hidden = el !== "auth";
    appEl.hidden = el !== "app";
    recoverEl.hidden = el !== "recover";
    resetEl.hidden = el !== "reset";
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
    if (err?.code === "email_not_confirmed" || /email not confirmed/i.test(m)) return "Подтверди почту по ссылке из письма.";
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
    retryApp.hidden = true;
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
        var actions = document.createElement("div");
        actions.className = "booking-actions";
        row.innerHTML = "<div><strong>" + escapeHtml(s.title || "Созвон") + "</strong><div class='muted'>" +
          escapeHtml(meta) + "</div></div>";
        if (zoomUrl && /^https:\/\//i.test(zoomUrl)) {
          var zoomLink = document.createElement("a");
          zoomLink.className = "btn";
          zoomLink.href = zoomUrl;
          zoomLink.target = "_blank";
          zoomLink.rel = "noopener";
          zoomLink.textContent = "Открыть Zoom";
          actions.appendChild(zoomLink);
        } else {
          var zoomNote = document.createElement("p");
          zoomNote.className = "muted";
          zoomNote.textContent = linkRes.error ? "Ссылка не загрузилась. Обнови страницу." : "Ссылка появится перед встречей.";
          row.firstElementChild.appendChild(zoomNote);
        }
        var btn = document.createElement("button");
        btn.className = "btn ghost";
        btn.type = "button";
        btn.textContent = "Отменить";
        var deadline = Date.parse(s.starts_at) - cancellationWindow;
        var deadlineNote = document.createElement("p");
        deadlineNote.className = "muted";
        btn.disabled = Date.now() >= deadline;
        deadlineNote.textContent = btn.disabled ? "Отмена закрыта." :
          "Отменить можно до " + LesichiSchedule.deadline(new Date(deadline), profile.timezone) + ".";
        var help = document.createElement("a");
        help.href = "support.html?topic=zoom&session=" + encodeURIComponent(b.session_id);
        help.textContent = "Нужна помощь со входом?";
        row.firstElementChild.append(deadlineNote, help);
        btn.addEventListener("click", function () {
          if (Date.now() >= deadline) {
            btn.disabled = true;
            deadlineNote.textContent = "Отмена закрыта.";
            return;
          }
          cancel(b.id, btn);
        });
        actions.appendChild(btn);
        row.appendChild(actions);
        my.appendChild(row);
      });
      history.parentElement.hidden = !history.children.length;
      if (!my.children.length) {
        my.innerHTML = "<p class='muted'>Записей пока нет." + (welcomeHint ? " " + escapeHtml(welcomeHint) + "." : "") + "</p>";
      }
      if (gen === loadGen) setMsg(appMsg, "", false);
    } catch (e) {
      if (gen === loadGen) {
        setMsg(appMsg, mapError(e), true);
        retryApp.hidden = false;
      }
      return false;
    }
    return true;
  }

  retryApp.addEventListener("click", loadApp);
  document.getElementById("retry-setup").addEventListener("click", function () { location.reload(); });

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
      else if (ok) setMsg(appMsg, "Запись отменена. Баланс обновлён.", false);
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = "Отменить"; }
      setMsg(appMsg, mapError(e), true);
    }
  }

  function setPasswordVisibility(button, visible) {
    document.getElementById(button.getAttribute("aria-controls")).type = visible ? "text" : "password";
    button.setAttribute("aria-pressed", String(visible));
    button.title = visible ? "Скрыть пароль" : "Показать пароль";
  }

  document.querySelectorAll(".password-toggle").forEach(function (button) {
    button.addEventListener("click", function () {
      setPasswordVisibility(button, button.getAttribute("aria-pressed") !== "true");
    });
  });

  function recoverySessionKey(session) {
    try {
      var payload = session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(atob(payload)).session_id;
    } catch {
      return null;
    }
  }

  function rememberRecovery(id) {
    recoverySessionId = id;
    try {
      if (id) sessionStorage.setItem(recoveryKey, id);
      else sessionStorage.removeItem(recoveryKey);
    } catch { /* A recovery link also works in this tab with storage disabled. */ }
  }

  function storedRecovery() {
    try { return sessionStorage.getItem(recoveryKey); }
    catch { return null; }
  }

  function recoveryUrl() {
    var url = new URL(confirmationUrl());
    url.searchParams.set("recovery", "1");
    return url.href;
  }

  function requestPasswordReset(message) {
    if (!recoverEmail.value) recoverEmail.value = document.getElementById("email").value;
    setPasswordVisibility(loginPasswordToggle, false);
    setMsg(recoverStatus, message, Boolean(message));
    show("recover");
    recoverEmail.focus();
  }

  function resetLinkExpired() {
    rememberRecovery(null);
    history.replaceState(history.state, "", confirmationUrl());
    requestPasswordReset("Ссылка устарела или уже использована. Запроси новую.");
  }

  function openPasswordReset(sessionId) {
    rememberRecovery(sessionId);
    history.replaceState(history.state, "", recoveryUrl());
    show("reset");
  }

  document.getElementById("forgot-password").addEventListener("click", function () {
    requestPasswordReset();
  });

  document.getElementById("recover-back").addEventListener("click", function () {
    show("auth");
    document.getElementById("forgot-password").focus();
  });

  document.getElementById("recover-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    var submit = this.querySelector('button[type="submit"]');
    if (!sb || submit.disabled) return;
    submit.disabled = true;
    setMsg(recoverStatus, "Отправляем ссылку…", false);
    try {
      var result = await sb.auth.resetPasswordForEmail(recoverEmail.value.trim(), { redirectTo: recoveryUrl() });
      if (result.error && !["user_not_found", "email_not_confirmed"].includes(result.error.code)) throw result.error;
      setMsg(recoverStatus, "Если email зарегистрирован, на него придёт ссылка для восстановления пароля.", false);
    } catch (error) {
      setMsg(recoverStatus, error?.status === 429
        ? "Слишком много запросов. Подожди немного и попробуй снова."
        : "Не удалось отправить ссылку. Попробуй ещё раз.", true);
    } finally {
      submit.disabled = false;
    }
  });

  document.getElementById("reset-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    var form = this;
    var submit = form.querySelector('button[type="submit"]');
    if (!recoverySessionId || submit.disabled) return;
    var password = document.getElementById("new-password");
    var repeated = document.getElementById("confirm-password");
    if (password.value !== repeated.value) {
      setMsg(resetStatus, "Пароли не совпадают.", true);
      repeated.focus();
      return;
    }

    var replacement = password.value;
    submit.disabled = true;
    setMsg(resetStatus, "Сохраняем пароль…", false);
    try {
      var auth = await sb.auth.getSession();
      if (auth.error) throw auth.error;
      if (recoverySessionKey(auth.data.session) !== recoverySessionId) {
        resetLinkExpired();
        return;
      }
      var result = await sb.auth.updateUser({ password: replacement });
      if (result.error) throw result.error;

      rememberRecovery(null);
      history.replaceState(history.state, "", confirmationUrl());
      form.reset();
      form.querySelectorAll(".password-toggle").forEach(function (button) {
        setPasswordVisibility(button, false);
      });
      form.hidden = true;
      setMsg(resetStatus, "Пароль изменён.", false);
      var proceed = document.getElementById("reset-continue");
      proceed.href = confirmationUrl();
      proceed.hidden = false;
      proceed.focus();
    } catch (error) {
      if (["session_not_found", "session_expired", "bad_jwt"].includes(error?.code) || error?.name === "AuthSessionMissingError") {
        resetLinkExpired();
      } else {
        var message = {
          same_password: "Новый пароль должен отличаться от прежнего.",
          weak_password: "Придумай более длинный и сложный пароль."
        }[error?.code];
        setMsg(resetStatus, message || "Не удалось изменить пароль. Попробуй ещё раз.", true);
      }
    } finally {
      submit.disabled = false;
    }
  });

  function setTab(mode) {
    var login = mode === "login";
    document.getElementById("reg-extra").hidden = login;
    document.getElementById("forgot-password").hidden = !login;
    loginPassword.autocomplete = login ? "current-password" : "new-password";
    setPasswordVisibility(loginPasswordToggle, false);
    document.getElementById("auth-submit").textContent = login ? "Войти" : "Создать аккаунт";
    document.getElementById("auth-mode").value = mode;
    document.getElementById("tab-login").className = login ? "on" : "";
    document.getElementById("tab-reg").className = login ? "" : "on";
  }
  document.getElementById("tab-login").onclick = function () { setTab("login"); };
  document.getElementById("tab-reg").onclick = function () { setTab("register"); };

  document.getElementById("auth-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    var submit = document.getElementById("auth-submit");
    if (submit.disabled) return;
    submit.disabled = true;
    setMsg(authMsg, "Подожди…", false);
    var email = document.getElementById("email").value.trim();
    var password = loginPassword.value;
    var mode = document.getElementById("auth-mode").value;
    try {
      var res = mode === "register"
        ? await sb.auth.signUp({
          email: email,
          password: password,
          options: {
            data: { full_name: document.getElementById("reg-name").value.trim() },
            emailRedirectTo: confirmationUrl()
          }
        })
        : await sb.auth.signInWithPassword({ email: email, password: password });
      if (res.error) throw res.error;
      if (mode === "register" && !res.data.session) {
        setMsg(authMsg, "Открой письмо и подтверди email, чтобы продолжить.", false);
        return;
      }
      user = res.data.user || res.data.session?.user;
      if (!user) throw new Error("Не удалось войти. Попробуй ещё раз.");
      loginPassword.value = "";
      setPasswordVisibility(loginPasswordToggle, false);
      setMsg(authMsg, "", false);
      openCabinet();
    } catch (error) {
      setMsg(authMsg, mapError(error), true);
    } finally {
      submit.disabled = false;
    }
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
    window.LesichiSupportNotices?.stop();
    clearTimeout(telegramTimer);
    telegramCard.hidden = true;
    telegramLink.hidden = true;
    telegramLink.removeAttribute("href");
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
    if (recoveryPage && recoveryLink && !callbackError) {
      sb.auth.onAuthStateChange(function (event, session) {
        if (event !== "PASSWORD_RECOVERY" || session?.access_token !== callback.get("access_token")) return;
        var id = recoverySessionKey(session);
        if (uuid.test(id || "")) openPasswordReset(id);
      });
    }
    var session = await sb.auth.getSession();
    if (recoveryPage) {
      if (!callbackError && !recoveryLink) {
        var id = recoverySessionKey(session.data?.session);
        if (id && id === storedRecovery()) openPasswordReset(id);
      }
      // The SDK emits PASSWORD_RECOVERY after saving and loading the callback session.
      if (recoveryLink && !callbackError && !recoverySessionId) {
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
      }
      if (!recoverySessionId) resetLinkExpired();
      return;
    }
    user = session.data && session.data.session && session.data.session.user;
    if (user) openCabinet();
    else {
      show("auth");
      if (callbackError === "otp_expired") setMsg(authMsg, "Ссылка из письма устарела или уже использована. Если почта подтверждена, войди в кабинет.", true);
      else if (callbackError) setMsg(authMsg, "Не удалось подтвердить почту по ссылке. Попробуй войти.", true);
      else if (session.error) setMsg(authMsg, mapError(session.error), true);
    }
  }

  boot().catch(function (error) {
    show("auth");
    setMsg(authMsg, mapError(error), true);
  });
})();
