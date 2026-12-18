"""Per-message overrides only. Account defaults are unknown."""
from dataclasses import dataclass, field


@dataclass
class Mandrill:
    opens: bool = False
    clicks: bool = False
    domains: set[str] = field(default_factory=set)
    campaign: str = ""
    supplied: bool = False


def parse_headers(text, add):
    settings = Mandrill()
    headers = {}
    invalid_track = False
    supported = {"x-mc-track", "x-mc-googleanalytics", "x-mc-googleanalyticscampaign"}
    for number, line in enumerate(text.splitlines(), 1):
        if not line.strip():
            continue
        name, sep, value = line.partition(":")
        name = name.strip().lower()
        if name not in supported:
            continue
        settings.supplied = True
        if not sep or not value.strip() or name in headers:
            if name == "x-mc-track":
                invalid_track = True
            add("error", "smtp.header", "Invalid Mandrill header",
                f"Include {name} only once and give it a value.", "headers", number)
        headers[name] = (value.strip(), number)

    if not settings.supplied and any(v.strip() and not v.lower().lstrip().startswith("from:")
                                     for v in text.splitlines()):
        add("warning", "smtp.unknown", "No tracking headers found",
            "Add X-MC-Track or X-MC-GoogleAnalytics. Account defaults are unknown.", "headers")
    if "x-mc-track" in headers and not invalid_track:
        raw, line = headers["x-mc-track"]
        tokens = [part.strip().lower() for part in raw.split(",")]
        clicks = {"clicks", "clicks_all", "clicks_htmlonly", "clicks_textonly"}
        if tokens == ["none"]:
            # The editor uses this explicit opt-out instead of inheriting account defaults.
            settings.opens = settings.clicks = False
        elif (len(tokens) > 2 or len(set(tokens)) != len(tokens)
                or set(tokens) - clicks - {"opens"} or len(set(tokens) & clicks) > 1):
            add("warning", "smtp.track", "Check X-MC-Track",
                "The tracking modes conflict or contain an unknown value. For HTML, try opens, clicks_htmlonly. "
                "Invalid values may disable tracking.", "headers", line)
        else:
            settings.opens = "opens" in tokens
            settings.clicks = bool(set(tokens) & (clicks - {"clicks_textonly"}))

    if "x-mc-googleanalytics" in headers:
        raw, line = headers["x-mc-googleanalytics"]
        settings.domains = {part.strip().lower() for part in raw.split(",")}
        if any(not item or any(ch in item for ch in "/ :*") for item in settings.domains):
            add("error", "smtp.domains", "Check the Google Analytics domains",
                "Enter exact domain names separated by commas. Omit the protocol and path.", "headers", line)
    if "x-mc-googleanalyticscampaign" in headers:
        settings.campaign, line = headers["x-mc-googleanalyticscampaign"]
        if not settings.domains:
            add("warning", "smtp.no_domains", "Missing domains for UTM tracking",
                "Check X-MC-GoogleAnalytics and your account settings.", "headers", line)
    return settings
