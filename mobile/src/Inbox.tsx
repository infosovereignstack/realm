import { useMemo, useState } from 'react';

import type { Contact, Convo } from './data';
import { getOur } from './data';
import { Avatar, Icon, nameOf, timeLabel } from './components';

/** The conversations, as Realm's chat menu lists them. */
export function Inbox({
  convos,
  contacts,
  previews,
  status,
  loading,
  needsSetup,
  onOpen,
  onSettings,
}: {
  convos: Convo[];
  contacts: Record<string, Contact>;
  previews: Record<string, string>;
  status: string;
  loading: boolean;
  needsSetup: boolean;
  onOpen: (c: Convo) => void;
  onSettings: () => void;
}) {
  const [query, setQuery] = useState('');
  const our = getOur();

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return convos;
    return convos.filter((c) =>
      [titleOf(c, contacts), c.subtitle ?? '', c.peer ?? ''].some((s) => s.toLowerCase().includes(q))
    );
  }, [query, convos, contacts]);

  return (
    <div className="screen window">
      <header className="bar">
        <Avatar ship={our} contact={contacts[our]} size={32} radius={6} />
        <div className="bar-title">
          Messages
          <span className={`dot ${status}`} title={status} />
        </div>
        <button className="icon-btn" aria-label="Settings" onClick={onSettings}>
          <Icon name="gear" size={22} />
        </button>
      </header>

      {needsSetup && (
        <button className="setup-banner" onClick={onSettings}>
          Finish setting up notifications so messages reach you while Realm is closed →
        </button>
      )}

      <div className="search">
        <Icon name="search" size={18} />
        <input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      <div className="list">
        {loading && !convos.length && <div className="empty"><span className="spinner dark" /></div>}
        {!loading && !shown.length && <div className="empty">{query ? 'No matches' : 'No conversations yet'}</div>}
        {shown.map((c) => (
          <button key={c.path} className="row" onClick={() => onOpen(c)}>
            <ConvoAvatar c={c} contacts={contacts} />
            <div className="row-main">
              <div className="row-top">
                <span className="row-title">{titleOf(c, contacts)}</span>
                <span className="row-time">{timeLabel(c.recency)}</span>
              </div>
              <div className="row-bottom">
                <span className="row-sub">
                  {c.invited
                    ? 'Wants to chat with you'
                    : previews[c.path] ?? (c.subtitle ? c.subtitle : c.peer && contacts[c.peer]?.nickname ? c.peer : '')}
                </span>
                {c.unread > 0 && <span className="badge">{c.unread > 99 ? '99+' : c.unread}</span>}
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function titleOf(c: Convo, contacts: Record<string, Contact>) {
  if (c.whom.kind === 'dm') return nameOf(c.whom.ship, contacts);
  if (c.whom.kind === 'club' && !c.title.includes(',')) return c.title;
  if (c.whom.kind === 'club') {
    const others = (c.members ?? []).filter((s) => s !== getOur());
    return others.map((s) => nameOf(s, contacts)).join(', ') || c.title;
  }
  return c.title;
}

export function ConvoAvatar({ c, contacts, size = 44 }: { c: Convo; contacts: Record<string, Contact>; size?: number }) {
  if (c.whom.kind === 'dm') return <Avatar ship={c.whom.ship} contact={contacts[c.whom.ship]} size={size} />;
  if (c.image && /^https?:/.test(c.image)) return <Avatar image={c.image} size={size} />;
  if (c.whom.kind === 'club') {
    const others = (c.members ?? []).filter((s) => s !== getOur()).slice(0, 2);
    if (others.length === 2) {
      return (
        <span className="avatar-pair" style={{ width: size, height: size }}>
          <Avatar ship={others[0]} contact={contacts[others[0]]} size={size * 0.66} radius={6} />
          <Avatar ship={others[1]} contact={contacts[others[1]]} size={size * 0.66} radius={6} />
        </span>
      );
    }
  }
  const color = c.image && c.image.startsWith('#') ? c.image : '#4E9EFD';
  return (
    <span className="avatar letter" style={{ width: size, height: size, borderRadius: 8, background: color, fontSize: size * 0.42 }}>
      {(c.title || '#').slice(0, 1).toUpperCase()}
    </span>
  );
}
