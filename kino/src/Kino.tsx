/**
 * Kino: watch a video together. Host one or join one by the host's @p;
 * pals' open Kinos and invitations are listed first. One page for a phone
 * and for a window on a desktop, where the chat sits beside the film.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { observer } from 'mobx-react-lite';

import { Avatar, Choice, type Contact, Icon, loadContacts } from './parts';
import { settings } from './settings';
import { SettingsSheet } from './SettingsSheet';
import { connect, scry, setOnLost, watch } from './ship';
import { theme } from './theme';
import { RoomsIPC, type TrunkHostedRoom, type TrunkLine } from './shims';
import { type Access, type Delivery, KINO_LINE, isKinoSig, normalizeShip, store } from './store';

const FALLBACK_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
const tilde = (s: string) => (s.startsWith('~') ? s : `~${s}`);
const sigId = (s: any): string =>
  (s?.offer ?? s?.accept ?? s?.reject ?? s?.hangup ?? s?.ring)?.id ?? '';

const fmt = (s: number) => {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
};

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const Names = createContext<Record<string, Contact>>({});
const useName = () => {
  const all = useContext(Names);
  return (s: string) => all[s]?.nickname || s;
};
const Face = ({ ship, size }: { ship: string; size?: number }) => (
  <Avatar ship={ship} contact={useContext(Names)[ship]} size={size} />
);

// ---------------------------------------------------------------
// starting: the ship, %trunk, and what Realm (or a link) asked for

/** #join=~host opens that Kino; #invite=~host&title=… lists an invitation. */
function fromAddress() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (!location.hash) return;
  history.replaceState(null, '', location.pathname);
  const join = normalizeShip(q.get('join') ?? '');
  const invite = normalizeShip(q.get('invite') ?? '');
  if (invite) store.invitedBy(invite, q.get('title') ?? '');
  if (join && !store.active) store.join(join);
}

let begun: Promise<void> | null = null;
const begin = () =>
  (begun ??= (async () => {
    const our = await connect();
    const v = await scry<{ wire?: number }>('trunk', '/version');
    const ready = typeof v?.wire === 'number' && v.wire >= 8;
    const servers = ready
      ? await scry<{ url: string; user: string; cred: string }[]>('trunk', '/ice')
      : null;
    const ice =
      Array.isArray(servers) && servers.length
        ? servers.map((s) =>
            s.user || s.cred ? { urls: s.url, username: s.user, credential: s.cred } : { urls: s.url }
          )
        : FALLBACK_ICE;
    store.attach(our, { ready, ice });
    if (!ready) return;
    watch('trunk', '/calls', (ev: any) => {
      if (ev?.recv?.sig) {
        const s = ev.recv.sig;
        if (isKinoSig(sigId(s))) store.onSignal(tilde(String(ev.recv.from)), s);
      } else if (ev?.open?.name === KINO_LINE) {
        store.onLineOpen(tilde(String(ev.open.from)), ev.open.title ?? '');
      } else if (ev?.shut?.name === KINO_LINE) {
        store.onLineShut(tilde(String(ev.shut.from)));
      }
    });
    const [lines, hosted] = await Promise.all([
      scry<TrunkLine[]>('trunk', '/lines'),
      scry<TrunkHostedRoom[]>('trunk', '/rooms'),
    ]);
    store.onLines(Array.isArray(lines) ? lines : [], Array.isArray(hosted) ? hosted : []);
    RoomsIPC.listen((rooms) => store.onPublic(rooms));
    fromAddress();
    window.addEventListener('hashchange', fromAddress);
  })());

