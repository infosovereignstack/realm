/**
 * The Theater tile. Theater is part of Realm itself (no desk to
 * install): it reaches friends through %trunk, which Rooms also uses.
 */
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
<rect width="120" height="120" fill="#e3e5ec"/>
<rect x="20" y="26" width="80" height="54" rx="8" fill="#1d2130"/>
<path d="M20 34 C20 29.6 23.6 26 28 26 H40 C36 40 33 56 34 80 H28 C23.6 80 20 76.4 20 72 Z" fill="#d6423b"/>
<path d="M100 34 C100 29.6 96.4 26 92 26 H80 C84 40 87 56 86 80 H92 C96.4 80 100 76.4 100 72 Z" fill="#d6423b"/>
<path d="M53 42 V64 L71 53 Z" fill="#fff"/>
<rect x="50" y="84" width="20" height="6" rx="2" fill="#1d2130"/>
<rect x="40" y="90" width="40" height="6" rx="3" fill="#1d2130"/>
</svg>`;

export const theaterTile = {
  id: 'os-theater',
  title: 'Theater',
  type: 'native',
  href: null,
  favicon: null,
  config: { size: [10, 10], showTitlebar: true, titlebarBorder: false },
  installStatus: 'installed',
  color: '#e3e5ec',
  image: `data:image/svg+xml;utf8,${encodeURIComponent(ICON)}`,
  info: 'Watch a video together: host a Theater, or join a friend’s by their name.',
  version: '0.1.0',
  website: 'https://github.com/infosovereignstack/realm',
  license: 'MIT',
  host: '~dister-dozzod-sarhut',
};
