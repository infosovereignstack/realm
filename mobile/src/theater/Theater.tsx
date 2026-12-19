/**
 * Theater on the phone: watch a video together, ship to ship, with the
 * desktop's Theaters (same store, same signals). Host one or join one by
 * the host's @p; pals' open Theaters and invitations are listed first.
 */
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';

import type { Contact } from '../data';
import { Avatar, Icon, nameOf } from '../components';
import { Bar, useBack } from '../grub/ui';
import { theaterStore as store, type Access } from './store';
import './theater.css';

const fmt = (s: number) => {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
};

const ACCESS: { value: Access; label: string; sub: string }[] = [
  { value: 'friends', label: 'Friends', sub: 'Mutual pals come straight in and see it listed' },
  { value: 'public', label: 'Public', sub: 'Anyone with your @p comes in' },
  { value: 'invite', label: 'Invite only', sub: 'Everyone else knocks' },
];

/** redraws every half second while the film moves */
function useTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const iv = setInterval(() => set((n) => n + 1), 500);
    return () => clearInterval(iv);
  }, [on]);
}

export const Theater = observer(function Theater({
  contacts,
  onExit,
}: {
  contacts: Record<string, Contact>;
  onExit: () => void;
}) {
  const active = store.mode !== 'idle';
  const name = (s: string) => nameOf(s, contacts);

  // the screen open: invitations are checked for; closing it leaves
  useEffect(() => {
    store.windowOpened();
    return () => store.windowClosed();
  }, []);

  useBack(true, onExit);

  return (
    <div className="screen window theater">
      <Bar
        title={active ? store.title || 'Theater' : 'Theater'}
        sub={
          store.mode === 'hosting'
            ? 'You’re hosting'
            : store.mode === 'watching' || store.mode === 'joining'
            ? `Hosted by ${name(store.host)}`
            : undefined
        }
        onBack={onExit}
      >
        {active && (
          <button
            className="btn small danger"
            onClick={() => (store.mode === 'hosting' ? store.closeTheater() : store.leave())}
          >
            {store.mode === 'hosting' ? 'Close' : 'Leave'}
          </button>
        )}
      </Bar>
      {store.error && (
        <div className="th-banner error" onClick={() => store.clearError()}>
          {store.error}
        </div>
      )}
      {store.notice && (
        <div className="th-banner" onClick={() => store.clearNotice()}>
          {store.notice}
        </div>
      )}
      {store.mode === 'idle' ? (
        <Lobby name={name} />
      ) : store.mode === 'joining' ? (
        <div className="empty th-joining">
          <span className="spinner dark" />
          <p>{store.status ?? `Asking ${name(store.host)}…`}</p>
          <button className="btn ghost" onClick={() => store.leave()}>
            Cancel
          </button>
        </div>
      ) : (
        <Room name={name} contacts={contacts} />
      )}
    </div>
  );
});

// ---------------------------------------------------------------
// nothing open: host, join, pals' Theaters, invitations