export function App() {
  const [state, setState] = useState<'starting' | 'ready' | 'failed'>('starting');
  const [lost, setLost] = useState(false);
  const [contacts, setContacts] = useState<Record<string, Contact>>({});
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    // a stream that ends and comes straight back is nothing to report
    setOnLost((is) => {
      clearTimeout(t);
      if (is) t = setTimeout(() => setLost(true), 8000);
      else setLost(false);
    });
    begin().then(
      () => {
        setState('ready');
        loadContacts().then(setContacts);
      },
      () => setState('failed')
    );
  }, []);
  if (state === 'starting')
    return (
      <div className="center">
        <span className="spinner" />
      </div>
    );
  if (state === 'failed')
    return (
      <div className="center">
        <p>Kino can’t reach your ship.</p>
        <button className="btn" onClick={() => location.reload()}>
          Try again
        </button>
      </div>
    );
  return (
    <Names.Provider value={contacts}>
      <Kino lost={lost} />
    </Names.Provider>
  );
}

const Kino = observer(function Kino({ lost }: { lost: boolean }) {
  const name = useName();
  const active = store.mode !== 'idle';
  const hosting = store.mode === 'hosting';
  const [setting, setSetting] = useState(false);
  // open: invitations are checked for; closing the page leaves (the store)
  useEffect(() => {
    store.windowOpened();
    return () => store.windowClosed();
  }, []);
  return (
    <div className={`kino${active ? '' : ' idle'}`}>
      <header>
        <div className="title">
          {hosting ? <Title /> : <h1>{store.title || 'Kino'}</h1>}
          {!hosting && (
            <span className="sub">{active ? `Hosted by ${name(store.host)}` : 'Watch a video together'}</span>
          )}
        </div>
        {!theme.told && (
          <button
            className="round"
            aria-label={theme.dark ? 'Light mode' : 'Dark mode'}
            title={theme.dark ? 'Light mode' : 'Dark mode'}
            onClick={theme.flip}
          >
            <Icon name={theme.dark ? 'sun' : 'moon'} />
          </button>
        )}
        <button className="round" aria-label="Settings" title="Settings" onClick={() => setSetting(true)}>
          <Icon name="cog" />
        </button>
        {active && (
          <button className="btn small danger" onClick={() => (hosting ? store.closeKino() : store.leave())}>
            {hosting ? 'Close Kino' : 'Leave'}
          </button>
        )}
      </header>
      {lost && <div className="banner">Your ship isn’t answering. Trying again…</div>}
      {store.error && (
        <button className="banner error" onClick={() => store.clearError()}>
          {store.error}
          <Icon name="close" size={16} />
        </button>
      )}
      {store.notice && (
        <button className="banner" onClick={() => store.clearNotice()}>
          {store.notice}
          <Icon name="close" size={16} />
        </button>
      )}
      {settings.said && (
        <button className="banner" onClick={() => settings.clearSaid()}>
          {settings.said}
          <Icon name="close" size={16} />
        </button>
      )}
      {settings.waiting && (
        <div className="banner">
          <span className="grow">
            Save {settings.waiting.name} in {settings.folderName}?
          </span>
          <button className="btn small" onClick={() => settings.saveWaiting()}>
            Save
          </button>
          <button className="btn small ghost" onClick={() => settings.dropWaiting()}>
            No
          </button>
        </div>
      )}
      {setting && <SettingsSheet onClose={() => setSetting(false)} />}
      {store.mode === 'idle' ? (
        <Lobby />
      ) : store.mode === 'joining' ? (
        <div className="center">
          <span className="spinner" />
          <p>{store.status ?? `Asking ${name(store.host)}…`}</p>
          <button className="btn ghost" onClick={() => store.leave()}>
            Cancel
          </button>
        </div>
      ) : (
        <Room />
      )}
    </div>
  );
});

/** The name of the Kino we host: click it to change it. */
const Title = observer(function Title() {
  const [text, setText] = useState<string | null>(null);
  const done = (save: boolean) => {
    if (save && text !== null && text.trim() !== store.title) store.rename(text);
    setText(null);
  };
  if (text === null)
    return (
      <h1>
        <button className="rename" title="Change the name" onClick={() => setText(store.title)}>
          <span>{store.title}</span>
          <Icon name="edit" size={15} />
        </button>
      </h1>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        done(true);
      }}
    >
      <input
        className="field name"
        aria-label="Your Kino’s name"
        placeholder={`${store.ourId}’s Kino`}
        maxLength={80}
        autoFocus
        onFocus={(e) => e.target.select()}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => done(true)}
        onKeyDown={(e) => e.key === 'Escape' && done(false)}
      />
    </form>
  );
});

