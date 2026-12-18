import { useState } from 'react';

import { type Contact, getOur } from './data';
import {
  type Room,
  type RoomsState,
  clearRoomError,
  createRoom,
  joinRoom,
  leaveRoom,
  setMuted,
  setSpeaker,
} from './lines';
import { Avatar, Icon, nameOf } from './components';

/** The rooms of a group (or all of them): who's in each, join one, start one. */
export function RoomsList({
  rooms,
  group,
  groupTitle,
  groups,
  contacts,
  onBack,
  onOpenRoom,
}: {
  rooms: RoomsState;
  /** just this group's rooms */
  group: string | null;
  groupTitle?: string;
  /** the groups we're in, to start a room in: flag → title */
  groups: Record<string, string>;
  contacts: Record<string, Contact>;
  onBack: () => void;
  onOpenRoom: () => void;
}) {
  const [starting, setStarting] = useState(false);
  const [title, setTitle] = useState('');
  const [where, setWhere] = useState<string>(group ?? '');
  const [busy, setBusy] = useState(false);
  const list = rooms.rooms.filter((r) => !group || r.group === group);

  const start = async () => {
    const t = title.trim();
    if (!t) return;
    setBusy(true);
    try {
      await createRoom(t, where || null);
      setStarting(false);
      setTitle('');
      onOpenRoom();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={24} />
        </button>
        <div className="bar-title col">
          <span>Rooms</span>
          {groupTitle && <span className="bar-sub ellipsis">{groupTitle}</span>}
        </div>
        {rooms.ready && (
          <button className="icon-btn" aria-label="Start a room" onClick={() => setStarting(true)}>
            <Icon name="plus" size={24} />
          </button>
        )}
      </header>
      {!rooms.ready ? (
        <div className="empty pad">
          Rooms need %trunk on your ship. Realm for desktop installs it; or install it from
          ~ricsul-bilwyt.
        </div>
      ) : (
        <div className="list">
          {rooms.error && (
            <button className="setup-banner warn" onClick={clearRoomError}>
              {rooms.error}
            </button>
          )}
          {!list.length && (
            <div className="empty pad">
              No rooms {group ? 'in this group ' : ''}yet. Start one with +, and everyone{' '}
              {group ? 'in the group' : 'you invite'} can drop in.
            </div>
          )}
          {list.map((r) => (
            <RoomRow
              key={r.rid}
              r={r}
              current={rooms.current === r.rid}
              contacts={contacts}
              groupTitle={!group && r.group ? groups[r.group] : undefined}
              onJoin={() => {
                if (rooms.current !== r.rid) joinRoom(r.rid);
                onOpenRoom();
              }}
            />
          ))}
        </div>
      )}

      {starting && (
        <div className="sheet-back" onClick={() => !busy && setStarting(false)}>
          <div className="sheet form-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">Start a room</div>
            <input
              className="form-input"
              autoFocus
              placeholder="What’s it called?"
              value={title}
              maxLength={60}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && start()}
            />
            {!group && (
              <select className="form-input" value={where} onChange={(e) => setWhere(e.target.value)}>
                <option value="">Not in a group (only you, at first)</option>
                {Object.entries(groups).map(([flag, t]) => (
                  <option key={flag} value={flag}>
                    In {t}
                  </option>
                ))}
              </select>
            )}
            <p className="card-text small">
              {rooms.canParty
                ? 'A party line: your ship’s call server carries it, so it stays open after you leave.'
                : 'Everyone connects to everyone. Set up a call server on your ship for bigger rooms.'}
            </p>
            <button className="btn wide" disabled={busy || !title.trim()} onClick={start}>
              {busy ? <span className="spinner" /> : 'Start and join'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function RoomRow({
  r,
  current,
  contacts,
  groupTitle,
  onJoin,
}: {
  r: Room;
  current: boolean;
  contacts: Record<string, Contact>;
  groupTitle?: string;
  onJoin: () => void;
}) {
  const here = r.present;
  return (
    <button className={`row room-row ${current ? 'current' : ''}`} onClick={onJoin}>
      <span className={`room-glyph ${here.length ? 'live' : ''}`}>
        <Icon name="users" size={20} />
      </span>
      <div className="row-main">
        <div className="row-title ellipsis">{r.title}</div>
        <div className="row-sub ellipsis">
          {current
            ? 'You’re in this room'
            : here.length
            ? `${here.length} here: ${here.slice(0, 3).map((s) => nameOf(s, contacts)).join(', ')}${here.length > 3 ? '…' : ''}`
            : 'Nobody here'}
          {groupTitle ? ` · ${groupTitle}` : ''}
        </div>
      </div>
      <span className={`btn small ${current ? 'ghost' : ''}`}>{current ? 'Open' : 'Join'}</span>
    </button>
  );
}

/** In a room: who's here, and mute, speaker, leave. */
export function RoomView({
  rooms,
  contacts,
  onBack,
}: {
  rooms: RoomsState;
  contacts: Record<string, Contact>;
  /** away from the room, still in it */
  onBack: () => void;
}) {
  const our = getOur();
  const r = rooms.rooms.find((x) => x.rid === rooms.current);
  if (!r) return null;
  const adminMuted = r.muted.includes(our);
  const people = [
    { ship: our, muted: rooms.muted, connected: true, speaking: false },
    ...rooms.members,
  ];
  return (
    <div className="screen window room-view">
      <header className="bar">
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={24} />
        </button>
        <div className="bar-title col">
          <span className="ellipsis">{r.title}</span>
          <span className="bar-sub ellipsis">
            {rooms.phase === 'joining'
              ? 'Joining…'
              : `${people.length} here${r.sfu ? ' · party line' : ''}`}
          </span>
        </div>
      </header>
      <div className="room-grid">
        {people.map((p) => (
          <div key={p.ship} className={`room-person ${p.connected ? '' : 'waiting'}`}>
            <Avatar ship={p.ship} contact={contacts[p.ship]} size={72} radius={16} />
            <div className="room-name ellipsis">
              {p.ship === our ? 'You' : nameOf(p.ship, contacts)}
            </div>
            {(p.muted || r.muted.includes(p.ship)) && (
              <span className="room-muted" aria-label="Muted">
                <Icon name="mic-off" size={14} />
              </span>
            )}
          </div>
        ))}
        {rooms.phase === 'joining' && (
          <div className="room-person waiting">
            <span className="spinner dark" />
          </div>
        )}
      </div>
      {adminMuted && <p className="card-text small center">The host muted you.</p>}
      <div className="room-controls">
        <button
          className={`room-btn ${rooms.muted ? 'on' : ''}`}
          aria-label={rooms.muted ? 'Unmute' : 'Mute'}
          disabled={adminMuted}
          onClick={() => setMuted(!rooms.muted)}
        >
          <Icon name={rooms.muted ? 'mic-off' : 'mic'} size={24} />
        </button>
        <button
          className={`room-btn ${rooms.speaker ? 'on' : ''}`}
          aria-label="Speaker"
          onClick={() => setSpeaker(!rooms.speaker)}
        >
          <Icon name={rooms.bluetooth && !rooms.speaker ? 'bluetooth' : 'speaker'} size={24} />
        </button>
        <button className="room-btn hang" aria-label="Leave" onClick={() => {
          leaveRoom();
          onBack();
        }}>
          <Icon name="leave" size={24} />
        </button>
      </div>
    </div>
  );
}

/** While in a room and looking at something else: a slim bar back to it. */
export function RoomBar({ rooms, onOpen }: { rooms: RoomsState; onOpen: () => void }) {
  const r = rooms.rooms.find((x) => x.rid === rooms.current);
  if (!r) return null;
  return (
    <button className="room-bar" onClick={onOpen}>
      <span className="room-bar-dot" />
      <span className="ellipsis">
        {rooms.phase === 'joining' ? 'Joining' : 'In'} {r.title}
        {rooms.phase === 'in' ? ` · ${rooms.members.length + 1} here` : ''}
      </span>
      {rooms.muted && <Icon name="mic-off" size={14} />}
    </button>
  );
}
