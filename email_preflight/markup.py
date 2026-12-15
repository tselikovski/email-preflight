"""Read the static parts of listmonk HTML without running Go templates."""
from dataclasses import dataclass
from html.parser import HTMLParser
import re
import secrets


@dataclass(frozen=True)
class Element:
    tag: str
    attrs: dict[str, str]
    line: int


def expression(text):
    if text.startswith("{{") and text.endswith("}}"):
        return text[2:-2].removeprefix("-").removesuffix("-").strip()
    return None


class Markup(HTMLParser):
    def __init__(self, source: str):
        super().__init__()
        self.actions = []
        self.elements = []
        self.masked = []
        self.ignored = None
        self.unclosed = False
        # Hide nested quotes in href="{{ TrackLink "..." }}" from the HTML lexer.
        # Keep newlines so reported line numbers refer to the unmodified input.
        self.prefix = "pf" + secrets.token_hex(8)
        self.token = re.compile(self.prefix + r"(\d+)\n*;")
        self.feed(self.mask(source))
        self.close()

    def mask(self, source):
        chunks = []
        offset = 0
        while (start := source.find("{{", offset)) >= 0:
            end = source.find("}}", start + 2)
            if end < 0:
                self.unclosed = True
                break
            if source.find("{{", start + 2, end) >= 0:
                self.unclosed = True
            chunks.append(source[offset:start])
            offset = end + 2
            original = source[start:offset]
            chunks.append(f"{self.prefix}{len(self.masked)}" + "\n" * original.count("\n") + ";")
            self.masked.append(original)
        chunks.append(source[offset:])
        return "".join(chunks)

    def read(self, text, in_attribute=False):
        line, offset = self.getpos()[0], 0

        def restore(match):
            nonlocal line, offset
            original = self.masked[int(match[1])]
            line += text.count("\n", offset, match.start())
            offset = match.start()
            self.actions.append((expression(original), line, in_attribute))
            return original

        return self.token.sub(restore, text) if self.prefix in text else text

    def handle_starttag(self, tag, attrs):
        if self.ignored:
            return
        if tag in ("script", "style", "title"):
            self.ignored = tag
        values = {key: self.read(value or "", in_attribute=True) for key, value in attrs}
        self.elements.append(Element(tag, values, self.getpos()[0]))

    def handle_endtag(self, tag):
        if tag == self.ignored:
            self.ignored = None

    def handle_data(self, data):
        if not self.ignored:
            self.read(data)
