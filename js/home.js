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
      box.innerHTML = prices.map(function (p) {
        return '<div class="price-card">' +
          "<h3>" + esc(LesichiPackageLabel(p.sessions_count)) + '</h3><div class="price-num">' + esc(p.price_byn) +
          ' <span>BYN</span></div><p>' + (Number(p.price_byn) / p.sessions_count).toLocaleString('ru', { maximumFractionDigits: 2, minimumFractionDigits: Number(p.price_byn) % p.sessions_count ? 2 : 0 }) + ' BYN за встречу</p><a href="order.html?pack=' + encodeURIComponent(p.code) +
          (session ? '&amp;session=' + encodeURIComponent(session) : '') +
          '" class="btn btn-ghost">Выбрать ' + esc(LesichiPackageLabel(p.sessions_count)) + '</a></div>';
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
  const note = document.getElementById("dates-note");
  if (note) api.read("sessions_with_seats", {
    select: "id", status: "eq.open", starts_at: "gt." + new Date().toISOString(),
    seats_left: "gt.0", limit: 1
  }).then(rows => {
    if (!rows.length) note.innerHTML = 'Сейчас нет встреч со свободными местами. Дождись новых дат перед покупкой. <a href="https://t.me/lesichi_club">Следить за анонсами в Telegram</a>';
  }).catch(() => { note.textContent = "Не удалось проверить даты. Перед покупкой уточни расписание в поддержке."; });
})();
