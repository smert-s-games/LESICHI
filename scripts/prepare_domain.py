"""Offline LESICHI domain rehearsal. Usage from a checkout:
python3 scripts/prepare_domain.py club.example ../domain-review

Reads committed public files only. Deploy only the web/ folder after manual review.
The separate review/ tree contains code changes to review before cutover.
"""
import argparse
from pathlib import Path, PurePosixPath
import re
import subprocess
import tempfile
from xml.etree import ElementTree


OLD_HOST = "smert-s-games.github.io"
OLD_URL = "https://" + OLD_HOST + "/LESICHI/"
ASSETS = {"image", "images", "audio", "fonts", "assets", "css", "js", "video"}
EXTENSIONS = {".css", ".js", ".webp", ".png", ".jpg", ".jpeg", ".svg", ".avif",
              ".ico", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".ogg", ".mp4",
              ".webm", ".wav", ".gif", ".m4a", ".webmanifest"}
EDGE = "supabase/functions/protected-checkout/index.ts"


def rewrite(text, host):
    # The new origin is dedicated to LESICHI and serves it at /.
    return (text.replace(OLD_URL, f"https://{host}/")
            .replace(OLD_HOST, host)
            .replace('"/LESICHI/"', '"/"')
            .replace("'/LESICHI/", "'/")
            .replace('"/LESICHI/', '"/')
            .replace(r'!/^\/LESICHI(?:\/|$)/.test(location.pathname)',
                     '!location.pathname.startsWith("/")'))


def prepare(root, host, target):
    host = host.lower()
    if (len(host) > 253 or not re.fullmatch(
            r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host)
            or host.endswith(".github.io")):
        raise ValueError("Provide a DNS name only, e.g. club.example")
    if target.exists() or target.is_symlink() or root in target.resolve().parents:
        raise ValueError("Choose a new directory outside the source checkout")

    def git(*args):
        return subprocess.check_output(["git", "-C", str(root), *args])

    commit = git("rev-parse", "HEAD").decode().strip()
    entries = git("ls-tree", "-r", "-z", commit).decode().split("\0")
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        out = Path(temp) / "prepared"
        web = out / "web"
        review = out / "review"
        for entry in filter(None, entries):
            meta, name = entry.split("\t", 1)
            p = PurePosixPath(name)
            if not meta.startswith("100") or any(a.startswith(".") for a in p.parts):
                continue
            if len(p.parts) == 1 and (p.suffix == ".html" or name in {
                    "sitemap.xml", "robots.txt", "favicon.ico", "manifest.webmanifest"}):
                dest = web
            elif p.parts[0] in ASSETS and p.suffix.lower() in EXTENSIONS:
                dest = web
            elif (name.startswith("supabase/functions/") and p.suffix == ".ts"
                  or name.startswith("scripts/") and p.suffix in {".py", ".sh", ".js", ".mjs"}
                  and name != "scripts/prepare_domain.py"):
                dest = review
            else:
                continue
            raw = git("cat-file", "blob", meta.split()[2])
            if p.suffix in {".ts", ".html", ".js", ".css", ".xml", ".txt",
                            ".webmanifest", ".py", ".sh", ".mjs"}:
                updated = rewrite(raw.decode(), host)
                if dest == review and updated.encode() == raw:
                    continue
                if OLD_HOST in updated or r"\/LESICHI" in updated or "/LESICHI/" in updated:
                    raise ValueError(f"Unresolved Pages path in {name}")
                raw = updated.encode()
            (dest / name).parent.mkdir(parents=True, exist_ok=True)
            (dest / name).write_bytes(raw)
        url = f"https://{host}/"
        robots = web / "robots.txt"
        rules = robots.read_text() if robots.exists() else "User-agent: *\nAllow: /\n"
        rules = re.sub(r"(?im)^sitemap:.*$", "", rules).rstrip()
        robots.write_text(rules + "\nSitemap: " + url + "sitemap.xml\n")
        urls = [e.text for e in ElementTree.parse(web / "sitemap.xml").findall("{*}url/{*}loc")]
        if not urls or len(set(urls)) != len(urls):
            raise ValueError("Invalid sitemap")
        for loc in urls:
            if not loc.startswith(url):
                raise ValueError("Unexpected sitemap origin")
            name = loc[len(url):] or "index.html"
            if PurePosixPath(name).name != name or not name.endswith(".html"):
                raise ValueError("Unexpected page name")
            page = (web / name).read_text()
            if f'rel="canonical" href="{loc}"' not in page:
                raise ValueError(f"Check canonical in {name}")
        for path in [web / "js/order.js", web / "js/ymun.js", review / EDGE,
                     review / "scripts/check_site.py"]:
            if host not in path.read_text():
                raise ValueError(f"Missing domain in {path.name}")
        (out / "README.txt").write_text(
            f"Source {commit}\nTarget {url}\n"
            "Only web/ is public. Do not serve review/ or the parent folder.\n"
            "Review changed code against source, including Edge CORS and checkout hostname.\n"
            "Before release configure HTTPS, Supabase Site URL and redirects, email links, "
            "ymun and checkout secrets on the server. Test login, reset, avatar, purchase "
            "and analytics in staging. Coordinate Edge and website cutover. "
            "Keep previous files and settings for rollback. Update Search Console, sitemap "
            "and external links. No DNS, settings or deployments have been changed.\n")
        out.rename(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host")
    parser.add_argument("target", type=Path)
    args = parser.parse_args()
    prepare(Path(__file__).resolve().parents[1], args.host, args.target.absolute())
