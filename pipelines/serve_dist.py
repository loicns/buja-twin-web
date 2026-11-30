"""Serve a local data release to the web app in development: static files with CORS and HTTP Range (PMTiles needs it).

Usage:  python3 pipelines/serve_dist.py dist 5181      then run Vite with VITE_DATA_URL=http://127.0.0.1:5181
dist/current.json (git-ignored) names the release to serve, e.g. {"current": "v20261128"}. Local use only."""
import os
import re
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = sys.argv[1] if len(sys.argv) > 1 else "dist"
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 5181

class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Range")
        self.send_header("Access-Control-Expose-Headers", "Content-Range, Content-Length, ETag")
        self.send_header("Accept-Ranges", "bytes")
        if self.path.split("?")[0].endswith("current.json"):  # as on R2: the release pointer is never cached
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()
    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()
    def do_GET(self):
        m = re.match(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
        path = self.translate_path(self.path)
        if not m or not os.path.isfile(path):
            return super().do_GET()
        size = os.path.getsize(path)
        a = int(m.group(1))
        b = min(int(m.group(2)) if m.group(2) else size - 1, size - 1)
        with open(path, "rb") as f:
            f.seek(a)
            data = f.read(b - a + 1)
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Range", f"bytes {a}-{b}/{size}")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def log_message(self, *a): pass

print(f"serving {os.path.abspath(ROOT)} on http://127.0.0.1:{PORT}", flush=True)
class Server(ThreadingHTTPServer):
    request_queue_size = 256  # a map opens dozens of range requests at once; the default backlog of 5 resets them
    daemon_threads = True


Server(("127.0.0.1", PORT), H).serve_forever()
