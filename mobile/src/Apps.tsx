import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { Contact } from './data';
import { getOur } from './data';
import { Avatar, Icon } from './components';
import { type Mode, ModeSwitch } from './ModeSwitch';
import type { ShipApp } from './shipApps';
import { type PhoneApp, Ship } from './ship';
import { type RealmAppId, TILES } from './grub/ui';
import { GetKinoRow, KINO_DESK, KINO_TILE } from './kino';

/** The top bar of Messages and Apps: you, the slider, settings. */
export function TopBar({
  mode,
  onMode,
  contacts,
  lost,
  onSettings,
  onProfile,
  onRooms,
}: {
  mode: Mode;
  onMode: (m: Mode) => void;
  contacts: Record<string, Contact>;
  /** out of touch with the ship: a small mark on the sigil */
  lost: boolean;
  onSettings: () => void;
  onProfile: () => void;
  onRooms?: () => void;
}) {
  const our = getOur();
  const [menu, setMenu] = useState(false);
  return (
    <header className="bar">
      <button
        className="sigil-btn"
        aria-label={lost ? 'You (not connected to your ship)' : 'You'}
        aria-expanded={menu}
        onClick={() => setMenu((m) => !m)}
      >
        <Avatar ship={our} contact={contacts[our]} size={32} radius={6} />
        {lost && <span className="lost-dot" />}
      </button>
      {menu && (
        <>
          <div className="pop-back" onClick={() => setMenu(false)} />
          <div className="pop">
            <button
              className="pop-item"
              onClick={() => {
                setMenu(false);
                onProfile();
              }}
            >
              <Icon name="user" size={18} />
              <span className="col">
                <b>Your profile</b>
                <span className="pop-sub">{contacts[our]?.nickname || our}</span>
              </span>
            </button>
            {onRooms && (
              <button
                className="pop-item"
                onClick={() => {
                  setMenu(false);
                  onRooms();
                }}
              >
                <Icon name="users" size={18} />
                <span className="col">
                  <b>Rooms</b>
                  <span className="pop-sub">Group calls</span>
                </span>
              </button>
            )}
          </div>
        </>
      )}
      <div className="bar-title">
        <ModeSwitch mode={mode} onChange={onMode} />
      </div>
      <button className="icon-btn" aria-label="Settings" onClick={onSettings}>
        <Icon name="gear" size={22} />
      </button>
    </header>
  );
}

