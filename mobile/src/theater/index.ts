/**
 * Theater on the phone: the desktop's store (./store.ts), fed what %trunk
 * tells our ship, as the desktop's RoomsStore feeds it.
 */
import { getOur } from '../data';
import { scry, watch } from '../ship';
import { THEATER_LINE, isTheaterSig, theaterStore } from './store';
import type { TrunkHostedRoom, TrunkLine } from './shims';

export { theaterStore, THEATER_LINE };

const FALLBACK_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
let started = false;
const tilde = (s: string) => (s.startsWith('~') ? s : `~${s}`);

const sigId = (s: any): string =>
  (s?.offer ?? s?.accept ?? s?.reject ?? s?.hangup ?? s?.ring)?.id ?? '';

/** Starts listening for Theater signals and pals' Theaters. False without %trunk. */
export async function initTheater(): Promise<boolean> {
  const v = await scry<{ wire?: number }>('trunk', '/version').catch(() => null);
  const ready = typeof v?.wire === 'number' && v.wire >= 8;
  const servers = ready
    ? await scry<{ url: string; user: string; cred: string }[]>('trunk', '/ice').catch(() => null)
    : null;
  const ice =
    Array.isArray(servers) && servers.length
      ? servers.map((s) =>
          s.user || s.cred ? { urls: s.url, username: s.user, credential: s.cred } : { urls: s.url }
        )
      : FALLBACK_ICE;
  theaterStore.attach(getOur(), { ready, ice });
  if (!ready || started) return ready;
  started = true;
  watch('trunk', '/calls', (ev: any) => {
    if (ev?.recv?.sig) {
      const s = ev.recv.sig;
      if (isTheaterSig(sigId(s))) theaterStore.onSignal(tilde(String(ev.recv.from)), s);
    } else if (ev?.open?.name === THEATER_LINE) {
      theaterStore.onLineOpen(tilde(String(ev.open.from)), ev.open.title ?? '');
    } else if (ev?.shut?.name === THEATER_LINE) {
      theaterStore.onLineShut(tilde(String(ev.shut.from)));
    }
  });
  const [lines, hosted] = await Promise.all([
    scry<TrunkLine[]>('trunk', '/lines').catch(() => []),
    scry<TrunkHostedRoom[]>('trunk', '/rooms').catch(() => []),
  ]);
  theaterStore.onLines(Array.isArray(lines) ? lines : [], Array.isArray(hosted) ? hosted : []);
  return true;
}
