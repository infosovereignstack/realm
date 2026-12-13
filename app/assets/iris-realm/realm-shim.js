// Realm's additions to the Iris Wallet extension's background worker.
// scripts/build-iris.sh copies this into assets/iris/realm-shim.js and makes
// the worker import it before Iris itself.
//
// Electron implements only part of the Chrome extension API. Iris also needs
// chrome.windows, for its approval windows; Realm's main process makes those
// (src/main/helpers/iris.ts). The worker can't reach the main process
// itself, so it asks realm-bridge.html, a hidden extension page that can.
// tabs.update goes there too when the tab is one of those windows.
//
// Why not an Electron service-worker preload: Electron skips those when an
// event wakes a sleeping worker, and Iris then fails at startup. Why not a
// custom URL scheme: Electron's service workers can't fetch one.
(() => {
  const c = globalThis.chrome;
  if (!c || c.windows) return;

  // Answers come back as { ok } or { error }; anything else means the
  // bridge page wasn't there to answer (it is still loading).
  const call = async (channel, arg) => {
    for (let tries = 0; ; tries++) {
      let r;
      try {
        r = await c.runtime.sendMessage({ __realmBridge: { channel, arg: arg ?? null } });
      } catch (e) {
        r = undefined;
      }
      if (r && 'error' in r) throw new Error(r.error);
      if (r && 'ok' in r) return r.ok;
      if (tries >= 20) throw new Error('Realm bridge is not answering');
      await new Promise((ok) => setTimeout(ok, 250));
    }
  };

  const event = () => {
    const ls = new Set();
    return {
      addListener: (f) => ls.add(f),
      removeListener: (f) => ls.delete(f),
      hasListener: (f) => ls.has(f),
      hasListeners: () => ls.size > 0,
      _fire: (...a) => ls.forEach((f) => f(...a)),
    };
  };

  // Iris listens for its approval window closing. While any is open, ask
  // the main process which ones have closed.
  const onRemoved = event();
  let open = 0;
  let poll = null;
  const watch = () => {
    if (poll) return;
    poll = setInterval(async () => {
      try {
        const ids = await call('windows.removed');
        (ids || []).forEach((id) => {
          open = Math.max(0, open - 1);
          onRemoved._fire(id);
        });
        if (!open) {
          clearInterval(poll);
          poll = null;
        }
      } catch (e) {
        // the main process is quitting
      }
    }, 1000);
  };

  c.windows = {
    WINDOW_ID_NONE: -1,
    WINDOW_ID_CURRENT: -2,
    onRemoved,
    onCreated: event(),
    onFocusChanged: event(),
    create: async (opts) => {
      const w = await call('windows.create', opts || {});
      open += 1;
      watch();
      return w;
    },
    get: (id) => call('windows.get', id),
    update: (id, info) => call('windows.update', { id, info }),
    remove: (id) => call('windows.remove', id),
    getCurrent: () => call('windows.current'),
    getLastFocused: () => call('windows.current'),
    getAll: () => call('windows.all'),
  };

  const tabs = c.tabs || (c.tabs = {});
  const origUpdate = tabs.update;
  tabs.update = async (tabId, props) => {
    const r = await call('tabs.update', { tabId, props });
    if (r && r.notOurs && origUpdate) return origUpdate.call(tabs, tabId, props);
    return r;
  };
})();
