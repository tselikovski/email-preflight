# Email Preflight

English (US) · [Инструкция на русском](README.ru.md) · [MIT license](LICENSE)

Check HTML newsletters before you send them. Email Preflight catches staging links, mismatched UTM parameters, missing unsubscribe links, and duplicate tracking across listmonk and Mandrill.

![Email Preflight flags a staging link and the wrong campaign name on line 8, along with two tracking warnings.](docs/screenshots/preflight.png)

[Quick start](#quick-start) · [Screenshots](#screenshots) · [Settings](#settings) · [Import a draft](#import-a-listmonk-draft) · [Received email](#check-a-received-email) · [Chrome extension](#optional-chrome-extension) · [CLI](#command-line) · [Python API](#python-api)

The editor, command-line tool, and Python API run locally. You can check a file without an account or internet access. The optional Chrome extension reads the selected template from listmonk when you click **Check email**. **Import draft** contacts your listmonk server, and **Check URLs** contacts the destinations you select. Email Preflight never sends campaigns or writes changes back to listmonk.

## Quick start

[Download the current source with the Chrome extension](https://github.com/tselikovski/email-preflight/archive/refs/heads/main.zip) and unzip it. You'll need **Python 3.10 or later**. The app uses the standard library.

The screenshots and instructions below cover the `main` branch. [Release 0.3.0](https://github.com/tselikovski/email-preflight/releases/download/v0.3.0/email-preflight-0.3.0.zip) predates the bulk UTM fix and per-email tracking controls.

Open a terminal in the extracted folder containing `pyproject.toml` and run this command.

```sh
python3 -m email_preflight serve --open
```

On macOS, you can also double-click **Email Preflight.command**. If your browser doesn't open, go to [the local app](http://127.0.0.1:8765/). Keep the terminal window open while you work. Press Ctrl+C there to stop the server. If port 8765 is busy, add `--port 9001` to the command.

Want to check an email directly in listmonk? [Enable the included Chrome extension](#optional-chrome-extension) to add **Check email** next to **Preview**.

### Try the sample

With the default settings, the sample opens with **2 errors and 2 warnings**.

1. Click the line number next to **Possible test domain**. The editor highlights the link to `staging.example.org`.
2. Click **Update utm_campaign** to change `november` to `december`. The app checks the email again. The staging link still needs your attention.
3. Click **Undo fix** to restore the previous value. Use **Download report** to save the results as JSON.

**Copy your edits before reloading the page or importing another message.** The report contains the results. It doesn't save the edited HTML.

## Screenshots

| Desktop preview | Mobile preview |
| --- | --- |
| [![Desktop preview of the Field Notes newsletter](docs/screenshots/desktop.png)](docs/screenshots/desktop.png) | [![The same newsletter in a 375-pixel mobile preview](docs/screenshots/mobile.png)](docs/screenshots/mobile.png) |

To try these previews, upload the [Field Notes newsletter](examples/en-US/newsletter.html), enter *A morning in the redwoods* under **Subject & preheader**, and click **Preview**. The HTML supplies the preheader. Switch between **Desktop** and **Mobile** to see how the text wraps.

<details>
<summary>View domain, tracking, and sender settings</summary>

<img src="docs/screenshots/settings.png" width="510" alt="Preflight settings with production and staging domains, required tracking tags, UTM values, and an allowed sender.">

</details>

## Check a campaign

1. Paste your HTML into **Email** or click **Upload file**. The upload goes to the selected tab. Use UTF-8 for source files. Try the [sample email](examples/en-US/body.html) and [shared template](examples/en-US/template.html) together.
2. If you use a shared layout, paste the entire file into **Template**, including the footer. Include `{{ template "content" . }}` exactly once so the app knows where to insert the email.
3. Open **Subject & preheader** and enter the subject line. Leave **Preheader** blank to look for preview text in the HTML, or enter the text yourself. Check that **Check inbox text** is on. The app looks for common preheader names and hidden text, so it may miss some layouts.
4. Under **Expected UTM values**, enter the source, medium and campaign for this email. A blank field leaves that tag unchanged and still checks for a value. Expand the link list to see details. **Fix UTM tags** adds, replaces and deduplicates the specified tags on static web links in **Email**. **Undo UTM fix** restores the previous values.
5. If you use Mandrill, paste the relevant headers into **SMTP**, one per line. The app reads `From`, `X-MC-Track`, `X-MC-GoogleAnalytics`, and `X-MC-GoogleAnalyticsCampaign`. Leave out passwords and API keys. The [sample headers](examples/mandrill.txt) intentionally conflict with the sample email.
6. If you have HTML rendered by listmonk or your email provider, paste it into **Output**. The app checks it alongside the source. Editing the email, template, or subject excludes the previous output from checks until you replace it.
7. Click **Check email** or press Ctrl+Enter (Command+Enter on a Mac). Run the check again after manual edits.

Under **Tracking for this email**, choose Mandrill, listmonk or Off separately for clicks and opens. Without an explicit `X-MC-Track`, Mandrill defaults are unknown and the saved tracking requirements apply. Choose both options to generate the header. The editor updates static links and keeps at most one listmonk pixel across **Email** and **Template** when configuring opens. Review the changes, then use **Apply to local copy** or **Discard**. **Undo** restores the previous tracking setup. Manual source edits clear tracking undo history. Copy each changed field, including **SMTP**, to your sending app before sending.

Quick fixes can update a campaign value, add `@TrackLink` to a simple single-line link, or insert a missing tracking pixel or unsubscribe link. **Undo fix** restores the last quick edit until you change the code again. Copy the updated code from each tab back to your editor.

### Read the results

Review **errors** before sending. **Warnings** highlight choices that depend on your campaign or provider. The default tracking and UTM requirements are configurable.

| Area | What the app checks |
| --- | --- |
| Links | Empty or relative URLs, unsupported schemes, HTTP links, test domains, and local addresses. Click tracking and UTM checks skip email, phone, SMS, valid in-page anchors, and recognized listmonk service links. |
| listmonk | Click tracking with `@TrackLink` or `{{ TrackLink "…" }}`, one `{{ TrackView }}` across the email and template, and an unsubscribe link with `href="{{ UnsubscribeURL }}"`. |
| Analytics | By default, every static HTTP(S) link in **Email** requires nonempty `utm_source`, `utm_medium`, and `utm_campaign`. A missing value is an error on the link's line. The checker also flags duplicate parameters and inconsistent campaign names. |
| Source HTML | Common mistakes in subscriber and campaign fields, unclosed template expressions, image URLs, missing `alt` attributes, and scripts. |
| Mandrill | Duplicate headers, tracking settings that overlap with listmonk, and conflicts between manual UTM tags and automatic tagging. |
| Inbox text | Missing or repeated text, likely placeholders, subjects over 70 characters, and preheaders over 120 characters. Length warnings are guidelines. |
| Rendered HTML | Unresolved personalization, broken or incomplete URLs, domain rules, and missing image `alt` attributes. |

### Preview the layout

Click **Preview** and switch between **Desktop** and **Mobile**. The preview blocks remote images and disables links. When current rendered HTML is available, the preview preserves unresolved variables so you can spot them. For source HTML, it substitutes a few sample values, such as Alex for a subscriber's first name.

The local preview doesn't run Go templates or Sprig functions. Email clients can display the same HTML differently. Send a test message through your provider to check the layout in the email clients your readers use. Email Preflight doesn't predict deliverability.

## Settings

Open **Settings** below the editor. Click **Save** to apply your rules and recheck the email. **Reset** restores the defaults in the form. Click **Save** to keep them or **Cancel** to discard changes.

### How test domains are detected

The app checks hostnames in links and image URLs. Enter comma-separated hostnames without a protocol, path, port, or wildcard. Each entry matches one exact hostname. List `example.org` and `www.example.org` separately.

| What you want to catch | What to set | Result |
| --- | --- | --- |
| A known test site with an ordinary name | Add `preview.example.org` to **Blocked domains**. | The app reports an error for that hostname. |
| A link to an unfamiliar site | Set **Allowed domains** to `example.org, www.example.org`. | Other hostnames trigger a warning unless a stricter rule applies. |
| A staging link with no custom rules | Leave both lists empty. | Names such as `staging.example.org` and `shop-test.example.org` trigger an error. |

Automatic detection looks for words such as `test`, `dev`, `staging`, and `sandbox` separated by dots or hyphens. A `.dev` ending alone doesn't trigger an error. If a public production hostname matches by mistake, add that exact name to **Allowed domains**. Local addresses such as `localhost` and private IP addresses still trigger errors. A hostname can appear on only one list.

### Tracking, UTM values, and senders

- A link such as `https://example.org/news?utm_source=digest&utm_medium=email&utm_campaign=december` passes the UTM requirement. The optional campaign field sets the expected value. Leaving it blank still requires the parameter.
- Mandrill auto-tagging does not waive the body requirement. Use a single tagging method to avoid duplicate parameters. If you rely entirely on automatic tagging, you can turn off UTM checks in Settings or use `--no-utm` for one CLI run.
- Missing tags in a separate **Template** remain warnings unless Mandrill handles tagging for the domain. Dynamic URLs need manual review. Delivered HTML and **Output** skip source UTM requirements.
- Under **Required elements**, choose whether to require click tracking, an open tracking pixel, an unsubscribe link, and UTM parameters. Turning off a tracking requirement leaves warnings about duplicate tracking in place.
- Under **UTM values and senders**, set one expected value each for `utm_source` and `utm_medium`, such as `digest` and `email`. Set `utm_campaign` separately for each campaign.
- To check the sender, enter comma-separated email addresses in **Allowed senders**. Include a line such as `From: news@example.org` in **SMTP**. A missing sender triggers a warning. An unexpected address or multiple From headers trigger an error.

## Import a listmonk draft

1. Click **Import draft**. Enter the **Server URL** for your trusted listmonk instance, such as `https://news.example.org`, without `/api`.
2. Enter the **API username** and **API token** for a read-only account. Click **Find drafts**.
3. Select an email draft to replace the current workspace. Use **Next** and **Previous** to browse up to 30 drafts per page.

The app imports the subject, HTML body, supported headers, shared template, and listmonk preview when available. It supports HTML, rich text, and visual drafts. For Markdown or plain text, export the rendered HTML first. If the template is unavailable, paste it into **Template**. If the preview is unavailable, the app checks the source alone.

Credentials pass through the local server to the instance you specify. The app requires HTTPS except on loopback addresses, doesn't follow login redirects, and clears the credential fields when you close the dialog. It doesn't save the token.

## Check a received email

Use **Upload file** to open an `.eml` file with an HTML body. Try the [sample message](examples/received.eml). With default settings, you should see **Preheader detected** and **No issues found**.

The app reads the subject, HTML body, From address, and supported Mandrill headers. It checks the delivered HTML and skips source requirements for listmonk tags, unsubscribe placeholders, and UTM parameters. Your provider may have rewritten links after generating the listmonk preview.

Use a test recipient because email files can contain personal information. The local server limits each request to 2 MiB, including JSON overhead.

## Optional URL checks

Click **Check URLs** to list destinations locally. Select the links and images you trust, then click the button showing the number of URLs to check. Close the dialog to stop after the current request.

**Each request sends the URL path and query parameters to the destination.** A visit can register a click or trigger an account action. Skip personalized links, unsubscribe links, and one-time actions. The automatic filter can't identify every sensitive URL.

The app uses `HEAD` for links and `GET` for images. It follows up to five HTTP redirects, compares the original UTM values with the final URL, and reports HTTP status codes. For images, it checks the content type and size and flags files larger than 1 MiB. It doesn't decode images or follow JavaScript redirects.

The app skips blocked, local, suspected test, and recognized action URLs. It checks for public IP addresses at each redirect and stops if HTTPS changes to HTTP. Some servers reject `HEAD` requests or automated traffic. If you see a 405 response for a trusted link, check it manually.

## Storage and privacy

- **Settings** are saved in `private/settings.json` relative to the folder where you started the app. Keep personal files under `private/`, which the project's `.gitignore` excludes.
- **History** is off by default. Choose **Save future checks** to keep up to 20 summaries in this browser for the current local address and port. Each summary contains a timestamp, counts, and issue codes. The comparison uses the preceding check, even for a different campaign. Use **Clear history** to delete saved summaries.
- **Reports** may include domains, campaign names, UTM values, and field names. Review them before sharing. The app doesn't save message bodies to disk.

## Optional Chrome extension

### Check an email from the listmonk editor

1. Start [Email Preflight](#quick-start) at [http://127.0.0.1:8765/](http://127.0.0.1:8765/). The extension requires this exact address.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and choose the [extension folder](extension/). If you already loaded this folder, click **Reload** and refresh your listmonk tab.
3. Open an existing campaign in listmonk. Click the extension’s toolbar icon and allow access to your listmonk site. Do this once per site. You can revoke access in Chrome’s extension settings.
4. On the **Content** tab, click **Check email** next to **Preview**. A new local tab opens with the results. You can check unsaved edits as often as you like.

![The Check email button next to Preview on the Content tab in listmonk](docs/screenshots/listmonk-editor.png)

The button checks the current HTML, subject, From address, and supported Mandrill headers. It reads the selected shared template using your signed-in listmonk session. No API token is needed. If the template is unavailable, the app displays a notice. Paste the missing layout into **Template** and run the check again.

This checks the editor source without saving, sending, or requesting a rendered preview. Edits in Email Preflight stay local. For a saved draft with a rendered preview, use [Import draft](#import-a-listmonk-draft). For Markdown and plain text, export the rendered HTML first.

Tested with the **Raw HTML**, **Rich text**, and **Visual** editors in listmonk 6.2.0. The button depends on the listmonk editor UI and may need updates for other versions.

### Other shortcuts

- Outside a campaign editor, click the toolbar icon to open the draft picker.
- Select HTML source in a browser, right-click, and choose **Check selected HTML in Email Preflight**. Selecting a rendered page usually captures plain text without markup.

The extension holds the email or selection in memory for up to 30 seconds. The local tab retrieves it once using a random ID in the URL. The extension skips recipient lists and unrelated custom headers.

## Command line

Run these examples from the project folder. The CLI works offline and uses the default rules unless you specify a settings file.

Check the sample campaign. Expect zero errors and zero warnings.

```sh
python3 -m email_preflight check examples/en-US/body.html \
  --template examples/en-US/template.html --campaign december --subject "December roundup"
```

Check a received message and print the report as JSON.

```sh
python3 -m email_preflight check examples/received.eml --json
```

Try the conflicting Mandrill headers. This example produces five warnings and exits with code 1 because it uses `--strict`.

```sh
python3 -m email_preflight check examples/en-US/body.html \
  --template examples/en-US/template.html --headers examples/mandrill.txt --strict
```

| Argument | Purpose |
| --- | --- |
| `-` | Read HTML from standard input in place of a file path. For a received message, supply a file path ending in `.eml`. |
| `--template FILE`, `--rendered FILE` | Check a shared template or rendered HTML alongside the HTML source. Both options are unavailable for `.eml` input. |
| `--headers FILE` | Read SMTP headers from a text file. This replaces any headers extracted from an `.eml` file. |
| `--subject TEXT`, `--preheader TEXT` | Check inbox text. Quote values that contain spaces. |
| `--campaign NAME` | Set the expected `utm_campaign` value. |
| `--settings private/settings.json` | Load rules saved in the web app. |
| `--no-clicks`, `--no-opens`, `--no-utm` | Disable the corresponding requirements for this run. |
| `--json` | Print a machine-readable report. |
| `--strict` | Treat warnings as failures when determining the exit code. |

Exit code **0** means the check passed under the selected rules. Code **1** means the report contains errors or, in strict mode, warnings. Code **2** indicates an input or startup problem.

## Python API

Pass the email HTML to `audit()` as a string. The optional `template`, `headers`, and `rendered` arguments also take text. Use `rendered_only=True` when the first argument contains the delivered HTML. Set `utm_source`, `utm_medium` and `campaign` to check the expected values for one email.

```python
from pathlib import Path
from email_preflight import audit

samples = Path("examples/en-US")
report = audit(
    (samples / "body.html").read_text(encoding="utf-8"),
    template=(samples / "template.html").read_text(encoding="utf-8"),
    subject="December roundup",
    utm_source="digest",
    utm_medium="email",
    campaign="december",
)
print(report["errors"], report["warnings"], report["issues"])
```

The example prints `0 0 []`. The returned dictionary includes error and warning totals, element counts in `counts`, check settings in `checks`, and a list of findings in `issues`. Each finding includes `code`, `severity`, `source`, `line`, `title`, and `detail`. Line numbers start at 1 in the corresponding source. Findings without a specific line use `None` in Python and `null` in JSON.

## Development and tests

The web app and CLI share the checker in [audit.py](email_preflight/audit.py). The [local server](email_preflight/server.py) serves the [web interface](email_preflight/static/) and handles optional requests through the [listmonk client](email_preflight/listmonk.py) and [URL checker](email_preflight/links.py).

```sh
python3 -m unittest discover -s tests
node --test tests/extension.test.cjs
```

Python tests start temporary local servers for the app and a simulated listmonk instance. URL tests simulate network responses. Extension tests use mocked Chrome APIs and require Node.js 18 or later.

## Integration references

- [listmonk campaigns and previews](https://listmonk.app/docs/apis/campaigns/), [templates](https://listmonk.app/docs/apis/templates/), and [template syntax](https://listmonk.app/docs/templating/)
- [Mandrill SMTP headers](https://mailchimp.com/developer/transactional/docs/smtp-integration/) and [activity reports](https://mailchimp.com/developer/transactional/docs/activity-reports/)

## Contributing

See the [contribution guide](CONTRIBUTING.md) for testing instructions and tips on reporting false positives. Please use synthetic examples in public issues. For suspected vulnerabilities, see [Security](SECURITY.md).

## License

Copyright © 2026 Tim Tselikovski. Released under the [MIT License](LICENSE).
