/**
 * Realm chat on Tlon's agents.
 *
 * Realm's chat UI keeps its own shape (paths, fragments, one SQLite row
 * per message part); this module translates that shape to and from what
 * %chat (DMs and clubs) and %channels (a group's chat channels) speak.
 * The wire shapes follow Tlon's web client, as Talon's WireShapes.kt
 * records them.
 *
 * Paths:
 *   /dm/~ship                          %chat DM with ~ship
 *   /club/0v...                        %chat club (group DM)
 *   /spaces/~host/name/chats/<nest>    %channels chat channel <nest> of
 *                                      the group ~host/name
 *
 * Message ids:
 *   a writ (DM or club):  ~author/<undotted @da>, as %chat names it
 *   a channel post:       <undotted @da>, as %channels names it
 * A reaction is kept as a row of its own, as Realm always kept them:
 *   react/<message id>/~author
 */
import { formatUd, formatUv, parseUd, unixToDa } from '@urbit/aura';

import { MessagesRow, PathsRow, PeersRow } from './chat.types';

export type Whom =
  | { kind: 'dm'; ship: string }
  | { kind: 'club'; id: string }
  | { kind: 'channel'; nest: string; group: string };

export const CHAT_PATH_SQL = (col: string) =>
  `(${col} LIKE '/dm/%' OR ${col} LIKE '/club/%' OR ${col} LIKE '/spaces/%/chats/chat/%' OR ${col} LIKE '/spaces/%/chats/heap/%' OR ${col} LIKE '/spaces/%/chats/diary/%')`;

/** The channels Realm shows: chats, galleries (heap) and notebooks (diary). */
export const isShownNest = (nest?: string) =>
  !!nest && /^(chat|heap|diary)\//.test(nest);

