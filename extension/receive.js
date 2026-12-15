"use strict";
if (location.origin === "http://127.0.0.1:8765" && location.pathname === "/" && location.hash.startsWith("#selection=")) {
  const receive = async () => {
    const key = location.hash.slice("#selection=".length);
    const data = await chrome.runtime.sendMessage({key});
    const find = selector => document.querySelector(selector);
    const editor = find("#editor");
    if (!editor || find("#filename")?.textContent !== "Sample · digest.html") return;
    history.replaceState(null,"","/");
    const fill = (element, value) => {
      element.value = value;
      element.dispatchEvent(new Event("input",{bubbles:true}));
    };
    if (typeof data === "string") {
      fill(editor, data);
    } else {
      const note = find("#importNote");
      note.hidden = false;
      if (!data) {
        note.textContent = "The import expired. This is the sample email. Run Check email again in listmonk.";
        return;
      }
      // Use the existing controls so the extension also works with the 0.2.0 app.
      for (const field of ["template", "headers", "body"]) {
        find('[data-field="' + field + '"]').click();
        fill(editor, data[field]);
      }
      find("#campaign").value = "";
      fill(find("#subject"), data.subject);
      find("#inboxInfo").open = true;
      note.textContent = data.note;
    }
    find("#runBtn").click();
  };
  if (document.body.dataset.preflightReady) receive();
  else document.addEventListener("preflight-ready",receive,{once:true});
}
