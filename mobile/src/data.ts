/**
 * Realm chat on the phone: the same Tlon agents Realm's desktop chat menu
 * uses (%chat for DMs and group DMs, %channels for a group's chat
 * channels, %activity for what's unread), through the native ship bridge.
 */
import { isShipName, shipOf } from './patp';
import {
  type CiteRef,
  type Whom,
  channelPath,
  clubPath,
  dmPath,
  dot,
  essay,
  fragmentsToStory,
  newClubId,
  newWritId,
  redotWrit,
  sig,
  storyToFragments,
  undot,
  whomOfPath,
} from './tlon/tlon';
import { type Ref, refsOf, withoutAnswered } from './refs';
import { poke, pokeTlon, scry } from './ship';

export type Fragment = Record<string, any>;

export type Convo = {
  path: string;
  whom: Whom;
  title: string;
  /** a group's name, for channels */
  subtitle?: string;
  /** the other ship, for DMs */
  peer?: string;
  image?: string;
  members?: string[];
  source: string;
  unread: number;
  /** the oldest unread message, as %activity has it (a Msg id) */
  unreadFrom?: string | null;
  recency: number;
  invited?: boolean;
};

/** A group channel's kind: chat, gallery (heap) or notebook (diary). */
export const channelKind = (c: Convo) =>
  c.whom.kind === 'channel'
    ? (c.whom.nest.split('/')[0] as 'chat' | 'heap' | 'diary')
    : 'chat';

export type Msg = {
  id: string;
  author: string;
  sent: number;
  fragments: Fragment[];
  cite: CiteRef | null;
  /** groups, posts and apps it points to (the post it answers, if any, is first) */
  refs?: Ref[];
  reacts: Record<string, string>;
  replies: number;
  /** a note's paragraphs (Tlon's verses), each its own block */
  paragraphs?: Fragment[][];
  /** a gallery item's or note's title, and a note's cover image */
  title?: string;
  image?: string;
  /** drawn while the ship hasn't confirmed it yet */
  pending?: boolean;
  /** the ship refused it (or didn't answer): why */
  failed?: string;
  /** edited after it was sent */
  edited?: boolean;
  /** for a reply: the post it answers */
  parent?: string;
  /** where the ship files it (its time key), for paging back */
  key?: string;
  /** replies in its thread (comments, on a note or gallery item), oldest first */
  thread?: Msg[];
};

export type Contact = {
  nickname: string;
  avatar: string | null;
  color: string;
  bio?: string;
  status?: string;
  cover?: string | null;
};

let our = '';
export const setOur = (ship: string) => {
  our = sig(ship);
};
export const getOur = () => our;

// ---------------------------------------------------------------
// contacts

/**
 * Everyone's profile, with what we set for them ourselves (a nickname or a
 * picture we gave them in Tlon: %contacts keeps it as their "mod") taking
 * precedence over what they chose, as Tlon shows them.
 */
export async function loadContacts(): Promise<Record<string, Contact>> {
  const value = (f: any) =>
    f && typeof f === 'object' && 'value' in f ? f.value : f ?? null;
  const contactOf = (c: any, mod: any): Contact => {
    const pick = (k: string) => value(mod?.[k]) || value(c?.[k]);
    return {
      nickname: pick('nickname') || '',
      avatar: pick('avatar') || null,
      color: normColor(value(c?.color)),
      bio: value(c?.bio) || '',
      status: value(c?.status) || '',
      cover: value(c?.cover) || null,
    };
  };
  for (const p of ['/v1/directory', '/v1/all', '/v1/book', '/all']) {
    const all = await scry<Record<string, any>>('contacts', p);
    if (!all || typeof all !== 'object' || !Object.keys(all).length) continue;
    const out: Record<string, Contact> = {};
    for (const [ship, entry] of Object.entries<any>(all)) {
      // a book's key may be a contact id (0v…) rather than a ship
      if (ship.startsWith('0v')) continue;
      // /v1/book: [theirs, ours]; /v1/directory: {contact, mod}
      const c = Array.isArray(entry) ? entry[0] : entry?.contact ?? entry;
      const mod = Array.isArray(entry) ? entry[1] : entry?.mod;
      if (!c && !mod) continue;
      out[sig(ship)] = contactOf(c, mod);
    }
    return out;
  }
  return {};
}

