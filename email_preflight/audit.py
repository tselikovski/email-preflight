"""Static checks. No outbound requests, rendering, or template execution."""
from collections import Counter
from html import unescape
from dataclasses import replace
from email.utils import parseaddr
import re
from urllib.parse import parse_qs, urlsplit

from .content import check_inbox, check_rendered
from .mandrill import parse_headers
from .markup import Markup, expression
from .settings import Rules

SUBSCRIBER = set("UUID Email Name FirstName LastName Status Attribs CreatedAt UpdatedAt".split())
CAMPAIGN = {"UUID", "Name", "Subject", "FromEmail"}
UTM = ("utm_source", "utm_medium", "utm_campaign")
SERVICE = {"MessageURL", "ManageURL", "OptinURL", "UnsubscribeURL"}
TRACK = re.compile(r'TrackLink\s+(["`])(.+?)\1', re.S)


def check_sender(headers, senders, add):
    if not senders:
        return
    matches = [(line, value) for line, value in enumerate(headers.splitlines(), 1)
               if value.partition(":")[0].strip().lower() == "from" and ":" in value]
    if not matches:
        add("warning", "sender.missing", "Missing From header",
            "Add a From header with the sender’s email address in the SMTP tab.", "headers")
    elif len(matches) > 1 or parseaddr(matches[0][1].partition(":")[2])[1].lower() not in senders:
        add("error", "sender.unexpected", "Check the sender address",
            "Use a single From header with an address on your allowed senders list.", "headers", matches[0][0])


def check_action(action, report):
    if action.startswith("/*"):
        return
    for kind, field in re.findall(r"\.(Subscriber|Campaign)\.(\w+)", action):
        choices = SUBSCRIBER if kind == "Subscriber" else CAMPAIGN
        if field not in choices:
            hint = " Use .Subscriber.Attribs for custom fields." if kind == "Subscriber" else ""
            report("error", "template.field", "Unknown template field",
                   f"Check the spelling and capitalization of .{kind}.{field[:64]}.{hint}")
    if action.startswith(("Subscriber.", "Campaign.")):
        report("error", "template.dot", "Missing period before a field",
               "Start the field with a period, as in {{ .Subscriber.FirstName }}.")


def check_element(el, report, counts, rules, smtp, campaign, seen_campaigns, *, in_body):
    if el.tag == "script" or any(k.startswith("on") for k in el.attrs):
        report("warning", "html.script", "Active content in email",
               "Remove scripts and event handlers. Use standard links instead.")
    if el.tag == "img":
        src = el.attrs.get("src", "")
        if not src or not src.lower().startswith(("https://", "http://", "cid:", "data:", "{{")):
            report("error", "html.image", "Invalid image URL",
                   "Use a full image URL or a cid: reference to an attachment.")
        if src.lower().startswith(("http://", "https://")):
            try:
                host = urlsplit(src).hostname or ""
                if "{{" not in host:
                    rules.check_host(host, report)
            except ValueError:
                report("error", "html.image", "Invalid image URL", "Enter the full image URL.")
        if "alt" not in el.attrs:
            report("warning", "html.alt", "Missing alt text",
                   'Add descriptive alt text or use alt="" for a decorative image.')
    if el.tag not in ("a", "area"):
        return
    if "href" not in el.attrs and ("name" in el.attrs or "id" in el.attrs):
        return
    href = el.attrs.get("href", "").strip()
    action = expression(href)
    if action in SERVICE:
        counts["unsubscribe"] += int(action == "UnsubscribeURL")
        return
    if href.lower().startswith(("mailto:", "tel:", "sms:")) or (href.startswith("#") and len(href) > 1):
        return

    counts["links"] += 1
    wrapped = TRACK.fullmatch(action or "")
    if wrapped:
        href = unescape(wrapped[2])
    tracked = bool(wrapped) or href.endswith("@TrackLink")
    if href.endswith("@TrackLink"):
        href = href.removesuffix("@TrackLink")
    if "{{" in href:
        # Even with dynamic query parameters the host may be static.
        if re.match(r"^https?://[^/?#{}]+[/?#]", href, re.I):
            try:
                rules.check_host(urlsplit(href).hostname or "", report)
            except ValueError:
                report("error", "link.invalid", "Invalid link", "Check the domain name.")
        report("warning", "link.dynamic", "Dynamic link",
               "Check the final URL and tracking in a test email after listmonk fills in the variables.")
        return
    try:
        url = urlsplit(href)
        host = (url.hostname or "").rstrip(".")
        _ = url.port
        if (url.scheme not in ("https", "http") or not host or url.username is not None
                or re.search(r'[\s<>"\\]', href) or re.search(r'@tracklink', href, re.I)):
            raise ValueError
    except ValueError:
        report("error", "link.invalid", "Invalid link",
               "Use a full URL starting with https://. If you use @TrackLink, place it at the end of the URL.")
        return

    rules.check_host(host, report)
    if url.scheme == "http":
        report("warning", "link.http", "Link uses HTTP",
               "Check whether the page is available over HTTPS.")
    if tracked:
        counts["tracked"] += 1
    elif rules.clicks:
        report("warning", "tracking.click", "Click tracking missing in listmonk",
               "Append @TrackLink to the URL inside href or use the TrackLink function.")

    check_tags(url, host, tracked, smtp, rules, campaign, seen_campaigns, report, in_body=in_body)


