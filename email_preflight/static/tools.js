"use strict";

let received = false, previousFix = null, outputStale = false;
const inbox = $("inboxInfo");
function auditInput() {
  const data = {...fields, rendered_only:received, campaign:$("campaign").value};
  if (!received) Object.assign(data, tracking.overrides());
  if (outputStale) data.rendered = "";
  if ($("checkInbox").checked) {
    data.subject = $("subject").value;
    data.preheader = $("preheader").value;
  }
  return data;
}
async function post(path, data) {
  const raw = data instanceof File;
  const response = await fetch(path, {method:"POST",
    headers:{"Content-Type":raw ? "application/octet-stream" : "application/json"},
    body:raw ? data : JSON.stringify(data)});
  if (!response.ok) throw new Error((await response.text()).slice(0,240));
  return response.json();
}
function inboxStatus() {
  $("inboxState").textContent = $("checkInbox").checked ? "Enabled" : "Optional";
}
for (const name of ["subject", "preheader", "checkInbox"]) {
  $(name).oninput = () => {
    if (name !== "checkInbox") $("checkInbox").checked = true;
    if (name === "subject") { forgetFix(); invalidateOutput(); }
    inboxStatus();
    stale();
  };
}
function note(message) {
  $("importNote").textContent = message;
  $("importNote").hidden = !message;
}
function invalidateOutput() {
  if (!fields.rendered) return;
  outputStale = true;
  note("Source changed. The previous Output is still available but excluded from checks. Replace it with fresh HTML.");
}
function refreshOutput() {
  outputStale = false;
  note("");
}
function setReceived(value) {
  received = value;
  document.querySelectorAll('[data-field="template"],[data-field="rendered"]').forEach(b => b.hidden = value);
  $("sourceMode").hidden = !value;
  tracking.defaults(savedRules);
  tracking.reset();
  if (!value) note("");
}
function replaceWorkspace(data) {
  forgetFix();
  outputStale = false;
  for (const key of Object.keys(fields)) {
    fields[key] = (data[key] || "").replace(/\r\n?/g,"\n");
    scroll[key] = 0;
    filenames[key] = "";
  }
  filenames.body = data.name || "";
  $("subject").value = data.subject || "";
  $("preheader").value = $("campaign").value = "";
  $("checkInbox").checked = data.subject !== undefined;
  inbox.open = $("checkInbox").checked;
  inboxStatus();
  setReceived(!!data.rendered_only);
  note(received ? "Received email · Checking rendered HTML only. Source tracking tags aren’t expected." : data.note || "");
  switchTo("body");
  editor.scrollTop = 0;
  stale();
}
function mayReplace() {
  const untouched = fields.body === demo && !fields.template && !fields.rendered && !fields.headers && !$("checkInbox").checked;
  return untouched || window.confirm("Replace your local email, template, output, headers, and inbox text?");
}
$("sourceMode").onclick = () => {
  if (mayReplace()) replaceWorkspace({});
};
async function importMessage(file) {
  try {
    const data = await post("/eml", file);
    if (!mayReplace()) return;
    replaceWorkspace({...data, name:file.name});
    await run();
  } catch (e) { toast(e.message); }
}

