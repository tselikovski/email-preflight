"""Read-only listmonk client. Credentials live only for the current request."""
import base64
import http.client
import json
import re
from urllib.parse import urlsplit

MAX = 2 * 1024 * 1024


class ImportErrorMessage(ValueError):
    pass


class Listmonk:
    def __init__(self, base, user, token):
        if not all(isinstance(v, str) and v.strip() for v in (base, user, token)) or ":" in user:
            raise ImportErrorMessage("Enter the listmonk URL, API username, and token.")
        url = urlsplit(base.strip())
        if (not url.hostname or url.username is not None or url.query or url.fragment or
                re.search(r"[\s\\]", base.strip()) or url.scheme not in ("http", "https") or
                (url.scheme == "http" and url.hostname not in ("localhost", "127.0.0.1", "::1"))):
            raise ImportErrorMessage("Use an HTTPS listmonk URL. HTTP is available only on localhost.")
        self.url = url
        self.auth = "Basic " + base64.b64encode(f"{user.strip()}:{token.strip()}".encode()).decode()

    def get(self, path, html=False):
        cls = http.client.HTTPSConnection if self.url.scheme == "https" else http.client.HTTPConnection
        conn = cls(self.url.hostname, self.url.port, timeout=8)
        try:
            conn.request("GET", self.url.path.rstrip("/") + "/api/" + path,
                         headers={"Authorization": self.auth, "Accept": "text/html" if html else "application/json"})
            response = conn.getresponse()
            if response.status != 200:
                raise ImportErrorMessage(f"listmonk returned HTTP {response.status}. Check the URL and read permissions.")
            raw = response.read(MAX+1)
            if len(raw) > MAX:
                raise ImportErrorMessage("The listmonk response exceeds 2 MB.")
            if html:
                if not raw.strip() or "text/html" not in response.getheader("Content-Type", "").lower():
                    raise ImportErrorMessage("No HTML preview returned.")
                return raw.decode("utf-8")
            item = json.loads(raw)["data"]
            if not isinstance(item, dict):
                raise TypeError
            return item
        except (OSError, http.client.HTTPException, UnicodeError, json.JSONDecodeError, KeyError, TypeError) as exc:
            raise ImportErrorMessage("Couldn’t read listmonk. Check the server URL, TLS certificate, and API access.") from exc
        finally:
            conn.close()

    def drafts(self, page=1):
        if type(page) is not int or page < 1:
            raise ImportErrorMessage("Invalid page number.")
        data = self.get(f"campaigns?status=draft&no_body=true&page={page}&per_page=30")
        items = [dict(id=d["id"], name=d.get("name") or d.get("subject") or "Untitled")
                 for d in data.get("results") or [] if d.get("status") == "draft" and d.get("messenger","email") == "email"]
        return dict(items=items, more=page * 30 < data.get("total", 0))

    def draft(self, ident):
        if type(ident) is not int or ident < 1:
            raise ImportErrorMessage("Invalid draft ID.")
        item = self.get(f"campaigns/{ident}")
        if item.get("status") != "draft" or item.get("messenger", "email") != "email":
            raise ImportErrorMessage("Only email drafts can be imported.")
        if item.get("content_type") not in ("richtext", "html", "visual", "email-visual"):
            raise ImportErrorMessage("Select a draft with an HTML body.")
        template, rendered, notes = "", "", []
        tid = item.get("template_id")
        if type(tid) is int and tid > 0:
            try:
                template = self.get(f"templates/{tid}").get("body") or ""
            except ImportErrorMessage:
                notes.append("Template unavailable. Paste it in Template.")
        try:
            rendered = self.get(f"campaigns/{ident}/preview", html=True)
        except ImportErrorMessage:
            notes.append("No listmonk preview. Checking source only.")
        headers = ["From: " + item["from_email"]] if item.get("from_email") else []
        extra = item.get("headers") or []
        for entry in ([extra] if isinstance(extra, dict) else extra):
            if isinstance(entry, dict):
                for key, value in entry.items():
                    if key.lower() in ("x-mc-track", "x-mc-googleanalytics", "x-mc-googleanalyticscampaign"):
                        headers.append(f"{key}: {value}")
        return dict(subject=item.get("subject") or "", body=item.get("body") or "", template=template,
                    headers="\n".join(headers), rendered=rendered, name=item.get("name") or f"Draft {ident}",
                    note=" ".join(notes))
