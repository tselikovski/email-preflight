"use strict";

const tracking = (() => {
const services = ["Mandrill", "listmonk", "Off"];
const events = ["Clicks","Opens"];

let draftChoice = {}, pending = null, lastUtmFix = null;
const undoStack = [];
const inputs = {utm_source:$("emailSource"), utm_medium:$("emailMedium"), utm_campaign:$("campaign")};
const utmKeys = Object.keys(inputs);

function defaults(rules, previous = {}) {
  for (const key of ["utm_source","utm_medium"]) {
    if (rules[key] !== previous[key]) inputs[key].value = rules[key] || "";
  }
  if (rules.utm !== previous.utm) $("emailUtm").checked = rules.utm;
}

function overrides() {
  const values = {utm:$("emailUtm").checked, utm_source:inputs.utm_source.value.trim(),
    utm_medium:inputs.utm_medium.value.trim()};
  const h = readTracking(fields.headers);
  if (!h.missing) {
    values.clicks = !h.error && !htmlClicks(h) && ["listmonk","Mixed"].includes(draftChoice.Clicks);
    values.opens = !h.error && !h.opens && draftChoice.Opens === "listmonk";
  }
  return values;
}

function readTracking(headers) {
  const lines = headers.split("\n");
  const matches = lines.flatMap((line,i) => /^\s*X-MC-Track\s*(?::|$)/i.test(line) ? [i] : []);
  if (!matches.length) return {missing:true};
  const index = matches[0], raw = lines[index];
  if (matches.length > 1) return {index,raw,error:"Keep only one X-MC-Track header in SMTP."};
  const tokens = raw.slice(raw.indexOf(":")+1).toLowerCase().split(",").map(t => t.trim());
  const clickModes = ["clicks","clicks_htmlonly","clicks_all","clicks_textonly"];
  const clicks = tokens.filter(t => clickModes.includes(t));
  const valid = tokens.length === 1 && tokens[0] === "none" ||
    tokens.every(t => t === "opens" || clickModes.includes(t)) &&
    clicks.length <= 1 && new Set(tokens).size === tokens.length;
  if (!valid) return {index,raw,error:"Check X-MC-Track in SMTP. Use opens, one click mode, or none."};
  return {index,raw,clickMode:clicks[0],opens:tokens.includes("opens")};
}

function htmlClicks(h) {
  return !!h.clickMode && h.clickMode !== "clicks_textonly";
}

// Count template actions in the message, ignoring comments and tag attributes.
function viewPixels(html) {
  const tokens = /<!--[\s\S]*?(?:-->|$)|<(script|style|title)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?[a-z](?:[^>"']|"[^"]*"|'[^']*')*>|{{-?\s*TrackView\s*-?}}/gi;
  return Array.from(html.matchAll(tokens)).filter(match => match[0].startsWith("{{") && match[0].includes("TrackView"));
}

// Read the current HTML without navigating to its links or rendering the email.
function bodyLinks(html) {
  // Mask inner quotes in Go expressions without changing source offsets.
  const masked = html.replace(/{{[\s\S]*?}}/g, match => "x".repeat(match.length));
  const links = [];
  const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style|title)\b[^>]*>[\s\S]*?<\/\1\s*>|<([a-z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  const decoder = document.createElement("template");
  const decode = value => {
    // Attribute decoding preserves raw query keys such as &notable= and &copy=.
    decoder.innerHTML = '<span data-value="' + value.replaceAll('"',"&quot;").replaceAll("<","&lt;") + '"></span>';
    return decoder.content.firstChild.dataset.value;
  };
  let line = 1, previous = 0;
  for (const tag of masked.matchAll(tags)) {
    if (!/^(a|area)$/i.test(tag[2])) continue;
    const attrs = /\s+([^\s"'=<>]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/g;
    const href = Array.from(tag[0].matchAll(attrs)).find(m => m[1].toLowerCase() === "href");
    if (!href) continue;
    const quote = /^["']/.test(href[2]) ? 1 : 0;
    const attrStart = tag.index + href.index + href[0].length - href[2].length + quote;
    const value = html.slice(attrStart,attrStart+href[2].length-2*quote);
    const raw = value.trim();
    const wrapped = /^{{-?\s*TrackLink\s+(["\x60])(.+?)\1\s*-?}}$/.exec(raw);
    const hrefText = wrapped ? wrapped[2] : raw.replace(/@TrackLink$/, "");
    if (!/^https?:\/\//i.test(hrefText)) continue;
    const url = decode(hrefText);
    if (/{{|{%|\*\||<%|[\s<>"\\]|@tracklink/i.test(url)) continue;
    try {
      const parsed = new URL(url);
      if (parsed.username || parsed.password || !/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(url)) continue;
    } catch { continue; }
    const rawStart = attrStart + value.indexOf(raw);
    const start = rawStart + raw.indexOf(hrefText);
    line += html.slice(previous,tag.index).split("\n").length-1;
    previous = tag.index;
    const tracked = !!wrapped || raw.endsWith("@TrackLink");
    const end = tag.index + tag[0].length;
    const label = tag[2].toLowerCase() === "a" ?
      decode(html.slice(end,end+500).split(/<\/a\s*>/i)[0].replace(/<[^>]*>/g,"").trim()) : "";
    links.push({source:"body",line,label:label || "Link",url,tracked,offset:rawStart+raw.length,rawStart,start,hrefText});
  }
  return links;
}

function utmProblems(url) {
  if (!$("emailUtm").checked) return [];
  const params = new URL(url).searchParams;
  const problems = [];
  for (const key of utmKeys) {
    const expected = inputs[key].value.trim();
    const values = params.getAll(key);
    if (!values.some(value => value.trim())) {
      problems.push(key + " is missing or empty" + (expected ? " · expected “" + expected + "”" : ""));
    } else if (expected) {
      const wrong = values.find(value => value !== expected);
      if (wrong !== undefined) problems.push(key + " · found “" + wrong + "”, expected “" + expected + "”");
    }
    if (values.length > 1) problems.push(key + " appears more than once");
  }
  return problems;
}

// Edit only the raw query fields that have an explicit expected value.
// Re-serializing the entire URL could change unrelated encodings or a fragment.
function correctedHref({url,hrefText},targets) {
  if (!targets.size) return null;

  const separator = /(&(?:amp;|AMP;|#0*38;|#[xX]0*26;)?)/g;
  // Skip unfamiliar entity encodings when we cannot map the URL back to HTML.
  if (hrefText.replace(separator,"&") !== url) return null;
  const hash = Array.from(hrefText.matchAll(/&#(?:\d+|x[\da-f]+);|#/gi))
    .find(m => m[0] === "#")?.index ?? hrefText.length;
  const base = hrefText.slice(0,hash), query = base.indexOf("?");
  const path = query < 0 ? base : base.slice(0,query);
  const raw = query < 0 ? "" : base.slice(query+1);
  const parts = raw.split(separator);
  const joiner = parts[1] || "&amp;";
  const encode = value => encodeURIComponent(value).replaceAll("'","%27");
  const seen = new Set();
  let result = "";
  for (let i=0; i<parts.length; i+=2) {
    let pair = parts[i];
    if (!pair) continue;
    const [[key,value]] = new URLSearchParams("?" + pair);
    if (targets.has(key)) {
      if (seen.has(key)) continue;
      seen.add(key);
      if (value !== targets.get(key)) pair = key + "=" + encode(targets.get(key));
    }
    result += (result ? parts[i-1] : "") + pair;
  }
  for (const [key,value] of targets) {
    if (!seen.has(key)) result += (result ? joiner : "") + key + "=" + encode(value);
  }
  const updated = path + "?" + result + hrefText.slice(hash);
  return updated === hrefText ? null : updated;
}

// Apply non-overlapping edits at source offsets. Preserve the surrounding markup.
function rewrite(html, edits) {
  let cursor = 0;
  const parts = [];
  for (const {start,end,value} of edits) {
    parts.push(html.slice(cursor,start),value);
    cursor = end;
  }
  return parts.join("") + html.slice(cursor);
}

function changeTags(links, changes) {
  return rewrite(fields.body,changes.map(({index,value}) => {
    const link = links[index];
    return {start:link.start, end:link.start+link.hrefText.length, value};
  }));
}

function prepareUtmFix(links,failed) {
  const targets = new Map(utmKeys.map(key => [key,inputs[key].value.trim()]).filter(([,v]) => v));
  const edits = [];
  links.forEach((link,index) => {
    if (!link.problems.length) return;
    const value = correctedHref(link,targets);
    if (value) edits.push({index,value});
  });
  const fix = $("fixUtm"), enabled = $("emailUtm").checked;
  $("utmActions").hidden = !enabled && !lastUtmFix;
  $("undoUtm").hidden = !lastUtmFix;
  fix.disabled = !edits.length;
  fix.textContent = edits.length ? "Fix UTM tags on " + plural(edits.length,"link") : "Fix UTM tags";
  $("utmFeedback").textContent = lastUtmFix ? "Updated " + plural(lastUtmFix.length,"link") + " in this draft." :
    !edits.length && failed.length ? "Enter the expected values or review the flagged links." : "";
  fix.onclick = () => {
    if (!edits.length) return;
    lastUtmFix = edits.map(({index}) => ({index,value:links[index].hrefText}));
    fields.body = changeTags(links,edits);
    commitEdit(true,"body");
    $("undoUtm").focus({preventScroll:true});
  };
}
$("undoUtm").onclick = () => {
  if (!lastUtmFix) return;
  fields.body = changeTags(bodyLinks(fields.body),lastUtmFix);
  lastUtmFix = null;
  commitEdit(true,"body");
  $("fixUtm").focus({preventScroll:true});
};

function renderLinks(links,provider) {
  const enabled = $("emailUtm").checked;
  for (const key of utmKeys) inputs[key].disabled = !enabled;
  for (const link of links) link.problems = utmProblems(link.url);
  const failed = links.filter(link => link.problems.length);
  prepareUtmFix(links,failed);
  const result = $("utmResult");
  const hasRules = utmKeys.some(key => inputs[key].value.trim());
  result.disabled = !failed.length;
  result.className = "plain" + (failed.length ? " mismatch" : !enabled || !links.length ? " muted" : "");
  result.textContent = !enabled ? "UTM check off" : !links.length ? "No static web links to check" :
    failed.length ? "Review UTM tags on " + plural(failed.length,"link") :
    hasRules ? "✓ UTM values match on " + plural(links.length,"link") : "✓ All required UTM tags present";
  const expanded = !!$("links").querySelector("details[open]");
  const list = emailLinks(links,expanded,provider);
  $("links").replaceChildren(list);
  $("links").hidden = !links.length;
  result.onclick = () => {
    list.open = true;
    const first = list.querySelector(".mismatch")?.closest("button");
    first?.focus();
  };
}

function withTracking(html,clicks,opens) {
  if (clicks) {
    const listmonk = clicks === "listmonk";
    const edits = [];
    for (const {rawStart,offset,tracked,hrefText} of bodyLinks(html)) {
      if (tracked === listmonk) continue;
      const tag = "@TrackLink";
      edits.push({start:rawStart,end:offset,value:hrefText + (listmonk ? tag : "")});
    }
    html = rewrite(html,edits);
  }
  if (!opens) return html;
  const pixels = viewPixels(html);
  if (opens === "listmonk" && !pixels.length) {
    const footer = html.search(/^[ \t]*<\/body\s*>/im);
    return footer < 0 ? html.replace(/<\/body\s*>|$/i, match => "{{ TrackView }}"+match) :
      html.slice(0,footer) + "    {{ TrackView }}\n" + html.slice(footer);
  }
  for (const match of pixels.slice(opens === "listmonk" ? 1 : 0).reverse()) {
    const start = match.index, end = start + match[0].length;
    const lineStart = html.lastIndexOf("\n", start-1)+1;
    const lineEnd = html.indexOf("\n",end);
    const ownLine = lineEnd >= 0 && !html.slice(lineStart,start).trim() && !html.slice(end,lineEnd).trim();
    html = html.slice(0,ownLine ? lineStart : start) + html.slice(ownLine ? lineEnd+1 : end);
  }
  return html;
}

function commitEdit(sourceChanged, key = current) {
  forgetFix();
  if (sourceChanged) invalidateOutput();
  switchTo(key);
  stale();
  if (fields.body.trim()) run(false);
}

function snapshot() {
  return {body:fields.body,template:fields.template,headers:fields.headers};
}

function syncSources(clicks,opens) {
  // Keep the existing pixel in its original source. Prefer the template for new pixels.
  const useTemplate = fields.template.trim() &&
    (viewPixels(fields.template).length || !viewPixels(fields.body).length);
  fields.body = withTracking(fields.body, clicks, useTemplate && opens ? "Off" : opens);
  fields.template = withTracking(fields.template, clicks, !useTemplate && opens ? "Off" : opens);
}

function updateChoice(changed) {
  const h = readTracking(fields.headers);
  if (h.error) return;
  if (draftChoice.Clicks && draftChoice.Opens) {
    const before = snapshot();
    const tokens = [];
    if (changed === "Clicks" && !h.missing ? h.opens : draftChoice.Opens === "Mandrill") tokens.push("opens");
    // Changing only opens must preserve a custom text/all click mode.
    if (changed === "Opens" && h.clickMode) tokens.push(h.clickMode);
    else if (draftChoice.Clicks === "Mandrill") tokens.push("clicks_htmlonly");
    const header = "X-MC-Track: " + (tokens.join(", ") || "none");
    const lines = fields.headers.split("\n");
    if (h.missing) {
      if (lines.at(-1) === "") lines.pop();
      lines.push(header);
    } else lines[h.index] = header;
    fields.headers = lines.join("\n");
    syncSources(changed === "Opens" && !h.missing ? null : draftChoice.Clicks,
             changed === "Clicks" && !h.missing ? null : draftChoice.Opens);
    if (different(before)) pending ??= before;
    if (pending && !different(pending)) pending = null;
    commitEdit(before.body !== fields.body || before.template !== fields.template);
    return;
  }
  refresh();
}

for (const event of events) {
  const row = el("div",undefined,"trackRow"), options = el("div",undefined,"options");
  row.setAttribute("role","radiogroup");
  row.setAttribute("aria-label",event);
  for (const service of services) {
    const label = el("label"), input = el("input");
    input.type = "radio";
    input.name = event;
    input.value = service;
    input.onchange = () => { draftChoice[event] = service; updateChoice(event); };
    label.append(input,el("span",service));
    options.append(label);
  }
  row.append(el("strong",event),options);
  $("choices").append(row);
}

function different(other) {
  return other.body !== fields.body || other.template !== fields.template || other.headers !== fields.headers;
}

// Tracking never changes the order of static links. Restore wrappers and pixels
// while carrying over any independent UTM edits made since the snapshot.
function restoreTracking(other) {
  const links = bodyLinks(fields.body);
  const original = bodyLinks(other.body);
  if (links.length !== original.length) return toast("Links changed. Review the current code before restoring.");
  const body = rewrite(other.body,original.map(({start,hrefText},index) =>
    ({start,end:start+hrefText.length,value:links[index].hrefText})));
  const sourceChanged = fields.body !== body || fields.template !== other.template;
  Object.assign(fields,other,{body});
  pending = null;
  draftChoice = {};
  commitEdit(sourceChanged);
}

function reset() {
  pending = lastUtmFix = null;
  undoStack.length = 0;
  draftChoice = {};
  $("links").replaceChildren();
}

function edit(key) {
  if (key === "rendered") return;
  // Never restore an older snapshot over manual edits, uploads or other quick fixes.
  pending = null;
  undoStack.length = 0;
  draftChoice = {};
  if (key === "body") lastUtmFix = null;
}

function refresh() {
  $("utmRules").hidden = $("tracking").hidden = $("utmResult").hidden = received;
  if (received) return;
  const h = readTracking(fields.headers);
  const links = bodyLinks(fields.body);
  const allLinks = links.concat(bodyLinks(fields.template));
  const tracked = allLinks.filter(link => link.tracked).length;
  const pixels = viewPixels(fields.body).length + viewPixels(fields.template).length;
  const blocked = h.error || h.missing;
  if (!blocked) {
    draftChoice = {
      Clicks:htmlClicks(h) ? (tracked ? "Conflict" : "Mandrill") :
        !tracked ? "Off" : tracked === allLinks.length ? "listmonk" : "Mixed",
      Opens:pixels > 1 || (h.opens && pixels) ? "Conflict" :
        h.opens ? "Mandrill" : pixels ? "listmonk" : "Off"
    };
  }
  const dirty = !!pending;
  renderLinks(links,blocked ? "Unconfirmed" : draftChoice.Clicks);
  const opening = pixels ? plural(pixels,"TrackView pixel") : "No TrackView pixel";
  const clicks = tracked ? "TrackLink on " + plural(tracked,"link") : "No TrackLink tags";
  const conflict = events.some(event => draftChoice[event] === "Conflict");
  for (const input of $("choices").querySelectorAll("input")) {
    input.checked = draftChoice[input.name] === input.value;
    input.disabled = !!h.error || (!allLinks.length && input.name === "Clicks" && input.value === "listmonk");
  }
  $("bothOff").disabled = !!h.error;
  $("headerPreview").textContent = h.raw || "X-MC-Track missing";
  $("editHeader").textContent = h.missing ? "Edit SMTP" : "Edit SMTP · Line " + (h.index+1);
  $("htmlPreview").textContent = (fields.template.trim() ? "Email + Template · " : "HTML · ") + clicks + " · " + opening;
  $("trackingNote").textContent = !allLinks.length ? "No static links to tag with TrackLink." :
    blocked || conflict ? "" :
    draftChoice.Clicks === "Mixed" ? "Only some links use TrackLink." :
    h.clickMode === "clicks_textonly" ? "Mandrill tracks plain-text clicks only." :
    !h.opens && !h.clickMode ? "Mandrill tracking is off for this email." : "";
  $("trackingNote").hidden = !$("trackingNote").textContent;
  const message = $("message");
  message.className = h.error || conflict ? "invalid" : !dirty && undoStack.length ? "done" : "";
  if (h.error) message.textContent = h.error;
  else if (h.missing) message.textContent = "Choose both options or enter X-MC-Track in SMTP.";
  else if (conflict) {
    const duplicate = events.filter(event => draftChoice[event] === "Conflict").join(" and ").toLowerCase();
    message.textContent = "Duplicate tracking for " + duplicate + ". Choose one service or Off.";
  }
  else if (dirty) message.textContent = "Review changes before applying.";
  else if (undoStack.length) message.textContent = "Saved in this tab.";
  else message.textContent = "";
  message.hidden = !message.textContent;
  $("apply").disabled = !dirty || !!blocked || conflict;
  $("discard").hidden = !dirty;
  $("undoTracking").hidden = dirty || !undoStack.length;
}

$("bothOff").onclick = () => {
  draftChoice = {Clicks:"Off",Opens:"Off"};
  updateChoice();
};
$("editHeader").onclick = () => {
  const {index} = readTracking(fields.headers);
  jump({source:"headers",line:index === undefined ? undefined : index+1});
  const end = index === undefined ? editor.value.length : editor.value.split("\n").slice(0,index+1).join("\n").length;
  editor.setSelectionRange(end,end);
};
$("apply").onclick = () => {
  if (!pending) return;
  undoStack.push(pending);
  if (undoStack.length > 10) undoStack.shift();
  pending = null;
  refresh();
};
$("discard").onclick = () => restoreTracking(pending);
$("undoTracking").onclick = () => restoreTracking(undoStack.pop());
$("utmRules").addEventListener("input",stale);

function emailLinks(links, expanded, provider) {
  const details = el("details", undefined, "emailLinks");
  details.open = expanded;
  const list = el("ul");
  details.append(el("summary", plural(links.length,"link") + " in this email"), list);
  for (const link of links) {
    const {label,url,problems} = link;
    const mode = provider === "Unconfirmed" ? (link.tracked ? "TrackLink present" : "No TrackLink") + " · Mandrill unknown" :
      provider === "Conflict" ? (link.tracked ? "Mandrill + listmonk" : "Mandrill") :
      provider === "Mixed" ? (link.tracked ? "listmonk" : "Off") : provider;
    const tracking = "Click tracking · " + mode;
    const utm = !$("emailUtm").checked ? "UTM check off" : problems.length ? problems.join("\n") :
      utmKeys.some(key => inputs[key].value.trim()) ? "✓ UTM values match" : "✓ UTM tags present";
    const status = el("span",undefined,"linkStatus");
    status.append(el("span",tracking),el("span",utm,problems.length ? "mismatch" : $("emailUtm").checked ? "present" : ""));
    const row = el("li"), button = el("button"), address = el("span",undefined,"url");
    for (const part of url.split(/([?&])/)) {
      address.append(part);
      if (part === "?" || part === "&") address.append(el("wbr"));
    }
    button.append(el("span","Line " + link.line,"line"), el("span",label), address, status);
    button.setAttribute("aria-label", "Go to line " + link.line + " · Email · " + label);
    button.setAttribute("aria-description", [url, tracking, utm].join(". "));
    button.onclick = () => jump(link);
    row.append(button);
    list.append(row);
  }
  return details;
}

return {refresh,reset,edit,defaults,overrides};
})();
