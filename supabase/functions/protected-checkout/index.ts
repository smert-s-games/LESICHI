const siteOrigin = "https://smert-s-games.github.io";
const siteHost = "smert-s-games.github.io";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const checkoutFields = ["p_code", "p_price", "p_sessions", "p_request_id", "p_session_id",
  "p_promo", "p_percent", "p_total", "p_source"];

async function verdict(secret: string, token: string): Promise<string> {
  try {
    const response = await fetch("https://site.ymun.top/api/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret, token }),
      signal: AbortSignal.timeout(3000),
    });
    if (response.status >= 500) return "unavailable";
    const result = await response.json();
    if (result?.error === "invalid-secret") return "configuration";
    if (!response.ok || result?.success !== true || result.hostname !== siteHost) return "invalid";
    return result.verdict;
  } catch {
    return "unavailable";
  }
}

Deno.serve(async (request) => {
  const headers = {
    "Access-Control-Allow-Origin": siteOrigin,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
  };
  const error = (status: number, message: string) => Response.json({ message }, { status, headers });

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return error(405, "method not allowed");
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return error(401, "not authenticated");

  const input = await request.json().catch(() => null);
  if (!input?.checkout || !uuid.test(String(input.checkout.p_request_id ?? ""))) {
    return error(400, "invalid checkout");
  }
  const token = input.ymun_token;
  if (typeof token !== "string" || !token.trim() || token.length > 4096) return error(422, "checkout verification required");

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const secret = Deno.env.get("YMUN_SECRET");
  if (!url || !anonKey || !serviceKey || !secret) {
    console.error("checkout: missing server configuration");
    return error(503, "checkout unavailable");
  }

  try {
    const auth = await fetch(url + "/auth/v1/user", { headers: { apikey: anonKey, Authorization: authorization } });
    if (!auth.ok) return error(auth.status < 500 ? 401 : 502, "not authenticated");
    const buyer = await auth.json();
    if (!uuid.test(buyer.id ?? "") || !buyer.email_confirmed_at) return error(401, "not authenticated");

    let decision = await verdict(secret, token);
    if (decision === "pending") {
      await new Promise(resolve => setTimeout(resolve, 2000));
      decision = await verdict(secret, token);
    }
    if (decision === "configuration") {
      console.error("checkout: verification configuration rejected");
      return error(503, "verification unavailable");
    }
    const uncertain = ["suspicious", "idle", "pending", "unavailable"].includes(decision);
    if (decision !== "human" && !uncertain) {
      console.warn("checkout: verification rejected");
      return error(422, "checkout verification required");
    }
    // Only fixed labels. Never log the token, buyer, order, or provider response.
    if (uncertain) {
      const strict = Deno.env.get("YMUN_REQUIRE_HUMAN") === "true";
      console.warn("checkout: verification", decision, strict ? "retry" : "limited");
      if (strict) {
        return decision === "unavailable" ? error(503, "verification unavailable")
          : error(422, "checkout verification required");
      }
      // Standard mode retains verified email, buyer limits and order idempotency.
    }

    const params = Object.fromEntries(checkoutFields.map(key => [key, input.checkout[key] ?? null]));
    const result = await fetch(url + "/rest/v1/rpc/create_verified_checkout_order", {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json" },
      body: JSON.stringify({ ...params, p_buyer: buyer.id }),
    });
    if (!result.ok) {
      const problem = await result.json().catch(() => ({}));
      return error(result.status >= 500 ? 502 : 400, problem.message || "checkout unavailable");
    }
    return Response.json(await result.json(), { headers });
  } catch {
    return error(502, "checkout unavailable");
  }
});
