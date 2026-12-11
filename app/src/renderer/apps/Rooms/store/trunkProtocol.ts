// Pure helpers for carrying Realm rooms over %trunk. No app state here,
// so the same code runs in RoomsStore and in the two-ship test harness.
import { patp2bn } from '@urbit/aura';
import type { SignalData } from 'simple-peer';

import type { TrunkSig } from 'os/services/ship/trunk/trunk.types';

export const ROOM_SIG = 'room/'; // room-scoped signal ids: room/<host>/<name>
export const REALM_SIG = 'realm:'; // non-SDP simple-peer signals, Realm<->Realm only

export const lineRid = (host: string, name: string) => `${host}/${name}`;
export const callRid = (id: string) => `call/${id}`;
export const roomSigId = (host: string, name: string) =>
  `${ROOM_SIG}${host}/${name}`;

// In a room mesh the ship with the higher @p offers, so exactly one
// side of each pair does.
export const isInitiator = (from: string, to: string) =>
  patp2bn(from) > patp2bn(to);

// FNV-1a, hex. Only needs to keep room names apart.
export const hash8 = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};

// A trunk line name is a @tas: lowercase, digits, hyphens, starting
// with a letter, at most 64 bytes.
export const lineName = (title: string, path: string, background: boolean) => {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  const prefix = background ? 'bg' : 'rm';
  return [prefix, slug, hash8(`${path}|${title}`)].filter(Boolean).join('-');
};

// The Realm path rides in the line's title so every member can file the
// room under its space or chat: "Lounge [/~zod/our]".
export const titleWithPath = (title: string, path: string) =>
  path ? `${title} [${path}]` : title;
export const parseTitle = (raw: string) => {
  const m = raw.match(/^(.*) \[(\/[^\]]*)\]$/);
  return m ? { title: m[1], path: m[2] } : { title: raw, path: '' };
};

export const fingerprint = (sdp: string) =>
  sdp.match(/a=fingerprint:(\S+ \S+)/)?.[1] ?? '';

// One simple-peer signal as one trunk sig. With trickle off, offers and
// answers carry complete SDP; renegotiate requests ride as a tagged offer.
export const encodeSignal = (id: string, signal: SignalData): TrunkSig => {
  if (signal.type === 'offer' && signal.sdp) {
    return { offer: { id, sdp: signal.sdp, fpr: fingerprint(signal.sdp) } };
  }
  if (signal.type === 'answer' && signal.sdp) {
    return { accept: { id, sdp: signal.sdp, fpr: fingerprint(signal.sdp) } };
  }
  return { offer: { id, sdp: REALM_SIG + JSON.stringify(signal), fpr: '' } };
};

export const decodeSdp = (sdp: string, type: 'offer' | 'answer'): SignalData =>
  sdp.startsWith(REALM_SIG)
    ? JSON.parse(sdp.slice(REALM_SIG.length))
    : ({ type, sdp } as SignalData);

export const sigId = (sig: TrunkSig): string =>
  'ring' in sig
    ? sig.ring.id
    : 'offer' in sig
    ? sig.offer.id
    : 'accept' in sig
    ? sig.accept.id
    : 'reject' in sig
    ? sig.reject.id
    : sig.hangup.id;

// "room/~host/name" -> rid, or null for a 1:1 call id
export const ridOfRoomSig = (id: string) => {
  if (!id.startsWith(ROOM_SIG)) return null;
  const [host, name] = id.slice(ROOM_SIG.length).split('/');
  return host && name ? lineRid(host, name) : null;
};

// A Tlon group's party line, as Talon names it: the group host's line
// named after the group, so ~zod/our is line ~zod/our. A Realm space
// path is the group flag with a leading slash.
export const spacePathOfLine = (host: string, name: string) =>
  `/${host}/${name}`;
export const lineOfSpacePath = (spacePath: string) => {
  const [host, ...rest] = spacePath.split('/').filter(Boolean);
  if (!host?.startsWith('~') || rest.length === 0) return null;
  return { host, name: rest.join('-') };
};

// Is a room path inside a space? "/~zod/our" holds "/~zod/our" and
// "/~zod/our/..." (chats, notes) but not "/~zod/our2".
export const pathInSpace = (path: string, space: string) => {
  if (!path || !space) return false;
  const i = path.indexOf(space);
  if (i < 0) return false;
  const next = path[i + space.length];
  return next === undefined || next === '/';
};