const Lobby = observer(function Lobby({ name }: { name: (s: string) => string }) {
  const [host, setHost] = useState('');
  const [title, setTitle] = useState(store.savedTitle);
  if (!store.ready) {
    return (
      <div className="settings">
        <div className="card">
          <div className="card-title">Theater needs %trunk</div>
          <p className="card-text">
            Theater finds friends through %trunk on your ship, the same as calls and rooms. Install
            %trunk on your ship, then open Theater again.
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="settings">
      {store.invites.length > 0 && (
        <div className="card">
          <div className="card-title">Invitations</div>
          {store.invites.map((i) => (
            <div key={i.host} className="th-row">
              <div className="th-row-main">
                <div className="row-title">{i.title || 'Watch together'}</div>
                <div className="row-sub">from {name(i.host)}</div>
              </div>
              <button className="btn small ghost" onClick={() => store.dismissInvite(i.host)}>
                Not now
              </button>
              <button className="btn small" onClick={() => store.join(i.host)}>
                Join
              </button>
            </div>
          ))}
        </div>
      )}
      {store.palTheaters.length > 0 && (
        <div className="card">
          <div className="card-title">Open now</div>
          {store.palTheaters.map((t) => (
            <button key={t.host} className="th-row tap" onClick={() => store.join(t.host)}>
              <Avatar ship={t.host} size={36} />
              <div className="th-row-main">
                <div className="row-title">{t.title || `${name(t.host)}’s Theater`}</div>
                <div className="row-sub">{name(t.host)}</div>
              </div>
              <span className="th-join">Join</span>
            </button>
          ))}
        </div>
      )}
      <div className="card">
        <div className="card-title">Join a Theater</div>
        <p className="card-text">The host’s @p. They let you in, unless their Theater is open to you.</p>
        <form
          className="th-inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (host.trim()) store.join(host);
          }}
        >
          <input
            className="form-input"
            placeholder="~sampel-palnet"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={host}
            onChange={(e) => setHost(e.target.value)}
          />
          <button className="btn" disabled={!host.trim()}>
            Join
          </button>
        </form>
        {store.recent.length > 0 && (
          <div className="th-chips">
            {store.recent.map((h) => (
              <button key={h} className="th-chip" onClick={() => store.join(h)}>
                {name(h)}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="card">
        <div className="card-title">Host a Theater</div>
        <p className="card-text">
          Show a video from this phone, or a YouTube or video link, and watch it together with voice and
          chat.
        </p>
        <input
          className="form-input"
          placeholder={`${store.ourId}’s Theater`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <AccessPicker />
        <button className="btn wide" onClick={() => store.openTheater(title)}>
          Open my Theater
        </button>
      </div>
    </div>
  );
});

const AccessPicker = observer(function AccessPicker() {
  return (
    <div className="th-access">
      {ACCESS.map((a) => (
        <label key={a.value} className={`th-radio${store.access === a.value ? ' on' : ''}`}>
          <input
            type="radio"
            name="th-access"
            checked={store.access === a.value}
            onChange={() => store.setAccess(a.value)}
          />
          <span>
            <span className="th-radio-label">{a.label}</span>
            <span className="row-sub">{a.sub}</span>
          </span>
        </label>
      ))}
    </div>
  );
});

// ---------------------------------------------------------------
// hosting or watching

const Room = observer(function Room({
  name,
  contacts,
}: {
  name: (s: string) => string;
  contacts: Record<string, Contact>;
}) {
  const hosting = store.mode === 'hosting';
  const [tab, setTab] = useState<'chat' | 'people' | 'show'>(hosting ? 'show' : 'chat');
  const knocks = store.knocks.length;
  return (
    <>
      <Stage />
      {hosting && knocks > 0 && (
        <div className="th-knocks">
          {store.knocks.map((k) => (
            <div key={k.id} className="th-row">
              <Avatar ship={k.ship} size={30} />
              <div className="th-row-main">
                <div className="row-title">{name(k.ship)}</div>
                <div className="row-sub">wants to come in</div>
              </div>
              <button className="btn small ghost" onClick={() => store.decline(k.ship)}>
                No
              </button>
              <button className="btn small" onClick={() => store.letIn(k.ship)}>
                Let in
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="segmented th-tabs">
        {hosting && (
          <button className={tab === 'show' ? 'on' : ''} onClick={() => setTab('show')}>
            Show
          </button>
        )}
        <button className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}>
          Chat
        </button>
        <button className={tab === 'people' ? 'on' : ''} onClick={() => setTab('people')}>
          Watching ({store.roster.length})
        </button>
      </div>
      {tab === 'chat' ? (
        <ChatPane name={name} />
      ) : tab === 'people' ? (
        <People name={name} contacts={contacts} />
      ) : (
        <Show />
      )}
    </>
  );
});

/** The film: the host's stream as it arrives, or a player here. */
const Stage = observer(function Stage() {
  const box = useRef<HTMLDivElement>(null);
  const theirVideo = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  const hosting = store.mode === 'hosting';
  const watching = store.mode === 'watching';
  const p = store.player;
  const streamed = (store.movie?.source?.kind ?? 'stream') === 'stream';
  const theirs = watching && !p && !!store.filmStream && !!store.movie && streamed;
  const showing = (!!p && (hosting || watching)) || theirs;
  useTick(showing);
  void store.playerTick;

  useEffect(() => {
    const el = box.current;
    if (!p || !el) return;
    p.mount(el);
    return () => {
      if (p.el.parentElement === el) p.el.remove();
    };
  }, [p]);

  useEffect(() => {
    const v = theirVideo.current;
    if (!v) return;
    const stream = theirs ? store.filmStream : null;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (!stream) return;
    v.play()
      .then(() => setBlocked(false))
      .catch(() => setBlocked(true));
  }, [theirs, store.filmStream]);

  let position = 0;
  let duration = 0;
  let playing = false;
  if (hosting && p) {
    position = p.time;
    duration = p.duration;
    playing = p.playing;
  } else if (store.movie) {
    const m = store.movie;
    playing = m.playing;
    duration = m.duration;
    position = m.position + (playing ? (Date.now() - m.at) / 1000 : 0);
    if (duration) position = Math.min(position, duration);
  }
  const can = store.canControl && showing;
  const copy = store.copy;

  return (
    <div className="th-stage-wrap">
      <div className="th-stage" ref={box}>
        <video ref={theirVideo} playsInline className="theater-video" style={{ display: theirs ? 'block' : 'none' }} />
        {!showing && (
          <div className="th-placeholder">
            {copy && !copy.failed ? (
              <>
                <div>Getting the film…</div>
                <div className="th-progress">
                  <span style={{ width: `${copy.size ? (100 * copy.got) / copy.size : 0}%` }} />
                </div>
                <div className="row-sub">
                  {Math.round(copy.got / 1048576)} of {Math.round(copy.size / 1048576)} MB
                </div>
              </>
            ) : copy?.failed ? (
              copy.failed
            ) : hosting ? (
              'Pick something to show below.'
            ) : (
              `Waiting for ${store.host} to start something.`
            )}
          </div>
        )}
        {blocked && theirs && (
          <button
            className="th-unmute"
            onClick={() =>
              theirVideo.current
                ?.play()
                .then(() => setBlocked(false))
                .catch(() => undefined)
            }
          >
            Tap to play
          </button>
        )}
      </div>
      {showing && (
        <div className="th-controls">
          <button
            className="th-play"
            disabled={!can}
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => store.controlMovie({ action: playing ? 'pause' : 'play' })}
          >
            {playing ? '❚❚' : '▶'}
          </button>
          <span className="th-time">{fmt(position)}</span>
          <input
            className="th-seek"
            type="range"
            min={0}
            max={Math.max(1, duration)}
            step={1}
            value={Math.min(position, duration || position)}
            disabled={!can || !duration}
            onChange={(e) => store.controlMovie({ action: 'seek', position: Number(e.target.value) })}
          />
          <span className="th-time">{fmt(duration)}</span>
          <button
            className={`icon-btn th-mic${store.micOn ? ' on' : ''}`}
            aria-label={store.micOn ? 'Mute' : 'Talk'}
            onClick={() => store.toggleMic()}
          >
            <Icon name={store.micOn ? 'mic' : 'mic-off'} size={20} />
          </button>
        </div>
      )}
      {!showing && (
        <div className="th-controls">
          <span className="th-title-line">{watching ? store.movie?.title ?? '' : ''}</span>
          <button
            className={`icon-btn th-mic${store.micOn ? ' on' : ''}`}
            aria-label={store.micOn ? 'Mute' : 'Talk'}
            onClick={() => store.toggleMic()}
          >
            <Icon name={store.micOn ? 'mic' : 'mic-off'} size={20} />
          </button>
        </div>
      )}
      {showing && !store.canControl && <div className="th-hint">Only {store.host} plays, pauses and skips.</div>}
    </div>
  );
});

const ChatPane = observer(function ChatPane({ name }: { name: (s: string) => string }) {
  const [text, setText] = useState('');
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [store.chat.length]);
  return (
    <div className="th-chat">
      <div className="th-lines" ref={list}>
        {store.chat.length === 0 && <div className="row-sub th-empty">No messages yet.</div>}
        {store.chat.map((l, i) => (
          <div key={`${l.time}-${i}`} className={`th-line${l.from === store.ourId ? ' mine' : ''}`}>
            <span className="th-from">{l.from === store.ourId ? 'You' : name(l.from)}</span>
            <span>{l.text}</span>
          </div>
        ))}
      </div>
      <form
        className="th-inline th-say"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t) return;
          store.sendChat(t);
          setText('');
        }}
      >
        <input className="form-input" placeholder="Say something" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="icon-btn" aria-label="Send" disabled={!text.trim()}>
          <Icon name="send" size={20} />
        </button>
      </form>
    </div>
  );
});

const People = observer(function People({
  name,
  contacts,
}: {
  name: (s: string) => string;
  contacts: Record<string, Contact>;
}) {
  const hosting = store.mode === 'hosting';
  const [ship, setShip] = useState('');
  return (
    <div className="settings th-people">
      <div className="card">
        {store.roster.map((m) => (
          <div key={m.ship} className="th-row">
            <Avatar ship={m.ship} contact={contacts[m.ship]} size={30} />
            <div className="th-row-main">
              <div className="row-title">
                {m.ship === store.ourId ? 'You' : name(m.ship)}
                {m.ship === store.host ? ' · host' : ''}
              </div>
              {typeof m.got === 'number' && m.got >= 0 && m.got < 1 && (
                <div className="row-sub">getting the film: {Math.round(m.got * 100)}%</div>
              )}
              {m.got === -1 && <div className="row-sub">can’t keep a copy</div>}
            </div>
            <Icon name={m.mic ? 'mic' : 'mic-off'} size={16} />
          </div>
        ))}
      </div>
      {hosting && (
        <div className="card">
          <div className="card-title">Invite someone</div>
          <form
            className="th-inline"
            onSubmit={(e) => {
              e.preventDefault();
              if (store.invite(ship)) setShip('');
            }}
          >
            <input
              className="form-input"
              placeholder="~sampel-palnet"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={ship}
              onChange={(e) => setShip(e.target.value)}
            />
            <button className="btn" disabled={!ship.trim()}>
              Invite
            </button>
          </form>
          {store.invited.length > 0 && (
            <div className="th-chips">
              {store.invited.map((s) => (
                <button key={s} className="th-chip" onClick={() => store.uninvite(s)} title="Remove">
                  {name(s)} ✕
                </button>
              ))}
            </div>
          )}
          <p className="card-text small">Invited ships always come straight in.</p>
        </div>
      )}
    </div>
  );
});

/** Host: what to show, and how. */
const Show = observer(function Show() {
  const file = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const showing = !!store.player;
  return (
    <div className="settings">
      <div className="card">
        <div className="card-title">{showing ? `Showing: ${store.movieTitle || 'a video'}` : 'Show something'}</div>
        <div className="segmented">
          <button className={store.delivery === 'stream' ? 'on' : ''} onClick={() => store.setDelivery('stream')}>
            Stream it
          </button>
          <button className={store.delivery === 'copy' ? 'on' : ''} onClick={() => store.setDelivery('copy')}>
            Give everyone a copy
          </button>
        </div>
        <p className="card-text small">
          {store.delivery === 'stream'
            ? 'Your phone sends the picture and sound as it plays.'
            : 'Everyone gets the file first, then plays their own, following you.'}
        </p>
        <input
          ref={file}
          type="file"
          accept="video/*"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setBusy(true);
            try {
              await store.startMovie(f);
            } finally {
              setBusy(false);
            }
          }}
        />
        <button className="btn wide" disabled={busy} onClick={() => file.current?.click()}>
          <Icon name="video" size={18} /> {busy ? 'Opening…' : 'Pick a video on this phone'}
        </button>
        <form
          className="th-inline"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              if (await store.startLink(link)) setLink('');
            } finally {
              setBusy(false);
            }
          }}
        >
          <input
            className="form-input"
            placeholder="A YouTube or video link"
            autoCapitalize="none"
            autoCorrect="off"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <button className="btn" disabled={!link.trim() || busy}>
            Show
          </button>
        </form>
        {showing && (
          <button className="btn ghost wide" onClick={() => store.stopMovie()}>
            Stop showing it
          </button>
        )}
      </div>
      <div className="card">
        <div className="card-title">Who comes in</div>
        <AccessPicker />
        <label className="step toggle">
          <span className="step-label">
            Only I play, pause and skip
          </span>
          <input type="checkbox" checked={store.hostOnly} onChange={(e) => store.setHostOnly(e.target.checked)} />
        </label>
      </div>
    </div>
  );
});
