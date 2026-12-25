(function () {
  var cfg = window.LESICHI_SUPABASE || {};
  var webpayTest = window.LesichiWebpayTest;
  var sb = null;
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
  var next = LesichiAccountReturn.target(params.get("next"));

  var setupEl = document.getElementById("setup");
  var authEl = document.getElementById("auth");
  var authMsg = document.getElementById("auth-msg");
  var loginPassword = document.getElementById("password");
  var loginPasswordToggle = document.querySelector('.password-toggle[aria-controls="password"]');
  var recoverEl = document.getElementById("recover");
  var recoverEmail = document.getElementById("recover-email");
  var recoverStatus = document.getElementById("recover-status");
  var resetEl = document.getElementById("reset");
  var resetStatus = document.getElementById("reset-status");
  var mfaEl = document.getElementById("mfa");
  var mfaStart = document.getElementById("mfa-start");
  var mfaForm = document.getElementById("mfa-form");
  var mfaStatus = document.getElementById("mfa-status");
  var mfaCancel = document.getElementById("mfa-cancel");

  function confirmationUrl() {
    var url = new URL("cabinet.html", location.href);
    if (selectedSession) url.searchParams.set("session", selectedSession);
    if (next) url.searchParams.set("next", next);
    url.searchParams.set("profile_setup", "1");
    return url.href;
  }

  if (webpayTest) {
    document.getElementById("tab-reg").hidden = true;
    document.getElementById("forgot-password").hidden = true;
  }

  function openProfile(newAccount) {
    var destination = next || (selectedSession ? LesichiAccountReturn.meeting(selectedSession) : "");
    if (newAccount || params.get("profile_setup") === "1") {
      var onboarding = new URL("profile.html", location.href);
      onboarding.searchParams.set("setup", "1");
      if (destination) onboarding.searchParams.set("next", destination);
      location.replace(onboarding);
      return;
    }
    location.replace(webpayTest?.url(destination || "order.html?pack=pack4") || destination || "profile.html");
  }

  function show(el) {
    setupEl.hidden = el !== "setup";
    authEl.hidden = el !== "auth";
    recoverEl.hidden = el !== "recover";
    resetEl.hidden = el !== "reset";
    mfaEl.hidden = el !== "mfa";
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
    if (err?.code === "email_not_confirmed" || /email not confirmed/i.test(m)) return "Подтверди почту по ссылке из письма.";
    if (m.indexOf("Invalid login") !== -1) return "Неверная почта или пароль";
    if (m.indexOf("User already registered") !== -1) return "Такой email уже зарегистрирован";
    return m;
  }

  function ready() {
    return cfg.url && cfg.anonKey && window.supabase;
  }

  document.getElementById("retry-setup").addEventListener("click", function () { location.reload(); });

  async function continueSignIn(session, newAccount) {
    if (!session?.user) throw new Error("Не удалось войти. Попробуй ещё раз.");
    var assurance = await sb.auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
    if (assurance.error) throw assurance.error;
    var needsCode = assurance.data.currentLevel !== "aal2" && assurance.data.nextLevel === "aal2";
    var setup = false;
    if (!needsCode && params.get("mfa") === "setup") {
      var admin = await sb.from("admin_users").select("user_id").eq("user_id", session.user.id).maybeSingle();
      if (admin.error) throw admin.error;
      setup = Boolean(admin.data) && assurance.data.nextLevel !== "aal2";
    }
    if (!needsCode && !setup) {
      openProfile(newAccount);
      return;
    }
    var factors = await sb.auth.mfa.listFactors();
    if (factors.error) throw factors.error;
    showMfa(factors.data, setup, newAccount);
  }

  function showMfa(factors, setup, newAccount) {
    var instructions = document.getElementById("mfa-instructions");
    var key = document.getElementById("mfa-secret");
    var code = document.getElementById("mfa-code");
    var submit = mfaForm.querySelector('button[type="submit"]');
    var factorId = factors.totp[0]?.id;
    instructions.textContent = factorId
      ? "Введи код из приложения-аутентификатора."
      : setup ? "Подключи приложение-аутентификатор для защиты аккаунта."
        : "Подтверждённый код из приложения недоступен. Обратись в поддержку.";
    mfaStart.hidden = Boolean(factorId) || !setup;
    mfaForm.hidden = !factorId;
    show("mfa");
    (factorId ? code : setup ? mfaStart : mfaCancel).focus();

    mfaStart.onclick = async function () {
      mfaStart.disabled = mfaCancel.disabled = true;
      setMsg(mfaStatus, "", false);
      try {
        for (var factor of factors.all) {
          if (factor.factor_type !== "totp" || factor.status !== "unverified") continue;
          var removed = await sb.auth.mfa.unenroll({ factorId: factor.id });
          if (removed.error) throw removed.error;
        }
        var enrolled = await sb.auth.mfa.enroll({ factorType: "totp", issuer: "LESICHI" });
        if (enrolled.error) throw enrolled.error;
        factorId = enrolled.data.id;
        key.value = enrolled.data.totp.secret;
        document.getElementById("mfa-key").hidden = false;
        instructions.textContent = "Добавь ключ в приложение-аутентификатор и введи код, который оно покажет.";
        mfaStart.hidden = true;
        mfaForm.hidden = false;
        code.focus();
      } catch {
        setMsg(mfaStatus, "Не удалось подключить приложение. Обнови страницу и попробуй снова.", true);
      } finally {
        mfaStart.disabled = mfaCancel.disabled = false;
      }
    };

    mfaForm.onsubmit = async function (event) {
      event.preventDefault();
      if (!factorId || submit.disabled) return;
      submit.disabled = mfaCancel.disabled = true;
      setMsg(mfaStatus, "Проверяем код…", false);
      try {
        var verified = await sb.auth.mfa.challengeAndVerify({ factorId: factorId, code: code.value });
        if (verified.error) throw verified.error;
        openProfile(newAccount);
      } catch {
        setMsg(mfaStatus, "Код не принят. Введи новый код из приложения.", true);
        code.select();
      } finally {
        submit.disabled = mfaCancel.disabled = false;
      }
    };

    mfaCancel.onclick = async function () {
      mfaCancel.disabled = submit.disabled = mfaStart.disabled = true;
      try {
        var result = await sb.auth.signOut({ scope: "local" });
        if (result.error) throw result.error;
        location.reload();
      } catch {
        setMsg(mfaStatus, "Не удалось выйти. Попробуй ещё раз.", true);
      } finally {
        mfaCancel.disabled = submit.disabled = mfaStart.disabled = false;
      }
    };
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
    url.searchParams.delete("profile_setup");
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
    history.replaceState(history.state, "", new URL("login.html", location.href));
    requestPasswordReset("Ссылка устарела или уже использована. Запроси новую.");
  }

  function openPasswordReset(sessionId) {
    rememberRecovery(sessionId);
    const url = new URL(recoveryUrl());
    history.replaceState(history.state, "", new URL("login.html" + url.search, location.href));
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
    if (Array.from(password.value).length < 8) {
      setMsg(resetStatus, "Используй не менее 8 символов.", true);
      password.focus();
      return;
    }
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
      var destination = new URL(recoveryUrl());
      destination.searchParams.delete("recovery");
      history.replaceState(history.state, "", new URL("login.html" + destination.search, location.href));
      form.reset();
      form.querySelectorAll(".password-toggle").forEach(function (button) {
        setPasswordVisibility(button, false);
      });
      form.hidden = true;
      setMsg(resetStatus, "Пароль изменён.", false);
      var proceed = document.getElementById("reset-continue");
      proceed.href = destination.href;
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
    loginPassword.minLength = login ? 6 : 8;
    document.getElementById("password-hint").hidden = login;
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
    if (document.getElementById("auth-mode").value === "register" && Array.from(loginPassword.value).length < 8) {
      setMsg(authMsg, "Используй не менее 8 символов.", true);
      loginPassword.focus();
      return;
    }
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
            data: { full_name: document.getElementById("reg-name").value.trim(),
              entry_page: window.LesichiSiteAccount?.entryPage?.() },
            emailRedirectTo: confirmationUrl()
          }
        })
        : await sb.auth.signInWithPassword({ email: email, password: password });
      if (res.error) throw res.error;
      if (mode === "register" && !res.data.session) {
        setMsg(authMsg, "Открой письмо и подтверди email, чтобы продолжить.", false);
        return;
      }
      loginPassword.value = "";
      setPasswordVisibility(loginPasswordToggle, false);
      setMsg(authMsg, "", false);
      await continueSignIn(res.data.session, mode === "register");
    } catch (error) {
      setMsg(authMsg, mapError(error), true);
    } finally {
      submit.disabled = false;
    }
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
    if (session.data?.session?.user) await continueSignIn(session.data.session);
    else {
      show("auth");
      if (callbackError === "otp_expired") setMsg(authMsg, "Ссылка из письма устарела или уже использована. Если почта подтверждена, войди в профиль.", true);
      else if (callbackError) setMsg(authMsg, "Не удалось подтвердить почту по ссылке. Попробуй войти.", true);
      else if (session.error) setMsg(authMsg, mapError(session.error), true);
    }
  }

  boot().catch(function (error) {
    show("auth");
    setMsg(authMsg, mapError(error), true);
  });
})();
