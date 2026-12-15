import argparse
import json
from pathlib import Path
import sys

from .audit import audit
from .settings import Rules, load_rules


def main():
    parser = argparse.ArgumentParser(prog="email-preflight")
    commands = parser.add_subparsers(dest="command", required=True)
    web = commands.add_parser("serve", help="Start the local web app")
    web.add_argument("--port", type=int, default=8765)
    web.add_argument("--open", action="store_true", help="Open the app in your browser")
    check = commands.add_parser("check", help="Check an HTML email")
    check.add_argument("body", help="Path to the HTML file or - to read from stdin")
    check.add_argument("--settings", type=Path, help="Path to the JSON settings file")
    check.add_argument("--template", type=Path)
    check.add_argument("--subject")
    check.add_argument("--preheader")
    check.add_argument("--rendered", type=Path, help="Rendered HTML to check alongside the source")
    check.add_argument("--headers", type=Path)
    check.add_argument("--campaign", default="", help="Expected utm_campaign value")
    for option in ("clicks", "opens", "utm"):
        check.add_argument("--no-" + option, action="store_false", dest=option, default=None)
    check.add_argument("--json", action="store_true")
    check.add_argument("--strict", action="store_true", help="Return a nonzero exit code for warnings")
    args = parser.parse_args()
    try:
        if args.command == "serve":
            from .server import serve
            if not 0 <= args.port <= 65535:
                parser.error("Enter a port between 0 and 65535.")
            serve(args.port, args.open)
            return 0
        if args.body.lower().endswith(".eml"):
            from .content import read_eml
            data = read_eml(Path(args.body).read_bytes())
            if args.template or args.rendered:
                parser.error("Use --template and --rendered with HTML source only.")
        else:
            body = sys.stdin.read() if args.body == "-" else Path(args.body).read_text("utf-8-sig")
            data = dict(body=body, template=args.template.read_text("utf-8-sig") if args.template else "",
                        rendered=args.rendered.read_text("utf-8-sig") if args.rendered else "")
        if args.headers:
            data["headers"] = args.headers.read_text("utf-8-sig")
        if args.subject is not None:
            data["subject"] = args.subject
        rules = load_rules(args.settings) if args.settings else Rules()
        report = audit(**data, rules=rules, preheader=args.preheader,
                       campaign=args.campaign, clicks=args.clicks, opens=args.opens, utm=args.utm)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        for item in report["issues"]:
            location = item["source"] + (f':{item["line"]}' if item["line"] else "")
            print(f'{location} [{item["severity"]} / {item["code"]}] {item["title"]}')
            print("  " + item["detail"])
        print(f'Errors: {report["errors"]}  Warnings: {report["warnings"]}')
    return int(bool(report["errors"] or (args.strict and report["warnings"])))


if __name__ == "__main__":
    sys.exit(main())
