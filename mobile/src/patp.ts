import { isValidPatp, patp, patp2dec } from '@urbit/aura';

/**
 * A ship name someone typed, made proper, or null: galaxies (~zod), stars
 * (~marzod), planets (~sampel-palnet), moons (~dister-dozzod-sarhut) and
 * comets (~…-…-…-…--…-…-…-…). Capitals, spaces and missing or extra dashes
 * are forgiven ("Sampel Palnet", "sampelpalnet"); the syllables must be real.
 */
export function shipOf(s: string): string | null {
  const t = s.trim().toLowerCase();
  if (!t) return null;
  const tried = t.replace(/^~?/, '~');
  if (isValidPatp(tried)) return canonical(tried);
  // the letters alone, put back in words of six (a galaxy is three)
  const letters = t.replace(/[^a-z]/g, '');
  if (letters.length === 3) return isValidPatp(`~${letters}`) ? `~${letters}` : null;
  if (!letters.length || letters.length % 6 || letters.length > 48) return null;
  const words = letters.match(/.{6}/g)!;
  const name =
    '~' +
    (words.length > 4
      ? `${words.slice(0, words.length - 4).join('-')}--${words.slice(-4).join('-')}`
      : words.join('-'));
  return isValidPatp(name) ? canonical(name) : null;
}

/** As Urbit writes it (leading zero words dropped, a comet's --). */
function canonical(p: string): string {
  try {
    return patp(patp2dec(p));
  } catch {
    return p;
  }
}

export const isShipName = (s: string) => shipOf(s) === s;
