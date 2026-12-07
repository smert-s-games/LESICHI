const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "private, no-store",
  "Vary": "Authorization",
  "X-Content-Type-Options": "nosniff",
};

Deno.serve(async (request) => {
  const empty = (status: number) => new Response(null, { status, headers });
  if (request.method === "OPTIONS") return empty(204);
  if (request.method !== "POST") return empty(405);
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return empty(401);

  const subject = await request.json().catch(() => null);
  const username = subject?.username ?? null;
  const adminUser = subject?.adminUser ?? null;
  if (!subject || (username !== null && (typeof username !== "string" || !/^[a-z0-9_]{3,24}$/i.test(username))) ||
    (adminUser !== null && (typeof adminUser !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(adminUser)))) {
    return empty(400);
  }

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return empty(503);

  try {
    // PostgREST validates the caller JWT, then the existing RPC checks account,
    // profile visibility and administrator privileges before returning the path.
    const result = await fetch(url + "/rest/v1/rpc/community_profile", {
      method: "POST",
      headers: { apikey: anonKey, Authorization: authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ p_username: username, p_admin_user: adminUser }),
    });
    if (result.status === 401) return empty(401);
    if (result.status === 403) return empty(404);
    if (!result.ok) return empty(502);
    const profile = await result.json();
    const path = profile?.avatar;
    if (typeof path !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/avatar\.webp$/.test(path)) {
      return empty(404);
    }

    const photo = await fetch(url + "/storage/v1/object/community-avatars/" + path +
      "?cacheNonce=" + crypto.randomUUID(), {
      headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey },
    });
    if (!photo.ok || !photo.body) return empty(photo.status === 400 || photo.status === 404 ? 404 : 502);
    return new Response(photo.body, { headers: { ...headers, "Content-Type": "image/webp" } });
  } catch {
    return empty(502);
  }
});
