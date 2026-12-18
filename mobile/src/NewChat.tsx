import { useMemo, useState } from 'react';

import { type Contact, getOur, shipName } from './data';
import { Avatar, Icon, nameOf } from './components';

/**
 * The desktop chat's + : a DM with one ship, or a group chat with several.
 */
export function NewChat({
  contacts,
  onBack,
  onStart,
}: {
  contacts: Record<string, Contact>;
  onBack: () => void;
  onStart: (ships: string[], title: string) => Promise<void>;
}) {
  const our = getOur();
  const [to, setTo] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const typed = shipName(query);
  const q = query.trim().toLowerCase().replace(/^~/, '');
  const suggestions = useMemo(() => {
    if (!q) return [];
    return Object.entries(contacts)
      .filter(
        ([ship, c]) =>
          ship !== our &&
          !to.includes(ship) &&
          (ship.includes(q) || c.nickname.toLowerCase().includes(q))
      )
      .slice(0, 8)
      .map(([ship]) => ship);
  }, [q, contacts, to]);

  const add = (ship: string) => {
    if (!to.includes(ship) && ship !== our) setTo([...to, ship]);
    setQuery('');
    setError('');
  };

  const start = async () => {
    const ships = typed && !to.includes(typed) ? [...to, typed] : to;
    if (!ships.length) return;
    setBusy(true);
    setError('');
    try {
      await onStart(ships, title.trim());
    } catch {
      setError('Your ship couldn’t start that chat.');
      setBusy(false);
    }
  };

  const count = to.length + (typed && !to.includes(typed) ? 1 : 0);

  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={24} />
        </button>
        <div className="bar-title">New message</div>
        <button className="btn small" disabled={!count || busy} onClick={start}>
          {busy ? 'Starting…' : 'Start'}
        </button>
      </header>
      <div className="form">
        <div className="to-field">
          <span className="to-label">To</span>
          {to.map((s) => (
            <span key={s} className="chip">
              {nameOf(s, contacts)}
              <button aria-label={`Remove ${s}`} onClick={() => setTo(to.filter((x) => x !== s))}>
                <Icon name="close" size={12} />
              </button>
            </span>
          ))}
          <input
            autoFocus
            placeholder={to.length ? '' : '~sampel-palnet'}
            value={query}
            autoCapitalize="none"
            autoCorrect="off"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ',' || e.key === ' ') && typed) {
                e.preventDefault();
                add(typed);
              } else if (e.key === 'Backspace' && !query && to.length) {
                setTo(to.slice(0, -1));
              }
            }}
          />
        </div>
        {count > 1 && (
          <input
            className="form-input"
            placeholder="Group chat name (optional)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
        {error && <p className="card-text small error">{error}</p>}
        <div className="list flush">
          {typed && !to.includes(typed) && !suggestions.includes(typed) && (
            <button className="row" onClick={() => add(typed)}>
              <Avatar ship={typed} size={36} />
              <div className="row-main">
                <span className="row-title">{typed}</span>
              </div>
            </button>
          )}
          {suggestions.map((s) => (
            <button key={s} className="row" onClick={() => add(s)}>
              <Avatar ship={s} contact={contacts[s]} size={36} />
              <div className="row-main">
                <span className="row-title">{nameOf(s, contacts)}</span>
                {contacts[s]?.nickname && <span className="row-sub">{s}</span>}
              </div>
            </button>
          ))}
          {!query && !to.length && (
            <p className="card-text small center">
              Type a ship’s name. Add more than one for a group chat.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
