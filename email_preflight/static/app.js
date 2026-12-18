"use strict";
const $ = id => document.getElementById(id);
const editor = $("editor"), paint = $("paint");
const sources = {rendered: "Output", body: "Email", template: "Template", headers: "SMTP"};
const hints = {
  body: "Paste your email HTML or upload a file…",
  rendered: "Paste HTML rendered by listmonk or your email provider. Source edits exclude this snapshot until you update it.",
  template: 'Paste your listmonk template with {{ template "content" . }}…',
  headers: "Paste your From and Mandrill headers. Omit API keys and passwords.\n\nX-MC-Track: opens, clicks_htmlonly\nX-MC-GoogleAnalytics: example.org\nX-MC-GoogleAnalyticsCampaign: december"
};
const fields = {rendered: "", body: "", template: "", headers: ""}, filenames = {}, scroll = {};
const flags = ["clicks", "opens", "utm", "unsubscribe"];
const entries = ["allowed", "blocked", "senders", "utm_source", "utm_medium"];
let current = "body", demo = "", report, filter = "all", revision = 0, toastTimer;

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"), use = document.createElementNS(ns, "use");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#" + name);
  svg.append(use);
  return svg;
}
document.querySelectorAll("[data-icon]").forEach(b => b.prepend(icon(b.dataset.icon)));
function toast(text) {
  clearTimeout(toastTimer);
  $("toast").textContent = text;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => $("toast").hidden = true, 3300);
}

function highlight() {
  const fragment = document.createDocumentFragment();
  const lines = editor.value.split("\n");
  const rich = editor.value.length < 150000 && lines.length < 4000 && lines.every(line => line.length < 3000);
  paint.hidden = !rich;
  editor.classList.toggle("simple", !rich);
  if (rich) {
    for (const line of lines) {
      const row = el("div");
      const pattern = /({{.*?}}|@TrackLink)|(<\/?[!\w:-]+|\/?>)|("[^"]*"|'[^']*')|([\w:-]+=)/g;
      let index = 0;
      for (const token of line.matchAll(pattern)) {
        const cls = token[1] ? "var" : token[2] ? "tag" : token[3] ? "str" : "attr";
        row.append(line.slice(index, token.index), el("span", token[0], cls));
        index = token.index + token[0].length;
      }
      row.append(line.slice(index));
      fragment.append(row);
    }
  }
  paint.replaceChildren(fragment);
  paint.scrollTop = editor.scrollTop;
  const isExample = current === "body" && demo && fields.body === demo;
  $("filename").textContent = isExample ? "Sample · digest.html" : filenames[current] || sources[current];
  $("size").textContent = plural(lines.length, "line") + "  ·  " + (new Blob([editor.value]).size / 1024).toFixed(1) + " KB";
  $("example").hidden = current !== "body" || isExample || !!fields.body;
  document.querySelectorAll("[data-field]").forEach(b => {
    b.setAttribute("aria-pressed", b.dataset.field === current);
    b.classList.toggle("filled", b.dataset.field !== "body" && !!fields[b.dataset.field]);
  });
}
function switchTo(key) {
  scroll[current] = editor.scrollTop;
  current = key;
  editor.value = fields[key];
  editor.placeholder = hints[key];
  editor.setAttribute("aria-label", sources[key]);
  editor.scrollTop = scroll[key] || 0;
  highlight();
}
function jump(issue) {
  switchTo(issue.source);
  editor.focus();
  const line = issue.line || editor.value.split("\n").length;
  const start = editor.value.split("\n").slice(0, line-1).join("\n").length + (line > 1 ? 1 : 0);
  const end = editor.value.indexOf("\n", start);
  editor.setSelectionRange(start, end === -1 ? editor.value.length : end);
  if (paint.children[line-1]) editor.scrollTop = paint.children[line-1].offsetTop - 60;
}
function stale() {
  tracking.refresh();
  revision++;
  report = null;
  $("downloadBtn").disabled = true;
  $("network").hidden = true;
  $("filters").hidden = true;
  $("issues").replaceChildren();
  $("stats").textContent = "";
  $("status").textContent = fields.body.trim() ? "Changes detected" : "Add your email";
  $("counts").textContent = fields.body.trim() ? "Run the check again to update your results." : "Paste your HTML or upload a file.";
}

