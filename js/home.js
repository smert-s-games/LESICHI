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
      return '<div class="card speaker reveal visible"><div class="speaker-av ' + tones[i % 3] + '">' + letter +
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
  async function loadPrices() {
    try {
      var prices = await api.read("packages", {
        select: "code,title,sessions_count,price_byn", is_active: "eq.true", order: "price_byn"
      });
      if (!prices.length) {
        box.textContent = "Доступных пакетов пока нет.";
        return;
      }
      box.innerHTML = prices.map(function (p, i) {
        var hot = i === 1;
        return '<div class="price-card reveal visible' + (hot ? " hot" : "") + '">' +
          (hot ? '<div class="badge">Оптимально</div>' : "") +
          "<h3>" + esc(p.title) + '</h3><div class="price-num">' + esc(p.price_byn) +
          ' <span>BYN</span></div><div class="price-desc">' + esc(p.sessions_count) +
          ' созвон(а)</div><a href="order.html?pack=' + encodeURIComponent(p.code) +
          '" class="btn' + (hot ? "" : " btn-ghost") + '" style="width:100%;justify-content:center">' +
          (hot ? "Взять" : "Выбрать") + "</a></div>";
      }).join("");
    } catch {
      box.innerHTML = '<p>Не удалось загрузить тарифы. <button type="button" class="btn btn-ghost">Повторить</button></p>';
      box.querySelector("button").addEventListener("click", function () {
        box.textContent = "Загружаем тарифы…";
        loadPrices();
      });
    }
  }
  loadPrices();
})();
