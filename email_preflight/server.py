"""Loopback-only UI for the local checker."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path

from .audit import audit
from .content import read_eml, snippet
from .links import targets, verify
from .listmonk import Listmonk, ImportErrorMessage
from .preview import layout
from .settings import Rules, load_rules, save_rules

STATIC = Path(__file__).with_name("static")
ASSETS = {"/": ("index.html", "text/html"), "/style.css": ("style.css", "text/css"),
          "/app.js": ("app.js", "text/javascript"), "/demo": ("demo.html", "text/plain"),
          "/stamp.svg": ("stamp.svg", "image/svg+xml")}
LIMIT = 2 * 1024 * 1024
ROUTES = {"/settings", "/audit", "/drafts", "/draft", "/eml", "/preview", "/targets", "/verify"}
ASSETS["/tracking.js"] = ("tracking.js", "text/javascript")
ASSETS["/tools.js"] = ("tools.js", "text/javascript")


def dispatch(path, data):
    if not isinstance(data, dict):
        raise ValueError
    if path == "/settings":
        rules = Rules.parse(data)
        save_rules(rules)
        return rules.values()
    if path in ("/drafts", "/draft"):
        client = Listmonk(data["base"], data["user"], data["token"])
        if path == "/drafts":
            return client.drafts(data.get("page", 1))
        return client.draft(data.get("id"))
    if path == "/verify":
        if not isinstance(data["url"], str) or type(data["image"]) is not bool:
            raise ValueError
        return verify(data["url"], data["image"], load_rules())
    fields = {"body", "template", "headers", "campaign", "utm_source", "utm_medium", "subject", "preheader", "rendered"}
    if "body" not in data:
        raise ValueError
    for key, value in data.items():
        if key not in fields | {"clicks", "opens", "utm", "rendered_only"}:
            raise ValueError
        if not isinstance(value, str if key in fields else bool):
            raise ValueError
    if path == "/preview":
        return {"html": layout(data["body"], data.get("template", ""), data.get("subject", ""),
                               rendered_only=data.get("rendered_only", False)),
                "preheader": snippet(data.get("template", "") + data["body"])}
    if path == "/targets":
        return targets(data, load_rules())
    result = audit(rules=load_rules(), **data)
    result["checks"]["detected_preheader"] = bool(snippet(data.get("rendered") or
                                                            data.get("template", "") + data["body"]))
    return result


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, data, mime="text/plain", status=200):
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'self'; object-src 'none'; frame-ancestors 'none'; "
                         "base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)

    def valid_host(self):
        port = self.server.server_port
        host = self.headers.get("Host")
        return (host in (f"127.0.0.1:{port}", f"localhost:{port}")
                and self.headers.get("Origin", f"http://{host}") == f"http://{host}")

    def do_GET(self):
        if not self.valid_host():
            return self.send(b"Forbidden", status=403)
        if self.path == "/settings":
            try:
                return self.send(json.dumps(load_rules().values()).encode(), "application/json")
            except (OSError, ValueError):
                return self.send(b"Cannot read settings", status=500)
        if self.path not in ASSETS:
            return self.send(b"Not found", status=404)
        name, mime = ASSETS[self.path]
        self.send((STATIC / name).read_bytes(), mime)

    def do_POST(self):
        if self.path not in ROUTES or not self.valid_host():
            return self.send(b"Forbidden", status=403)
        if self.path in ("/drafts", "/draft", "/verify") and not self.headers.get("Origin"):
            return self.send(b"Use the local app.", status=403)
        mime = "application/octet-stream" if self.path == "/eml" else "application/json"
        if self.headers.get_content_type() != mime:
            return self.send(b"Invalid content type.", status=415)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= LIMIT:
                return self.send(b"The combined request exceeds 2 MB.", status=413)
            raw = self.rfile.read(size)
            if self.path == "/eml":
                result = read_eml(raw)
            else:
                result = dispatch(self.path, json.loads(raw.decode("utf-8")))
        except ImportErrorMessage as exc:
            return self.send(str(exc).encode(), status=400)
        except OSError:
            return self.send(b"Settings file unavailable.", status=500)
        except (ValueError, RecursionError, KeyError, TypeError, AttributeError, AssertionError) as exc:
            if self.path in ("/settings", "/eml", "/preview") and type(exc) is ValueError and str(exc):
                return self.send(str(exc).encode(), status=400)
            return self.send(b"Invalid input. Check your HTML and settings.", status=400)
        self.send(json.dumps(result).encode(), "application/json")


def serve(port, open_browser=False):
    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Email Preflight  {url}", flush=True)
        if open_browser:
            import webbrowser
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
