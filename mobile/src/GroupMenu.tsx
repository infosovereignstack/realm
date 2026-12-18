import { useEffect, useState } from 'react';

import type { GroupEntry, GroupVolume } from './data';
import { getOur, groupVolume, setGroupVolume } from './data';
import { Icon } from './components';
import { onBack } from './back';

const LEVELS: { level: GroupVolume; title: string; sub: string }[] = [
  { level: 'all', title: 'All messages', sub: 'Every new message' },
  { level: 'replies', title: 'Mentions and replies', sub: 'When someone mentions you or replies to you' },
  { level: 'mute', title: 'Mute', sub: 'No notifications; unread counts stay' },
  { level: 'default', title: 'Default', sub: 'As your ship is set for all groups' },
];

/**
 * A group's actions, from a long press on it in the inbox or on its
 * header: mark read, notifications, rooms, leave.
 */
export function GroupMenu({
  g,
  avatar,
  onClose,
  onMarkRead,
  onRooms,
  onLeave,
}: {
  g: GroupEntry;
  avatar: React.ReactNode;
  onClose: () => void;
  onMarkRead: (flag: string) => Promise<void>;
  onRooms?: (flag: string) => void;
  onLeave?: (flag: string) => Promise<void>;
}) {
  const [page, setPage] = useState<'main' | 'notify' | 'leave'>('main');
  const [volume, setVolume] = useState<GroupVolume | null>(null);
  const [error, setError] = useState('');
  const [marked, setMarked] = useState(false);
  const ours = g.flag.split('/')[0] === getOur();

  useEffect(() => {
    groupVolume(g.flag).then(setVolume, () => setVolume('default'));
  }, [g.flag]);
  // back: out of a page first, then the menu
  useEffect(() => onBack(() => (page === 'main' ? onClose() : setPage('main'))), [page, onClose]);

  const levelTitle = LEVELS.find((l) => l.level === volume)?.title ?? '';
  const choose = async (level: GroupVolume) => {
    const was = volume;
    setVolume(level);
    setError('');
    try {
      await setGroupVolume(g.flag, level);
      setPage('main');
    } catch {
      setVolume(was);
      setError('Your ship didn’t take that. Try again.');
    }
  };

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet group-menu" onClick={(e) => e.stopPropagation()}>
        <div className="group-menu-head">
          {avatar}
          <div className="col">
            <span className="ellipsis group-menu-title">{g.title}</span>
            <span className="ellipsis bar-sub">
              {g.channels.length} channel{g.channels.length === 1 ? '' : 's'}
              {g.unread > 0 && !marked ? ` · ${g.unread} unread` : ''}
            </span>
          </div>
        </div>

        {page === 'main' && (
          <>
            <button
              className="sheet-item"
              disabled={marked}
              onClick={async () => {
                setMarked(true);
                try {
                  await onMarkRead(g.flag);
                  onClose();
                } catch {
                  setMarked(false);
                  setError('Your ship didn’t take that. Try again.');
                }
              }}
            >
              <Icon name="check-all" size={18} /> Mark as read
            </button>
            <button className="sheet-item" onClick={() => setPage('notify')}>
              <Icon name="bell" size={18} />
              <span className="grow">Notifications</span>
              <span className="sheet-value">{volume ? levelTitle : <span className="spinner dark" />}</span>
              <Icon name="chevron" size={16} />
            </button>
            {onRooms && (
              <button
                className="sheet-item"
                onClick={() => {
                  onClose();
                  onRooms(g.flag);
                }}
              >
                <Icon name="users" size={18} /> Rooms
              </button>
            )}
            {onLeave && !ours && (
              <button className="sheet-item danger" onClick={() => setPage('leave')}>
                <Icon name="leave" size={18} /> Leave group
              </button>
            )}
          </>
        )}

        {page === 'notify' &&
          LEVELS.map((l) => (
            <button key={l.level} className="sheet-item level" onClick={() => choose(l.level)}>
              <span className="level-check">{volume === l.level && <Icon name="check" size={18} />}</span>
              <span className="col">
                <span>{l.title}</span>
                <span className="bar-sub">{l.sub}</span>
              </span>
            </button>
          ))}

        {page === 'leave' && (
          <>
            <div className="sheet-note">Leave {g.title}? You can join again if you’re invited.</div>
            <button
              className="sheet-item danger"
              onClick={() => {
                onClose();
                onLeave?.(g.flag);
              }}
            >
              <Icon name="leave" size={18} /> Leave group
            </button>
            <button className="sheet-item" onClick={() => setPage('main')}>
              Cancel
            </button>
          </>
        )}

        {error && <div className="sheet-note error">{error}</div>}
      </div>
    </div>
  );
}
