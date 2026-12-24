import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import {
  type Attachment,
  type Contact,
  type Convo,
  type Msg,
  acceptDm,
  canEdit,
  deleteMsg,
  editMsg,
  getOur,
  react,
  send,
  draftFragments,
} from './data';
import { type SharedItems, Ship } from './ship';
import { onBack as onBackKey } from './back';
import { Thread } from './Thread';
import { RefCards } from './RefCards';
import { withoutAnswered } from './refs';
import { Mentions, pickMention } from './Mentions';
import { ConvoAvatar, titleOf } from './Inbox';
import {
  Avatar,
  Fragments,
  Icon,
  fragmentsText,
  nameOf,
  timeLabel,
} from './components';

const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🔥'];
const MAX_BYTES = 50 * 1024 * 1024;

/** A file on its way into the message: uploading, uploaded, or failed. */
type Pending = {
  key: string;
  name: string;
  preview: string | null;
  image: boolean;
  width?: number;
  height?: number;
  url?: string;
  error?: string;
};

/** One conversation, like Realm's chat log. */
export function Chat({
  convo,
  msgs,
  contacts,
  loading,
  unread,
  onBack,
  onSent,
  onChange,
  onAccepted,
  onCall,
  members = [],
  canLoadOlder = false,
  onLoadOlder,
  onProfile,
  draft,
}: {
  convo: Convo;
  msgs: Msg[];
  contacts: Record<string, Contact>;
  loading: boolean;
  /** who can be mentioned here */
  members?: string[];
  /** there's more before the oldest message shown */
  canLoadOlder?: boolean;
  onLoadOlder?: () => Promise<void>;
  /** show a ship's profile */
  onProfile?: (ship: string) => void;
  /** shared from another app: put in the composer, ready to send */
  draft?: SharedItems | null;
  /** what was unread when the chat opened: the line goes above it */
  unread: { count: number; from: string | null } | null;
  onBack: () => void;
  onSent: (m: Msg) => void;
  /** changes the messages shown (a failed send, an edit, a delete) */
  onChange: (fn: (list: Msg[]) => Msg[]) => void;
  onAccepted: () => void;
  /** call this DM's pal over %trunk; absent where calls can't be made */
  onCall?: () => void;
}) {
  const our = getOur();
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [threadOf, setThreadOf] = useState<string | null>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  /** scrolled away from the newest: the small jump button shows, with a dot for new ones */
  const [away, setAway] = useState(false);
  const [newBelow, setNewBelow] = useState(false);
  /** where the log was, while older messages go in above */
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const lastId = useRef<string | null>(null);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [menu, setMenu] = useState<Msg | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  /** what each message we're sending was made of, to send it again */
  const outbox = useRef(
    new Map<string, { body: string; quoting: Msg | null; attachments: Attachment[] }>()
  );
  const [viewer, setViewer] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [files, setFiles] = useState<Pending[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploading = files.some((f) => !f.url && !f.error);
  const ready = files.filter((f) => f.url);
  const listRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const atBottom = useRef(true);
  const group = convo.whom.kind !== 'dm';

  // the unread line: decided once, when the messages first arrive, and kept
  const divider = useRef<string | null | undefined>(undefined);
  if (divider.current === undefined && !loading && msgs.length)
    divider.current = firstUnread(msgs, unread, our);
  const placed = useRef(false);
  // …faint, and after ten seconds it fades away, the messages closing up softly
  const [lineFade, setLineFade] = useState<'shown' | 'fading' | 'gone'>('shown');
  const line = divider.current;
  useEffect(() => {
    if (!line) return;
    const a = setTimeout(() => setLineFade('fading'), 10_000);
    const b = setTimeout(() => setLineFade('gone'), 13_000);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [line]);

  // something shared to Realm: its text in the box, its files uploading
  useEffect(() => {
    if (!draft) return;
    if (draft.text) setText(draft.text);
    for (const f of draft.files) {
      const key = `share-${f.id}-${Date.now()}`;
      const image = f.type.startsWith('image/');
      setFiles((fs) => [
        ...fs,
        { key, name: f.name, preview: f.preview ?? null, image, error: f.error },
      ]);
      if (f.error) continue;
      Ship.uploadShared({ id: f.id })
        .then(({ url }) =>
          setFiles((fs) =>
            fs.map((x) => (x.key === key ? { ...x, url, width: f.width, height: f.height } : x))
          )
        )
        .catch((e: any) => {
          setFiles((fs) => fs.map((x) => (x.key === key ? { ...x, error: 'Not uploaded' } : x)));
          setError(
            e?.code === 'no-storage'
              ? 'To send files, set up S3 storage for your ship in Tlon’s settings (Storage).'
              : e?.message || 'The upload failed.'
          );
        });
    }
  }, [draft]);

  const toBottom = () => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    // a newer message arrived while scrolled up: mark the jump button
    const newest = msgs[msgs.length - 1];
    if (newest && lastId.current && newest.id !== lastId.current) {
      if (!atBottom.current && newest.author !== our) setNewBelow(true);
    }
    lastId.current = newest?.id ?? null;
    // older messages went in above: keep what was on screen where it was
    if (anchor.current) {
      const a = anchor.current;
      anchor.current = null;
      el.scrollTop = a.top + (el.scrollHeight - a.height);
      return;
    }
    if (!placed.current && divider.current !== undefined) {
      placed.current = true;
      // with unread messages: open at the first one, a little of what came before above it
      const line = el.querySelector<HTMLElement>('.unread-line');
      if (line) {
        el.scrollTop = Math.max(0, line.offsetTop - 72);
        atBottom.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        return;
      }
    }
    if (atBottom.current) toBottom();
  }, [msgs.length, msgs[0]?.id, msgs[msgs.length - 1]?.id, loading]);

  const loadOlder = async () => {
    const el = listRef.current;
    if (!el || !onLoadOlder || olderBusy || !canLoadOlder) return;
    setOlderBusy(true);
    anchor.current = { height: el.scrollHeight, top: el.scrollTop };
    try {
      await onLoadOlder();
    } finally {
      setOlderBusy(false);
      // nothing came: don't leave the anchor for the next change
      requestAnimationFrame(() => {
        anchor.current = null;
      });
    }
  };

  // a thread, a menu or a picture open: back closes it first
  useEffect(() => (threadOf ? onBackKey(() => setThreadOf(null)) : undefined), [threadOf]);
  useEffect(() => (menu ? onBackKey(() => setMenu(null)) : undefined), [menu]);
  useEffect(
    () => (confirmDelete ? onBackKey(() => setConfirmDelete(null)) : undefined),
    [confirmDelete]
  );
  useEffect(() => (viewer ? onBackKey(() => setViewer(null)) : undefined), [viewer]);

  const jump = () => {
    const el = listRef.current;
    if (!el) return;
    atBottom.current = true;
    setNewBelow(false);
    setAway(false);
    // instant: a smooth scroll reads as 'scrolled up' midway and stops following new ones
    el.scrollTop = el.scrollHeight;
  };

  // pictures and previews load after the messages, growing the log: stay at the bottom
  useEffect(() => {
    const inner = innerRef.current;
    if (!inner || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) toBottom();
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);

  // keep the newest message in view when the keyboard opens
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const el = listRef.current;
      if (el && atBottom.current) el.scrollTop = el.scrollHeight;
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  const pick = async (list: FileList | null) => {
    if (!list) return;
    setError('');
    for (const file of Array.from(list)) {
      const key = `${Date.now()}-${Math.random()}`;
      const image = file.type.startsWith('image/');
      const preview = image ? URL.createObjectURL(file) : null;
      const item: Pending = { key, name: file.name || 'file', preview, image };
      setFiles((fs) => [...fs, item]);
      const update = (p: Partial<Pending>) =>
        setFiles((fs) => fs.map((f) => (f.key === key ? { ...f, ...p } : f)));
      if (file.size > MAX_BYTES) {
        update({ error: 'Too large (50 MB at most)' });
        continue;
      }
      try {
        const size = image && preview ? await measure(preview) : null;
        const data = await base64(file);
        const ext =
          (file.name.includes('.')
            ? file.name.split('.').pop()
            : file.type.split('/')[1]) ?? '';
        const { url } = await Ship.upload({
          data,
          contentType: file.type,
          ext: ext.toLowerCase().replace(/[^a-z0-9]/g, ''),
        });
        update({ url, width: size?.width, height: size?.height });
      } catch (e: any) {
        const msg =
          e?.code === 'no-storage'
            ? e?.message && e.message !== 'no-storage'
              ? e.message
              : 'To send files, set up S3 storage for your ship in Tlon’s settings (Storage).'
            : e?.message || 'The upload failed.';
        update({ error: 'Not uploaded' });
        setError(msg);
      }
    }
  };

  const unpick = (key: string) =>
    setFiles((fs) => {
      const f = fs.find((x) => x.key === key);
      if (f?.preview) URL.revokeObjectURL(f.preview);
      return fs.filter((x) => x.key !== key);
    });

  const deliver = async (
    tempId: string,
    body: string,
    quoting: Msg | null,
    attachments: Attachment[]
  ) => {
    try {
      await send(convo, body, quoting ?? undefined, attachments);
      outbox.current.delete(tempId);
      if (convo.invited) onAccepted();
    } catch (e: any) {
      const why =
        e?.code === 'timeout'
          ? 'Your ship didn’t confirm this message. It may still arrive.'
          : 'Not sent.';
      onChange((list) =>
        list.map((m) =>
          m.id === tempId ? { ...m, pending: false, failed: why } : m
        )
      );
    }
  };

  const retry = (m: Msg) => {
    const o = outbox.current.get(m.id);
    if (!o) return;
    onChange((list) =>
      list.map((x) =>
        x.id === m.id ? { ...x, pending: true, failed: undefined } : x
      )
    );
    deliver(m.id, o.body, o.quoting, o.attachments);
  };

  const saveEdit = async () => {
    const m = editing;
    const body = text.trim();
    if (!m || !body) return;
    setEditing(null);
    setText('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
    const before = m.fragments;
    onChange((list) =>
      list.map((x) =>
        x.id === m.id ? { ...x, fragments: [{ plain: body }], edited: true } : x
      )
    );
    try {
      const fragments = await editMsg(convo, m, body);
      onChange((list) =>
        list.map((x) => (x.id === m.id ? { ...x, fragments } : x))
      );
    } catch {
      onChange((list) =>
        list.map((x) => (x.id === m.id ? { ...x, fragments: before } : x))
      );
      setError('Your ship didn’t take the edit.');
    }
  };

  const remove = async (m: Msg) => {
    setConfirmDelete(null);
    setMenu(null);
    if (m.failed || m.pending) {
      // never reached the ship: just forget it
      outbox.current.delete(m.id);
      onChange((list) => list.filter((x) => x.id !== m.id));
      return;
    }
    const index = msgs.findIndex((x) => x.id === m.id);
    onChange((list) => list.filter((x) => x.id !== m.id));
    try {
      await deleteMsg(convo, m);
    } catch {
      // put it back where it was
      onChange((list) =>
        list.some((x) => x.id === m.id)
          ? list
          : [...list.slice(0, index), m, ...list.slice(index)]
      );
      setError('Your ship didn’t delete that message.');
    }
  };

  const submit = async () => {
    if (editing) return saveEdit();
    const body = text.trim();
    if ((!body && !ready.length) || uploading) return;
    const attachments: Attachment[] = ready.map((f) => ({
      url: f.url!,
      image: f.image,
      width: f.width,
      height: f.height,
    }));
    files.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
    setFiles([]);
    setText('');
    const quoting = replyTo;
    setReplyTo(null);
    setError('');
    atBottom.current = true;
    const temp: Msg = {
      id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      author: our,
      sent: Date.now(),
      fragments: [
        ...attachments.map((a) =>
          a.image ? { image: a.url } : { link: a.url }
        ),
        ...(body ? draftFragments(body) : []),
      ],
      cite: quoting ? { msgTime: quoting.id } : null,
      reacts: {},
      replies: 0,
      pending: true,
    };
    onSent(temp);
    outbox.current.set(temp.id, { body, quoting, attachments });
    if (inputRef.current) inputRef.current.style.height = 'auto';
    inputRef.current?.focus();
    await deliver(temp.id, body, quoting, attachments);
  };

  const byId = new Map(msgs.map((m) => [m.id, m]));
  const citedMsg = (m: Msg) => {
    if (!m.cite) return null;
    const t = m.cite.msgTime;
    return (
      byId.get(t) ??
      msgs.find((x) => x.id.endsWith(`/${t}`) || x.id === t) ??
      null
    );
  };

  /** a DM's or group DM's older message: only here, so there's nowhere to fetch it from */
  const inChat = (m: Msg) => (m.cite?.nest ?? '').split('/').length !== 3;

  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={24} />
        </button>
        <button
          className="sigil-btn"
          aria-label="Profile"
          disabled={convo.whom.kind !== 'dm'}
          onClick={() =>
            convo.whom.kind === 'dm' && onProfile?.(convo.whom.ship)
          }
        >
          <ConvoAvatar c={convo} contacts={contacts} size={32} />
        </button>
        <div
          className="bar-title col"
          onClick={() =>
            convo.whom.kind === 'dm' && onProfile?.(convo.whom.ship)
          }
        >
          <span className="ellipsis">{titleOf(convo, contacts)}</span>
          {convo.subtitle && (
            <span className="bar-sub ellipsis">{convo.subtitle}</span>
          )}
          {convo.whom.kind === 'dm' && contacts[convo.whom.ship]?.nickname && (
            <span className="bar-sub ellipsis">{convo.whom.ship}</span>
          )}
        </div>
        {convo.whom.kind === 'dm' && !convo.invited && (
          <button
            className="icon-btn"
            aria-label="Call"
            onClick={() =>
              onCall
                ? onCall()
                : setError(
                    'Calls need %trunk on your ship. Realm for desktop installs it; or install it from ~ricsul-bilwyt.'
                  )
            }
          >
            <Icon name="phone" size={22} />
          </button>
        )}
      </header>

      <div
        className="log"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
          atBottom.current = gap < 80;
          const far = gap > el.clientHeight * 0.75;
          if (far !== away) setAway(far);
          if (atBottom.current && newBelow) setNewBelow(false);
          if (el.scrollTop < 400 && placed.current) loadOlder();
        }}
      >
        <div className="log-inner" ref={innerRef}>
        {(olderBusy || (canLoadOlder && msgs.length > 0)) && (
          <div className="older">
            {olderBusy ? <span className="spinner dark" /> : null}
          </div>
        )}
        {loading && !msgs.length && (
          <div className="empty">
            <span className="spinner dark" />
          </div>
        )}
        {!loading && !msgs.length && (
          <div className="empty">No messages yet. Say hello.</div>
        )}
        {msgs.map((m, i) => {
          const prev = msgs[i - 1];
          const mine = m.author === our;
          const first =
            !prev ||
            prev.author !== m.author ||
            m.sent - prev.sent > 5 * 60 * 1000;
          const day =
            !prev ||
            new Date(prev.sent).toDateString() !==
              new Date(m.sent).toDateString();
          const cited = citedMsg(m);
          const reactCounts = Object.values(m.reacts).reduce<
            Record<string, number>
          >((a, r) => {
            a[r] = (a[r] ?? 0) + 1;
            return a;
          }, {});
          return (
            <div key={m.id}>
              {m.id === divider.current && lineFade !== 'gone' && (
                <div className={`unread-line${lineFade === 'fading' ? ' fading' : ''}`}>
                  <span>Unread messages</span>
                </div>
              )}
              {day && (
                <div className="day">
                  {new Date(m.sent).toLocaleDateString([], {
                    weekday: 'long',
                    month: 'short',
                    day: 'numeric',
                  })}
                </div>
              )}
              <div
                className={`msg ${mine ? 'mine' : ''} ${first ? 'first' : ''}`}
              >
                {!mine && group && (
                  <div
                    className="msg-avatar"
                    onClick={() => first && onProfile?.(m.author)}
                  >
                    {first && (
                      <Avatar
                        ship={m.author}
                        contact={contacts[m.author]}
                        size={28}
                        radius={6}
                      />
                    )}
                  </div>
                )}
                <div className="msg-col">
                  {!mine && group && first && (
                    <div className="msg-author">
                      {nameOf(m.author, contacts)}
                    </div>
                  )}
                  <div
                    className={`bubble ${m.failed ? 'failed' : ''}`}
                    onClick={() => m.failed && setMenu(m)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenu(m);
                    }}
                  >
                    {m.cite && (cited || inChat(m)) && (
                      <div className="cite">
                        {cited ? (
                          <>
                            <b>{nameOf(cited.author, contacts)}</b>{' '}
                            {fragmentsText(cited.fragments).slice(0, 120)}
                          </>
                        ) : (
                          'Reply'
                        )}
                      </div>
                    )}
                    <RefCards refs={m.cite && (cited || inChat(m)) ? withoutAnswered(m.refs) : m.refs} />
                    <Fragments
                      fragments={m.fragments}
                      contacts={contacts}
                      onImage={setViewer}
                    />
                    <span className="msg-time">
                      {m.edited && 'edited · '}
                      {timeLabel(m.sent).includes(':')
                        ? timeLabel(m.sent)
                        : new Date(m.sent).toLocaleTimeString([], {
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                    </span>
                  </div>
                  {m.failed && (
                    <button
                      className="msg-failed"
                      onClick={() => setMenu(m)}
                    >
                      ⚠ {m.failed} Tap for options.
                    </button>
                  )}
                  {Object.keys(reactCounts).length > 0 && (
                    <div className="reacts">
                      {Object.entries(reactCounts).map(([r, n]) => (
                        <button
                          key={r}
                          className={`react ${
                            m.reacts[our] === r ? 'own' : ''
                          }`}
                          onClick={() =>
                            react(
                              convo,
                              m,
                              m.reacts[our] === r ? null : r
                            ).catch(() => undefined)
                          }
                        >
                          {glyph(r)} {n > 1 ? n : ''}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.replies > 0 && (
                    <button
                      className="thread-note"
                      onClick={() => setThreadOf(m.id)}
                    >
                      {m.replies} {m.replies === 1 ? 'reply' : 'replies'} ›
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        </div>
        <div className="jump-wrap">
          <button
            className={`jump ${away || newBelow ? 'shown' : ''} ${newBelow ? 'new' : ''}`}
            aria-label="Jump to the newest message"
            tabIndex={away || newBelow ? 0 : -1}
            onClick={jump}
          >
            <Icon name="down" size={18} />
          </button>
        </div>
      </div>

      {convo.invited ? (
        <div className="invite-bar">
          <span>{titleOf(convo, contacts)} wants to chat with you.</span>
          <div className="invite-actions">
            <button
              className="btn ghost"
              onClick={() => acceptDm(convo, false).then(onBack)}
            >
              Decline
            </button>
            <button
              className="btn"
              onClick={() => acceptDm(convo, true).then(onAccepted)}
            >
              Accept
            </button>
          </div>
        </div>
      ) : (
        <div className="composer">
          {error && <div className="composer-error">{error}</div>}
          {editing && (
            <div className="replying">
              <span className="ellipsis">
                <b>Editing</b> {fragmentsText(editing.fragments)}
              </span>
              <button
                className="icon-btn"
                aria-label="Cancel edit"
                onClick={() => {
                  setEditing(null);
                  setText('');
                }}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
          )}
          {replyTo && !editing && (
            <div className="replying">
              <span className="ellipsis">
                Replying to <b>{nameOf(replyTo.author, contacts)}</b>:{' '}
                {fragmentsText(replyTo.fragments)}
              </span>
              <button
                className="icon-btn"
                aria-label="Cancel reply"
                onClick={() => setReplyTo(null)}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
          )}
          <Mentions
            text={text}
            caret={caret}
            members={members}
            contacts={contacts}
            our={our}
            onPick={(s) => {
              const n = pickMention(text, caret, s);
              setText(n.text);
              setCaret(n.caret);
              setTimeout(() => {
                inputRef.current?.focus();
                inputRef.current?.setSelectionRange(n.caret, n.caret);
              }, 0);
            }}
          />
          {files.length > 0 && (
            <div className="attachments">
              {files.map((f) => (
                <div
                  key={f.key}
                  className={`attachment ${f.error ? 'failed' : ''}`}
                >
                  {f.preview ? (
                    <img src={f.preview} alt="" />
                  ) : (
                    <div className="attachment-file">
                      <Icon name="file" size={22} />
                      <span className="ellipsis">{f.name}</span>
                    </div>
                  )}
                  {!f.url && !f.error && (
                    <span className="attachment-busy">
                      <span className="spinner" />
                    </span>
                  )}
                  {f.error && <span className="attachment-busy">!</span>}
                  <button
                    className="attachment-x"
                    aria-label="Remove"
                    onClick={() => unpick(f.key)}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="composer-row">
            <button
              className="icon-btn attach"
              aria-label="Attach"
              onClick={() => fileRef.current?.click()}
            >
              <Icon name="clip" size={22} />
            </button>
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                pick(e.target.files);
                e.target.value = '';
              }}
            />
            <textarea
              ref={inputRef}
              rows={1}
              placeholder="Message"
              value={text}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
              onChange={(e) => {
                setText(e.target.value);
                setCaret(e.target.selectionStart ?? e.target.value.length);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(
                  e.target.scrollHeight,
                  140
                )}px`;
              }}
            />
            <button
              className="send"
              aria-label={editing ? 'Save' : 'Send'}
              disabled={
                editing
                  ? !text.trim()
                  : (!text.trim() && !ready.length) || uploading
              }
              onClick={submit}
            >
              <Icon name={editing ? 'check' : 'send'} size={20} />
            </button>
          </div>
        </div>
      )}

      {menu && menu.failed && (
        <div className="sheet-back" onClick={() => setMenu(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-note">{menu.failed}</div>
            {outbox.current.has(menu.id) && (
              <button
                className="sheet-item"
                onClick={() => {
                  retry(menu);
                  setMenu(null);
                }}
              >
                <Icon name="send" size={18} /> Send again
              </button>
            )}
            <button className="sheet-item danger" onClick={() => remove(menu)}>
              <Icon name="trash" size={18} /> Delete
            </button>
          </div>
        </div>
      )}

      {menu && !menu.failed && (
        <div className="sheet-back" onClick={() => setMenu(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            {!menu.pending && (
            <div className="quick">
              {QUICK.map((r) => (
                <button
                  key={r}
                  onClick={() => {
                    react(convo, menu, r).catch(() => undefined);
                    setMenu(null);
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
            )}
            {!menu.pending && (
            <button
              className="sheet-item"
              onClick={() => {
                setReplyTo(menu);
                setMenu(null);
                inputRef.current?.focus();
              }}
            >
              <Icon name="reply" size={18} /> Reply
            </button>
            )}
            {!menu.pending && (
              <button
                className="sheet-item"
                onClick={() => {
                  setThreadOf(menu.id);
                  setMenu(null);
                }}
              >
                <Icon name="thread" size={18} /> Reply in thread
              </button>
            )}
            <button
              className="sheet-item"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(fragmentsText(menu.fragments))
                  .catch(() => undefined);
                setMenu(null);
              }}
            >
              <Icon name="copy" size={18} /> Copy text
            </button>
            {canEdit(convo, menu) && (
              <button
                className="sheet-item"
                onClick={() => {
                  setEditing(menu);
                  setReplyTo(null);
                  setText(fragmentsText(menu.fragments));
                  setMenu(null);
                  setTimeout(() => {
                    const t = inputRef.current;
                    if (!t) return;
                    t.focus();
                    t.style.height = 'auto';
                    t.style.height = `${Math.min(t.scrollHeight, 140)}px`;
                  }, 0);
                }}
              >
                <Icon name="edit" size={18} /> Edit
              </button>
            )}
            {menu.author === our && !menu.pending && (
              <button
                className="sheet-item danger"
                onClick={() => {
                  setConfirmDelete(menu);
                  setMenu(null);
                }}
              >
                <Icon name="trash" size={18} /> Delete
              </button>
            )}
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="sheet-back" onClick={() => setConfirmDelete(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-note">
              Delete this message for everyone in the chat?
            </div>
            <button
              className="sheet-item danger"
              onClick={() => remove(confirmDelete)}
            >
              <Icon name="trash" size={18} /> Delete
            </button>
            <button
              className="sheet-item"
              onClick={() => setConfirmDelete(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {viewer && (
        <div className="viewer" onClick={() => setViewer(null)}>
          <img src={viewer} alt="" />
        </div>
      )}

      {threadOf && byId.get(threadOf) && (
        <Thread
          convo={convo}
          parent={byId.get(threadOf)!}
          contacts={contacts}
          members={members}
          title="Thread"
          onBack={() => setThreadOf(null)}
          onReplies={(fn) => {
            const id = threadOf;
            onChange((list) =>
              list.map((m) => {
                if (m.id !== id) return m;
                const thread = fn(m.thread ?? []);
                return { ...m, thread, replies: thread.filter((r) => !r.failed).length };
              })
            );
          }}
        />
      )}
    </div>
  );
}

/**
 * The message the unread line goes above: %activity's oldest unread one,
 * else counting back [count] messages from others. None if all is read.
 */
function firstUnread(
  msgs: Msg[],
  unread: { count: number; from: string | null } | null,
  our: string
): string | null {
  if (!unread || unread.count <= 0) return null;
  if (unread.from) {
    const m = msgs.find((x) => x.id === unread.from);
    if (m) return m.id;
  }
  let i = msgs.length;
  let n = 0;
  while (i > 0 && n < unread.count) {
    i--;
    if (msgs[i].author !== our) n++;
  }
  // everything we have is unread: the line would only sit on top
  return n && msgs[i] && msgs[i].author !== our ? msgs[i].id : null;
}

/** Tlon keeps reactions as glyphs, older ones as :shortcodes:. */
function glyph(r: string) {
  const codes: Record<string, string> = {
    ':+1:': '👍',
    ':thumbsup:': '👍',
    ':heart:': '❤️',
    ':joy:': '😂',
    ':open_mouth:': '😮',
    ':cry:': '😢',
    ':fire:': '🔥',
    ':-1:': '👎',
    ':pray:': '🙏',
    ':tada:': '🎉',
    ':eyes:': '👀',
  };
  return codes[r] ?? r;
}

function base64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** An image's size, which Tlon keeps with it (the desktop measures too). */
function measure(
  src: string
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () =>
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
