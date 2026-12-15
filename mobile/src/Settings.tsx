import { useEffect, useState } from 'react';

import { type NotificationState, Ship } from './ship';
import { type Contact, getOur } from './data';
import { Avatar, Icon } from './components';

/** What notifications need, the connection, and logging out. */
export function Settings({
  contacts,
  status,
  url,
  onClose,
  onLoggedOut,
  onChanged,
}: {
  contacts: Record<string, Contact>;
  status: string;
  url: string | null;
  onClose: () => void;
  onLoggedOut: () => void;
  onChanged: (s: NotificationState) => void;
}) {
  const our = getOur();
  const [state, setState] = useState<NotificationState | null>(null);

  const refresh = () =>
    Ship.notificationState().then((s) => {
      setState(s);
      onChanged(s);
    });

  useEffect(() => {
    refresh();
    // back from Android's settings screen
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const oneplus = /oneplus|oppo|realme/i.test(state?.manufacturer ?? '');

  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Back" onClick={onClose}>
          <Icon name="back" size={24} />
        </button>
        <div className="bar-title">Settings</div>
      </header>
      <div className="settings">
        <div className="card me">
          <Avatar ship={our} contact={contacts[our]} size={56} radius={8} />
          <div>
            <div className="me-name">{contacts[our]?.nickname || our}</div>
            {contacts[our]?.nickname && <div className="me-sub">{our}</div>}
            <div className="me-sub">{url}</div>
            <div className="me-sub">
              <span className={`dot ${status}`} /> {statusText(status)}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-title">Notifications</div>
          <p className="card-text">
            Realm listens to your ship itself; no other server is involved. Which messages notify you
            follows your Tlon notification settings (direct messages and mentions by default).
          </p>
          <Step
            done={!!state?.allowed}
            label="Allow notifications"
            action={() => Ship.allowNotifications().then((s) => (setState(s), onChanged(s)))}
          />
          <Step
            done={!!state?.unrestricted}
            label="Let Realm run in the background"
            action={() => Ship.allowBackground().then((s) => (setState(s), onChanged(s)))}
          />
          {oneplus && (
            <p className="card-text small">
              On OnePlus phones also open Settings → Apps → Realm → Battery and choose
              <b> Unrestricted</b> (or Battery optimization → Don’t optimize). In the recent-apps
              screen, you can lock Realm so it isn’t cleared.
            </p>
          )}
        </div>

        <button
          className="btn danger wide"
          onClick={async () => {
            await Ship.logout();
            onLoggedOut();
          }}
        >
          Log out
        </button>
        <div className="version">Realm for Android {__APP_VERSION__}</div>
      </div>
    </div>
  );
}

function Step({ done, label, action }: { done: boolean; label: string; action: () => void }) {
  return (
    <div className="step">
      <span className={`check ${done ? 'on' : ''}`}>{done ? '✓' : ''}</span>
      <span className="step-label">{label}</span>
      {!done && (
        <button className="btn small" onClick={action}>
          Turn on
        </button>
      )}
    </div>
  );
}

const statusText = (s: string) =>
  s === 'connected' ? 'Connected' : s === 'connecting' ? 'Connecting…' : 'Not connected';
