import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Contact } from '../data';
import { Avatar, Icon, longPress, nameOf } from '../components';
import * as lt from './lattice';
import type { BoardPage, BoardRef, Comment, Post, ThreadPage } from './lattice';
import { ago, our } from './grub';
import { Bar, Notice, Overlay, Sheet, useBack } from './ui';

type Sort = 'hot' | 'new' | 'top' | 'active';
type Node = Comment & { kids: Node[] };

const tree = (cs: Comment[]) => {
  const byId = new Map<number, Node>();
  cs.forEach((c) => byId.set(c.id, { ...c, kids: [] }));
  const roots: Node[] = [];
  byId.forEach((n) => {
    const p = n.parent === null ? undefined : byId.get(n.parent);
    if (p) p.kids.push(n);
    else roots.push(n);
  });
  const order = (ns: Node[]) => {
    ns.sort((a, b) => b.up - b.down - (a.up - a.down) || lt.daMs(a.created) - lt.daMs(b.created));
    ns.forEach((n) => order(n.kids));
  };
  order(roots);
  return roots;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Forum on Lattice: boards, then a board's posts, then a thread. */
export function Forum({ contacts, onExit }: { contacts: Record<string, Contact>; onExit: () => void }) {
  const [mine, setMine] = useState<{ board: string; title: string }[] | null>(null);
  const [follows, setFollows] = useState<BoardRef[]>(lt.following());
  const [ref, setRef] = useState<BoardRef | null>(null);
  const [post, setPost] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [newBoard, setNewBoard] = useState(false);
  const [follow, setFollow] = useState(false);
  const [unfollow, setUnfollow] = useState<BoardRef | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadMine = useCallback(async () => {
    try {
      setMine(await lt.ourBoards());
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? 'Your boards could not be loaded.');
      setMine((m) => m ?? []);
    }
  }, []);
  useEffect(() => {
    loadMine();
  }, []);

  useBack(!!ref && post === null, () => setRef(null));
  useBack(!!ref && post !== null, () => setPost(null));

  if (ref && post !== null) {
    return (
      <ThreadView
        r={ref}
        id={post}
        contacts={contacts}
        onBack={() => setPost(null)}
        onGone={() => {
          setPost(null);
          setNotice('Post deleted.');
        }}
      />
    );
  }
  if (ref) {
    return (
      <BoardView
        r={ref}
        contacts={contacts}
        followed={follows.some((f) => lt.refKey(f) === lt.refKey(ref))}
        onBack={() => setRef(null)}
        onOpen={setPost}
        onUnfollow={() => {
          const next = follows.filter((f) => lt.refKey(f) !== lt.refKey(ref));
          lt.setFollowing(next);
          setFollows(next);
          setRef(null);
        }}
      />
    );
  }

  return (
    <div className="screen window">
      <Bar title="Forum" onBack={onExit}>
        <button className="icon-btn" aria-label="Add a board" onClick={() => setAdding(true)}>
          <Icon name="plus" size={22} />
        </button>
      </Bar>
      <Notice text={notice} onClose={() => setNotice(null)} />
      <div className="list">
        {error && <div className="g-error">{error}</div>}
        <div className="app-letter">My Boards</div>
        {mine === null && (
          <div className="empty">
            <span className="spinner dark" />
          </div>
        )}
        {mine && !mine.length && (
          <button className="row g-hint" onClick={() => setNewBoard(true)}>
            You have no boards yet. Make one.
          </button>
        )}
        {mine?.map((b) => (
          <button key={b.board} className="row g-box" onClick={() => setRef({ host: our(), board: b.board })}>
            <span className="g-board-glyph">
              <Icon name="thread" size={18} />
            </span>
            <div className="row-main">
              <div className="row-title">{b.title}</div>
              <div className="row-sub">
                {our()}/{b.board}
              </div>
            </div>
            <Icon name="chevron" size={18} />
          </button>
        ))}
        <div className="app-letter">Following</div>
        {!follows.length && (
          <button className="row g-hint" onClick={() => setFollow(true)}>
            Follow a board on another ship, like ~sampel-palnet/general.
          </button>
        )}
        {follows.map((f) => (
          <button key={lt.refKey(f)} className="row g-box" onClick={() => setRef(f)} {...longPress(() => setUnfollow(f))}>
            <Avatar ship={f.host} contact={contacts[f.host]} size={32} radius={8} />
            <div className="row-main">
              <div className="row-title">{f.board}</div>
              <div className="row-sub">{nameOf(f.host, contacts)}</div>
            </div>
            <Icon name="chevron" size={18} />
          </button>
        ))}
      </div>
      {adding && (
        <Sheet onClose={() => setAdding(false)}>
          <button
            className="sheet-item"
            onClick={() => {
              setAdding(false);
              setNewBoard(true);
            }}
          >
            <Icon name="plus" size={20} /> New Board on Your Ship
          </button>
          <button
            className="sheet-item"
            onClick={() => {
              setAdding(false);
              setFollow(true);
            }}
          >
            <Icon name="link" size={20} /> Follow a Board
          </button>
        </Sheet>
      )}
      {unfollow && (
        <Sheet onClose={() => setUnfollow(null)}>
          <div className="sheet-note">
            {unfollow.host}/{unfollow.board}
          </div>
          <button
            className="sheet-item danger"
            onClick={() => {
              const next = follows.filter((f) => lt.refKey(f) !== lt.refKey(unfollow));
              lt.setFollowing(next);
              setFollows(next);
              setUnfollow(null);
            }}
          >
            <Icon name="close" size={20} /> Unfollow
          </button>
        </Sheet>
      )}
      {newBoard && (
        <NewBoardForm
          onClose={() => setNewBoard(false)}
          onMade={(board) => {
            setNewBoard(false);
            loadMine();
            setRef({ host: our(), board });
          }}
        />
      )}
      {follow && (
        <FollowSheet
          onClose={() => setFollow(false)}
          onFollow={(r) => {
            const next = follows.some((f) => lt.refKey(f) === lt.refKey(r)) ? follows : [...follows, r];
            lt.setFollowing(next);
            setFollows(next);
            setFollow(false);
            setRef(r);
          }}
        />
      )}
    </div>
  );
}

