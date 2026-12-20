import { Ship } from './ship';
import { keepPrefs } from './prefs';

/** System follows Android's dark-mode setting; light and dark stay put. */
export type Theme = 'system' | 'light' | 'dark';

const KEY = 'realm-theme';
let systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

export const getTheme = (): Theme => {
  const t = localStorage.getItem(KEY);
  return t === 'light' || t === 'dark' ? t : 'system';
};

/** For e-paper (no motion, no see-through panels, hard outlines), and/or black and white. */
export type Display = { eink: boolean; bw: boolean };
const EINK = 'realm-eink';
const BW = 'realm-bw';

export const getDisplay = (): Display => ({
  eink: localStorage.getItem(EINK) === '1',
  bw: localStorage.getItem(BW) === '1',
});

export function setDisplay(d: Partial<Display>): Display {
  if (d.eink !== undefined) localStorage.setItem(EINK, d.eink ? '1' : '0');
  if (d.bw !== undefined) localStorage.setItem(BW, d.bw ? '1' : '0');
  keepPrefs();
  apply();
  return getDisplay();
}

/** E-readers and e-paper phones: Realm starts in e-ink mode on these. */
const EPAPER =
  /bigme|hibreak|onyx|boox|pocketbook|kobo|hisense.*a[579]|dasung|meebook|likebook|boyue|mudita|daylight|remarkable|supernote|ratta|inkpalm|moaan|minimal ?phone/i;

function apply() {
  const t = getTheme();
  const dark = t === 'dark' || (t === 'system' && systemDark);
  const d = getDisplay();
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('eink', d.eink);
  document.documentElement.classList.toggle('bw', d.bw);
  document
    .querySelector('meta[name="color-scheme"]')
    ?.setAttribute('content', dark ? 'dark' : 'light');
}

export function setTheme(t: Theme) {
  if (t === 'system') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, t);
  keepPrefs();
  apply();
}

/** Starts following Android's setting (older WebViews don't pass it to prefers-color-scheme). */
export function initTheme() {
  const follow = (dark: boolean) => {
    systemDark = dark;
    apply();
  };
  apply();
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', (e) => follow(e.matches));
  Ship.appearance()
    .then((a) => follow(a.dark))
    .catch(() => undefined);
  Ship.addListener('appearance', (a) => follow(a.dark));
  // first start on an e-paper device: e-ink mode on (Settings can turn it off)
  if (localStorage.getItem(EINK) === null) {
    Ship.deviceInfo()
      .then((d) => {
        if (localStorage.getItem(EINK) !== null) return;
        setDisplay({ eink: EPAPER.test(`${d.manufacturer} ${d.model}`) });
      })
      .catch(() => undefined);
  }
}
