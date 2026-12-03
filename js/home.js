(function () {
  var api = window.LesichiPublicData;

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  api?.read("speakers", { select: "name,origin,bio,topic", is_active: "eq.true" })
    .then(function (rows) {
      var people = rows.map(function (p) {
        return { name: p.name, room: p.origin || p.topic || "", bio: p.bio || "" };
      });
      if (!people.length) return fillSpeakersFromSessions();
      showSpeakers(people);
    }).catch(function () { return fillSpeakersFromSessions(); });

  function showSpeakers(people) {
    var box = document.getElementById("speaker-list");
    if (!box || !people.length) return;
    for (var i = people.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = people[i];
      people[i] = people[j];
      people[j] = tmp;
    }
    var tones = ["s1", "s2", "s3"];
    box.innerHTML = people.slice(0, 3).map(function (p, i) {
      var letter = esc(p.name.charAt(0).toUpperCase());
      var room = p.room ? '<div class="from">' + esc(p.room) + "</div>" : "";
      var bio = p.bio ? "<p>" + esc(p.bio) + "</p>" : "";
      return '<div class="card speaker"><div class="speaker-av ' + tones[i % 3] + '" aria-hidden="true">' + letter +
        "</div><h3>" + esc(p.name) + "</h3>" + room + bio + "</div>";
    }).join("");
  }

  function fillSpeakersFromSessions() {
    return api.read("sessions", { select: "speaker_name,room", speaker_name: "not.is.null" }).then(function (rows) {
      var seen = new Set();
      var people = [];
      rows.forEach(function (row) {
        var name = (row.speaker_name || "").trim();
        if (!name || seen.has(name.toLowerCase())) return;
        seen.add(name.toLowerCase());
        people.push({ name: name, room: row.room || "", bio: "" });
      });
      showSpeakers(people);
    }).catch(function () { /* The page can still show its static club information. */ });
  }

  var box = document.getElementById("price-list");
  var promo = document.getElementById("promo-dialog");
  var promoPacks = document.getElementById("promo-package");
  var promoNext = document.getElementById("promo-next");
  document.getElementById("promo-open").onclick = function () { promo.showModal(); };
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
    promoPacks.disabled = promoNext.disabled = !prices.length;
  }

  async function loadPrices() {
    try {
      var prices = await api.read("packages", {
        select: "code,sessions_count,price_byn", is_active: "eq.true", order: "price_byn"
      });
      if (!prices.length) {
        box.textContent = "Доступных пакетов пока нет.";
        showPromoPacks([], "Доступных пакетов пока нет");
        return;
      }
      showPromoPacks(prices);
      box.innerHTML = prices.map(function (p, i) {
        var hot = i === 1;
        return '<div class="price-card' + (hot ? " hot" : "") + '">' +
          (hot ? '<div class="badge">Оптимально</div>' : "") +
          "<h3>" + esc(LesichiPackageLabel(p.sessions_count)) + '</h3><div class="price-num">' + esc(p.price_byn) +
          ' <span>BYN</span></div><a href="order.html?pack=' + encodeURIComponent(p.code) +
          '" class="btn' + (hot ? "" : " btn-ghost") + '">' +
          (hot ? "Взять" : "Выбрать") + "</a></div>";
      }).join("");
    } catch {
      showPromoPacks([], "Не удалось загрузить пакеты");
      box.innerHTML = '<p>Не удалось загрузить тарифы. <button type="button" class="btn btn-ghost">Повторить</button></p>';
      box.querySelector("button").addEventListener("click", function () {
        box.textContent = "Загружаем тарифы…";
        loadPrices();
      });
    }
  }
  loadPrices();
})();