// ── a board ─────────────────────────────────────────────────────────

function BoardView({
  r,
  contacts,
  followed,
  onBack,
  onOpen,
  onUnfollow,
}: {
  r: BoardRef;
  contacts: Record<string, Contact>;
  followed: boolean;
  onBack: () => void;
  onOpen: (id: number) => void;
  onUnfollow: () => void;
}) {
  const [b, setB] = useState<BoardPage | null>(null);
  const [more, setMore] = useState<Post[]>([]);
  const [pageNo, setPageNo] = useState(1);
  const [sort, setSort] = useState<Sort>('hot');
  const [tag, setTag] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [menu, setMenu] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    try {
      const pg = await lt.board(r);
      setB(pg);
      setMore([]);
      setPageNo(1);
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? 'The board could not be loaded.');
    }
  }, [r.host, r.board]);
  useEffect(() => {
    setB(null);
    load();
  }, [load]);

  const posts = useMemo(() => {
    const all = [...(b?.posts ?? []), ...more].filter((p) => !tag || p.tags.includes(tag));
    const now = Date.now();
    const key = (p: Post) =>
      sort === 'new' ? lt.daMs(p.created) : sort === 'top' ? p.up - p.down : sort === 'active' ? lt.daMs(p.active || p.created) : lt.hot(p, now);
    return all.sort((x, y) => Number(y.pinned) - Number(x.pinned) || key(y) - key(x));
  }, [b, more, sort, tag]);

  const tags = useMemo(() => {
    const c = new Map<string, number>();
    [...(b?.posts ?? []), ...more].forEach((p) => p.tags.forEach((t) => c.set(t, (c.get(t) ?? 0) + 1)));
    return [...c.entries()].sort((x, y) => y[1] - x[1]).map(([t]) => t);
  }, [b, more]);

  const shownCount = (b?.posts.length ?? 0) + more.length;
  const canPost = !!b && (b.own || b.role !== 'reader' || b.public);

  return (
    <div className="screen window">
      <Bar title={b?.title || r.board} sub={`${r.host}/${r.board}${b ? ` · ${b.count} post${b.count === 1 ? '' : 's'}` : ''}`} onBack={onBack}>
        {followed && (
          <button className="icon-btn" aria-label="More" onClick={() => setMenu(true)}>
            <Icon name="down" size={20} />
          </button>
        )}
        {canPost && (
          <button className="icon-btn" aria-label="New post" onClick={() => setWriting(true)}>
            <Icon name="edit" size={21} />
          </button>
        )}
      </Bar>
      <Notice text={notice} onClose={() => setNotice(null)} />
      <div className="list">
        {error && <div className="g-error">{error}</div>}
        {b?.description && <div className="g-desc">{b.description}</div>}
        <div className="segmented g-seg">
          {(['hot', 'new', 'top', 'active'] as Sort[]).map((s) => (
            <button key={s} className={sort === s ? 'on' : ''} onClick={() => setSort(s)}>
              {s[0].toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
        {tags.length > 0 && (
          <div className="g-tags scroll">
            {tags.map((t) => (
              <button key={t} className={`g-tag${tag === t ? ' on' : ''}`} onClick={() => setTag(tag === t ? null : t)}>
                {t}
              </button>
            ))}
          </div>
        )}
        {!b && !error && (
          <div className="empty">
            <span className="spinner dark" />
          </div>
        )}
        {b && !posts.length && <div className="empty">{tag ? `No posts tagged ${tag}` : 'No posts yet'}</div>}
        {posts.map((p) => (
          <div key={p.id} className="g-post">
            <VoteControl
              r={r}
              post={p.id}
              comment={null}
              up={p.up}
              down={p.down}
              own={r.host === our()}
              onDone={(msg) => {
                if (msg) setNotice(msg);
                else setTimeout(load, 1500);
              }}
            />
            <button className="g-post-main" onClick={() => onOpen(p.id)}>
              <div className="g-post-title">
                {p.pinned && <span className="g-pin">Pinned</span>}
                {p.title}
                {p.link && <span className="g-domain"> ({domain(p.link)})</span>}
              </div>
              <div className="g-post-meta">
                {p.tags.map((t) => (
                  <span key={t} className="g-tag small">
                    {t}
                  </span>
                ))}
                <span>
                  {nameOf(p.author, contacts)} · {ago(lt.daMs(p.created))}
                </span>
                <span className="g-comments">
                  <Icon name="thread" size={13} /> {p.comments}
                </span>
              </div>
            </button>
          </div>
        ))}
        {b && shownCount < b.count && (
          <button
            className="link-btn g-more"
            disabled={loadingMore}
            onClick={async () => {
              setLoadingMore(true);
              try {
                const next = await lt.board(r, pageNo + 1);
                setMore((m) => [...m, ...next.posts.filter((p) => !m.some((x) => x.id === p.id) && !b.posts.some((x) => x.id === p.id))]);
                setPageNo((n) => n + 1);
              } catch (e: any) {
                setNotice(e?.message ?? 'Older posts could not be loaded.');
              } finally {
                setLoadingMore(false);
              }
            }}
          >
            {loadingMore ? 'Loading…' : 'Older Posts'}
          </button>
        )}
      </div>
      {menu && (
        <Sheet onClose={() => setMenu(false)}>
          <button
            className="sheet-item danger"
            onClick={() => {
              setMenu(false);
              onUnfollow();
            }}
          >
            <Icon name="close" size={20} /> Unfollow {r.host}/{r.board}
          </button>
        </Sheet>
      )}
      {writing && (
        <PostForm
          r={r}
          onClose={() => setWriting(false)}
          onSent={(remote) => {
            setWriting(false);
            setNotice(remote ? `Sent to ${r.host}. It appears once they have it.` : 'Posted.');
            load();
            setTimeout(load, 2500);
          }}
        />
      )}
    </div>
  );
}

const domain = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};

// ── votes ───────────────────────────────────────────────────────────

function VoteControl({
  r,
  post,
  comment,
  up,
  down,
  own,
  onDone,
  row,
}: {
  r: BoardRef;
  post: number;
  comment: number | null;
  up: number;
  down: number;
  own: boolean;
  onDone: (error?: string) => void;
  row?: boolean;
}) {
  const key = `${lt.refKey(r)}/${post}${comment === null ? '' : `/${comment}`}`;
  const [mine, setMine] = useState<lt.VoteDir>(lt.myVote(key));
  const [busy, setBusy] = useState(false);
  const base = up - down;
  const adj = (d: lt.VoteDir) => (d === 'up' ? 1 : d === 'down' ? -1 : 0);
  // our vote shows at once; once the host's count moves, its count is the truth
  const [pending, setPending] = useState<{ base: number; delta: number } | null>(null);
  const score = pending && pending.base === base ? base + pending.delta : base;

  const cast = async (d: lt.VoteDir) => {
    if (busy) return;
    const next = mine === d ? 'none' : d;
    if (own && next !== 'up') return;
    setBusy(true);
    const prev = mine;
    setMine(next);
    setPending({ base, delta: adj(next) - adj(prev) });
    try {
      const w = lt.waitFor(r);
      if (w) await sleep(w);
      await lt.vote(r, post, comment, next);
      lt.rememberVote(key, next);
      onDone();
    } catch (e: any) {
      setMine(prev);
      setPending(null);
      onDone(e?.message ?? 'The vote was not sent.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`g-votes${row ? ' row' : ''}`}>
      <button aria-label="Upvote" className={mine === 'up' ? 'on' : ''} onClick={() => cast('up')}>
        <Icon name="down" size={18} />
      </button>
      <span className="g-score">{score}</span>
      {!own && (
        <button aria-label="Downvote" className={`dn${mine === 'down' ? ' on' : ''}`} onClick={() => cast('down')}>
          <Icon name="down" size={18} />
        </button>
      )}
    </div>
  );
}

// ── a thread ────────────────────────────────────────────────────────

function ThreadView({
  r,
  id,
  contacts,
  onBack,
  onGone,
}: {
  r: BoardRef;
  id: number;
  contacts: Record<string, Contact>;
  onBack: () => void;
  onGone: () => void;
}) {
  const [t, setT] = useState<ThreadPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [menu, setMenu] = useState<Comment | 'post' | null>(null);
  const [folded, setFolded] = useState<number[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  const own = r.host === our();
  useBack(!!replyTo, () => setReplyTo(null));

  const load = useCallback(async () => {
    try {
      setT(await lt.thread(r, id));
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? 'The post could not be loaded.');
    }
  }, [r.host, r.board, id]);
  useEffect(() => {
    load();
  }, [load]);

  const roots = useMemo(() => tree(t?.comments ?? []), [t]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const w = lt.waitFor(r);
      if (w) {
        setNotice(`Waiting ${Math.ceil(w / 1000)}s: ${r.host} takes one action every ten seconds.`);
        await sleep(w);
      }
      await lt.comment(r, id, body, replyTo?.id ?? null);
      setText('');
      setReplyTo(null);
      setNotice(own ? null : `Sent to ${r.host}.`);
      load();
      setTimeout(load, 2500);
    } catch (e: any) {
      setNotice(e?.message ?? 'The comment was not sent.');
    } finally {
      setSending(false);
    }
  };

  const renderNode = (n: Node, depth: number): React.ReactElement => {
    const closed = folded.includes(n.id);
    return (
      <div key={n.id} className="g-comment" style={{ marginLeft: Math.min(depth, 5) * 14 }}>
        <div className="g-comment-head">
          <Avatar ship={n.author} contact={contacts[n.author]} size={22} radius={5} />
          <b>{nameOf(n.author, contacts)}</b>
          <span className="dim">· {ago(lt.daMs(n.created))}</span>
          <span style={{ flex: 1 }} />
          <button
            className="dim g-fold"
            onClick={() => setFolded((f) => (closed ? f.filter((x) => x !== n.id) : [...f, n.id]))}
          >
            {closed ? `[+${countAll(n)}]` : '[–]'}
          </button>
        </div>
        {!closed && (
          <>
            <div className="g-comment-body" {...longPress(() => setMenu(n))}>
              {n.body}
            </div>
            <div className="g-comment-actions">
              <VoteControl
                r={r}
                post={id}
                comment={n.id}
                up={n.up}
                down={n.down}
                own={own}
                row
                onDone={(msg) => (msg ? setNotice(msg) : setTimeout(load, 1500))}
              />
              <button
                className="g-reply-btn"
                onClick={() => {
                  setReplyTo(n);
                  input.current?.focus();
                }}
              >
                <Icon name="reply" size={14} /> Reply
              </button>
            </div>
            {n.kids.map((k) => renderNode(k, depth + 1))}
          </>
        )}
      </div>
    );
  };

  const p = t?.post;
  return (
    <div className="screen window">
      <Bar title={p?.title ?? ''} sub={`${r.host}/${r.board}`} onBack={onBack}>
        {own && p && (
          <button className="icon-btn" aria-label="More" onClick={() => setMenu('post')}>
            <Icon name="down" size={20} />
          </button>
        )}
      </Bar>
      <Notice text={notice} onClose={() => setNotice(null)} />
      <div className="list g-threadview">
        {error && <div className="g-error">{error}</div>}
        {!t && !error && (
          <div className="empty">
            <span className="spinner dark" />
          </div>
        )}
        {p && (
          <div className="g-op">
            <div className="g-op-title">
              {p.pinned && <span className="g-pin">Pinned</span>}
              {p.title}
            </div>
            <div className="g-post-meta">
              {p.tags.map((tg) => (
                <span key={tg} className="g-tag small">
                  {tg}
                </span>
              ))}
              <Avatar ship={p.author} contact={contacts[p.author]} size={18} radius={4} />
              <span>
                {nameOf(p.author, contacts)} · {ago(lt.daMs(p.created))}
              </span>
            </div>
            {p.link && (
              <a className="g-link" href={p.link} target="_blank" rel="noreferrer">
                <Icon name="link" size={16} />
                <span className="ellipsis">{p.link}</span>
              </a>
            )}
            {p.body && <div className="g-op-body">{p.body}</div>}
            <div className="g-comment-actions">
              <VoteControl
                r={r}
                post={p.id}
                comment={null}
                up={p.up}
                down={p.down}
                own={own}
                row
                onDone={(msg) => (msg ? setNotice(msg) : setTimeout(load, 1500))}
              />
              <span className="dim">
                {t!.comments.length} comment{t!.comments.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>
        )}
        {roots.map((n) => renderNode(n, 0))}
      </div>
      {t && (
        <div className="composer">
          {replyTo && (
            <div className="replying">
              <Icon name="reply" size={14} />
              <span className="ellipsis">
                Replying to {nameOf(replyTo.author, contacts)}: {replyTo.body}
              </span>
              <button aria-label="Cancel reply" onClick={() => setReplyTo(null)}>
                <Icon name="close" size={16} />
              </button>
            </div>
          )}
          <div className="composer-row">
            <textarea
              ref={input}
              rows={1}
              placeholder="Add a comment"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px`;
              }}
            />
            <button className="send" aria-label="Send" disabled={!text.trim() || sending} onClick={send}>
              {sending ? <span className="spinner" style={{ margin: 0, width: 18, height: 18 }} /> : <Icon name="send" size={20} />}
            </button>
          </div>
        </div>
      )}
      {menu && (
        <Sheet onClose={() => setMenu(null)}>
          {menu === 'post' && p ? (
            <>
              <button
                className="sheet-item"
                onClick={async () => {
                  setMenu(null);
                  await lt.pin(r, p.id, !p.pinned).catch((e) => setNotice(e?.message ?? 'That didn’t work.'));
                  load();
                }}
              >
                <Icon name="check" size={20} /> {p.pinned ? 'Unpin' : 'Pin to Top'}
              </button>
              <button
                className="sheet-item danger"
                onClick={async () => {
                  setMenu(null);
                  try {
                    await lt.deletePost(r, p.id);
                    onGone();
                  } catch (e: any) {
                    setNotice(e?.message ?? 'It wasn’t deleted.');
                  }
                }}
              >
                <Icon name="trash" size={20} /> Delete Post
              </button>
            </>
          ) : menu !== 'post' ? (
            <>
              <button
                className="sheet-item"
                onClick={() => {
                  setReplyTo(menu);
                  setMenu(null);
                  input.current?.focus();
                }}
              >
                <Icon name="reply" size={20} /> Reply
              </button>
              <button
                className="sheet-item"
                onClick={() => {
                  navigator.clipboard?.writeText(menu.body).catch(() => undefined);
                  setMenu(null);
                }}
              >
                <Icon name="copy" size={20} /> Copy Text
              </button>
              {own && (
                <button
                  className="sheet-item danger"
                  onClick={async () => {
                    const c = menu;
                    setMenu(null);
                    await lt.deleteComment(r, id, c.id).catch((e) => setNotice(e?.message ?? 'It wasn’t deleted.'));
                    load();
                  }}
                >
                  <Icon name="trash" size={20} /> Delete Comment
                </button>
              )}
            </>
          ) : null}
        </Sheet>
      )}
    </div>
  );
}

const countAll = (n: Node): number => 1 + n.kids.reduce((s, k) => s + countAll(k), 0);

// ── forms ───────────────────────────────────────────────────────────

function PostForm({ r, onClose, onSent }: { r: BoardRef; onClose: () => void; onSent: (remote: boolean) => void }) {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [body, setBody] = useState('');
  const [tags, setTags] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cleanTags = tags
    .split(/[\s,]+/)
    .map((t) => t.toLowerCase().replace(/[^a-z0-9-]/g, ''))
    .filter((t, i, a) => t && a.indexOf(t) === i)
    .slice(0, 5);
  const send = async () => {
    if (!title.trim()) {
      setError('Give it a title.');
      return;
    }
    if (url.trim() && !/^https?:\/\//.test(url.trim())) {
      setError('A link starts with http:// or https://.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const w = lt.waitFor(r);
      if (w) await sleep(w);
      await lt.newPost(r, { title: title.trim(), url: url.trim(), body: body.trim(), tags: cleanTags });
      onSent(r.host !== our());
    } catch (e: any) {
      setError(e?.message ?? 'It wasn’t posted.');
      setBusy(false);
    }
  };
  return (
    <Overlay onClose={onClose}>
      <Bar title="New Post" sub={`${r.host}/${r.board}`} onBack={onClose}>
        <button className="btn small" disabled={busy || !title.trim()} onClick={send}>
          {busy ? 'Posting…' : 'Post'}
        </button>
      </Bar>
      <div className="form">
        <input className="form-input title" placeholder="Title" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />
        <input className="form-input" placeholder="Link (optional)" inputMode="url" autoCapitalize="off" value={url} onChange={(e) => setUrl(e.target.value)} />
        <textarea className="form-input body" placeholder="Text (optional)" value={body} onChange={(e) => setBody(e.target.value)} />
        <input className="form-input" placeholder="Tags, up to five" autoCapitalize="off" value={tags} onChange={(e) => setTags(e.target.value)} />
        {cleanTags.length > 0 && (
          <div className="g-tags">
            {cleanTags.map((t) => (
              <span key={t} className="g-tag small">
                {t}
              </span>
            ))}
          </div>
        )}
        {error && <div className="g-error">{error}</div>}
      </div>
    </Overlay>
  );
}

function NewBoardForm({ onClose, onMade }: { onClose: () => void; onMade: (board: string) => void }) {
  const [title, setTitle] = useState('');
  const [name, setName] = useState('');
  const [named, setNamed] = useState(false);
  const [description, setDescription] = useState('');
  const [role, setRole] = useState<'poster' | 'reader'>('poster');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^[^a-z]+|-+$/g, '');
  const make = async () => {
    const n = named ? name : slug(title);
    if (!/^[a-z][a-z0-9-]*$/.test(n)) {
      setError('The address is lowercase letters, digits and dashes, starting with a letter.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await lt.createBoard(n, title.trim() || n, description.trim(), role);
      onMade(n);
    } catch (e: any) {
      setError(e?.message ?? 'The board wasn’t made.');
      setBusy(false);
    }
  };
  return (
    <Overlay onClose={onClose}>
      <Bar title="New Board" onBack={onClose}>
        <button className="btn small" disabled={busy || !(title.trim() || name)} onClick={make}>
          {busy ? 'Making…' : 'Make'}
        </button>
      </Bar>
      <div className="form">
        <input className="form-input title" placeholder="Title" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />
        <span className="field-label">Address</span>
        <div className="g-addr">
          <span>{our()}/</span>
          <input
            className="form-input"
            autoCapitalize="off"
            value={named ? name : slug(title)}
            onChange={(e) => {
              setNamed(true);
              setName(e.target.value.toLowerCase());
            }}
          />
        </div>
        <textarea className="form-input" placeholder="What it’s for (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
        <span className="field-label">Who can post</span>
        <div className="segmented g-seg">
          <button className={role === 'poster' ? 'on' : ''} onClick={() => setRole('poster')}>
            Anyone
          </button>
          <button className={role === 'reader' ? 'on' : ''} onClick={() => setRole('reader')}>
            Only me
          </button>
        </div>
        {error && <div className="g-error">{error}</div>}
      </div>
    </Overlay>
  );
}

function FollowSheet({ onClose, onFollow }: { onClose: () => void; onFollow: (r: BoardRef) => void }) {
  const [v, setV] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const r = lt.parseRef(v);
    if (!r) {
      setError('Write it as ~ship/board.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await lt.board(r);
      onFollow(r);
    } catch (e: any) {
      setError(e?.message ?? `${r.host}/${r.board} could not be reached.`);
      setBusy(false);
    }
  };
  return (
    <Sheet onClose={onClose}>
      <div className="sheet-note">Follow a board on another ship</div>
      <div className="g-label-new">
        <input
          className="form-input"
          placeholder="~sampel-palnet/general"
          autoCapitalize="off"
          autoCorrect="off"
          autoFocus
          value={v}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && go()}
        />
        <button className="btn small" disabled={busy || !v.trim()} onClick={go}>
          {busy ? '…' : 'Follow'}
        </button>
      </div>
      {error && <div className="g-error">{error}</div>}
    </Sheet>
  );
}
