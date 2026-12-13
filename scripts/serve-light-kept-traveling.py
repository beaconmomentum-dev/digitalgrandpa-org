#!/usr/bin/env python3
"""Local stand-in for the EP download page.

Serves the static page and accepts the same capture POST the live Beacon
intake expects, appending one JSON line per request. It does not send mail.

    python3 scripts/serve-light-kept-traveling.py
    open http://127.0.0.1:8765/the-light-kept-traveling.html
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
LOG_PATH = Path("/tmp/light-kept-traveling-intake.jsonl")
HOST = "127.0.0.1"
PORT = 8765
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
}


def resolve_path(url_path: str) -> Path | None:
    if url_path in ("/", "/the-light-kept-traveling", "/the-light-kept-traveling.html"):
        return PUBLIC / "the-light-kept-traveling.html"
    if url_path == "/no-ai-slop-badge.svg":
        return PUBLIC / "static" / "no-ai-slop-badge.svg"
    relative = url_path.lstrip("/")
    if not relative or ".." in Path(relative).parts:
        return None
    candidate = (PUBLIC / relative).resolve()
    if PUBLIC.resolve() not in candidate.parents and candidate != PUBLIC.resolve():
        return None
    if candidate.is_file():
        return candidate
    return None


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        path = urlparse(self.path).path
        file_path = resolve_path(path)
        if file_path is None:
            self.send_error(404)
            return
        body = file_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", CONTENT_TYPES.get(file_path.suffix.lower(), "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        if path != "/api/trpc/capture.submit":
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(length) if length else b""
        try:
            body = json.loads(raw.decode("utf-8"))
            payload = body["0"]["json"]
        except (UnicodeDecodeError, json.JSONDecodeError, KeyError, TypeError):
            self._json(400, [{"error": {"message": "Check the email address and try again."}}])
            return

        email = str(payload.get("email") or "").strip().lower()
        website = str(payload.get("website") or "").strip()
        if payload.get("event") != "light_kept_traveling_download" or not EMAIL_RE.match(email):
            self._json(400, [{"error": {"message": "Check the email address and try again."}}])
            return
        if not isinstance(payload.get("updatesConsent"), bool):
            self._json(400, [{"error": {"message": "Check the email address and try again."}}])
            return

        entry = {
            "requestId": str(uuid4()),
            "receivedAt": datetime.now(timezone.utc).isoformat(),
            "event": payload["event"],
            "email": email,
            "updatesConsent": payload["updatesConsent"],
            "consentVersion": payload.get("consentVersion") or "light-kept-traveling-download-v1",
        }
        first_name = str(payload.get("firstName") or "").strip()
        if first_name:
            entry["firstName"] = first_name
        if website:
            entry = {
                "requestId": entry["requestId"],
                "event": payload["event"],
                "receivedAt": entry["receivedAt"],
                "honeypot": True,
            }
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        with LOG_PATH.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry) + "\n")
        print(f"captured {entry.get('email', 'honeypot')} -> {LOG_PATH}", flush=True)
        self._json(200, [{"result": {"data": {"json": {"success": True, "requestId": entry["requestId"]}}}}])

    def _json(self, status: int, body: object) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, fmt: str, *args: object) -> None:
        print(f"{self.address_string()} {fmt % args}", flush=True)


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Serving {PUBLIC} at http://{HOST}:{PORT}/the-light-kept-traveling.html", flush=True)
    print(f"Intake log: {LOG_PATH}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
