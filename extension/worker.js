"use strict";
importScripts("campaign.js");

const app = "http://127.0.0.1:8765/";
const pending = new Map();
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({id:"preflight",title:"Check selected HTML in Email Preflight",contexts:["selection"]});
});

function campaignSite(url) {
  if (!url || !/^https?:\/\//.test(url)) return;
  const {protocol, hostname, pathname} = new URL(url);
  const match = pathname.match(/^(.*\/admin\/)campaigns\/[1-9]\d*\/?$/);
  if (!match || match[1].includes("*")) return;
  const host = protocol + "//" + hostname;
  return {origin:host + "/*", pattern:host + match[1] + "*"};
}

async function enableEditor(tab, site) {
  // Register on the admin path so navigation from the campaign list also works.
  const id = "preflight-" + encodeURIComponent(site.pattern);
  const scripts = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
  if (!scripts.length) {
    await chrome.scripting.registerContentScripts([{id, matches:[site.pattern], js:["editor.js"]}]);
  }
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:["editor.js"]});
}

chrome.action.onClicked.addListener(async tab => {
  const site = campaignSite(tab?.url);
  if (!site) return chrome.tabs.create({url:app+"#drafts"});
  try {
    if (!await chrome.permissions.request({origins:[site.origin]})) return;
    await enableEditor(tab, site);
    await chrome.action.setBadgeText({tabId:tab.id, text:""});
  } catch {
    await chrome.action.setBadgeText({tabId:tab.id, text:"!"});
    await chrome.action.setTitle({tabId:tab.id, title:"Allow site access and reload the campaign to enable Check email."});
  }
});

async function openCheck(input) {
  const key = crypto.randomUUID();
  pending.set(key, input);
  setTimeout(() => pending.delete(key), 30000);
  await chrome.tabs.create({url:app+"#selection="+key});
}

chrome.contextMenus.onClicked.addListener(info => {
  if (info.menuItemId === "preflight" && info.selectionText) return openCheck(info.selectionText);
});

async function checkCampaign(tabId, path) {
  try {
    const response = await fetch(app, {redirect:"error", signal:AbortSignal.timeout(3000)});
    if (!response.ok || !(await response.text()).includes('id="runBtn"')) throw new Error();
  } catch {
    return {error:"Start Email Preflight at http://127.0.0.1:8765/ and try again."};
  }
  const [{result}] = await chrome.scripting.executeScript({
    target:{tabId}, world:"MAIN", func:readCampaign, args:[path]
  });
  if (result?.error) return {error:result.error};
  if (!result?.body) return {error:"Couldn’t read this email. Reload the editor and try again."};
  if (new Blob([JSON.stringify(result)]).size > 2*1024*1024) return {error:"The email and template exceed the 2 MB limit."};
  await openCheck(result);
  return {ok:true};
}

chrome.runtime.onMessage.addListener((message,sender,respond) => {
  if (sender.frameId !== 0) return;
  if (message.type === "check-campaign") {
    // The content script may have started on the campaign list before SPA navigation.
    const url = sender.tab?.url;
    if (!campaignSite(url) || new URL(url).origin !== sender.origin || new URL(url).pathname !== message.path) {
      respond({error:"Reopen this campaign and allow access to the listmonk site."});
      return;
    }
    checkCampaign(sender.tab.id, message.path).then(respond, () =>
      respond({error:"Couldn’t open Email Preflight. Reload this page and try again."}));
    return true;
  }
  if (!message.key || sender.url !== app+"#selection="+message.key) return;
  const input = pending.get(message.key);
  pending.delete(message.key);
  respond(input || null);
});
