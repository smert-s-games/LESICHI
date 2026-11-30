from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.references = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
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
for name, page in pages.items():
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
