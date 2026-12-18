async page => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const eq = (actual, expected) => {
    if (actual !== expected) throw new Error(JSON.stringify({actual, expected}));
  };
  const id = name => page.locator("#" + name);
  const tab = key => page.locator("[data-field=" + key + "]").click();
  const provider = (event, name) => page.getByRole("radiogroup", {name:event}).getByRole("radio", {name}).check();
  const edit = async (key, value) => {
    await tab(key);
    await id("editor").fill(value);
  };
  const check = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/audit"), {timeout:3000}),
      id("runBtn").click()
    ]);
    eq(response.status(), 200);
    return response.json();
  };
  await page.goto("http://127.0.0.1:8765/");
  await page.locator("body[data-preflight-ready]").waitFor({timeout:3000});
  eq(await id("choices").isVisible(), true);
  eq(await page.locator("#tracking .trackHead #bothOff").isVisible(), true);
  eq(await page.locator("#tracking .preview #links summary").isVisible(), true);
  await id("utmResult").click();
  eq(await page.locator("#links details[open] .mismatch").first().isVisible(), true);
  const template = "<body>{{ template \"content\" . }}<a href=\"{{ UnsubscribeURL }}\">Exit</a>{{TrackView}}</body>";
  const link = "https://example.org/a?x=a%2Bb&amp;utm_source=old#chapter";
  const body = "<a href=\"{{ TrackLink \"" + link + "\" }}\">News</a>";
  const headers = "From: news@example.org\nX-MC-Track: opens, clicks_all\nX-Other: example";
  await edit("body", body);
  await edit("template", template);
  await edit("rendered", "<p>Snapshot</p>");
  await edit("headers", headers);
  await id("emailUtm").check();
  await id("emailSource").fill("digest");
  await id("emailMedium").fill("email");
  await id("campaign").fill("Jan & Feb");
  const codes = (await check()).issues.map(i => i.code).sort();
  eq(codes.join(), "smtp.clicks,smtp.opens,utm.missing,utm.value");
  eq(await id("apply").isDisabled(), true);
  await provider("Clicks", "Mandrill");
  await provider("Opens", "Mandrill");
  await id("apply").click();
  await id("fixUtm").click();
  const fixed = link.replace("old", "digest&amp;utm_medium=email&amp;utm_campaign=Jan%20%26%20Feb");
  eq(await id("editor").inputValue(), "<a href=\"" + fixed + "\">News</a>");
  const result = await check();
  eq(result.checks.rendered, false);
  eq(result.issues.length, 0);
  await tab("template");
  eq(await id("editor").inputValue(), template.replace("{{TrackView}}", ""));
  await id("undoTracking").click();
  eq(await id("editor").inputValue(), template);
  await tab("body");
  eq(await id("editor").inputValue(), body.replace(link, fixed));
  await id("undoUtm").click();
  eq(await id("editor").inputValue(), body);
  await tab("headers");
  eq(await id("editor").inputValue(), headers);
  await id("bothOff").click();
  eq(await id("editor").inputValue(), headers.replace("opens, clicks_all", "none"));
  await provider("Clicks", "listmonk");
  await provider("Opens", "listmonk");
  const counts = (await check()).counts;
  eq(counts.tracked, 1);
  eq(counts.pixels, 1);
  await tab("template");
  eq((await id("editor").inputValue()).includes("{{ TrackView }}"), true);
  await id("discard").click();
  eq(await id("editor").inputValue(), template);
  await page.reload();
  await page.locator("body[data-preflight-ready]").waitFor({timeout:3000});
  await id("file").setInputFiles("examples/received.eml");
  await id("sourceMode").waitFor({timeout:3000});
  eq(await id("tracking").isVisible(), false);
  eq(await id("utmRules").isVisible(), false);
  eq((await check()).checks.rendered_only, true);
  eq(errors.join(), "");
  return "Tracking, UTM, template, output and received email passed";
}
