// Theater: watch a video together. Host a Theater and pick a file, or
// join a friend's by their @p. See theaterStore.ts for how it works.
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import {
  AppShell,
  Banner,
  Button,
  Input,
  ShipAvatar,
  Spacer,
  text,
  Toolbar,
  ToolbarTitle,
  useShipName,
} from '../Grubbery/ui';
import { normalizeShip, theaterStore as store } from './theaterStore';

const VIDEO_FILES =
  'video/*,.mp4,.m4v,.mov,.mkv,.webm,.ogv,.avi,.mpg,.mpeg,.ts';

const fmt = (sec: number) => {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
};

/** Re-render every so often while something plays (the time line). */
const useTick = (on: boolean, ms = 250) => {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [on, ms]);
};

const MicIcon = ({ on, size = 16 }: { on: boolean; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} style={{ flexShrink: 0 }}>
    <path
      d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z"
      fill="currentColor"
    />
    {!on && (
      <path d="M4 4l16 16" stroke="currentColor" strokeWidth="2" fill="none" />
    )}
  </svg>
);

// ------------------ home: host or join ------------------ //

const HomePresenter = () => {
  const name = useShipName();
  const [title, setTitle] = useState(store.savedTitle);
  const [who, setWho] = useState('');
  const valid = !!normalizeShip(who);

  return (
    <Home>
      {!store.ready && (
        <Banner tone="error" style={{ borderRadius: 10 }}>
          Theater uses %trunk on your ship to reach your friends, and it isn't
          ready ({store.trunkStatus}). Rooms in the system bar shows how to set
          it up.
        </Banner>
      )}
      <Cards>
        <Card>
          <h2>Host a Theater</h2>
          <p>
            Open a Theater on your ship, pick a video, and friends join with
            your name, <b>{store.ourId}</b>. It plays here and streams straight
            to them, in step, with sound in stereo.
          </p>
          <Input
            placeholder={`${store.ourId}'s Theater`}
            value={title}
            maxLength={80}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && store.openTheater(title)}
          />
          <Button
            primary
            disabled={!store.ready}
            onClick={() => store.openTheater(title)}
          >
            Open Theater
          </Button>
        </Card>
        <Card>
          <h2>Join a Theater</h2>
          <p>
            Type the ship that's hosting. They let you in, and you're watching.
          </p>
          <Input
            placeholder="~sampel-palnet"
            value={who}
            onChange={(e) => setWho(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && valid && store.join(who)}
          />
          <Button
            primary
            disabled={!valid || !store.ready}
            onClick={() => store.join(who)}
          >
            Join
          </Button>
        </Card>
      </Cards>
      {store.invites.length > 0 && (
        <List>
          <h3>Invitations</h3>
          {store.invites.map((i) => (
            <Row key={i.host}>
              <ShipAvatar patp={i.host} size={28} />
              <div className="who">
                <span className="name">{name(i.host)}</span>
                <span className="sub">{i.title || 'Theater'}</span>
              </div>
              <Spacer />
              <Button primary onClick={() => store.join(i.host)}>
                Join
              </Button>
              <Button onClick={() => store.dismissInvite(i.host)}>
                Not Now
              </Button>
            </Row>
          ))}
        </List>
      )}
      {store.recent.length > 0 && (
        <List>
          <h3>Watched with recently</h3>
          {store.recent.map((h) => (
            <Row key={h}>
              <ShipAvatar patp={h} size={28} />
              <div className="who">
                <span className="name">{name(h)}</span>
                {name(h) !== h && <span className="sub">{h}</span>}
              </div>
              <Spacer />
              <Button onClick={() => store.join(h)} disabled={!store.ready}>
                Join
              </Button>
              <Button onClick={() => store.forget(h)}>Forget</Button>
            </Row>
          ))}
        </List>
      )}
    </Home>
  );
};
const HomeView = observer(HomePresenter);

// ------------------ side: who's here, knocks, invites, chat ------------------ //

