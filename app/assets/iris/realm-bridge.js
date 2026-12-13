// Runs in realm-bridge.html, which Realm loads in a hidden window with
// bridge-preload.js. Passes the worker's requests (see realm-shim.js) to
// Realm's main process and sends back the answer.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const req = msg && msg.__realmBridge;
  if (!req || sender.id !== chrome.runtime.id) return undefined;
  window.realmBridge
    .invoke(req.channel, req.arg)
    .then(sendResponse, (e) => sendResponse({ error: String((e && e.message) || e) }));
  return true; // answering later
});
