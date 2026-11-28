(function () {
  const config = window.LESICHI_SUPABASE;

  async function read(table, query) {
    if (!config?.url || !config.anonKey) throw new Error("Data API unavailable");
    const url = new URL("/rest/v1/" + table, config.url);
    url.search = new URLSearchParams(query).toString();
    const response = await fetch(url, {
      headers: { apikey: config.anonKey },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error("Data API returned " + response.status);
    return response.json();
  }

  window.LesichiPublicData = { read };
})();
