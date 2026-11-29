(function () {
  var key = new URLSearchParams(location.search).get("pack") || "pack4";
  var here = "order.html?pack=" + encodeURIComponent(key);
  var pack = null;
  var requestId;

  var cfg = window.LESICHI_SUPABASE || {};
  var sb = (cfg.url && cfg.anonKey && window.supabase)
    ? window.supabase.createClient(cfg.url, cfg.anonKey)
    : null;

  function toLogin() {
    location.replace("cabinet.html?next=" + encodeURIComponent(here));
  }

  function plural(n) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return "созвон";
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return "созвона";
    return "созвонов";
  }

  function friendly(err) {
    var m = (err && err.message) || "";
    if (!m || /failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout/i.test(m)) {
      return "Сервис временно недоступен. Попробуй ещё раз через несколько минут.";
    }
    return m;
  }

  function showGateError(text) {
    var gate = document.getElementById("gate");
    gate.hidden = false;
    gate.innerHTML = "";
    var p = document.createElement("p");
    p.className = "muted";
    p.textContent = text || "Сервис временно недоступен. Попробуй ещё раз через несколько минут. ";
    var b = document.createElement("button");
    b.type = "button";
    b.className = "btn";
    b.textContent = "Обновить";
    b.addEventListener("click", function () { location.reload(); });
    gate.appendChild(p);
    gate.appendChild(b);
  }

  async function boot() {
    try {
      await bootInner();
    } catch (e) {
      showGateError();
    }
  }

  function getPack() {
    return sb.from("packages").select("code,title,sessions_count,price_byn")
      .eq("code", key).eq("is_active", true).maybeSingle();
  }

  function showPack() {
    document.getElementById("pack-title").textContent = pack.title;
    document.getElementById("pack-price").innerHTML = Number(pack.price_byn) + " <span>BYN</span>";
    document.getElementById("pack-meta").textContent =
      pack.sessions_count + " " + plural(pack.sessions_count) + " по 60 минут · группа до 6";
  }

  async function bootInner() {
    if (!sb) {
      showGateError();
      return;
    }
    var session = await sb.auth.getSession();
    if (session.error) throw session.error;
    var user = session.data && session.data.session && session.data.session.user;
    if (!user) {
      toLogin();
      return;
    }

    window.LesichiSupportNotices?.start(sb, user.id);

    // Цена и состав берутся из базы, чтобы совпадать с тем, что спишет сервер
    var [packRes, profile] = await Promise.all([
      getPack(),
      sb.from("profiles").select("full_name,email,telegram").eq("id", user.id).maybeSingle()
    ]);
    if (packRes.error || profile.error) { showGateError(); return; }
    pack = packRes.data;
    var gate = document.getElementById("gate");
    if (!pack) {
      gate.innerHTML = "<p class='muted'>Такого пакета нет или он сейчас недоступен. <a href='index.html#pricing'>К ценам</a></p>";
      return;
    }
    showPack();

    var p = profile.data || {};
    document.getElementById("name").value = p.full_name || "";
    var email = document.getElementById("email");
    email.value = p.email || user.email || "";
    email.readOnly = true;
    document.getElementById("tg").value = p.telegram || "";
    gate.hidden = true;
    document.getElementById("order").hidden = false;
  }

  document.getElementById("form").addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!pack) return;
    var msg = document.getElementById("msg");
    var btn = e.target.querySelector("button[type=submit]");
    if (btn.disabled) return;
    msg.style.color = "#2B1B5E";
    msg.textContent = "Оформляю заказ…";
    btn.disabled = true;

    try {
      var session = await sb.auth.getSession();
      if (session.error) throw session.error;
      var user = session.data.session?.user;
      if (!user) { toLogin(); return; }
      var saved = await sb.from("profiles").update({
        full_name: document.getElementById("name").value.trim(),
        telegram: document.getElementById("tg").value.trim()
      }).eq("id", user.id);
      if (saved.error) throw saved.error;

      requestId ||= crypto.randomUUID();
      var res = await sb.rpc("create_order", {
        p_code: pack.code,
        p_expected_price: Number(pack.price_byn),
        p_expected_sessions: pack.sessions_count,
        p_request_id: requestId
      });
      if (res.error?.message === "offer changed") {
        var updated = await getPack();
        if (updated.error) throw updated.error;
        pack = updated.data;
        requestId = null;
        if (!pack) throw new Error("Этот пакет больше недоступен.");
        showPack();
        throw new Error("Условия пакета обновились. Проверь сумму и количество занятий, затем подтверди заказ снова.");
      }
      if (res.error) throw res.error;

      document.getElementById("order").hidden = true;
      document.getElementById("done").hidden = false;
      document.getElementById("done-text").textContent =
        "Заказ «" + pack.title + "» на " + Number(pack.price_byn) + " BYN создан. " +
        "Мы свяжемся с тобой в Telegram или по почте и пришлём реквизиты. " +
        "Занятия появятся в кабинете сразу после подтверждения оплаты.";
    } catch (error) {
      msg.style.color = "#B42318";
      msg.textContent = error.message === "too many pending orders"
        ? "У тебя уже есть несколько неоплаченных заказов. Дождись подтверждения или напиши нам."
        : friendly(error);
      if (error.message === "unknown package") {
        pack = null;
        msg.textContent = "Этот пакет больше недоступен.";
      }
      btn.disabled = !pack;
    }
  });

  boot();
})();
