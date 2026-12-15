const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const base = "http://127.0.0.1:8765/";
const source = name => fs.readFileSync(__dirname + "/../extension/" + name, "utf8");

function worker(overrides = {}) {
  const handlers = {}, tabs = [];
  const event = name => ({addListener(fn){handlers[name]=fn;}});
  const chrome = {
    runtime:{onInstalled:event("install"),onMessage:event("message")},
    action:{onClicked:event("open")},
    contextMenus:{onClicked:event("select"),create(){}},
    tabs:{create({url}){tabs.push(url);}}
  };
  const globals = {chrome,URL,Blob,AbortSignal,crypto:{randomUUID:()=>"test-id"},setTimeout(){},...overrides};
  const context = vm.createContext(globals);
  globals.importScripts = name => vm.runInContext(source(name),context);
  vm.runInContext(source("worker.js"),context);
  return {handlers,tabs,chrome};
}

test("Only the expected local tab receives the selection once", () => {
  const {handlers,tabs} = worker();
  handlers.install();
  handlers.open();
  handlers.select({menuItemId:"preflight",selectionText:"<p>Hello</p>"});
  assert.deepEqual(tabs,[base+"#drafts",base+"#selection=test-id"]);
  const receive = (url,frameId=0) => {
    let output;
    handlers.message({key:"test-id"},{url,frameId},x=>output=x);
    return output;
  };
  assert.equal(receive("http://127.0.0.1:1234/#selection=test-id"),undefined);
  assert.equal(receive(tabs[1],1),undefined);
  assert.equal(receive(tabs[1]),"<p>Hello</p>");
  assert.equal(receive(tabs[1]),null);
});

