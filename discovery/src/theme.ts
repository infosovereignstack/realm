import { action, makeAutoObservable } from 'mobx';

// Realm's colours, light unless asked otherwise. Realm on the phone says
// which it's in (#theme=dark) and Discovery goes along; anywhere else there's a
// switch in the header, and this device remembers it.
const KEY = 'discovery-theme';

const asked = new URLSearchParams(location.hash.slice(1)).get('theme');
if (asked) sessionStorage.setItem('theme', asked);
const told = sessionStorage.getItem('theme');

class Theme {
  /** Realm decides, so no switch */
  readonly told = !!told;
  dark = (told ?? localStorage.getItem(KEY)) === 'dark';

  constructor() {
    makeAutoObservable(this, { told: false, flip: action.bound });
    if (told) document.documentElement.classList.add('in-realm');
    this.apply();
  }
  flip() {
    this.dark = !this.dark;
    localStorage.setItem(KEY, this.dark ? 'dark' : 'light');
    this.apply();
  }
  private apply() {
    document.documentElement.classList.toggle('dark', this.dark);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', this.dark ? '#1c1c20' : '#f6f6f8');
  }
}
export const theme = new Theme();
