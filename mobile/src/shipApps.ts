import { scry } from './ship';

/** One of the apps installed on the ship, as %docket lists them. */
export type ShipApp = {
  desk: string;
  title: string;
  /** a picture for its tile, if it has one */
  image: string | null;
  color: string;
  /** where the ship serves it, e.g. /apps/nockster/ */
  path: string;
};

type Charge = {
  title?: string;
  image?: string | null;
  color?: string;
  href?: { site?: string; glob?: { base?: string } };
  chad?: Record<string, unknown>;
};

/** %docket colors are hex without the #, often padded: 0x16.171b → "16171b". */
function cssColor(c: string | undefined) {
  if (!c) return '#8a8a8a';
  const hex = c.replace(/^0x/, '').replace(/\./g, '').padStart(6, '0').slice(-6);
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex}` : c;
}

/**
 * The installed apps, A to Z, as the desktop's start menu lists them:
 * running (a site or a downloaded glob), and not Landscape.
 */
export async function loadApps(base: string): Promise<ShipApp[]> {
  const res = await scry<any>('docket', '/charges');
  if (!res) return [];
  const charges: Record<string, Charge> = res.initial ?? res;
  const out: ShipApp[] = [];
  for (const [desk, c] of Object.entries(charges)) {
    if (desk === 'landscape' || !c?.href) continue;
    const chad = c.chad ?? {};
    if (!('glob' in chad) && !('site' in chad)) continue;
    let path = c.href.site ?? (c.href.glob?.base ? `/apps/${c.href.glob.base}` : null);
    if (!path) continue;
    if (!path.endsWith('/')) path += '/';
    const image = c.image
      ? c.image.startsWith('/')
        ? base + c.image
        : c.image
      : null;
    out.push({
      desk,
      title: c.title || desk,
      image,
      color: cssColor(c.color),
      path,
    });
  }
  return out.sort((a, b) =>
    a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
  );
}
