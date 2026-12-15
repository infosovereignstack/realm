import { useEffect, useState } from 'react';

import type { Contact } from './data';
import { type CallState, answer, decline, hangup, setMuted, setSpeaker } from './calls';
import { Avatar, Icon, nameOf } from './components';

/** A call with a pal, over the whole screen, as a phone call looks. */
export function Call({ call, contacts }: { call: CallState; contacts: Record<string, Contact> }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (call.phase !== 'active') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [call.phase]);

  const name = nameOf(call.peer, contacts);
  const incoming = call.dir === 'in' && call.phase === 'ringing';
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
    <div className="call">
      <div className="call-who">
        <Avatar ship={call.peer} contact={contacts[call.peer]} size={112} radius={24} />
        <div className="call-name">{name}</div>
        {name !== call.peer && <div className="call-ship">{call.peer}</div>}
        <div className={`call-status ${call.phase}`}>{status}</div>
      </div>

      {call.phase === 'ended' ? (
        <div className="call-actions" />
      ) : incoming ? (
        <div className="call-actions two">
          <button className="call-btn hang" aria-label="Decline" onClick={decline}>
            <Icon name="hangup" size={30} />
            <span>Decline</span>
          </button>
          <button className="call-btn pick" aria-label="Answer" onClick={answer}>
            <Icon name="phone" size={30} />
            <span>Answer</span>
          </button>
        </div>
      ) : (
        <div className="call-actions">
          <button
            className={`call-btn small ${call.muted ? 'on' : ''}`}
            aria-label={call.muted ? 'Unmute' : 'Mute'}
            onClick={() => setMuted(!call.muted)}
          >
            <Icon name={call.muted ? 'mic-off' : 'mic'} size={26} />
            <span>{call.muted ? 'Unmute' : 'Mute'}</span>
          </button>
          <button className="call-btn hang" aria-label="Hang up" onClick={hangup}>
            <Icon name="hangup" size={30} />
            <span>End</span>
          </button>
          <button
            className={`call-btn small ${call.speaker ? 'on' : ''}`}
            aria-label="Speaker"
            onClick={() => setSpeaker(!call.speaker)}
          >
            <Icon name="speaker" size={26} />
            <span>Speaker</span>
          </button>
        </div>
      )}
    </div>
  );
}

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
