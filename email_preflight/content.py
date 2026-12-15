"""Inbox metadata, received messages and static checks of rendered HTML."""
from email import policy
from email.parser import BytesParser
from html.parser import HTMLParser
import re
from urllib.parse import urlsplit

from .markup import Markup

PLACEHOLDER = re.compile(r"\b(?:lorem ipsum|todo|tbd|insert (?:subject|preheader|text) here)\b|\[(?:test|subject|preheader)\]", re.I)


class Snippet(HTMLParser):
    """Recognize common explicit preheaders without guessing from arbitrary copy."""
    def __init__(self):
        super().__init__()
        self.tag = ""
        self.parts = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if self.tag or self.parts or tag not in ("div", "p", "span", "td"):
            return
        names = str(values.get("class", "")) + " " + str(values.get("id", ""))
        style = re.sub(r"\s", "", values.get("style") or "").lower()
        if re.search(r"pre[-_]?header|preview[-_]?text", names, re.I) or "display:none" in style:
            self.tag = tag

    def handle_data(self, text):
        if self.tag:
            self.parts.append(text)

    def handle_endtag(self, tag):
        if tag == self.tag:
            self.tag = ""


def snippet(html):
    parser = Snippet()
    parser.feed(html)
    parser.close()
    return " ".join(re.sub("[\u200b-\u200d\ufeff\u034f]", "", "".join(parser.parts)).split())[:500]


def read_eml(raw):
    message = BytesParser(policy=policy.default).parsebytes(raw)
    part = message.get_body(preferencelist=("html",))
    if not part:
        raise ValueError("This message has no HTML body.")
    try:
        body = part.get_content()
    except (LookupError, UnicodeError) as exc:
        raise ValueError("Unsupported email character encoding.") from exc
    headers = ("From", "X-MC-Track", "X-MC-GoogleAnalytics", "X-MC-GoogleAnalyticsCampaign")
    return dict(body=body, subject=str(message.get("Subject", "")),
                headers="\n".join(f"{key}: {value}" for key in headers for value in message.get_all(key, [])),
                template="", rendered="", rendered_only=True)


def check_inbox(subject, preheader, html, add):
    if subject is None and preheader is None:
        return
    subject = (subject or "").strip()
    preheader = (preheader or "").strip() or snippet(html)
    if not subject:
        add("warning", "subject.empty", "Missing subject", "Enter the subject line for this email.", "subject")
    if not preheader:
        add("warning", "preheader.empty", "No preview text detected",
            "Enter the preheader or add preview text to the email HTML.", "preheader")
    if subject and subject.casefold() == preheader.casefold():
        add("warning", "preheader.repeat", "Preview text repeats the subject",
            "Use the preheader to add a detail readers won’t see in the subject.", "preheader")
    for field, text, limit in (("subject", subject, 70), ("preheader", preheader, 120)):
        if PLACEHOLDER.search(text):
            add("warning", field+".placeholder", "Possible placeholder in " + field,
                "Replace test or placeholder text before sending.", field)
        if len(text) > limit:
            add("warning", field+".length", "Long " + field,
                f"At {len(text)} characters, this may be cut off in the inbox. Review it on mobile.", field)


def check_rendered(html, rules, add, source="rendered"):
    """Check output independently of source-only listmonk tags and UTM rules."""
    if not html.strip():
        add("error", "rendered.empty", "Empty HTML output", "Check the selected message.", source)
        return
    page = Markup(html)
    if page.unclosed or page.actions or re.search(r"<no value>|&lt;no value&gt;|\*\|\w+\|\*", html, re.I):
        add("error", "rendered.variable", "Unresolved personalization",
            "The rendered HTML still contains a placeholder. Check the template and subscriber data.", source)
    for el in page.elements:
        if el.tag not in ("a", "area", "img"):
            continue
        image = el.tag == "img"
        if not image and "href" not in el.attrs and ("name" in el.attrs or "id" in el.attrs):
            continue
        url = el.attrs.get("src" if image else "href", "").strip()
        if image and "alt" not in el.attrs:
            add("warning", "rendered.alt", "Missing alt text in output",
                "Add an alt attribute to the original image.", source, el.line)
        if image and url.lower().startswith(("data:image/", "cid:")):
            continue
        if not image and (url.lower().startswith(("mailto:", "tel:", "sms:")) or
                          (url.startswith("#") and len(url) > 1)):
            continue
        try:
            dest = urlsplit(url)
            _ = dest.port
            if (not dest.hostname or dest.scheme not in ("http", "https") or "@TrackLink" in url
                    or dest.username is not None or re.search(r'[\s{}<>\\"]', url)):
                raise ValueError
            rules.check_host(dest.hostname, lambda *args: add(*args, source, el.line))
        except ValueError:
            add("error", "rendered.url", "Broken or unresolved URL in output",
                "Check the full URL after template rendering.", source, el.line)
