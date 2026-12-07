const stagingUrl = "https://krgpgsxpkdghlcccvcal.supabase.co";
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const orderIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

Deno.serve(async (request) => {
  const reply = (status: number, body: unknown = null) =>
    body === null ? new Response(null, { status, headers }) : Response.json(body, { status, headers });

  // Even an accidental deployment cannot use this function in another project.
  if (Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "") !== stagingUrl) return reply(404);
  if (request.method === "OPTIONS") return reply(204);
  if (request.method !== "POST") return reply(405);
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply(401);

  const input = await request.json().catch(() => null);
  const orderId = input?.orderId;
  const outcome = input?.outcome;
  if (typeof orderId !== "string" || !orderIdPattern.test(orderId) ||
    !["pending", "paid", "failed"].includes(outcome)) return reply(400);

  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!anonKey || !serviceKey) return reply(503);

  try {
    const userHeaders = { apikey: anonKey, Authorization: authorization };
    const auth = await fetch(stagingUrl + "/auth/v1/user", { headers: userHeaders });
    if (!auth.ok) return reply(auth.status === 401 || auth.status === 403 ? 401 : 502);
    const user = await auth.json();
    if (typeof user.id !== "string" || !orderIdPattern.test(user.id)) return reply(401);

    const filter = new URLSearchParams({
      select: "id,user_id,amount_byn,currency",
      id: "eq." + orderId,
      user_id: "eq." + user.id,
    });
    const orders = await fetch(stagingUrl + "/rest/v1/payments?" + filter, { headers: userHeaders });
    if (!orders.ok) return reply(502);
    const [order] = await orders.json();
    if (!order) return reply(404);

    const result = await fetch(stagingUrl + "/rest/v1/rpc/staging_apply_webpay_event", {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        p_payment_id: order.id,
        p_buyer: user.id,
        p_amount: order.amount_byn,
        p_currency: order.currency,
        p_transaction_id: "mock-webpay-" + order.id,
        p_status: outcome,
      }),
    });
    if (result.status === 400) return reply(409);
    if (!result.ok) return reply(502);
    return reply(200, await result.json());
  } catch {
    return reply(502);
  }
});
