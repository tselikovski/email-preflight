const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const base = "http://127.0.0.1:8765/";
const source = name => fs.readFileSync(__dirname + "/../extension/" + name, "utf8");

test("Only the expected local tab receives the selection once", () => {
  const handlers = {}, tabs = [];
  const event = name => ({addListener(fn){handlers[name]=fn;}});
  const chrome = {
    runtime:{onInstalled:event("install"),onMessage:event("message")},
    action:{onClicked:event("open")},
    contextMenus:{onClicked:event("select"),create(){}},
    tabs:{create({url}){tabs.push(url);}}
  };
  vm.runInNewContext(source("worker.js"),{chrome,crypto:{randomUUID:()=>"test-id"},setTimeout(){}});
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
  assert.deepEqual(manifest.permissions,["contextMenus"]);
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
