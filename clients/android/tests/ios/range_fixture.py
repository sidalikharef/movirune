#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Loopback fixture serves only the repository's original silent MP4."""
import http.server
import json
import pathlib
import re
import secrets
import sys

data = pathlib.Path(sys.argv[1]).read_bytes()
state = pathlib.Path(sys.argv[2])
token = secrets.token_hex(32)

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        match = re.fullmatch(r"bytes=(\d+)-(\d+)", self.headers.get("Range", ""))
        if self.path != "/" + token or not match:
            self.send_error(404)
            return
        first, last = map(int, match.groups())
        if not 0 <= first <= last < len(data) or last - first >= 512 * 1024:
            self.send_error(416)
            return
        body = data[first:last + 1]
        self.send_response(206)
        self.send_header("Content-Type", "video/mp4")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Range", f"bytes {first}-{last}/{len(data)}")
        self.end_headers()
        self.wfile.write(body)
        with state.with_suffix(".ranges").open("a") as log:
            log.write(f"{first}-{last}\n")

with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
    state.write_text(json.dumps({"address": f"http://127.0.0.1:{server.server_port}/{token}", "length": len(data)}))
    server.serve_forever()
