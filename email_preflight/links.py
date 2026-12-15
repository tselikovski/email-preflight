"""Opt-in public URL checks. No cookies, credentials, proxy, or automatic redirects."""
import http.client
from html import unescape
from ipaddress import ip_address, ip_network
import re
import socket
import ssl
import time
from urllib.parse import parse_qs, quote, unquote, urljoin, urlsplit

from .markup import Markup, expression
from .audit import TRACK
from .settings import domain

MAX_HOPS = 5
MAX_IMAGE = 1024 * 1024
SENSITIVE = re.compile(
    r"unsubscribe|opt[-_]?out|/sub(?:scription)?/|/link/|/campaign/[^/]+/[^/]+/px|"
    r"\b(?:confirm|activate|verify|delete|logout|reset|preferences|token|password|signature|auth|"
    r"recipient|subscriber|session|pixel|beacon|open|track)\b|[?&](?:email|e-?mail|user_id|access_token|api_key|key|sig)=|@", re.I)


def public(address):
    ip = ip_address(address)
    if ip.version == 6 and (ip.ipv4_mapped or ip.sixtofour or ip.teredo or
                            ip in ip_network("64:ff9b::/96") or ip in ip_network("64:ff9b:1::/48")):
        return False
    return ip.is_global and not ip.is_multicast and not ip.is_reserved


def validate(url, rules):
    if len(url) > 4096 or re.search(r'[\s{}<>\\"]', url):
        raise ValueError("Invalid or dynamic URL.")
    dest = urlsplit(url)
    if (dest.scheme not in ("http", "https") or not dest.hostname or dest.username is not None
            or dest.port not in (None, 443 if dest.scheme == "https" else 80)):
        raise ValueError("Only standard public HTTP and HTTPS URLs are supported.")
    host = domain(dest.hostname)
    if SENSITIVE.search(unquote(unquote(url))):
        raise ValueError("Potentially personal, tracking, or action URL. Skipped.")
    errors = []
    rules.check_host(host, lambda level, *_: errors.append(level))
    if "error" in errors:
        raise ValueError("Blocked, local, or test domain.")
    return dest, host


def targets(data, rules):
    items = {}
    for key in ("body", "template", "rendered"):
        for el in Markup(data.get(key, "")).elements:
            if el.tag not in ("a", "area", "img"):
                continue
            image = el.tag == "img"
            if image and any(el.attrs.get(d, "").removesuffix("px") in ("0", "1") for d in ("width", "height")):
                continue
            url = el.attrs.get("src" if image else "href", "").strip()
            wrap = TRACK.fullmatch(expression(url) or "")
            url = unescape(wrap[2]) if wrap else url.removesuffix("@TrackLink")
            if not url.lower().startswith(("http://", "https://")):
                continue
            url = url.partition("#")[0]
            if (url, image) in items:
                continue
            reason = ""
            try:
                validate(url, rules)
            except ValueError as exc:
                reason = str(exc)
            items[url, image] = dict(url=url, image=image, source=key, line=el.line, reason=reason)
    return list(items.values())


def request(url, image, rules, deadline):
    dest, host = validate(url, rules)
    port = 443 if dest.scheme == "https" else 80
    addresses = [a[4][0] for a in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)]
    if not addresses or not all(public(addr) for addr in addresses):
        raise ValueError("Nonpublic network destination. Skipped.")
    timeout = min(5, deadline - time.monotonic())
    if timeout <= 0:
        raise TimeoutError
    # Connect to the checked numeric address. Keep the original host for TLS and Host.
    conn = http.client.HTTPConnection(host, port, timeout=timeout)
    try:
        for address in addresses:
            try:
                conn.sock = socket.create_connection((address, port), timeout=timeout)
                break
            except OSError:
                timeout = min(5, deadline - time.monotonic())
                if address == addresses[-1] or timeout <= 0:
                    raise
        if dest.scheme == "https":
            conn.sock = ssl.create_default_context().wrap_socket(conn.sock, server_hostname=host)
        path = (dest.path or "/") + ("?" + dest.query if dest.query else "")
        path = quote(path, safe="/?:@!$&'()*+,;=-._~%[]")
        conn.request("GET" if image else "HEAD", path,
                     headers={"User-Agent": "EmailPreflight/0.2", "Connection": "close",
                              "Host": f"[{host}]" if ":" in host else host})
        res = conn.getresponse()
        size = res.getheader("Content-Length", "")
        size = int(size) if size.isdigit() else None
        mime = res.getheader("Content-Type", "").split(";")[0].strip().lower()
        if image and res.status == 200 and size is None:
            size = len(res.read(MAX_IMAGE+1))
        return res.status, res.getheader("Location"), mime, size
    finally:
        conn.close()


def verify(url, image, rules):
    seen, chain, problems = set(), [], []
    deadline = time.monotonic() + 12
    status, mime, size = 0, "", None
    try:
        initial, _ = validate(url, rules)
        tags = {k:v for k,v in parse_qs(initial.query).items() if k.startswith("utm_")}
        for _ in range(MAX_HOPS+1):
            dest, host = validate(url, rules)
            if url in seen:
                raise ValueError("Redirect loop.")
            if chain and rules.allowed and host not in rules.allowed and host != chain[-1]["host"]:
                problems.append(("warning", f"Redirect to unrecognized domain {host}."))
            seen.add(url)
            status, location, mime, size = request(url, image, rules, deadline)
            chain.append(dict(host=host, status=status))
            if status not in (301, 302, 303, 307, 308):
                break
            if not location:
                raise ValueError("Missing redirect destination.")
            url = urljoin(url, location).partition("#")[0]
            if dest.scheme == "https" and urlsplit(url).scheme == "http":
                raise ValueError("Redirect to insecure HTTP. Stopped.")
        else:
            raise ValueError("Too many redirects.")
        if not 200 <= status < 300:
            level = "warning" if status in (401, 403, 405, 429, 501) else "error"
            problems.append((level, f"HTTP {status}. Verify the URL manually."))
        else:
            changed = [key for key, values in tags.items() if parse_qs(dest.query).get(key) != values]
            if changed:
                problems.append(("warning", "Changed or lost UTM parameters — " + ", ".join(changed)[:140]))
            if image:
                if not mime.startswith("image/") or size == 0:
                    problems.append(("error", "Expected a nonempty image. Check the URL and content type."))
                if size and size > MAX_IMAGE:
                    problems.append(("warning", "Image exceeds 1 MB. Consider compressing it."))
                if mime in ("image/svg+xml", "image/avif", "image/webp"):
                    problems.append(("warning", "Check format support in your target email clients."))
    except ValueError as exc:
        problems.append(("warning", str(exc)[:180]))
    except (OSError, http.client.HTTPException):
        problems.append(("warning", "Network, TLS, or timeout error. Verify manually."))
    return dict(chain=chain, mime=mime[:80], size=size, problems=problems)
