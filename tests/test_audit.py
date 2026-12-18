import json
from pathlib import Path
import subprocess
import sys
import unittest

from email_preflight import audit
from email_preflight.settings import Rules

BASE = Path(__file__).resolve().parents[1]
FOOTER = '<a href="{{ UnsubscribeURL }}">Отписаться</a>{{ TrackView }}'
URL = "https://example.org/news?utm_source=digest&utm_medium=email&utm_campaign=winter"
LINK = f'<a href="{URL}@TrackLink">Новости</a>'
SLOT = '{{ template "content" . }}'


def codes(body, **options):
    return [item["code"] for item in audit(body, **options)["issues"]]


class AuditTests(unittest.TestCase):
    def test_examples(self):
        result = audit((BASE / "email_preflight/static/demo.html").read_text(), campaign="december")
        self.assertEqual((result["errors"], result["warnings"]), (2, 2))
        self.assertEqual([x["line"] for x in result["issues"]], [8, 8, 8, None])
        self.assertEqual(codes((BASE / "examples/body.html").read_text(),
                               template=(BASE / "examples/template.html").read_text(), campaign="december"), [])

    def test_english_report_preserves_user_values(self):
        result = audit(LINK.replace("winter", "декабрь") + FOOTER, campaign="январь")
        issue, = result["issues"]
        self.assertEqual(issue["code"], "utm.campaign")
        self.assertIn("Unexpected", issue["title"])
        self.assertIn("декабрь", issue["detail"])
        self.assertIn("январь", issue["detail"])

    def test_both_tracklink_forms(self):
        for href in [URL+"@TrackLink", '{{ TrackLink "'+URL+'" }}',
                     '{{- TrackLink "'+URL.replace("&", "&amp;")+'" -}}']:
            with self.subTest(href=href):
                self.assertEqual(codes(f'<a href="{href}">Go</a>'+FOOTER, campaign="winter"), [])

    def test_missing_tracklink(self):
        self.assertEqual(codes(LINK.replace("@TrackLink", "") + FOOTER), ["tracking.click"])

    def test_multiple_campaigns(self):
        self.assertEqual(codes(LINK + LINK.replace("winter", "fall") + FOOTER), ["utm.mixed"])

    def test_incomplete_utm(self):
        body = LINK.replace("digest", "").replace("winter", "old&utm_campaign=winter")
        self.assertCountEqual(codes(body + FOOTER, campaign="winter"),
                              ["utm.duplicate", "utm.missing", "utm.campaign"])

    def test_blank_utm_reports_only_missing_even_with_expected_values(self):
        rules = Rules(utm_source="digest", utm_medium="email")
        for value in ("digest", "email", "winter"):
            with self.subTest(value=value):
                body = LINK.replace(value, "%20") + FOOTER
                self.assertEqual(codes(body, rules=rules, campaign="winter"), ["utm.missing"])
        self.assertEqual(codes(LINK.replace("digest", "Digest") + FOOTER, rules=rules), ["utm.value"])

    def test_body_requires_nonempty_utm_on_each_link(self):
        body = "\n".join([LINK,
                          '<a href="https://example.org/a@TrackLink">First</a>',
                          '<area href="https://example.org/b?utm_source=x&amp;utm_medium=%20'
                          '&amp;utm_campaign=winter@TrackLink">',
                          '<a href=\'{{ TrackLink "https://example.org/c?utm_medium=email" }}\'>More</a>',
                          FOOTER])
        report = audit(body)
        self.assertEqual((report["errors"], report["warnings"]), (3, 0))
        for issue, line, missing in zip(report["issues"], (2, 3, 4),
                                        (("utm_source", "utm_medium", "utm_campaign"),
                                         ("utm_medium",), ("utm_source", "utm_campaign"))):
            self.assertEqual((issue["code"], issue["source"], issue["line"]), ("utm.missing", "body", line))
            for key in ("utm_source", "utm_medium", "utm_campaign"):
                self.assertEqual(key in issue["detail"], key in missing)

    def test_mandrill_auto_tagging_does_not_replace_body_utm(self):
        headers = "X-MC-GoogleAnalytics: example.org\nX-MC-GoogleAnalyticsCampaign: winter"
        body = '<a href="https://example.org/news">Read</a>' + FOOTER
        issue, = audit(body, headers=headers, clicks=False, campaign="winter")["issues"]
        self.assertEqual((issue["severity"], issue["code"]), ("error", "utm.missing"))
        self.assertIn("Mandrill", issue["detail"])
        self.assertEqual(codes(body, headers=headers, clicks=False, utm=False), [])
        self.assertEqual(codes(LINK + FOOTER, headers=headers), ["smtp.utm", "smtp.domain"])

    def test_body_requirement_does_not_apply_to_template_or_output(self):
        link = '<a href="https://example.org/news@TrackLink">Read</a>'
        issue, = audit(LINK, template=SLOT + FOOTER + link)["issues"]
        self.assertEqual((issue["severity"], issue["code"], issue["source"]),
                         ("warning", "utm.missing", "template"))
        rendered = link.replace("@TrackLink", "")
        self.assertEqual(codes(rendered, rendered_only=True), [])
        self.assertEqual(codes(LINK + FOOTER, rendered=rendered), [])

    def test_untracked_service_links(self):
        for href in ("mailto:a@example.org", "#section", "tel:1234", "sms:1234",
                     "{{ MessageURL }}", "{{ ManageURL }}", "{{ OptinURL }}"):
            self.assertEqual(codes(f'<a href="{href}">Go</a>' + FOOTER), [])

    def test_bad_href(self):
        for href in ("#", "", "/page", "https://[a", "https://a.com:bad", "javascript:void(0)",
                     "https://example.org@TrackLink?x=3", "https://a.org/abc def", "https://a.org/@tracklink"):
            with self.subTest(href=href):
                self.assertEqual(codes(f'<a href="{href}">Go</a>'+FOOTER), ["link.invalid"])

    def test_test_hosts_and_production_dev_tld(self):
        for host in ("sandbox.example.com", "127.0.0.1", "localhost", "example.test", "qa-staging.example.org"):
            self.assertEqual(codes(LINK.replace("example.org", host)+FOOTER), ["link.test"])
        self.assertEqual(codes(LINK.replace("example.org", "product.dev")+FOOTER), [])

    def test_dynamic_url_not_assumed_safe(self):
        self.assertEqual(codes('<a href="{{ .Subscriber.Attribs.url }}">Go</a>' + FOOTER), ["link.dynamic"])

    def test_comments_are_not_tracking_or_unsubscribe(self):
        self.assertCountEqual(codes("<!--"+FOOTER+"-->{{ UnsubscribeURL }}"),
                              ["unsubscribe.missing", "tracking.pixel"])

    def test_invalid_pixel_position(self):
        self.assertEqual(codes(FOOTER.replace("{{ TrackView }}", '<p title="{{ TrackView }}">a</p>')),
                         ["tracking.pixel"])

    def test_wrapper(self):
        for slot in ("", SLOT+SLOT):
            self.assertEqual(codes(LINK, template=slot+FOOTER), ["template.content"])
        result = audit(LINK+"{{ TrackView }}", template=SLOT+"\n"+FOOTER)
        issue, = result["issues"]
        self.assertEqual((issue["code"], issue["source"], issue["line"]),
                         ("tracking.duplicate_pixel", "template", 2))

    def test_personalization(self):
        self.assertEqual(codes("{{ .Subscriber.FirstName }} {{ .Subscriber.Attribs.company }}" + FOOTER), [])
        self.assertCountEqual(codes("{{ .Subscriber.FristName }} {{ Campaign.Name }}"+FOOTER),
                              ["template.field", "template.dot"])
        self.assertIn("template.braces", codes("{{ .Subscriber.Name " + FOOTER))

    def test_html(self):
        self.assertCountEqual(codes('<img src="/test.jpg"><script>alert(1)</script>'+FOOTER),
                              ["html.image", "html.alt", "html.script"])

    def test_toggles(self):
        self.assertEqual(codes('<a href="https://example.org">Go</a>'+FOOTER.replace("{{ TrackView }}", ""),
                               utm=False, opens=False, clicks=False), [])

    def test_mandrill_overrides(self):
        body = LINK + FOOTER
        self.assertEqual(codes(body, headers="X-MC-Track: clicks_textonly"), [])
        self.assertCountEqual(codes(body, headers="x-mc-track: opens, clicks_htmlonly"),
                              ["smtp.opens", "smtp.clicks"])
        self.assertEqual(codes(body, headers="X-MC-Track: clicks_all, clicks_htmlonly"), ["smtp.track"])
        self.assertIn("smtp.header", codes(body, headers="X-MC-Track: opens\nX-MC-Track: clicks"))

    def test_mandrill_utm_domains(self):
        headers = "X-MC-GoogleAnalytics: example.org\nX-MC-GoogleAnalyticsCampaign: fall"
        self.assertCountEqual(codes(LINK + FOOTER, headers=headers, campaign="winter"),
                              ["smtp.utm", "smtp.domain", "utm.campaign"])
        self.assertEqual(codes(LINK.replace("example.org","www.example.org")+FOOTER, headers=headers), [])

    def test_explicit_tracking_off_and_invalid_combinations(self):
        self.assertEqual(codes(LINK + FOOTER, headers="X-MC-Track: none"), [])
        for value in ("none, opens", "none, clicks", "none, none", "opnes"):
            with self.subTest(value=value):
                self.assertEqual(codes(LINK + FOOTER, headers="X-MC-Track: " + value), ["smtp.track"])

    def test_repeated_tracking_header_has_no_order_dependent_mode(self):
        for first, second in (("opens", "clicks"), ("clicks", "opens")):
            headers = f"X-MC-Track: {first}\nX-MC-Track: {second}"
            self.assertEqual(codes(LINK + FOOTER, headers=headers), ["smtp.header"])

    def test_cli_exit_codes(self):
        for body, flags, expected in [(FOOTER, [], 0), ("", [], 1),
                                       ('<a href="https://example.org/@TrackLink">Go</a>'+FOOTER, [], 1),
                                       ('<a href="https://example.org/@TrackLink">Go</a>'+FOOTER, ["--no-utm"], 0),
                                       (FOOTER+"{{ TrackView }}", [], 0),
                                       (FOOTER+"{{ TrackView }}", ["--strict"], 1)]:
            proc = subprocess.run([sys.executable, "-m", "email_preflight", "check", "-", "--json", *flags],
                                  cwd=BASE, input=body, capture_output=True, text=True)
            self.assertEqual(proc.returncode, expected, proc.stderr)
            self.assertIn("issues", json.loads(proc.stdout))
