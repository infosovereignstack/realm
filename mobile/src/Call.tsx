import { useEffect, useRef, useState } from 'react';

import type { Contact } from './data';
import {
  type CallState,
  answer,
  decline,
  flipCamera,
  hangup,
  ourVideo,
  setCamera,
  setMuted,
  setSpeaker,
  theirVideo,
} from './calls';
import { Avatar, Icon, nameOf } from './components';

/** A call with a pal, over the whole screen, as a phone call looks; their video behind it when they send some. */
export function Call({
  call,
  contacts,
}: {
  call: CallState;
  contacts: Record<string, Contact>;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (call.phase !== 'active') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [call.phase]);

  const name = nameOf(call.peer, contacts);
  const incoming = call.dir === 'in' && call.phase === 'ringing';
  const video = call.theirVideo && call.phase !== 'ended';
  const status =
    call.phase === 'ended'
      ? call.why ?? 'Call ended'
      : incoming
      ? 'Incoming call'
      : call.phase === 'ringing'
      ? 'Ringing…'
      : call.phase === 'connecting'
      ? 'Connecting…'
      : clock(now - (call.startedAt ?? now));

  return (
    <div className={`call ${video ? 'video' : ''}`}>
      {video && <Stream className="call-theirs" stream={theirVideo()} />}
      {call.camera && call.phase !== 'ended' && (
        <Stream
          className={`call-ours ${call.facing === 'user' ? 'mirror' : ''}`}
          stream={ourVideo()}
        />
      )}

      <div className="call-who">
        {!video && (
          <Avatar
            ship={call.peer}
            contact={contacts[call.peer]}
            size={112}
            radius={24}
          />
        )}
        <div className="call-name">{name}</div>
        {name !== call.peer && !video && (
          <div className="call-ship">{call.peer}</div>
        )}
        <div className={`call-status ${call.phase}`}>{status}</div>
        {call.route === 'bluetooth' && call.phase !== 'ended' && (
          <div className="call-route">
            <Icon name="bluetooth" size={14} /> Bluetooth
          </div>
        )}
        {call.why && call.phase !== 'ended' && (
          <div className="call-note">{call.why}</div>
        )}
      </div>

      {call.phase === 'ended' ? (
        <div className="call-actions" />
      ) : incoming ? (
        <div className="call-actions two">
          <button
            className="call-btn hang"
            aria-label="Decline"
            onClick={decline}
          >
            <Icon name="hangup" size={30} />
            <span>Decline</span>
          </button>
          <button
            className="call-btn pick"
            aria-label="Answer"
            onClick={answer}
          >
            <Icon name="phone" size={30} />
            <span>Answer</span>
          </button>
        </div>
      ) : (
        <div className="call-controls">
          <div className="call-actions row">
            <button
              className={`call-btn small ${call.muted ? 'on' : ''}`}
              aria-label={call.muted ? 'Unmute' : 'Mute'}
              onClick={() => setMuted(!call.muted)}
            >
              <Icon name={call.muted ? 'mic-off' : 'mic'} size={24} />
              <span>{call.muted ? 'Unmute' : 'Mute'}</span>
            </button>
            <button
              className={`call-btn small ${call.camera ? 'on' : ''}`}
              aria-label={call.camera ? 'Turn camera off' : 'Turn camera on'}
              onClick={() => setCamera(!call.camera)}
            >
              <Icon name={call.camera ? 'video' : 'video-off'} size={24} />
              <span>Camera</span>
            </button>
            {call.camera && (
              <button
                className="call-btn small"
                aria-label="Switch camera"
                onClick={flipCamera}
              >
                <Icon name="flip" size={24} />
                <span>Flip</span>
              </button>
            )}
            <button
              className={`call-btn small ${call.speaker ? 'on' : ''}`}
              aria-label="Speaker"
              onClick={() => setSpeaker(!call.speaker)}
            >
              <Icon name="speaker" size={24} />
              <span>Speaker</span>
            </button>
          </div>
          <div className="call-actions">
            <button
              className="call-btn hang"
              aria-label="Hang up"
              onClick={hangup}
            >
              <Icon name="hangup" size={30} />
              <span>End</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A live video: a stream on a muted, inline <video> (the call's sound plays apart). */
function Stream({
  stream,
  className,
}: {
  stream: MediaStream | null;
  className: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || v.srcObject === stream) return;
    v.srcObject = stream;
    v.play().catch(() => undefined);
  });
  return <video ref={ref} className={className} autoPlay playsInline muted />;
}

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
