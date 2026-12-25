(function () {
  "use strict";

  const root = "/LESICHI/";
  const pages = new Set(["", "index.html", "about.html", "schedule.html", "speakers.html",
    "level-test.html", "blog.html", "forgot-a-word.html", "policy.html", "order.html"]);
  const page = location.pathname.slice(root.length);
  const params = new URLSearchParams(location.search);
  const fragment = new URLSearchParams(location.hash.slice(1));
  const sensitive = /^(?:(?:access_|refresh_|provider_|id_)?token(?:_hash)?|code|code_verifier|error(?:_description|_code)?|password|email|phone|authorization|invite|recovery|state)$/i;
  if (location.origin !== "https://smert-s-games.github.io" ||
      !location.pathname.startsWith(root) ||
      !(pages.has(page) || /^speaker-[a-z0-9-]+\.html$/.test(page)) ||
      params.has("webpay_test") || [...params.keys(), ...fragment.keys()].some(key => sensitive.test(key)) ||
      /[?&](?:access_token|refresh_token|token_hash|code)=/i.test(location.hash)) return;

  const script = document.createElement("script");
  script.src = "https://site.ymun.top/t.js";
  script.dataset.site = "pk_e6f96299336d573446d64db5";
  script.referrerPolicy = "origin";
  script.async = true;
  document.head.append(script);
})();
