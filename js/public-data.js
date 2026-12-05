(function () {
  const config = window.LESICHI_SUPABASE;

  async function request(path, query) {
    if (!config?.url || !config.anonKey) throw new Error("Data API unavailable");
    const url = new URL("/rest/v1/" + path, config.url);
    if (query) url.search = new URLSearchParams(query).toString();
    const response = await fetch(url, {
      headers: { apikey: config.anonKey },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.message || "Data API returned " + response.status);
    }
    return response.status === 204 ? null : response.json();
  }

  window.LesichiPublicData = {
    read: (table, query) => request(table, query)
  };
})();
