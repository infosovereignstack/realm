import {
  grub,
  GrubError,
  grubRaw,
  isShip,
  normalizeShip,
  our,
} from '../Grubbery/grub';

/**
 * Lattice's forum. Every board, ours or another ship's, reads as JSON
 * through urb-read. Our own boards take the owner's forms (they answer
 * 303); another ship's take /forum-post-remote, which pokes that ship.
 */

const BASE = '/apps/lattice';

export type Post = {
  id: number;
  url: string;
  title: string;
  author: string;
  created: string;
  active: string;
  link: string | null;
  body: string | null;
  up: number;
  down: number;
  comments: number;
  pinned: boolean;
  tags: string[];
};

export type Comment = {
  id: number;
  parent: number | null;
  author: string;
  created: string;
  body: string;
  up: number;
  down: number;
};

export type BoardPage = {
  kind: 'board';
  ship: string;
  board: string;
  title: string;
  description: string;
  sidebar: string;
  public: boolean;
  own: boolean;
  role: string;
  count: number;
  page: number;
  posts: Post[];
};

export type ThreadPage = {
  kind: 'thread';
  ship: string;
  board: string;
  title: string;
  description: string;
  own: boolean;
  role: string;
  post: Post;
  comments: Comment[];
};

export type BoardRef = { host: string; board: string };

export const refKey = (r: BoardRef) => `${r.host}/${r.board}`;

/** "~2026.12.18..15.49.51..d8d3" to ms. */
export const daMs = (da: string) => {
  const m = /^~(\d+)\.(\d+)\.(\d+)(?:\.\.(\d+)\.(\d+)\.(\d+))?/.exec(da ?? '');
  if (!m) return 0;
  return Date.UTC(
    +m[1],
    +m[2] - 1,
    +m[3],
    +(m[4] ?? 0),
    +(m[5] ?? 0),
    +(m[6] ?? 0)
  );
};

