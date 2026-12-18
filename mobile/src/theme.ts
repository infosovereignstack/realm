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

function apply() {
  const t = getTheme();
  const dark = t === 'dark' || (t === 'system' && systemDark);
  document.documentElement.classList.toggle('dark', dark);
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
}
