# Changelog

## Unreleased

- Review static body links and fix the specified UTM values together for the current email. Undo the batch without losing subsequent tracking changes.
- Choose Mandrill, listmonk or Off for clicks and opens separately. Review and undo local edits to the email, shared template and SMTP header.
- Missing or blank `utm_source`, `utm_medium`, or `utm_campaign` on static email body links now fails the default check, including for Mandrill auto-tagged domains. The CLI returns 1 without requiring `--strict`.
- A whitespace-only UTM value produces one missing-tag error even when an expected value is configured.
- The checker recognizes a standalone `X-MC-Track: none` as tracking disabled. Repeated tracking headers report a header error without assuming the last mode wins.
- Opening the HTML file directly now shows instructions for starting the local app.

## 0.3.0

### Added

- Chrome extension 0.3.0 adds **Check email** next to **Preview** in the listmonk campaign editor. Check unsaved HTML, rich text, or visual content in the local app without an API token. The extension also works with Email Preflight 0.2.0.
- Download the app and Chrome extension together in one ZIP. The extension is also available separately.

## 0.2.0

### Campaign checks

- Check HTML, shared listmonk templates, and Mandrill SMTP headers together. Flag staging domains, inconsistent UTM tags, missing unsubscribe links, and overlapping tracking.
- Check subject lines, preheaders, rendered HTML, and received HTML messages in `.eml` files.
- Review line-level findings, apply suggested edits locally, undo the last fix, and download a JSON report.

### Preview and integrations

- Preview desktop and mobile layouts with remote content blocked.
- Import listmonk drafts with read-only API access. Select individual public URLs to check redirects, UTM changes, and image metadata.
- Open the draft picker or check selected HTML with the optional Chrome extension.

### Local use

- Run the web app, CLI, or Python API on Python 3.10 or later using the standard library.
- Save domain, tracking, and sender rules locally. Optionally keep the last 20 check summaries in the browser.
