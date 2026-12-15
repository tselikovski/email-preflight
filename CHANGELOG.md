# Changelog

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
