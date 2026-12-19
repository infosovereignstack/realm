import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import styled, { css } from 'styled-components';

import { browserState } from 'renderer/apps/Browser/store';
import { nativeApps } from 'renderer/apps/nativeApps';
import { useAppState } from 'renderer/stores/app.store';

import { ago, GrubError, our } from '../Grubbery/grub';
import { grubberyTileImage } from '../Grubbery/tiles';
import {
  AppShell,
  Banner,
  Button,
  Empty,
  FieldLabel,
  Glyph,
  GrubberyGate,
  Input,
  Select,
  Sheet,
  SheetBody,
  SheetFooter,
  SheetHeader,
  ShipAvatar,
  Sidebar,
  SidebarHeading,
  SidebarItem,
  Spacer,
  Spinner,
  TextArea,
  Toolbar,
  ToolbarTitle,
  ToolButton,
  useShipName,
} from '../Grubbery/ui';
import * as lt from './lattice';

type Sort = 'hot' | 'new' | 'top' | 'active';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const domain = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};

// ── pieces ────────────────────────────────────────────────────────────

const Main = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
`;

const Scroll = styled.div`
  flex: 1;
  overflow-y: auto;
`;

const Column = styled.div`
  max-width: 820px;
  margin: 0 auto;
  padding: 18px 24px 48px;
`;

const BoardHead = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 14px;
  .t {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.015em;
  }
  .addr {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.5);
  }
  .desc {
    font-size: 13.5px;
    line-height: 1.5;
    color: rgba(var(--rlm-text-rgba), 0.75);
    user-select: text;
  }
`;

const Bar = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0 10px;
`;

const Segmented = styled.div`
  display: flex;
  padding: 2px;
  border-radius: 8px;
  background: rgba(var(--rlm-text-rgba), 0.06);
  button {
    all: unset;
    height: 24px;
    padding: 0 12px;
    border-radius: 6px;
    font-size: 12.5px;
    cursor: pointer;
    color: rgba(var(--rlm-text-rgba), 0.7);
  }
  button.on {
    background: rgba(var(--rlm-window-rgba), 1);
    color: rgba(var(--rlm-text-rgba), 1);
    font-weight: 550;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
  }
`;

const TagChip = styled.button<{ on?: boolean }>`
  all: unset;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 10px;
  font-size: 11.5px;
  cursor: pointer;
  background: ${(p) =>
    p.on
      ? 'rgba(var(--rlm-accent-rgba), 1)'
      : 'rgba(var(--rlm-text-rgba), 0.07)'};
  color: ${(p) => (p.on ? '#fff' : 'rgba(var(--rlm-text-rgba), 0.7)')};
  &:hover {
    background: ${(p) =>
      p.on
        ? 'rgba(var(--rlm-accent-rgba), 0.9)'
        : 'rgba(var(--rlm-text-rgba), 0.11)'};
  }
`;

const PostRow = styled.div`
  display: flex;
  gap: 12px;
  padding: 12px 10px;
  border-radius: 10px;
  cursor: pointer;
  &:hover {
    background: rgba(var(--rlm-text-rgba), 0.035);
  }
  & + & {
    border-top: 1px solid rgba(var(--rlm-text-rgba), 0.05);
  }
  .body {
    flex: 1;
    min-width: 0;
  }
  .title {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.35;
  }
  .domain {
    font-size: 12px;
    font-weight: 400;
    color: rgba(var(--rlm-text-rgba), 0.45);
  }
  .meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.5);
  }
  .pin {
    color: rgba(var(--rlm-accent-rgba), 1);
    display: inline-flex;
  }
`;

const Votes = styled.div<{ vertical?: boolean }>`
  display: flex;
  flex-direction: ${(p) => (p.vertical ? 'column' : 'row')};
  align-items: center;
  gap: ${(p) => (p.vertical ? 0 : 2)}px;
  min-width: ${(p) => (p.vertical ? 36 : 0)}px;
  .score {
    font-size: 13px;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    min-width: 16px;
    text-align: center;
  }
`;

const VoteBtn = styled.button<{ on?: boolean; down?: boolean }>`
  all: unset;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 22px;
  border-radius: 5px;
  cursor: pointer;
  color: rgba(var(--rlm-text-rgba), 0.4);
  &:hover:not(:disabled) {
    background: rgba(var(--rlm-text-rgba), 0.07);
    color: rgba(var(--rlm-text-rgba), 0.8);
  }
  &:disabled {
    opacity: 0.3;
    cursor: default;
  }
  ${(p) =>
    p.on &&
    css`
      color: ${p.down
        ? 'rgba(var(--rlm-intent-alert-rgba), 1)'
        : 'rgba(var(--rlm-accent-rgba), 1)'} !important;
    `}