function normColor(c: any) {
  if (typeof c !== 'string' || !c) return '#000000';
  const hex = c.replace(/^0x/, '').replace(/\./g, '').replace(/^#/, '');
  return `#${hex.padStart(6, '0').slice(-6)}`;
}

// ---------------------------------------------------------------
// the inbox

const sourceOf = (whom: Whom) =>
  whom.kind === 'dm'
    ? `ship/${sig(whom.ship)}`
    : whom.kind === 'club'
    ? `club/${whom.id}`
    : `channel/${whom.nest}`;

export async function loadInbox(): Promise<Convo[]> {
  const [dms, invited, clubs, groups, activity] = await Promise.all([
    scry<string[]>('chat', '/dm'),
    scry<string[]>('chat', '/dm/invited'),
    scry<Record<string, any>>('chat', '/clubs'),
    lightGroups(),
    scry<Record<string, any>>('activity', '/v4/activity'),
  ]);
  // nothing answered: the ship is out of reach, not empty
  if (dms === null && clubs === null && activity === null)
    throw new Error('unreachable');
  const out: Convo[] = [];
  const add = (c: Omit<Convo, 'source' | 'unread' | 'recency'>) => {
    const source = sourceOf(c.whom);
    const sum = activity?.[source];
    out.push({
      ...c,
      source,
      unread: sum ? Number(sum.count ?? 0) : 0,
      unreadFrom: unreadFromOf(c.whom, sum),
      recency: sum ? Number(sum.recency ?? 0) : 0,
    });
  };
  for (const ship of dms ?? []) {
    add({
      path: dmPath(ship),
      whom: { kind: 'dm', ship: sig(ship) },
      title: sig(ship),
      peer: sig(ship),
    });
  }
  for (const ship of invited ?? []) {
    add({
      path: dmPath(ship),
      whom: { kind: 'dm', ship: sig(ship) },
      title: sig(ship),
      peer: sig(ship),
      invited: true,
    });
  }
  for (const [id, club] of Object.entries<any>(clubs ?? {})) {
    const team: string[] = (club?.team ?? []).map(sig);
    add({
      path: clubPath(id),
      whom: { kind: 'club', id },
      title:
        club?.meta?.title ||
        team.filter((s) => s !== our).join(', ') ||
        'Group chat',
      image: club?.meta?.image || undefined,
      members: team,
    });
  }
  for (const [flag, group] of Object.entries<any>(groups ?? {})) {
    for (const [nest, channel] of Object.entries<any>(group?.channels ?? {})) {
      if (!/^(chat|heap|diary)\//.test(nest)) continue;
      add({
        path: channelPath(flag, nest),
        whom: { kind: 'channel', nest, group: flag },
        title: channel?.meta?.title || nest.split('/')[2],
        subtitle: group?.meta?.title || flag,
        image: group?.meta?.image || undefined,
      });
    }
  }
  // newest first; invitations on top
  out.sort(
    (a, b) => Number(!!b.invited) - Number(!!a.invited) || b.recency - a.recency
  );
  return out;
}

/** A group in the inbox, standing for its chat channels (as on the desktop). */
export type GroupEntry = {
  flag: string;
  title: string;
  image?: string;
  channels: Convo[];
  unread: number;
  recency: number;
};

export type InboxEntry =
  | { kind: 'convo'; convo: Convo }
  | { kind: 'group'; group: GroupEntry };

/** DMs and group DMs as they are; each group's channels folded into one row. */
export function inboxEntries(convos: Convo[]): InboxEntry[] {
  const groups = new Map<string, GroupEntry>();
  const out: InboxEntry[] = [];
  for (const c of convos) {
    if (c.whom.kind !== 'channel') {
      out.push({ kind: 'convo', convo: c });
      continue;
    }
    const flag = c.whom.group;
    let g = groups.get(flag);
    if (!g) {
      g = {
        flag,
        title: c.subtitle || flag,
        image: c.image,
        channels: [],
        unread: 0,
        recency: 0,
      };
      groups.set(flag, g);
      out.push({ kind: 'group', group: g });
    }
    g.channels.push(c);
    g.unread += c.unread;
    g.recency = Math.max(g.recency, c.recency);
  }
  const invited = (e: InboxEntry) => e.kind === 'convo' && !!e.convo.invited;
  const recency = (e: InboxEntry) =>
    e.kind === 'convo' ? e.convo.recency : e.group.recency;
  return out.sort(
    (a, b) => Number(invited(b)) - Number(invited(a)) || recency(b) - recency(a)
  );
}

async function lightGroups() {
  // the light lists leave out every group's members, which is most of the work
  for (const p of ['/v2/light/groups', '/v1/light/groups', '/groups/light']) {
    const g = await scry<Record<string, any>>('groups', p);
    if (g && typeof g === 'object') return g;
  }
  return null;
}

/**
 * Where a conversation's unread messages start: %activity's unread point
 * is the oldest unread message, ~author/time; a channel's posts go by time.
 */
export function unreadFromOf(whom: Whom, sum: any): string | null {
  const id = sum?.unread?.id;
  if (typeof id !== 'string' || !id) return null;
  const local = undot(id);
  return whom.kind === 'channel' ? local.slice(local.lastIndexOf('/') + 1) : local;
}

/** The activity summary per source, for refreshing unread counts. */
export const loadActivity = () =>
  scry<Record<string, any>>('activity', '/v4/activity');

// ---------------------------------------------------------------
// messages

const historyVersion = new Map<string, string>();

/**
 * Every conversation's newest message, by path, in two requests: one per
 * agent. Null when the ship's Tlon is too old for it.
 */
export async function loadHeads(convos: Convo[]): Promise<Map<string, Msg> | null> {
  const first = async (app: string) => {
    for (const v of ['v4', 'v3', 'v2']) {
      const h = await scry<any[]>(app, `/${v}/heads`);
      if (Array.isArray(h)) return h;
    }
    return null;
  };
  const [chat, channels] = await Promise.all([first('chat'), first('channels')]);
  if (!chat && !channels) return null;
  const nests = new Map(
    convos.flatMap((c) => (c.whom.kind === 'channel' ? [[c.whom.nest, c.path] as const] : []))
  );
  const out = new Map<string, Msg>();
  for (const h of [...(chat ?? []), ...(channels ?? [])]) {
    const path =
      typeof h?.whom === 'string'
        ? h.whom.startsWith('0v')
          ? clubPath(h.whom)
          : dmPath(h.whom)
        : nests.get(h?.nest);
    const m = path && h.latest ? toMsg(h.latest) : null;
    if (path && m) out.set(path, m);
  }
  return out;
}

/** One page of a conversation, oldest first, and where the page begins. */
export type Page = {
  msgs: Msg[];
  oldest: string | null;
  full: boolean;
  /** the ship didn't answer */
  failed?: boolean;
};

/** The newest [count] posts of a conversation, oldest first. */
export async function loadHistory(path: string, count = 100): Promise<Msg[]> {
  return (await loadPage(path, `newest/${clampCount(count)}`)).msgs;
}

/** The newest page, with where it begins (to page back from). */
export const loadNewest = (path: string, count = 100) =>
  loadPage(path, `newest/${clampCount(count)}`, clampCount(count));

/** The [count] posts before the one filed at [key]. */
export const loadOlder = (path: string, key: string, count = 60) =>
  loadPage(path, `older/${key}/${clampCount(count)}`, clampCount(count));

const clampCount = (n: number) => Math.max(1, Math.min(Math.round(n), 500));

async function loadPage(path: string, where: string, count = 0): Promise<Page> {
  const empty: Page = { msgs: [], oldest: null, full: false };
  const whom = whomOfPath(path);
  if (!whom) return empty;
  const isChannel = whom.kind === 'channel';
  const app = isChannel ? 'channels' : 'chat';
  const key = isChannel ? 'posts' : 'writs';
  const tail = (v: string) => {
    if (whom.kind === 'dm') return `/${v}/dm/${whom.ship}/writs/${where}/heavy`;
    if (whom.kind === 'club') return `/${v}/club/${whom.id}/writs/${where}/heavy`;
    return `/${v}/${whom.nest}/posts/${where}/post`;
  };
  const known = historyVersion.get(key);
  const versions = known
    ? [known]
    : isChannel
    ? ['v4', 'v3', 'v2', 'v1', 'v5']
    : ['v4', 'v3', 'v2', 'v1'];
  for (const v of versions) {
    const body = await scry<any>(app, tail(v));
    const posts = body?.[key];
    if (!posts || typeof posts !== 'object') continue;
    historyVersion.set(key, v);
    const msgs: Msg[] = [];
    let oldest: string | null = null;
    const entries = Object.entries<any>(posts);
    for (const [k, post] of entries) {
      if (!oldest || keyLess(k, oldest)) oldest = k;
      const m = toMsg(post, k);
      if (m) msgs.push(m);
    }
    msgs.sort((a, b) => a.sent - b.sent);
    return { msgs, oldest, full: count > 0 && entries.length >= count };
  }
  return { ...empty, failed: true };
}

const keyLess = (a: string, b: string) => {
  try {
    return BigInt(undot(a)) < BigInt(undot(b));
  } catch {
    return a < b;
  }
};

/** [older] put before [list], without the ones already there. */
export function mergeOlder(list: Msg[], older: Msg[]) {
  const have = new Set(list.map((m) => m.id));
  return [...older.filter((m) => !have.has(m.id)), ...list];
}

/** A fresh newest page over what we have: newer copies win, older pages stay. */
export function mergeNewest(list: Msg[], fresh: Msg[]) {
  if (!fresh.length) return list;
  const first = fresh[0].sent;
  const ids = new Set(fresh.map((m) => m.id));
  const keep = list.filter(
    (m) => !ids.has(m.id) && (m.sent < first || m.pending || m.failed)
  );
  return [...keep, ...fresh].sort((a, b) => a.sent - b.sent);
}

const refsIn = (story: any) => {
  const r = refsOf(story);
  return r.length ? r : undefined;
};

const authorOf = (a: any): string =>
  sig(typeof a === 'string' ? a : a?.ship ?? '');

export function toMsg(post: any, key?: string): Msg | null {
  const seal = post?.seal;
  const e = post?.essay;
  if (!seal?.id || !e || post.type === 'tombstone') return null;
  const { fragments, cite } = storyToFragments(e.content);
  const reacts: Record<string, string> = {};
  for (const [who, r] of Object.entries<any>(seal.reacts ?? {})) {
    if (typeof r === 'string') reacts[sig(who)] = r;
  }
  // a note's or gallery item's title: meta now, kind-data on older ships
  const kd = e['kind-data'];
  const title: string =
    e.meta?.title || kd?.diary?.title || (typeof kd?.heap === 'string' ? kd.heap : '') || '';
  const image: string = e.meta?.image || kd?.diary?.image || '';
  return {
    id: undot(String(seal.id)),
    author: authorOf(e.author),
    sent: Number(e.sent ?? 0),
    fragments,
    cite,
    refs: refsIn(e.content),
    reacts,
    replies:
      Object.keys(seal.replies ?? {}).length ||
      Number(seal.meta?.replyCount ?? 0),
    title: title || undefined,
    image: image || undefined,
    paragraphs:
      e.kind === '/diary' || kd?.diary
        ? (e.content ?? []).map((v: any) => storyToFragments([v]).fragments)
        : undefined,
    edited: !!(post.revision && post.revision !== '0'),
    key,
    thread: threadOf(seal.replies, undot(String(seal.id))),
  };
}

/** A post's replies, as messages, oldest first. */
function threadOf(replies: any, parent: string): Msg[] | undefined {
  if (!replies || typeof replies !== 'object' || Array.isArray(replies))
    return undefined;
  const out: Msg[] = [];
  for (const r of Object.values<any>(replies)) {
    const m = toReply(r, parent);
    if (m) out.push(m);
  }
  return out.sort((a, b) => a.sent - b.sent);
}

/** One reply ({seal, memo} or {seal, reply-essay}), or null for a deleted one. */
export function toReply(r: any, parent: string): Msg | null {
  const seal = r?.seal;
  const memo = r?.memo ?? r?.['reply-essay'];
  if (!seal?.id || !memo || r.type === 'tombstone') return null;
  const { fragments, cite } = storyToFragments(memo.content);
  const reacts: Record<string, string> = {};
  for (const [who, x] of Object.entries<any>(seal.reacts ?? {})) {
    if (typeof x === 'string') reacts[sig(who)] = x;
  }
  return {
    id: undot(String(seal.id)),
    author: authorOf(memo.author),
    sent: Number(memo.sent ?? 0),
    fragments,
    cite,
    refs: refsIn(memo.content),
    reacts,
    replies: 0,
    edited: !!(r.revision && r.revision !== '0'),
    parent,
  };
}

/** A live event from %chat /v4 or %channels /v4, as a message for [path]. */
export function eventFor(
  app: string,
  data: any
): {
  path: string;
  msg?: Msg;
  deleted?: string;
  /** a reply in a thread: added (msg) or deleted */
  reply?: { parent: string; msg?: Msg; deleted?: string; meta?: any };
} | null {
  if (app === 'chat') {
    const { whom: raw, id, response } = data ?? {};
    if (typeof raw !== 'string' || typeof id !== 'string' || !response)
      return null;
    const path = raw.startsWith('0v') ? clubPath(raw) : dmPath(raw);
    if (response.add?.essay) {
      const msg = toMsg({
        seal: { id, reacts: {}, replies: {} },
        essay: response.add.essay,
      });
      return msg ? { path, msg } : null;
    }
    if ('del' in response) return { path, deleted: undot(id) };
    const r = response.reply;
    if (r?.id && r.delta) {
      const parent = undot(id);
      const rid = undot(String(r.id));
      const add = r.delta.add;
      if (add) {
        const msg = toReply({ seal: { id: r.id, reacts: {} }, ...add }, parent);
        return { path, reply: { parent, msg: msg ?? undefined, meta: r.meta } };
      }
      if ('del' in r.delta)
        return { path, reply: { parent, deleted: rid, meta: r.meta } };
    }
    return { path };
  }
  if (app === 'channels') {
    const nest: string | undefined = data?.nest;
    const response = data?.response;
    if (!/^(chat|heap|diary)\//.test(nest ?? '') || !response) return null;
    const wrap = response.post;
    if (!wrap?.id) return { path: `nest:${nest}` };
    const rr = wrap['r-post']?.reply;
    if (rr?.id && rr['r-reply'] && 'set' in rr['r-reply']) {
      const parent = undot(String(wrap.id));
      const set = rr['r-reply'].set;
      const msg = set ? toReply(set, parent) : null;
      return {
        path: `nest:${nest}`,
        reply: msg
          ? { parent, msg, meta: rr.meta }
          : { parent, deleted: undot(String(rr.id)), meta: rr.meta },
      };
    }
    const set = wrap['r-post']?.set;
    if (set === null || set?.type === 'tombstone')
      return { path: `nest:${nest}`, deleted: undot(String(wrap.id)) };
    if (set) {
      const msg = toMsg(set);
      return msg ? { path: `nest:${nest}`, msg } : null;
    }
    return { path: `nest:${nest}` };
  }
  return null;
}

// ---------------------------------------------------------------
// sending

/** An uploaded file, sent the way the desktop does: images as images, the rest as links. */
export type Attachment = {
  url: string;
  image: boolean;
  width?: number;
  height?: number;
};

export async function send(
  convo: Convo,
  text: string,
  replyTo?: Msg,
  attachments: Attachment[] = []
) {
  const whom = convo.whom;
  const fragments: { content: Record<string, string>; metadata?: any }[] =
    attachments.map((a): { content: Record<string, string>; metadata?: any } =>
      a.image
        ? {
            content: { image: a.url },
            metadata: {
              width: String(a.width ?? 0),
              height: String(a.height ?? 0),
            },
          }
        : { content: { link: a.url } }
    );
  // a file link and the text after it: a line apart, not run together
  if (text && attachments.length && !attachments[attachments.length - 1].image)
    fragments.push({ content: { break: '' } });
  if (text) fragments.push(...linesToFragments(text));
  let cite: any;
  if (replyTo) {
    if (whom.kind === 'channel') {
      cite = { chan: { nest: whom.nest, where: `/msg/${dotted(replyTo.id)}` } };
    } else {
      const nest = whom.kind === 'dm' ? `chat/${whom.ship}` : `chat/${whom.id}`;
      cite = { chan: { nest, where: `/msg/${redotWrit(replyTo.id)}` } };
    }
  }
  const story = fragmentsToStory(fragments as any, cite);
  const sent = Date.now();
  const post = essay(story, our, sent);
  if (whom.kind === 'dm') {
    // a DM someone opened with us waits for our yes; replying is one
    if (convo.invited)
      await poke('chat', 'chat-dm-rsvp', { ship: whom.ship, ok: true }).catch(
        () => undefined
      );
    const id = newWritId(our, sent);
    await pokeTlon('chat', 'chat-dm-action', {
      ship: whom.ship,
      diff: { id, delta: { add: { essay: post, time: null } } },
    });
  } else if (whom.kind === 'club') {
    const id = newWritId(our, sent);
    await pokeTlon('chat', 'chat-club-action', {
      id: whom.id,
      diff: {
        uid: '0v4',
        delta: { writ: { id, delta: { add: { essay: post, time: null } } } },
      },
    });
  } else {
    await pokeTlon('channels', 'channel-action', {
      channel: { nest: whom.nest, action: { post: { add: post } } },
    });
  }
  return { author: our, sent, fragments: storyToFragments(story).fragments };
}

const dotted = (id: string) => redotWrit(id);

export async function react(convo: Convo, msg: Msg, emoji: string | null) {
  const whom = convo.whom;
  if (whom.kind === 'channel') {
    const post = emoji
      ? { 'add-react': { id: dotted(msg.id), ship: our, react: emoji } }
      : { 'del-react': { id: dotted(msg.id), ship: our } };
    return pokeTlon('channels', 'channel-action', {
      channel: { nest: whom.nest, action: { post } },
    });
  }
  const delta = emoji
    ? { 'add-react': { author: our, react: emoji } }
    : { 'del-react': our };
  if (whom.kind === 'dm') {
    return pokeTlon('chat', 'chat-dm-action', {
      ship: whom.ship,
      diff: { id: redotWrit(msg.id), delta },
    });
  }
  return pokeTlon('chat', 'chat-club-action', {
    id: whom.id,
    diff: { uid: '0v4', delta: { writ: { id: redotWrit(msg.id), delta } } },
  });
}

export async function acceptDm(convo: Convo, ok: boolean) {
  if (convo.whom.kind !== 'dm') return;
  await poke('chat', 'chat-dm-rsvp', { ship: convo.whom.ship, ok });
}

/** Tells Tlon's %activity a conversation has been read (on every device). */
export async function markRead(convo: Convo) {
  const w = convo.whom;
  const source =
    w.kind === 'dm'
      ? { dm: { ship: w.ship } }
      : w.kind === 'club'
      ? { dm: { club: w.id } }
      : { channel: { nest: w.nest, group: w.group } };
  await poke('activity', 'activity-action', {
    // deep: its threads too, which Realm has no unread marks of their own for
    read: { source, action: { all: { time: null, deep: true } } },
  }).catch(() => undefined);
}

/** Marks every channel of a group read, with their threads. */
export async function markGroupRead(flag: string) {
  await poke('activity', 'activity-action', {
    read: { source: { group: flag }, action: { all: { time: null, deep: true } } },
  });
}

/**
 * How a group notifies: as the ship's default, every message, only
 * mentions and replies to us, or never (its unread counts stay).
 */
export type GroupVolume = 'default' | 'all' | 'replies' | 'mute';

// the event types every %activity since v8 knows (reactions follow their post's setting)
const MENTIONS = ['post-mention', 'reply-mention', 'dm-post-mention', 'dm-reply-mention'];
const POSTS = ['post', 'dm-post', 'dm-invite', 'flag-post'];
const REPLIES = ['reply', 'dm-reply', 'flag-reply'];
const GROUP_EVENTS = ['group-ask', 'group-join', 'group-kick', 'group-role', 'group-invite'];

function volumeMap(level: Exclude<GroupVolume, 'default'>) {
  const v = (unreads: boolean, notify: boolean) => ({ unreads, notify });
  const m: Record<string, { unreads: boolean; notify: boolean }> = {};
  for (const t of MENTIONS) m[t] = v(true, level !== 'mute');
  for (const t of POSTS) m[t] = v(true, level === 'all');
  for (const t of REPLIES) m[t] = v(true, level !== 'mute');
  // someone asking in, or an invite: worth a notification unless muted
  for (const t of GROUP_EVENTS) m[t] = v(false, level !== 'mute' && (t === 'group-ask' || t === 'group-invite'));
  return m;
}

export async function groupVolume(flag: string): Promise<GroupVolume> {
  const all = await scry<Record<string, Record<string, { notify?: boolean }>>>('activity', '/v4/volume-settings');
  const m = all?.[`group/${flag}`];
  if (!m) return 'default';
  if (m.post?.notify) return 'all';
  if (m.reply?.notify || m['post-mention']?.notify) return 'replies';
  return 'mute';
}

export async function setGroupVolume(flag: string, level: GroupVolume) {
  await poke('activity', 'activity-action', {
    adjust: { source: { group: flag }, volume: level === 'default' ? null : volumeMap(level) },
  });
}

// ---------------------------------------------------------------
// deleting and editing

/** Deletes one of our messages (a group's admins may delete others' too). */
export async function deleteMsg(convo: Convo, msg: Msg) {
  const whom = convo.whom;
  if (whom.kind === 'dm') {
    return pokeTlon('chat', 'chat-dm-action', {
      ship: whom.ship,
      diff: { id: redotWrit(msg.id), delta: { del: null } },
    });
  }
  if (whom.kind === 'club') {
    return pokeTlon('chat', 'chat-club-action', {
      id: whom.id,
      diff: {
        uid: '0v4',
        delta: { writ: { id: redotWrit(msg.id), delta: { del: null } } },
      },
    });
  }
  return pokeTlon('channels', 'channel-action', {
    channel: { nest: whom.nest, action: { post: { del: dot(msg.id) } } },
  });
}

/** Tlon edits posts in a group's channels; DMs and group DMs can't be edited. */
export const canEdit = (convo: Convo, msg: Msg) =>
  convo.whom.kind === 'channel' &&
  msg.author === our &&
  !msg.pending &&
  !msg.failed &&
  !msg.fragments.some((f) => 'image' in f);

/** Replaces the text of one of our channel posts, keeping what it quotes. */
export async function editMsg(
  convo: Convo,
  msg: Msg,
  text: string,
  opts?: { title?: string; image?: string }
) {
  const whom = convo.whom;
  if (whom.kind !== 'channel') throw new Error('Tlon doesn’t edit DMs');
  const cite = msg.cite
    ? {
        chan: {
          nest: msg.cite.nest ?? whom.nest,
          where: `/msg/${msg.cite.author ? `${msg.cite.author}/` : ''}${dot(
            msg.cite.msgTime
          )}`,
        },
      }
    : undefined;
  const kind = `/${channelKind(convo)}`;
  const story =
    kind === '/diary'
      ? paragraphs(text)
      : [
          // the groups and posts it shared stay
          ...(withoutAnswered(msg.refs) ?? []).map((r) => ({ block: { cite: r.cite } })),
          ...fragmentsToStory(linesToFragments(text) as any, cite),
        ];
  const title = opts?.title ?? msg.title;
  const image = opts?.image ?? msg.image;
  const post = {
    ...essay(story, our, msg.sent),
    kind,
    meta: kind === '/diary' || title || image ? boardMeta(title, image) : null,
  };
  await pokeTlon('channels', 'channel-action', {
    channel: {
      nest: whom.nest,
      action: { post: { edit: { id: dot(msg.id), essay: post } } },
    },
  });
  return storyToFragments(story).fragments;
}

/** Text with line breaks and its web addresses as links, as Tlon keeps it. */
function linesToFragments(text: string) {
  const out: { content: Record<string, string> }[] = [];
  text.split('\n').forEach((line, i) => {
    if (i) out.push({ content: { break: '' } });
    for (const part of splitLinks(line)) {
      if (part.link) out.push({ content: { link: part.link } });
      else if (part.text) out.push(...mentionsIn(part.text));
    }
  });
  return out;
}

/** Text as it will be sent (mentions, links, line breaks), for drawing it while it's on its way. */
export function draftFragments(text: string): Msg['fragments'] {
  return linesToFragments(text).map((f) => f.content) as Msg['fragments'];
}

/** ~them in text becomes a mention: any real ship name (galaxy to comet), and always ships we know. */
const knownShips = new Set<string>();
export const knowShips = (ships: Iterable<string>) => {
  for (const s of ships) knownShips.add(sig(s));
};

function mentionsIn(text: string) {
  const out: { content: Record<string, string> }[] = [];
  let last = 0;
  for (const m of text.matchAll(/~[a-z]{3}(?:-?[a-z]{3})*(?:--[a-z]{3}(?:-[a-z]{3})*)?/g)) {
    const at = m.index ?? 0;
    const before = at ? text[at - 1] : ' ';
    if (!(knownShips.has(m[0]) || isShipName(m[0])) || /[\w~]/.test(before)) continue;
    if (at > last) out.push({ content: { plain: text.slice(last, at) } });
    out.push({ content: { ship: m[0] } });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ content: { plain: text.slice(last) } });
  return out;
}

const URL_RE = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'’]/g;

/** A line as text and the web addresses in it. */
export function splitLinks(line: string): { text?: string; link?: string }[] {
  const out: { text?: string; link?: string }[] = [];
  let last = 0;
  for (const m of line.matchAll(URL_RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: line.slice(last, at) });
    out.push({ link: m[0] });
    last = at + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last) });
  return out;
}