// ---------------------------------------------------------------
// nothing open: invitations, pals' Kinos, host, join

const Lobby = observer(function Lobby() {
  const name = useName();
  const [host, setHost] = useState('');
  const [title, setTitle] = useState(store.savedTitle);
  // the public list is asked for when this screen comes up, and now and
  // then while it's showing, so a Kino opened meanwhile turns up too
  useEffect(() => {
    const look = () => document.visibilityState === 'visible' && store.look();
    look();
    // the Kino we just left has told the list by now
    const again = setTimeout(look, 5000);
    const every = setInterval(look, 20_000);
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    return () => {
      clearTimeout(again);
      clearInterval(every);
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('focus', look);
    };
  }, []);
  // pals' first, then everyone's; a pal's public one shows once
  const pals = new Set(store.palKinos.map((t) => t.host));
  const counts = new Map(store.publicKinos.map((t) => [t.host, t.watching]));
  const open = [...store.palKinos, ...store.publicKinos.filter((t) => !pals.has(t.host))];
  if (!store.ready)
    return (
      <div className="lobby">
        <div className="card">
          <h2>Kino needs %trunk</h2>
          <p>
            Kino finds your friends through %trunk on your ship, the same as Realm’s calls and rooms.
            Install %trunk, then open Kino again.
          </p>
        </div>
      </div>
    );
  return (
    <div className="lobby">
      {store.invites.length > 0 && (
        <div className="card wide">
          <h2>Invitations</h2>
          {store.invites.map((i) => (
            <div key={i.host} className="line">
              <Face ship={i.host} size={36} />
              <div className="who">
                <b>{i.title || `${name(i.host)}’s Kino`}</b>
                <span className="sub">from {name(i.host)}</span>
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
      {open.length > 0 && (
        <div className="card wide">
          <h2>Open now</h2>
          {open.map((t) => (
            <div key={t.host} className="line">
              <Face ship={t.host} size={36} />
              <div className="who">
                <b>{t.title || `${name(t.host)}’s Kino`}</b>
                <span className="sub">
                  {name(t.host)}
                  {!!counts.get(t.host) && ` · ${counts.get(t.host)} watching`}
                </span>
              </div>
              <button className="btn small" onClick={() => store.join(t.host)}>
                Join
              </button>
            </div>
          ))}
        </div>
      )}
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          store.openKino(title);
        }}
      >
        <h2>Host</h2>
        <p>Show a video from this device, or a YouTube or video link. Friends join with your name, {store.ourId}.</p>
        <input
          className="field"
          aria-label="Your Kino’s name"
          placeholder={`${store.ourId}’s Kino`}
          maxLength={80}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <AccessPicker />
        <button className="btn full">Open my Kino</button>
      </form>
      <div className="card">
        <h2>Join</h2>
        <p>The host’s name. They let you in, unless their Kino is open to you.</p>
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (host.trim()) store.join(host);
          }}
        >
          <ShipField value={host} onChange={setHost} />
          <button className="btn" disabled={!host.trim()}>
            Join
          </button>
        </form>
        {store.recent.length > 0 && (
          <div className="chips">
            {store.recent.map((h) => (
              <button key={h} className="chip" onClick={() => store.join(h)}>
                {name(h)}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});

const ShipField = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <input
    className="field"
    aria-label="Ship name"
    placeholder="~sampel-palnet"
    autoCapitalize="none"
    autoCorrect="off"
    spellCheck={false}
    value={value}
    onChange={(e) => onChange(e.target.value)}
  />
);

const ACCESS: { value: Access; label: string }[] = [
  { value: 'friends', label: 'Friends' },
  { value: 'public', label: 'Public' },
  { value: 'invite', label: 'Invite only' },
];
const AccessPicker = observer(function AccessPicker() {
  return (
    <Choice label="Who comes straight in" value={store.access} options={ACCESS} onChange={(a) => store.setAccess(a)} />
  );
});

// ---------------------------------------------------------------
// hosting or watching

type Part = 'controls' | 'watchers' | 'invite' | 'chat';
const FOLDED = 'kino-folded';
const readFolded = (): Part[] => {
  try {
    const all = JSON.parse(localStorage.getItem(FOLDED) || '');
    if (Array.isArray(all)) return all;
  } catch {
    // nothing kept yet
  }
  return ['invite'];
};

/** A part of the side panel, under a heading that folds it away. */
function Section(props: {
  part: Part;
  title: string;
  folded: Part[];
  fold: (part: Part) => void;
  /** news while it's folded */
  badge?: number;
  children: ReactNode;
}) {
  const open = !props.folded.includes(props.part);
  return (
    <section className={`part ${props.part}-part${open ? ' open' : ''}`}>
      <h2>
        <button aria-expanded={open} onClick={() => props.fold(props.part)}>
          <Icon name="caret" size={16} />
          {props.title}
          {!open && !!props.badge && <span className="badge">{props.badge}</span>}
        </button>
      </h2>
      {open && props.children}
    </section>
  );
}

/** The film, and beside it who's watching, the controls and the chat. */
const Room = observer(function Room() {
  const hosting = store.mode === 'hosting';
  const [folded, setFolded] = useState(readFolded);
  const fold = (part: Part) => {
    const next = folded.includes(part) ? folded.filter((p) => p !== part) : [...folded, part];
    setFolded(next);
    localStorage.setItem(FOLDED, JSON.stringify(next));
  };
  // on a phone the controls fold when a film starts, to leave room for the chat
  const showing = !!store.player;
  useEffect(() => {
    if (showing && matchMedia('(max-width: 759px)').matches)
      setFolded((f) => (f.includes('controls') ? f : [...f, 'controls']));
  }, [showing]);
  const said = store.chat.length;
  const chatOpen = !folded.includes('chat');
  const [seen, setSeen] = useState(said);
  useEffect(() => {
    if (chatOpen) setSeen(said);
  }, [chatOpen, said]);
  const section = { folded, fold };
  return (
    <div className="room">
      <Stage />
      <aside>
        <div className="upper">
          {hosting && <Knocks />}
          <Section part="watchers" title={`Watchers (${store.roster.length})`} {...section}>
            <Watchers />
          </Section>
          {hosting && (
            <Section part="controls" title="Controls" {...section}>
              <Show />
            </Section>
          )}
          {hosting && (
            <Section part="invite" title="Invite" {...section}>
              <Invite />
            </Section>
          )}
        </div>
        <Section part="chat" title="Chat" badge={Math.max(0, said - seen)} {...section}>
          <Chat />
        </Section>
      </aside>
    </div>
  );
});

const Knocks = observer(function Knocks() {
  const name = useName();
  if (!store.knocks.length) return null;
  return (
    <div className="knocks">
      {store.knocks.map((k) => (
        <div key={k.id} className="line">
          <Face ship={k.ship} size={30} />
          <div className="who">
            <b>{name(k.ship)}</b>
            <span className="sub">wants to come in</span>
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
  );
});

/** redraws every half second while the film is up */
function useTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const iv = setInterval(() => set((n) => n + 1), 500);
    return () => clearInterval(iv);
  }, [on]);
}

/** The film: the host's stream as it arrives, or a player here. */
const Stage = observer(function Stage() {
  const name = useName();
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const theirVideo = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  const [volume, setVolume] = useState(1);
  const hosting = store.mode === 'hosting';
  const watching = store.mode === 'watching';
  const p = store.player;
  // (an old Theater host sends no source: it streamed)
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
    v.play().then(
      () => setBlocked(false),
      () => setBlocked(true)
    );
  }, [theirs, store.filmStream]);

  useEffect(() => {
    p?.setVolume(volume);
    if (theirVideo.current) theirVideo.current.volume = volume;
  }, [volume, p, theirs]);

  let position = 0;
  let duration = 0;
  let playing = false;
  const live = hosting ? !!p?.live : !!store.movie?.live;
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
    <div className="stage-wrap" ref={wrap}>
      <div className="stage" ref={box}>
        <video ref={theirVideo} playsInline className="kino-video" style={{ display: theirs ? 'block' : 'none' }} />
        {!showing && (
          <div className="placeholder">
            {copy?.failed ? (
              copy.failed
            ) : copy ? (
              <>
                <div>Getting the film…</div>
                <div className="progress">
                  <span style={{ width: `${copy.size ? (100 * copy.got) / copy.size : 0}%` }} />
                </div>
                <div className="sub">
                  {Math.round(copy.got / 1048576)} of {Math.round(copy.size / 1048576)} MB
                </div>
              </>
            ) : hosting ? (
              'Your Kino is open. Pick something to show.'
            ) : (
              `Waiting for ${name(store.host)} to start something.`
            )}
          </div>
        )}
        {blocked && theirs && (
          <button
            className="unmute"
            onClick={() =>
              theirVideo.current?.play().then(
                () => setBlocked(false),
                () => undefined
              )
            }
          >
            Tap to play
          </button>
        )}
      </div>
      <div className="controls">
        {showing ? (
          <>
            <button
              className="play"
              disabled={!can}
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={() => store.controlMovie({ action: playing ? 'pause' : 'play' })}
            >
              {playing ? '❚❚' : '▶'}
            </button>
            {live ? <span className="film live">Live</span> : <span className="time">{fmt(position)}</span>}
            {!live && <input
              className="seek"
              type="range"
              aria-label="Position"
              min={0}
              max={Math.max(1, duration)}
              step={1}
              value={Math.min(position, duration || position)}
              disabled={!can || !duration}
              onChange={(e) => store.controlMovie({ action: 'seek', position: Number(e.target.value) })}
            />}
            {!live && <span className="time">{fmt(duration)}</span>}
            <label className="volume">
              <Icon name="volume" size={18} />
              <input
                type="range"
                aria-label="Volume"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
              />
            </label>
          </>
        ) : (
          <span className="film">{watching ? store.movie?.title ?? '' : ''}</span>
        )}
        <button
          className={`round${store.micOn ? ' on' : ''}`}
          aria-label={store.micOn ? 'Mute' : 'Talk'}
          title={store.micOn ? 'Mute' : 'Talk'}
          onClick={() => store.toggleMic()}
        >
          <Icon name={store.micOn ? 'mic' : 'mic-off'} />
        </button>
        {showing && document.fullscreenEnabled && (
          <button
            className="round"
            aria-label="Full screen"
            title="Full screen"
            onClick={() =>
              (document.fullscreenElement ? document.exitFullscreen() : wrap.current!.requestFullscreen()).catch(
                () => undefined
              )
            }
          >
            <Icon name="full" />
          </button>
        )}
      </div>
      {showing && !store.canControl && (
        <div className="only">Only {name(store.host)} plays, pauses and skips.</div>
      )}
    </div>
  );
});

const Chat = observer(function Chat() {
  const name = useName();
  const [text, setText] = useState('');
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [store.chat.length]);
  return (
    <>
      <div className="lines" ref={list}>
        {store.chat.length === 0 && <p className="hint">Say something to everyone watching.</p>}
        {store.chat.map((l, i) => (
          <div key={`${l.time}-${i}`} className={`said${l.from === store.ourId ? ' mine' : ''}`}>
            <span className="by">
              <b>{l.from === store.ourId ? 'You' : name(l.from)}</b>
              <time dateTime={new Date(l.time).toISOString()} title={new Date(l.time).toLocaleString()}>
                {clock(l.time)}
              </time>
            </span>
            <span>{l.text}</span>
          </div>
        ))}
      </div>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          store.sendChat(text.trim());
          setText('');
        }}
      >
        <input
          className="field"
          aria-label="Message"
          placeholder="Message"
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="round" aria-label="Send" disabled={!text.trim()}>
          <Icon name="send" />
        </button>
      </form>
    </>
  );
});

