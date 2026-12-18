(function () {
  "use strict";

  const list = document.getElementById("speaker-list");
  if (!list) return;
  const status = document.getElementById("speaker-directory-status");
  const more = document.getElementById("speaker-directory-more");
  const retry = document.getElementById("speaker-directory-retry");
  const detail = document.getElementById("speaker-directory-detail");
  const id = detail ? new URLSearchParams(location.search).get("id") : null;
  const isProfile = id !== null;
  const compact = Boolean(detail && !isProfile);
  const featured = list.hasAttribute("data-limit");
  const size = featured ? Number(list.dataset.limit) : 12;
  const media = window.LesichiSpeakerMedia;
  let offset = 0;
  let loading = false;
  if (compact) list.classList.add("speaker-directory-list--compact");
  if (isProfile) {
    document.getElementById("speaker-directory-intro").hidden = true;
    document.getElementById("speaker-directory-resources").hidden = true;
    detail.hidden = false;
    status.textContent = "Загружаем профиль спикера…";
  }

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value) node.textContent = value;
    return node;
  }

  function portrait(person, name) {
    const box = element("div", "speaker-portrait");
    const initials = name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0] || "").join("").toUpperCase();
    const fallback = element("span", "speaker-initials", initials);
    fallback.setAttribute("aria-hidden", "true");
    box.append(fallback);
    const url = media?.photo(person);
    if (url) {
      const photo = element("img", "speaker-photo");
      photo.src = url;
      photo.width = 400;
      photo.height = 400;
      photo.loading = "lazy";
      photo.decoding = "async";
      photo.alt = "";
      photo.onload = () => { fallback.hidden = true; };
      photo.onerror = () => { photo.remove(); };
      box.append(photo);
    }
    return box;
  }

  function introduction(source, name) {
    const panel = element("div", "speaker-introduction");
    const button = element("button", "speaker-video-play");
    button.type = "button";
    button.setAttribute("aria-label", "Смотреть видео-визитку «" + name + "»");
    const symbol = element("span", "speaker-video-symbol");
    symbol.setAttribute("aria-hidden", "true");
    button.append(symbol, element("span", "", "Видео-визитка"));
    button.onclick = () => {
      if (source.kind === "youtube") {
        const frame = element("iframe");
        frame.title = "Видео-визитка · " + name;
        frame.src = source.url + "?autoplay=1";
        frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
        frame.referrerPolicy = "strict-origin-when-cross-origin";
        frame.allowFullscreen = true;
        panel.replaceChildren(frame);
        frame.focus();
      } else {
        const video = element("video");
        video.src = source.url;
        video.controls = true;
        video.playsInline = true;
        video.setAttribute("aria-label", "Видео-визитка · " + name);
        panel.replaceChildren(video);
        video.focus();
        video.play().catch(() => {});
      }
    };
    panel.append(button);
    return panel;
  }

  function card(person) {
    const name = person.profile_name || person.name;
    const article = element("article", compact ? "speaker-directory-card speaker-directory-card--compact" : "speaker-directory-card");
    const copy = element("div", "speaker-directory-copy");
    article.append(portrait(person, name), copy);
    copy.append(element(featured ? "h3" : "h2", "", name));
    if (compact) {
      if (person.topic) copy.append(element("p", "speaker-preview-topic", person.topic));
    } else {
      if (person.origin) copy.append(element("p", "speaker-location", person.origin));
      if (person.bio) copy.append(element("p", "speaker-bio", person.bio));
      const details = element("dl", "speaker-facts");
      for (const [label, value] of [["Языки", person.languages], ["Темы", person.topic]]) {
        if (!value) continue;
        const row = element("div");
        row.append(element("dt", "", label), element("dd", "", value));
        details.append(row);
      }
      if (details.childElementCount) copy.append(details);
      const source = media?.video(person.intro_video);
      if (source) article.append(introduction(source, name));
    }
    const link = element("a", "speaker-directory-link", "Профиль спикера");
    link.href = "speakers.html?id=" + encodeURIComponent(person.id);
    link.setAttribute("aria-label", "Профиль спикера «" + name + "»");
    copy.append(link);
    return article;
  }

  function profile(person) {
    const name = person.profile_name || person.name;
    const article = element("article", "speaker-public-profile");
    const hero = element("header", "speaker-profile-hero");
    const summary = element("div", "speaker-profile-summary");
    summary.append(element("h1", "page-title", name));
    const facts = element("dl", "speaker-profile-facts");
    for (const [label, value] of [["Откуда", person.origin], ["Языки", person.languages]]) {
      if (!value?.trim()) continue;
      const row = element("div");
      row.append(element("dt", "", label), element("dd", "", value));
      facts.append(row);
    }
    if (facts.childElementCount) summary.append(facts);
    const schedule = element("a", "btn primary", "К расписанию встреч");
    schedule.href = "schedule.html?speaker=" + encodeURIComponent(person.id) + "#schedule-matches";
    summary.append(schedule);
    hero.append(portrait(person, name), summary);
    article.append(hero);

    const body = element("div", "speaker-profile-body");
    const info = element("div", "speaker-profile-info");
    for (const [title, value] of [["О спикере", person.bio], ["Темы встреч", person.topic]]) {
      if (!value?.trim()) continue;
      const section = element("section", "card speaker-profile-panel");
      section.append(element("h2", "", title), element("p", "speaker-profile-text", value));
      info.append(section);
    }
    if (info.childElementCount) body.append(info);
    const source = media?.video(person.intro_video);
    if (source) {
      const video = element("section", "card speaker-profile-panel speaker-profile-video");
      video.append(element("h2", "", "Видео-визитка"), introduction(source, name));
      body.append(video);
    }
    if (body.childElementCount) article.append(body);
    return article;
  }

  async function pickFeatured(query) {
    const records = [];
    const pageSize = 100;
    let page;
    do {
      page = await LesichiPublicData.read("speakers", { ...query, offset: records.length, limit: pageSize });
      records.push(...page);
    } while (page.length === pageSize);

    const count = Math.min(size, records.length);
    for (let index = 0; index < count; index += 1) {
      const selected = index + Math.floor(Math.random() * (records.length - index));
      [records[index], records[selected]] = [records[selected], records[index]];
    }

    const selection = records.slice(0, count);
    const fingerprint = () => selection.map(person => person.id).sort().join(",");
    try {
      const key = "lesichi-featured-speakers";
      if (records.length > count && sessionStorage.getItem(key) === fingerprint()) {
        const remaining = count + Math.floor(Math.random() * (records.length - count));
        selection[Math.floor(Math.random() * count)] = records[remaining];
      }
      sessionStorage.setItem(key, fingerprint());
    } catch { /* The selection still works without browser storage. */ }
    return selection;
  }

  async function load() {
    if (loading) return;
    loading = true;
    if (more) more.disabled = true;
    retry.hidden = true;
    list.setAttribute("aria-busy", "true");
    try {
      if (isProfile && !media?.isId(id)) {
        status.textContent = "Профиль спикера недоступен.";
        return;
      }
      const query = {
        select: compact
          ? "id,name,profile_name,topic,photo_path"
          : "id,name,profile_name,origin,bio,topic,languages,intro_video,photo_path",
        is_active: "eq.true", order: "created_at.asc,id.asc",
        offset, limit: more ? size + 1 : size
      };
      if (id) { query.id = "eq." + id; query.limit = 1; }
      const rows = featured ? await pickFeatured(query) : await LesichiPublicData.read("speakers", query);
      const batch = rows.slice(0, size).map(person =>
        /^\s*\d+\s*$/.test(person.topic || "") ? { ...person, topic: "" } : person);
      list.append(...batch.map(isProfile ? profile : card));
      offset += batch.length;
      if (more) more.hidden = Boolean(id) || rows.length <= size;
      status.textContent = offset ? "" : id
        ? "Профиль спикера недоступен."
        : "Список спикеров пока пуст.";
      if (id && batch.length) document.title = (batch[0].profile_name || batch[0].name) + " — LESICHI";
    } catch {
      status.textContent = "Не удалось загрузить спикеров.";
      retry.hidden = false;
    } finally {
      loading = false;
      list.removeAttribute("aria-busy");
      if (more) more.disabled = false;
    }
  }

  if (more) more.onclick = load;
  retry.onclick = load;
  load();
})();
