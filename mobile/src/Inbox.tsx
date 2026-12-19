import { type ReactNode, useCallback, useMemo, useState } from 'react';

import type { Contact, Convo, GroupEntry, GroupInvite } from './data';
import { channelKind, getOur, inboxEntries } from './data';
import { Avatar, Icon, longPress, nameOf, timeLabel } from './components';
import { GroupMenu } from './GroupMenu';

/**
 * The conversations, as Realm's chat menu lists them: DMs and group DMs,
 * and one row per group. With [group] set, that group's channels.
 */
export function Inbox({
  convos,
  contacts,
  previews,
  loading,
  needsSetup,
  update,
  group,
  onOpen,
  onOpenGroup,
  onCloseGroup,
  onSettings,
  onNewChat,
  top,
  invites = [],
  onJoin,
  onDecline,
  onLeave,
  onMarkGroupRead,
  onRooms,
  roomsLive = {},
}: {
  convos: Convo[];
  contacts: Record<string, Contact>;
  previews: Record<string, string>;
  loading: boolean;
  needsSetup: boolean;
  /** a newer Realm, if there is one */
  update: string | null;
  /** the group whose channels are listed, if one is open */
  group: string | null;
  onOpen: (c: Convo) => void;
  onOpenGroup: (flag: string) => void;
  onCloseGroup: () => void;
  onSettings: () => void;
  /** the desktop chat's + : a new DM or group chat */
  onNewChat: () => void;
  /** the top bar (Apps.tsx's TopBar), when no group is open */
  top: ReactNode;
  /** groups we're invited to */
  invites?: GroupInvite[];
  onJoin?: (flag: string) => Promise<void>;
  onDecline?: (flag: string) => Promise<void>;
  onLeave?: (flag: string) => Promise<void>;
  onMarkGroupRead: (flag: string) => Promise<void>;
  /** a group's rooms */
  onRooms?: (flag: string) => void;
  /** how many are in each group's rooms now */
  roomsLive?: Record<string, number>;
}) {
  const [query, setQuery] = useState('');
  // the group whose menu is open (a long press)
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const act = async (flag: string, what: string, fn?: (f: string) => Promise<void>) => {
    if (!fn) return;
    setBusy((b) => ({ ...b, [flag]: what }));
    try {
      await fn(flag);
    } catch {
      setBusy((b) => ({ ...b, [flag]: 'failed' }));
      return;
    }
    if (what !== 'join') setBusy(({ [flag]: _, ...rest }) => rest);
  };
  const [searching, setSearching] = useState(false);
  const entries = useMemo(() => inboxEntries(convos), [convos]);
  const openGroup = group
    ? entries.find((e) => e.kind === 'group' && e.group.flag === group)
    : undefined;
  const groupEntry = openGroup?.kind === 'group' ? openGroup.group : null;
  const menuEntry = menuFor ? entries.find((e) => e.kind === 'group' && e.group.flag === menuFor) : undefined;
  const menuG = menuEntry?.kind === 'group' ? menuEntry.group : null;
  const closeMenu = useCallback(() => setMenuFor(null), []);

  const q = query.trim().toLowerCase();
  const matches = (c: Convo) =>
    [titleOf(c, contacts), c.subtitle ?? '', c.peer ?? ''].some((s) =>
      s.toLowerCase().includes(q)
    );

  const shown = useMemo(() => {
    if (groupEntry)
      return groupEntry.channels
        .filter((c) => !q || matches(c))
        .map((convo) => ({ kind: 'convo' as const, convo }));
    if (!q) return entries;
    return entries.filter((e) =>
      e.kind === 'convo'
        ? matches(e.convo)
        : e.group.title.toLowerCase().includes(q) ||
          e.group.channels.some(matches)
    );
  }, [q, entries, groupEntry, contacts]);

  return (
    <div className="screen window">
      {groupEntry ? (
        <header className="bar">
          <button
            className="icon-btn"
            aria-label="Back"
            onClick={onCloseGroup}
          >
            <Icon name="back" size={24} />
          </button>
          <button
            className="group-tile"
            aria-label="Group menu"
            onClick={() => setMenuFor(groupEntry.flag)}
            {...longPress(() => setMenuFor(groupEntry.flag))}
          >
            <GroupAvatar g={groupEntry} size={32} />
            <div className="bar-title col">
              <span className="ellipsis">{groupEntry.title}</span>
              <span className="bar-sub ellipsis">
                {groupEntry.channels.length} channel
                {groupEntry.channels.length === 1 ? '' : 's'}
              </span>
            </div>
          </button>
          {onRooms && (
            <button
              className={`icon-btn rooms-btn ${roomsLive[groupEntry.flag] ? 'live' : ''}`}
              aria-label="Rooms"
              onClick={() => onRooms(groupEntry.flag)}
            >
              <Icon name="users" size={21} />
              {!!roomsLive[groupEntry.flag] && <span className="rooms-count">{roomsLive[groupEntry.flag]}</span>}
            </button>
          )}
        </header>
      ) : (
        top
      )}

      {update && !groupEntry && (
        <button className="setup-banner" onClick={onSettings}>
          Realm {update} is available. Tap to update →
        </button>
      )}

      {needsSetup && !groupEntry && (
        <button className="setup-banner" onClick={onSettings}>
          Finish setting up notifications so messages reach you while Realm is
          closed →
        </button>
      )}

      <div className="search-row">
        <div className="search">
          <Icon name="search" size={18} />
          <input
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setSearching(true)}
            onBlur={() => setSearching(false)}
          />
        </div>
        {/* the desktop's + beside the search, while searching (not in a group's channels) */}
        {!groupEntry && (searching || !!query) && (
          <button
            className="icon-btn new-chat"
            aria-label="New message"
            // keep the search focused, so the button doesn't vanish before the tap lands
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              setQuery('');
              onNewChat();
            }}
          >
            <Icon name="plus" size={22} />
          </button>
        )}
      </div>

      <div className="list">
        {loading && !convos.length && (
          <div className="empty">
            <span className="spinner dark" />
          </div>
        )}
        {!loading && !shown.length && (
          <div className="empty">
            {query ? 'No matches' : 'No conversations yet'}
          </div>
        )}
        {!groupEntry && !q &&
          invites.map((inv) => {
            const state = busy[inv.flag] ?? (inv.progress && inv.progress !== 'error' ? 'join' : '');
            return (
              <div key={`invite:${inv.flag}`} className="row invite-row">
                <GroupAvatar g={{ flag: inv.flag, title: inv.title, image: inv.image, channels: [] } as unknown as GroupEntry} />
                <div className="row-main">
                  <div className="row-title ellipsis">{inv.title}</div>
                  <div className="row-sub ellipsis">
                    {state === 'failed' || inv.progress === 'error'
                      ? 'Couldn’t reach the group’s host. Try again.'
                      : `Invited by ${nameOf(inv.from, contacts)}`}
                  </div>
                </div>
                {state === 'join' ? (
                  <span className="invite-busy">
                    <span className="spinner dark" /> Joining
                  </span>
                ) : state === 'decline' ? (
                  <span className="spinner dark" />
                ) : (
                  <div className="invite-actions">
                    <button className="btn small ghost" onClick={() => act(inv.flag, 'decline', onDecline)}>
                      Decline
                    </button>
                    <button className="btn small" onClick={() => act(inv.flag, 'join', onJoin)}>
                      Join
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        {shown.map((e) =>
          e.kind === 'group' ? (
            <GroupRow
              key={`group:${e.group.flag}`}
              g={e.group}
              previews={previews}
              contacts={contacts}
              onClick={() => {
                setQuery('');
                onOpenGroup(e.group.flag);
              }}
              onMenu={() => setMenuFor(e.group.flag)}
            />
          ) : (
            <ConvoRow
              key={e.convo.path}
              c={e.convo}
              contacts={contacts}
              preview={previews[e.convo.path]}
              inGroup={!!groupEntry}
              onClick={() => onOpen(e.convo)}
            />
          )
        )}
      </div>

      {menuG && (
        <GroupMenu
          g={menuG}
          avatar={<GroupAvatar g={menuG} size={40} />}
          onClose={closeMenu}
          onMarkRead={onMarkGroupRead}
          onRooms={onRooms}
          onLeave={onLeave}
        />
      )}
    </div>
  );
}

function ConvoRow({
  c,
  contacts,
  preview,
  inGroup,
  onClick,
}: {
  c: Convo;
  contacts: Record<string, Contact>;
  preview?: string;
  inGroup: boolean;
  onClick: () => void;
}) {
  const sub = c.invited
    ? 'Wants to chat with you'
    : (preview != null ? withNames(preview, contacts) : null) ??
      (inGroup
        ? channelKind(c) === 'chat'
          ? 'No messages yet'
          : 'Nothing posted yet'
        : c.subtitle
        ? c.subtitle
        : c.peer && contacts[c.peer]?.nickname
        ? c.peer
        : '');
  return (
    <button className="row" onClick={onClick}>
      {inGroup ? (
        <span
          className="avatar letter channel"
          style={{ width: 44, height: 44 }}
        >
          {channelKind(c) === 'heap' ? (
            <Icon name="grid" size={20} />
          ) : channelKind(c) === 'diary' ? (
            <Icon name="note" size={20} />
          ) : (
            '#'
          )}
        </span>
      ) : (
        <ConvoAvatar c={c} contacts={contacts} />
      )}
      <div className="row-main">
        <div className="row-top">
          <span className="row-title">{titleOf(c, contacts)}</span>
          <span className="row-time">{timeLabel(c.recency)}</span>
        </div>
        <div className="row-bottom">
          <span className="row-sub">{sub}</span>
          {c.unread > 0 && (
            <span className="badge">{c.unread > 99 ? '99+' : c.unread}</span>
          )}
        </div>
      </div>
    </button>
  );
}

function GroupRow({
  g,
  previews,
  onClick,
  contacts,
  onMenu,
}: {
  g: GroupEntry;
  previews: Record<string, string>;
  contacts: Record<string, Contact>;
  onClick: () => void;
  /** a long press: the group's menu */
  onMenu: () => void;
}) {
  // the newest channel with something to show, as the desktop's group row does
  const latest = [...g.channels]
    .sort((a, b) => b.recency - a.recency)
    .find((c) => previews[c.path]);
  return (
    <button
      className="row group-row"
      onClick={onClick}
      {...longPress(onMenu)}
    >
      <GroupAvatar g={g} />
      <div className="row-main">
        <div className="row-top">
          <span className="row-title">{g.title}</span>
          <span className="row-time">{timeLabel(g.recency)}</span>
        </div>
        <div className="row-bottom">
          <span className="row-sub">
            {latest ? (
              <>
                <b>#{latest.title}</b> {withNames(previews[latest.path] ?? '', contacts)}
              </>
            ) : (
              `${g.channels.length} channel${
                g.channels.length === 1 ? '' : 's'
              }`
            )}
          </span>
          {g.unread > 0 && (
            <span className="badge">{g.unread > 99 ? '99+' : g.unread}</span>
          )}
          <span className="chev">
            <Icon name="chevron" size={16} />
          </span>
        </div>
      </div>
    </button>
  );
}

function GroupAvatar({ g, size = 44 }: { g: GroupEntry; size?: number }) {
  if (g.image && /^https?:/.test(g.image))
    return <Avatar image={g.image} size={size} />;
  const color = g.image && g.image.startsWith('#') ? g.image : '#4E9EFD';
  return (
    <span
      className="avatar letter"
      style={{
        width: size,
        height: size,
        borderRadius: 8,
        background: color,
        fontSize: size * 0.42,
      }}
    >
      {(g.title || '#').slice(0, 1).toUpperCase()}
    </span>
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

export function ConvoAvatar({
  c,
  contacts,
  size = 44,
}: {
  c: Convo;
  contacts: Record<string, Contact>;
  size?: number;
}) {
  if (c.whom.kind === 'dm')
    return (
      <Avatar ship={c.whom.ship} contact={contacts[c.whom.ship]} size={size} />
    );
  if (c.image && /^https?:/.test(c.image))
    return <Avatar image={c.image} size={size} />;
  if (c.whom.kind === 'club') {
    const others = (c.members ?? []).filter((s) => s !== getOur()).slice(0, 2);
    if (others.length === 2) {
      return (
        <span className="avatar-pair" style={{ width: size, height: size }}>
          <Avatar
            ship={others[0]}
            contact={contacts[others[0]]}
            size={size * 0.66}
            radius={6}
          />
          <Avatar
            ship={others[1]}
            contact={contacts[others[1]]}
            size={size * 0.66}
            radius={6}
          />
        </span>
      );
    }
  }
  const color = c.image && c.image.startsWith('#') ? c.image : '#4E9EFD';
  return (
    <span
      className="avatar letter"
      style={{
        width: size,
        height: size,
        borderRadius: 8,
        background: color,
        fontSize: size * 0.42,
      }}
    >
      {(c.title || '#').slice(0, 1).toUpperCase()}
    </span>
  );
}

/** ~ships mentioned in a preview, by the names the user knows them by. */
function withNames(text: string, contacts: Record<string, Contact>) {
  return text.replace(/~[a-z]{6}(?:-{1,2}[a-z]{6})*|~[a-z]{3}(?![a-z])/g, (s) =>
    contacts[s]?.nickname ? `@${contacts[s].nickname}` : s
  );
}
