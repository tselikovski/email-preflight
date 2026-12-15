"""Noninteractive layout preview with an explicit allowlist and no remote resources."""
from html import escape
from html.parser import HTMLParser
import re

TAGS = set(("p div span section article header footer main center nav aside address a br hr h1 h2 h3 h4 h5 h6 "
            "b strong em i u s sub sup small blockquote pre code ol ul li dl dt dd table tbody thead tfoot tr "
            "td th caption col colgroup font img figure figcaption style").split())
ATTRS = set("id class style dir lang align valign width height bgcolor cellpadding cellspacing border rowspan colspan color face size alt".split())
POLICY = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'">'


class Layout(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = ["<!doctype html><html><head>", POLICY,
                      "<style>body{overflow-wrap:anywhere}a{color:#245add;text-decoration:underline}img{background:#edf1f8}</style></head><body>"]
        self.in_style = False
        self.hidden = False

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "title"):
            self.hidden = True
        if tag not in TAGS or self.hidden:
            return
        self.in_style = tag == "style"
        safe = []
        for key, value in attrs:
            if key in ATTRS or (tag == "img" and key == "src" and re.match(r"data:image/(png|jpeg|gif|webp);base64,", value or "", re.I)):
                safe.append(f' {key}="{escape(value or "")}"')
        self.parts.append(f"<{tag}{''.join(safe)}>")

    def handle_endtag(self, tag):
        if tag in ("script", "title"):
            self.hidden = False
        if tag in TAGS:
            self.parts.append(f"</{tag}>")
        if tag == "style":
            self.in_style = False

    def handle_data(self, text):
        if not self.hidden:
            self.parts.append(text.replace("<", "\\3c ") if self.in_style else escape(text))


def layout(body, template="", subject="", *, rendered_only=False):
    slot = r'{{-?\s*template\s+"content"\s+\.\s*-?}}'
    if not rendered_only and template.strip():
        if len(re.findall(slot, template)) != 1:
            raise ValueError("The template needs exactly one content placeholder.")
        body = re.sub(slot, lambda _: body, template)
    samples = {".Subscriber.FirstName": "Alex", ".Subscriber.LastName": "Morgan",
               ".Subscriber.Name": "Alex Morgan", ".Subscriber.Email": "alex@example.org",
               ".Campaign.Subject": subject, "TrackView": ""}
    def substitute(match):
        key = match[1].strip()
        if key.startswith("TrackLink "):
            return "#"
        return escape(samples[key]) if key in samples else match[0]
    if not rendered_only:
        body = re.sub(r"{{-?([^{}]+?)-?}}", substitute, body)
    page = Layout()
    page.feed(body)
    page.close()
    return "".join(page.parts) + "</body></html>"
