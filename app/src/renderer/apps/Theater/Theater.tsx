// Theater: watch a movie together in a room. Whoever shows it picks a
// video file; it plays here and goes to the room's %trunk party line as
// its own stream (GaleneLine.shareMovie), so everyone sees the same
// frame. Anyone in the room can play, pause or jump: the request goes to
// the person showing it, over the room's data (RoomsStore.controlMovie).
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import { useRoomsStore } from 'renderer/apps/Rooms/store/RoomsStoreContext';

import {
  AppShell,
  Banner,
  Button,
  Spacer,
  Toolbar,
  ToolbarTitle,
} from '../Grubbery/ui';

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

const TheaterPresenter = () => {
  const rooms = useRoomsStore();
  const fileInput = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const theirVideo = useRef<HTMLVideoElement>(null);
  const [volume, setVolume] = useState(1);
  const [blocked, setBlocked] = useState(false);
  const [starting, setStarting] = useState(false);

  const room = rooms.currentRoom;
  const mine = !!rooms.movieEl && rooms.movieRid === rooms.currentRid;
  const shower = mine ? null : rooms.movieShower;
  const state =
    rooms.movie && shower && rooms.movie.host === shower.peerId
      ? rooms.movie
      : null;
  const showing = mine || !!shower;
  useTick(showing);

  // ours: the store's element, shown on the stage
  useEffect(() => {
    const el = rooms.movieEl;
    const box = stage.current;
    if (!mine || !el || !box) return;
    el.className = 'theater-video';
    el.controls = false;
    box.prepend(el);
    return () => {
      // the store keeps it playing; it only leaves this window
      if (el.parentElement === box) el.remove();
    };
  }, [mine, rooms.movieEl]);

  // theirs: the stream from the line, with its sound
  useEffect(() => {
    const v = theirVideo.current;
    if (!v) return;
    const stream = shower?.movieStream ?? null;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (!stream) return;
    v.play()
      .then(() => setBlocked(false))
      .catch(() => setBlocked(true));
  }, [shower, shower?.movieStream]);

  useEffect(() => {
    if (mine && rooms.movieEl) rooms.movieEl.volume = volume;
    if (theirVideo.current) theirVideo.current.volume = volume;
  }, [volume, mine, rooms.movieEl, shower]);

  // where the movie is now, and how long it is
  let position = 0;
  let duration = 0;
  let playing = false;
  if (mine && rooms.movieEl) {
    const el = rooms.movieEl;
    position = el.currentTime;
    duration = Number.isFinite(el.duration) ? el.duration : 0;
    playing = !el.paused && !el.ended;
  } else if (state) {
    playing = state.playing;
    duration = state.duration;
    position = state.position + (playing ? (Date.now() - state.at) / 1000 : 0);
    if (duration) position = Math.min(position, duration);
  }

  const pick = () => {
    rooms.clearMovieError();
    fileInput.current?.click();
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setStarting(true);
    try {
      await rooms.startMovie(file);
    } finally {
      setStarting(false);
    }
  };

  const togglePlay = () =>
    rooms.controlMovie({ action: playing ? 'pause' : 'play' });

  const seek = (to: number) =>
    rooms.controlMovie({ action: 'seek', position: to });

  const fullscreen = () => {
    const box = stage.current;
    if (!box) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else box.requestFullscreen().catch(() => {});
  };

  const title = (mine ? rooms.movieTitle : state?.title) || 'Theater';

  let subtitle = 'Watch together in a room';
  if (room) subtitle = room.title;
  if (shower) subtitle = `${room?.title ?? 'Room'} · shown by ${shower.peerId}`;
  if (mine) subtitle = `${room?.title ?? 'Room'} · you're showing it`;

  return (
    <AppShell style={{ flexDirection: 'column' }}>
      <Toolbar>
        <ToolbarTitle>
          <span className="title">{title}</span>
          <span className="sub">{subtitle}</span>
        </ToolbarTitle>
        <Spacer />
        {mine && (
          <Button danger onClick={() => rooms.stopMovie()}>
            Stop Showing
          </Button>
        )}
        {!showing && rooms.canShowMovie && (
          <Button primary onClick={pick} disabled={starting}>
            {starting ? 'Opening…' : 'Show a Video…'}
          </Button>
        )}
      </Toolbar>
      {rooms.movieError && (
        <Banner tone="error" onClick={() => rooms.clearMovieError()}>
          {rooms.movieError}
        </Banner>
      )}
      {mine && !rooms.ourPeer.isMuted && (
        <Banner>
          Your microphone is on. Wear headphones, or the film's sound reaches
          the room twice.
        </Banner>
      )}
      <Stage ref={stage} onDoubleClick={showing ? fullscreen : undefined}>
        {shower && (
          <video
            ref={theirVideo}
            className="theater-video"
            playsInline
            autoPlay
          />
        )}
        {shower && blocked && (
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
              <div className="title">
                {!room
                  ? 'Join a room to watch together'
                  : rooms.canShowMovie
                  ? 'Nothing showing yet'
                  : 'Theater needs a party-line room'}
              </div>
              <div className="body">
                {!room ? (
                  <>
                    Open Rooms in the system bar, join or start a room with your
                    friends, then come back here.
                  </>
                ) : rooms.canShowMovie ? (
                  <>
                    Pick a video file on this computer. It plays here and goes
                    to everyone in {room.title} through the room's call, so you
                    all see the same moment. Anyone in the room can pause it.
                  </>
                ) : (
                  <>
                    This room is a direct call. Start a room in Rooms to show a
                    movie.
                  </>
                )}
              </div>
              {room && rooms.canShowMovie && (
                <Button primary onClick={pick} disabled={starting}>
                  {starting ? 'Opening…' : 'Show a Video…'}
                </Button>
              )}
            </Intro>
          </Center>
        )}
        {showing && (
          <Controls>
            <RoundButton
              title={playing ? 'Pause' : 'Play'}
              onClick={togglePlay}
              disabled={!mine && !state}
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
              onChange={(e) => seek(Number(e.target.value))}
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

const Stage = styled.div`
  position: relative;
  flex: 1;
  min-height: 0;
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
