/**
 * The ship this page is served from: pokes, scries and subscriptions over
 * Eyre, with the browser's own login cookie.
 */
const tilde = (s: string) => (s.startsWith('~') ? s : `~${s}`);
let our = '';
export const getOur = () => our;

type Watch = { app: string; path: string; fn: (json: any) => void };
const watches = new Set<Watch>();
/** by the id each was asked with, on the channel open now */
let asked = new Map<number, Watch>();
let pokes = new Map<number, (ok: boolean, why?: string) => void>();
let id = 0;
let channel = '';
let events: EventSource | null = null;
let heard = 0;
let acked = 0;
let leaving = false;

let onLost: (lost: boolean) => void = () => undefined;
/** Called when the ship stops answering, and when it's back. */
export const setOnLost = (fn: typeof onLost) => (onLost = fn);

const login = () => {
  location.href = `/~/login?redirect=${encodeURIComponent('/apps/discovery/' + location.hash)}`;
};

async function put(actions: any[]) {
  if (heard > acked) {
    acked = heard;
    actions = [...actions, { id: ++id, action: 'ack', 'event-id': acked }];
  }
  const res = await fetch(channel, {
    method: 'PUT',
    credentials: 'include',
    // still sent if the page is closing
    keepalive: leaving,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(actions),
  });
  if (res.status === 401 || res.status === 403) login();
  if (!res.ok) throw new Error(`the ship said ${res.status}`);
}

const subscribe = (w: Watch) => {
  const n = ++id;
  asked.set(n, w);
  return { id: n, action: 'subscribe', ship: our.slice(1), app: w.app, path: w.path };
};

let opening: Promise<void> | null = null;
/** A channel and its events, made once and remade if the ship forgets it. */
function open(): Promise<void> {
  if (events && events.readyState !== EventSource.CLOSED) return Promise.resolve();
  return (opening ??= (async () => {
    events?.close();
    pokes.forEach((done) => done(false, 'the connection was lost'));
    pokes = new Map();
    asked = new Map();
    heard = acked = 0;
    const rnd = crypto.getRandomValues(new Uint8Array(4)).join('');
    channel = `/~/channel/discovery-${Date.now()}-${rnd}`;
    // a channel exists once something is asked on it
    await put([
      { id: ++id, action: 'poke', ship: our.slice(1), app: 'hood', mark: 'helm-hi', json: 'Discovery is open' },
      ...[...watches].map(subscribe),
    ]);
    const es = new EventSource(channel, { withCredentials: true });
    events = es;
    es.onopen = () => onLost(false);
    es.onmessage = (e) => {
      heard = Math.max(heard, Number(e.lastEventId) || 0);
      if (heard - acked > 20) put([]).catch(() => undefined);
      let m: any;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.response === 'poke') {
        pokes.get(m.id)?.('ok' in m, m.err);
        pokes.delete(m.id);
      } else if (m.response === 'diff') asked.get(m.id)?.fn(m.json);
      else if (m.response === 'quit') {
        const w = asked.get(m.id);
        asked.delete(m.id);
        if (w && watches.has(w)) setTimeout(() => watches.has(w) && put([subscribe(w)]).catch(() => undefined), 1500);
      }
    };
    es.onerror = () => {
      if (leaving) return;
      onLost(true);
      // the browser tries again by itself, unless the ship refused
      if (es.readyState === EventSource.CLOSED && events === es) retry();
    };
  })().finally(() => (opening = null)));
}

let retrying: ReturnType<typeof setTimeout> | undefined;
function retry() {
  clearTimeout(retrying);
  retrying = setTimeout(() => open().catch(retry), 3000);
}

export async function connect(): Promise<string> {
  const res = await fetch('/~/name', { credentials: 'include' });
  const who = (await res.text()).trim();
  // a comet's name is long; a visitor that isn't logged in gets one too
  if (!res.ok || !/^~?[a-z-]+$/.test(who)) throw new Error('no ship here');
  our = tilde(who);
  const host = await fetch('/~/host', { credentials: 'include' }).then((r) => (r.ok ? r.text() : who)).catch(() => who);
  if (tilde(host.trim()) !== our) login();
  await open();
  return our;
}

/** A fresh channel, for when the old one has gone quiet. */
export async function reconnect() {
  events?.close();
  events = null;
  await open();
}

export async function poke(app: string, mark: string, json: unknown): Promise<void> {
  if (!leaving) await open();
  const n = ++id;
  const answered = new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      pokes.delete(n);
      reject(new Error('no answer'));
    }, 30_000);
    pokes.set(n, (ok, why) => {
      clearTimeout(t);
      if (ok) resolve();
      else reject(new Error((why ?? 'refused').split('\n')[0]));
    });
  });
  answered.catch(() => undefined);
  await put([{ id: n, action: 'poke', ship: our.slice(1), app, mark, json }]);
  return answered;
}

export async function scry<T>(app: string, path: string): Promise<T | null> {
  try {
    const res = await fetch(`/~/scry/${app}${path}.json`, { credentials: 'include' });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export function watch(app: string, path: string, fn: (json: any) => void) {
  const w = { app, path, fn };
  watches.add(w);
  open()
    .then(() => {
      if (![...asked.values()].includes(w)) return put([subscribe(w)]);
    })
    .catch(() => undefined);
}

// Closing: whatever is said last still goes out (the store says goodbye in
// its own pagehide). The ship drops the silent channel by itself.
window.addEventListener('pagehide', () => (leaving = true), { capture: true });
// back from the browser's page cache: start over
window.addEventListener('pageshow', (e) => e.persisted && location.reload());
