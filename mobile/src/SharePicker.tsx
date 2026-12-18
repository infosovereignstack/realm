import { useMemo, useState } from 'react';

import { type Contact, type Convo, channelKind } from './data';
import type { SharedItems } from './ship';
import { ConvoAvatar, titleOf } from './Inbox';
import { Icon } from './components';

/** Shared from another app: which conversation does it go to? */
export function SharePicker({
  share,
  convos,
  contacts,
  onPick,
  onCancel,
}: {
  share: SharedItems;
  convos: Convo[];
  contacts: Record<string, Contact>;
  onPick: (c: Convo) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  // where a message can go: DMs, group chats and chat channels
  const list = useMemo(
    () =>
      convos
        .filter((c) => !c.invited && channelKind(c) === 'chat')
        .filter(
          (c) =>
            !q ||
            [titleOf(c, contacts), c.subtitle ?? '', c.peer ?? ''].some((s) =>
              s.toLowerCase().includes(q)
            )
        ),
    [convos, contacts, q]
  );
  const n = share.files.length;
  const what = n
    ? `${n} ${share.files.every((f) => f.type.startsWith('image/')) ? (n === 1 ? 'picture' : 'pictures') : n === 1 ? 'file' : 'files'}`
    : 'text';
  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Cancel" onClick={onCancel}>
          <Icon name="close" size={22} />
        </button>
        <div className="bar-title col">
          <span>Send to…</span>
          <span className="bar-sub ellipsis">Sharing {what}</span>
        </div>
      </header>
      <div className="share-preview">
        {share.files.map((f) =>
          f.preview ? (
            <img key={f.id} src={f.preview} alt="" />
          ) : (
            <span key={f.id} className="share-file">
              <Icon name="file" size={20} />
              <span className="ellipsis">{f.name}</span>
            </span>
          )
        )}
        {share.text && <div className="share-text">{share.text}</div>}
      </div>
      <div className="search-row">
        <div className="search">
          <Icon name="search" size={18} />
          <input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>
      <div className="list">
        {!list.length && <div className="empty">{q ? 'No matches' : 'No conversations yet'}</div>}
        {list.map((c) => (
          <button key={c.path} className="row" onClick={() => onPick(c)}>
            <ConvoAvatar c={c} contacts={contacts} size={40} />
            <div className="row-main">
              <div className="row-title ellipsis">{titleOf(c, contacts)}</div>
              {c.subtitle && <div className="row-sub ellipsis">{c.subtitle}</div>}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
