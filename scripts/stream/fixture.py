"""Disposable HTTPS range server for the native transport test."""
import http.server
import pathlib
import re
import ssl
import sys

root = pathlib.Path(sys.argv[1])
media = (root / "video.mp4").read_bytes()
large_size = 128 * 1024 * 1024

class RangeServer(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass
    def do_GET(self):
        subtitles = {
            "/subtitle.srt": ("text/plain; charset=utf-8", b"1\n00:00:01,000 --> 00:00:02,000\nHello from SRT\n"),
            "/subtitle.vtt": ("text/vtt; charset=utf-8", b"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello from VTT\n"),
            "/subtitle.ass": ("text/plain; charset=utf-8", b"[Script Info]\nTitle: fixture\n[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello from ASS\n"),
        }
        if self.path in subtitles:
            content_type, body = subtitles[self.path]
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        if self.path == "/large-subtitle":
            body = b"1\n00:00:01,000 --> 00:00:02,000\n" + b"x" * (1024 * 1024 + 1)
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        if self.path.startswith("/hls/") or self.path.startswith("/dash/"):
            requested = (root / self.path.lstrip("/")).resolve()
            if root.resolve() not in requested.parents or not requested.is_file():
                return self.send_error(404)
            data = requested.read_bytes()
            types = {".m3u8": "application/vnd.apple.mpegurl", ".mpd": "application/dash+xml", ".ts": "video/mp2t", ".m4s": "video/iso.segment", ".mp4": "video/mp4"}
            start = 0
            status = 200
            match = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
            if match:
                start = int(match.group(1))
                end = int(match.group(2)) if match.group(2) else len(data) - 1
                end = min(end, len(data) - 1)
                if start > end:
                    return self.send_error(416)
                data = data[start:end + 1]
                status = 206
                self.send_response(status)
                self.send_header("Content-Range", f"bytes {start}-{end}/{requested.stat().st_size}")
            else:
                self.send_response(status)
            self.send_header("Content-Type", types.get(requested.suffix, "application/octet-stream"))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Accept-Ranges", "bytes")
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        if self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "http://127.0.0.1:1/private")
            self.end_headers()
            return
        match = re.fullmatch(r"bytes=(\d+)-(\d+)", self.headers.get("Range",""))
        if not match:
            return self.send_error(400)
        start, last = map(int, match.groups())
        total = large_size if self.path == "/large" else len(media)
        end = min(last+1,total)
        if self.path == "/large":
            if start < len(media):
                prefix_end = min(end, len(media))
                chunk = bytearray(media[start:prefix_end])
                if end > prefix_end:
                    chunk.extend(index % 251 for index in range(prefix_end, end))
                chunk = bytes(chunk)
            else:
                chunk = bytes(index % 251 for index in range(start, end))
        else:
            chunk = media[start:end]
        if self.path == "/playlist":
            chunk=b"#EXTM3U\n"+chunk[8:]
        if self.path == "/malformed":
            chunk=b"!"*len(chunk)
        self.send_response(200 if self.path=="/ignored" else 206)
        self.send_header("Content-Range",f"bytes {start+int(self.path=='/bad')}-{end-1}/{total}")
        self.send_header("Content-Length",str(len(chunk) + int(self.path=="/oversize")))
        self.send_header("Content-Type","video/mp4")
        self.send_header("ETag",'"large"' if self.path == "/large" else ('"changed"' if self.path=="/changed" and start else '"fixture"'))
        self.end_headers()
        self.wfile.write(chunk)

server=http.server.ThreadingHTTPServer(("127.0.0.1",0), RangeServer)
context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(root/"server.pem",root/"server.key")
server.socket=context.wrap_socket(server.socket,server_side=True)
(root/"port").write_text(str(server.server_port))
server.serve_forever()
