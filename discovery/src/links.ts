/**
 * What a shared link leads to. Web links stay as they are; things on Urbit
 * are written group:~host/name, app:~ship/desk, ship:~ship or urb://~ship/…
 */
export type Target =
  | { is: 'web'; url: string }
  | { is: 'video'; url: string; youtube?: string }
  | { is: 'audio'; url: string }
  | { is: 'group'; flag: string }
  | { is: 'app'; place: string }
  | { is: 'ship'; ship: string }
  | { is: 'page'; url: string }
  | { is: 'nothing' };

const SHIP = '~[a-z]{3,6}(?:-{1,2}[a-z]{6})*';
export const isShip = (s: string) => new RegExp(`^${SHIP}$`).test(s);

const youtubeId = (u: URL) => {
  const host = u.hostname.replace(/^www\.|^m\.|^music\./, '');
  const id =
    host === 'youtu.be'
      ? u.pathname.slice(1)
      : host === 'youtube.com'
        ? (u.searchParams.get('v') ?? /^\/(?:embed|shorts|live)\/([^/]+)/.exec(u.pathname)?.[1])
        : undefined;
  return id && /^[\w-]{11}$/.test(id) ? id : undefined;
};

export function target(link: string): Target {
  const t = link.trim();
  let m = new RegExp(`^(group|app):(${SHIP}/[a-z][a-z0-9-]*)$`).exec(t);
  if (m) return m[1] === 'group' ? { is: 'group', flag: m[2] } : { is: 'app', place: m[2] };
  m = new RegExp(`^ship:(${SHIP})$`).exec(t);
  if (m) return { is: 'ship', ship: m[1] };
  if (new RegExp(`^urb://${SHIP}(/|$)`).test(t)) return { is: 'page', url: t };
  try {
    const u = new URL(t);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { is: 'nothing' };
    const youtube = youtubeId(u);
    if (youtube) return { is: 'video', url: u.href, youtube };
    if (/\.(mp4|webm|mov|m4v)$/i.test(u.pathname)) return { is: 'video', url: u.href };
    if (/\.(mp3|ogg|oga|m4a|flac|wav|opus)$/i.test(u.pathname)) return { is: 'audio', url: u.href };
    return { is: 'web', url: u.href };
  } catch {
    return { is: 'nothing' };
  }
}

/** Tidies what someone typed or pasted, and guesses its category. */
export function readLink(raw: string): { link: string; kind?: string } | null {
  const t = raw.trim();
  if (!t) return { link: '' };
  if (isShip(t)) return { link: `ship:${t}`, kind: 'profiles' };
  // Tlon's own way of writing a group or an app
  let m = new RegExp(`(?:^|/1/group/|/groups?/|^web\\+urbitgraph://group/)(${SHIP}/[a-z][a-z0-9-]*)`).exec(t);
  const desk = new RegExp(`^/1/desk/(${SHIP}/[a-z][a-z0-9-]*)`).exec(t);
  if (desk) return { link: `app:${desk[1]}`, kind: 'apps' };
  if (m && !/^(https?|urb):/.test(t)) return { link: `group:${m[1]}`, kind: 'groups' };
  const to = target(t);
  if (to.is === 'nothing') {
    // "example.com/…" without the https
    if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t)) return readLink(`https://${t}`);
    return null;
  }
  const kind =
    to.is === 'page'
      ? /^urb:\/\/[^/]+\/forum\//.test(to.url) ? 'forums' : 'pages'
      : { web: undefined, video: 'videos', audio: 'music', group: 'groups', app: 'apps', ship: 'profiles' }[to.is];
  const music = /^https?:\/\/(music\.youtube|open\.spotify|music\.apple|[\w-]+\.bandcamp|soundcloud)\./.test(t);
  return { link: t, kind: music ? 'music' : kind };
}
