import { useEffect, useRef, type ReactNode } from 'react';

import { onBack } from '../back';
import { Icon } from '../components';
import { poke } from '../ship';
import type { ShipApp } from '../shipApps';
import { type GrubApp, useAppStatus } from './grub';
import './grub.css';

/** Realm's own apps on Grubbery, listed first in Apps. */
export type RealmAppId = 'mail' | 'calendar' | 'forum' | 'theater';

const svg = (body: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">${body}</svg>`
  )}`;

export const TILES: Record<RealmAppId, { title: string; color: string; image: string; grub: GrubApp | null; grubName: string; blurb: string }> = {
  mail: {
    title: 'Mail',
    color: '#dce9fb',
    grub: 'auspex',
    grubName: 'Auspex',
    blurb: 'Signed mail between ships',
    image: svg(`<rect width="120" height="120" fill="#dce9fb"/>
<rect x="22" y="34" width="76" height="54" rx="10" fill="#3d8bff"/>
<path d="M28 42 L60 66 L92 42" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`),
  },
  calendar: {
    title: 'Calendar',
    color: '#fbe3e1',
    grub: 'calendar',
    grubName: 'Calendar',
    blurb: 'Your events, on your ship',
    image: svg(`<rect width="120" height="120" fill="#fbe3e1"/>
<rect x="24" y="24" width="72" height="72" rx="12" fill="#fff"/>
<path d="M24 36 C24 29.4 29.4 24 36 24 H84 C90.6 24 96 29.4 96 36 V44 H24 Z" fill="#ff5a4f"/>
<rect x="36" y="54" width="10" height="9" rx="2.5" fill="#324561"/>
<rect x="55" y="54" width="10" height="9" rx="2.5" fill="#324561"/>
<rect x="74" y="54" width="10" height="9" rx="2.5" fill="#ff5a4f"/>
<rect x="36" y="72" width="10" height="9" rx="2.5" fill="#324561"/>
<rect x="55" y="72" width="10" height="9" rx="2.5" fill="#324561"/>
<rect x="74" y="72" width="10" height="9" rx="2.5" fill="#c8ced8"/>`),
  },
  forum: {
    title: 'Forum',
    color: '#ebe4fd',
    grub: 'lattice',
    grubName: 'Lattice',
    blurb: 'Boards on your ship and others',
    image: svg(`<rect width="120" height="120" fill="#ebe4fd"/>
<path d="M22 38 C22 32.5 26.5 28 32 28 H72 C77.5 28 82 32.5 82 38 V62 C82 67.5 77.5 72 72 72 H46 L32 84 V72 C26.5 72 22 67.5 22 62 Z" fill="#8b5cf6"/>
<path d="M88 50 H90 C94.4 50 98 53.6 98 58 V80 C98 84.4 94.4 88 90 88 H88 V98 L76 88 H54 C49.6 88 46 84.4 46 80 V78 H74 C81.7 78 88 71.7 88 64 Z" fill="#c4b5fd"/>
<rect x="34" y="40" width="36" height="6" rx="3" fill="#fff"/>
<rect x="34" y="53" width="24" height="6" rx="3" fill="#fff"/>`),
  },
  // on %trunk, not Grubbery: never behind the Gate
  theater: {
    title: 'Theater',
    color: '#e3e5ec',
    grub: null,
    grubName: '',
    blurb: 'Watch a video together',
    image: svg(`<rect width="120" height="120" fill="#e3e5ec"/>
