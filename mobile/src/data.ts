/**
 * Realm chat on the phone: the same Tlon agents Realm's desktop chat menu
 * uses (%chat for DMs and group DMs, %channels for a group's chat
 * channels, %activity for what's unread), through the native ship bridge.
 */
import {
  type CiteRef,
  type Whom,
  channelPath,
  clubPath,
  dmPath,
  essay,
  fragmentsToStory,
  newWritId,
  redotWrit,
  sig,
  storyToFragments,
  undot,
  whomOfPath,
} from './tlon/tlon';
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
  recency: number;
  invited?: boolean;
};

export type Msg = {
  id: string;
  author: string;
  sent: number;
  fragments: Fragment[];
  cite: CiteRef | null;
  reacts: Record<string, string>;
  replies: number;
  pending?: boolean;
};

export type Contact = {
  nickname: string;
  avatar: string | null;
  color: string;
};

let our = '';
export const setOur = (ship: string) => {
  our = sig(ship);
};
export const getOur = () => our;

// ---------------------------------------------------------------
// contacts

export async function loadContacts(): Promise<Record<string, Contact>> {
  const value = (f: any) =>
    f && typeof f === 'object' && 'value' in f ? f.value : f ?? null;
  for (const p of ['/v1/all', '/v1/book', '/all']) {
    const all = await scry<Record<string, any>>('contacts', p);
    if (!all || typeof all !== 'object' || !Object.keys(all).length) continue;
    const out: Record<string, Contact> = {};
    for (const [ship, entry] of Object.entries<any>(all)) {
      const c = Array.isArray(entry) ? entry[0] : entry?.contact ?? entry;
      if (!c) continue;
      out[sig(ship)] = {
        nickname: value(c.nickname) ?? '',
        avatar: value(c.avatar) || null,
        color: normColor(value(c.color)),
      };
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
  const out: Convo[] = [];
  const add = (c: Omit<Convo, 'source' | 'unread' | 'recency'>) => {
    const source = sourceOf(c.whom);
    const sum = activity?.[source];
    out.push({
      ...c,
      source,
      unread: sum ? Number(sum.count ?? 0) : 0,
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
      if (!nest.startsWith('chat/')) continue;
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

/** The activity summary per source, for refreshing unread counts. */
export const loadActivity = () =>
  scry<Record<string, any>>('activity', '/v4/activity');

// ---------------------------------------------------------------
// messages

const historyVersion = new Map<string, string>();

/** The newest [count] posts of a conversation, oldest first. */
export async function loadHistory(path: string, count = 100): Promise<Msg[]> {
  const whom = whomOfPath(path);
  if (!whom) return [];
  const isChannel = whom.kind === 'channel';
  const app = isChannel ? 'channels' : 'chat';
  const key = isChannel ? 'posts' : 'writs';
  const where = 'newest';
  const tail = (v: string) => {
    if (whom.kind === 'dm')
      return `/${v}/dm/${whom.ship}/writs/${where}/${count}/heavy`;
    if (whom.kind === 'club')
      return `/${v}/club/${whom.id}/writs/${where}/${count}/heavy`;
    return `/${v}/${whom.nest}/posts/${where}/${count}/post`;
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
    for (const post of Object.values<any>(posts)) {
      const m = toMsg(post);
      if (m) msgs.push(m);
    }
    msgs.sort((a, b) => a.sent - b.sent);
    return msgs;
  }
  return [];
}

const authorOf = (a: any): string =>
  sig(typeof a === 'string' ? a : a?.ship ?? '');

export function toMsg(post: any): Msg | null {
  const seal = post?.seal;
  const e = post?.essay;
  if (!seal?.id || !e || post.type === 'tombstone') return null;
  const { fragments, cite } = storyToFragments(e.content);
  const reacts: Record<string, string> = {};
  for (const [who, r] of Object.entries<any>(seal.reacts ?? {})) {
    if (typeof r === 'string') reacts[sig(who)] = r;
  }
  return {
    id: undot(String(seal.id)),
    author: authorOf(e.author),
    sent: Number(e.sent ?? 0),
    fragments,
    cite,
    reacts,
    replies:
      Object.keys(seal.replies ?? {}).length ||
      Number(seal.meta?.replyCount ?? 0),
  };
}

/** A live event from %chat /v4 or %channels /v4, as a message for [path]. */
export function eventFor(
  app: string,
  data: any
): { path: string; msg?: Msg; deleted?: string } | null {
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
    return { path };
  }
  if (app === 'channels') {
    const nest: string | undefined = data?.nest;
    const response = data?.response;
    if (!nest?.startsWith('chat/') || !response) return null;
    const wrap = response.post;
    if (!wrap?.id) return { path: `nest:${nest}` };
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
  if (text) fragments.push({ content: { plain: text } });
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
    read: { source, action: { all: { time: null, deep: false } } },
  }).catch(() => undefined);
}