/** "~host/board", "urb://~host/forum/board", "host board" … to a ref. */
export const parseRef = (s: string): BoardRef | null => {
  const t = s
    .trim()
    .replace(/^urb:\/\//, '')
    .replace(/\/forum\//, '/');
  const m = /^(~?[a-z-]+)[\s/]+([a-z][a-z0-9-]*)\/?$/.exec(t);
  if (!m) return null;
  const host = normalizeShip(m[1]);
  if (!isShip(host)) return null;
  return { host, board: m[2] };
};

const read = async <T>(url: string, page?: number): Promise<T> =>
  grub<T>(
    `${BASE}/urb-read?url=${encodeURIComponent(url)}${
      page && page > 1 ? `&page=${page}` : ''
    }`
  );

export const board = (r: BoardRef, page = 1) =>
  read<BoardPage>(`urb://${r.host}/forum/${r.board}`, page);

export const thread = (r: BoardRef, id: number) =>
  read<ThreadPage>(`urb://${r.host}/forum/${r.board}/${id}`);

/** Our boards, from the owner's index page (there's no JSON list). */
export const ourBoards = async (): Promise<
  { board: string; title: string }[]
> => {
  const html = await grub<string>(`${BASE}/forum`);
  if (typeof html !== 'string') return [];
  const out: { board: string; title: string }[] = [];
  const re = /href="\/apps\/lattice\/forum\/([a-z][a-z0-9-]*)">([^<]*)</g;
  let m: RegExpExecArray | null;
  // eslint-disable-next-line no-cond-assign
  while ((m = re.exec(html))) {
    if (m[1] === '_new' || out.some((b) => b.board === m![1])) continue;
    const el = document.createElement('textarea');
    el.innerHTML = m[2];
    out.push({ board: m[1], title: el.value || m[1] });
  }
  return out;
};

const form = async (path: string, fields: Record<string, string>) => {
  const r = await grubRaw(path, { form: fields });
  if (!r.ok) {
    const msg =
      typeof r.data === 'string' && r.data.length < 200 && r.data.trim()
        ? r.data.trim()
        : r.data?.error ?? `The ship answered ${r.status}.`;
    throw new GrubError(msg, r.status);
  }
  return r;
};

const remote = async (r: BoardRef, fields: Record<string, string>) => {
  const res = await form(
    `${BASE}/forum-post-remote?host=${encodeURIComponent(
      r.host
    )}&board=${encodeURIComponent(r.board)}`,
    fields
  );
  if (res.data && res.data.ok === false) {
    throw new Error(res.data.error ?? `${r.host} could not be reached.`);
  }
};

const isOurs = (r: BoardRef) => r.host === our();

// a host takes one action from a ship every ten seconds or more on a board
// (twice as long each time it's pressed): pace our own sends to match
const lastSent = new Map<string, number>();
export const COOLDOWN = 10_000;
export const waitFor = (r: BoardRef) => {
  if (isOurs(r)) return 0;
  const last = lastSent.get(refKey(r)) ?? 0;
  return Math.max(0, last + COOLDOWN - Date.now());
};
const sent = (r: BoardRef) => {
  if (!isOurs(r)) lastSent.set(refKey(r), Date.now());
};

export const createBoard = (
  name: string,
  title: string,
  description: string,
  role: 'poster' | 'reader'
) => form(`${BASE}/forum/_new`, { name, title, description, role });

export const newPost = async (
  r: BoardRef,
  p: { title: string; url: string; body: string; tags: string[] }
) => {
  if (isOurs(r)) {
    const f: Record<string, string> = {
      title: p.title,
      url: p.url,
      body: p.body,
    };
    p.tags.slice(0, 5).forEach((t, i) => {
      f[`t${i + 1}`] = t;
    });
    await form(`${BASE}/forum/${r.board}/submit`, f);
  } else {
    await remote(r, {
      op: 'post',
      title: p.title,
      url: p.url,
      body: p.body,
      tags: p.tags.join(','),
    });
    sent(r);
  }
};

export const comment = async (
  r: BoardRef,
  post: number,
  body: string,
  parent: number | null
) => {
  if (isOurs(r)) {
    await form(`${BASE}/forum/${r.board}/${post}/comment`, {
      body,
      parent: parent === null ? '' : String(parent),
    });
  } else {
    await remote(r, {
      op: 'comment',
      post: String(post),
      body,
      parent: parent === null ? '' : String(parent),
    });
    sent(r);
  }
};

export type VoteDir = 'up' | 'down' | 'none';

export const vote = async (
  r: BoardRef,
  post: number,
  comment: number | null,
  dir: VoteDir
) => {
  if (isOurs(r)) {
    // the owner's form only takes an upvote
    if (dir !== 'up') return;
    await form(`${BASE}/forum/${r.board}/vote`, {
      target: comment === null ? `post-${post}` : `comment-${post}-${comment}`,
    });
  } else {
    const f: Record<string, string> = {
      op: dir === 'up' ? 'upvote' : dir === 'down' ? 'downvote' : 'unvote',
      post: String(post),
    };
    if (comment !== null) f.comment = String(comment);
    await remote(r, f);
    sent(r);
  }
};

export const deletePost = (r: BoardRef, post: number) =>
  form(`${BASE}/forum/${r.board}/${post}/delete`, {});

export const deleteComment = (r: BoardRef, post: number, cid: number) =>
  form(`${BASE}/forum/${r.board}/${post}/delete-comment`, {
    'comment-id': String(cid),
  });

export const pin = (r: BoardRef, post: number, pinned: boolean) =>
  form(`${BASE}/forum/${r.board}/${post}/pin`, {
    pinned: pinned ? 'true' : 'false',
  });

// ── what we follow, and how we voted, kept on this computer ─────────

const FOLLOW = 'realm.forum.following';
const VOTES = 'realm.forum.votes';

export const following = (): BoardRef[] => {
  try {
    const v = JSON.parse(localStorage.getItem(FOLLOW) || '[]');
    return Array.isArray(v)
      ? v.filter((x) => x && isShip(x.host) && x.board)
      : [];
  } catch {
    return [];
  }
};
export const setFollowing = (refs: BoardRef[]) =>
  localStorage.setItem(FOLLOW, JSON.stringify(refs));

const votes = (): Record<string, VoteDir> => {
  try {
    return JSON.parse(localStorage.getItem(VOTES) || '{}');
  } catch {
    return {};
  }
};
export const myVote = (key: string): VoteDir => votes()[key] ?? 'none';
export const rememberVote = (key: string, d: VoteDir) => {
  const v = votes();
  if (d === 'none') delete v[key];
  else v[key] = d;
  localStorage.setItem(VOTES, JSON.stringify(v));
};

/** HN's ranking: points, aged. */
export const hot = (p: Post, now = Date.now()) => {
  const hours = Math.max(0, (now - daMs(p.created)) / 36e5);
  return (p.up - p.down + 1) / Math.pow(hours + 2, 1.8);
};
