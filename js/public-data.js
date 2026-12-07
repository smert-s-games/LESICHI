(function () {
  const config = window.LESICHI_SUPABASE;

  async function request(path, query) {
    if (!config?.url || !config.anonKey) throw new Error("Data API unavailable");
    const url = new URL("/rest/v1/" + path, config.url);
    if (query) url.search = new URLSearchParams(query).toString();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, {
        headers: { apikey: config.anonKey },
        signal: controller.signal
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.message || "Data API returned " + response.status);
      }
      const rows = response.status === 204 ? [] : await response.json();
      if (!Array.isArray(rows)) throw new Error("Data API did not return a list");
      return rows;
    } finally {
      clearTimeout(timeout);
    }
  }

  window.LesichiPublicData = {
    read: (table, query) => request(table, query)
  };
})();