/** Each paragraph its own verse, as Tlon's notebook editor writes them. */
const paragraphs = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((p) => fragmentsToStory(linesToFragments(p) as any));

const boardMeta = (title?: string, image?: string) => ({
  title: title ?? '',
  description: '',
  image: image ?? '',
  cover: '',
});

// ---------------------------------------------------------------
// galleries and notebooks

/** Adds an image, a link or some text to a gallery. */
export async function addToGallery(
  convo: Convo,
  item: { image?: Attachment; link?: string; text?: string }
) {
  const whom = convo.whom;
  if (whom.kind !== 'channel') return;
  const fragments: { content: Record<string, string>; metadata?: any }[] = [];
  if (item.image)
    fragments.push({
      content: { image: item.image.url },
      metadata: {
        width: String(item.image.width ?? 0),
        height: String(item.image.height ?? 0),
      },
    });
  if (item.link) fragments.push({ content: { link: item.link } });
  if (item.text) fragments.push(...linesToFragments(item.text));
  const story = fragmentsToStory(fragments as any);
  const post = { ...essay(story, our, Date.now()), kind: '/heap', meta: null };
  await pokeTlon('channels', 'channel-action', {
    channel: { nest: whom.nest, action: { post: { add: post } } },
  });
}

/** Publishes a note: a title, an optional cover image, and its text. */
export async function addNote(
  convo: Convo,
  note: { title: string; body: string; cover?: string }
) {
  const whom = convo.whom;
  if (whom.kind !== 'channel') return;
  const story = paragraphs(note.body);
  const post = {
    ...essay(story, our, Date.now()),
    kind: '/diary',
    meta: boardMeta(note.title, note.cover),
  };
  await pokeTlon('channels', 'channel-action', {
    channel: { nest: whom.nest, action: { post: { add: post } } },
  });
}

