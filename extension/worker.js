"use strict";
const app = "http://127.0.0.1:8765/";
const pending = new Map();
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({id:"preflight",title:"Check selected HTML in Email Preflight",contexts:["selection"]});
});
chrome.action.onClicked.addListener(() => chrome.tabs.create({url:app+"#drafts"}));
chrome.contextMenus.onClicked.addListener(info => {
  if (info.menuItemId !== "preflight" || !info.selectionText) return;
  const key = crypto.randomUUID();
  pending.set(key, info.selectionText);
  setTimeout(() => pending.delete(key), 30000);
  chrome.tabs.create({url:app+"#selection="+key});
});
chrome.runtime.onMessage.addListener((message,sender,respond) => {
  if (!message.key || sender.url !== app+"#selection="+message.key || sender.frameId !== 0) return;
  const selection = pending.get(message.key);
  pending.delete(message.key);
  respond(selection || null);
});
