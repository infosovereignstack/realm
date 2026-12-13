/**
 * The Goose tile. The %goose desk's docket would show a plain web tile;
 * Realm replaces it with this one, which opens the goose's settings.
 */
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
<rect width="120" height="120" fill="#86c5c9"/>
<circle cx="96" cy="26" r="12" fill="#fff4c4" opacity="0.9"/>
<ellipse cx="54" cy="84" rx="34" ry="20" fill="#fbfaf6"/>
<path d="M18 80 L6 70 L16 92 Z" fill="#fbfaf6"/>
<ellipse cx="50" cy="83" rx="20" ry="11" fill="#e3e0d6"/>
<path d="M76 76 C80 62 70 50 74 36" stroke="#fbfaf6" stroke-width="14" stroke-linecap="round" fill="none"/>
<circle cx="78" cy="34" r="11" fill="#fbfaf6"/>
<path d="M86 30 L102 35 L86 40 Z" fill="#f29a38"/>
<circle cx="80" cy="31" r="2.2" fill="#22201c"/>
<path d="M44 102 L44 112 M60 102 L60 112" stroke="#f29a38" stroke-width="4" stroke-linecap="round"/>
</svg>`;

export const GOOSE_APP_ID = 'goose';

export const gooseTile = {
  id: GOOSE_APP_ID,
  title: 'Goose',
  type: 'native',
  href: null,
  favicon: null,
  config: { size: [6, 8], showTitlebar: true, titlebarBorder: false },
  installStatus: 'installed',
  color: '#86c5c9',
  image: `data:image/svg+xml;utf8,${encodeURIComponent(ICON)}`,
  info: 'A goose for your desktop. It brings you news and carries notes to your friends. Distributed by ~dister-dozzod-sarhut.',
  version: '0.1.0',
  website: 'https://github.com/infosovereignstack/realm',
  license: 'MIT',
  host: '~dister-dozzod-sarhut',
};
