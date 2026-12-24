import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/** The native bridge (android/.../ShipPlugin.java). */
interface ShipPlugin {
  session(): Promise<{
    loggedIn: boolean;
    ship: string | null;
    url: string | null;
    status: string;
    launchChat: string | null;
    launchCall: string | null;
    launchAnswer: boolean;
    launchUpdate: boolean;
    launchMail?: string | null;
  }>;
  login(o: { url: string; code: string }): Promise<{ ship: string }>;
  logout(): Promise<void>;
  scry(o: { app: string; path: string }): Promise<{ json: string | null }>;
  poke(o: { app: string; mark: string; json: string }): Promise<void>;
  subscribe(o: { app: string; path: string }): Promise<void>;
  unsubscribe(o: { app: string; path: string }): Promise<void>;
  setOpenChat(o: { chat: string | null }): Promise<void>;
  /** what the service heard since the page last looked (Feed.java), from the phone itself */
  missed(o: { since: number; n: number }): Promise<{
    since: number;
    n: number;
    whole: boolean;
    facts: { app: string; path: string; json: string }[];
    activity: Record<string, any>;
  }>;
  notificationState(): Promise<NotificationState>;
  allowNotifications(): Promise<NotificationState>;
  allowBackground(): Promise<NotificationState>;
  addListener(
    event: 'fact',
    fn: (e: { app: string; path: string; json: string; n?: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    event: 'status',
    fn: (e: { status: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    event: 'open',
    fn: (e: { chat: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    event: 'appearance',
    fn: (e: { dark: boolean }) => void
  ): Promise<PluginListenerHandle>;
  appearance(): Promise<{ dark: boolean }>;
  addListener(
    event: 'call',
    fn: (e: { id: string; answer: boolean }) => void
  ): Promise<PluginListenerHandle>;
  upload(o: {
    data: string;
    contentType: string;
    ext: string;
  }): Promise<{ url: string }>;
  /** party lines (rooms.ts): Galène's client from the ship, the call server's status, its websocket */
  trunkProtocol(): Promise<{ js: string }>;
  sfuStatus(o: { location: string }): Promise<{ json: string }>;
  wsOpen(o: { id: string; url: string }): Promise<void>;
  wsSend(o: { id: string; text: string }): Promise<void>;
  wsClose(o: { id: string; code?: number; reason?: string }): Promise<void>;
  addListener(
    event: 'ws',
    fn: (e: { id: string; type: string; data?: string; code?: number; reason?: string; message?: string }) => void
  ): Promise<PluginListenerHandle>;
  /** the quick-start cache, in files (cache.ts) */
  cacheRead(o: { key: string }): Promise<{ value?: string }>;
  cacheWrite(o: { key: string; value: string | null }): Promise<void>;
  /** a file another app shared (Shared.java), uploaded to the ship's storage */
  uploadShared(o: { id: string }): Promise<{ url: string }>;
  addListener(event: 'share', fn: (e: SharedItems) => void): Promise<PluginListenerHandle>;
  takeCall(o: {
    id: string;
  }): Promise<{
    id?: string;
    from?: string;
    offer?: string | null;
    at?: number;
  }>;
  callHandled(o: { id: string }): Promise<void>;
  inCall(o: {
    peer: string | null;
    id?: string;
    out?: boolean;
    active?: boolean;
    why?: string;
  }): Promise<void>;
  setSpeaker(o: { on: boolean }): Promise<void>;
  /** the sound of a call we placed ringing at the other end (Calls.java) */
  dialTone(o: { on: boolean }): Promise<void>;
  /** someone came into the room we're in, or left it */
  chime(o: { joined: boolean }): Promise<void>;
  addListener(
    event: 'callAction',
    fn: (e: { id: string; action: 'decline' | 'hangup' }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    event: 'callAudio',
    fn: (e: { route: string; bluetooth: boolean }) => void
  ): Promise<PluginListenerHandle>;
  // updates (Updater.java)
  updateInfo(o: { check?: boolean }): Promise<UpdateInfo>;
  setAutoUpdate(o: { on: boolean }): Promise<void>;
  installUpdate(): Promise<UpdateInfo>;
  addListener(
    event: 'update',
    fn: (e: UpdateInfo) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    event: 'openUpdate',
    fn: () => void
  ): Promise<PluginListenerHandle>;
  // the ship's own apps, shown over the page below its header (AppView.java)
  openApp(o: {
    path: string;
    top: number;
    bottom: number;
    dark: boolean;
  }): Promise<void>;
  closeApp(): Promise<void>;
  appBack(): Promise<{ went: boolean }>;
  reloadApp(): Promise<void>;
  showApp(o: { visible: boolean }): Promise<void>;
  // Grubbery's apps: Mail, Calendar, Forum (Grubbery.java)
  http(o: {
    method?: string;
    path: string;
    body?: string;
    bodyBase64?: string;
    contentType?: string;
    accept?: string;
  }): Promise<{ status: number; text: string; contentType?: string; location?: string }>;
  keepOpen(o: { id: string; path: string }): Promise<void>;
  keepClose(o: { id: string }): Promise<void>;
  addListener(
    event: 'keep',
    fn: (e: { id: string; event: string; data: string }) => void
  ): Promise<PluginListenerHandle>;
  saveFile(o: { path: string; name: string; mime: string }): Promise<{
    status: number;
    uri?: string;
    error?: string;
  }>;
  openFile(o: { uri: string; mime: string }): Promise<void>;
  addListener(
    event: 'openMail',
    fn: (e: { thread: string }) => void
  ): Promise<PluginListenerHandle>;
  // the phone, for complaints
  deviceInfo(): Promise<{ manufacturer: string; model: string; android: string }>;
  // "Unable to reach ship" (ShipService.java)
  reachSettings(): Promise<ReachSettings>;
  setReachSettings(o: ReachSettings): Promise<void>;
  addListener(
    event: 'appProgress',
    fn: (e: { percent: number }) => void
  ): Promise<PluginListenerHandle>;
  /** Bluetooth for calls (Android 12+), asked once */
  callPermissions(): Promise<{ bluetooth: boolean }>;
  // Realm OS (RealmOS.java): Realm built into the phone as its home screen
  realmOS(): Promise<{ on: boolean }>;
  phoneApps(): Promise<{ apps: PhoneApp[] }>;
  openPhoneApp(o: { pkg: string; activity: string }): Promise<void>;
  /** the Home button, pressed while Realm is the home screen */
  addListener(event: 'home', fn: () => void): Promise<PluginListenerHandle>;
}

/** One of the phone's own apps, on Realm OS. */
export type PhoneApp = {
  pkg: string;
  activity: string;
  label: string;
  /** a PNG data URL */
  icon: string | null;
};

export type UpdateInfo = {
  current: string;
  latest: string | null;
  notes: string | null;
  state: 'idle' | 'checking' | 'downloading' | 'installing' | 'failed';
  percent: number;
  error: string | null;
  auto?: boolean;
  checkError?: string;
};

export type ReachSettings = {
  on: boolean;
  /** how long out of touch before the notification */
  minutes: number;
  /** ring an alarm with it */
  alarm: boolean;
};

export type NotificationState = {
  allowed: boolean;
  unrestricted: boolean;
  manufacturer: string;
};

/** What another app shared to Realm. */
export type SharedFile = {
  id: string;
  name: string;
  type: string;
  size: number;
  width?: number;
  height?: number;
  /** a small picture, for images */
  preview?: string;
  error?: string;
};
export type SharedItems = { text: string; files: SharedFile[] };

export const Ship = registerPlugin<ShipPlugin>('Ship');

export async function scry<T = any>(
  app: string,
  path: string
): Promise<T | null> {
  try {
    const { json } = await Ship.scry({ app, path });
    return json ? (JSON.parse(json) as T) : null;
  } catch {
    return null;
  }
}

export function poke(app: string, mark: string, json: unknown) {
  return Ship.poke({ app, mark, json: JSON.stringify(json) });
}

/**
 * Pokes with the newest version of a Tlon mark the ship takes. Tlon added
 * the -2 marks in March 2026; a ship whose Tlon is older refuses them, and
 * takes the same JSON (for what Realm sends) as -1. A refusal (nack) changes
 * nothing on the ship, so trying again can't send twice; a timeout isn't
 * retried. What works is kept for next time.
 */
export async function pokeTlon(app: string, base: string, json: unknown) {
  const key = `realm-mark:${base}`;
  const known = localStorage.getItem(key);
  const order = known
    ? [known, ...TLON_VERSIONS.filter((v) => v !== known)]
    : TLON_VERSIONS;
  let refused: unknown = null;
  for (const v of order) {
    try {
      await poke(app, base + v, json);
      if (v !== known) localStorage.setItem(key, v);
      return;
    } catch (e: any) {
      if (e?.code !== 'nack') throw e;
      refused ??= e;
    }
  }
  throw refused;
}
const TLON_VERSIONS = ['-2', '-1'];

type FactFn = (json: any) => void;
const handlers = new Map<string, Set<FactFn>>();
let listening = false;

function deliver(app: string, path: string, text: string) {
  const set = handlers.get(`${app} ${path}`);
  if (!set) return;
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    return;
  }
  set.forEach((f) => f(json));
}

/**
 * How far this page has followed what the service hears from the ship:
 * [since] names an unbroken stretch of listening, [n] the last event in it.
 * Kept with the cached inbox, so the next page picks up from there.
 */
export type FeedMark = { since: number; n: number };
let mark: FeedMark = { since: 0, n: 0 };
export const feedMark = (): FeedMark => mark;
export const setFeedMark = (m: FeedMark) => {
  mark = m;
};

/**
 * Hands on what came while no page was listening. No requests to the ship.
 * [whole]: that's all there was, so what we show is up to date. Else some
 * was missed for good, and the ship has to be asked; [now] is where that
 * asking starts from.
 */
export async function catchUp(): Promise<{ whole: boolean; now: FeedMark }> {
  try {
    const r = await Ship.missed(mark);
    for (const f of r.facts) deliver(f.app, f.path, f.json);
    if (Object.keys(r.activity).length)
      deliver('activity', '/v4', JSON.stringify({ activity: r.activity }));
    const now = { since: r.since, n: Math.max(r.n, mark.n) };
    if (r.whole) mark = now;
    return { whole: r.whole, now };
  } catch {
    return { whole: false, now: { since: 0, n: 0 } };
  }
}

/** Listens to a subscription on our ship; returns a function to stop. */
export function watch(app: string, path: string, fn: FactFn): () => void {
  const key = `${app} ${path}`;
  if (!listening) {
    listening = true;
    Ship.addListener('fact', (e) => {
      deliver(e.app, e.path, e.json);
      if (e.n && e.n > mark.n) mark = { ...mark, n: e.n };
    });
  }
  let set = handlers.get(key);
  if (!set) {
    set = new Set();
    handlers.set(key, set);
    Ship.subscribe({ app, path }).catch(() => undefined);
  }
  set.add(fn);
  return () => {
    set!.delete(fn);
  };
}

/** The first thing a subscription says, then no more of it. Null after [ms] without an answer. */
export function once(app: string, path: string, ms: number): Promise<any> {
  return new Promise((resolve) => {
    const done = (v: any) => {
      clearTimeout(t);
      stop();
      handlers.delete(`${app} ${path}`);
      Ship.unsubscribe({ app, path }).catch(() => undefined);
      resolve(v);
    };
    const t = setTimeout(() => done(null), ms);
    const stop = watch(app, path, done);
  });
}
