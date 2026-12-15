from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from email_preflight import audit
from email_preflight.settings import Rules, load_rules, save_rules

FOOTER = '<a href="{{ UnsubscribeURL }}">Отписаться</a>{{ TrackView }}'
LINK = '<a href="https://example.org/?utm_source=weekly&utm_medium=email&utm_campaign=w@TrackLink">Go</a>'


def codes(body=LINK, *, headers="", **settings):
    result = audit(body + FOOTER, headers=headers, rules=Rules.parse(settings))
    return [i["code"] for i in result["issues"]]


class SettingsTests(unittest.TestCase):
    def test_exact_domain(self):
        self.assertEqual(codes(allowed="EXAMPLE.ORG., another.org"), [])
        self.assertEqual(codes(allowed="www.example.org"), ["link.unknown"])
        self.assertEqual(codes(LINK.replace("example.org", "example.org.evil.net"), allowed="example.org"),
                         ["link.unknown"])
        self.assertEqual(codes(blocked="example.org", allowed="other.org"), ["link.blocked"])

    def test_known_test_name(self):
        self.assertEqual(codes(LINK.replace("example.org", "dev.example.org"), allowed="dev.example.org"), [])
        self.assertEqual(codes(LINK.replace("example.org", "127.0.0.1"), allowed="127.0.0.1"), ["link.test"])

    def test_non_ascii(self):
        self.assertEqual(codes(LINK.replace("example.org", "пример.рф"),
                               blocked="xn--e1afmkfd.xn--p1ai"), ["link.blocked"])

    def test_image_in_template(self):
        template = '{{ template "content" . }}\n<img src="https://beta.example.org/1.jpg" alt="">'
        result = audit(FOOTER, template=template, rules=Rules.parse({"blocked":"beta.example.org"}))
        issue, = result["issues"]
        self.assertEqual((issue["code"], issue["source"], issue["line"]), ("link.blocked", "template", 2))

    def test_known_domain_dynamic_query(self):
        self.assertCountEqual(codes(LINK.replace("weekly", "{{ .Campaign.Name }}"), blocked="example.org"),
                              ["link.blocked", "link.dynamic"])

    def test_senders(self):
        senders = "news@example.org, hello@example.org"
        self.assertEqual(codes(headers="From: Alex <HELLO@example.org>", senders=senders), [])
        self.assertEqual(codes(headers="From: wrong@example.org", senders=senders), ["sender.unexpected"])
        self.assertEqual(codes(senders=senders), ["sender.missing"])

    def test_source_medium(self):
        self.assertEqual(codes(utm_source="weekly", utm_medium="email"), [])
        self.assertEqual(codes(utm_source="digest", utm_medium="other"), ["utm.value", "utm.value"])
        self.assertEqual(codes(utm_source="digest", utm=False), [])

    def test_required_elements(self):
        result = audit("<p>Test</p>", rules=Rules.parse({"unsubscribe":False, "opens":False}))
        self.assertEqual(result["issues"], [])

    def test_validation(self):
        for invalid in [{"blocked":"https://test.org"}, {"allowed":"*.test.org"},
                        {"allowed":"a.org", "blocked":"A.org."}, {"senders":"oops"},
                        {"headers":"secret"}, {"clicks":"false"}, {"blocked":None}]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                Rules.parse(invalid)

    def test_persistence(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "private" / "settings.json"
            rules = Rules.parse({"allowed":"пример.рф, EXAMPLE.ORG", "utm":False, "senders":"user@example.org"})
            save_rules(rules, path)
            self.assertEqual(load_rules(path), rules)
            save_rules(Rules(), path)
            self.assertEqual(load_rules(path), Rules())
