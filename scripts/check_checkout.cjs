// Offline fixtures only. No credentials, real requests or writes.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const host = "smert-s-games.github.io";
const base = "https://" + host + "/LESICHI/";
for (const [pathname, expected] of [
  ["", 1], ["order.html?pack=single", 1], ["blog.html", 1], ["forgot-a-word.html", 1],
  ["profile.html", 0], ["login.html", 0], ["support.html", 0], ["admin.html", 0],
  ["order.html?webpay_test=1", 0], ["?code=private", 0], ["#access_token=secret", 0],
  ["schedule.html?TOKEN_HASH=secret", 0], ["../index.html", 0], ["https://example.invalid/", 0]
]) {
  const tags = [];
  vm.runInNewContext(read("js/ymun.js"), { location: new URL(pathname, base), URLSearchParams,
    document: { createElement: () => ({ dataset: {} }), head: { append: tag => tags.push(tag) } } });
  assert.equal(tags.length, expected, pathname);
}
const store = new Map();
const storage = { getItem: k => store.get(k) || null, setItem: (k,v) => store.set(k,v), removeItem: k => store.delete(k) };
function visit(url) {
  const window = { addEventListener() {}, setInterval() {} };
  vm.runInNewContext(read("js/site-account.js"), { location: new URL(url,base), window, URL, URLSearchParams,
    document: { querySelector: () => null, addEventListener() {} }, sessionStorage: storage, localStorage: storage });
  return window.LesichiSiteAccount;
}
visit("blog.html?utm_source=Telegram&other=private");
visit("schedule.html?utm_source=another");
const login = visit("login.html");
assert.equal(login.entryPage(), "blog");
assert.equal(login.readOrderSource(), "telegram");
assert(![...store.values()].join("").includes("private"));
login.clearOrderSource("telegram");
assert.equal(login.readOrderSource(), null);
storage.setItem("lesichi-entry", JSON.stringify({page:"home",time:Date.now()-1900000}));
assert.equal(login.entryPage(), undefined);

const source = read("supabase/functions/protected-checkout/index.ts")
  .replace(/: Promise<string>|: string|: number/g, "");
async function test(decisions, status, strict = false, token = "test-token", verified = true) {
  let serve, writes = 0;
  const logs = [];
  const id = "10000000-0000-4000-8000-000000000001";
  const requestId = "20000000-0000-4000-8000-000000000002";
  vm.runInNewContext(source, {
    Response, URLSearchParams, AbortSignal, setTimeout: fn => fn(),
    console: { warn: (...args) => logs.push(args), error: (...args) => logs.push(args) },
    Deno: { serve: fn => serve = fn, env: { get: key => key === "YMUN_REQUIRE_HUMAN" ? String(strict) : "fixture" } },
    fetch: async (url, opts) => {
      if (url.endsWith("/auth/v1/user")) return Response.json({ id, email_confirmed_at: verified ? "yes" : null });
      if (url.endsWith("/siteverify")) {
        const d = decisions.shift();
        if (d === "offline") throw Error("offline");
        if (d === "invalid-secret") return Response.json({ error: d }, { status: 400 });
        return Response.json({ success: true, verdict: d, hostname: d === "wrong-site" ? "example.invalid" : host });
      }
      assert(url.endsWith("/rpc/create_verified_checkout_order"));
      const data = JSON.parse(opts.body);
      assert.equal(data.p_buyer, id);
      assert.equal(data.p_request_id, requestId);
      assert(!("extra" in data));
      writes++;
      return Response.json(requestId);
    }
  });
  const result = await serve(new Request("https://example.invalid", {method:"POST",
    headers: { Authorization:"Bearer dummy" },
    body: JSON.stringify({ checkout:{p_request_id:requestId, p_buyer:"fake",extra:5}, ymun_token:token }) }));
  assert.equal(result.status,status);
  assert.equal(writes,Number(status===200));
  for (const secret of [id, requestId, "test-token", "fixture"]) assert(!JSON.stringify(logs).includes(secret));
}
(async () => {
  await test(["human"],200);
  await test(["pending","human"],200,true);
  await test(["bot"],422);
  await test(["wrong-site"],422);
  await test(["invalid-secret"],503);
  await test([],422,false," ");
  await test([],401,false,"test-token",false);
  for (const d of ["suspicious","idle","pending","offline"]) {
    await test([d,d],200);
    await test([d,d],d==="offline"?503:422,true);
  }
  console.log("Checkout decisions, page exclusions and attribution passed.");
})().catch(err => {console.error(err); process.exitCode = 1;});