/** A path's channel kind, if it is a gallery or notebook. */
export const boardKindOf = (path: string): 'heap' | 'diary' | null => {
  const m = path.match(/\/chats\/(heap|diary)\//);
  return m ? (m[1] as 'heap' | 'diary') : null;
};

export const sig = (ship: string) => (ship.startsWith('~') ? ship : `~${ship}`);

export function whomOfPath(path: string): Whom | null {
  const parts = path.split('/');
  if (parts[1] === 'dm' && parts[2]) return { kind: 'dm', ship: parts[2] };
  if (parts[1] === 'club' && parts[2]) return { kind: 'club', id: parts[2] };
  // /spaces/~host/name/chats/chat/~chost/cname
  if (parts[1] === 'spaces' && parts[4] === 'chats' && parts.length >= 8) {
    return {
      kind: 'channel',
      group: `${parts[2]}/${parts[3]}`,
      nest: parts.slice(5).join('/'),
    };
  }
  return null;
}

export const dmPath = (ship: string) => `/dm/${sig(ship)}`;
export const clubPath = (id: string) => `/club/${id}`;
export const channelPath = (group: string, nest: string) =>
  `/spaces/${group}/chats/${nest}`;

export const undot = (s: string) => s.replace(/\./g, '');
export const dot = (s: string) => {
  const digits = undot(s);
  try {
    return formatUd(parseUd(digits));
  } catch {
    return digits;
  }
};

/** A writ id with its @da dot-grouped, as %chat's pokes want it. */
export const redotWrit = (id: string) => {
  const slash = id.lastIndexOf('/');
  if (slash < 0) return dot(id);
  return `${id.slice(0, slash)}/${dot(id.slice(slash + 1))}`;
};

export const newWritId = (our: string, ms: number) =>
  `${sig(our)}/${formatUd(unixToDa(ms))}`;

export const newClubId = () => {
  const bytes = new Uint8Array(16);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return formatUv(BigInt(`0x${hex}`).toString());
};

/** The id %channels or %chat gives a post, made local. */
export function localId(whom: Whom, sealId: string, author: string) {
  if (whom.kind === 'channel') return undot(sealId);
  if (sealId.includes('/')) return undot(sealId).replace(/^~?/, '~');
  return `${sig(author)}/${undot(sealId)}`;
}

export const reactId = (msgId: string, author: string) =>
  `react/${msgId}/${sig(author)}`;

export function parseReactId(id: string) {
  if (!id.startsWith('react/')) return null;
  const author = id.slice(id.lastIndexOf('/') + 1);
  const msgId = id.slice('react/'.length, id.lastIndexOf('/'));
  return { msgId, author };
}

// ---------------------------------------------------------------
// Emoji: Realm stores emoji-picker-react's "unified" hex, Tlon the
// glyph itself (or, from old clients, a :shortcode:).

export function unifiedToGlyph(unified: string) {
  if (!/^[0-9a-f]+(-[0-9a-f]+)*$/i.test(unified)) return unified;
  try {
    return String.fromCodePoint(
      ...unified.split('-').map((h) => parseInt(h, 16))
    );
  } catch {
    return unified;
  }
}

const SHORTCODES: Record<string, string> = {
  '+1': '1f44d',
  thumbsup: '1f44d',
  '-1': '1f44e',
  heart: '2764-fe0f',
  joy: '1f602',
  laughing: '1f606',
  smile: '1f604',
  fire: '1f525',
  pray: '1f64f',
  eyes: '1f440',
  tada: '1f389',
  rocket: '1f680',
  '100': '1f4af',
  cry: '1f622',
  thinking_face: '1f914',
  clap: '1f44f',
};

export function glyphToUnified(react: string) {
  const code = /^:(.+):$/.exec(react);
  if (code) return SHORTCODES[code[1]] ?? react;
  return Array.from(react)
    .map((c) => (c.codePointAt(0) ?? 0).toString(16))
    .join('-');
}

// ---------------------------------------------------------------
// Story <-> fragments

type Fragment = { [type: string]: any };

const STYLE_KEYS: Record<string, string> = {
  b: 'bold',
  i: 'italics',
  s: 'strike',
  bi: 'bold-italics',
  bs: 'bold-strike',
  is: 'italics-strike',
  bis: 'bold-italics-strike',
};

function styledFragment(text: string, styles: Set<string>): Fragment {
  const key = ['b', 'i', 's'].filter((s) => styles.has(s)).join('');
  return { [STYLE_KEYS[key] ?? 'plain']: text };
}

function inlineText(inline: any): string {
  if (typeof inline === 'string') return inline;
  if (!inline || typeof inline !== 'object') return '';
  if (Array.isArray(inline)) return inline.map(inlineText).join('');
  if ('break' in inline) return '\n';
  if ('ship' in inline) return inline.ship;
  if ('inline-code' in inline) return inline['inline-code'];
  if ('code' in inline) return inline.code;
  if ('tag' in inline) return `#${inline.tag}`;
  if ('link' in inline) return inline.link.content || inline.link.href;
  if ('block' in inline) return inline.block?.text ?? '';
  if ('task' in inline) return inlineText(inline.task?.content);
  for (const k of ['bold', 'italics', 'strike', 'blockquote']) {
    if (k in inline) return inlineText(inline[k]);
  }
  return '';
}

function inlinesToFragments(
  inlines: any[],
  out: Fragment[],
  styles: Set<string> = new Set()
) {
  for (const inline of inlines) {
    if (typeof inline === 'string') {
      if (inline.length) out.push(styledFragment(inline, styles));
      continue;
    }
    if (!inline || typeof inline !== 'object') continue;
    if ('break' in inline) out.push({ break: null });
    else if ('ship' in inline) out.push({ ship: sig(inline.ship) });
    else if ('inline-code' in inline)
      out.push({ 'inline-code': inline['inline-code'] });
    else if ('code' in inline) out.push({ code: inline.code });
    else if ('link' in inline) out.push({ link: inline.link.href });
    else if ('blockquote' in inline)
      out.push({ blockquote: inlineText(inline.blockquote) });
    else if ('tag' in inline)
      out.push(styledFragment(`#${inline.tag}`, styles));
    else if ('bold' in inline || 'italics' in inline || 'strike' in inline) {
      const key =
        'bold' in inline ? 'bold' : 'italics' in inline ? 'italics' : 'strike';
      const next = new Set(styles);
      next.add(key[0]);
      inlinesToFragments(inline[key], out, next);
    } else {
      const text = inlineText(inline);
      if (text) out.push(styledFragment(text, styles));
    }
  }
}

export type CiteRef = { nest?: string; msgTime: string; author?: string };

function citeOf(cite: any): CiteRef | null {
  const chan = cite?.chan;
  if (!chan?.where) return null;
  // where: /msg/<time>, /msg/~author/<time>, or /msg/<post>/<reply>
  const author = /~[a-z-]+/.exec(chan.where)?.[0];
  const numbers = chan.where.match(/[0-9][0-9.]*/g);
  if (!numbers?.length) return null;
  return { nest: chan.nest, msgTime: undot(numbers[0]), author };
}

/** A Tlon story as Realm's fragments, and the post it quotes, if any. */
export function storyToFragments(story: any[]): {
  fragments: Fragment[];
  cite: CiteRef | null;
} {
  const fragments: Fragment[] = [];
  let cite: CiteRef | null = null;
  for (const verse of story ?? []) {
    if (verse?.inline) {
      if (fragments.length && !('break' in fragments[fragments.length - 1])) {
        fragments.push({ break: null });
      }
      inlinesToFragments(verse.inline, fragments);
    } else if (verse?.block) {
      const block = verse.block;
      if (block.image) {
        fragments.push({
          image: block.image.src,
          metadata: {
            width: block.image.width ? String(block.image.width) : undefined,
            height: block.image.height ? String(block.image.height) : undefined,
          },
        });
      } else if (block.cite) {
        cite = cite ?? citeOf(block.cite);
      } else if (block.code) {
        fragments.push({ code: block.code.code });
      } else if (block.header) {
        fragments.push({ bold: inlineText(block.header.content) });
      } else if (block.listing) {
        const items: string[] = [];
        const walk = (l: any) => {
          if (l?.item) items.push(`• ${inlineText(l.item)}`);
          if (l?.list) l.list.items?.forEach(walk);
        };
        walk(block.listing);
        if (items.length) fragments.push({ plain: items.join('\n') });
      } else if (block.link) {
        fragments.push({ link: block.link.url });
      }
    }
  }
  while (fragments.length && 'break' in fragments[fragments.length - 1]) {
    fragments.pop();
  }
  if (fragments.length === 0) fragments.push({ plain: '' });
  return { fragments, cite };
}

const wrapStyles = (text: string, keys: string[]): any =>
  keys.reduceRight<any>((inner, k) => ({ [k]: [inner] }), text);

/** Realm's outgoing fragments as a Tlon story. */
export function fragmentsToStory(
  fragments: { content: Fragment; metadata?: any }[],
  cite?: any
): any[] {
  const story: any[] = [];
  let inline: any[] = [];
  const flush = () => {
    if (inline.length) story.push({ inline });
    inline = [];
  };
  if (cite) story.push({ block: { cite } });
  for (const f of fragments) {
    const [type, value] = Object.entries(f.content)[0] ?? [];
    switch (type) {
      case 'plain':
      case 'markdown':
      case 'status':
        inline.push(String(value));
        break;
      case 'bold':
        inline.push(wrapStyles(value, ['bold']));
        break;
      case 'italics':
        inline.push(wrapStyles(value, ['italics']));
        break;
      case 'strike':
        inline.push(wrapStyles(value, ['strike']));
        break;
      case 'bold-italics':
        inline.push(wrapStyles(value, ['bold', 'italics']));
        break;
      case 'bold-strike':
        inline.push(wrapStyles(value, ['bold', 'strike']));
        break;
      case 'italics-strike':
        inline.push(wrapStyles(value, ['italics', 'strike']));
        break;
      case 'bold-italics-strike':
        inline.push(wrapStyles(value, ['bold', 'italics', 'strike']));
        break;
      case 'blockquote':
        inline.push({ blockquote: [value] });
        break;
      case 'inline-code':
        inline.push({ 'inline-code': value });
        break;
      case 'ship':
        inline.push({ ship: sig(value) });
        break;
      case 'link':
      case 'url':
      case 'ur-link':
        inline.push({ link: { href: value, content: value } });
        break;
      case 'break':
        inline.push({ break: null });
        break;
      case 'tab':
        inline.push('\t');
        break;
      case 'code':
        flush();
        story.push({ block: { code: { code: value, lang: '' } } });
        break;
      case 'image':
        flush();
        story.push({
          block: {
            image: {
              src: value,
              width: Math.round(parseFloat(f.metadata?.width)) || 0,
              height: Math.round(parseFloat(f.metadata?.height)) || 0,
              alt: '',
            },
          },
        });
        break;
      case 'custom':
        inline.push(String(value?.value ?? ''));
        break;
      default:
        if (typeof value === 'string') inline.push(value);
    }
  }
  flush();
  return story;
}

export function essay(
  story: any[],
  author: string,
  sentMs: number,
  kind: '/chat' | '/heap' | '/diary' = '/chat',
  meta: { title?: string; image?: string } | null = null
) {
  return {
    content: story,
    author: sig(author),
    sent: sentMs,
    kind,
    meta:
      kind === '/diary' || meta?.title || meta?.image
        ? {
            title: meta?.title ?? '',
            description: '',
            image: meta?.image ?? '',
            cover: '',
          }
        : null,
    blob: null,
  };
}

/** A gallery item's or note's title and cover: meta now, kind-data on older ships. */
export function boardMetaOf(e: any): { title?: string; image?: string } {
  const kd = e?.['kind-data'];
  const title: string =
    e?.meta?.title ||
    kd?.diary?.title ||
    (typeof kd?.heap === 'string' ? kd.heap : '') ||
    '';
  const image: string = e?.meta?.image || kd?.diary?.image || '';
  return {
    ...(title ? { title } : {}),
    ...(image ? { image } : {}),
  };
}

// ---------------------------------------------------------------
// A post (writ or channel post) as Realm's rows

export const authorOf = (a: any): string =>
  typeof a === 'string' ? a : a?.ship ?? '';

export function messageRows(
  path: string,
  msgId: string,
  essayJson: any,
  replyTo: { path: string; 'msg-id': string } | null,
  edited = false
): MessagesRow[] {
  const { fragments } = storyToFragments(essayJson?.content ?? []);
  const sent = Number(essayJson?.sent) || Date.now();
  const sender = sig(authorOf(essayJson?.author));
  // a note's title and cover ride on its first part
  const board = boardMetaOf(essayJson);
  return fragments.map((frag, i) => {
    const { metadata: partMeta, ...content } = frag;
    const metadata = i === 0 ? { ...(partMeta ?? {}), ...board } : partMeta;
    const [type, data] = Object.entries(content)[0];
    return {
      path,
      'msg-id': msgId,
      'msg-part-id': i,
      'content-type': type,
      'content-data': data === null ? null : String(data),
      'reply-to': replyTo,
      metadata: { ...(metadata ?? {}), ...(edited ? { edited: 'true' } : {}) },
      sender,
      'created-at': sent,
      'updated-at': sent,
      'expires-at': null,
      'received-at': Date.now(),
    } as unknown as MessagesRow;
  });
}

export function reactRow(
  path: string,
  msgId: string,
  author: string,
  react: string,
  at: number
): MessagesRow {
  return {
    path,
    'msg-id': reactId(msgId, author),
    'msg-part-id': 0,
    'content-type': 'react',
    'content-data': glyphToUnified(react),
    'reply-to': { path, 'msg-id': msgId },
    metadata: {},
    sender: sig(author),
    'created-at': at,
    'updated-at': at,
    'expires-at': null,
    'received-at': Date.now(),
  } as unknown as MessagesRow;
}

export function pathRow(
  path: string,
  type: 'dm' | 'group' | 'space',
  metadata: Record<string, string>,
  createdAt: number
): PathsRow {
  return {
    path,
    type,
    metadata: { reactions: 'true', description: '', image: '', ...metadata },
    'peers-get-backlog': true,
    pins: [],
    invites: 'anyone',
    'max-expires-at-duration': null,
    'created-at': createdAt,
    'updated-at': createdAt,
    'received-at': Date.now(),
  } as unknown as PathsRow;
}

export function peerRow(
  path: string,
  ship: string,
  role: 'host' | 'member' | 'admin',
  at: number
): PeersRow {
  return {
    path,
    ship: sig(ship),
    role,
    'created-at': at,
    'updated-at': at,
    'received-at': Date.now(),
  } as unknown as PeersRow;
}
