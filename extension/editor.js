"use strict";

(() => {
  // A toolbar click and automatic injection can both run in the same tab.
  if (globalThis.preflightEditor) return;
  globalThis.preflightEditor = true;
  const button = document.createElement("button");
  button.type = "button";
  const icon = document.createElement("span");
  icon.className = "icon is-small";
  icon.setAttribute("aria-hidden", "true");
  icon.append(document.createElement("i"));
  icon.firstChild.className = "mdi mdi-check-circle-outline";
  const label = document.createElement("span");
  label.textContent = "Check email";
  button.append(icon, label);
  button.title = "Check the current email in Email Preflight";
  const status = document.createElement("div");
  status.setAttribute("role", "alert");
  status.style.cssText = "font-size:0.9rem;margin:0.5rem 0;text-align:right";
  status.hidden = true;

  let currentPath;
  function mount() {
    const path = location.pathname;
    const preview = /\/admin\/campaigns\/[1-9]\d*\/?$/.test(path) && document.querySelector(
      'section.campaign section.editor button[aria-keyshortcuts="F9"], ' +
      'section.campaign .page-header button[aria-keyshortcuts="F9"]'
    );
    if (path !== currentPath || !preview) {
      currentPath = path;
      button.remove();
      status.remove();
      status.hidden = true;
    }
    if (!preview || button.nextElementSibling === preview) return;
    const row = preview.parentElement;
    if (preview.closest("section.editor")) {
      button.className = "button";
      row.parentElement.style.flexWrap = "wrap";
      row.style.cssText += ";display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:0.5rem";
      if (row.previousElementSibling) row.previousElementSibling.style.flex = "1 1 max-content";
      row.style.flex = "0 1 auto";
      row.style.marginLeft = "auto";
    } else {
      button.className = "outline external";
      icon.remove();
    }
    preview.before(button);
    row.parentElement.after(status);
  }

  button.addEventListener("click", async event => {
    if (!event.isTrusted || button.disabled) return;
    const path = location.pathname;
    status.hidden = true;
    button.disabled = true;
    label.textContent = "Checking…";
    try {
      const result = await chrome.runtime.sendMessage({type:"check-campaign", path});
      if (!result?.ok) throw new Error(result?.error || "Reload the campaign and try again.");
    } catch (error) {
      if (location.pathname === path) {
        status.textContent = chrome.runtime?.id && error.message ||
          "Reload this page and try Check email again.";
        status.hidden = false;
      }
    } finally {
      button.disabled = false;
      label.textContent = "Check email";
    }
  });

  // listmonk can replace the editor without navigating to a new document.
  const observer = new MutationObserver(mount);
  observer.observe(document.body, {subtree:true, childList:true});
  window.addEventListener("popstate", mount);
  mount();
})();
