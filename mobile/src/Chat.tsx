import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { type Contact, type Convo, type Msg, acceptDm, getOur, react, send } from './data';
import { ConvoAvatar, titleOf } from './Inbox';
import { Avatar, Fragments, Icon, fragmentsText, nameOf, timeLabel } from './components';

const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🔥'];

/** One conversation, like Realm's chat log. */
export function Chat({
  convo,
  msgs,
  contacts,
  loading,
  onBack,
  onSent,
  onAccepted,
}: {
  convo: Convo;
  msgs: Msg[];
  contacts: Record<string, Contact>;
  loading: boolean;
  onBack: () => void;
  onSent: (m: Msg) => void;
  onAccepted: () => void;
}) {
  const our = getOur();
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [menu, setMenu] = useState<Msg | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const [error, setError] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const atBottom = useRef(true);
  const group = convo.whom.kind !== 'dm';

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [msgs.length, loading]);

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

  const submit = async () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    const quoting = replyTo;
    setReplyTo(null);
    setError('');
    atBottom.current = true;
    const temp: Msg = {
      id: `pending-${Date.now()}`,
      author: our,
      sent: Date.now(),
      fragments: [{ plain: body }],
      cite: quoting ? { msgTime: quoting.id } : null,
      reacts: {},
      replies: 0,
      pending: true,
    };
    onSent(temp);
    try {
      await send(convo, body, quoting ?? undefined);
      if (convo.invited) onAccepted();
    } catch {
      setError('Your ship didn’t take that message. It wasn’t sent.');
      setText(body);
    }
    inputRef.current?.focus();
  };

  const byId = new Map(msgs.map((m) => [m.id, m]));
  const citedMsg = (m: Msg) => {
    if (!m.cite) return null;
    const t = m.cite.msgTime;
    return byId.get(t) ?? msgs.find((x) => x.id.endsWith(`/${t}`) || x.id === t) ?? null;
  };

  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={24} />
        </button>
        <ConvoAvatar c={convo} contacts={contacts} size={32} />
        <div className="bar-title col">
          <span className="ellipsis">{titleOf(convo, contacts)}</span>
          {convo.subtitle && <span className="bar-sub ellipsis">{convo.subtitle}</span>}
          {convo.whom.kind === 'dm' && contacts[convo.whom.ship]?.nickname && (
            <span className="bar-sub ellipsis">{convo.whom.ship}</span>
          )}
        </div>
      </header>

      <div
        className="log"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {loading && !msgs.length && <div className="empty"><span className="spinner dark" /></div>}
        {!loading && !msgs.length && <div className="empty">No messages yet. Say hello.</div>}
        {msgs.map((m, i) => {
          const prev = msgs[i - 1];
          const mine = m.author === our;
          const first = !prev || prev.author !== m.author || m.sent - prev.sent > 5 * 60 * 1000;
          const day = !prev || new Date(prev.sent).toDateString() !== new Date(m.sent).toDateString();
          const cited = citedMsg(m);
          const reactCounts = Object.values(m.reacts).reduce<Record<string, number>>((a, r) => {
            a[r] = (a[r] ?? 0) + 1;
            return a;
          }, {});
          return (
            <div key={m.id}>
              {day && <div className="day">{new Date(m.sent).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}</div>}
              <div className={`msg ${mine ? 'mine' : ''} ${first ? 'first' : ''}`}>
                {!mine && group && (
                  <div className="msg-avatar">
                    {first && <Avatar ship={m.author} contact={contacts[m.author]} size={28} radius={6} />}
                  </div>
                )}
                <div className="msg-col">
                  {!mine && group && first && <div className="msg-author">{nameOf(m.author, contacts)}</div>}
                  <div
                    className={`bubble ${m.pending ? 'pending' : ''}`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (!m.pending) setMenu(m);
                    }}
                  >
                    {m.cite && (
                      <div className="cite">
                        {cited ? (
                          <>
                            <b>{nameOf(cited.author, contacts)}</b> {fragmentsText(cited.fragments).slice(0, 120)}
                          </>
                        ) : (
                          'Reply'
                        )}
                      </div>
                    )}
                    <Fragments fragments={m.fragments} contacts={contacts} onImage={setViewer} />
                    <span className="msg-time">{timeLabel(m.sent).includes(':') ? timeLabel(m.sent) : new Date(m.sent).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                  </div>
                  {Object.keys(reactCounts).length > 0 && (
                    <div className="reacts">
                      {Object.entries(reactCounts).map(([r, n]) => (
                        <button
                          key={r}
                          className={`react ${m.reacts[our] === r ? 'own' : ''}`}
                          onClick={() => react(convo, m, m.reacts[our] === r ? null : r).catch(() => undefined)}
                        >
                          {glyph(r)} {n > 1 ? n : ''}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.replies > 0 && <div className="thread-note">{m.replies} {m.replies === 1 ? 'reply' : 'replies'} in thread</div>}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {convo.invited ? (
        <div className="invite-bar">
          <span>{titleOf(convo, contacts)} wants to chat with you.</span>
          <div className="invite-actions">
            <button className="btn ghost" onClick={() => acceptDm(convo, false).then(onBack)}>Decline</button>
            <button className="btn" onClick={() => acceptDm(convo, true).then(onAccepted)}>Accept</button>
          </div>
        </div>
      ) : (
        <div className="composer">
          {error && <div className="composer-error">{error}</div>}
          {replyTo && (
            <div className="replying">
              <span className="ellipsis">
                Replying to <b>{nameOf(replyTo.author, contacts)}</b>: {fragmentsText(replyTo.fragments)}
              </span>
              <button className="icon-btn" aria-label="Cancel reply" onClick={() => setReplyTo(null)}>
                <Icon name="close" size={18} />
              </button>
            </div>
          )}
          <div className="composer-row">
            <textarea
              ref={inputRef}
              rows={1}
              placeholder="Message"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
              }}
            />
            <button className="send" aria-label="Send" disabled={!text.trim()} onClick={submit}>
              <Icon name="send" size={20} />
            </button>
          </div>
        </div>
      )}

      {menu && (
        <div className="sheet-back" onClick={() => setMenu(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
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
            <button
              className="sheet-item"
              onClick={() => {
                navigator.clipboard?.writeText(fragmentsText(menu.fragments)).catch(() => undefined);
                setMenu(null);
              }}
            >
              Copy text
            </button>
          </div>
        </div>
      )}

      {viewer && (
        <div className="viewer" onClick={() => setViewer(null)}>
          <img src={viewer} alt="" />
        </div>
      )}
    </div>
  );
}

/** Tlon keeps reactions as glyphs, older ones as :shortcodes:. */
function glyph(r: string) {
  const codes: Record<string, string> = {
    ':+1:': '👍', ':thumbsup:': '👍', ':heart:': '❤️', ':joy:': '😂', ':open_mouth:': '😮',
    ':cry:': '😢', ':fire:': '🔥', ':-1:': '👎', ':pray:': '🙏', ':tada:': '🎉', ':eyes:': '👀',
  };
  return codes[r] ?? r;
}