<rect x="18" y="30" width="84" height="54" rx="8" fill="#2b2f3a"/>
<path d="M52 45 L74 57 L52 69 Z" fill="#fff"/>
<rect x="44" y="90" width="32" height="6" rx="3" fill="#2b2f3a"/>`),
  },
};

/** Grubbery's Permits page, opened as one of the ship's apps. */
export const PERMITS: ShipApp = {
  desk: 'grubbery',
  title: 'Grubbery',
  image: null,
  color: '#f6ecdc',
  path: '/apps/grubbery/permits',
};

/** While `active`: Android's back calls `fn`. */
export const useBack = (active: boolean, fn: () => void) => {
  const cb = useRef(fn);
  cb.current = fn;
  useEffect(() => (active ? onBack(() => cb.current()) : undefined), [active]);
};

/** A screen's header: back, a title (and a line under it), actions. */
export function Bar({
  title,
  sub,
  onBack: back,
  children,
}: {
  title: ReactNode;
  sub?: ReactNode;
  onBack?: () => void;
  children?: ReactNode;
}) {
  return (
    <header className="bar g-bar">
      {back && (
        <button className="icon-btn" aria-label="Back" onClick={back}>
          <Icon name="back" size={24} />
        </button>
      )}
      <div className={`bar-title${sub ? ' col' : ''}`}>
        <span className="ellipsis" style={{ maxWidth: '100%' }}>
          {title}
        </span>
        {sub && <span className="bar-sub ellipsis">{sub}</span>}
      </div>
      {children}
    </header>
  );
}

/** A sheet from the bottom; back and the backdrop close it. */
export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useBack(true, onClose);
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet g-sheet" onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

/** A screen drawn over the app (an editor); back closes it. */
export function Overlay({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useBack(true, onClose);
  return <div className="overlay g-overlay screen window">{children}</div>;
}

/** A passing notice under the header. */
export function Notice({ text, onClose }: { text: string | null; onClose: () => void }) {
  useEffect(() => {
    if (!text) return;
    const t = setTimeout(onClose, 5000);
    return () => clearTimeout(t);
  }, [text]);
  if (!text) return null;
  return (
    <button className="g-notice" onClick={onClose}>
      {text}
    </button>
  );
}

/**
 * The app itself once its Grubbery app answers; until then, what to do:
 * install Grubbery, allow the app under Permits, or wait for the ship.
 */
export function Gate({
  id,
  onBack: back,
  onOpenPermits,
  children,
}: {
  id: RealmAppId;
  onBack: () => void;
  onOpenPermits: () => void;
  children: ReactNode;
}) {
  const t = TILES[id];
  const { state, grubbery, checking, check } = useAppStatus(t.grub ?? 'auspex');
  const installing = useRef(false);
  // while it isn't there, look again now and then (Grubbery builds its apps itself)
  useEffect(() => {
    if (state === 'ready') return;
    const iv = setInterval(check, installing.current ? 8000 : 30000);
    return () => clearInterval(iv);
  }, [state]);
  if (state === 'ready') return <>{children}</>;
  let title = '';
  let body: ReactNode = null;
  let actions: ReactNode = null;
  if (state === null) {
    return (
      <div className="screen window">
        <Bar title={t.title} onBack={back} />
        <div className="empty">
          <span className="spinner dark" />
        </div>
      </div>
    );
  }
  if (state === 'offline') {
    title = 'Your ship isn’t answering';
    body = `${t.title} will load as soon as your ship is reachable again.`;
    actions = (
      <button className="btn" disabled={checking} onClick={check}>
        Try again
      </button>
    );
  } else if (!grubbery) {
    title = `${t.title} runs on Grubbery`;
    body = `${t.title} keeps everything on your own ship, using ${t.grubName} inside Grubbery. Install Grubbery from ~ricsul-bilwyt and it sets up ${t.grubName} for you.`;
    actions = (
      <button
        className="btn"
        disabled={installing.current}
        onClick={async () => {
          installing.current = true;
          await poke('hood', 'kiln-install', { ship: '~ricsul-bilwyt', desk: 'grubbery', local: 'grubbery' }).catch(
            () => undefined
          );
          check();
        }}
      >
        {installing.current ? 'Installing…' : 'Install Grubbery'}
      </button>
    );
  } else {
    title = `Allow ${t.grubName} in Grubbery`;
    body = `Grubbery is installed. ${t.grubName} starts once you approve the permissions it asks for, under Permits in Grubbery.`;
    actions = (
      <>
        <button className="btn" onClick={onOpenPermits}>
          Open Permits
        </button>
        <button className="btn ghost" disabled={checking} onClick={check}>
          Check again
        </button>
      </>
    );
  }
  return (
    <div className="screen window">
      <Bar title={t.title} onBack={back} />
      <div className="g-gate">
        <img src={t.image} alt="" />
        <div className="g-gate-title">{title}</div>
        <div className="g-gate-body">{body}</div>
        <div className="g-gate-actions">{actions}</div>
      </div>
    </div>
  );
}

/** A day as Mail and Calendar name it. */
export const dayName = (d: Date) => {
  const now = new Date();
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((x - t) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
};