// ---------------------------------------------------------------
// new conversations

/** A DM with [ship] as a conversation, before there's anything in it. */
export function dmConvo(ship: string): Convo {
  const s = sig(ship);
  return {
    path: dmPath(s),
    whom: { kind: 'dm', ship: s },
    title: s,
    peer: s,
    source: sourceOf({ kind: 'dm', ship: s }),
    unread: 0,
    recency: Date.now(),
  };
}

/** Starts a group DM with [ships], as the desktop's new-chat button does. */
export async function createClub(ships: string[], title = ''): Promise<Convo> {
  const hive = Array.from(new Set(ships.map(sig))).filter((s) => s !== our);
  const id = newClubId();
  await poke('chat', 'chat-club-create', { id, hive });
  if (title)
    await pokeTlon('chat', 'chat-club-action', {
      id,
      diff: {
        uid: '0v4',
        delta: { meta: { title, description: '', image: '', cover: '' } },
      },
    }).catch(() => undefined);
  const whom: Whom = { kind: 'club', id };
  return {
    path: clubPath(id),
    whom,
    title: title || hive.join(', '),
    members: [our, ...hive],
    source: sourceOf(whom),
    unread: 0,
    recency: Date.now(),
  };
}

/** A ship name someone typed, made proper (~sampel-palnet), or null. */
export function shipName(s: string): string | null {
  return shipOf(s);
}

