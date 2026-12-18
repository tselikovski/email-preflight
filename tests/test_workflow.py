from email.message import EmailMessage
from html.parser import HTMLParser
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import threading
import unittest
from unittest.mock import patch
from urllib.parse import urljoin

from email_preflight import audit
from email_preflight.content import read_eml, snippet
from email_preflight.links import targets, validate, verify, public
from email_preflight.listmonk import Listmonk, ImportErrorMessage
from email_preflight.preview import layout
from email_preflight.server import ASSETS, STATIC, Handler, dispatch
from email_preflight.settings import Rules

RULES = Rules()
URL = "https://example.org/news?utm_campaign=winter"
BODY = '<p>Hi {{ .Subscriber.FirstName }}!</p>'
TEMPLATE = '{{ template "content" . }}<a href="{{ UnsubscribeURL }}">Leave</a>{{ TrackView }}'


def codes(**kwargs):
    return [i["code"] for i in audit(BODY, template=TEMPLATE, **kwargs)["issues"]]


class ContentTests(unittest.TestCase):
    def test_homepage_assets_resolve_beside_index(self):
        resources = []

        class Resources(HTMLParser):
            def handle_starttag(self, tag, attrs):
                if tag in ("link", "script", "img"):
                    resources.append(dict(attrs)["href" if tag == "link" else "src"])

        index = STATIC / "index.html"
        Resources().feed(index.read_text(encoding="utf-8"))
        self.assertIn("/style.css", [urljoin("/", ref) for ref in resources])
        for ref in resources:
            with self.subTest(resource=ref):
                name, _ = ASSETS[urljoin("/", ref)]
                self.assertEqual(urljoin(index.as_uri(), ref), (STATIC / name).as_uri())
                self.assertTrue((STATIC / name).is_file())

    @patch("email_preflight.server.load_rules", return_value=Rules(
        utm_source="default", utm_medium="other", blocked=frozenset({"example.org"})))
    def test_per_email_rules_only_override_this_check(self, load):
        body = '<a href="https://example.org/a?utm_source=news&amp;utm_medium=email&amp;utm_campaign=jan">A</a>'
        data = dict(body=body, template=TEMPLATE, campaign="jan", utm_source=" news ",
                    utm_medium="email", headers="X-MC-Track: clicks_htmlonly", clicks=False)

        def issues(**overrides):
            result = dispatch("/audit", {**data, **overrides})
            return [item["code"] for item in result["issues"]]

        self.assertEqual(issues(), ["link.blocked"])
        self.assertEqual(issues(utm_source="News"), ["link.blocked", "utm.value"])
        self.assertEqual(issues(utm_medium="", utm_source=""), ["link.blocked"])
        self.assertEqual(issues(body=body.replace("utm_source=news", ""), utm_source=""),
                         ["link.blocked", "utm.missing"])
        self.assertEqual(issues(utm=False, utm_medium="other"), ["link.blocked"])
        self.assertEqual(issues(body=body.replace("jan", "jan@TrackLink")), ["link.blocked", "smtp.clicks"])
        with self.assertRaises(ValueError):
            issues(utm_medium=True)
        with self.assertRaises(ValueError):
            issues(utm_source="x"*4097)
        original = dispatch("/audit", {"body":body, "template":TEMPLATE})
        self.assertCountEqual([issue["code"] for issue in original["issues"]],
                              ["link.blocked", "utm.value", "utm.value", "tracking.click"])

    def test_inbox(self):
        self.assertEqual(codes(), [])
        self.assertCountEqual(codes(subject=""), ["subject.empty","preheader.empty"])
        self.assertCountEqual(codes(subject="[test] new", preheader="TBD"),
                              ["subject.placeholder","preheader.placeholder"])
        self.assertEqual(codes(subject="Winter",preheader="winter"),["preheader.repeat"])
        self.assertCountEqual(codes(subject="A"*71, preheader="B"*121),["subject.length","preheader.length"])

    def test_snippet(self):
        self.assertEqual(snippet('<div style="display: none">Hello&nbsp;there!&#8203;</div>'),"Hello there!")
        self.assertEqual(codes(subject="New",rendered='<div class="preheader">Did you know?</div>'), [])

    def test_output(self):
        self.assertEqual(codes(rendered='<p>Hi Alex!</p>'), [])
        self.assertCountEqual(codes(rendered=BODY + '<a href="/news">link</a><img src="cid:test">'),
                              ["rendered.variable","rendered.url","rendered.alt"])

    def test_message(self):
        message = EmailMessage()
        message["Subject"] = "Новый выпуск"
        message["To"] = "private@example.org"
        message["From"] = "news@example.org"
        message.set_content("Text alternative")
        message.add_alternative('<div class="preheader">Новинки</div><h1>Привет</h1>',subtype="html")
        data = read_eml(message.as_bytes())
        self.assertNotIn("private@", str(data))
        self.assertIn("Привет",data["body"])
        self.assertEqual(data["subject"],message["Subject"])
        self.assertEqual(audit(**data)["issues"],[])
        with self.assertRaises(ValueError):
            read_eml(b"Subject: hi\n\nOnly text")

    def test_preview_preserves_unresolved_variables_in_output(self):
        source = dispatch("/preview", {"body": BODY})
        output = dispatch("/preview", {"body": BODY, "rendered_only": True})
        self.assertIn("Hi Alex!", source["html"])
        self.assertIn("Hi {{ .Subscriber.FirstName }}!", output["html"])

    @patch("email_preflight.server.load_rules", return_value=RULES)
    def test_received_email_http_workflow(self, _rules):
        message = (Path(__file__).resolve().parents[1] / "examples/received.eml").read_bytes()
        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            client = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            try:
                def post(path, body, mime="application/json"):
                    client.request("POST", path, body, {"Content-Type": mime})
                    response = client.getresponse()
                    self.assertEqual(response.status, 200)
                    return json.loads(response.read())

                data = post("/eml", message, "application/octet-stream")
                self.assertEqual(data["subject"], "December roundup")
                self.assertTrue(data["rendered_only"])
                self.assertNotIn("alex@example.org", str(data))
                result = post("/audit", json.dumps(data))
                self.assertTrue(result["checks"]["detected_preheader"])
                self.assertEqual(result["issues"], [])
                preview = post("/preview", json.dumps(data))
                self.assertEqual(preview["preheader"], "What's new this month")
                self.assertIn("Hi Alex!", preview["html"])
            finally:
                client.close()
                server.shutdown()
                thread.join()

    def test_layout(self):
        danger = '<script>alert(1)</script><meta http-equiv="refresh" content="0"><img onload="x" src="https://example.org/x"><iframe src="x"></iframe>'
        html = layout(BODY + danger, TEMPLATE)
        self.assertIn("Hi Alex!",html)
        self.assertIn("default-src 'none'",html)
        for word in ("<script", "onload=", "https://", "href=", "refresh", "<iframe"):
            self.assertNotIn(word,html)
        with self.assertRaises(ValueError):
            layout(BODY,"<p>Missing slot</p>")