const SidePresenter = () => {
  const name = useShipName();
  const [msg, setMsg] = useState('');
  const [inv, setInv] = useState('');
  const chatEnd = useRef<HTMLDivElement>(null);
  const hosting = store.mode === 'hosting';

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ block: 'end' });
  }, [store.chat.length]);

  const send = () => {
    if (!msg.trim()) return;
    store.sendChat(msg);
    setMsg('');
  };
  const invite = () => {
    if (store.invite(inv)) setInv('');
  };

  return (
    <Side>
      <Section>
        <h3>Watching · {store.roster.length}</h3>
        {store.roster.map((m) => (
          <Row key={m.ship} compact>
            <ShipAvatar patp={m.ship} size={24} />
            <div className="who">
              <span className="name">
                {name(m.ship)}
                {m.ship === store.ourId ? ' (you)' : ''}
              </span>
              {m.ship === store.host && <span className="sub">host</span>}
            </div>
            <Spacer />
            <span style={{ color: text(m.mic ? 0.8 : 0.3) }}>
              <MicIcon on={m.mic} size={14} />
            </span>
          </Row>
        ))}
      </Section>
      {hosting && store.knocks.length > 0 && (
        <Section>
          <h3>Asking to join</h3>
          {store.knocks.map((k) => (
            <Knock key={k.id}>
              <Row compact>
                <ShipAvatar patp={k.ship} size={24} />
                <div className="who">
                  <span className="name">{name(k.ship)}</span>
                  {name(k.ship) !== k.ship && (
                    <span className="sub">{k.ship}</span>
                  )}
                </div>
              </Row>
              <div className="actions">
                <Button primary onClick={() => store.letIn(k.ship)}>
                  Let In
                </Button>
                <Button onClick={() => store.decline(k.ship)}>Decline</Button>
              </div>
            </Knock>
          ))}
        </Section>
      )}
      {hosting && (
        <Section>
          <h3>Invite</h3>
          <div style={{ display: 'flex', gap: 6 }}>
            <Input
              placeholder="~sampel-palnet"
              value={inv}
              onChange={(e) => setInv(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && invite()}
              style={{ flex: 1, minWidth: 0 }}
            />
            <Button onClick={invite} disabled={!normalizeShip(inv)}>
              Invite
            </Button>
          </div>
          <Hint>
            Invited ships come straight in; anyone else who joins with your name
            knocks first.
          </Hint>
          {store.invited.length > 0 && (
            <Chips>
              {store.invited.map((s) => (
                <span key={s} className="chip">
                  {s}
                  <button title="Remove" onClick={() => store.uninvite(s)}>
                    ×
                  </button>
                </span>
              ))}
            </Chips>
          )}
        </Section>
      )}
      <Chat>
        <h3>Chat</h3>
        <div className="lines">
          {store.chat.length === 0 && (
            <Hint>Say something to everyone watching.</Hint>
          )}
          {store.chat.map((c, i) => (
            <div key={`${c.time}-${i}`} className="line">
              <span className="from">{name(c.from)}</span> {c.text}
            </div>
          ))}
          <div ref={chatEnd} />
        </div>
        <Input
          placeholder={
            store.mode === 'joining' ? 'Not connected yet' : 'Message'
          }
          disabled={store.mode === 'joining'}
          value={msg}
          maxLength={1000}
          onChange={(e) => setMsg(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
        />
      </Chat>
    </Side>
  );
};
const SideView = observer(SidePresenter);

// ------------------ the window ------------------ //

const TheaterPresenter = () => {
  const fileInput = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const theirVideo = useRef<HTMLVideoElement>(null);
  const [volume, setVolume] = useState(1);
  const [blocked, setBlocked] = useState(false);
  const [starting, setStarting] = useState(false);
  const name = useShipName();

  const hosting = store.mode === 'hosting';
  const watching = store.mode === 'watching';
  const mine = hosting && !!store.movieEl;
  const theirs = watching && !!store.filmStream && !!store.movie;
  const showing = mine || theirs;
  useTick(showing);

  useEffect(() => {
    store.windowOpened();
    return () => store.windowClosed();
  }, []);

  // ours: the store's element, shown on the stage
  useEffect(() => {
    const el = store.movieEl;
    const box = stage.current;
    if (!mine || !el || !box) return;
    el.className = 'theater-video';
    el.controls = false;
    box.prepend(el);
    return () => {
      if (el.parentElement === box) el.remove();
    };
  }, [mine, store.movieEl]);

  // theirs: the film as it arrives from the host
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

  useEffect(() => {
    if (store.movieEl) store.movieEl.volume = volume;
    if (theirVideo.current) theirVideo.current.volume = volume;
  }, [volume, store.movieEl, theirs]);

  let position = 0;
  let duration = 0;
  let playing = false;
  if (mine && store.movieEl) {
    const el = store.movieEl;
    position = el.currentTime;
    duration = Number.isFinite(el.duration) ? el.duration : 0;
    playing = !el.paused && !el.ended;
  } else if (store.movie) {
    const m = store.movie;
    playing = m.playing;
    duration = m.duration;
    position = m.position + (playing ? (Date.now() - m.at) / 1000 : 0);
    if (duration) position = Math.min(position, duration);
  }

  const pick = () => {
    store.clearError();
    fileInput.current?.click();
  };
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setStarting(true);
    try {
      await store.startMovie(file);
    } finally {
      setStarting(false);
    }
  };
  const fullscreen = () => {
    const box = stage.current;
    if (!box) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else box.requestFullscreen().catch(() => {});
  };

  const filmTitle = mine ? store.movieTitle : store.movie?.title;
  const title = store.active ? store.title || 'Theater' : 'Theater';
  let subtitle = 'Watch a video together';
  if (hosting) {
    const n = store.roster.length - 1;
    subtitle = `You're hosting · ${
      n === 0 ? 'nobody else yet' : `${n} watching`
    }`;
    if (filmTitle) subtitle += ` · ${filmTitle}`;
  } else if (store.active) {
    subtitle = `Hosted by ${name(store.host)}`;
    if (filmTitle) subtitle += ` · ${filmTitle}`;
  }

  return (
    <AppShell style={{ flexDirection: 'column' }}>
      <Toolbar>
        <ToolbarTitle>
          <span className="title">{title}</span>
          <span className="sub">{subtitle}</span>
        </ToolbarTitle>
        <Spacer />
        {hosting && mine && (
          <Button danger onClick={() => store.stopMovie()}>
            Stop Showing
          </Button>
        )}
        {hosting && !mine && (
          <Button primary onClick={pick} disabled={starting}>
            {starting ? 'Opening…' : 'Show a Video…'}
          </Button>
        )}
        {(hosting || watching) && (
          <Button
            onClick={() => store.toggleMic()}
            title={store.micOn ? 'Mute your microphone' : 'Talk to everyone'}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <MicIcon on={store.micOn} size={14} />
            {store.micOn ? 'Mute' : 'Talk'}
          </Button>
        )}
        {hosting && (
          <Button onClick={() => store.closeTheater()}>Close Theater</Button>
        )}
        {watching && <Button onClick={() => store.leave()}>Leave</Button>}
        {store.mode === 'joining' && (
          <Button onClick={() => store.leave()}>Cancel</Button>
        )}
      </Toolbar>
      {store.error && (
        <Banner tone="error" onClick={() => store.clearError()}>
          {store.error}
        </Banner>
      )}
      {store.notice && store.active && (
        <Banner onClick={() => store.clearNotice()}>{store.notice}</Banner>
      )}
      {store.micOn && showing && (
        <Banner>
          You're talking while the film plays. Wear headphones, or everyone
          hears the film twice.
        </Banner>
      )}
      {!store.active ? (
        <HomeView />
      ) : (
        <Body>
          <Stage ref={stage} onDoubleClick={showing ? fullscreen : undefined}>
            {watching && (
              <video
                ref={theirVideo}
                className="theater-video"
                playsInline
                autoPlay
                style={{ display: theirs ? undefined : 'none' }}
              />
            )}
            {theirs && blocked && (
              <Center>
                <Button
                  primary
                  onClick={() =>
                    theirVideo.current
                      ?.play()
                      .then(() => setBlocked(false))
                      .catch(() => {})
                  }
                >
                  Start Watching
                </Button>
              </Center>
            )}
            {!showing && (
              <Center>
                <Intro>
                  {store.mode === 'joining' && (
                    <>
                      <div className="title">{store.status}</div>
                      <div className="body">
                        {store.host} gets a knock in their Theater, unless they
                        invited you.
                      </div>
                    </>
                  )}
                  {hosting && (
                    <>
                      <div className="title">Your Theater is open</div>
                      <div className="body">
                        Friends join from their own Theater with your name,{' '}
                        <b>{store.ourId}</b>, or invite them on the right. Show
                        a video whenever you're ready.
                      </div>
                      <Button primary onClick={pick} disabled={starting}>
                        {starting ? 'Opening…' : 'Show a Video…'}
                      </Button>
                    </>
                  )}
                  {watching && (
                    <>
                      <div className="title">You're in</div>
                      <div className="body">
                        Waiting for {name(store.host)} to show a video.
                      </div>
                    </>
                  )}
                </Intro>
              </Center>
            )}
            {showing && (
              <Controls>
                <RoundButton
                  title={playing ? 'Pause' : 'Play'}
                  onClick={() =>
                    store.controlMovie({ action: playing ? 'pause' : 'play' })
                  }
                >
                  {playing ? (
                    <svg viewBox="0 0 24 24" width="18" height="18">
                      <rect
                        x="6"
                        y="5"
                        width="4"
                        height="14"
                        rx="1"
                        fill="currentColor"
                      />
                      <rect
                        x="14"
                        y="5"
                        width="4"
                        height="14"
                        rx="1"
                        fill="currentColor"
                      />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" width="18" height="18">
                      <path d="M8 5.5v13l11-6.5-11-6.5z" fill="currentColor" />
                    </svg>
                  )}
                </RoundButton>
                <Time>{fmt(position)}</Time>
                <Range
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.5}
                  value={Math.min(position, duration || 1)}
                  disabled={!duration}
                  onChange={(e) =>
                    store.controlMovie({
                      action: 'seek',
                      position: Number(e.target.value),
                    })
                  }
                  style={{ flex: 1 }}
                  aria-label="Position"
                />
                <Time>{fmt(duration)}</Time>
                <svg
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  style={{ opacity: 0.8 }}
                >
                  <path
                    d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z"
                    fill="currentColor"
                  />
                </svg>
                <Range
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  style={{ width: 90 }}
                  aria-label="Volume"
                />
                <RoundButton title="Full screen" onClick={fullscreen}>
                  <svg viewBox="0 0 24 24" width="16" height="16">
                    <path
                      d="M4 9V4h5v2H6v3H4zm10-5h6v5h-2V6h-4V4zM4 15h2v3h3v2H4v-5zm14 0h2v5h-5v-2h3v-3z"
                      fill="currentColor"
                    />
                  </svg>
                </RoundButton>
              </Controls>
            )}
          </Stage>
          <SideView />
        </Body>
      )}
      <input
        ref={fileInput}
        type="file"
        accept={VIDEO_FILES}
        style={{ display: 'none' }}
        onChange={onFile}
      />
    </AppShell>
  );
};

