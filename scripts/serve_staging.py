"""Serve LESICHI on loopback with the staging project's public configuration."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
CONFIG = {
    "url": "https://krgpgsxpkdghlcccvcal.supabase.co",
    "anonKey": "sb_publishable_pZypezJAZaw7JTSPZip8Ig_4ok7A3f9",
}


class StagingHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if urlsplit(self.path).path != "/js/config.js":
            super().do_GET()
            return

        body = ("window.LESICHI_SUPABASE = " + json.dumps(CONFIG) + ";\n").encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/javascript; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8123)
    args = parser.parse_args()
    handler = partial(StagingHandler, directory=ROOT)
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"LESICHI staging: http://127.0.0.1:{server.server_port}/order.html", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
