import { grubberyTiles } from 'os/services/ship/grubbery/grubbery.tiles';

/** The tile art for one of Realm's Grubbery apps, for its setup screen. */
export const grubberyTileImage = (id: string) =>
  grubberyTiles.find((t) => t.id === id)?.image ?? '';