const Watchers = observer(function Watchers() {
  const name = useName();
  const got = (m: (typeof store.roster)[number]) => {
    const to = store.roster.filter((o) => o.from === m.ship).length;
    const passing = to ? `passing the film on to ${to}` : m.from ? `gets the film from ${m.from === store.ourId ? 'you' : name(m.from)}` : null;
    return m.ship === store.host
      ? 'host'
      : passing
      ? passing
      : typeof m.got !== 'number'
      ? null
      : m.got === -1
      ? 'can’t keep a copy'
      : m.got < 1
      ? `getting the film: ${Math.round(m.got * 100)}%`
      : 'has the film';
  };
  return (
    <div className="everyone">
      {store.roster.map((m) => (
        <div key={m.ship} className="line person">
          <Face ship={m.ship} size={28} />
          <div className="who">
            <b>{m.ship === store.ourId ? 'You' : name(m.ship)}</b>
            {got(m) && <span className="sub">{got(m)}</span>}
          </div>
          <Icon name={m.mic ? 'mic' : 'mic-off'} size={14} />
        </div>
      ))}
    </div>
  );
});

/** Host: ask someone over. Who hasn't come yet can be uninvited. */
const Invite = observer(function Invite() {
  const name = useName();
  const [ship, setShip] = useState('');
  const here = new Set(store.roster.map((m) => m.ship));
  const waiting = store.invited.filter((s) => !here.has(s));
  return (
    <>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (store.invite(ship)) setShip('');
        }}
      >
        <ShipField value={ship} onChange={setShip} />
        <button className="btn" disabled={!ship.trim()}>
          Invite
        </button>
      </form>
      {waiting.length > 0 && (
        <div className="chips">
          {waiting.map((s) => (
            <button key={s} className="chip" onClick={() => store.uninvite(s)} title={`Take back ${s}’s invitation`}>
              {name(s)} · invited ✕
            </button>
          ))}
        </div>
      )}
    </>
  );
});

