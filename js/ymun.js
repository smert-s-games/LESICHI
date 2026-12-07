(function () {
  "use strict";

  if (location.origin !== "https://smert-s-games.github.io" ||
      !/^\/LESICHI(?:\/|$)/.test(location.pathname) ||
      new URLSearchParams(location.search).get("webpay_test") === "1") return;

  const script = document.createElement("script");
  script.src = "https://site.ymun.top/t.js";
  script.dataset.site = "pk_e6f96299336d573446d64db5";
  script.async = true;
  document.head.append(script);
})();
