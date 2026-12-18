import { useEffect, useState } from 'react';

import { dmConvo, send } from './data';
import { Ship } from './ship';
import { Icon } from './components';

/** Where complaints go, as a DM. */
export const COMPLAINTS_TO = '~sarhut';

const TOPICS = [
  'Something doesn’t work',
  'Messages',
  'Notifications',
  'Calls',
  'Apps',
  'Updates',
  'Something else',
];

/** A complaint about Realm, sent to ~sarhut as a DM from the user's ship. */
export function Complaint({ onBack }: { onBack: () => void }) {
  const [topic, setTopic] = useState(TOPICS[0]);
  const [details, setDetails] = useState('');
  const [withDevice, setWithDevice] = useState(true);
  const [device, setDevice] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Ship.deviceInfo()
      .then((d) => setDevice(`${d.manufacturer} ${d.model}, Android ${d.android}`))
      .catch(() => undefined);
  }, []);

  const submit = async () => {
    const body = details.trim();
    if (!body) return;
    setBusy(true);
    setError('');
    const lines = [
      'Realm for Android complaint',
      `Topic: ${topic}`,
      '',
      body,
    ];
    if (withDevice)
      lines.push('', `Realm ${__APP_VERSION__}${device ? ` · ${device}` : ''}`);
    try {
      await send(dmConvo(COMPLAINTS_TO), lines.join('\n'));
      setSent(true);
    } catch (e: any) {
      setError(
        e?.code === 'timeout'
          ? 'Your ship didn’t confirm it in time. It may still arrive.'
          : 'Your ship couldn’t send it. Try again in a moment.'
      );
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
        <div className="bar-title">Submit a complaint</div>
      </header>
      {sent ? (
        <div className="settings">
          <div className="card">
            <div className="card-title">Sent</div>
            <p className="card-text">
              Your complaint went to {COMPLAINTS_TO} as a direct message from
              your ship. Any reply will show up in Messages.
            </p>
            <button className="btn wide" onClick={onBack}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <div className="settings">
          <div className="card">
            <p className="card-text">
              Tell us what went wrong. It’s sent to {COMPLAINTS_TO} as a
              direct message from your ship.
            </p>
            <label className="field-label">Topic</label>
            <select
              className="form-input"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
            >
              {TOPICS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <label className="field-label">What happened?</label>
            <textarea
              className="form-input"
              rows={7}
              placeholder="What you did, what you expected, and what happened instead."
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
            <label className="step toggle">
              <span className="step-label">
                Include Realm’s version and my phone’s model
                {device && <span className="step-sub">Realm {__APP_VERSION__} · {device}</span>}
              </span>
              <input
                type="checkbox"
                checked={withDevice}
                onChange={(e) => setWithDevice(e.target.checked)}
              />
            </label>
            {error && <p className="card-text small error">{error}</p>}
            <button
              className="btn wide"
              disabled={busy || !details.trim()}
              onClick={submit}
            >
              {busy ? 'Sending…' : 'Send'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