test("The content script populates the sample and triggers only a local check", async () => {
  const manifest = JSON.parse(source("manifest.json"));
  assert.equal(manifest.manifest_version,3);
  assert.deepEqual(manifest.permissions,["contextMenus","activeTab","scripting"]);
  assert.deepEqual(manifest.host_permissions,["http://127.0.0.1/*"]);
  assert.deepEqual(manifest.optional_host_permissions,["https://*/*","http://*/*"]);
  let ran = false, edited = false;
  const elements = {
    "#editor":{dispatchEvent(e){edited = e.type === "input";}},
    "#filename":{textContent:"Sample · digest.html"},
    "#runBtn":{click(){ran=true;}}
  };
  const doc = {body:{dataset:{preflightReady:"true"}}, querySelector:q=>elements[q]};
  vm.runInNewContext(source("receive.js"),{location:new URL(base+"#selection=test-id"),document:doc,
    chrome:{runtime:{sendMessage:async()=>"<p>Hello</p>"}}, Event, history:{replaceState(){}}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(elements["#editor"].value,"<p>Hello</p>");
  assert.ok(edited && ran);
});

const origin = "https://news.example.org:9000";
const path = "/mail/admin/campaigns/12";
const tab = {url:origin+path+"#content", id:5};
const sender = {frameId:0,tab,origin,url:origin+"/mail/admin/campaigns"};
const message = {type:"check-campaign",path};

test("A user grant enables the editor just for the selected listmonk host and admin path", async () => {
  const {handlers,tabs,chrome} = worker();
  const scripts = [], injections = [], permissions = [];
  let allowed = false;
  chrome.permissions = {request:async ({origins})=>{permissions.push(...origins);return allowed;}};
  chrome.scripting = {
    getRegisteredContentScripts:async()=>scripts,
    registerContentScripts:async entries=>scripts.push(...entries),
    executeScript:async script=>injections.push(script)
  };
  chrome.action.setBadgeText = async()=>{};
  await handlers.open({url:origin+"/mail/admin/campaigns/new"});
  assert.deepEqual(tabs,[base+"#drafts"]);
  await handlers.open(tab);
  assert.deepEqual(permissions,["https://news.example.org/*"]);
  assert.equal(scripts.length+injections.length,0);
  allowed = true;
  await handlers.open(tab);
  await handlers.open(tab);
  assert.equal(scripts.length,1);
  assert.deepEqual([...scripts[0].matches],["https://news.example.org/mail/admin/*"]);
  assert.equal(injections[0].target.tabId,5);
  assert.equal(injections[0].files[0],"editor.js");
});

function read({type="html", templateId=7, form={}, body="<h1>Unsaved</h1>", fetch, alpine=false}={}) {
  const model = {id:12, subject:"Latest subject", fromEmail:"news@example.org", ...form};
  const editor = {
    __vue__:{self:{body:"<p>Last edit</p>", contentType:type},templateId},
    querySelector:q=>q===".code-editor" ? {__vue__:{editor:{state:{doc:{toString:()=>body}}}}} : null
  };
  const section = {
    __vue__:alpine ? undefined : {form:model},
    querySelector:q=>alpine ? (q==="section.editor" ? null : {value:body}) : editor
  };
  const window = {Alpine:{$data:()=>({form:{...model,content_type:type,template_id:templateId}})}};
  const globals = {window,document:{querySelector:()=>section},location:new URL(tab.url),fetch,AbortSignal};
  return vm.runInNewContext(source("campaign.js")+"\nreadCampaign(location.pathname)",globals);
}

test("Read the entire live document, subject, selected template and allowed headers only", async () => {
  const body = "<p>text</p>\n".repeat(500)+"<p>end</p>";
  const headersStr = JSON.stringify([{"X-MC-Track":"opens",Authorization:"private"},
    {"X-MC-GoogleAnalytics":"example.org","x-mc-googleanalyticscampaign":"december"}]);
  const result = await read({body, form:{headersStr,lists:["private"]},fetch:async(url,options)=>{
    assert.equal(url,origin+"/mail/api/templates/7");
    assert.equal(options.mode,"same-origin");
    assert.equal(options.redirect,"error");
    assert.equal(options.method,undefined);
    return {ok:true,json:async()=>({data:{body:"<main>template</main>"}})};
  }});
  assert.equal(result.body,body);
  assert.equal(result.subject,"Latest subject");
  assert.equal(result.template,"<main>template</main>");
  assert.equal(result.headers,"From: news@example.org\nX-MC-Track: opens\nX-MC-GoogleAnalytics: example.org\nx-mc-googleanalyticscampaign: december");
  assert.doesNotMatch(JSON.stringify(result),/private/);
});

test("Alpine editors use the live component value and visual emails skip the wrapper", async () => {
  assert.equal((await read({alpine:true,templateId:null})).body,"<h1>Unsaved</h1>");
  let calls = 0;
  const result = await read({type:"visual",fetch:()=>calls++});
  assert.equal(calls,0);
  assert.equal(result.body,"<p>Last edit</p>");
});

test("Missing templates are disclosed and unsupported or stale input stops the check", async () => {
  assert.match((await read({fetch:async()=>({ok:false})})).note,/Template unavailable/);
  assert.match((await read({type:"markdown"})).error,/supports HTML/);
  assert.match((await read({type:"plain"})).error,/supports HTML/);
  assert.match((await read({body:""})).error,/Add email/);
  assert.match((await read({form:{headersStr:"["}})).error,/JSON/);
  assert.match((await read({form:{id:13}})).error,/Content/);
});

test("SPA navigation uses the current tab and transfers the campaign once without putting data in the URL", async () => {
  const {handlers,tabs,chrome} = worker({fetch:async()=>({ok:true,text:async()=>'id="runBtn"'})});
  const result = {body:"<p>Private</p>"};
  chrome.scripting = {executeScript:async options=>{
    assert.equal(options.world,"MAIN");
    assert.equal(options.target.tabId,tab.id);
    assert.equal(options.args[0],path);
    return [{result}];
  }};
  const send = who => new Promise(resolve=>handlers.message(message,who,resolve));
  assert.ok((await send({...sender,origin:"https://other.example.org"})).error);
  assert.ok((await send({...sender,tab:{...tab,url:origin+path+"3"}})).error);
  assert.ok((await send(sender)).ok);
  assert.deepEqual(tabs,[base+"#selection=test-id"]);
  const receive = () => new Promise(resolve=>handlers.message({key:"test-id"},{frameId:0,url:tabs[0]},resolve));
  assert.equal(await receive(),result);
  assert.equal(await receive(),null);
});

test("An unavailable local app stops the check before reading the draft", async () => {
  const {handlers,tabs} = worker({fetch:async()=>{throw new Error();}});
  const result = await new Promise(resolve=>handlers.message(message,sender,resolve));
  assert.match(result.error,/Start Email Preflight/);
  assert.equal(tabs.length,0);
});

test("The local tab replaces sample values before running one check with all editor fields", async () => {
  const values = {}, runs = [];
  let active = "body";
  const elements = {
    "#filename":{textContent:"Sample · digest.html"},
    "#editor":{dispatchEvent(){values[active]=this.value;}},
    "#campaign":{value:"december"},
    "#subject":{dispatchEvent(){values.subject=this.value;}},
    "#importNote":{hidden:true}, "#inboxInfo":{},
    "#runBtn":{click(){runs.push({...values,campaign:elements["#campaign"].value});}}
  };
  for (const field of ["body","template","headers"]) {
    elements['[data-field="'+field+'"]'] = {click(){active=field;}};
  }
  const input = {body:"<p>Email</p>",template:"<main>Content</main>",headers:"From: user@example.org",subject:"New subject"};
  const doc = {body:{dataset:{preflightReady:"true"}}, querySelector:q=>elements[q]};
  vm.runInNewContext(source("receive.js"),{location:new URL(base+"#selection=test-id"),document:doc,
    chrome:{runtime:{sendMessage:async()=>({...input,note:"Local copy"})}}, Event, history:{replaceState(){}}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(runs,[{...input,campaign:""}]);
  assert.equal(active,"body");
  assert.equal(elements["#importNote"].textContent,"Local copy");
  assert.equal(elements["#importNote"].hidden,false);
  assert.equal(elements["#inboxInfo"].open,true);
});
