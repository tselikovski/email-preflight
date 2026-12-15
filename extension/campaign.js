"use strict";

// Runs only on a button click, in the page world where the editor models live.
// Keep this function self-contained for chrome.scripting.executeScript.
async function readCampaign(path) {
  const match = path.match(/^(.*)\/admin\/campaigns\/([1-9]\d*)\/?$/);
  const section = document.querySelector("section.campaign");
  const editor = section?.querySelector("section.editor");
  const vue = editor?.__vue__;
  const form = section?.__vue__?.form || (section && window.Alpine?.$data(section)?.form);
  if (!match || location.pathname !== path || String(form?.id) !== match[2] ||
      !section.querySelector("section.editor, .editor-body")) {
    return {error:"Open the Content tab and wait for the email editor to load."};
  }

  const type = vue?.self.contentType ?? form.content_type;
  if (!["html","richtext","visual","email-visual"].includes(type)) {
    return {error:"Check email supports HTML, rich text, and visual emails only."};
  }
  // CodeMirror renders just the visible lines. Read its full document instead.
  let body = vue ? vue.self.body : form.body;
  if (type === "html") {
    body = editor?.querySelector(".code-editor")?.__vue__?.editor?.state.doc.toString()
      ?? section.querySelector('code-editor[lang="html"]')?.value ?? body;
  } else if (type === "richtext") {
    const frame = editor?.querySelector('iframe[id$="_ifr"]');
    body = (frame && window.tinymce?.get(frame.id.slice(0,-4))?.getContent())
      ?? section.querySelector("richtext-editor")?.value ?? body;
  }
  if (typeof body !== "string" || !body.trim()) return {error:"Add email content before running a check."};

  const headers = [];
  const from = form.fromEmail ?? form.from_email;
  if (from && !/[\r\n]/.test(from)) headers.push("From: " + from);
  try {
    const entries = JSON.parse(form.headersStr || "[]");
    for (const entry of Array.isArray(entries) ? entries : [entries]) {
      for (const [key,value] of Object.entries(entry || {})) {
        if (/^x-mc-(track|googleanalytics|googleanalyticscampaign)$/i.test(key) &&
            typeof value === "string" && !/[\r\n]/.test(value)) headers.push(key + ": " + value);
      }
    }
  } catch {
    return {error:"Fix the JSON in the campaign’s custom headers and try again."};
  }

  const data = {body, subject:String(form.subject ?? ""), headers:headers.join("\n"), template:"",
    note:"listmonk · Checking the editor source. Changes here stay in this local copy."};
  const templateId = vue ? vue.templateId : form.template_id;
  if (templateId && type !== "visual" && type !== "email-visual") {
    try {
      if (!/^[1-9]\d*$/.test(templateId)) throw new Error();
      const response = await fetch(location.origin + match[1] + "/api/templates/" + templateId, {
        mode:"same-origin", credentials:"same-origin", redirect:"error", signal:AbortSignal.timeout(6000)
      });
      if (!response.ok) throw new Error();
      const {data:template} = await response.json();
      if (typeof template?.body !== "string" || !template.body.trim()) throw new Error();
      data.template = template.body;
    } catch {
      data.note = "Template unavailable. Only the email source, subject, and headers were checked. Paste the template and run the check again.";
    }
  }
  if (location.pathname !== path) return {error:"The campaign changed. Try again."};
  return data;
}
