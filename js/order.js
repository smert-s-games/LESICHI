(function () {
  "use strict";

  const byId = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const key = params.get("pack") || "pack4";
  const sessionParam = params.get("session");
  const selectedSession = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionParam || "")
    ? sessionParam.toLowerCase() : null;
  const config = window.LESICHI_SUPABASE;
  const webpayTest = window.LesichiWebpayTest;
  const db = config?.url && config.anonKey && window.supabase?.createClient(config.url, config.anonKey);
  const form = byId("form");
  const submit = byId("order-submit");
  const status = byId("msg");
  const promoForm = byId("checkout-promo");
  const promoField = byId("checkout-code");
  const promoStatus = byId("checkout-promo-status");
  const promoApply = promoForm.querySelector('button[type="submit"]');
  const promoRemove = byId("promo-remove");
  const webpayPreview = byId("webpay-preview-open");
  const webpayDialog = byId("webpay-preview");
  const webpayActions = byId("webpay-simulator-actions");
  const webpayRepeat = byId("webpay-repeat");
  const webpaySimulator = config?.url?.replace(/\/$/, "") === "https://krgpgsxpkdghlcccvcal.supabase.co";
  const protectedCheckout = config?.url?.replace(/\/$/, "") === "https://jmwzomkmxxridgtixdvb.supabase.co"
    && location.hostname === "smert-s-games.github.io";
  const showWebpayPreview = webpaySimulator || config?.webpayDemo === true
    || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const decimal = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
  const normalize = value => value.trim().toUpperCase();
  const valid = value => /^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(value);
  let pack;
  let quote;
  let pending;
  let checking = false;
  let saving = false;
  let testingOutcome = null;

  promoField.value = normalize(params.get("promo") || "");
  if (webpayTest) {
    document.querySelector(".page-sub").textContent = "Оформи тестовый заказ и выбери результат в симуляторе.";
    submit.hidden = true;
  }
  webpayPreview.hidden = !showWebpayPreview;
  webpayActions.hidden = !webpaySimulator;
  if (webpaySimulator) {
    byId("payment-heading").textContent = "Тестовый режим WEBPAY";
    webpayPreview.textContent = "Открыть симулятор WEBPAY";
    byId("webpay-checkout-note").textContent = "Тестовая оплата доступна в симуляторе.";
    byId("webpay-preview-note").textContent = "Результат сохранится в тестовой базе. Деньги не списываются, данные карты не нужны.";
  }

  function checkoutUrl() {
    const query = new URLSearchParams({ pack: key });
    if (selectedSession) query.set("session", selectedSession);
    const code = normalize(promoField.value);
    if (valid(code)) query.set("promo", code);
    return "order.html?" + query;
  }

  function toLogin() {
    const login = "login.html?next=" + encodeURIComponent(checkoutUrl());
    location.replace(webpayTest?.url(login) || login);
  }

  function message(node, text, error = false) {
    node.textContent = text;
    node.style.color = error ? "#B42318" : "";
  }

  function friendly(error) {
    const errors = {
      "invalid promo": "Такого промокода нет. Проверь код или убери его.",
      "promo used": "Этот промокод уже применён к твоему заказу. Для другой покупки убери код или введи новый.",
      "promo expired": "Срок действия этого промокода закончился. Убери его или введи другой.",
      "promo exhausted": "Все применения этого промокода заняты. Убери его или введи другой.",
      "too many pending orders": "У тебя уже есть несколько неоплаченных заказов. Дождись подтверждения или напиши нам.",
      "unknown package": "Этот пакет сейчас недоступен. Выбери другой в разделе цен.",
      "paid package required": "Этот заказ нельзя оформить с нулевой суммой. Проверь пакет и промокод.",
      "checkout unavailable": "Сейчас не получается оформить заказ. Попробуй чуть позже или напиши в поддержку.",
      "verification unavailable": "Проверка временно недоступна. Попробуй ещё раз через минуту.",
      "checkout verification required": "Не удалось завершить проверку. Обнови страницу и попробуй снова."
    };
    return errors[error?.message] || "Не удалось выполнить запрос. Попробуй ещё раз.";
  }

  function gateError(text) {
    const gate = byId("gate");
    const note = document.createElement("p");
    note.className = "muted";
    note.textContent = text || "Не удалось загрузить оформление заказа.";
    const retry = document.createElement("button");
    retry.className = "btn ghost";
    retry.type = "button";
    retry.textContent = "Обновить";
    retry.onclick = () => location.reload();
    gate.replaceChildren(note, retry);
    gate.hidden = false;
  }

  function monitorPayment(uid, id, orderNumber, total) {
    const status = byId("payment-update");
    const button = byId("check-payment");
    let timer, busy = false, finished = false;
    function schedule() {
      clearTimeout(timer);
      if (!finished && !document.hidden) timer = setTimeout(check, 30000);
    }
    async function check() {
      if (busy || finished || document.hidden) return;
      button.disabled = busy = true;
      try {
        const { data, error } = await db.from("payments").select("status")
          .eq("user_id", uid).eq("id", id).abortSignal(AbortSignal.timeout(10000)).maybeSingle();
        if (error || !data) throw new Error();
        if (data.status === "pending") {
          status.textContent = "Оплата пока не подтверждена. Следующая проверка через 30 секунд.";
          return;
        }
        const paid = data.status === "paid";
        const label = paid ? "Оплата подтверждена" : data.status === "refunded" ? "Возврат оформлен" : "Статус заказа изменился";
        byId("done").querySelector("h2").textContent = label;
        byId("done-text").textContent = "Заказ" + orderNumber + " · " + decimal.format(total) + " BYN";
        status.textContent = paid
          ? "Оплата подтверждена. Перейди к встречам и подтверди запись, если есть свободные места."
          : label + ". Проверь баланс в профиле. Если деньги списались, обратись в поддержку до повторной покупки.";
        finished = button.hidden = true;
        document.removeEventListener("visibilitychange", check);
        window.removeEventListener("pageshow", check);
      } catch {
        status.textContent = "Не удалось обновить статус. Проверь заказ в профиле или повтори проверку через 30 секунд.";
      } finally {
        button.disabled = busy = false;
        schedule();
      }
    }
    button.hidden = false;
    status.textContent = "Ждём подтверждения оплаты. Проверяем статус каждые 30 секунд, пока страница открыта.";
    button.onclick = check;
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    schedule();
  }

  function getPack() {
    return db.from("packages").select("code,sessions_count,price_byn")
      .eq("code", key).eq("is_active", true).maybeSingle();
  }

  async function showMeeting() {
    const detail = byId("meeting-detail");
    const warning = text => {
      detail.dataset.warning = "true";
      detail.textContent = text;
    };
    try {
      const request = db.from("sessions_with_seats")
        .select("title,starts_at,speaker_name,level,seats_left,status")
        .gte("starts_at", new Date().toISOString());
      const query = selectedSession
        ? request.eq("id", selectedSession).in("status", ["open", "full"])
        : request.eq("status", "open").gt("seats_left", 0).order("starts_at").limit(1);
      const { data: meeting, error } = await query.abortSignal(AbortSignal.timeout(6000)).maybeSingle();
      if (error) throw error;
      if (!meeting) {
        warning(selectedSession
          ? "Выбранная встреча уже недоступна. Проверь другие даты перед покупкой."
          : "Сейчас нет встреч со свободными местами. Дата следующей встречи пока не выбрана.");
        return;
      }
      const date = new Intl.DateTimeFormat("ru-RU", {
        day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Minsk"
      }).format(new Date(meeting.starts_at));
      const label = selectedSession ? "Твой выбор" : "Ближайшая встреча со свободными местами";
      detail.textContent = [
        label + " — " + meeting.title, date + " по Минску",
        meeting.speaker_name || "Спикер уточняется", meeting.level
      ].filter(Boolean).join(" · ");
      if (meeting.status !== "open" || !(meeting.seats_left > 0)) {
        warning(detail.textContent + ". Свободных мест нет. Выбери другую встречу.");
      }
    } catch {
      warning("Не удалось проверить свободные места. Посмотри расписание перед покупкой.");
    }
  }

  function updateButtons() {
    const code = normalize(promoField.value);
    const busy = checking || saving;
    submit.disabled = !pack || busy || Boolean(code && quote?.code !== code);
    webpayPreview.disabled = submit.disabled;
    promoField.readOnly = busy;
    promoApply.disabled = busy || !code;
    promoRemove.disabled = busy;
    promoRemove.hidden = !code;
  }

  webpayPreview.onclick = () => {
    if (!showWebpayPreview || webpayPreview.disabled || !pack) return;
    const total = Number(quote?.total ?? pack.price_byn);
    if (!(total > 0)) return;
    const label = LesichiPackageLabel(quote?.sessions ?? pack.sessions_count);
    byId("webpay-preview-summary").textContent = label + " · " + decimal.format(total) + " BYN";
    webpayDialog.showModal();
  };

  function showPack() {
    if (!pack) { updateButtons(); return; }
    const price = quote?.price ?? pack.price_byn;
    const total = quote?.total ?? price;
    byId("pack-title").textContent = LesichiPackageLabel(quote?.sessions ?? pack.sessions_count);
    const currency = document.createElement("span");
    currency.textContent = "BYN";
    byId("pack-price").replaceChildren(decimal.format(total), " ", currency);
    byId("promo-breakdown").hidden = !quote;
    if (quote) {
      byId("promo-list-price").textContent = decimal.format(price) + " BYN";
      byId("promo-amount-label").textContent = "Скидка " + quote.percent + "%";
      const discount = Math.round((Number(price) - Number(total)) * 100) / 100;
      byId("promo-amount").textContent = "−" + decimal.format(discount) + " BYN";
    }
    updateButtons();
  }

  async function applyPromo() {
    const code = normalize(promoField.value);
    if (!pack || checking || !code) return false;
    promoField.value = code;
    quote = null;
    if (!valid(code)) {
      message(promoStatus, "В коде должно быть 3–32 латинских символа, цифры, дефис или подчёркивание.", true);
      showPack();
      return false;
    }
    checking = true;
    message(promoStatus, "Проверяем промокод…");
    showPack();
    try {
      const result = await db.rpc("promo_order_quote", { p_package: key, p_promo: code });
      if (result.error || !result.data) throw result.error || Error();
      if (!(Number(result.data.total) > 0)) throw new Error("paid package required");
      quote = result.data;
      // The quote was validated against the current catalog at the time of application.
      pack.price_byn = quote.price;
      pack.sessions_count = quote.sessions;
      history.replaceState(null, "", checkoutUrl());
      message(promoStatus, "Промокод " + quote.code + " применён к этому заказу.");
      return true;
    } catch (error) {
      message(promoStatus, friendly(error), true);
      return false;
    } finally {
      checking = false;
      showPack();
    }
  }

  promoForm.onsubmit = event => {
    event.preventDefault();
    if (!saving) applyPromo();
  };
  promoField.oninput = () => {
    quote = null;
    message(promoStatus, "");
    showPack();
  };
  promoRemove.onclick = () => {
    promoField.value = "";
    quote = null;
    history.replaceState(null, "", checkoutUrl());
    message(promoStatus, "Промокод убран.");
    showPack();
    promoField.focus();
  };

  async function boot() {
    if (!db) { gateError(); return; }
    try {
      const session = await db.auth.getSession();
      if (session.error) throw session.error;
      const user = session.data.session?.user;
      if (!user) { toLogin(); return; }
      window.LesichiSupportNotices?.start(db, user.id);
      const [offer, profile] = await Promise.all([
        getPack(),
        db.from("profiles").select("full_name,email,telegram").eq("id", user.id).maybeSingle()
      ]);
      if (offer.error || profile.error) throw offer.error || profile.error;
      pack = offer.data;
      if (!pack || !(Number(pack.price_byn) > 0)) {
        pack = null;
        byId("gate").innerHTML = '<p class="muted">Такого пакета нет или он сейчас недоступен. <a href="index.html#pricing">К ценам</a></p>';
        return;
      }
      byId("name").value = profile.data?.full_name || "";
      byId("email").value = profile.data?.email || user.email || "";
      byId("email").readOnly = true;
      byId("tg").value = profile.data?.telegram || "";
      await showMeeting();
      showPack();
      byId("gate").hidden = true;
      byId("order").hidden = false;
      if (promoField.value) await applyPromo();
    } catch { gateError(); }
  }

  async function refreshOffer() {
    const updated = await getPack();
    if (updated.error) throw updated.error;
    pack = Number(updated.data?.price_byn) > 0 ? updated.data : null;
    const code = normalize(promoField.value);
    if (pack && code) await applyPromo();
    else showPack();
  }

  async function simulateWebpay(accessToken, orderId, outcome) {
    const response = await fetch(config.url.replace(/\/$/, "") + "/functions/v1/webpay-simulator", {
      method: "POST",
      headers: { apikey: config.anonKey, Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, outcome })
    });
    if (!response.ok) throw new Error("webpay simulation failed");
    return response.json();
  }

  webpayActions.addEventListener("click", event => {
    const choice = event.target.closest("[data-webpay-outcome]");
    if (!webpaySimulator || !choice || saving) return;
    webpayDialog.close();
    if (!form.reportValidity()) return;
    testingOutcome = choice.dataset.webpayOutcome;
    form.requestSubmit();
  });

  async function protectionToken() {
    if (window.ymunToken) return window.ymunToken;
    return new Promise(resolve => {
      const read = () => {
        clearTimeout(timeout);
        window.removeEventListener("ymun:token", read);
        resolve(window.ymunToken || "");
      };
      const timeout = setTimeout(read, 2000);
      window.addEventListener("ymun:token", read, { once: true });
    });
  }

  async function orderRequest(outcome, accessToken) {
    const values = quote ? {
      p_package: key, p_promo: quote.code, p_price: Number(quote.price), p_sessions: quote.sessions,
      p_percent: quote.percent, p_total: Number(quote.total)
    } : {
      p_code: key, p_expected_price: Number(pack.price_byn), p_expected_sessions: pack.sessions_count
    };
    const signature = JSON.stringify([values, selectedSession, Boolean(outcome)]);
    if (pending?.signature !== signature) pending = {
      signature, id: crypto.randomUUID(), source: window.LesichiSiteAccount?.readOrderSource?.() || null
    };
    const checkout = {
      p_code: key, p_price: Number(quote?.price ?? pack.price_byn),
      p_sessions: quote?.sessions ?? pack.sessions_count, p_request_id: pending.id,
      p_session_id: selectedSession, p_promo: quote?.code ?? null, p_percent: quote?.percent ?? null,
      p_total: quote ? Number(quote.total) : null
    };
    if (protectedCheckout) {
      const response = await fetch(config.url.replace(/\/$/, "") + "/functions/v1/protected-checkout", {
        method: "POST",
        headers: { apikey: config.anonKey, Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
        body: JSON.stringify({ checkout: { ...checkout, p_source: pending.source }, ymun_token: await protectionToken() })
      });
      const result = await response.json();
      return response.ok ? { data: result } : { error: result };
    }
    if (pending.source || outcome) {
      const result = await db.rpc("create_checkout_order", { ...checkout, p_source: pending.source });
      if (result.error?.code !== "PGRST202") return result;
    }
    if (selectedSession) {
      const result = await db.rpc("create_order_for_session", checkout);
      if (result.error?.code !== "PGRST202") return result;
    }
    return db.rpc(quote ? "create_promo_order" : "create_order", { ...values, p_request_id: pending.id });
  }

  form.onsubmit = async event => {
    event.preventDefault();
    const outcome = testingOutcome;
    testingOutcome = null;
    if (submit.disabled || !pack || (webpayTest && !outcome)) return;
    saving = true;
    updateButtons();
    message(status, "Оформляем заказ…");
    try {
      const session = await db.auth.getSession();
      if (session.error) throw session.error;
      const user = session.data.session?.user;
      if (!user) { toLogin(); return; }
      const saved = await db.from("profiles").update({
        full_name: byId("name").value.trim(),
        telegram: byId("tg").value.trim()
      }).eq("id", user.id);
      if (saved.error) throw saved.error;
      const result = await orderRequest(outcome, session.data.session.access_token);
      if (result.error?.message === "offer changed") {
        await refreshOffer();
        message(status, pack
          ? "Условия заказа изменились. Проверь обновлённую сумму и подтверди заказ снова."
          : friendly({ message: "unknown package" }), true);
        return;
      }
      if (result.error) throw result.error;
      window.LesichiSiteAccount?.clearOrderSource?.(pending?.source);

      if (outcome) {
        const payment = await simulateWebpay(session.data.session.access_token, result.data, outcome);
        if (payment.status === "pending") {
          message(status, "Тестовый заказ создан. Открой симулятор снова, чтобы подтвердить или отклонить оплату.");
          return;
        }
        byId("order").hidden = true;
        byId("done").hidden = false;
        byId("done").querySelector("h2").textContent = payment.status === "paid" ? "Тестовая оплата подтверждена" : "Тестовая оплата отклонена";
        byId("done-text").textContent = payment.status === "paid"
          ? "Проверь начисленные занятия в тестовом профиле."
          : "Занятия не начислены. Для новой попытки снова открой оформление заказа.";
        const meetings = selectedSession ? "profile.html?session=" + encodeURIComponent(selectedSession) + "#meetings" : "profile.html#meetings";
        byId("order-done-meetings").href = webpayTest?.url(meetings) || meetings;
        byId("webpay-repeat-row").hidden = payment.status !== "paid";
        webpayRepeat.onclick = async () => {
          webpayRepeat.disabled = true;
          try {
            const currentSession = await db.auth.getSession();
            if (currentSession.error || !currentSession.data.session) { toLogin(); return; }
            const repeated = await simulateWebpay(currentSession.data.session.access_token, result.data, "paid");
            message(byId("webpay-repeat-status"), repeated.duplicate
              ? "Повтор получен. Баланс остался прежним."
              : "Сервер подтвердил тестовую оплату.");
          } catch {
            message(byId("webpay-repeat-status"), "Не удалось повторить подтверждение.", true);
          } finally {
            webpayRepeat.disabled = false;
          }
        };
        return;
      }

      const total = Number(quote?.total ?? pack.price_byn);
      const count = quote?.sessions ?? pack.sessions_count;
      byId("order").hidden = true;
      byId("done").hidden = false;
      const orderNumber = typeof result.data === "string" && /^[0-9a-f]{8}-/i.test(result.data)
        ? " №" + result.data.slice(0, 8).toUpperCase() : "";
      byId("done-text").textContent = "Заказ" + orderNumber + " оформлен. Пакет — " + LesichiPackageLabel(count) + ". " +
        "К оплате " + decimal.format(total) + " BYN. Мы пришлём реквизиты в Telegram или на почту." +
        " Занятия появятся в профиле после подтверждения оплаты.";
      if (orderNumber) monitorPayment(user.id, result.data, orderNumber, total);
      if (selectedSession) {
        const returnLink = byId("order-done-meetings");
        returnLink.href = "profile.html?session=" + encodeURIComponent(selectedSession) + "#meetings";
        returnLink.textContent = "К выбранной встрече";
        byId("done-text").append(" После начисления занятий сможешь подтвердить запись, если будут места.");
      }
    } catch (error) {
      if (["invalid promo", "promo used", "promo expired", "promo exhausted"].includes(error?.message)) {
        quote = null;
        showPack();
        message(promoStatus, friendly(error), true);
      }
      if (error?.message === "unknown package") pack = null;
      message(status, error?.message === "webpay simulation failed"
        ? "Не удалось завершить тестовую оплату. Открой симулятор и повтори запрос."
        : friendly(error), true);
    } finally {
      saving = false;
      updateButtons();
    }
  };

  boot();
})();