class URLTests(unittest.TestCase):
    def test_candidates(self):
        inputs = dict(body=f'<a href="{{{{ TrackLink "{URL}" }}}}">A</a><a href="{URL}@TrackLink">B</a>',
                      template=TEMPLATE+'<img width="1" src="https://example.org/x">')
        self.assertEqual([x["url"] for x in targets(inputs,RULES)],[URL])
        self.assertEqual(targets({"body":'<a href="https://example.org/leave?token=abc">A</a>'},RULES)[0]["reason"] != "",True)

    def test_medium_is_not_personal_information(self):
        self.assertEqual(validate(URL+"&utm_medium=email", RULES)[1], "example.org")
        for suffix in ("&email=123", "&email=a%40example.org", "&access_token=123"):
            with self.assertRaises(ValueError):
                validate(URL+suffix, RULES)

    def test_ineligible(self):
        for url in ("file:///abc","http://localhost","https://127.0.0.1/","https://example.org:9000/",
                    "https://example.org/unsubscribe","https://example.org/%75nsubscribe", "https://user@example.org"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                validate(url,RULES)
        for address in ("127.0.0.1","169.254.169.254","::1","::ffff:7f00:1","10.0.0.8","224.0.0.1"):
            self.assertFalse(public(address))

    @patch("email_preflight.links.socket.create_connection")
    @patch("email_preflight.links.socket.getaddrinfo")
    def test_private_redirect(self, resolve, connect):
        resolve.return_value = [(None,None,None,None,("10.0.0.1",443))]
        result = verify(URL,False,RULES)
        self.assertIn("Nonpublic",result["problems"][0][1])
        connect.assert_not_called()

    @patch("email_preflight.links.request")
    def test_redirect(self, request):
        request.side_effect = [(301, "/done", "", 0),(200,None,"text/html",300)]
        result = verify(URL,False,RULES)
        self.assertEqual(len(result["chain"]),2)
        self.assertIn("utm_campaign",result["problems"][0][1])

    @patch("email_preflight.links.request")
    def test_loop_and_unsafe_hop(self, request):
        for location in (URL, "https://localhost/", "https://example.org/unsubscribe", "http://example.org/no"):
            request.reset_mock()
            request.return_value = (302,location,"",0)
            self.assertTrue(verify(URL,False,RULES)["problems"])
            self.assertEqual(request.call_count,1)

    @patch("email_preflight.links.request")
    def test_images(self, request):
        for status,mime,size,count in [(200,"image/png",300,0),(200,"image/webp",2000000,2),
                                       (200,"text/html",300,1),(404,"text/plain",0,1)]:
            request.return_value = (status,None,mime,size)
            self.assertEqual(len(verify(URL,True,RULES)["problems"]),count)

    @patch("email_preflight.links.http.client.HTTPConnection")
    @patch("email_preflight.links.socket.getaddrinfo",return_value=[(None,None,None,None,("93.184.216.34",80))])
    @patch("email_preflight.links.socket.create_connection")
    def test_request_methods(self, connect, resolve, connection):
        response = connection.return_value.getresponse.return_value
        response.status=200
        response.getheader.side_effect=lambda name, default=None: {"Content-Type":"image/png","Content-Length":"1234"}.get(name,default)
        for image in (True, False):
            result = verify("http://example.org/x",image,RULES)
            self.assertEqual(result["problems"],[])
            self.assertEqual(connection.return_value.request.call_args.args[0],"GET" if image else "HEAD")
            self.assertEqual(connect.call_args.args[0],("93.184.216.34",80))


class LocalListmonk(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def do_GET(self):
        if self.headers.get("Authorization") != "Basic ZGVtbzpkZW1v":
            self.send_error(401)
            return
        draft = dict(id=11, status="draft", name="Winter news", subject="Winter news", body=BODY,
                     from_email="Team <team@example.org>", template_id=9, content_type="richtext",
                     headers=[{"X-MC-Track":"opens","Other":"not copied"}])
        if self.path.startswith("/api/campaigns?status=draft&no_body=true"):
            data = dict(results=[draft,dict(draft,status="finished")], total=1)
        elif self.path in ("/api/campaigns/11","/api/campaigns/12"):
            data = draft
        elif self.path == "/api/templates/9":
            data = dict(body=TEMPLATE)
        elif self.path == "/api/campaigns/11/preview":
            self.send_response(200)
            self.send_header("Content-Type","text/html")
            self.end_headers()
            self.wfile.write(b'<div class="preheader">News for you</div><p>Hi Alex!</p>')
            return
        elif self.path == "/api/campaigns/13":
            data = dict(draft,status="scheduled")
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"data":data}).encode())


