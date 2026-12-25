// Test isolated responsive layouts in installed Chrome. No site JS, network, sessions or purchases.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const read = file => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const widths = [320, 375, 390, 412, 520];
function check() {
  const issues = [];
  const show = selector => document.querySelectorAll(selector).forEach(el => { el.hidden = false; });
  const byId = id => document.getElementById(id);
  function measure(state, selectors) {
    if (document.documentElement.scrollWidth > innerWidth + 1) issues.push(state + " page overflow");
    for (const selector of selectors) {
      const nodes = document.querySelectorAll(selector);
      if (!nodes.length) issues.push("missing " + selector);
      for (const node of nodes) {
        const {left, right, height} = node.getBoundingClientRect();
        if (height < 43.99 || left < -1 || right > innerWidth + 1)
          issues.push(state + " " + selector + " bounds: " + [left,right,height].join(","));
      }
    }
  }
  if (byId("order")) {
    byId("gate").hidden = true;
    show("#order,#promo-breakdown,#promo-remove");
    byId("pack-title").textContent = "Пакет из восьми встреч";
    byId("pack-price").textContent = "180 BYN";
    byId("promo-amount-label").textContent = "Скидка " + "X".repeat(32);
    byId("promo-amount").textContent = "20 BYN";
    byId("tg").value = "@test_member";
    measure("checkout", ["#checkout-code", "#promo-remove", "#tg", "#order-submit"]);
    byId("order").hidden = true;
    show("#done,#check-payment");
    measure("receipt", ["#check-payment", "#order-done-meetings"]);
  } else {
    byId("profile-name").textContent = "Я".repeat(50);
    show("#profile-content,#profile-navigation,[data-profile-view],#meetings,#meeting-buy-single");
    measure("meetings", ["[data-profile-view]", "[data-meeting-tab]", "#meeting-buy-single"]);
    byId("booking-dialog").showModal();
    measure("booking", ["#booking-dialog button"]);
    byId("booking-dialog").close();
    byId("meetings").hidden = true;
    show("#friends");
    measure("friends", ["#profile-find-friend input", "#profile-find-friend button"]);
  }
  parent.results.push([innerWidth,issues]);
}
const frames = ["order.html","profile.html"].map(name => {
  const doc = read(name).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"")
    .replace(/<link\b[^>]*>/gi, link => {
      const match = link.match(/href="(css\/[\w.-]+\.css)/);
      return match ? "<style>" + read(match[1]) + "</style>" : "";
    }).replace("<head>", '<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">')
    .replace("</body>", "<script>(" + check.toString() + ")()</script></body>");
  return widths.map(width => '<iframe width="'+width+'" height="640" srcdoc="' +
    doc.replaceAll("&","&amp;").replaceAll('"',"&quot;") + '"></iframe>').join("");
}).join("");
const dir = fs.mkdtempSync(path.join(os.tmpdir(),"lesichi-mobile-"));
try {
  const test = path.join(dir,"test.html");
  fs.writeFileSync(test,'<!doctype html><meta charset="utf-8"><script>window.results=[];onload=()=>{document.body.textContent=JSON.stringify(results)}</script><body>'+frames);
  const html = execFileSync(process.env.CHROME_BIN || "google-chrome",
    ["--headless","--disable-gpu","--disable-background-networking","--user-data-dir="+dir,
      "--dump-dom",require("node:url").pathToFileURL(test).href],
    {encoding:"utf8",timeout:35000,maxBuffer:5000000,stdio:["ignore","pipe","pipe"]});
  const rows = JSON.parse(html.match(/<body>(\[.*\])<\/body>/)?.[1] || "[]");
  if (rows.length!==10 || widths.some(w=>rows.filter(([n])=>n===w).length!==2) || rows.some(([,issues])=>issues.length)) {
    throw Error("Mobile layout: " + JSON.stringify(rows));
  }
  console.log("Order and profile passed at widths " + widths.join(", "));
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
