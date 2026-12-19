(function () {
  "use strict";

  var uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  function returnTarget(value) {
    if (value === "cabinet.html") return "profile.html#settings";
    if (["admin.html", "support.html", "speaker.html", "profile.html"].includes(value)) return value;
    if (value?.startsWith("profile.html?")) {
      var profile = new URLSearchParams(value.slice("profile.html?".length));
      var selected = profile.get("session");
      var handle = profile.get("u");
      var admin = profile.get("admin");
      var level = profile.get("level");
      if (uuid.test(selected || "")) return "profile.html?session=" + encodeURIComponent(selected);
      if (/^[a-z0-9_]{3,24}$/i.test(handle || "")) return "profile.html?u=" + encodeURIComponent(handle);
      if (/^[ABC][12]$/.test(level || "")) return "profile.html?level=" + level;
      return uuid.test(admin || "") ? "profile.html?admin=" + encodeURIComponent(admin) : "";
    }
    if (value?.startsWith("admin.html?")) {
      var adminParams = new URLSearchParams(value.slice("admin.html?".length));
      var client = adminParams.get("client");
      if (uuid.test(client || "")) return "admin.html?client=" + encodeURIComponent(client);
      var tab = adminParams.get("tab");
      if (!["overview", "sessions", "speakers", "packages", "promos", "bookings", "support", "clients", "payments", "funnel", "margin"].includes(tab)) return "";
      var destination = new URLSearchParams({ tab: tab });
      var sessionId = adminParams.get("session");
      var status = adminParams.get("status");
      if (["sessions", "bookings", "margin"].includes(tab) && uuid.test(sessionId || "")) destination.set("session", sessionId);
      if ((tab === "payments" && status === "pending") || (tab === "bookings" && status === "unmarked")) {
        destination.set("status", status);
      }
      if (tab === "support") {
        for (var key of ["thread", "customer"]) {
          var id = adminParams.get(key);
          if (uuid.test(id || "")) destination.set(key, id);
        }
      }
      if (tab === "sessions") {
        var week = adminParams.get("week");
        if (/^\d{4}-\d{2}-\d{2}$/.test(week || "")) destination.set("week", week);
        if (adminParams.get("create") === "1") destination.set("create", "1");
        if (adminParams.get("view") === "all") destination.set("view", "all");
      }
      return "admin.html?" + destination;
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
    if (value?.startsWith("cabinet.html?")) {
      var session = new URLSearchParams(value.slice("cabinet.html?".length)).get("session");
      return uuid.test(session || "") ? meeting(session) : "";
    }
    if (!value || !value.startsWith("order.html?")) return "";
    var offer = new URLSearchParams(value.slice("order.html?".length));
    var pack = offer.get("pack");
    var promo = offer.get("promo");
    var session = offer.get("session");
    if (!pack) return "";
    return "order.html?pack=" + encodeURIComponent(pack) +
      (/^[A-Z0-9][A-Z0-9_-]{2,31}$/i.test(promo || "") ? "&promo=" + encodeURIComponent(promo.toUpperCase()) : "") +
      (uuid.test(session || "") ? "&session=" + encodeURIComponent(session) : "");
  }

  function target(value) {
    var linkedView = typeof value === "string" && value.match(/^(profile\.html(?:\?[^#]*)?)#(overview|meetings|achievements|friends|settings)$/);
    if (!linkedView) return returnTarget(value);
    var destination = returnTarget(linkedView[1]);
    return destination ? destination + "#" + linkedView[2] : "";
  }

  function meeting(session) {
    return uuid.test(session || "") ? "profile.html?session=" + encodeURIComponent(session) + "#meetings" : "profile.html#meetings";
  }

  window.LesichiAccountReturn = { target: target, meeting: meeting };

  // Explain the existing validated return route without storing personal data.
  if (typeof document === "undefined") return;
  var intro = document.getElementById("login-journey");
  if (!intro || window.LesichiWebpayTest) return;
  var params = new URLSearchParams(location.search);
  if (params.get("recovery") === "1" || new URLSearchParams(location.hash.slice(1)).get("type") === "recovery") return;
  var route = target(params.get("next"));
  if (route.startsWith("order.html?")) {
    var order = new URLSearchParams(route.slice("order.html?".length));
    var names = new Map([["single", "1 встреча"], ["pack4", "4 встречи"], ["pack8", "8 встреч"]]);
    var choice = names.get(order.get("pack")) || "Выбранный тариф";
    intro.textContent = choice + " · Войди или зарегистрируйся, чтобы продолжить оформление." +
      (order.has("promo") ? " Промокод проверим в заказе." : "") +
      (order.has("session") ? " Встречу запомнили. После оплаты подтверди запись, если останутся места." : "");
    var change = document.getElementById("login-change-pack");
    if (change) {
      change.href = "index.html" + (order.has("session") ? "?session=" + encodeURIComponent(order.get("session")) : "") + "#pricing";
      change.hidden = false;
    }
  } else if (route.startsWith("profile.html?session=") || (!route && uuid.test(params.get("session") || ""))) {
    intro.textContent = "Войди или зарегистрируйся, чтобы вернуться к выбранной встрече. Для брони нужно занятие на балансе.";
  }
})();
