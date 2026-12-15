"""One local set of rules, separate from the contents of any campaign."""
from dataclasses import asdict, dataclass
from ipaddress import ip_address
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile

SETTINGS_FILE = Path("private/settings.json")
TEST_LABELS = {"localhost", "staging", "stage", "test", "dev", "sandbox", "local", "internal"}


def domain(value):
    name = value.lower().removesuffix(".")
    try:
        return str(ip_address(name))
    except ValueError:
        pass
    try:
        name = name.encode("idna").decode("ascii")
    except UnicodeError:
        raise ValueError("Check the spelling of the domain.") from None
    if len(name) > 253 or not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?", part)
                                  for part in name.split(".")):
        raise ValueError("Enter domain names without protocols, paths, ports, or wildcards.")
    return name


def split_list(value):
    return [s for s in re.split(r"[,;\s]+", value.strip()) if s]


@dataclass(frozen=True)
class Rules:
    allowed: frozenset[str] = frozenset()
    blocked: frozenset[str] = frozenset()
    senders: frozenset[str] = frozenset()
    utm_source: str = ""
    utm_medium: str = ""
    clicks: bool = True
    opens: bool = True
    utm: bool = True
    unsubscribe: bool = True

    @classmethod
    def parse(cls, values):
        defaults = asdict(cls())
        if not isinstance(values, dict) or values.keys() - defaults.keys():
            raise ValueError("Unrecognized settings format.")
        data = {}
        for key, value in values.items():
            if isinstance(defaults[key], bool):
                if not isinstance(value, bool):
                    raise ValueError("Check the settings toggles.")
                data[key] = value
            elif not isinstance(value, str) or len(value) > 4096:
                raise ValueError("Limit each field to 4,096 characters.")
            elif key in ("allowed", "blocked"):
                data[key] = frozenset(domain(v) for v in split_list(value))
            elif key == "senders":
                senders = frozenset(v.lower() for v in split_list(value))
                if any(not re.fullmatch(r"[^@<>]+@[^@<>]+\.[^@<>]+", v) for v in senders):
                    raise ValueError("Enter sender email addresses in the format name@example.org.")
                data[key] = senders
            else:
                data[key] = value.strip()
        rules = cls(**data)
        if rules.allowed & rules.blocked:
            raise ValueError("A domain appears on both lists. Keep it on just one.")
        if any(isinstance(v, str) and len(v) > 4096 for v in rules.values().values()):
            raise ValueError("Shorten the list to 4,096 characters or fewer.")
        return rules

    def values(self):
        return {k: ", ".join(sorted(v)) if isinstance(v, frozenset) else v for k, v in asdict(self).items()}

    def check_host(self, host, report):
        try:
            name = domain(host)
        except ValueError:
            report("error", "link.domain", "Invalid domain", "Check the URL in the HTML.")
            return
        try:
            local = not ip_address(name).is_global
        except ValueError:
            local = name == "localhost" or name.endswith((".localhost", ".local"))
        labels = re.split(r"[.-]", name.removesuffix(".dev"))
        if name in self.blocked:
            report("error", "link.blocked", "Blocked domain",
                   f"Your settings block {host}. Replace the URL before sending.")
        elif local or (name not in self.allowed and TEST_LABELS.intersection(labels)):
            report("error", "link.test", "Possible test domain",
                   f"Verify that {host} is the intended destination before sending.")
        elif self.allowed and name not in self.allowed:
            report("warning", "link.unknown", "Unrecognized domain",
                   f"Your allowed domains don’t include {host}. Check the domain and subdomain.")


def load_rules(path=SETTINGS_FILE):
    try:
        return Rules.parse(json.loads(path.read_text(encoding="utf-8")))
    except FileNotFoundError:
        if path != SETTINGS_FILE:
            raise
        return Rules()


def save_rules(rules, path=SETTINGS_FILE):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", dir=path.parent, encoding="utf-8", delete=False) as tmp:
        json.dump(rules.values(), tmp, ensure_ascii=False, indent=2)
    Path(tmp.name).replace(path)
