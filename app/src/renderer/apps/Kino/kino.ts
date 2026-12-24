// What Realm does for Kino, the app on the ship (%kino) where friends watch
// a video together: hears invitations and pals' Kinos while it's closed,
// and opens it. The signals keep the names of Realm's old Theater, which
// Kino grew from, so the two still understand each other.
import type { TrunkSig } from 'os/services/ship/trunk/trunk.types';
import { TrunkIPC } from 'renderer/stores/ipc';

export const KINO_DESK = 'kino';
export const GET_KINO_ID = 'os-kino';
/** the %trunk line that tells pals a Kino is open: not a party line */
export const KINO_LINE = 'realm-theater';
const SIG = 'theater/';
const INVITE = 'theater/invite/';
const SEEN = 'theater/seen/';
const WHO = 'theater/who/';
const MINE = 'theater/mine/';
const INVITE_SDP = 'realm-theater:';

export const isKinoSig = (id: string) => id.startsWith(SIG);

/** what Kino was wanted for, while it's being installed */
let wanted: Record<string, string> = {};

/** Opens Kino, or the window that gets it. [go] is handed over in its address. */
export const openKino = async (go: Record<string, string> = {}) => {
  // loaded late: both of these load the rooms store, which loads this
  const [{ appState }, { shipStore }, { nativeApps }] = await Promise.all([
    import('renderer/stores/app.store'),
    import('renderer/stores/ship.store'),
    import('renderer/apps/nativeApps'),
  ]);
  const { shellStore } = appState;
  // an open Kino hears of invitations itself
  if (shellStore.getWindowByAppId(KINO_DESK)) {
    shellStore.setActive(KINO_DESK);
    return;
  }
  const app: any = shipStore.bazaarStore.catalog.get(KINO_DESK);
  if (app?.installStatus !== 'installed') {
    wanted = go;
    shellStore.openWindow(nativeApps[GET_KINO_ID] as any);
    return;
  }
  const hash = new URLSearchParams(go).toString();
  shellStore.openWindow({
    id: KINO_DESK,
    title: app.title,
    type: 'urbit',
    href: { site: `/apps/kino/${hash ? `#${hash}` : ''}` },
  } as any);
};

/** Installed: open it for whatever it was wanted for. */
export const openWantedKino = () => {
  const go = wanted;
  wanted = {};
  return openKino(go);
};

const say = async (
  title: string,
  body: string,
  go: Record<string, string>
) => {
  const { appState } = await import('renderer/stores/app.store');
  // Kino shows it itself
  if (appState.shellStore.getWindowByAppId(KINO_DESK)) return;
  try {
    const n = new Notification(title, { body, silent: false });
    n.onclick = () => openKino(go);
  } catch (e) {
    // no notifications here
  }
};

/** the question out: is one of our devices hosting? */
let asked = '';
/**
 * Our Kino is still listed from before Realm started. If none of our devices
 * says it's hosting, it ended without closing (Realm quit): take it down.
 */
export const checkOurKino = (our: string) => {
  const n = Math.random().toString(16).slice(2);
  asked = `${MINE}${n}`;
  Promise.resolve(
    TrunkIPC.sendSignal(our, {
      offer: { id: `${WHO}${n}`, sdp: '', fpr: '' },
    })
  ).catch(() => undefined);
  setTimeout(() => {
    if (asked === `${MINE}${n}`)
      Promise.resolve(TrunkIPC.closeRoom(KINO_LINE)).catch(() => undefined);
  }, 5000);
};

/** A signal for Kino. Only invitations concern Realm: Kino does the rest. */
export const onKinoSignal = (from: string, sig: TrunkSig) => {
  if ('offer' in sig && sig.offer.id === asked) asked = '';
  if (!('offer' in sig) || !sig.offer.id.startsWith(INVITE)) return;
  const { id, sdp } = sig.offer;
  if (!sdp.startsWith(INVITE_SDP)) return;
  let title = '';
  try {
    title = String(JSON.parse(sdp.slice(INVITE_SDP.length)).title ?? '').slice(
      0,
      80
    );
  } catch (e) {
    return;
  }
  // the host is told it arrived
  Promise.resolve(
    TrunkIPC.sendSignal(from, {
      offer: { id: `${SEEN}${id.slice(INVITE.length)}`, sdp: '', fpr: '' },
    })
  ).catch(() => undefined);
  say(`${from} invites you to Kino`, title || 'Watch together', {
    invite: from,
    title,
  });
};

/** A pal opened a Kino we may see. %trunk says so once per change. */
const known = new Set<string>();
export const onKinoLine = (from: string, title: string, our: string) => {
  if (from === our || known.has(from)) return;
  known.add(from);
  say(`${from} opened a Kino`, title || 'Watch together', {});
};
export const onKinoLineShut = (from: string) => known.delete(from);
/** those open already when Realm starts aren't news */
export const knowKinoLines = (hosts: string[]) =>
  hosts.forEach((h) => known.add(h));