`;

const PostCard = styled.div`
  padding: 4px 0 18px;
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.08);
  .title {
    font-size: 22px;
    font-weight: 700;
    line-height: 1.3;
    letter-spacing: -0.01em;
    user-select: text;
  }
  .by {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 10px 0 14px;
    font-size: 12.5px;
    color: rgba(var(--rlm-text-rgba), 0.55);
  }
  .by b {
    color: rgba(var(--rlm-text-rgba), 0.9);
    font-weight: 600;
  }
  .text {
    font-size: 14.5px;
    line-height: 1.65;
    white-space: pre-wrap;
    word-break: break-word;
    user-select: text;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 14px;
  }
`;

const LinkCard = styled.button`
  all: unset;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin-bottom: 14px;
  padding: 10px 12px;
  border-radius: 9px;
  cursor: pointer;
  border: 1px solid rgba(var(--rlm-text-rgba), 0.1);
  background: rgba(var(--rlm-text-rgba), 0.03);
  &:hover {
    background: rgba(var(--rlm-text-rgba), 0.06);
  }
  .u {
    flex: 1;
    min-width: 0;
    font-size: 12.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: rgba(var(--rlm-accent-rgba), 1);
  }
`;

const CommentWrap = styled.div<{ depth: number }>`
  position: relative;
  margin-left: ${(p) => Math.min(p.depth, 6) * 22}px;
  padding: 12px 0 2px;
  ${(p) =>
    p.depth > 0 &&
    css`
      &::before {
        content: '';
        position: absolute;
        left: -12px;
        top: 0;
        bottom: 0;
        width: 2px;
        border-radius: 1px;
        background: rgba(var(--rlm-text-rgba), 0.07);
      }
    `}
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
  }
  .head b {
    font-weight: 600;
  }
  .when {
    color: rgba(var(--rlm-text-rgba), 0.45);
  }
  .text {
    margin: 6px 0 4px 30px;
    font-size: 14px;
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-word;
    user-select: text;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-left: 26px;
  }
  .act {
    all: unset;
    padding: 2px 6px;
    border-radius: 5px;
    font-size: 12px;
    cursor: pointer;
    color: rgba(var(--rlm-text-rgba), 0.5);
    &:hover {
      background: rgba(var(--rlm-text-rgba), 0.06);
      color: rgba(var(--rlm-text-rgba), 0.85);
    }
  }
`;

const ReplyBox = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 10px 0 6px 30px;
  .r {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
`;

// ── votes ─────────────────────────────────────────────────────────────

