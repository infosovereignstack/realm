/**
 * What the store asks of the ship and the browser: %trunk pokes and
 * scries, pals from %pals, and a copy of the film kept in this browser
 * (which keeps a big one on disk).
 */
import { poke, reconnect, scry, watch } from './ship';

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
  resubscribe: async () => {
    await reconnect();
    return true;
  },
  getLines: async () => {
    const l = await scry<any[]>('trunk', '/lines');
    return Array.isArray(l) ? l : [];
  },
  openRoom: (name: string, title: string, members: string[], admins: string[]) =>
    act({ 'open-room': { name, title, members, admins } }),
  closeRoom: (name: string) => act({ 'close-room': { name } }),
};

export type PublicRoom = { host: string; title: string; watching: number };

/** The list of public Kinos, through our own ship's %kino. */
const room = (json: unknown) => poke('kino', 'json', json);
export const RoomsIPC = {
  open: (title: string, watching: number) => room({ open: { title, watching } }),
  close: () => room({ close: null }),
  look: () => room({ look: null }),
  listen: (fn: (rooms: PublicRoom[]) => void) =>
    watch('kino', '/page', (all: any) => {
      if (!Array.isArray(all)) return;
      fn(
        all.map((r) => ({
          host: tilde(String(r?.host ?? '')),
          title: String(r?.title ?? '').slice(0, 80),
          watching: Number(r?.watching) || 0,
        }))
      );
    }),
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

export const CopyIPC = {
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
  /** the finished film, to keep */
  blob: (id: string) => copies.get(id)?.parts[0] ?? null,
  dropCopy: async (id: string) => {
    const c = copies.get(id);
    if (c?.url) URL.revokeObjectURL(c.url);
    copies.delete(id);
  },
};

/** Something happened while the page is out of sight: the title says so. */
export function notify(title: string) {
  if (document.visibilityState === 'visible') return;
  document.title = `● ${title}`;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') document.title = 'Kino';
});