const DELIVERY: { value: Delivery; label: string }[] = [
  { value: 'stream', label: 'Stream' },
  { value: 'copy', label: 'Everyone receives the file first' },
];

/** Host: what to show, and how. */
const Show = observer(function Show() {
  const file = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const during = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Choice label="How it reaches everyone" value={store.delivery} options={DELIVERY} onChange={(d) => store.setDelivery(d)} />
      <input
        ref={file}
        type="file"
        accept="video/*,.mkv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) during(() => store.startMovie(f));
        }}
      />
      <button className="btn full" disabled={busy} onClick={() => file.current?.click()}>
        <Icon name="video" size={18} /> {busy ? 'Opening…' : 'Pick a video'}
      </button>
      <h3>Link</h3>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (link.trim()) during(async () => (await store.startLink(link)) && setLink(''));
        }}
      >
        <input
          className="field"
          aria-label="Link"
          placeholder="YouTube, Vimeo, MP4…"
          autoCapitalize="none"
          autoCorrect="off"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
        <button className="btn" disabled={!link.trim() || busy}>
          Show
        </button>
      </form>
      <AccessPicker />
      <label className="check">
        <input type="checkbox" checked={store.hostOnly} onChange={(e) => store.setHostOnly(e.target.checked)} />
        Only I play, pause and skip
      </label>
    </>
  );
});
