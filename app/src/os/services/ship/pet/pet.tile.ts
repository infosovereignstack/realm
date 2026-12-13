/**
 * The Realm Pet tile. The %pet desk's docket would show a plain web tile;
 * Realm replaces it with this one, which opens the pet's settings.
 */
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
<rect width="120" height="120" fill="#f3c9d6"/>
<path d="M30 92 C28 70 40 58 60 58 C80 58 92 70 90 92 Z" fill="#151515"/>
<path d="M88 86 C104 80 104 60 96 52 C94 50 91 51 92 54 C98 64 96 76 84 80 Z" fill="#151515"/>
<path d="M32 50 L36 18 L52 36 L68 36 L84 18 L88 50 C90 66 78 76 60 76 C42 76 30 66 32 50 Z" fill="#151515"/>
<circle cx="47" cy="51" r="11" fill="#f6c21c"/>
<circle cx="73" cy="51" r="11" fill="#f6c21c"/>
<circle cx="47" cy="52" r="7.5" fill="#0a0a0a"/>
<circle cx="73" cy="52" r="7.5" fill="#0a0a0a"/>
<circle cx="44" cy="48" r="2.4" fill="#fff"/>
<circle cx="70" cy="48" r="2.4" fill="#fff"/>
<path d="M57 63 L63 63 L60 66 Z" fill="#e88aa6"/>
</svg>`;

export const PET_APP_ID = 'pet';

export const petTile = {
  id: PET_APP_ID,
  title: 'Realm Pet',
  type: 'native',
  href: null,
  favicon: null,
  config: { size: [6, 8], showTitlebar: true, titlebarBorder: false },
  installStatus: 'installed',
  color: '#f3c9d6',
  image: `data:image/svg+xml;utf8,${encodeURIComponent(ICON)}`,
  info: 'A pet for your desktop. Little Kitty naps, plays, and carries notes and game invites to your friends. Distributed by ~dister-dozzod-sarhut.',
  version: '0.1.0',
  website: 'https://github.com/infosovereignstack/realm',
  license: 'MIT',
  host: '~dister-dozzod-sarhut',
};
