(function () {
  var api = window.LesichiPublicData;

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  var box = document.getElementById("price-list");
  var promo = document.getElementById("promo-dialog");
  var promoOpen = document.getElementById("promo-open");
  var promoPacks = document.getElementById("promo-package");
  var promoNext = document.getElementById("promo-next");
  var requestedSession = new URLSearchParams(location.search).get("session");
  var session = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestedSession || "") ? requestedSession : null;
  var bookingField = document.getElementById("promo-session");
  if (session) {
    bookingField.value = session;
    bookingField.disabled = false;
  }
  promoOpen.onclick = function () { promo.showModal(); };
  document.getElementById("promo-close").onclick = function () { promo.close(); };
  var promoInput = document.getElementById("promo-input");
  promoInput.oninput = function () { promoInput.setCustomValidity(""); };
  promo.querySelector("form").onsubmit = function (event) {
    promoInput.value = promoInput.value.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(promoInput.value)) {
      event.preventDefault();
      promoInput.setCustomValidity("Введи 3–32 латинских символа, цифры, дефис или подчёркивание.");
      promoInput.reportValidity();
    }
  };

  function showPromoPacks(prices, empty) {
    promoPacks.replaceChildren(new Option(prices.length ? "Выбери пакет" : empty, ""));
    prices.forEach(function (pack) {
      promoPacks.add(new Option(LesichiPackageLabel(pack.sessions_count) + " · " + pack.price_byn + " BYN", pack.code));
    });
    promoOpen.disabled = promoPacks.disabled = promoNext.disabled = !prices.length;
  }

  async function loadPrices() {
    box.setAttribute("aria-busy", "true");
    try {
      var prices = await api.read("packages", {
        select: "code,sessions_count,price_byn", is_active: "eq.true", order: "price_byn"
      });
      if (!prices.length) {
        box.textContent = "Доступных тарифов пока нет.";
        showPromoPacks([], "Доступных тарифов пока нет");
        return;
      }
      showPromoPacks(prices);
      box.innerHTML = prices.map(function (p, i) {
        var hot = i === 1;
        return '<div class="price-card' + (hot ? " hot" : "") + '">' +
          (hot ? '<div class="badge">Оптимально</div>' : "") +
          "<h3>" + esc(LesichiPackageLabel(p.sessions_count)) + '</h3><div class="price-num">' + esc(p.price_byn) +
          ' <span>BYN</span></div><a href="order.html?pack=' + encodeURIComponent(p.code) +
          (session ? '&amp;session=' + encodeURIComponent(session) : '') +
          '" class="btn' + (hot ? "" : " btn-ghost") + '">' +
          (hot ? "Взять" : "Выбрать") + "</a></div>";
      }).join("");
    } catch {
      showPromoPacks([], "Не удалось загрузить пакеты");
      box.innerHTML = '<p>Не удалось загрузить тарифы. <button type="button" class="btn btn-ghost">Повторить</button></p>';
      box.querySelector("button").addEventListener("click", function () {
        this.disabled = true;
        loadPrices();
      });
    } finally {
      box.removeAttribute("aria-busy");
    }
  }
  loadPrices();
})();
