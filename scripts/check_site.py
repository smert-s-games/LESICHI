from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.references = []
        self.canonicals = []
        self.noindex = False
        self.description = ""

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "link" and attrs.get("rel") == "canonical":
            self.canonicals.append(attrs.get("href"))
        if tag == "meta" and attrs.get("name") == "robots":
            self.noindex |= "noindex" in attrs.get("content", "").replace(",", " ").lower().split()
        if tag == "meta" and attrs.get("name") == "description":
            self.description = attrs.get("content", "").strip()
        if "id" in attrs:
            self.ids.add(attrs["id"])
        key = {"a": "href", "link": "href", "script": "src", "img": "src"}.get(tag)
        if key and attrs.get(key):
            blocking = tag == "script" or (tag == "link" and attrs.get("rel") == "stylesheet")
            self.references.append((attrs[key], blocking))
        if "data-site-path" in attrs:
            self.references.append((attrs["data-site-path"], False))
        for key in ("srcset", "imagesrcset"):
            if key in attrs:
                self.references.extend((candidate.split()[0], False) for candidate in attrs[key].split(","))


root = Path(__file__).resolve().parents[1]
pages = {}
for path in root.glob("*.html"):
    page = Page()
    page.feed(path.read_text(encoding="utf-8"))
    pages[path.name] = page

errors = []
site_url = "https://smert-s-games.github.io/LESICHI/"
sitemap = ElementTree.parse(root / "sitemap.xml")
sitemap_urls = [loc.text for loc in sitemap.findall("{*}url/{*}loc")]
expected_urls = set()
descriptions = set()
for name, page in pages.items():
    if not page.noindex:
        canonical = site_url if name == "index.html" else site_url + name
        expected_urls.add(canonical)
        if page.canonicals != [canonical]:
            errors.append(f"{name} must have one self-referencing canonical URL")
        if not page.description or page.description in descriptions:
            errors.append(f"{name} must have a unique meta description")
        descriptions.add(page.description)
    for reference, must_be_local in page.references:
        url = urlsplit(reference)
        if url.scheme or url.netloc:
            if must_be_local:
                errors.append(f"{name} loads a script or stylesheet from {reference}")
            continue
        path = unquote(url.path)
        target = "index.html" if path in (".", "./") else path or name
        if not (root / target).exists():
            errors.append(f"{name} refers to a missing file {target}")
        elif target in pages and url.fragment and unquote(url.fragment) not in pages[target].ids:
            errors.append(f"{name} refers to a missing anchor {reference}")

if len(sitemap_urls) != len(expected_urls) or set(sitemap_urls) != expected_urls:
    errors.append("sitemap.xml must list each indexable canonical URL exactly once")

for asset, max_kib in {
    "image/site/hero-fox-640.webp": 80,
    "image/icons/favicon-48.png": 4,
    **{str(path.relative_to(root).as_posix()): 8 for path in (root / "image" / "icons").glob("*.webp")},
}.items():
    path = root / asset
    if not path.exists() or path.stat().st_size > max_kib * 1024:
        errors.append(f"{asset} must be present and at most {max_kib} KiB")

icons = (root / "image" / "icons").glob("*.webp")
if sum(icon.stat().st_size for icon in icons) > 96 * 1024:
    errors.append("The illustrated icon set must fit within 96 KiB")

if errors:
    raise SystemExit("\n".join(errors))
print(f"Checked links and resources on {len(pages)} pages and the mobile image budgets.")

# These checks run in the full repository. A domain export only includes public assets.
if (root / "scripts/check_checkout.cjs").exists():
    import os
    import subprocess
    import shutil
    import sys

    for name in ("profile.html", "login.html", "admin.html", "support.html", "cabinet.html", "404.html"):
        source = (root / name).read_text(encoding="utf-8")
        if "ymun.js" in source or "site.ymun.top/t.js" in source or not pages[name].noindex:
            raise SystemExit(f"Unexpected tracking or indexing on {name}")
    subprocess.run(["node", "scripts/check_checkout.cjs"], cwd=root, check=True)
    subprocess.run([sys.executable, "-B", "-m", "unittest", "-q"], cwd=root / "server/backup", check=True)
    if os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or os.environ.get("GITHUB_ACTIONS"):
        subprocess.run(["node", "scripts/check_mobile.cjs"], cwd=root, check=True)