// ---------------------------------------------------------------
// threads (and comments on notes and gallery items)

/** Replies to [parent]. One JSON for both of Tlon's mark versions: each takes the keys it knows. */
export async function sendReply(convo: Convo, parent: Msg, text: string) {
  const whom = convo.whom;
  const sent = Date.now();
  const story = fragmentsToStory(linesToFragments(text) as any);
  const memo = { content: story, author: our, sent };
  if (whom.kind === 'channel') {
    await pokeTlon('channels', 'channel-action', {
      channel: {
        nest: whom.nest,
        action: {
          post: {
            reply: { id: dot(parent.id), action: { add: { ...memo, blob: null } } },
          },
        },
      },
    });
  } else {
    const reply = {
      id: newWritId(our, sent),
      meta: null,
      delta: {
        add: { memo, 'reply-essay': { ...memo, blob: null }, time: null },
      },
    };
    if (whom.kind === 'dm')
      await pokeTlon('chat', 'chat-dm-action', {
        ship: whom.ship,
        diff: { id: redotWrit(parent.id), delta: { reply } },
      });
    else
      await pokeTlon('chat', 'chat-club-action', {
        id: whom.id,
        diff: {
          uid: '0v4',
          delta: { writ: { id: redotWrit(parent.id), delta: { reply } } },
        },
      });
  }
  return { author: our, sent, fragments: storyToFragments(story).fragments };
}

