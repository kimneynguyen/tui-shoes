#!/usr/bin/env python3
"""Serve this repo on localhost:8123 and fast-forward sampler-dev every few seconds.

From the clone, on the sampler-dev branch:

    python3 sampler/dev_server.py

Then open http://127.0.0.1:8123/sampler/ in Chrome. The page reloads when a new
commit arrives. If a shoe is connected over Bluetooth it waits, and reloads
once the shoe disconnects. Requires Python 3 only.
"""

import json
import subprocess
import threading
import time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PORT = 8123
BRANCH = "sampler-dev"
PULL_EVERY = 3


def git(*args):
    return subprocess.run(
        ["git", "-C", str(ROOT), *args],
        capture_output=True,
        text=True,
    )


def head():
    result = git("rev-parse", "HEAD")
    return result.stdout.strip() if result.returncode == 0 else ""


def pull_loop():
    current = head()
    while True:
        result = git("pull", "--ff-only", "origin", BRANCH)
        now = head()
        if now and now != current:
            print(f"updated {current[:7]} -> {now[:7]}", flush=True)
            current = now
        elif result.returncode != 0:
            message = (result.stderr or result.stdout).strip().splitlines()
            if message:
                print("pull:", message[-1], flush=True)
        time.sleep(PULL_EVERY)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.end_headers_original()

    def end_headers_original(self):
        super().end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0].rstrip("/") or "/"
        if path == "/sampler/dev-version":
            body = json.dumps({"commit": head()}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()


def main():
    branch = git("rev-parse", "--abbrev-ref", "HEAD").stdout.strip()
    if branch != BRANCH:
        raise SystemExit(f"This checkout is on {branch!r}. Check out {BRANCH} first, then run this again.")
    threading.Thread(target=pull_loop, daemon=True).start()
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError as error:
        raise SystemExit(
            f"Port {PORT} is already in use ({error}). Stop the old server, then run this again."
        )
    print(f"Serving {ROOT}", flush=True)
    print(f"Open http://127.0.0.1:{PORT}/sampler/  ({head()[:7]})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
