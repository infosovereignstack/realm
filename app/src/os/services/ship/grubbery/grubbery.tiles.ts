/**
 * Tiles for Realm's Mail, Calendar and Forum. Each is a native window over
 * a Grubbery app (Auspex, Calendar, Lattice), so the tiles are there even
 * before Grubbery is: the windows offer to install it.
 */
const svg = (body: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">${body}</svg>`
  )}`;

const MAIL = svg(`<rect width="120" height="120" fill="#dce9fb"/>
<rect x="22" y="34" width="76" height="54" rx="10" fill="#3d8bff"/>
<path d="M28 42 L60 66 L92 42" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`);

const CALENDAR = svg(`<rect width="120" height="120" fill="#fbe3e1"/>
<rect x="24" y="24" width="72" height="72" rx="12" fill="#fff"/>
<path d="M24 36 C24 29.4 29.4 24 36 24 H84 C90.6 24 96 29.4 96 36 V44 H24 Z" fill="#ff5a4f"/>
<rect x="36" y="54" width="10" height="9" rx="2.5" fill="#324561"/>
<rect x="55" y="54" width="10" height="9" rx="2.5" fill="#324561"/>
<rect x="74" y="54" width="10" height="9" rx="2.5" fill="#ff5a4f"/>
<rect x="36" y="72" width="10" height="9" rx="2.5" fill="#324561"/>
<rect x="55" y="72" width="10" height="9" rx="2.5" fill="#324561"/>
<rect x="74" y="72" width="10" height="9" rx="2.5" fill="#c8ced8"/>`);

const FORUM = svg(`<rect width="120" height="120" fill="#ebe4fd"/>
<path d="M22 38 C22 32.5 26.5 28 32 28 H72 C77.5 28 82 32.5 82 38 V62 C82 67.5 77.5 72 72 72 H46 L32 84 V72 C26.5 72 22 67.5 22 62 Z" fill="#8b5cf6"/>
<path d="M88 50 H90 C94.4 50 98 53.6 98 58 V80 C98 84.4 94.4 88 90 88 H88 V98 L76 88 H54 C49.6 88 46 84.4 46 80 V78 H74 C81.7 78 88 71.7 88 64 Z" fill="#c4b5fd"/>
<rect x="34" y="40" width="36" height="6" rx="3" fill="#fff"/>
<rect x="34" y="53" width="24" height="6" rx="3" fill="#fff"/>`);

const tile = (
  id: string,
  title: string,
  color: string,
  image: string,
  info: string,
  size: [number, number]
) => ({
  id,
  title,
  type: 'native',
  href: null,
  favicon: null,
  config: { size, showTitlebar: true, titlebarBorder: false },
  installStatus: 'installed',
  color,
  image,
  info,
  version: '0.1.0',
  website: 'https://github.com/infosovereignstack/realm',
  license: 'MIT',
  host: '~dister-dozzod-sarhut',
});

export const grubberyTiles = [
  tile(
    'os-mail',
    'Mail',
    '#dce9fb',
    MAIL,
    'Signed mail between ships, carried by Auspex in Grubbery.',
    [10, 10]
  ),
  tile(
    'os-calendar',
    'Calendar',
    '#fbe3e1',
    CALENDAR,
    'Your calendars and events, kept by Calendar in Grubbery.',
    [10, 10]
  ),
  tile(
    'os-forum',
    'Forum',
    '#ebe4fd',
    FORUM,
    'Boards and threads on your ship and others, from Lattice in Grubbery.',
    [10, 10]
  ),
];
