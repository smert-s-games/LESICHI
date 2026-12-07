(function () {
  "use strict";

  if (new URLSearchParams(location.search).get("webpay_test") !== "1") return;

  window.LESICHI_SUPABASE = {
    url: "https://krgpgsxpkdghlcccvcal.supabase.co",
    anonKey: "sb_publishable_pZypezJAZaw7JTSPZip8Ig_4ok7A3f9"
  };

  function url(destination) {
    const [page, hash] = destination.split("#", 2);
    const [name, query] = page.split("?", 2);
    if (!["login.html", "order.html", "profile.html"].includes(name)) return "order.html?pack=pack4&webpay_test=1";
    const params = new URLSearchParams(query);
    params.set("webpay_test", "1");
    return name + "?" + params + (hash ? "#" + hash : "");
  }

  window.LesichiWebpayTest = { url };
  const banner = document.querySelector("[data-webpay-test-banner]");
  if (banner) banner.hidden = false;
})();
