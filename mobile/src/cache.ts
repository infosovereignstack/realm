import type { Contact, Convo, Msg } from './data';
import { Ship } from './ship';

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
    write(inboxKey(ship), { ...inbox, contacts });
  }, 1000);
}

type Chats = { order: string[]; msgs: Record<string, Msg[]> };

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
    write(msgsKey(ship), all);
  }, 800);
}

export function forget(ship: string) {
  chats = null;
  write(inboxKey(ship), null);
  write(msgsKey(ship), null);
}
