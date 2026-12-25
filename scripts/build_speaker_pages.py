"""Build static editorial profiles from approved public copy only.

Run python3 scripts/build_speaker_pages.py path/to/approved.json, then
python3 scripts/check_site.py. Review generated changes before publishing.
Use the complete JSON array of approved speakers. Each object requires
approved: true, id (public UUID), slug (lowercase, hyphenated), name, bio,
topic, description, image (local image/... JPG, PNG or WebP preview).
Remove withdrawn profiles from this input and rerun. [] retires all generated
pages. Never import test records or a raw database dump.
"""
import json
import re
import sys
from html import escape
from pathlib import Path
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
MARK = "<!-- LESICHI generated speaker profile -->"
SLUG = r"[a-z0-9]+(?:-[a-z0-9]+)*"


def build(records):
    if not isinstance(records, list):
        raise ValueError("Expected the complete list of approved profiles")
    template = (ROOT / "blog.html").read_text(encoding="utf-8")
    catalog = (ROOT / "speakers.html").read_text(encoding="utf-8")
    sitemap = (ROOT / "sitemap.xml").read_text(encoding="utf-8")
    base = template.split('rel="canonical" href="', 1)[1].split('blog.html"', 1)[0]
    head = template.split('<meta name="description"', 1)[0]
    shell = template[template.index('<link rel="icon"'):template.index('  <article')]
    footer = template[template.index("</main>"):]
    old = {p for p in ROOT.glob("speaker-*.html") if MARK in p.read_text(encoding="utf-8")}
    pages, links, urls, ids = {}, [], [], set()
    for person in records:
        if person.get("approved") is not True:
            raise ValueError("Only explicitly approved profiles may be published")
        uid = str(UUID(person["id"]))
        slug = person["slug"]
        if not re.fullmatch(SLUG, slug) or uid in ids:
            raise ValueError("Invalid slug or repeated speaker ID")
        ids.add(uid)
        path = ROOT / f"speaker-{slug}.html"
        if path in pages or (path.exists() and path not in old):
            raise ValueError(f"Duplicate or reserved path: {path.name}")
        image = person["image"]
        if not re.fullmatch(r"image/(?:[\w-]+/)*[\w-]+\.(?:jpe?g|png|webp)", image) or not (ROOT / image).is_file():
            raise ValueError("Provide a local public preview image")
        values = [person[key].strip() for key in ("name", "bio", "topic", "description")]
        if not all(values) or values[2].isdecimal():
            raise ValueError("Provide a real biography, topic, name and description")
        name, bio, topic, description = map(escape, values)
        url = base + path.name
        title = f"{name} — спикер разговорного клуба LESICHI"
        links.append(f'<a href="{path.name}">{name}</a>')
        urls.append(f"  <url><loc>{url}</loc></url>\n")
        pages[path] = head + f'''{MARK}
<title>{title}</title>
<link rel="canonical" href="{url}">
<meta name="description" content="{description}">
<meta property="og:type" content="profile">
<meta property="og:site_name" content="LESICHI">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{base}{image}">
<meta property="og:image:alt" content="{name}">
<meta name="twitter:card" content="summary_large_image">
{shell}  <article class="stack">
    <header class="page-hero">
      <div><h1 class="page-title">{name}</h1><p class="page-sub">{description}</p></div>
      <img class="page-hero-icon" src="{image}" alt="{name}">
    </header>
    <section class="card blog-item">
      <h2>О спикере</h2><p>{bio}</p>
      <h2>Темы встреч</h2><p>{topic}</p>
      <p><a class="btn" href="schedule.html?speaker={uid}#schedule-matches">Встречи со спикером</a></p>
      <p><a href="speakers.html?id={uid}">Текущий профиль</a> · <a href="speakers.html">Все спикеры</a></p>
    </section>
  </article>
{footer}'''
    start, end = "<!-- approved-speakers -->", "<!-- /approved-speakers -->"
    if catalog.count(start) != 1 or catalog.count(end) != 1 or not base.startswith("https://"):
        raise ValueError("Check catalog markers and canonical URL")
    features = '<p>Знакомство со спикерами · ' + ' · '.join(links) + '</p>' if links else ""
    catalog = catalog.split(start)[0] + start + features + end + catalog.split(end)[1]
    for path in old:
        sitemap = sitemap.replace(f"  <url><loc>{base}{path.name}</loc></url>\n", "")
    sitemap = sitemap.replace("</urlset>", "".join(urls) + "</urlset>")
    for path, content in pages.items():
        path.write_text(content, encoding="utf-8")
    (ROOT / "speakers.html").write_text(catalog, encoding="utf-8")
    (ROOT / "sitemap.xml").write_text(sitemap, encoding="utf-8")
    for path in old - pages.keys():
        path.unlink()


if __name__ == "__main__":
    build(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