export const Theater = observer(TheaterPresenter);

// ------------------ styles ------------------ //

const Home = styled.div`
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 24px 28px;
`;

const Cards = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
`;

const Card = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 18px;
  border-radius: 12px;
  background: ${text(0.04)};
  border: 1px solid ${text(0.08)};

  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }
  p {
    margin: 0 0 4px;
    font-size: 13px;
    line-height: 1.5;
    color: ${text(0.6)};
    flex: 1;
  }
  button {
    align-self: flex-start;
  }
`;

const List = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;

  h3 {
    margin: 0 0 4px;
    font-size: 12px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: ${text(0.5)};
  }
`;

const Row = styled.div<{ compact?: boolean }>`
  display: flex;
  align-items: center;
  gap: ${(p) => (p.compact ? 8 : 10)}px;
  padding: ${(p) => (p.compact ? '4px 0' : '8px 10px')};
  border-radius: 8px;

  .who {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .name {
    font-size: 13px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    font-size: 11px;
    color: ${text(0.5)};
  }
`;

const Body = styled.div`
  flex: 1;
  min-height: 0;
  display: flex;
`;

const Side = styled.div`
  width: 272px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid ${text(0.08)};

  h3 {
    margin: 0 0 6px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: ${text(0.5)};
  }
`;

const Section = styled.div`
  padding: 12px 14px;
  border-bottom: 1px solid ${text(0.08)};
`;

const Knock = styled.div`
  padding: 6px 0;
  .actions {
    display: flex;
    gap: 6px;
    margin-top: 4px;
  }
`;

const Hint = styled.div`
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.4;
  color: ${text(0.5)};
`;

const Chips = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 8px;

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px 4px 2px 8px;
    border-radius: 10px;
    font-size: 11px;
    background: ${text(0.07)};
  }
  button {
    all: unset;
    cursor: pointer;
    padding: 0 4px;
    color: ${text(0.5)};
  }
`;

const Chat = styled.div`
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  gap: 8px;

  .lines {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    font-size: 13px;
    line-height: 1.45;
    user-select: text;
  }
  .line {
    margin-bottom: 4px;
    word-wrap: break-word;
  }
  .from {
    font-weight: 600;
  }
`;

const Stage = styled.div`
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #0b0c10;
  overflow: hidden;

  .theater-video {
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #000;
  }

  &:fullscreen .theater-video {
    height: 100vh;
  }
`;

const Center = styled.div`
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
`;

const Intro = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  max-width: 420px;
  padding: 24px;
  text-align: center;
  color: rgba(255, 255, 255, 0.92);

  .title {
    font-size: 18px;
    font-weight: 600;
  }
  .body {
    font-size: 13px;
    line-height: 1.5;
    color: rgba(255, 255, 255, 0.6);
  }
`;

const Controls = styled.div`
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 12px;
  color: #fff;
  background: rgba(20, 22, 28, 0.72);
  backdrop-filter: blur(16px);
  opacity: 0;
  transition: opacity 0.2s;

  ${Stage}:hover & {
    opacity: 1;
  }
`;

const RoundButton = styled.button`
  all: unset;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  cursor: pointer;
  color: inherit;

  &:hover {
    background: rgba(255, 255, 255, 0.12);
  }
  &:disabled {
    opacity: 0.4;
    cursor: default;
  }
`;

const Time = styled.span`
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: rgba(255, 255, 255, 0.8);
  min-width: 38px;
  text-align: center;
`;

const Range = styled.input`
  accent-color: #fff;
  cursor: pointer;
  height: 4px;
`;