class ListmonkTests(unittest.TestCase):
    def setUp(self):
        self.params = dict(base="http://127.0.0.1:19011",user="demo",token="demo")

    def test_local_fixture(self):
        with ThreadingHTTPServer(("127.0.0.1",0),LocalListmonk) as server:
            thread = threading.Thread(target=server.serve_forever,daemon=True)
            thread.start()
            try:
                self.params["base"] = f"http://127.0.0.1:{server.server_port}"
                drafts = dispatch("/drafts",self.params)
                self.assertEqual(drafts,{"items":[{"id":11,"name":"Winter news"}],"more":False})
                draft = dispatch("/draft",dict(self.params,id=11))
                self.assertEqual(draft["template"],TEMPLATE)
                self.assertIn("Hi Alex!",draft["rendered"])
                self.assertNotIn("not copied",draft["headers"])
                self.assertNotIn("demo", str(draft))
                self.assertIn("preview",dispatch("/draft",dict(self.params,id=12))["note"])
                with self.assertRaises(ImportErrorMessage):
                    dispatch("/draft",dict(self.params,id=13))
                with self.assertRaisesRegex(ImportErrorMessage,"401"):
                    dispatch("/drafts",dict(self.params,token="bad"))
            finally:
                server.shutdown()
                thread.join()

    def test_transport(self):
        for url in ("http://example.org","https://me:password@example.org","ftp://example.org"):
            with self.assertRaises(ImportErrorMessage):
                Listmonk(url,"api","demo")
        with self.assertRaises(ImportErrorMessage):
            Listmonk(**self.params).draft("../")