export async function deleteReply(convo: Convo, parent: Msg, reply: Msg) {
  const whom = convo.whom;
  if (whom.kind === 'channel')
    return pokeTlon('channels', 'channel-action', {
      channel: {
        nest: whom.nest,
        action: { post: { reply: { id: dot(parent.id), action: { del: dot(reply.id) } } } },
      },
    });
  const r = { id: redotWrit(reply.id), meta: null, delta: { del: null } };
  if (whom.kind === 'dm')
    return pokeTlon('chat', 'chat-dm-action', {
      ship: whom.ship,
      diff: { id: redotWrit(parent.id), delta: { reply: r } },
    });
  return pokeTlon('chat', 'chat-club-action', {
    id: whom.id,
    diff: { uid: '0v4', delta: { writ: { id: redotWrit(parent.id), delta: { reply: r } } } },
  });
}

// ---------------------------------------------------------------
// profiles

export type ProfileEdit = {
  nickname?: string;
  bio?: string;
  status?: string;
  avatar?: string | null;
  cover?: string | null;
  color?: string;
};

/** Changes our own profile (%contacts), as Tlon's profile editor does. */
export async function setProfile(p: ProfileEdit) {
  const self: Record<string, any> = {};
  const text = (v: string) => (v ? { type: 'text', value: v } : null);
  const look = (v: string | null) => (v ? { type: 'look', value: v } : null);
  if (p.nickname !== undefined) self.nickname = text(p.nickname);
  if (p.bio !== undefined) self.bio = text(p.bio);
  if (p.status !== undefined) self.status = text(p.status);
  if (p.avatar !== undefined) self.avatar = look(p.avatar);
  if (p.cover !== undefined) self.cover = look(p.cover);
  if (p.color !== undefined) self.color = { type: 'tint', value: tint(p.color) };
  await poke('contacts', 'contact-action-1', { self });
}

