import { useMemo, useState } from 'react';
import sigil from '@urbit/sigil-js';
import { observer } from 'mobx-react-lite';

import { store } from './store';

const PATHS: Record<string, string> = {
  stream: 'M4 6h16M4 12h16M4 18h10',
  hot: 'M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 .3 1.5 1 2 1.5 2C11 8.5 10.5 6 12 3z',
  saved: 'M6 3h12v18l-6-4.5L6 21z',
  mine: 'M12 5v14M5 12h14',
  apps: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  groups: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14a6.5 6.5 0 0 1 3.5 6',
  talk: 'M21 12a8 8 0 0 1-8 8H4l1.8-3A8 8 0 1 1 21 12z',
  forum: 'M3 5h12v8H8l-3 3v-3H3zM18 9h3v8h-2v3l-3-3h-5',
  page: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  video: 'M23 7l-7 5 7 5V7zM14 5H3a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z',
  music: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  theme: 'M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2-.6-1.3.2-2.5 1.5-2.5h2.5A3.5 3.5 0 0 0 21 13c0-5.5-4-10-9-10zM7.5 11h.01M11 7.5h.01M15.5 8.5h.01',
  tag: 'M3 3h8l10 10-8 8L3 11zM7.5 7.5h.01',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  close: 'M6 6l12 12M18 6L6 18',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 0 1-4 0v-.1A1.7 1.7 0 0 0 7.1 19.7l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 0 1 0-4h.1A1.7 1.7 0 0 0 4.3 7.1l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.9-1.2V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7',
  back: 'M15 5l-7 7 7 7',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  share: 'M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M12 15V3M7.5 7.5 12 3l4.5 4.5',
  hide: 'M3 3l18 18M10 5.3A9.6 9.6 0 0 1 12 5c5 0 8.5 4 10 7a15 15 0 0 1-3 4M6.5 6.5A15 15 0 0 0 2 12c1.5 3 5 7 10 7a9.5 9.5 0 0 0 5-1.4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14',
  send: 'M4 12l16-8-6 16-2-6-8-2z',
};
export const Icon = ({ name, size = 18, full }: { name: string; size?: number; full?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={full ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={PATHS[name] ?? PATHS.tag} />
  </svg>
);

/** Pictures from other ships: only ones that are pictures. */
export const safeImage = (s?: string) => (s && /^(https:\/\/|data:image\/)/.test(s) ? s : undefined);

export const Avatar = observer(({ ship, size = 32 }: { ship: string; size?: number }) => {
  const c = store.contacts.get(ship);
  const [broken, setBroken] = useState(false);
  const color = c?.color ?? '#2b2b2b';
  const svg = useMemo(() => {
    try {
      return sigil({ point: ship, size, background: color, foreground: '#ffffff', space: 'default' });
    } catch {
      return null; // moons and comets have no sigil
    }
  }, [ship, size, color]);
  const style = { width: size, height: size, borderRadius: size / 5 };
  const src = safeImage(c?.avatar);
  if (src && !broken) return <img className="avatar" src={src} style={style} alt="" onError={() => setBroken(true)} />;
  if (svg) return <span className="avatar" style={style} dangerouslySetInnerHTML={{ __html: svg }} />;
  return (
    <span className="avatar letter" style={{ ...style, background: color, fontSize: size * 0.45 }}>
      {ship.replace('~', '').charAt(0).toUpperCase()}
    </span>
  );
});

export function Tile({ image, color, title, size = 32 }: { image?: string; color?: string; title: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  const src = safeImage(image);
  const style = { width: size, height: size, borderRadius: size / 5, background: color ?? '#8a8f98' };
  if (src && !broken) return <img className="avatar" src={src} style={style} alt="" onError={() => setBroken(true)} />;
  return (
    <span className="avatar letter" style={{ ...style, fontSize: size * 0.45 }}>
      {(title.match(/[\p{L}\p{N}]/u)?.[0] ?? '·').toUpperCase()}
    </span>
  );
}

export const ago = (at: number) => {
  const m = (Date.now() - at) / 60_000;
  if (m < 1) return 'now';
  if (m < 60) return `${Math.floor(m)} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h`;
  if (m < 10_080) return new Date(at).toLocaleDateString(undefined, { weekday: 'short' });
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};
