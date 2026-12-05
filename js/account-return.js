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
      return ["sessions", "speakers", "packages", "promos", "bookings", "leads", "clients", "payments"].includes(tab)
        ? "admin.html?tab=" + tab : "";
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
})();