/** #4e9efd as %contacts has a tint: @ux without its 0x, dotted (4e.9efd). */
function tint(hex: string) {
  const n = parseInt(hex.replace(/^#/, ''), 16) || 0;
  let h = n.toString(16);
  const groups: string[] = [];
  while (h.length > 4) {
    groups.unshift(h.slice(-4));
    h = h.slice(0, -4);
  }
  groups.unshift(h);
  return groups.join('.');
}

// ---------------------------------------------------------------
// groups: invitations, joining, leaving

export type GroupInvite = {
  flag: string;
  title: string;
  image?: string;
  from: string;
  /** joining now (Tlon's own progress), or failed */
  progress?: string;
};

/** Invitations to groups we're not in, from %groups' foreigns. */
export async function loadInvites(): Promise<GroupInvite[]> {
  for (const p of ['/v2/foreigns', '/v1/foreigns']) {
    const all = await scry<Record<string, any>>('groups', p);
    if (!all || typeof all !== 'object') continue;
    const out: GroupInvite[] = [];
    for (const [flag, f] of Object.entries<any>(all)) {
      const invites: any[] = Array.isArray(f?.invites) ? f.invites : [];
      const valid = invites.filter((i) => i && i.valid !== false);
      const progress = typeof f?.progress === 'string' ? f.progress : undefined;
      if (!valid.length || progress === 'done') continue;
      const meta = f?.preview?.meta ?? valid[0]?.preview?.meta ?? {};
      out.push({
        flag,
        title: meta.title || flag,
        image: meta.image || undefined,
        from: sig(String(valid[0].from ?? valid[0].ship ?? flag.split('/')[0])),
        progress,
      });
    }
    return out;
  }
  return [];
}

export const joinGroup = (flag: string) =>
  poke('groups', 'group-join', { flag, 'join-all': true });

export const declineInvite = (flag: string) =>
  poke('groups', 'invite-decline', flag);

/** Asks a private group's admins to let us in. */
export const askToJoin = (flag: string) => poke('groups', 'group-knock', flag);

export const leaveGroup = (flag: string) => poke('groups', 'group-leave', flag);

/** A group's members, for mentions. */
export async function loadMembers(flag: string): Promise<string[]> {
  for (const p of [`/v2/groups/${flag}`, `/v1/groups/${flag}`, `/groups/${flag}`]) {
    const g = await scry<any>('groups', p);
    const seats = g?.seats ?? g?.fleet;
    if (seats && typeof seats === 'object') return Object.keys(seats).map(sig);
  }
  return [];
}
