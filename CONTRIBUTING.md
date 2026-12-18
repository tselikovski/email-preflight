# Contributing to Email Preflight

Reports of missed issues and false positives are especially helpful. Include the smallest example that reproduces the problem, the settings that affect it, and the result you expected. Mention whether you checked source HTML, rendered output, or a received message.

Use invented data such as `news@example.org`. Keep real campaigns, recipient details, private URLs, API tokens, and unedited reports out of issues and pull requests. See [Security](SECURITY.md) for private reports.

## Test a change

Run the app from the project folder with Python 3.10 or later. No account is required.

```sh
python3 -m email_preflight serve --open
```

With the default settings, the sample should show two errors and two warnings. Try a quick fix and undo it. For changes to the preview, check [Field Notes](examples/en-US/newsletter.html) in both layouts.

Run the Python tests and check the sample with the CLI. The tests use temporary loopback ports and simulated responses.

```sh
python3 -m unittest discover -s tests -v
python3 -m email_preflight check examples/en-US/newsletter.html --campaign redwoods --strict
python3 -m email_preflight check examples/received.eml --strict
```

For browser or extension changes, use Node.js 18 or later. The extension tests simulate Chrome APIs. Describe any manual browser checks in your pull request.

```sh
node --check email_preflight/static/app.js
node --check email_preflight/static/tools.js
node --check email_preflight/static/tracking.js
node --test tests/extension.test.cjs
```

For the tracking and UTM browser test, run the app on port 8765 with default settings. From the project root, use a fresh Playwright CLI session.

```sh
playwright-cli open http://127.0.0.1:8765/
playwright-cli run-code "$(cat tests/tracking.browser.js)"
playwright-cli close
```

## Submit a pull request

Explain the user-visible change. For a new rule, include a test that triggers it and a similar case that should pass. Keep ordinary checks local and make external requests explicit. Update the relevant documentation if the workflow changes.