function showIssues() {
  $("issues").replaceChildren();
  document.querySelectorAll("[data-filter]").forEach(b => b.setAttribute("aria-pressed", b.dataset.filter === filter));
  for (const issue of report.issues) {
    if (filter !== "all" && issue.severity !== filter) continue;
    const row = el("article", undefined, "issue " + issue.severity), info = el("div");
    row.setAttribute("aria-label", issue.severity === "error" ? "Error" : "Warning");
    if (issue.line) {
      const line = (issue.source === "body" ? "" : sources[issue.source] + " · ") + "Line " + issue.line;
      const btn = el("button", line, "jump");
      btn.setAttribute("aria-label", "Go to line " + issue.line + " · " + sources[issue.source]);
      btn.onclick = () => jump(issue);
      info.append(btn);
    }
    info.append(el("h3", issue.title), el("p", issue.detail));
    addIssueAction(issue, info);
    row.append(icon(issue.severity), info);
    $("issues").append(row);
  }
}
function plural(n, noun) {
  return n.toLocaleString("en-US") + " " + noun + (n === 1 ? "" : "s");
}
function render() {
  filter = "all";
  const {errors, warnings, counts, checks} = report;
  $("status").textContent = errors ? "Fix errors before sending" : warnings ? "Review warnings" : "No issues found";
  $("counts").replaceChildren(el("span", plural(errors, "error")),
    el("span", plural(warnings, "warning")));
  $("counts").firstChild.classList.toggle("zero", !errors);
  $("counts").lastChild.classList.toggle("zero", !warnings);
  $("filters").hidden = !errors || !warnings;
  $("downloadBtn").disabled = false;
  const metrics = [plural(counts.links, "link"), counts.tracked + " with TrackLink",
    plural(counts.pixels, "tracking pixel"),
    counts.unsubscribe ? "Unsubscribe link found" : "No unsubscribe link"];
  if (checks.rendered_only) metrics.splice(1, 3, "Rendered HTML only");
  else if (checks.rendered) metrics.push("Output checked");
  if (checks.inbox && checks.detected_preheader && !$("preheader").value) $("inboxState").textContent = "Preheader detected";
  if (!checks.smtp) metrics.push("No Mandrill headers");
  $("stats").textContent = metrics.join(" · ");
  showIssues();
}
let queuedCheck = false;
async function run(manual = true) {
  if ($("runBtn").disabled) {
    queuedCheck = true;
    return;
  }
  const version = ++revision;
  $("runBtn").disabled = true;
  $("status").textContent = "Checking email…";
  try {
    const response = await fetch("/audit", {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify(auditInput())});
    if (!response.ok) throw new Error(response.status === 413 ? "The combined request exceeds 2 MB." : "Check your email HTML and try again.");
    const result = await response.json();
    if (version !== revision) return;
    report = result;
    $("network").hidden = true;
    render();
    if (manual) remember(report);
    if (manual && innerWidth <= 930) document.querySelector(".report").scrollIntoView();
  } catch (e) {
    if (version !== revision) return;
    stale();
    $("status").textContent = "Check failed";
    $("counts").textContent = e instanceof TypeError ? "Make sure the local server is running." : e.message;
  } finally {
    $("runBtn").disabled = false;
    if (queuedCheck) {
      queuedCheck = false;
      await run(false);
    }
  }
}

