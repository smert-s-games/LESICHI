(function () {
  "use strict";

  const primaryZones = {
    "Europe/Minsk": "Минск",
    "Europe/Moscow": "Москва",
    "Europe/Kyiv": "Киев",
    "Europe/Warsaw": "Варшава",
    "Europe/Berlin": "Берлин",
    "Europe/London": "Лондон",
    UTC: "UTC"
  };

  function fillZones(select, current) {
    const currentZone = current || "Europe/Minsk";
    const choices = { ...primaryZones };
    const zones = Intl.supportedValuesOf?.("timeZone") || [];
    const others = [...new Set([currentZone, ...zones])].filter(zone => !Object.hasOwn(choices, zone));
    const standard = document.createElement("optgroup");
    standard.label = "Часто используемые";
    standard.append(...Object.entries(choices).map(([zone, label]) => new Option(label, zone)));
    const all = document.createElement("optgroup");
    all.label = "Все часовые пояса";
    all.append(...others.map(zone => new Option(zone.replaceAll("_", " "), zone)));
    select.replaceChildren(standard, all);
    select.value = currentZone;
  }

  window.LesichiTimezoneSelect = { fill: fillZones };
})();