def check_tags(url, host, tracked, smtp, rules, campaign, seen_campaigns, report, *, in_body):
    params = parse_qs(url.query, keep_blank_values=True)
    auto = host in smtp.domains
    if auto and any(key.startswith("utm_") for key in params):
        report("warning", "smtp.utm", "Conflicting UTM settings",
               "Both Mandrill and the email add UTM parameters for this domain. Check the final URL.")
    if auto and tracked:
        report("warning", "smtp.domain", "Tracking may change the domain",
               "Mandrill may see the listmonk tracking domain after TrackLink rewrites the URL. Verify the UTM parameters.")
    if rules.utm:
        for key in ("utm_source", "utm_medium"):
            expected = getattr(rules, key)
            if expected and any(v.strip() and v != expected for v in params.get(key, [])):
                report("error", "utm.value", f"Unexpected {key} value",
                       f"Your settings specify “{expected[:80]}” for {key}. Check the URL.")
        missing = [k for k in UTM if not any(v.strip() for v in params.get(k, []))]
        if missing and (in_body or not auto):
            detail = "Add values for " + ", ".join(missing) + " to the URL."
            if auto:
                detail += " Review Mandrill auto-tagging for this domain to avoid duplicate parameters."
            report("error" if in_body else "warning", "utm.missing", "Missing UTM parameters", detail)
        duplicates = [k for k, values in params.items() if k.startswith("utm_") and len(values) > 1]
        if duplicates:
            report("warning", "utm.duplicate", "Duplicate UTM parameters",
                   "Keep one value for each of these parameters — " + ", ".join(duplicates)[:120] + ".")
        names = {v for v in params.get("utm_campaign", []) if v.strip()}
        if auto and smtp.campaign:
            names.add(smtp.campaign)
        if campaign and auto and not smtp.campaign:
            report("warning", "smtp.campaign", "Missing Mandrill campaign name",
                   "Set X-MC-GoogleAnalyticsCampaign or check your sender settings.")
        if campaign and names - {campaign}:
            value = sorted(names - {campaign})[0]
            report("error", "utm.campaign", "Unexpected utm_campaign value",
                   f"Found “{value[:80]}” instead of “{campaign[:80]}”. Check the campaign name.")
        seen_campaigns.update(names)