function update(value, name) {
  forgetFix();
  if (current === "body" || current === "template") invalidateOutput();
  if (current === "rendered") refreshOutput();
  if (current === "body" && fields.body === demo && $("campaign").value === "december" &&
      (!value || name || !value.includes("December roundup"))) $("campaign").value = "";
  fields[current] = value;
  tracking.edit(current);
  if (name !== undefined) filenames[current] = name;
  stale();
  highlight();
}
editor.oninput = () => update(editor.value);
editor.onscroll = () => paint.scrollTop = editor.scrollTop;
let savedRules = {};
function toggleUtmFields() {
  $("utm_source").disabled = $("utm_medium").disabled = !$("utm").checked;
}
function fillRules(rules) {
  flags.forEach(id => $(id).checked = rules[id] ?? true);
  entries.forEach(id => $(id).value = rules[id] ?? "");
  $("saveError").textContent = "";
  toggleUtmFields();
}
async function loadRules() {
  const response = await fetch("/settings");
  if (!response.ok) throw new Error("Couldn’t read private/settings.json.");
  return response.json();
}
$("utm").onchange = toggleUtmFields;
$("resetRules").onclick = () => fillRules({});
$("options").onclick = async () => {
  try {
    const rules = await loadRules();
    fillRules(rules);
    $("extras").open = !!(rules.senders || rules.utm_source || rules.utm_medium);
    $("settings").showModal();
  } catch (e) { toast(e.message); }
};
$("rules").onsubmit = async event => {
  event.preventDefault();
  const data = {};
  flags.forEach(id => data[id] = $(id).checked);
  entries.forEach(id => data[id] = $(id).value.trim());
  $("saveRules").disabled = true;
  try {
    const response = await fetch("/settings", {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify(data)});
    if (!response.ok) {
      $("saveError").textContent = response.status === 400 ? await response.text() : "Couldn’t save private/settings.json.";
      return;
    }
    tracking.defaults(data,savedRules);
    savedRules = data;
    $("settings").close();
    stale();
    toast("Settings saved on this device");
    if (fields.body.trim()) await run(false);
  } catch {
    $("saveError").textContent = "Can’t reach the local server.";
  } finally { $("saveRules").disabled = false; }
};
document.querySelectorAll("[data-field]").forEach(b => b.onclick = () => switchTo(b.dataset.field));
document.querySelectorAll("[data-filter]").forEach(b => b.onclick = () => {
  filter = b.dataset.filter;
  showIssues();
});
$("guide").onclick = () => $("instructions").showModal();
document.querySelectorAll(".close").forEach(b => b.onclick = () => b.closest("dialog").close());
$("runBtn").onclick = () => run();
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !document.querySelector("dialog[open]")) run();
});
$("uploadBtn").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0];
  if (!file) return;
  $("file").value = "";
  if (file.size > 2*1024*1024) return toast("The file exceeds 2 MB.");
  if (/\.eml$/i.test(file.name)) {
    await importMessage(file);
    return;
  }
  const target = current;
  try {
    const text = new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer());
    if (target !== current) return;
    if (received && target === "body") replaceWorkspace({});
    editor.value = text;
    update(editor.value, file.name);
  } catch { toast("Couldn’t read the file. Use UTF-8 encoding."); }
};
$("copyBtn").onclick = async () => {
  try {
    await navigator.clipboard.writeText(editor.value);
    toast("Code copied");
  } catch { editor.select(); toast("Press Ctrl+C or ⌘+C to copy the selected code."); }
};
$("clearBtn").onclick = () => {
  if (received && current === "body") { replaceWorkspace({}); return; }
  editor.value = "";
  update("", "");
  editor.focus();
};
$("downloadBtn").onclick = () => {
  const link = el("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], {type:"application/json"}));
  link.download = "email-preflight.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
};
async function example() {
  try {
    const response = await fetch("/demo");
    if (!response.ok) throw new Error();
    demo = await response.text();
    if (fields.body || current !== "body") return;
    fields.body = demo;
    $("campaign").value = "december";
    tracking.reset();
    tracking.refresh();
    switchTo("body");
    await run(false);
  } catch { stale(); toast("Couldn’t load the sample email."); }
}
$("example").onclick = example;

