import { Ship } from './ship';

/**
 * Realm's own choices kept on the phone (not on the ship). Read from
 * localStorage, and kept in a file too (ShipPlugin's cacheWrite): Android
 * can stop Realm before localStorage reaches the disk.
 */
const KEPT = ['realm-links', 'realm-theme', 'realm-eink', 'realm-bw'];
const FILE = 'prefs';

/** At start-up, before the page draws: the file's copy wins. */
export async function restorePrefs() {
  try {
    const { value } = await Ship.cacheRead({ key: FILE });
    const saved = value ? JSON.parse(value) : null;
    if (!saved) return;
    for (const k of KEPT) {
      if (typeof saved[k] === 'string') localStorage.setItem(k, saved[k]);
      else localStorage.removeItem(k);
    }
  } catch {
    // keep what localStorage has
  }
}

/** After a change: to the file too. */
export function keepPrefs() {
  const out: Record<string, string> = {};
  for (const k of KEPT) {
    const v = localStorage.getItem(k);
    if (v !== null) out[k] = v;
  }
  Ship.cacheWrite({ key: FILE, value: JSON.stringify(out) }).catch(() => undefined);
}

export type LinkPrefs = {
  /** players and previews under links (YouTube, Spotify, pictures…) */
  rich: boolean;
  /** with those off: hold a link to load its preview */
  onHold: boolean;
};

const KEY = 'realm-links';

export function linkPrefs(): LinkPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { rich: v.rich !== false, onHold: v.onHold !== false };
  } catch {
    return { rich: true, onHold: true };
  }
}

export function setLinkPrefs(p: Partial<LinkPrefs>) {
  const next = { ...linkPrefs(), ...p };
  localStorage.setItem(KEY, JSON.stringify(next));
  keepPrefs();
  return next;
}