/** An app's tile: its picture, else its color with its first letter. */
export function AppGlyph({ app, size = 40 }: { app: ShipApp; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = {
    width: size,
    height: size,
    borderRadius: size / 4,
    background: app.color,
    flex: 'none' as const,
  };
  if (app.image && !broken) {
    return (
      <span className="app-glyph" style={style}>
        <img src={app.image} alt="" onError={() => setBroken(true)} />
      </span>
    );
  }
  return (
    <span className="app-glyph letter" style={{ ...style, fontSize: size * 0.45 }}>
      {app.title.charAt(0).toUpperCase()}
    </span>
  );
}

/**
 * The ship's apps, A to Z under letter headings, as the desktop's start
 * menu lists them.
 */
export function Apps({
  apps,
  loading,
  onOpen,
  onOpenRealm,
  onGetKino,
  phoneApps,
  top,
}: {
  apps: ShipApp[];
  loading: boolean;
  onOpen: (app: ShipApp) => void;
  /** Realm's own Mail, Calendar and Forum */
  onOpenRealm: (id: RealmAppId) => void;
  /** Kino isn't on the ship yet */
  onGetKino: () => void;
  /** Realm OS: the phone's own apps (null on an ordinary phone) */
  phoneApps?: PhoneApp[] | null;
  top: React.ReactNode;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = apps.filter((a) => a.title.toLowerCase().includes(q));
  const realm = (Object.keys(TILES) as RealmAppId[]).filter((id) => TILES[id].title.toLowerCase().includes(q));
  const getKino =
    !loading && !apps.some((a) => a.desk === KINO_DESK) && KINO_TILE.title.toLowerCase().includes(q);
  const phone = (phoneApps ?? []).filter((a) => a.label.toLowerCase().includes(q));
  const openPhone = (a: PhoneApp) =>
    Ship.openPhoneApp({ pkg: a.pkg, activity: a.activity }).catch(() => undefined);

  // # for anything not A to Z, as the desktop does
  const sections = useMemo(() => {
    const out: { letter: string; apps: ShipApp[] }[] = [];
    for (const app of shown) {
      const first = app.title.charAt(0).toUpperCase();
      const letter = /[A-Z]/.test(first) ? first : '#';
      const last = out[out.length - 1];
      if (last?.letter === letter) last.apps.push(app);
      else out.push({ letter, apps: [app] });
    }
    return out;
  }, [shown]);

  return (
    <div className="screen window">
      {top}
      <div className="search">
        <Icon name="search" size={18} />
        <input
          placeholder="Search apps"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            if (realm[0]) onOpenRealm(realm[0]);
            else if (shown[0]) onOpen(shown[0]);
            else if (phone[0]) openPhone(phone[0]);
          }}
        />
      </div>
      <div className="list">
        {loading && !apps.length && (
          <div className="empty">
            <span className="spinner dark" />
          </div>
        )}
        {(realm.length > 0 || getKino) && (
          <div>
            <div className="app-letter">Realm</div>
            {realm.map((id) => (
              <button key={id} className="row" onClick={() => onOpenRealm(id)}>
                <span className="app-glyph realm" style={{ width: 40, height: 40, borderRadius: 10, background: TILES[id].color, flex: 'none' }}>
                  <img src={TILES[id].image} alt="" />
                </span>
                <span className="row-main">
                  <span className="row-title" style={{ display: 'block' }}>{TILES[id].title}</span>
                  <span className="row-sub" style={{ display: 'block' }}>{TILES[id].blurb}</span>
                </span>
              </button>
            ))}
            {getKino && <GetKinoRow onClick={onGetKino} />}
          </div>
        )}
        {!loading && !shown.length && !realm.length && !getKino && !phone.length && (
          <div className="empty">
            {query ? 'No apps match' : 'No apps installed on your ship'}
          </div>
        )}
        {sections.map(({ letter, apps }) => (
          <div key={letter}>
            <div className="app-letter">{letter}</div>
            {apps.map((app) => (
              <button key={app.desk} className="row" onClick={() => onOpen(app)}>
                <AppGlyph app={app} />
                <span className="row-title">{app.title}</span>
              </button>
            ))}
          </div>
        ))}
        {phone.length > 0 && (
          <div>
            <div className="app-letter">This phone</div>
            {phone.map((a) => (
              <button key={`${a.pkg}/${a.activity}`} className="row" onClick={() => openPhone(a)}>
                <span className="app-glyph" style={{ width: 40, height: 40, flex: 'none' }}>
                  {a.icon && <img src={a.icon} alt="" />}
                </span>
                <span className="row-title">{a.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * An app open below Realm's header. The app itself is a WebView of its own
 * over this page (AppView.java): the ship's login cookie wouldn't reach a
 * frame inside it.
 */
export function AppScreen({
  app,
  onBack,
  hidden,
}: {
  app: ShipApp;
  onBack: () => void;
  /** Realm's page is in front (a call): the app steps aside */
  hidden: boolean;
}) {
  const bar = useRef<HTMLElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);

  useLayoutEffect(() => {
    const top = bar.current?.getBoundingClientRect().bottom ?? 0;
    const bottom = foot.current?.getBoundingClientRect().height ?? 0;
    const dark = document.documentElement.classList.contains('dark');
    Ship.openApp({ path: app.path, top, bottom, dark }).catch(() => undefined);
    return () => {
      Ship.closeApp().catch(() => undefined);
    };
  }, [app.path]);

  useEffect(() => {
    Ship.showApp({ visible: !hidden }).catch(() => undefined);
  }, [hidden]);

  useEffect(() => {
    const h = Ship.addListener('appProgress', (e) => setProgress(e.percent));
    return () => {
      h.then((x) => x.remove());
    };
  }, []);

  return (
    <div className="screen window">
      <header className="bar app-bar" ref={bar}>
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={24} />
        </button>
        <AppGlyph app={app} size={28} />
        <div className="bar-title">
          <span className="ellipsis">{app.title}</span>
        </div>
        <button
          className="icon-btn"
          aria-label="Reload"
          onClick={() => Ship.reloadApp()}
        >
          <Icon name="flip" size={20} />
        </button>
        {progress < 100 && (
          <span className="app-progress" style={{ width: `${progress}%` }} />
        )}
      </header>
      <div className="app-body" />
      <div className="app-foot" ref={foot} />
    </div>
  );
}
