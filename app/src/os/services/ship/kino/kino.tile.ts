import { KINO_IMAGE } from './kino.image';

/**
 * Kino (watch a video together) is an app on the ship: the %kino desk, from
 * Realm's distribution moon. Until the ship has it, this tile stands in its
 * place and gets it (renderer/apps/Kino).
 */
export const KINO_DESK = 'kino';
export const GET_KINO_ID = 'os-kino';

export const getKinoTile = {
  id: GET_KINO_ID,
  title: 'Kino',
  type: 'native',
  href: null,
  favicon: null,
  config: { size: [6, 6], showTitlebar: true, titlebarBorder: false },
  installStatus: 'installed',
  color: '#1a1a1a',
  image: KINO_IMAGE,
  info: 'Watch a video together: host one, or join a friend by their name.',
  version: null,
  website: 'https://github.com/infosovereignstack/realm',
  license: 'MIT',
  host: '~dister-dozzod-sarhut',
};
