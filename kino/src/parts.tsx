import { useMemo } from 'react';
import sigil from '@urbit/sigil-js';

import { scry } from './ship';

export type Contact = { nickname: string; avatar: string | null; color: string };

const tilde = (s: string) => (s.startsWith('~') ? s : `~${s}`);
const value = (f: any) => (f && typeof f === 'object' && 'value' in f ? f.value : f ?? null);
const cssColor = (c: any) => {
  const hex = String(c ?? '').replace(/^0x|^#/, '').replace(/\./g, '').padStart(6, '0').slice(-6);
  return /^[0-9a-f]{6}$/i.test(hex) && hex !== '000000' ? `#${hex}` : '#2b2b2b';
};

/** Names and pictures, from %contacts (its book and everyone it knows). */
export async function loadContacts(): Promise<Record<string, Contact>> {
  for (const p of ['/v1/directory', '/v1/all', '/all']) {
    const all = await scry<Record<string, any>>('contacts', p);
    if (!all || typeof all !== 'object' || !Object.keys(all).length) continue;
    const out: Record<string, Contact> = {};
    for (const [ship, entry] of Object.entries<any>(all)) {
      if (ship.startsWith('0v') || !entry) continue;
      const c = entry.contact ?? entry;
      const pick = (k: string) => value(entry.mod?.[k]) || value(c?.[k]);
      out[tilde(ship)] = { nickname: pick('nickname') || '', avatar: pick('avatar') || null, color: cssColor(value(c?.color)) };
    }
    return out;
  }
  return {};
}

export function Avatar({ ship, contact, size = 40 }: { ship: string; contact?: Contact; size?: number }) {
  const color = contact?.color ?? '#2b2b2b';
  const svg = useMemo(() => {
    try {
      return sigil({ point: ship, size, background: color, foreground: '#ffffff', space: 'default' });
    } catch {
      return null; // moons and comets have no sigil
    }
  }, [ship, size, color]);
  const style = { width: size, height: size, borderRadius: size / 5 };
  if (contact?.avatar) return <img className="avatar" src={contact.avatar} style={style} alt="" />;
  if (svg) return <span className="avatar" style={style} dangerouslySetInnerHTML={{ __html: svg }} />;
  return (
    <span className="avatar letter" style={{ ...style, background: color, fontSize: size * 0.45 }}>
      {ship.replace('~', '').charAt(0).toUpperCase()}
    </span>
  );
}

const PATHS: Record<string, string> = {
  send: 'M4 12l16-8-6 16-2-6-8-2z',
  mic: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3',
  'mic-off':
    'M2 2l20 20M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.9-.6M17 16.9A7 7 0 0 1 5 12v-2M19 10v2c0 .8-.1 1.5-.4 2.2M12 19v3',
  video: 'M23 7l-7 5 7 5V7zM14 5H3a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z',
  volume: 'M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 0 1 0 7',
  full: 'M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3',
  close: 'M6 6l12 12M18 6L6 18',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  cog: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.8 1.17V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-2.8-1.17l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0-1.17-2.8H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.17-2.8l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 2.8-1.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 2.8 1.17l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0 1.17 2.8H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  caret: 'M9 6l6 6-6 6',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
};

export const Icon = ({ name, size = 20 }: { name: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d={PATHS[name]} />
  </svg>
);

/** One of a few, side by side. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="choice" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
