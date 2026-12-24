import type { Contact, Convo, Msg } from './data';
import { type FeedMark, Ship, feedMark } from './ship';

/**
 * What Realm last saw, kept on the phone so it opens with the inbox and
 * recent messages drawn at once, while the ship is asked again.
 * In files (ShipPlugin's cacheRead/cacheWrite): localStorage can be lost
 * when Android stops Realm.
 */
type Inbox = {
  convos: Convo[];
  previews: Record<string, string>;
  contacts: Record<string, Contact>;
  /** how far in what the service hears this goes (ship.ts), and when the ship was last asked for all of it */
  mark?: FeedMark;
  fullAt?: number;
};

const inboxKey = (ship: string) => `inbox-${ship}`;
const msgsKey = (ship: string) => `msgs-${ship}`;
/** conversations whose messages are kept, most recently opened first */
const KEEP_CHATS = 25;
const KEEP_MSGS = 60;

async function read<T>(key: string): Promise<T | null> {
  try {
    const { value } = await Ship.cacheRead({ key });
    return value ? (JSON.parse(value) as T) : null;
  } catch {
    return null;
  }
}

const write = (key: string, value: unknown) =>
  Ship.cacheWrite({ key, value: value === null ? null : JSON.stringify(value) }).catch(
    () => undefined
  );

export async function cachedInbox(ship: string): Promise<Inbox | null> {
  const v = await read<Inbox>(inboxKey(ship));
  return v && Array.isArray(v.convos) ? v : null;
}

let inboxTimer: any = null;
export function saveInbox(ship: string, inbox: Inbox) {
  clearTimeout(inboxTimer);
  inboxTimer = setTimeout(() => {
    // the people we talk to, not everyone %contacts knows
    const wanted = new Set<string>([ship]);
    for (const c of inbox.convos) {
      if (c.peer) wanted.add(c.peer);
      c.members?.forEach((m) => wanted.add(m));
    }
    const contacts: Record<string, Contact> = {};
    for (const s of wanted) if (inbox.contacts[s]) contacts[s] = inbox.contacts[s];
    // a few events back: the messages are written a little after this
    const { since, n } = feedMark();
    write(inboxKey(ship), { ...inbox, contacts, mark: { since, n: Math.max(0, n - 50) } });
  }, 1000);
}

type Chats = { order: string[]; msgs: Record<string, Msg[]>; fresh?: string[] };

/** the messages part, read once and kept in memory */
let chats: Chats | null = null;
let chatsOf = '';

async function loadChats(ship: string): Promise<Chats> {
  if (chats && chatsOf === ship) return chats;
  const v = await read<Chats>(msgsKey(ship));
  chats = v && Array.isArray(v.order) ? v : { order: [], msgs: {} };
  chatsOf = ship;
  return chats;
}

export const cachedMsgs = async (ship: string, path: string): Promise<Msg[]> =>
  (await loadChats(ship)).msgs[path] ?? [];

/** Read the cache now, so the first chat opened draws without waiting for the file. */
export const warmCache = (ship: string) => loadChats(ship).then(() => undefined);

/** The cached messages, if the cache is read already (null: not yet, or none). */
export function cachedMsgsNow(ship: string, path: string): Msg[] | null {
  if (!chats || chatsOf !== ship) return null;
  return chats.msgs[path] ?? null;
}

/**
 * Chats whose cached messages came from the ship this session and have had
 * every live message added since: they open without asking the ship for
 * everything again. If events were missed (ship.ts's catchUp), none are.
 */
const fresh = new Set<string>();
export const isFresh = (path: string) => fresh.has(path);
export const markFresh = (path: string) => fresh.add(path);
/** Nothing was missed since the last page: its chats are as good as they were. */
export async function keepFresh(ship: string) {
  for (const p of (await loadChats(ship)).fresh ?? []) fresh.add(p);
}
const withFresh = (all: Chats): Chats => ({ ...all, fresh: [...fresh].filter((p) => all.msgs[p]) });
export const markStale = (path?: string) => (path ? fresh.delete(path) : fresh.clear());

let liveTimer: any = null;
function writeSoon(ship: string) {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => {
    if (chats && chatsOf === ship) write(msgsKey(ship), withFresh(chats));
  }, 2000);
}

/**
 * A message for a chat that isn't open: kept with its cached messages, so
 * the chat opens with it drawn (the notification's message among them).
 */
export async function addCachedMsg(ship: string, path: string, msg: Msg) {
  const all = await loadChats(ship);
  const list = all.msgs[path] ?? [];
  if (list.some((m) => m.id === msg.id)) {
    all.msgs[path] = list.map((m) => (m.id === msg.id ? { ...msg, thread: undefined } : m));
  } else {
    const { thread: _t, ...m } = msg;
    all.msgs[path] = [...list, m].sort((a, b) => a.sent - b.sent).slice(-KEEP_MSGS);
    if (!all.order.includes(path)) {
      all.order = [...all.order, path];
      for (const p of all.order.slice(KEEP_CHATS)) delete all.msgs[p];
      all.order = all.order.slice(0, KEEP_CHATS);
    }
  }
  writeSoon(ship);
}

/** A chat's newest messages, fetched in the background (kept with any newer ones already here). */
export async function putCachedMsgs(ship: string, path: string, list: Msg[]) {
  const all = await loadChats(ship);
  const got = new Set(list.map((m) => m.id));
  const newest = list.length ? list[list.length - 1].sent : 0;
  const later = (all.msgs[path] ?? []).filter((m) => !got.has(m.id) && m.sent > newest);
  all.msgs[path] = [...list.map(({ thread: _t, ...m }) => m), ...later].slice(-KEEP_MSGS);
  all.order = [path, ...all.order.filter((p) => p !== path)];
  for (const p of all.order.slice(KEEP_CHATS)) delete all.msgs[p];
  all.order = all.order.slice(0, KEEP_CHATS);
  writeSoon(ship);
}

/** A message deleted in a chat that isn't open. */
export async function dropCachedMsg(ship: string, path: string, id: string) {
  const all = await loadChats(ship);
  if (!all.msgs[path]) return;
  all.msgs[path] = all.msgs[path].filter((m) => m.id !== id);
  writeSoon(ship);
}

let msgsTimer: any = null;
export function saveMsgs(ship: string, path: string, list: Msg[]) {
  clearTimeout(msgsTimer);
  msgsTimer = setTimeout(async () => {
    const all = await loadChats(ship);
    const keep = list
      .filter((m) => !m.pending && !m.failed)
      .slice(-KEEP_MSGS)
      .map(({ thread: _t, ...m }) => m);
    all.order = [path, ...all.order.filter((p) => p !== path)];
    all.msgs[path] = keep;
    for (const p of all.order.slice(KEEP_CHATS)) delete all.msgs[p];
    all.order = all.order.slice(0, KEEP_CHATS);
    write(msgsKey(ship), withFresh(all));
  }, 800);
}

export function forget(ship: string) {
  chats = null;
  fresh.clear();
  write(inboxKey(ship), null);
  write(msgsKey(ship), null);
}