def audit(body: str, *, template: str = "", headers: str = "", campaign: str = "",
          clicks: bool | None = None, opens: bool | None = None, utm: bool | None = None,
          utm_source: str | None = None, utm_medium: str | None = None,
          subject: str | None = None, preheader: str | None = None,
          rendered: str = "", rendered_only: bool = False, rules: Rules | None = None) -> dict:
    """Check a listmonk marketing email and optional wrapper and SMTP overrides."""
    overrides = dict(clicks=clicks, opens=opens, utm=utm)
    for key, value in (("utm_source", utm_source), ("utm_medium", utm_medium)):
        if value is not None:
            if len(value) > 4096:
                raise ValueError("Limit each UTM value to 4,096 characters.")
            overrides[key] = value.strip()
    rules = replace(rules or Rules(), **{k: v for k, v in overrides.items() if v is not None})
    issues = []
    counts = Counter(links=0, tracked=0, pixels=0, unsubscribe=0)
    campaign = campaign.strip()
    seen_campaigns = set()

    def add(severity, code, title, detail, source="body", line=None):
        issues.append(dict(severity=severity, code=code, title=title, detail=detail,
                           source=source, line=line))

    check_sender(headers, rules.senders, add)
    smtp = parse_headers(headers, add)
    inbox_html = rendered or (template + "\n" + body)
    check_inbox(subject, preheader, inbox_html, add)
    if rendered_only:
        check_rendered(body, rules, add, "body")
        counts["links"] = sum(el.tag in ("a", "area") for el in Markup(body).elements)
        rules = replace(rules, clicks=False, opens=False, utm=False, unsubscribe=False)
    elif rendered:
        check_rendered(rendered, rules, add)
    if not rendered_only and not body.strip():
        add("error", "html.empty", "Empty email", "Paste your email HTML.")
    for source, html in ([] if rendered_only else [("body", body), ("template", template)]):
        if not html.strip():
            continue
        try:
            page = Markup(html)
        except (ValueError, AssertionError) as exc:
            raise ValueError("Couldn’t parse the email. Check your HTML.") from exc

        if source == "template":
            slots = sum(bool(re.fullmatch(r'template\s+"content"\s+\.', action))
                        for action, _, attr in page.actions if not attr)
            if slots != 1:
                add("error", "template.content", "Check the content placeholder",
                    'Include {{ template "content" . }} exactly once in the shared template.', source)
        for action, line, attr in page.actions:
            if action == "TrackView" and not attr:
                counts["pixels"] += 1
                if counts["pixels"] > 1:
                    add("warning", "tracking.duplicate_pixel", "Duplicate open tracking pixel",
                        "Keep just one {{ TrackView }} across the email and its template.", source, line)
            check_action(action, lambda *args: add(*args, source, line))

        if page.unclosed:
            add("error", "template.braces", "Unclosed template expression",
                "Make sure each {{ has a matching }}.", source)
        for el in page.elements:
            def report(*args):
                add(*args, source, el.line)

            check_element(el, report, counts, rules, smtp, campaign, seen_campaigns, in_body=source == "body")

    if not campaign and len(seen_campaigns) > 1:
        add("warning", "utm.mixed", "Inconsistent utm_campaign values",
            "Enter the expected campaign name or review the UTM parameters in each link.")
    if rules.unsubscribe and not counts["unsubscribe"]:
        add("error", "unsubscribe.missing", "Missing unsubscribe link",
            'Add <a href="{{ UnsubscribeURL }}">Unsubscribe</a> or include your shared template.')
    if rules.opens and not counts["pixels"]:
        add("warning", "tracking.pixel", "Missing open tracking pixel",
            "Add {{ TrackView }} once in the email footer or shared template.")
    if smtp.clicks and counts["tracked"]:
        add("warning", "smtp.clicks", "Duplicate click tracking",
            "Both TrackLink and Mandrill track HTML links. Check the redirects in a test email.", "headers")
    if smtp.opens and counts["pixels"]:
        add("warning", "smtp.opens", "Duplicate open tracking",
            "Both listmonk and Mandrill add a tracking pixel. Choose one service to track opens.", "headers")
    issues.sort(key=lambda i: i["severity"] != "error")
    errors = sum(i["severity"] == "error" for i in issues)
    return dict(errors=errors, warnings=len(issues) - errors, counts=dict(counts), issues=issues,
                checks=dict(rendered=bool(rendered) or rendered_only, rendered_only=rendered_only,
                            inbox=subject is not None or preheader is not None, clicks=rules.clicks, opens=rules.opens, utm=rules.utm, unsubscribe=rules.unsubscribe,
                            smtp=smtp.supplied, campaign=campaign, sender_check=bool(rules.senders),
                            domain_lists=bool(rules.allowed or rules.blocked)))
