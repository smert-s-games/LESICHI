(function () {
  "use strict";

  const youtube = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "www.youtube-nocookie.com"]);
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

  function video(value) {
    let url;
    try { url = new URL(value); } catch { return null; }
    if (url.protocol !== "https:" || url.username || url.password) return null;
    let id;
    if (url.hostname === "youtu.be") id = url.pathname.split("/")[1];
    if (youtube.has(url.hostname)) {
      if (url.pathname === "/watch") id = url.searchParams.get("v");
      else id = url.pathname.match(/^\/(?:shorts|embed)\/([A-Za-z0-9_-]+)\/?$/)?.[1];
    }
    if (/^[A-Za-z0-9_-]{11}$/.test(id || "")) {
      return { kind: "youtube", url: "https://www.youtube-nocookie.com/embed/" + id };
    }
    if (/\.mp4$/i.test(url.pathname) && !url.hash && url.href.length <= 1000) {
      return { kind: "file", url: url.href };
    }
    return null;
  }

  function photo(person) {
    const config = window.LESICHI_SUPABASE;
    const parts = person.photo_path?.split("/");
    if (!config?.url || !parts || parts.length !== 2 || parts[0] !== person.id
      || !parts[1].endsWith(".webp") || !uuid.test(parts[1].slice(0, -5))) return "";
    return new URL("/storage/v1/object/public/speaker-photos/" + person.photo_path, config.url).href;
  }

  window.LesichiSpeakerMedia = { video, photo, isId: value => uuid.test(value || "") };
})();
