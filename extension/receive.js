"use strict";
if (location.origin === "http://127.0.0.1:8765" && location.pathname === "/" && location.hash.startsWith("#selection=")) {
  const receive = async () => {
    const key = location.hash.slice("#selection=".length);
    const text = await chrome.runtime.sendMessage({key});
    const editor = document.querySelector("#editor");
    if (text && editor && document.querySelector("#filename")?.textContent === "Sample · digest.html") {
      editor.value = text;
      editor.dispatchEvent(new Event("input",{bubbles:true}));
      document.querySelector("#runBtn").click();
      history.replaceState(null,"","/");
    }
  };
  if (document.body.dataset.preflightReady) receive();
  else document.addEventListener("preflight-ready",receive,{once:true});
}