const VoteControl = ({
  r,
  post,
  comment,
  up,
  down,
  vertical,
  onVoted,
}: {
  r: lt.BoardRef;
  post: number;
  comment: number | null;
  up: number;
  down: number;
  vertical?: boolean;
  onVoted: (msg?: string) => void;
}) => {
  const key = `${lt.refKey(r)}/${post}${comment === null ? '' : `/${comment}`}`;
  const [mine, setMine] = useState<lt.VoteDir>(lt.myVote(key));
  const [busy, setBusy] = useState(false);
  const local = r.host === our();
  // the shown score carries our vote until the host's count catches up
  const base = up - down;
  const adj = (d: lt.VoteDir) => (d === 'up' ? 1 : d === 'down' ? -1 : 0);
  // our vote shows at once; once the host's count moves, its count is the truth
  const [pending, setPending] = useState<{
    base: number;
    delta: number;
  } | null>(null);
  const score = pending && pending.base === base ? base + pending.delta : base;

  const cast = async (d: lt.VoteDir) => {
    if (busy) return;
    const next = mine === d ? 'none' : d;
    if (local && next !== 'up') return;
    setBusy(true);
    const prev = mine;
    setMine(next);
    setPending({ base, delta: adj(next) - adj(prev) });
    try {
      const w = lt.waitFor(r);
      if (w) await sleep(w);
      await lt.vote(r, post, comment, next);
      lt.rememberVote(key, next);
      onVoted();
    } catch (e: any) {
      setMine(prev);
      setPending(null);
      onVoted(e?.message ?? 'The vote was not sent.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Votes vertical={vertical} onClick={(e) => e.stopPropagation()}>
      <VoteBtn
        title={local && mine === 'up' ? 'Upvoted' : 'Upvote'}
        on={mine === 'up'}
        disabled={busy || (local && mine === 'up')}
        onClick={() => cast('up')}
      >
        <Glyph.Up size={14} />
      </VoteBtn>
      <span className="score">{score}</span>
      {!local && (
        <VoteBtn
          title="Downvote"
          on={mine === 'down'}
          down
          disabled={busy}
          onClick={() => cast('down')}
        >
          <Glyph.Down size={14} />
        </VoteBtn>
      )}
    </Votes>
  );
};

// ── a thread ──────────────────────────────────────────────────────────

type Node = lt.Comment & { kids: Node[] };

const tree = (cs: lt.Comment[]) => {
  const byId = new Map<number, Node>();
  cs.forEach((c) => byId.set(c.id, { ...c, kids: [] }));
  const roots: Node[] = [];
  byId.forEach((n) => {
    const p = n.parent === null ? undefined : byId.get(n.parent);
    if (p) p.kids.push(n);
    else roots.push(n);
  });
  const order = (ns: Node[]) => {
    ns.sort(
      (a, b) =>
        b.up - b.down - (a.up - a.down) ||
        lt.daMs(a.created) - lt.daMs(b.created)
    );
    ns.forEach((n) => order(n.kids));
  };
  order(roots);
  return roots;
};

const CommentNodePresenter = ({
  n,
  depth,
  r,
  post,
  canMod,
  onReply,
  onDelete,
  onVoted,
  replyingTo,
  setReplyingTo,
}: {
  n: Node;
  depth: number;
  r: lt.BoardRef;
  post: number;
  canMod: boolean;
  onReply: (parent: number, body: string) => Promise<boolean>;
  onDelete: (cid: number) => void;
  onVoted: (msg?: string) => void;
  replyingTo: number | null;
  setReplyingTo: (id: number | null) => void;
}) => {
  const name = useShipName();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [folded, setFolded] = useState(false);
  return (
    <CommentWrap depth={depth}>
      <div className="head">
        <ShipAvatar patp={n.author} size={22} />
        <b>{name(n.author)}</b>
        {name(n.author) !== n.author && (
          <span className="when">{n.author}</span>
        )}
        <span className="when">· {ago(lt.daMs(n.created))}</span>
        {n.kids.length > 0 && (
          <button
            className="act"
            style={{
              all: 'unset',
              cursor: 'pointer',
              fontSize: 11,
              opacity: 0.5,
            }}
            onClick={() => setFolded(!folded)}
          >
            {folded ? `[+${n.kids.length}]` : '[–]'}
          </button>
        )}
      </div>
      {!folded && (
        <>
          <div className="text">{n.body}</div>
          <div className="row">
            <VoteControl
              r={r}
              post={post}
              comment={n.id}
              up={n.up}
              down={n.down}
              onVoted={onVoted}
            />
            <button
              className="act"
              onClick={() => setReplyingTo(replyingTo === n.id ? null : n.id)}
            >
              Reply
            </button>
            {canMod && (
              <button className="act" onClick={() => onDelete(n.id)}>
                Delete
              </button>
            )}
          </div>
          {replyingTo === n.id && (
            <ReplyBox>
              <TextArea
                autoFocus
                rows={3}
                placeholder={`Reply to ${name(n.author)}`}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={async (e) => {
                  if (
                    (e.metaKey || e.ctrlKey) &&
                    e.key === 'Enter' &&
                    text.trim()
                  ) {
                    setBusy(true);
                    if (await onReply(n.id, text.trim())) setText('');
                    setBusy(false);
                  }
                }}
              />
              <div className="r">
                <Button onClick={() => setReplyingTo(null)}>Cancel</Button>
                <Button
                  primary
                  disabled={busy || !text.trim()}
                  onClick={async () => {
                    setBusy(true);
                    if (await onReply(n.id, text.trim())) setText('');
                    setBusy(false);
                  }}
                >
                  Reply
                </Button>
              </div>
            </ReplyBox>
          )}
          {n.kids.map((k) => (
            <CommentNode
              key={k.id}
              n={k}
              depth={depth + 1}
              r={r}
              post={post}
              canMod={canMod}
              onReply={onReply}
              onDelete={onDelete}
              onVoted={onVoted}
              replyingTo={replyingTo}
              setReplyingTo={setReplyingTo}
            />
          ))}
        </>
      )}
    </CommentWrap>
  );
};
const CommentNode: React.FC<any> = observer(CommentNodePresenter);

const ThreadView = observer(
  ({
    r,
    id,
    onBack,
    openUrl,
    say,
  }: {
    r: lt.BoardRef;
    id: number;
    onBack: () => void;
    openUrl: (u: string) => void;
    say: (msg: string, tone?: 'error' | 'info') => void;
  }) => {
    const name = useShipName();
    const [t, setT] = useState<lt.ThreadPage | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const [replyingTo, setReplyingTo] = useState<number | null>(null);
    const local = r.host === our();

    const load = useCallback(async () => {
      try {
        setT(await lt.thread(r, id));
        setError(null);
      } catch (e: any) {
        setError(e?.message ?? 'The thread could not be read.');
      }
    }, [r.host, r.board, id]);

    useEffect(() => {
      setT(null);
      load();
    }, [load]);

    const later = () => {
      load();
      if (!local) {
        setTimeout(load, 2500);
        setTimeout(load, 7000);
      }
    };

    const send = async (parent: number | null, body: string) => {
      try {
        const w = lt.waitFor(r);
        if (w) {
          say(
            `${r.host} takes one action every ${Math.round(
              lt.COOLDOWN / 1000
            )} seconds; sending in ${Math.ceil(w / 1000)}s…`
          );
          await sleep(w);
        }
        await lt.comment(r, id, body, parent);
        if (!local)
          say(`Sent to ${r.host}. It shows here once ${r.host} takes it.`);
        setReplyingTo(null);
        later();
        return true;
      } catch (e: any) {
        say(e?.message ?? 'The comment was not sent.', 'error');
        return false;
      }
    };

    const canMod = local || t?.role === 'mod';

    if (error) return <Empty title="Couldn’t open this thread">{error}</Empty>;
    if (!t) return <Empty title={<Spinner />} />;
    const p = t.post;

    return (
      <Scroll>
        <Column>
          <PostCard>
            <div style={{ display: 'flex', gap: 12 }}>
              <VoteControl
                r={r}
                post={p.id}
                comment={null}
                up={p.up}
                down={p.down}
                vertical
                onVoted={(m) => (m ? say(m, 'error') : later())}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="title">{p.title}</div>
                <div className="by">
                  <ShipAvatar patp={p.author} size={22} />
                  <b>{name(p.author)}</b>
                  <span>· {ago(lt.daMs(p.created))}</span>
                  {p.tags.map((tg) => (
                    <TagChip key={tg} as="span">
                      {tg}
                    </TagChip>
                  ))}
                </div>
                {p.link && (
                  <LinkCard onClick={() => openUrl(p.link!)}>
                    <Glyph.Link />
                    <span className="u">{p.link}</span>
                    <Glyph.ChevronRight size={14} />
                  </LinkCard>
                )}
                {p.body && <div className="text">{p.body}</div>}
                {local && (
                  <div className="actions">
                    <Button
                      onClick={async () => {
                        try {
                          await lt.pin(r, p.id, !p.pinned);
                          load();
                        } catch (e: any) {
                          say(e?.message, 'error');
                        }
                      }}
                    >
                      <Glyph.Pin size={14} />
                      {p.pinned ? 'Unpin' : 'Pin'}
                    </Button>
                    <Button
                      danger
                      onClick={async () => {
                        try {
                          await lt.deletePost(r, p.id);
                          onBack();
                        } catch (e: any) {
                          say(e?.message, 'error');
                        }
                      }}
                    >
                      Delete Post
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </PostCard>

          <ReplyBox style={{ marginLeft: 0, marginTop: 16 }}>
            <TextArea
              rows={3}
              placeholder="Add a comment"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={async (e) => {
                if (
                  (e.metaKey || e.ctrlKey) &&
                  e.key === 'Enter' &&
                  text.trim() &&
                  !busy
                ) {
                  setBusy(true);
                  if (await send(null, text.trim())) setText('');
                  setBusy(false);
                }
              }}
            />
            <div className="r">
              <Button
                primary
                disabled={busy || !text.trim()}
                onClick={async () => {
                  setBusy(true);
                  if (await send(null, text.trim())) setText('');
                  setBusy(false);
                }}
              >
                {busy ? 'Sending…' : 'Comment'}
              </Button>
            </div>
          </ReplyBox>

          <div
            style={{
              marginTop: 8,
              fontSize: 12,
              fontWeight: 600,
              opacity: 0.5,
            }}
          >
            {t.comments.length}{' '}
            {t.comments.length === 1 ? 'Comment' : 'Comments'}
          </div>
          {tree(t.comments).map((n) => (
            <CommentNode
              key={n.id}
              n={n}
              depth={0}
              r={r}
              post={p.id}
              canMod={canMod && local}
              onReply={send}
              onDelete={async (cid: number) => {
                try {
                  await lt.deleteComment(r, p.id, cid);
                  load();
                } catch (e: any) {
                  say(e?.message, 'error');
                }
              }}
              onVoted={(m?: string) => (m ? say(m, 'error') : later())}
              replyingTo={replyingTo}
              setReplyingTo={setReplyingTo}
            />
          ))}
        </Column>
      </Scroll>
    );
  }
);

// ── a board ───────────────────────────────────────────────────────────

const BoardView = observer(
  ({
    r,
    onOpen,
    onNewPost,
    onUnfollow,
    say,
    version,
  }: {
    r: lt.BoardRef;
    onOpen: (id: number) => void;
    onNewPost: (b: lt.BoardPage) => void;
    onUnfollow?: () => void;
    say: (msg: string, tone?: 'error' | 'info') => void;
    version: number;
  }) => {
    const name = useShipName();
    const [b, setB] = useState<lt.BoardPage | null>(null);
    const [more, setMore] = useState<lt.Post[]>([]);
    const [page, setPage] = useState(1);
    const [error, setError] = useState<string | null>(null);
    const [sort, setSort] = useState<Sort>('hot');
    const [tag, setTag] = useState<string | null>(null);

    const load = useCallback(async () => {
      try {
        setB(await lt.board(r));
        setError(null);
      } catch (e: any) {
        setError(
          e instanceof GrubError && e.status === 404
            ? `There’s no board “${r.board}” on ${r.host}, or it isn’t open to you.`
            : e?.message ?? 'The board could not be read.'
        );
      }
    }, [r.host, r.board]);

    useEffect(() => {
      setB(null);
      setMore([]);
      setPage(1);
      setTag(null);
      load();
    }, [load]);
    useEffect(() => {
      if (version) load();
    }, [version]);

    const posts = useMemo(() => {
      const all = [...(b?.posts ?? []), ...more].filter(
        (p) => !tag || p.tags.includes(tag)
      );
      const now = Date.now();
      const key = (p: lt.Post) =>
        sort === 'new'
          ? lt.daMs(p.created)
          : sort === 'top'
          ? p.up - p.down
          : sort === 'active'
          ? lt.daMs(p.active || p.created)
          : lt.hot(p, now);
      return all.sort(
        (x, y) => Number(y.pinned) - Number(x.pinned) || key(y) - key(x)
      );
    }, [b, more, sort, tag]);

    const tags = useMemo(() => {
      const c = new Map<string, number>();
      [...(b?.posts ?? []), ...more].forEach((p) =>
        p.tags.forEach((t) => c.set(t, (c.get(t) ?? 0) + 1))
      );
      return [...c.entries()]
        .sort((a, z) => z[1] - a[1])
        .slice(0, 12)
        .map(([t]) => t);
    }, [b, more]);

    if (error) {
      return (
        <Empty
          title="Couldn’t open this board"
          action={onUnfollow && <Button onClick={onUnfollow}>Unfollow</Button>}
        >
          {error}
        </Empty>
      );
    }
    if (!b) return <Empty title={<Spinner />} />;

    const canPost = b.own || b.role === 'poster' || b.role === 'mod';
    const shown = (b.posts?.length ?? 0) + more.length;

    return (
      <Scroll>
        <Column>
          <BoardHead>
            <div className="t">
              {b.title || b.board}
              <Spacer />
              {onUnfollow && <Button onClick={onUnfollow}>Unfollow</Button>}
              {canPost && (
                <Button primary onClick={() => onNewPost(b)}>
                  <Glyph.Plus size={14} />
                  New Post
                </Button>
              )}
            </div>
            <div className="addr">
              {b.public ? <Glyph.Globe size={12} /> : <Glyph.Lock size={12} />}
              {r.host}/{r.board} · {b.count} {b.count === 1 ? 'post' : 'posts'}
              {!b.own && ` · you’re a ${b.role}`}
            </div>
            {b.description && <div className="desc">{b.description}</div>}
          </BoardHead>
          <Bar>
            <Segmented>
              {(['hot', 'new', 'top', 'active'] as Sort[]).map((s) => (
                <button
                  key={s}
                  className={sort === s ? 'on' : ''}
                  onClick={() => setSort(s)}
                >
                  {s[0].toUpperCase() + s.slice(1)}
                </button>
              ))}
            </Segmented>
            <Spacer />
            <ToolButton title="Refresh" onClick={load}>
              <Glyph.Refresh />
            </ToolButton>
          </Bar>
          {tags.length > 0 && (
            <Bar style={{ flexWrap: 'wrap', gap: 6, marginTop: 0 }}>
              {tags.map((t) => (
                <TagChip
                  key={t}
                  on={tag === t}
                  onClick={() => setTag(tag === t ? null : t)}
                >
                  {t}
                </TagChip>
              ))}
            </Bar>
          )}
          {!posts.length ? (
            <Empty title={tag ? `Nothing tagged “${tag}”` : 'No Posts Yet'}>
              {canPost && !tag ? 'Start the first thread.' : null}
            </Empty>
          ) : (
            posts.map((p) => (
              <PostRow key={p.id} onClick={() => onOpen(p.id)}>
                <VoteControl
                  r={r}
                  post={p.id}
                  comment={null}
                  up={p.up}
                  down={p.down}
                  vertical
                  onVoted={(m) => (m ? say(m, 'error') : undefined)}
                />
                <div className="body">
                  <div className="title">
                    {p.pinned && (
                      <span className="pin" title="Pinned">
                        <Glyph.Pin size={13} />
                      </span>
                    )}
                    <span>{p.title}</span>
                    {p.link && (
                      <span className="domain">({domain(p.link)})</span>
                    )}
                  </div>
                  <div className="meta">
                    {p.tags.map((t) => (
                      <TagChip
                        key={t}
                        on={tag === t}
                        onClick={(e) => {
                          e.stopPropagation();
                          setTag(tag === t ? null : t);
                        }}
                      >
                        {t}
                      </TagChip>
                    ))}
                    <ShipAvatar patp={p.author} size={16} />
                    <span>{name(p.author)}</span>
                    <span>· {ago(lt.daMs(p.created))}</span>
                    <span>
                      · <Glyph.Comment size={12} /> {p.comments}
                    </span>
                  </div>
                </div>
              </PostRow>
            ))
          )}
          {shown < b.count && !tag && (
            <div
              style={{ display: 'flex', justifyContent: 'center', padding: 16 }}
            >
              <Button
                onClick={async () => {
                  try {
                    const nx = await lt.board(r, page + 1);
                    setMore((m) => [...m, ...nx.posts]);
                    setPage(page + 1);
                  } catch (e: any) {
                    say(e?.message, 'error');
                  }
                }}
              >
                Older Posts
              </Button>
            </div>
          )}
        </Column>
      </Scroll>
    );
  }
);

// ── sheets ─────────────────────────────────────────────────────────────

const PostSheet = ({
  r,
  board,
  onClose,
  onDone,
}: {
  r: lt.BoardRef;
  board: lt.BoardPage;
  onClose: () => void;
  onDone: (msg?: string) => void;
}) => {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [body, setBody] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = tags
    .split(/[\s,]+/)
    .map((t) => t.toLowerCase().replace(/[^a-z0-9-]/g, ''))
    .filter((t) => /^[a-z][a-z0-9-]{0,23}$/.test(t))
    .slice(0, 5);

  const submit = async () => {
    if (!title.trim()) return;
    if (url.trim() && !/^https?:\/\//.test(url.trim())) {
      setError('A link starts with http:// or https://.');
      return;
    }
    setBusy(true);
    try {
      const w = lt.waitFor(r);
      if (w) await sleep(w);
      await lt.newPost(r, {
        title: title.trim(),
        url: url.trim(),
        body: body.trim(),
        tags: clean,
      });
      onDone(
        r.host === our()
          ? undefined
          : `Sent to ${r.host}. It shows on the board once ${r.host} takes it.`
      );
    } catch (e: any) {
      setError(e?.message ?? 'The post was not sent.');
      setBusy(false);
    }
  };

  return (
    <Sheet width={560} onClose={onClose}>
      <SheetHeader>
        <span className="title">New Post in {board.title || board.board}</span>
      </SheetHeader>
      {error && (
        <Banner tone="error">
          <span>{error}</span>
        </Banner>
      )}
      <SheetBody
        onKeyDown={(e) =>
          (e.metaKey || e.ctrlKey) && e.key === 'Enter' && submit()
        }
      >
        <FieldLabel>
          Title
          <Input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </FieldLabel>
        <FieldLabel>
          Link (optional)
          <Input
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </FieldLabel>
        <FieldLabel>
          Text
          <TextArea
            rows={7}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </FieldLabel>
        <FieldLabel>
          Tags (up to 5)
          <Input
            placeholder="idea, bug-report"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
          />
        </FieldLabel>
        {clean.length > 0 && (
          <div style={{ display: 'flex', gap: 6 }}>
            {clean.map((t) => (
              <TagChip key={t} as="span">
                {t}
              </TagChip>
            ))}
          </div>
        )}
      </SheetBody>
      <SheetFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button primary disabled={busy || !title.trim()} onClick={submit}>
          {busy ? 'Posting…' : 'Post'}
        </Button>
      </SheetFooter>
    </Sheet>
  );
};

const NewBoardSheet = ({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (name: string) => void;
}) => {
  const [title, setTitle] = useState('');
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [role, setRole] = useState<'poster' | 'reader'>('poster');
  const [error, setError] = useState<string | null>(null);
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^[^a-z]+/, '')
      .replace(/-+$/, '')
      .slice(0, 40);
  const nm = touched ? name : slug(title);
  const valid = /^[a-z][a-z0-9-]*$/.test(nm);

  const create = async () => {
    if (!title.trim() || !valid) return;
    try {
      await lt.createBoard(nm, title.trim(), description.trim(), role);
      onDone(nm);
    } catch (e: any) {
      setError(e?.message ?? 'The board could not be made.');
    }
  };

  return (
    <Sheet width={460} onClose={onClose}>
      <SheetHeader>
        <span className="title">New Board</span>
      </SheetHeader>
      {error && (
        <Banner tone="error">
          <span>{error}</span>
        </Banner>
      )}
      <SheetBody>
        <FieldLabel>
          Title
          <Input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </FieldLabel>
        <FieldLabel>
          Address
          <Input
            value={nm}
            onChange={(e) => {
              setTouched(true);
              setName(e.target.value.toLowerCase());
            }}
          />
          <span style={{ fontWeight: 400, opacity: 0.7 }}>
            Others follow it as {our()}/{nm || 'name'}
          </span>
        </FieldLabel>
        <FieldLabel>
          Description
          <TextArea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </FieldLabel>
        <FieldLabel>
          Other ships can
          <Select value={role} onChange={(e) => setRole(e.target.value as any)}>
            <option value="poster">Read, post and comment</option>
            <option value="reader">Only read</option>
          </Select>
        </FieldLabel>
      </SheetBody>
      <SheetFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button primary disabled={!title.trim() || !valid} onClick={create}>
          Create
        </Button>
      </SheetFooter>
    </Sheet>
  );
};

const FollowSheet = ({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (r: lt.BoardRef) => void;
}) => {
  const [v, setV] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const r = lt.parseRef(v);
    if (!r) {
      setError(
        'Write a board as ~ship/board, for example ~sampel-palnet/general.'
      );
      return;
    }
    setBusy(true);
    try {
      await lt.board(r);
      onDone(r);
    } catch (e: any) {
      setError(
        e instanceof GrubError && e.status === 404
          ? `There’s no board “${r.board}” on ${r.host}, or it isn’t open to you.`
          : e?.message ?? `${r.host} could not be reached.`
      );
      setBusy(false);
    }
  };
  return (
    <Sheet width={440} onClose={onClose}>
      <SheetHeader>
        <span className="title">Follow a Board</span>
      </SheetHeader>
      {error && (
        <Banner tone="error">
          <span>{error}</span>
        </Banner>
      )}
      <SheetBody>
        <FieldLabel>
          Board address
          <Input
            autoFocus
            placeholder="~sampel-palnet/general"
            value={v}
            onChange={(e) => setV(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && go()}
          />
        </FieldLabel>
      </SheetBody>
      <SheetFooter>
        <Button onClick={onClose}>Cancel</Button>
        <Button primary disabled={busy || !v.trim()} onClick={go}>
          {busy ? 'Looking…' : 'Follow'}
        </Button>
      </SheetFooter>
    </Sheet>
  );
};

// ── the window ─────────────────────────────────────────────────────────

const ForumPresenter = () => {
  const { shellStore } = useAppState();
  const [mine, setMine] = useState<{ board: string; title: string }[]>([]);
  const [follow, setFollow] = useState<lt.BoardRef[]>(lt.following());
  const [sel, setSel] = useState<lt.BoardRef | null>(null);
  const [threadId, setThreadId] = useState<number | null>(null);
  const [sheet, setSheet] = useState<
    'board' | 'follow' | { post: lt.BoardPage } | null
  >(null);
  const [notice, setNotice] = useState<{
    msg: string;
    tone: 'error' | 'info';
  } | null>(null);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const me = our();
  const noticeTimer = useRef<any>(null);

  const say = (msg: string, tone: 'error' | 'info' = 'info') => {
    setNotice({ msg, tone });
    clearTimeout(noticeTimer.current);
    if (tone === 'info')
      noticeTimer.current = setTimeout(() => setNotice(null), 8000);
  };

  const loadMine = useCallback(async () => {
    try {
      const bs = await lt.ourBoards();
      setMine(bs);
      setSel(
        (s) =>
          s ??
          (bs[0] ? { host: me, board: bs[0].board } : lt.following()[0] ?? null)
      );
    } catch (e: any) {
      say(e?.message ?? 'Your boards could not be listed.', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMine();
  }, []);
  useEffect(() => lt.setFollowing(follow), [follow]);

  const openUrl = (u: string) => {
    browserState.setUrl(u);
    shellStore.openWindow(nativeApps['os-browser'] as any);
  };

  const pick = (r: lt.BoardRef) => {
    setSel(r);
    setThreadId(null);
  };

  const isSel = (r: lt.BoardRef) =>
    !!sel && sel.host === r.host && sel.board === r.board;
  const selTitle =
    sel && sel.host === me
      ? mine.find((b) => b.board === sel.board)?.title ?? sel.board
      : sel
      ? `${sel.host}/${sel.board}`
      : '';

  return (
    <AppShell>
      <Sidebar width={220}>
        <SidebarHeading>
          <span>My Boards</span>
          <ToolButton title="New Board" onClick={() => setSheet('board')}>
            <Glyph.Plus size={13} />
          </ToolButton>
        </SidebarHeading>
        {mine.map((b) => (
          <SidebarItem
            key={b.board}
            icon={<Glyph.Board />}
            label={b.title}
            active={isSel({ host: me, board: b.board })}
            onClick={() => pick({ host: me, board: b.board })}
          />
        ))}
        {!loading && !mine.length && (
          <div style={{ padding: '4px 8px', fontSize: 12, opacity: 0.45 }}>
            None yet
          </div>
        )}
        <SidebarHeading>
          <span>Following</span>
          <ToolButton title="Follow a Board" onClick={() => setSheet('follow')}>
            <Glyph.Plus size={13} />
          </ToolButton>
        </SidebarHeading>
        {follow.map((r) => (
          <SidebarItem
            key={lt.refKey(r)}
            icon={<Glyph.Globe />}
            label={
              <span>
                {r.board}
                <span style={{ opacity: 0.45, fontSize: 11.5 }}> {r.host}</span>
              </span>
            }
            active={isSel(r)}
            onClick={() => pick(r)}
          />
        ))}
        {!follow.length && (
          <div
            style={{
              padding: '4px 8px',
              fontSize: 12,
              opacity: 0.45,
              lineHeight: 1.4,
            }}
          >
            Follow boards on other ships by their address.
          </div>
        )}
      </Sidebar>

      <Main>
        <Toolbar>
          {threadId !== null && (
            <ToolButton title="Back to board" onClick={() => setThreadId(null)}>
              <Glyph.ChevronLeft />
            </ToolButton>
          )}
          <ToolbarTitle>
            <span className="title">{selTitle}</span>
          </ToolbarTitle>
          <Spacer />
        </Toolbar>
        {notice && (
          <Banner tone={notice.tone}>
            <span>{notice.msg}</span>
            <button onClick={() => setNotice(null)}>OK</button>
          </Banner>
        )}
        {loading && !sel ? (
          <Empty title={<Spinner />} />
        ) : !sel ? (
          <Empty
            title="No Boards"
            action={
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <Button primary onClick={() => setSheet('board')}>
                  New Board
                </Button>
                <Button onClick={() => setSheet('follow')}>
                  Follow a Board
                </Button>
              </div>
            }
          >
            Start a board on your ship, or follow one on another ship.
          </Empty>
        ) : threadId !== null ? (
          <ThreadView
            r={sel}
            id={threadId}
            onBack={() => {
              setThreadId(null);
              setVersion((v) => v + 1);
            }}
            openUrl={openUrl}
            say={say}
          />
        ) : (
          <BoardView
            r={sel}
            version={version}
            onOpen={setThreadId}
            onNewPost={(b) => setSheet({ post: b })}
            onUnfollow={
              sel.host !== me
                ? () => {
                    setFollow((f) =>
                      f.filter((x) => lt.refKey(x) !== lt.refKey(sel))
                    );
                    setSel(mine[0] ? { host: me, board: mine[0].board } : null);
                  }
                : undefined
            }
            say={say}
          />
        )}
      </Main>

      {sheet === 'board' && (
        <NewBoardSheet
          onClose={() => setSheet(null)}
          onDone={async (name) => {
            setSheet(null);
            await loadMine();
            pick({ host: me, board: name });
          }}
        />
      )}
      {sheet === 'follow' && (
        <FollowSheet
          onClose={() => setSheet(null)}
          onDone={(r) => {
            setSheet(null);
            if (r.host === me) {
              pick(r);
              return;
            }
            setFollow((f) =>
              f.some((x) => lt.refKey(x) === lt.refKey(r)) ? f : [...f, r]
            );
            pick(r);
          }}
        />
      )}
      {sheet && typeof sheet === 'object' && sel && (
        <PostSheet
          r={sel}
          board={sheet.post}
          onClose={() => setSheet(null)}
          onDone={(msg) => {
            setSheet(null);
            if (msg) say(msg);
            setVersion((v) => v + 1);
            if (sel.host !== me) {
              setTimeout(() => setVersion((v) => v + 1), 3000);
              setTimeout(() => setVersion((v) => v + 1), 8000);
            }
          }}
        />
      )}
    </AppShell>
  );
};

const ForumApp = observer(ForumPresenter);

export const Forum = () => (
  <AppShell>
    <GrubberyGate
      app="lattice"
      appName="Forum"
      grubName="Lattice"
      image={grubberyTileImage('os-forum')}
    >
      <ForumApp />
    </GrubberyGate>
  </AppShell>
);
