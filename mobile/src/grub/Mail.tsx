import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Contact } from '../data';
import { Avatar, Icon, longPress, nameOf } from '../components';
import { Ship } from '../ship';
import * as api from './auspex';
import type { Attachment, Draft, InboxEntry, Message, Page, Thread, View } from './auspex';
import { bytes, isShip, longTime, normalizeShip, our, shortTime, useKeep } from './grub';
import { Bar, Notice, Overlay, Sheet, useBack } from './ui';

type Box = { kind: 'view'; view: View; label?: string } | { kind: 'drafts' };

const BOXES: { view: View; name: string; icon: string }[] = [
  { view: 'inbox', name: 'Inbox', icon: 'inbox' },
  { view: 'sent', name: 'Sent', icon: 'send' },
  { view: 'archived', name: 'Archive', icon: 'archive' },
  { view: 'all', name: 'All Mail', icon: 'mails' },
];

const boxName = (b: Box) =>
  b.kind === 'drafts' ? 'Drafts' : b.view === 'label' ? b.label ?? 'Label' : BOXES.find((x) => x.view === b.view)?.name ?? '';

const sameBox = (a: Box, b: Box) =>
  a.kind === b.kind && (a.kind === 'drafts' || (b.kind === 'view' && a.view === b.view && a.label === b.label));

export type ComposeIntent =
  | { kind: 'new'; to?: string[] }
  | { kind: 'reply'; message: Message; all: boolean; subject: string }
  | { kind: 'forward'; message: Message; subject: string }
  | { kind: 'draft'; draft: Draft };

