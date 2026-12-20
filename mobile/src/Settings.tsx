import { useSyncing } from './useSyncing';
import { useEffect, useState } from 'react';

import {
  type NotificationState,
  type ReachSettings,
  type UpdateInfo,
  Ship,
} from './ship';
import { type Theme, getDisplay, getTheme, setDisplay, setTheme } from './theme';
import { type LinkPrefs, linkPrefs, setLinkPrefs } from './prefs';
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
  onComplaint,
}: {
  contacts: Record<string, Contact>;
  status: string;
  url: string | null;
  onClose: () => void;
  onLoggedOut: () => void;
  onChanged: (s: NotificationState) => void;
  onComplaint: () => void;
}) {
  const our = getOur();
  const [state, setState] = useState<NotificationState | null>(null);
  const syncing = useSyncing();
  const [theme, pickTheme] = useState<Theme>(getTheme());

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
              <span className={`dot ${status}${syncing ? ' syncing' : ''}`} /> {statusText(status)}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-title">Notifications</div>
          <p className="card-text">
            Realm listens to your ship itself; no other server is involved.
            Which messages notify you follows your Tlon notification settings
            (direct messages and mentions by default).
          </p>
          <Step
            done={!!state?.allowed}
            label="Allow notifications"
            action={() =>
              Ship.allowNotifications().then((s) => (setState(s), onChanged(s)))
            }
          />
          <Step
            done={!!state?.unrestricted}
            label="Let Realm run in the background"
            action={() =>
              Ship.allowBackground().then((s) => (setState(s), onChanged(s)))
            }
          />
          {oneplus && (
            <p className="card-text small">
              On OnePlus phones also open Settings → Apps → Realm → Battery and
              choose
              <b> Unrestricted</b> (or Battery optimization → Don’t optimize).
              In the recent-apps screen, you can lock Realm so it isn’t cleared.
            </p>
          )}
        </div>

        <Reach ship={our} />

        <div className="card">
          <div className="card-title">Appearance</div>
          <div className="segmented" role="radiogroup" aria-label="Appearance">
            {(['system', 'light', 'dark'] as Theme[]).map((t) => (
              <button
                key={t}
                role="radio"
                aria-checked={theme === t}
                className={theme === t ? 'on' : ''}
                onClick={() => {
                  setTheme(t);
                  pickTheme(t);
                }}
              >
                {t === 'system' ? 'System' : t === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
          <p className="card-text small">
            System follows your phone’s dark mode setting.
          </p>
        </div>

        <Screen />

        <Links />

        <Updates />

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
        <button className="link-btn" onClick={onComplaint}>
          Submit a complaint
        </button>
      </div>
    </div>
  );
}

/** E-ink mode and black and white, each on its own or both. */
function Screen() {
  const [d, setD] = useState(getDisplay);
  return (
    <div className="card">
      <div className="card-title">Screen</div>
      <label className="step toggle">
        <span className="step-label">
          E-ink
          <span className="step-sub">
            For e-paper screens: nothing moves or fades, no see-through panels
            or wallpaper, and stronger text and outlines.
          </span>
        </span>
        <input
          type="checkbox"
          checked={d.eink}
          onChange={(e) => setD(setDisplay({ eink: e.target.checked }))}
        />
      </label>
      <label className="step toggle">
        <span className="step-label">
          Black and white
          <span className="step-sub">
            Everything in black, white and gray, pictures and video too.
          </span>
        </span>
        <input
          type="checkbox"
          checked={d.bw}
          onChange={(e) => setD(setDisplay({ bw: e.target.checked }))}
        />
      </label>
    </div>
  );
}

/** Players and previews under links, or not (they load from YouTube, Spotify and the like). */
function Links() {
  const [p, setP] = useState(linkPrefs);
  const save = (x: Partial<LinkPrefs>) => setP(setLinkPrefs(x));
  return (
    <div className="card">
      <div className="card-title">Links</div>
      <label className="step toggle">
        <span className="step-label">
          Rich links
          <span className="step-sub">
            Players and previews under links (YouTube, Spotify, pictures).
            They load from those sites.
          </span>
        </span>
        <input
          type="checkbox"
          checked={p.rich}
          onChange={(e) => save({ rich: e.target.checked })}
        />
      </label>
      <label className={`step toggle ${p.rich ? 'off' : ''}`}>
        <span className="step-label">
          Load on long press
          <span className="step-sub">Hold a link to show its preview</span>
        </span>
        <input
          type="checkbox"
          checked={p.onHold}
          disabled={p.rich}
          onChange={(e) => save({ onHold: e.target.checked })}
        />
      </label>
    </div>
  );
}

const AFTER = [5, 10, 15, 20, 30, 45, 60, 120, 180, 240, 360, 480, 720, 1440];
const afterLabel = (m: number) =>
  m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours`;

/** A notification, or an alarm, when Realm has lost the ship for a while (ShipService). */
function Reach({ ship }: { ship: string }) {
  const [r, setR] = useState<ReachSettings | null>(null);
  useEffect(() => {
    Ship.reachSettings().then(setR).catch(() => undefined);
  }, []);
  if (!r) return null;
  const save = (p: Partial<ReachSettings>) => {
    const next = { ...r, ...p };
    setR(next);
    Ship.setReachSettings(next).catch(() => undefined);
  };
  const minutes = AFTER.includes(r.minutes)
    ? AFTER
    : [...AFTER, r.minutes].sort((a, b) => a - b);
  return (
    <div className="card">
      <div className="card-title">Unable to reach ship</div>
      <p className="card-text">
        A notification when Realm has been out of touch with {ship} for a
        while.
      </p>
      <label className="step toggle">
        <span className="step-label">Notify me</span>
        <input
          type="checkbox"
          checked={r.on}
          onChange={(e) => save({ on: e.target.checked })}
        />
      </label>
      <div className={`step ${r.on ? '' : 'off'}`}>
        <span className="step-label">After</span>
        <select
          className="form-input inline"
          value={r.minutes}
          disabled={!r.on}
          onChange={(e) => save({ minutes: Number(e.target.value) })}
        >
          {minutes.map((m) => (
            <option key={m} value={m}>
              {afterLabel(m)}
            </option>
          ))}
        </select>
      </div>
      <label className={`step toggle ${r.on ? '' : 'off'}`}>
        <span className="step-label">
          Play an alarm
          <span className="step-sub">
            Rings until you open the notification or Realm reconnects
          </span>
        </span>
        <input
          type="checkbox"
          checked={r.alarm}
          disabled={!r.on}
          onChange={(e) => save({ alarm: e.target.checked })}
        />
      </label>
    </div>
  );
}

/** Realm's own updates, from its public releases on GitHub (Updater.java). */
function Updates() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const check = async () => {
    setChecking(true);
    setProblem(null);
    try {
      const i = await Ship.updateInfo({ check: true });
      setInfo(i);
      if (i.checkError)
        setProblem('Couldn’t check for updates. Try again in a while.');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    Ship.updateInfo({}).then((i) => {
      setInfo(i);
      if (!i.latest) check();
    });
    const h = Ship.addListener('update', (i) =>
      setInfo((old) => ({ ...old, ...i }))
    );
    return () => {
      h.then((x) => x.remove());
    };
  }, []);

  const install = async () => {
    setProblem(null);
    try {
      setInfo(await Ship.installUpdate());
    } catch (e: any) {
      setProblem(String(e?.message ?? e));
    }
  };

  const busy = info?.state === 'downloading' || info?.state === 'installing';
  return (
    <div className="card">
      <div className="card-title">Updates</div>
      {info?.latest ? (
        <>
          <p className="card-text">
            <b>Realm {info.latest}</b> is available. You have {info.current}.
          </p>
          <button className="btn wide" disabled={busy} onClick={install}>
            {info.state === 'downloading'
              ? `Downloading… ${info.percent}%`
              : info.state === 'installing'
              ? 'Installing…'
              : `Update to ${info.latest}`}
          </button>
        </>
      ) : (
        <div className="step">
          <span className="step-label">
            {checking ? 'Checking…' : info ? 'Realm is up to date' : ''}
          </span>
          <button
            className="btn small ghost"
            disabled={checking}
            onClick={check}
          >
            Check now
          </button>
        </div>
      )}
      {(problem || (info?.state === 'failed' && info.error)) && (
        <p className="card-text small error">{problem || info?.error}</p>
      )}
      <label className="step toggle">
        <span className="step-label">Install updates automatically</span>
        <input
          type="checkbox"
          checked={info?.auto ?? true}
          onChange={(e) => {
            const on = e.target.checked;
            Ship.setAutoUpdate({ on });
            setInfo((i) => (i ? { ...i, auto: on } : i));
          }}
        />
      </label>
      <p className="card-text small">
        Realm looks for a new version every few hours and installs it while
        you’re not using it. Android asks you to confirm the first update.
      </p>
    </div>
  );
}

function Step({
  done,
  label,
  action,
}: {
  done: boolean;
  label: string;
  action: () => void;
}) {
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
  s === 'connected'
    ? 'Connected'
    : s === 'connecting'
    ? 'Connecting…'
    : 'Not connected';
