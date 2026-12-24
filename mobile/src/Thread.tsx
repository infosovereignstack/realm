import { titleOf } from './Inbox';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import {
  type Contact,
  type Convo,
  type Msg,
  deleteReply,
  getOur,
  sendReply,
  draftFragments,
} from './data';
import {
  Avatar,
  Fragments,
  Icon,
  fragmentsText,
  nameOf,
  timeLabel,
} from './components';
import { RefCards } from './RefCards';
import { Mentions, pickMention } from './Mentions';
import { onBack as onBackKey } from './back';

/**
 * A message's thread, or a note's or gallery item's comments: the post on top,
 * the replies under it, and a box to answer in.
 */
export function Thread({
  convo,
  parent,
  contacts,
  members,
  title,
  onBack,
  onReplies,
}: {
  convo: Convo;
  parent: Msg;
  contacts: Record<string, Contact>;
  members: string[];
  title: string;
  onBack: () => void;
  /** changes the parent's replies */
  onReplies: (fn: (list: Msg[]) => Msg[]) => void;
}) {
  const our = getOur();
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState<Msg | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const replies = parent.thread ?? [];
  useEffect(() => (menu ? onBackKey(() => setMenu(null)) : undefined), [menu]);
  useEffect(() => (viewer ? onBackKey(() => setViewer(null)) : undefined), [viewer]);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [replies.length]);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  const submit = async () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    setError('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
    const temp: Msg = {
      id: `pending-${Date.now()}`,
      author: our,
      sent: Date.now(),
      fragments: draftFragments(body),
      cite: null,
      reacts: {},
      replies: 0,
      pending: true,
      parent: parent.id,
    };
    onReplies((list) => [...list, temp]);
    try {
      await sendReply(convo, parent, body);
    } catch {
      onReplies((list) =>
        list.map((r) =>
          r.id === temp.id ? { ...r, pending: false, failed: 'Not sent.' } : r
        )
      );
      setText(body);
      setError('Your ship didn’t take that reply.');
    }
  };

  const remove = async (r: Msg) => {
    setMenu(null);
    onReplies((list) => list.filter((x) => x.id !== r.id));
    if (r.pending || r.failed) return;
    try {
      await deleteReply(convo, parent, r);
    } catch {
      onReplies((list) =>
        [...list, r].sort((a, b) => a.sent - b.sent)
      );
      setError('Your ship didn’t delete that reply.');
    }
  };

  const row = (m: Msg, top = false) => (
    <div
      key={m.id}
      className={`thread-row ${top ? 'top' : ''} ${m.failed ? 'failed' : ''}`}
      onContextMenu={(e) => {
        e.preventDefault();
        if (!top) setMenu(m);
      }}
      onClick={() => m.failed && setMenu(m)}
    >
      <Avatar ship={m.author} contact={contacts[m.author]} size={30} radius={6} />
      <div className="thread-body">
        <div className="thread-head">
          <b>{nameOf(m.author, contacts)}</b>
          <span>
            {m.pending ? 'sending…' : timeLabel(m.sent)}
            {m.edited ? ' · edited' : ''}
          </span>
        </div>
        {top && m.title && <div className="thread-title">{m.title}</div>}
        {top && m.image && (
          <img className="thread-image" src={m.image} alt="" onClick={() => setViewer(m.image!)} />
        )}
        <RefCards refs={m.refs} />
        <Fragments fragments={m.fragments} contacts={contacts} onImage={setViewer} />
        {m.failed && <div className="msg-failed">⚠ {m.failed}</div>}
      </div>
    </div>
  );

  return (
    <div className="screen window thread">
      <header className="bar">
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={24} />
        </button>
        <div className="bar-title col">
          <span className="ellipsis">{title}</span>
          <span className="bar-sub ellipsis">{titleOf(convo, contacts)}</span>
        </div>
      </header>
      <div className="log" ref={listRef}>
        <div className="log-inner">
          {row(parent, true)}
          <div className="thread-count">
            {replies.length
              ? `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`
              : title === 'Comments'
              ? 'No comments yet.'
              : 'No replies yet.'}
          </div>
          {replies.map((r) => row(r))}
        </div>
      </div>
      <div className="composer">
        {error && <div className="composer-error">{error}</div>}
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
        <div className="composer-row">
          <textarea
            ref={inputRef}
            rows={1}
            placeholder={title === 'Comments' ? 'Comment' : 'Reply'}
            value={text}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart ?? e.target.value.length);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
            }}
          />
          <button className="send" aria-label="Send" disabled={!text.trim()} onClick={submit}>
            <Icon name="send" size={20} />
          </button>
        </div>
      </div>

      {menu && (
        <div className="sheet-back" onClick={() => setMenu(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            {menu.failed && <div className="sheet-note">{menu.failed}</div>}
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
            {menu.author === our && !menu.pending && (
              <button className="sheet-item danger" onClick={() => remove(menu)}>
                <Icon name="trash" size={18} /> Delete
              </button>
            )}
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