/** Mail on Auspex: mailboxes, then a mailbox, then a conversation. */
export function Mail({
  contacts,
  onExit,
  openThread,
}: {
  contacts: Record<string, Contact>;
  onExit: () => void;
  /** a notification's conversation, to open at once */
  openThread?: string | null;
}) {
  const [level, setLevel] = useState<'boxes' | 'list' | 'thread'>('list');
  const [box, setBox] = useState<Box>({ kind: 'view', view: 'inbox' });
  const [page, setPage] = useState<Page | null>(null);
  const [inboxUnread, setInboxUnread] = useState(0);
  const [labels, setLabels] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [threadId, setThreadId] = useState<string | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [compose, setCompose] = useState<ComposeIntent | null>(null);
  const [rowMenu, setRowMenu] = useState<InboxEntry | null>(null);
  const [labelFor, setLabelFor] = useState<string | null>(null);
  const [replyMenu, setReplyMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const boxRef = useRef(box);
  boxRef.current = box;
  const threadRef = useRef(threadId);
  threadRef.current = threadId;
  const shown = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const loadDrafts = useCallback(async () => {
    setDrafts(await api.drafts().catch(() => []));
  }, []);

  const load = useCallback(
    async (more = false) => {
      const b = boxRef.current;
      if (b.kind === 'drafts') {
        await loadDrafts();
        return;
      }
      const ticket = ++shown.current;
      setLoading(true);
      try {
        const [pg, inbox] = await Promise.all([
          api.page(b.view, { label: b.label, q: query || undefined, offset: more ? page?.threads.length ?? 0 : 0, limit: 50 }),
          b.view === 'inbox' ? Promise.resolve(null) : api.page('inbox', { limit: 1 }).catch(() => null),
        ]);
        if (ticket !== shown.current) return;
        setPage((old) => (more && old ? { ...pg, threads: [...old.threads, ...pg.threads] } : pg));
        setInboxUnread(b.view === 'inbox' ? pg.unread : inbox?.unread ?? 0);
        setLabels(pg.labels);
        setError(null);
      } catch (e: any) {
        if (ticket === shown.current) setError(e?.message ?? 'Mail could not be loaded.');
      } finally {
        if (ticket === shown.current) setLoading(false);
      }
    },
    [query, page]
  );

  const loadThread = useCallback(async (id: string) => {
    const t = await api.thread(id).catch(() => null);
    if (threadRef.current !== id) return;
    setThread(t);
    const unread = t?.messages.filter((m) => !m.read).map((m) => m.id) ?? [];
    if (t && unread.length) {
      await api.markRead(t.id, unread).catch(() => undefined);
      setPage((p) =>
        p
          ? {
              ...p,
              unread:
                p.view === 'inbox' && p.threads.some((x) => x.id === t.id && x.unread) ? Math.max(0, p.unread - 1) : p.unread,
              threads: p.threads.map((x) => (x.id === t.id ? { ...x, unread: false } : x)),
            }
          : p
      );
      setInboxUnread((n) => (t.archived ? n : Math.max(0, n - 1)));
    }
  }, []);

  useEffect(() => {
    setPage(null);
    load();
  }, [box, query]);
  useEffect(() => {
    loadDrafts();
    // no notifications for mail that's on screen
    Ship.setOpenChat({ chat: 'realm:mail' }).catch(() => undefined);
    return () => {
      Ship.setOpenChat({ chat: null }).catch(() => undefined);
    };
  }, []);
  useEffect(() => {
    if (!openThread) return;
    setThreadId(openThread);
    setThread(null);
    setLevel('thread');
    loadThread(openThread);
  }, [openThread]);

  // mail came, went or changed: look again
  useKeep(api.BEACON, () => {
    load();
    loadDrafts();
    if (threadRef.current) loadThread(threadRef.current);
  });

  const openBox = (b: Box) => {
    setQ('');
    setQuery('');
    if (!sameBox(b, boxRef.current)) setBox(b);
    else load();
    setLevel('list');
  };

  const openEntry = (e: InboxEntry) => {
    setThreadId(e.id);
    setThread(null);
    setLevel('thread');
    loadThread(e.id);
  };

  const closeThread = () => {
    setLevel('list');
    setThreadId(null);
    setThread(null);
  };

  useBack(level === 'thread', closeThread);
  useBack(level === 'list', () => setLevel('boxes'));

  const archive = async (id: string, archived: boolean) => {
    try {
      await api.setArchived(id, archived);
      setPage((p) => (p && (p.view === 'inbox' || p.view === 'archived') ? { ...p, threads: p.threads.filter((x) => x.id !== id) } : p));
      setNotice(archived ? 'Moved to Archive.' : 'Moved to Inbox.');
      if (threadRef.current === id) closeThread();
      load();
    } catch (e: any) {
      setNotice(e?.message ?? 'That didn’t work.');
    }
  };

  const remove = async (id: string) => {
    try {
      await api.deleteThread(id);
      setPage((p) => (p ? { ...p, threads: p.threads.filter((x) => x.id !== id) } : p));
      setNotice('Deleted.');
      if (threadRef.current === id) closeThread();
      load();
    } catch (e: any) {
      setNotice(e?.message ?? 'That didn’t work.');
    }
  };

  const markUnread = async (t: { id: string }, latestId: string | null) => {
    if (!latestId) return;
    await api.markUnread(t.id, [latestId]).catch(() => undefined);
    setPage((p) => (p ? { ...p, threads: p.threads.map((x) => (x.id === t.id ? { ...x, unread: true } : x)) } : p));
    load();
  };

  const latest = thread?.messages[thread.messages.length - 1] ?? null;
  const name = (s: string) => nameOf(s, contacts);

  // ── compose over everything ──
  const composer = compose && (
    <Compose
      intent={compose}
      contacts={contacts}
      onClose={() => {
        setCompose(null);
        loadDrafts();
      }}
      onSent={(refused, to) => {
        setCompose(null);
        loadDrafts();
        load();
        if (threadRef.current) loadThread(threadRef.current);
        setNotice(
          refused.length
            ? `Not delivered to ${refused.map((r) => r.ship).join(', ')}: ${refused[0].why}`
            : `Sent to ${to.join(', ')}.`
        );
      }}
    />
  );

  // ── mailboxes ──
  if (level === 'boxes') {
    return (
      <div className="screen window">
        <Bar title="Mailboxes" onBack={onExit}>
          <button className="icon-btn" aria-label="New message" onClick={() => setCompose({ kind: 'new' })}>
            <Icon name="edit" size={21} />
          </button>
        </Bar>
        <div className="list">
          {BOXES.map((b) => (
            <button key={b.view} className="row g-box" onClick={() => openBox({ kind: 'view', view: b.view })}>
              <GIcon name={b.icon} />
              <span className="row-title">{b.name}</span>
              {b.view === 'inbox' && inboxUnread > 0 && <span className="g-count">{inboxUnread}</span>}
              <Icon name="chevron" size={18} />
            </button>
          ))}
          <button className="row g-box" onClick={() => openBox({ kind: 'drafts' })}>
            <GIcon name="draft" />
            <span className="row-title">Drafts</span>
            {drafts.length > 0 && <span className="g-count">{drafts.length}</span>}
            <Icon name="chevron" size={18} />
          </button>
          {labels.length > 0 && <div className="app-letter">Labels</div>}
          {labels.map((l) => (
            <button key={l} className="row g-box" onClick={() => openBox({ kind: 'view', view: 'label', label: l })}>
              <GIcon name="tag" />
              <span className="row-title">{l}</span>
              <Icon name="chevron" size={18} />
            </button>
          ))}
        </div>
        {composer}
      </div>
    );
  }

  // ── a conversation ──
  if (level === 'thread') {
    const subject = thread?.messages[0]?.subject || '(no subject)';
    return (
      <div className="screen window">
        <Bar title={thread ? subject : ''} onBack={closeThread} />
        <Notice text={notice} onClose={() => setNotice(null)} />
        <div className="list g-thread">
          {!thread && (
            <div className="empty">
              <span className="spinner dark" />
            </div>
          )}
          {thread && <h1 className="g-subject">{subject}</h1>}
          {thread?.messages.some((m) => m.verdict === 'forged') && (
            <div className="g-forged">
              A message here claims a sender it didn’t come from. Its signature doesn’t match.
            </div>
          )}
          {thread?.messages.map((m, i) => (
            <MessageCard
              key={m.id}
              m={m}
              contacts={contacts}
              startOpen={i === thread.messages.length - 1 || !m.read}
            />
          ))}
          {thread && thread.unreadable > 0 && (
            <div className="g-muted">
              {thread.unreadable} earlier message{thread.unreadable === 1 ? '' : 's'} in this conversation can’t be shown.
            </div>
          )}
        </div>
        {thread && (
          <div className="g-toolbar">
            <button aria-label={thread.archived ? 'Move to Inbox' : 'Archive'} onClick={() => archive(thread.id, !thread.archived)}>
              <GIcon name={thread.archived ? 'inbox' : 'archive'} />
            </button>
            <button aria-label="Delete" onClick={() => setConfirmDelete(thread.id)}>
              <Icon name="trash" size={22} />
            </button>
            <button aria-label="Labels" onClick={() => setLabelFor(thread.id)}>
              <GIcon name="tag" />
            </button>
            <button aria-label="Mark as unread" onClick={() => markUnread(thread, latest?.id ?? null).then(closeThread)}>
              <GIcon name="unread" />
            </button>
            <button aria-label="Reply" onClick={() => setReplyMenu(true)}>
              <Icon name="reply" size={22} />
            </button>
          </div>
        )}
        {replyMenu && latest && thread && (
          <Sheet onClose={() => setReplyMenu(false)}>
            <button
              className="sheet-item"
              onClick={() => {
                setReplyMenu(false);
                setCompose({ kind: 'reply', message: latest, all: false, subject: api.subjectFor('Re', subject) });
              }}
            >
              <Icon name="reply" size={20} /> Reply
            </button>
            {new Set([latest.from, ...latest.to].filter((s) => s !== our())).size > 1 && (
              <button
                className="sheet-item"
                onClick={() => {
                  setReplyMenu(false);
                  setCompose({ kind: 'reply', message: latest, all: true, subject: api.subjectFor('Re', subject) });
                }}
              >
                <GIcon name="reply-all" /> Reply All
              </button>
            )}
            <button
              className="sheet-item"
              onClick={() => {
                setReplyMenu(false);
                setCompose({ kind: 'forward', message: latest, subject: api.subjectFor('Fwd', subject) });
              }}
            >
              <GIcon name="forward" /> Forward
            </button>
          </Sheet>
        )}
        {labelFor && (
          <LabelSheet
            labels={labels}
            current={thread?.labels ?? []}
            onClose={() => setLabelFor(null)}
            onToggle={async (l, add) => {
              await api.setLabel(labelFor, l, add).catch(() => undefined);
              if (add && !labels.includes(l)) setLabels((x) => [...x, l].sort());
              loadThread(labelFor);
            }}
          />
        )}
        {confirmDelete && (
          <Sheet onClose={() => setConfirmDelete(null)}>
            <div className="sheet-note">Delete this conversation from your ship? This can’t be undone.</div>
            <button
              className="sheet-item danger"
              onClick={() => {
                const id = confirmDelete;
                setConfirmDelete(null);
                remove(id);
              }}
            >
              <Icon name="trash" size={20} /> Delete Conversation
            </button>
          </Sheet>
        )}
        {composer}
      </div>
    );
  }

  // ── a mailbox ──
  const inSent = box.kind === 'view' && box.view === 'sent';
  const unreadHere =
    box.kind === 'drafts'
      ? 0
      : box.kind === 'view' && box.view === 'inbox' && !query
      ? page?.unread ?? 0
      : page?.threads.filter((t) => t.unread).length ?? 0;
  return (
    <div className="screen window">
      <Bar
        title={boxName(box)}
        sub={
          box.kind === 'drafts'
            ? `${drafts.length} draft${drafts.length === 1 ? '' : 's'}`
            : unreadHere
            ? `${unreadHere} unread`
            : page
            ? `${page.total} conversation${page.total === 1 ? '' : 's'}`
            : undefined
        }
        onBack={() => setLevel('boxes')}
      >
        <button className="icon-btn" aria-label="New message" onClick={() => setCompose({ kind: 'new' })}>
          <Icon name="edit" size={21} />
        </button>
      </Bar>
      <Notice text={notice} onClose={() => setNotice(null)} />
      {box.kind !== 'drafts' && (
        <div className="search">
          <Icon name="search" size={18} />
          <input placeholder={`Search ${boxName(box)}`} value={q} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button aria-label="Clear" onClick={() => setQ('')}>
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
      )}
      <div className="list">
        {error && <div className="g-error">{error}</div>}
        {box.kind === 'drafts' ? (
          drafts.length ? (
            drafts.map((d) => (
              <button key={d.id} className="row g-mail" onClick={() => setCompose({ kind: 'draft', draft: d })}>
                <div className="row-main">
                  <div className="row-top">
                    <span className="row-title g-draft">{d.to.length ? d.to.map(name).join(', ') : 'No recipients'}</span>
                    <span className="row-time">{shortTime(d.at)}</span>
                  </div>
                  <div className="g-mail-subject">{d.subject || '(no subject)'}</div>
                  <div className="g-mail-snippet">{d.body || ' '}</div>
                </div>
              </button>
            ))
          ) : (
            <div className="empty">No drafts</div>
          )
        ) : (
          <>
            {!page && loading && (
              <div className="empty">
                <span className="spinner dark" />
              </div>
            )}
            {page && !page.threads.length && <div className="empty">{query ? 'No messages match' : 'No messages'}</div>}
            {page?.threads.map((t) => (
              <button key={t.id} className="row g-mail" onClick={() => openEntry(t)} {...longPress(() => setRowMenu(t))}>
                <span className={`g-dot${t.unread ? ' on' : ''}`} />
                <div className="row-main">
                  <div className="row-top">
                    <span className={`row-title${t.unread ? '' : ' g-read'}`}>
                      {inSent ? `To: ${t.participants.filter((p) => p !== our()).map(name).join(', ') || name(our())}` : name(t.from)}
                    </span>
                    {t.count > 1 && <span className="g-num">{t.count}</span>}
                    <span className="row-time">{shortTime(t.last)}</span>
                  </div>
                  <div className={`g-mail-subject${t.unread ? ' on' : ''}`}>
                    {t.forged && <span className="g-flag">Forged</span>}
                    {t.subject || '(no subject)'}
                  </div>
                  <div className="g-mail-snippet">{t.snippet}</div>
                </div>
              </button>
            ))}
            {page && page.threads.length < page.total && (
              <button className="link-btn g-more" onClick={() => load(true)}>
                {loading ? 'Loading…' : 'Load More'}
              </button>
            )}
          </>
        )}
      </div>
      {rowMenu && (
        <Sheet onClose={() => setRowMenu(null)}>
          <div className="sheet-note ellipsis">{rowMenu.subject || '(no subject)'}</div>
          <button
            className="sheet-item"
            onClick={async () => {
              const t = rowMenu;
              setRowMenu(null);
              if (t.unread) {
                const th = await api.thread(t.id).catch(() => null);
                if (th) await api.markRead(t.id, th.messages.filter((m) => !m.read).map((m) => m.id)).catch(() => undefined);
                load();
              } else {
                const th = await api.thread(t.id).catch(() => null);
                markUnread(t, th?.messages[th.messages.length - 1]?.id ?? null);
              }
            }}
          >
            <GIcon name="unread" /> {rowMenu.unread ? 'Mark as Read' : 'Mark as Unread'}
          </button>
          <button
            className="sheet-item"
            onClick={() => {
              const t = rowMenu;
              setRowMenu(null);
              archive(t.id, !t.archived);
            }}
          >
            <GIcon name={rowMenu.archived ? 'inbox' : 'archive'} /> {rowMenu.archived ? 'Move to Inbox' : 'Archive'}
          </button>
          <button
            className="sheet-item"
            onClick={() => {
              const t = rowMenu;
              setRowMenu(null);
              setLabelFor(t.id);
            }}
          >
            <GIcon name="tag" /> Labels
          </button>
          <button
            className="sheet-item danger"
            onClick={() => {
              const t = rowMenu;
              setRowMenu(null);
              setConfirmDelete(t.id);
            }}
          >
            <Icon name="trash" size={20} /> Delete
          </button>
        </Sheet>
      )}
      {labelFor && (
        <LabelSheet
          labels={labels}
          current={page?.threads.find((t) => t.id === labelFor)?.labels ?? []}
          onClose={() => setLabelFor(null)}
          onToggle={async (l, add) => {
            await api.setLabel(labelFor, l, add).catch(() => undefined);
            if (add && !labels.includes(l)) setLabels((x) => [...x, l].sort());
            load();
          }}
        />
      )}
      {confirmDelete && (
        <Sheet onClose={() => setConfirmDelete(null)}>
          <div className="sheet-note">Delete this conversation from your ship? This can’t be undone.</div>
          <button
            className="sheet-item danger"
            onClick={() => {
              const id = confirmDelete;
              setConfirmDelete(null);
              remove(id);
            }}
          >
            <Icon name="trash" size={20} /> Delete Conversation
          </button>
        </Sheet>
      )}
      {composer}
    </div>
  );
}

// ── a message in a conversation ──────────────────────────────────────

function MessageCard({ m, contacts, startOpen }: { m: Message; contacts: Record<string, Contact>; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const name = (s: string) => nameOf(s, contacts);
  return (
    <div className={`g-card${open ? ' open' : ''}`}>
      <button className="g-card-head" onClick={() => setOpen((o) => !o)}>
        <Avatar ship={m.from} contact={contacts[m.from]} size={34} radius={8} />
        <div className="row-main">
          <div className="row-top">
            <span className="row-title">{name(m.from)}</span>
            <span className="row-time">{open ? '' : shortTime(m.sent)}</span>
          </div>
          {open ? (
            <div className="g-card-to">
              <Verdict v={m.verdict} /> To: {m.to.map(name).join(', ')}
            </div>
          ) : (
            <div className="g-mail-snippet">{m.body.split('\n')[0]}</div>
          )}
        </div>
      </button>
      {open && (
        <>
          <div className="g-card-date">{longTime(m.sent)}</div>
          <div className="g-body">{m.body}</div>
          {!!m.attachments?.length && (
            <div className="g-files">
              {m.attachments.map((a) => (
                <AttachmentTile key={a.hash} a={a} from={m.from} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Verdict({ v }: { v: Message['verdict'] }) {
  if (v === 'verified')
    return (
      <span className="g-verdict ok">
        <Icon name="check" size={12} /> Verified
      </span>
    );
  if (v === 'forged') return <span className="g-verdict bad">Forged</span>;
  return <span className="g-verdict">Unverified</span>;
}

/** Tap: save to Downloads (fetching it from the sender first if need be), then open. */
function AttachmentTile({ a, from }: { a: Attachment; from: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'fetching' | 'error'>('idle');
  const [uri, setUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    if (state === 'busy' || state === 'fetching') return;
    if (uri) {
      Ship.openFile({ uri, mime: a.mime || '*/*' }).catch((e) => setError(e?.message ?? null));
      return;
    }
    setState('busy');
    setError(null);
    try {
      let got = await api.saveAttachment(a);
      if (!got) {
        setState('fetching');
        await api.fetchAttachment(a, from);
        for (let i = 0; i < 10 && !got; i += 1) {
          await new Promise((r) => setTimeout(r, 2000));
          got = await api.saveAttachment(a);
        }
      }
      if (!got) {
        setState('error');
        return;
      }
      setUri(got);
      setState('idle');
      Ship.openFile({ uri: got, mime: a.mime || '*/*' }).catch((e) => setError(e?.message ?? null));
    } catch (e: any) {
      setError(e?.message ?? null);
      setState('error');
    }
  };
  return (
    <button className="g-file" onClick={open}>
      {state === 'busy' || state === 'fetching' ? <span className="spinner dark g-spin" /> : <Icon name="clip" size={18} />}
      <span className="row-main">
        <span className="g-file-name ellipsis">{a.name}</span>
        <span className="g-file-meta">
          {state === 'fetching'
            ? `Fetching from ${from}…`
            : state === 'error'
            ? error ?? 'Not available yet. Tap to try again.'
            : uri
            ? 'Saved to Downloads · tap to open'
            : error ?? bytes(a.size)}
        </span>
      </span>
    </button>
  );
}

function LabelSheet({
  labels,
  current,
  onClose,
  onToggle,
}: {
  labels: string[];
  current: string[];
  onClose: () => void;
  onToggle: (label: string, add: boolean) => Promise<void>;
}) {
  const [on, setOn] = useState<string[]>(current);
  const [entry, setEntry] = useState('');
  const all = Array.from(new Set([...labels, ...on])).sort();
  const add = async () => {
    const l = entry.trim();
    if (!l) return;
    setEntry('');
    setOn((x) => [...x, l]);
    await onToggle(l, true);
  };
  return (
    <Sheet onClose={onClose}>
      <div className="sheet-note">Labels</div>
      {all.map((l) => (
        <button
          key={l}
          className="sheet-item"
          onClick={() => {
            const has = on.includes(l);
            setOn((x) => (has ? x.filter((y) => y !== l) : [...x, l]));
            onToggle(l, !has);
          }}
        >
          <span className={`g-check${on.includes(l) ? ' on' : ''}`}>{on.includes(l) && <Icon name="check" size={14} />}</span>
          {l}
        </button>
      ))}
      <div className="g-label-new">
        <input
          className="form-input"
          placeholder="New label"
          value={entry}
          onChange={(e) => setEntry(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button className="btn small" disabled={!entry.trim()} onClick={add}>
          Add
        </button>
      </div>
    </Sheet>
  );
}

// ── writing ─────────────────────────────────────────────────────────

function Compose({
  intent,
  contacts,
  onClose,
  onSent,
}: {
  intent: ComposeIntent;
  contacts: Record<string, Contact>;
  onClose: () => void;
  onSent: (refused: api.Refusal[], to: string[]) => void;
}) {
  const me = our();
  const initial = useMemo(() => {
    switch (intent.kind) {
      case 'new':
        return { to: intent.to ?? [], subject: '', body: '', prev: null as string | null };
      case 'reply': {
        const m = intent.message;
        const to = intent.all
          ? [m.from, ...m.to].filter((s, i, a) => s !== me && a.indexOf(s) === i)
          : [m.from === me ? m.to[0] : m.from].filter(Boolean);
        return { to, subject: intent.subject, body: '', prev: m.id };
      }
      case 'forward':
        return { to: [], subject: intent.subject, body: '', prev: intent.message.id };
      case 'draft':
        return { to: intent.draft.to, subject: intent.draft.subject, body: intent.draft.body, prev: intent.draft.prev };
    }
  }, [intent]);
  const [to, setTo] = useState<string[]>(initial.to);
  const [entry, setEntry] = useState('');
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);
  const [files, setFiles] = useState<File[]>([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const draftId = useRef(intent.kind === 'draft' ? intent.draft.id : api.newDraftId());
  const written = useRef(intent.kind === 'draft');
  const dirty = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const bodyInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if ((intent.kind === 'new' && !initial.to.length) || intent.kind === 'forward') toInput.current?.focus();
    else bodyInput.current?.focus();
  }, []);

  const all = useMemo(() => {
    const pending = normalizeShip(entry);
    return pending && !to.includes(pending) ? [...to, pending] : to;
  }, [to, entry]);
  const bad = all.filter((s) => !isShip(s));

  const suggestions = useMemo(() => {
    const e = entry.trim().toLowerCase().replace(/^~/, '');
    if (!e) return [];
    return Object.entries(contacts)
      .filter(([ship, c]) => ship !== me && !to.includes(ship) && (ship.includes(e) || c.nickname?.toLowerCase().includes(e)))
      .slice(0, 5)
      .map(([ship]) => ship);
  }, [entry, contacts, to]);

  const commit = (raw = entry) => {
    const parts = raw
      .split(/[\s,;]+/)
      .map(normalizeShip)
      .filter(Boolean);
    if (!parts.length) return;
    setTo((t) => [...t, ...parts.filter((p) => !t.includes(p))]);
    setEntry('');
    dirty.current = true;
  };

  // keep a draft as you write
  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(async () => {
      if (!all.length && !subject.trim() && !body.trim()) return;
      try {
        await api.saveDraft({ id: draftId.current, to: all.filter(isShip), subject, body, prev: initial.prev });
        written.current = true;
        setStatus('Draft saved');
      } catch {
        setStatus('Draft not saved');
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [all, subject, body]);

  const touch = () => {
    dirty.current = true;
    setStatus('');
  };

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (f.size > api.MAX_BLOB) {
        setError(`${f.name} is over 16 MB, the most a ship will carry.`);
        continue;
      }
      if (next.length >= api.MAX_ATTACH) {
        setError(`A message carries at most ${api.MAX_ATTACH} files.`);
        break;
      }
      next.push(f);
    }
    setFiles(next);
  };

  const send = async () => {
    setError(null);
    const list = all;
    if (!list.length) {
      setError('Add someone to send it to.');
      return;
    }
    if (bad.length) {
      setError(`${bad[0]} isn’t a ship name.`);
      return;
    }
    setSending(true);
    try {
      const refs: api.AttachRef[] = [];
      for (const f of files) {
        setStatus(`Uploading ${f.name}…`);
        refs.push(await api.uploadBlob(f));
      }
      setStatus('Sending…');
      const refused = await api.send(list, subject.trim(), body, initial.prev, refs);
      if (written.current) await api.deleteDraft(draftId.current).catch(() => undefined);
      onSent(refused, list);
    } catch (e: any) {
      setError(e?.message ?? 'It wasn’t sent.');
      setStatus('');
      setSending(false);
    }
  };

  const hasContent = !!(all.length || subject.trim() || body.trim() || files.length);
  const close = () => {
    if (sending) return;
    if (hasContent && dirty.current) setLeaving(true);
    else onClose();
  };

  const ctx =
    intent.kind === 'reply'
      ? `Replying to ${nameOf(intent.message.from, contacts)}`
      : intent.kind === 'forward'
      ? `Forwarding “${intent.message.subject || '(no subject)'}” from ${nameOf(intent.message.from, contacts)}`
      : null;

  return (
    <Overlay onClose={close}>
      <Bar title={subject.trim() || 'New Message'} onBack={close}>
        <button className="btn small g-send" disabled={sending} onClick={send}>
          {sending ? 'Sending…' : 'Send'}
        </button>
      </Bar>
      <div className="g-compose">
        {ctx && <div className="g-ctx">{ctx}. The earlier messages go with it.</div>}
        <div className="g-field">
          <span className="to-label">To:</span>
          <div className="g-chips">
            {to.map((s) => (
              <span key={s} className={`chip${isShip(s) ? '' : ' bad'}`}>
                {nameOf(s, contacts) !== s ? `${nameOf(s, contacts)} ` : ''}
                {s}
                <button
                  aria-label={`Remove ${s}`}
                  onClick={() => {
                    setTo((t) => t.filter((x) => x !== s));
                    touch();
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              </span>
            ))}
            <input
              ref={toInput}
              value={entry}
              placeholder={to.length ? '' : '~sampel-palnet'}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={(e) => {
                const v = e.target.value;
                if (/[\s,;]$/.test(v)) commit(v);
                else setEntry(v);
                touch();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (suggestions[0] && !isShip(normalizeShip(entry))) commit(suggestions[0]);
                  else commit();
                } else if (e.key === 'Backspace' && !entry && to.length) {
                  setTo((t) => t.slice(0, -1));
                }
              }}
              onBlur={() => commit()}
            />
          </div>
        </div>
        {suggestions.length > 0 && (
          <div className="g-suggest">
            {suggestions.map((s) => (
              <button key={s} className="row" onMouseDown={(e) => e.preventDefault()} onClick={() => commit(s)}>
                <Avatar ship={s} contact={contacts[s]} size={28} radius={6} />
                <span className="row-title">{nameOf(s, contacts)}</span>
                <span className="row-time">{s}</span>
              </button>
            ))}
          </div>
        )}
        <div className="g-field">
          <span className="to-label">Subject:</span>
          <input
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              touch();
            }}
          />
        </div>
        <textarea
          ref={bodyInput}
          className="g-body-input"
          value={body}
          placeholder={intent.kind === 'forward' ? 'Add a note (optional)' : ''}
          onChange={(e) => {
            setBody(e.target.value);
            touch();
          }}
        />
        {files.length > 0 && (
          <div className="g-files">
            {files.map((f, i) => (
              <span key={`${f.name}-${i}`} className="g-file small">
                <Icon name="clip" size={16} />
                <span className="row-main">
                  <span className="g-file-name ellipsis">{f.name}</span>
                  <span className="g-file-meta">{bytes(f.size)}</span>
                </span>
                <button aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>
                  <Icon name="close" size={14} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="g-compose-foot">
        <button className="icon-btn" aria-label="Attach files" onClick={() => fileInput.current?.click()}>
          <Icon name="clip" size={21} />
        </button>
        <span className={`g-status${error ? ' error' : ''}`}>{error ?? status}</span>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = '';
            touch();
          }}
        />
      </div>
      {leaving && (
        <Sheet onClose={() => setLeaving(false)}>
          <button
            className="sheet-item danger"
            onClick={async () => {
              if (written.current) await api.deleteDraft(draftId.current).catch(() => undefined);
              onClose();
            }}
          >
            <Icon name="trash" size={20} /> Delete Draft
          </button>
          <button
            className="sheet-item"
            onClick={async () => {
              await api
                .saveDraft({ id: draftId.current, to: all.filter(isShip), subject, body, prev: initial.prev })
                .catch(() => undefined);
              onClose();
            }}
          >
            <GIcon name="draft" /> Save Draft
          </button>
        </Sheet>
      )}
    </Overlay>
  );
}

/** Mail's own glyphs, beside the app's Icon set. */
export function GIcon({ name, size = 22 }: { name: string; size?: number }) {
  const paths: Record<string, string> = {
    inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.5 5.1L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z',
    send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
    archive: 'M21 8v13H3V8M1 3h22v5H1zM10 12h4',
    mails: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6',
    draft: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M12 18v-6M9 15h6',
    tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8zM7 7h.01',
    unread: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6',
    'reply-all': 'M7 17l-5-5 5-5M12 17l-5-5 5-5M7 12h9a5 5 0 0 1 5 5v2',
    forward: 'M15 17l5-5-5-5M20 12H9a5 5 0 0 0-5 5v2',
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}>
      <path d={paths[name]} />
    </svg>
  );
}
