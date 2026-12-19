/**
 * What the desktop's Theater store asks of Realm's main process, done on
 * the phone: %trunk pokes and scries over the ship connection, pals from
 * %pals, a copy of the film kept in this WebView (Chromium keeps a big
 * one on disk), and a notification.
 */
import { poke, scry } from '../ship';
const tilde = (s: string) => (s.startsWith('~') ? s : `~${s}`);

export type TrunkSig =
  | { ring: { id: string } }
  | { offer: { id: string; sdp: string; fpr: string } }
  | { accept: { id: string; sdp: string; fpr: string } }
  | { reject: { id: string; reason: string } }
  | { hangup: { id: string } };
export type TrunkLine = { host: string; name: string; title?: string };
export type TrunkHostedRoom = { name: string; title?: string };

export const fingerprint = (sdp: string) =>
  sdp.match(/a=fingerprint:(\S+ \S+)/)?.[1] ?? '';

const act = (json: unknown) => poke('trunk', 'trunk-action', json);

export const TrunkIPC = {
  sendSignal: (ship: string, s: TrunkSig) => act({ send: { ship, sig: s } }),
  /** our /calls watch lives as long as the ship connection does */
  resubscribe: async () => true,
  getLines: async () => {
    const l = await scry<any[]>('trunk', '/lines');
    return Array.isArray(l) ? l : [];
  },
  openRoom: (name: string, title: string, members: string[], admins: string[]) =>
    act({ 'open-room': { name, title, members, admins } }),
  closeRoom: (name: string) => act({ 'close-room': { name } }),
};

/** Mutual pals, as the desktop's friends list marks them ('fren'). */
export const FriendsIPC = {
  getFriends: async () => {
    const pals = await scry<any>('pals', '/json');
    const out: Record<string, any> = pals?.outgoing ?? {};
    const inc: Record<string, any> = pals?.incoming ?? {};
    return Object.keys(out)
      .filter((s) => out[s] && inc[s])
      .map((s) => ({ patp: tilde(s), status: 'fren' }));
  },
};

// ---------------------------------------------------------------
// copies: pieces gathered into blobs as they come, one object URL at the end

type Copy = { name: string; size: number; parts: Blob[]; written: number; url?: string };
const copies = new Map<string, Copy>();
const TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
};

export const TheaterIPC = {
  openCopy: async (id: string, name: string, size: number) => {
    copies.set(id, { name, size, parts: [], written: 0 });
    return { ok: true as boolean, why: undefined as string | undefined };
  },
  writeCopy: async (id: string, offset: number, data: Uint8Array) => {
    const c = copies.get(id);
    if (!c || offset !== c.written) return false;
    c.parts.push(new Blob([data as BlobPart]));
    c.written += data.byteLength;
    return true;
  },
  finishCopy: async (id: string) => {
    const c = copies.get(id);
    if (!c || c.written !== c.size) return null;
    const ext = c.name.split('.').pop()?.toLowerCase() ?? '';
    const blob = new Blob(c.parts, { type: TYPES[ext] ?? 'video/mp4' });
    c.parts = [blob];
    c.url = URL.createObjectURL(blob);
    return c.url;
  },
  dropCopy: async (id: string) => {
    const c = copies.get(id);
    if (c?.url) URL.revokeObjectURL(c.url);
    copies.delete(id);
  },
};

/** Set by the app: shows a notice (and opens Theater when tapped). */
export let notify: (title: string, body: string) => void = () => undefined;
export const setNotify = (fn: typeof notify) => {
  notify = fn;
};
