/**
 * Stand-in for src/ship.ts: ships that live in browser tabs and talk over a
 * BroadcastChannel, so a Kino full of people needs no Urbit at all.
 * Used by test/vite.config.ts; the address says who we are (?ship=~bus).
 */
const our = new URLSearchParams(location.search).get('ship') ?? '~zod';
const line = new BroadcastChannel('ships');
const choked = new URLSearchParams(location.search).has('choke');
const watches: { app: string; path: string; fn: (json: any) => void }[] = [];

line.onmessage = ({ data }) => {
  if (data.to === our)
    watches.filter((w) => w.app === 'trunk').forEach((w) => w.fn({ recv: { from: data.from, sig: data.sig } }));
};

export const getOur = () => our;
export const setOnLost = (_: (lost: boolean) => void) => undefined;
export const connect = async () => our;
export const reconnect = async () => undefined;
export const watch = (app: string, path: string, fn: (json: any) => void) => void watches.push({ app, path, fn });
export async function poke(_app: string, _mark: string, json: any) {
  if (!json?.send) return;
  const { ship } = json.send;
  const sig = choked ? await choke(json.send.sig) : json.send.sig;
  const say = { to: ship, from: our, sig };
  if (ship === our) setTimeout(() => line.onmessage?.({ data: say } as MessageEvent));
  else line.postMessage(say);
}
export async function scry<T>(app: string, path: string): Promise<T | null> {
  if (app === 'trunk' && path === '/version') return { wire: 8 } as T;
  // no STUN: everyone is on this computer
  if (app === 'trunk' && path === '/ice') return [{ url: 'stun:127.0.0.1:9', user: '', cred: '' }] as T;
  return null;
}

/** The host is only reachable through test/choke.mjs, never directly. */
async function choke(sig: any) {
  const at = sig.offer ?? sig.accept;
  if (!at?.sdp?.includes('a=candidate')) return sig;
  const udp = /a=candidate:\S+ 1 udp \S+ (\d+\.\d+\.\d+\.\d+) (\d+) typ host.*/i.exec(at.sdp);
  let sdp = at.sdp.replace(/a=candidate:.*\r\n/g, '');
  if (sig.accept && udp) {
    const port = await (await fetch(`http://127.0.0.1:9600/map?ip=${udp[1]}&port=${udp[2]}`)).text();
    sdp = sdp.replace(/(a=ice-ufrag:)/, `a=candidate:1 1 udp 2122260223 ${udp[1]} ${port} typ host generation 0\r\n$1`);
  }
  return { [sig.offer ? 'offer' : 'accept']: { ...at, sdp } };
}
