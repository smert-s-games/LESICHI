(function () {
  const config = window.LESICHI_SUPABASE;

  async function request(path, query, payload) {
    if (!config?.url || !config.anonKey) throw new Error("Data API unavailable");
    const url = new URL("/rest/v1/" + path, config.url);
    if (query) url.search = new URLSearchParams(query).toString();
    const headers = { apikey: config.anonKey };
    if (payload) headers["Content-Type"] = "application/json";
    const response = await fetch(url, {
      headers,
      method: payload ? "POST" : "GET",
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.message || "Data API returned " + response.status);
    }
    return response.status === 204 ? null : response.json();
  }

  window.LesichiPublicData = {
    read: (table, query) => request(table, query),
    submitLead: payload => request("rpc/submit_lead", null, payload)
  };
})();