function forgetFix() {
  previousFix = null;
  $("undoBtn").hidden = true;
}
function suggestion(issue) {
  if (received || !fields.body.trim()) return null;
  if (["tracking.pixel","unsubscribe.missing"].includes(issue.code)) {
    const key = fields.template.trim() ? "template" : "body";
    const insert = issue.code === "tracking.pixel" ? "{{ TrackView }}" : '<a href="{{ UnsubscribeURL }}">Unsubscribe</a>';
    const html = fields[key];
    const end = html.search(/<\/body\s*>/i);
    const value = end < 0 ? html + "\n" + insert : html.slice(0,end) + insert + "\n" + html.slice(end);
    return {key, value, label:issue.code === "tracking.pixel" ? "Add TrackView" : "Add unsubscribe link"};
  }
  if (!["body","template"].includes(issue.source) || !issue.line) return null;
  const lines = fields[issue.source].split("\n");
  const line = lines[issue.line-1];
  if (!line || (line.match(/\bhref\s*=/gi) || []).length !== 1 || line.includes("{{")) return null;
  const match = /<a\b[^>]*?\shref\s*=\s*(["'])(https?:\/\/[^"'<>\s]+)\1/i.exec(line);
  if (!match) return null;
  let url = match[2], label;
  if (issue.code === "tracking.click" && !url.includes("@TrackLink")) {
    url += "@TrackLink";
    label = "Add @TrackLink";
  } else if (issue.code === "utm.campaign" && $("campaign").value.trim()) {
    const tag = /([?&]|&amp;)utm_campaign=([^&#]*?)(?=@TrackLink$|[&#]|$)/g;
    if (Array.from(url.matchAll(tag)).length !== 1) return null;
    const updated = url.replace(tag, (_,sep) => sep + "utm_campaign=" + encodeURIComponent($("campaign").value.trim()).replaceAll("'", "%27"));
    if (updated === url) return null;
    url = updated;
    label = "Update utm_campaign";
  } else return null;
  const index = match.index + match[0].length - 1 - match[2].length;
  lines[issue.line-1] = line.slice(0,index) + url + line.slice(index+match[2].length);
  return {key:issue.source, value:lines.join("\n"), label};
}
function addIssueAction(issue, info) {
  if (["subject","preheader"].includes(issue.source)) {
    const button = el("button","Edit " + issue.source,"quickFix");
    button.onclick = () => { inbox.open = true; $(issue.source).focus(); };
    info.append(button);
    return;
  }
  const edit = suggestion(issue);
  if (!edit) return;
  const button = el("button", edit.label, "quickFix");
  button.onclick = async () => {
    if ($("runBtn").disabled) return;
    previousFix = {key:edit.key, value:fields[edit.key], outputStale, message:$("importNote").textContent};
    $("undoBtn").hidden = false;
    fields[edit.key] = edit.value;
    tracking.edit(edit.key);
    invalidateOutput();
    switchTo(edit.key);
    stale();
    await run(false);
  };
  info.append(button);
}
$("undoBtn").onclick = async () => {
  if (!previousFix || $("runBtn").disabled) return;
  const {key, value, outputStale:wasStale, message} = previousFix;
  forgetFix();
  fields[key] = value;
  tracking.edit(key);
  outputStale = wasStale;
  note(message);
  switchTo(key);
  stale();
  await run(false);
};

let requestNumber = 0, page = 1;
const drafts = $("drafts");
$("importBtn").onclick = () => drafts.showModal();
drafts.onclose = () => {
  requestNumber++;
  $("connect").reset();
  $("listResults").replaceChildren();
  $("listStatus").textContent = "";
  $("paging").hidden = true;
  $("listBtn").disabled = false;
};
$("connect").oninput = () => {
  requestNumber++;
  $("listResults").replaceChildren();
  $("paging").hidden = true;
  $("listStatus").textContent = "";
  $("listBtn").disabled = false;
};
async function loadDrafts(number, id) {
  const attempt = ++requestNumber;
  $("listBtn").disabled = true;
  $("listStatus").textContent = id ? "Loading draft and preview…" : "Looking for email drafts…";
  $("paging").hidden = true;
  $("listResults").replaceChildren();
  try {
    const data = await post(id ? "/draft" : "/drafts", {base:$("base").value,
      user:$("user").value, token:$("token").value, page:number, id});
    if (attempt !== requestNumber) return;
    if (id) {
      drafts.close();
      replaceWorkspace(data);
      await run();
      return;
    }
    page = number;
    $("listStatus").textContent = data.items.length ? "Select a draft · Page " + page : "No email drafts on this page.";
    for (const item of data.items) {
      const row = el("button",item.name + " · #" + item.id);
      row.onclick = () => { if (mayReplace()) loadDrafts(page, item.id); };
      $("listResults").append(row);
    }
    $("paging").hidden = page === 1 && !data.more;
    $("prevPage").disabled = page === 1;
    $("nextPage").disabled = !data.more;
  } catch (e) {
    if (attempt === requestNumber) $("listStatus").textContent = e.message;
  } finally { if (attempt === requestNumber) $("listBtn").disabled = false; }
}
$("connect").onsubmit = e => { e.preventDefault(); loadDrafts(1); };
$("prevPage").onclick = () => loadDrafts(page-1);
$("nextPage").onclick = () => loadDrafts(page+1);

$("previewBtn").onclick = async () => {
  if (!fields.body.trim()) return toast("Add an email first.");
  try {
    const rendered = outputStale ? "" : fields.rendered;
    const output = !!rendered || received;
    const data = await post("/preview", {body:rendered || fields.body,
      template:output ? "" : fields.template, subject:$("subject").value, rendered_only:output});
    $("previewNote").textContent = (output ? "Rendered HTML." : "Local preview with sample names. Complex template expressions remain visible.") +
      " Remote images and links are disabled. Email clients may display this layout differently.";
    $("previewSubject").textContent = $("subject").value;
    $("previewText").textContent = $("preheader").value || data.preheader;
    $("frame").srcdoc = data.html;
    $("layout").showModal();
  } catch (e) { toast(e.message); }
};
for (const key of ["desktop","mobile"]) {
  $(key).onclick = () => {
    $("frame").classList.toggle("mobile",key === "mobile");
    for (const mode of ["desktop","mobile"]) $(mode).setAttribute("aria-pressed",mode === key);
  };
}
$("layout").onclose = () => $("frame").removeAttribute("srcdoc");

const preferences = "email-preflight.keepHistory", storageKey = "email-preflight.history";
function readHistory() {
  const values = JSON.parse(localStorage.getItem(storageKey) || "[]");
  return Array.isArray(values) ? values : [];
}
function remember(result) {
  try {
    if (localStorage.getItem(preferences) !== "yes") return;
    const entry = {time:Date.now(), errors:result.errors, warnings:result.warnings,
      codes:[...new Set(result.issues.map(i => i.code))]};
    localStorage.setItem(storageKey, JSON.stringify([entry,...readHistory()].slice(0,20)));
  } catch { toast("Couldn’t save check history in this browser."); }
}
function drawHistory() {
  const snapshots = $("snapshots");
  snapshots.replaceChildren();
  const rows = readHistory();
  $("clearHistory").disabled = !rows.length;
  if (!rows.length) snapshots.append(el("p","No saved checks yet."));
  for (const [index,entry] of rows.entries()) {
    const title = new Date(entry.time).toLocaleString("en-US",{dateStyle:"short",timeStyle:"medium"});
    const item = el("details");
    item.append(el("summary",title + " · " + plural(entry.errors,"error") + " · " + plural(entry.warnings,"warning")));
    item.append(el("p",entry.codes.join(", ") || "No issues found"));
    const last = rows[index+1];
    if (last) {
      const added = entry.codes.filter(c => !last.codes.includes(c));
      const removed = last.codes.filter(c => !entry.codes.includes(c));
      item.append(el("p","Compared with the preceding check (any email)"));
      item.append(el("p","New — " + (added.join(", ") || "none")));
      item.append(el("p","No longer flagged — " + (removed.join(", ") || "none")));
    }
    snapshots.append(item);
  }
}
$("historyBtn").onclick = () => {
  try {
    $("keepHistory").checked = localStorage.getItem(preferences) === "yes";
    drawHistory();
    $("past").showModal();
  } catch { toast("Browser storage isn’t available."); }
};
$("keepHistory").onchange = () => localStorage.setItem(preferences,$("keepHistory").checked ? "yes" : "no");
$("clearHistory").onclick = () => {
  if (confirm("Delete all saved check summaries in this browser?")) {
    localStorage.removeItem(storageKey);
    drawHistory();
  }
};

let urlSession = 0, urlChoices = [], checking = false;
function updateSelection() {
  const n = urlChoices.filter(i=>i.input.checked).length;
  $("verifyBtn").textContent = n ? "Check " + plural(n,"URL") : "Check selected";
  $("verifyBtn").disabled = !n || checking;
  $("selectUrls").textContent = n && n === urlChoices.length ? "Clear selection" : "Select all";
  $("selectUrls").disabled = !urlChoices.length || checking;
}
$("selectUrls").onclick = () => {
  const all = urlChoices.every(i=>i.input.checked);
  for (const item of urlChoices) item.input.checked = !all;
  updateSelection();
};
$("urls").onclose = () => { urlSession++; $("urlItems").replaceChildren(); urlChoices = []; };
$("linksBtn").onclick = async () => {
  if (!fields.body.trim()) return toast("Add an email first.");
  if ($("runBtn").disabled) return;
  const session = ++urlSession;
  urlChoices = [];
  checking = false;
  updateSelection();
  $("urls").showModal();
  $("urlProgress").textContent = "Reading URLs locally…";
  try {
    const urls = await post("/targets", {...fields, rendered:outputStale ? "" : fields.rendered});
    if (session !== urlSession) return;
    for (const item of urls) {
      const label = el("label"), input = el("input"), data = el("span",item.url);
      input.type = "checkbox";
      input.disabled = !!item.reason;
      input.onchange = updateSelection;
      const title = (item.image ? "Image" : "Link") + " · " + sources[item.source] + " · Line " + item.line;
      data.append(el("small",title + (item.reason ? " · " + item.reason : "")));
      label.append(input,data);
      $("urlItems").append(label);
      if (!input.disabled) urlChoices.push({input, item});
    }
    $("urlProgress").textContent = urlChoices.length ? "Select the destinations you trust." : "No eligible URLs found.";
    updateSelection();
  } catch(e) { $("urlProgress").textContent = e.message; }
};
$("verifyBtn").onclick = async () => {
  const session = urlSession;
  const selected = urlChoices.filter(i=>i.input.checked).map(i=>i.item);
  checking = true;
  urlChoices.forEach(i=>i.input.disabled = true);
  updateSelection();
  await run(false);
  if (!report || session !== urlSession) {
    if (session === urlSession) $("urls").close();
    return;
  }
  const fresh = report;
  const results = [];
  for (const [index,item] of selected.entries()) {
    if (session !== urlSession || fresh !== report) return;
    $("urlProgress").textContent = "Checking " + (index+1) + " of " + selected.length + "… Close to stop after this request.";
    try {
      const result = await post("/verify",{url:item.url,image:item.image});
      results.push({...result,source:item.source,line:item.line,image:item.image});
    } catch {
      results.push({source:item.source,line:item.line,image:item.image,chain:[],problems:[["warning","Couldn’t complete the request."]]});
    }
  }
  if (session !== urlSession || fresh !== report) return;
  $("urls").close();
  fresh.network = results;
  $("networkList").replaceChildren();
  for (const item of results) {
    const label = sources[item.source] + " · Line " + item.line + " · " + (item.image ? "Image" : "Link");
    const path = item.chain.map(h => h.host + " (" + h.status + ")").join(" → ");
    const size = item.image && item.size ? (item.size > 1048576 ? "Over 1 MB" : Math.ceil(item.size/1024) + " KB") : "";
    $("networkList").append(el("div",[label,path,item.mime,size,...item.problems.map(p=>p[1])].filter(Boolean).join(" · ")));
    for (const [severity,detail] of item.problems) {
      fresh.issues.push({severity,detail,source:item.source,line:item.line,code:item.image ? "network.image" : "network.link",
        title:item.image ? "Review image" : "Review destination"});
      fresh[severity === "error" ? "errors" : "warnings"]++;
    }
  }
  fresh.issues.sort((a,b)=>a.severity.localeCompare(b.severity));
  $("networkTitle").textContent = "Network results · " + plural(results.length,"URL");
  $("network").hidden = false;
  $("network").open = true;
  render();
  remember(fresh);
  $("network").scrollIntoView({block:"nearest"});
};

async function initialize() {
  // The local checker serves its UI at / only. Static previews have no audit API.
  if (location.protocol === "file:" || location.pathname !== "/") {
    document.querySelector("header").hidden = true;
    document.querySelector("main").hidden = true;
    $("startLocal").hidden = false;
    return;
  }
  try {
    const rules = await loadRules();
    fillRules(rules);
    savedRules = rules;
    tracking.defaults(rules);
    await example();
    document.body.dataset.preflightReady = "true";
    document.dispatchEvent(new Event("preflight-ready"));
    if (location.hash === "#drafts") drafts.showModal();
  } catch (e) { stale(); toast(e.message); }
}
initialize();
