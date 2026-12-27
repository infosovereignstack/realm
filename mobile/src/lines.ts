// Rooms: group calls over %trunk, as Realm's desktop has them.
//
// A room is a %trunk line. On a host with a call server (Galène, which
// %trunk calls an SFU) it's a party line: %trunk gives a ticket, and
// Galène's own protocol.js, from the ship, does the rest, the way Talon and
// the desktop do. On a host without one, everyone connects to everyone (a
// mesh), signalling over %trunk as the desktop does: the higher @p offers,
// whole SDP each way.
//
// Android: the call server's websocket is Java's (NativeSocket), since
// Galène refuses the WebView's origin; and a room is a call to Android
// (CallService), so the microphone stays on in the background.
import { patp2bn } from '@urbit/aura';

import { answered, mayAsk, notAsked } from './asked';
import { getOur, loadMembers } from './data';
import { type PluginListenerHandle } from '@capacitor/core';
import { Ship, poke, scry, watch } from './ship';

export type Room = {
  rid: string;
  host: string;
  name: string;
  title: string;
  /** the group it belongs to ("~host/name"), if any */
  group: string | null;
  /** a party line (the host has a call server); else a mesh */
  sfu: boolean;
  present: string[];
  /** muted by the host or an admin */
  muted: string[];
};

export type Member = {
  ship: string;
  muted: boolean;
  connected: boolean;
  speaking: boolean;
};

export type RoomsState = {
  /** %trunk is on our ship */
  ready: boolean;
  /** our ship has a call server: rooms we start are party lines */
  canParty: boolean;
  rooms: Room[];
  current: string | null;
  phase: 'idle' | 'joining' | 'in';
  /** the others in the current room */
  members: Member[];
  muted: boolean;
  speaker: boolean;
  bluetooth: boolean;
  error: string | null;
};

const HEARTBEAT_MS = 30_000;
const TICKET_MS = 45_000;
const ROOM_SIG = 'room/';
const REALM_SIG = 'realm:';
const MUTE_KIND = 'talon-mute';
const VIDEO_KIND = 'talon-video';
const ADMIN_MUTE_KIND = 'talon-adminmute';
const FALLBACK_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

const rooms = new Map<string, Room>();
// a Kino's line (it was Realm's Theater): how pals hear it's open, not a party line
const KINO_LINE = 'realm-theater';
let state: RoomsState = {
  ready: false,
  canParty: false,
  rooms: [],
  current: null,
  phase: 'idle',
  members: [],
  muted: false,
  speaker: true,
  bluetooth: false,
  error: null,
};
const listeners = new Set<(s: RoomsState) => void>();
let ice: RTCIceServer[] = FALLBACK_ICE;
let mic: MediaStream | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let ticketTimer: ReturnType<typeof setTimeout> | null = null;
let line: PartyLine | null = null;
let retries = 0;
const mesh = new Map<string, MeshPeer>();
const memberInfo = new Map<string, Member>();

const sig = (s: string) => (s.startsWith('~') ? s : `~${s}`);
const lineRid = (host: string, name: string) => `${host}/${name}`;
const act = (json: unknown) => poke('trunk', 'trunk-action', json);

/** who was in our room a moment ago, to chime when someone comes or goes */
let heard: { rid: string; since: number; who: Set<string> } | null = null;
function chimes() {
  const rid = state.phase === 'in' ? state.current : null;
  if (!rid) {
    heard = null;
    return;
  }
  const who = new Set((rooms.get(rid)?.present ?? []).filter((s) => s !== getOur()));
  // those already there when we came in don't chime
  if (heard?.rid === rid && Date.now() - heard.since > 3000) {
    const came = [...who].some((s) => !heard!.who.has(s));
    const went = [...heard.who].some((s) => !who.has(s));
    if (came || went) Ship.chime({ joined: came }).catch(() => undefined);
  }
  heard = { rid, since: heard?.rid === rid ? heard.since : Date.now(), who };
}

function emit() {
  chimes();
  state = {
    ...state,
    rooms: Array.from(rooms.values()).sort((a, b) => b.present.length - a.present.length || a.title.localeCompare(b.title)),
    members: Array.from(memberInfo.values()),
  };
  listeners.forEach((f) => f(state));
}
const patch = (p: Partial<RoomsState>) => {
  const wasIn = state.phase === 'in';
  state = { ...state, ...p };
  // in: Android's call is up (its audio routing, and the mic in the background)
  if (!wasIn && state.phase === 'in' && state.current) {
    const r = rooms.get(state.current);
    if (r) Ship.inCall({ peer: `room:${r.title}`, id: r.rid, out: true, active: true }).catch(() => undefined);
  }
  emit();
};

export function onRooms(fn: (s: RoomsState) => void) {
  listeners.add(fn);
  fn(state);
  return () => {
    listeners.delete(fn);
  };
}
export const roomsState = () => state;

// ---------------------------------------------------------------
// names, as the desktop makes them (trunkProtocol.ts)

const hash8 = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};
const lineName = (title: string, path: string) => {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return ['rm', slug, hash8(`${path}|${title}`)].filter(Boolean).join('-');
};
const titleWithPath = (title: string, path: string) => (path ? `${title} [${path}]` : title);
const parseTitle = (raw: string) => {
  const m = raw.match(/^(.*) \[(\/[^\]]*)\]$/);
  return m ? { title: m[1], path: m[2] } : { title: raw, path: '' };
};
/** A group's own line (Talon's): the group host's line named after the group. */
const lineOfGroup = (flag: string) => {
  const [host, ...rest] = flag.split('/');
  return host?.startsWith('~') && rest.length ? { host, name: rest.join('-') } : null;
};
/** The group a line belongs to: its path's first two parts, else its name, if a group of ours is called that. */
function groupOf(host: string, name: string, path: string, groups: string[]) {
  const segs = path.split('/').filter(Boolean);
  if (segs.length >= 2 && segs[0].startsWith('~')) return `${segs[0]}/${segs[1]}`;
  const own = `${host}/${name}`;
  return groups.includes(own) ? own : null;
}
const isInitiator = (us: string, them: string) => patp2bn(us) > patp2bn(them);

let knownGroups: string[] = [];

function upsert(host: string, name: string, rawTitle: string, sfu: boolean, group?: string | null) {
  if (name.startsWith('bg-')) return null; // the desktop's background lines (cursors), not calls
  const rid = lineRid(host, name);
  const parsed = parseTitle(rawTitle);
  const was = rooms.get(rid);
  const room: Room = {
    rid,
    host,
    name,
    title: parsed.title || name,
    group: group ?? groupOf(host, name, parsed.path, knownGroups),
    sfu,
    present: was?.present ?? [],
    muted: was?.muted ?? [],
  };
  rooms.set(rid, room);
  return room;
}

// ---------------------------------------------------------------
// start

let started = false;

/** Reads the rooms %trunk knows and follows them. False without %trunk. */
export async function initRooms(groups: string[]): Promise<boolean> {
  knownGroups = groups;
  const v = await scry<{ wire?: number }>('trunk', '/version');
  if (!(typeof v?.wire === 'number' && v.wire >= 8)) {
    patch({ ready: false });
    return false;
  }
  const [servers, lines, hosted, sfu] = await Promise.all([
    scry<{ url: string; user: string; cred: string }[]>('trunk', '/ice'),
    scry<any[]>('trunk', '/lines'),
    scry<any[]>('trunk', '/rooms'),
    scry<{ configured?: boolean }>('trunk', '/sfu'),
  ]);
  if (Array.isArray(servers) && servers.length)
    ice = servers.map((s) =>
      s.user || s.cred ? { urls: s.url, username: s.user, credential: s.cred } : { urls: s.url }
    );
  const our = getOur();
  for (const l of lines ?? []) if (l.name !== KINO_LINE) upsert(sig(l.host), l.name, l.title ?? '', !!l['sfu-base']);
  for (const l of hosted ?? []) {
    if (l.name === KINO_LINE) continue;
    const g = l.group ? `${sig(l.group.ship)}/${l.group.name}` : null;
    const r = upsert(sig(l.host ?? our), l.name, l.title ?? '', !!l['sfu-base'] || !!sfu?.configured, g);
    if (r && Array.isArray(l.muted)) r.muted = l.muted.map(sig);
  }
  patch({ ready: true, canParty: !!sfu?.configured });
  if (!started) {
    started = true;
    watch('trunk', '/calls', onFact);
    Ship.addListener('callAction', (e) => {
      if (state.current && e.id === state.current) leaveRoom();
    });
    Ship.addListener('callAudio', (e) =>
      patch({ speaker: e.route === 'speaker', bluetooth: e.bluetooth })
    );
  }
  discover(groups);
  return true;
}

/**
 * Asks each group's host whether the group has a line (a missed invitation
 * hides it): once, then not again until it has answered (asked.ts).
 */
export function discover(groups: string[]) {
  knownGroups = groups;
  const our = getOur();
  for (const flag of groups) {
    const l = lineOfGroup(flag);
    if (!l || l.host === our || rooms.has(lineRid(l.host, l.name))) continue;
    const rid = lineRid(l.host, l.name);
    if (!mayAsk(our, rid)) continue;
    act({ 'peek-room': { host: l.host, name: l.name } }).catch(() => notAsked(our, rid));
  }
  // who's in each, so the lists can say
  for (const r of rooms.values()) act({ 'who-is-on': { host: r.host, name: r.name } }).catch(() => undefined);
}

// ---------------------------------------------------------------
// what %trunk tells us

function onFact(ev: any) {
  if (!ev || typeof ev !== 'object') return;
  if (ev.recv?.sig) return onSignal(sig(String(ev.recv.from)), ev.recv.sig);
  if (ev.open) {
    const o = ev.open;
    if (o.name === KINO_LINE) return;
    answered(getOur(), sig(o.from), o.name);
    upsert(sig(o.from), o.name, o.title ?? '', !!o['sfu-base']);
    emit();
  } else if (ev['on-line']) {
    const { from, name, who } = ev['on-line'];
    onPresence(lineRid(sig(from), name), (who ?? []).map(sig));
  } else if (ev.shut) {
    if (ev.shut.name === KINO_LINE) return;
    const rid = lineRid(sig(ev.shut.from), ev.shut.name);
    if (state.current === rid) end('The host closed the room.');
    rooms.delete(rid);
    emit();
  } else if (ev.ticket) {
    onTicket(ev.ticket);
  } else if (ev.denied) {
    answered(getOur(), sig(ev.denied.from), ev.denied.name);
    const rid = lineRid(sig(ev.denied.from), ev.denied.name);
    if (state.current === rid && state.phase === 'joining')
      end(`The host refused: ${ev.denied.why ?? 'no reason'}.`);
  } else if (ev['access-state']) {
    const { from, name, muted } = ev['access-state'];
    const r = rooms.get(lineRid(sig(from), name));
    if (r) {
      r.muted = (muted ?? []).map(sig);
      if (state.current === r.rid && r.muted.includes(getOur())) setMuted(true);
      emit();
    }
  }
}

function onPresence(rid: string, who: string[]) {
  const r = rooms.get(rid);
  if (!r) return;
  // on a party line the call server's roster is the truth
  if (state.current === rid && line) return;
  r.present = who;
  if (state.current === rid && !r.sfu && state.phase !== 'idle') syncMesh(r);
  emit();
}

// ---------------------------------------------------------------
// joining, leaving, starting

/** Starts a room: in [group] (one of ours, or one we're in), else just ours. */
export async function createRoom(title: string, group: string | null) {
  const our = getOur();
  const own = group ? lineOfGroup(group) : null;
  // the group's own line, when we host the group and it hasn't one yet
  const groupLine =
    state.canParty && own && own.host === our && !rooms.has(lineRid(our, own.name)) ? own.name : null;
  const path = group ? `/${group}` : '';
  const name = groupLine ?? lineName(title, path);
  const members = new Set<string>([our]);
  if (group) (await loadMembers(group)).forEach((m) => members.add(m));
  await act({
    'open-room': {
      name,
      title: groupLine ? title : titleWithPath(title, path),
      members: Array.from(members),
      admins: [our],
    },
  });
  // the group's roster, kept up to date by %trunk (members who join later can come in)
  if (group) {
    const [ship, ...rest] = group.split('/');
    await act({ 'bind-room': { name, group: { ship, name: rest.join('/') } } }).catch(() => undefined);
  }
  const r = upsert(our, name, titleWithPath(title, path), state.canParty, group);
  emit();
  if (r) await joinRoom(r.rid);
  return r?.rid ?? null;
}

export async function joinRoom(rid: string) {
  const r = rooms.get(rid);
  if (!r) return;
  if (state.current && state.current !== rid) leaveRoom();
  if (state.current === rid) return;
  // in muted, as on a conference line: unmute to speak
  patch({ current: rid, phase: 'joining', error: null, muted: true });
  memberInfo.clear();
  try {
    mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    end('Realm needs the microphone for rooms. Allow it for Realm in Android’s settings (Apps › Realm › Permissions).');
    return;
  }
  mic.getAudioTracks().forEach((t) => (t.enabled = !state.muted));
  // Android's call: the microphone stays on behind the lock screen, and the audio goes where calls go
  Ship.inCall({ peer: `room:${r.title}`, id: rid, out: true }).catch(() => undefined);
  retries = 0;
  if (r.sfu) await askTicket(r);
  else {
    await act({ 'enter-room': { host: r.host, name: r.name } });
    await act({ 'who-is-on': { host: r.host, name: r.name } });
    patch({ phase: 'in' });
  }
  startHeartbeat();
}

async function askTicket(r: Room) {
  if (ticketTimer) clearTimeout(ticketTimer);
  ticketTimer = setTimeout(() => {
    ticketTimer = null;
    if (state.current === r.rid && !line) end(`${r.host} didn't answer. Is it online?`);
  }, TICKET_MS);
  await act({ 'join-room': { host: r.host, name: r.name } });
  await act({ 'enter-room': { host: r.host, name: r.name } });
  act({ 'get-room-access': { host: r.host, name: r.name } }).catch(() => undefined);
}

/** A ticket for the line we asked to join (another device's is not ours to use). */
function onTicket(t: { from: string; name: string; location: string; token: string }) {
  const rid = lineRid(sig(t.from), t.name);
  if (state.current !== rid || !ticketTimer) return;
  clearTimeout(ticketTimer);
  ticketTimer = null;
  const l = new PartyLine(t.location, t.token);
  line = l;
  l.connect().catch((e: Error) => {
    if (line === l) end(e.message || 'Couldn’t reach the call server.');
  });
}

export function leaveRoom() {
  const rid = state.current;
  const r = rid ? rooms.get(rid) : null;
  if (r) {
    act({ 'leave-room': { host: r.host, name: r.name } }).catch(() => undefined);
    // a host closes a mesh room it leaves empty, as the desktop does; a party line stays
    if (!r.sfu && r.host === getOur() && r.present.filter((p) => p !== getOur()).length === 0) {
      act({ 'close-room': { name: r.name } }).catch(() => undefined);
      rooms.delete(r.rid);
    }
  }
  end(null);
}

/** Our side down: the call server, the mesh, the mic, Android's call. */
function end(why: string | null) {
  const rid = state.current;
  if (ticketTimer) clearTimeout(ticketTimer);
  ticketTimer = null;
  line?.close();
  line = null;
  for (const [ship, p] of mesh) {
    const r = rid ? rooms.get(rid) : null;
    if (r) sendSig(ship, r, { hangup: { id: sigId(r) } });
    p.close();
  }
  mesh.clear();
  mic?.getTracks().forEach((t) => t.stop());
  mic = null;
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  memberInfo.clear();
  if (rid) {
    const r = rooms.get(rid);
    if (r) r.present = r.present.filter((p) => p !== getOur());
    Ship.inCall({ peer: null, id: rid, why: why ? 'error' : 'local' }).catch(() => undefined);
  }
  patch({ current: null, phase: 'idle', error: why });
}

function startHeartbeat() {
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = setInterval(() => {
    const r = state.current ? rooms.get(state.current) : null;
    if (r) act({ 'enter-room': { host: r.host, name: r.name } }).catch(() => undefined);
  }, HEARTBEAT_MS);
}

export function setMuted(muted: boolean) {
  const r = state.current ? rooms.get(state.current) : null;
  // muted by the host: stays so
  if (!muted && r?.muted.includes(getOur())) muted = true;
  mic?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  line?.setMuted(muted);
  for (const p of mesh.values()) p.packet(muted);
  patch({ muted });
}

export function setSpeaker(on: boolean) {
  Ship.setSpeaker({ on }).catch(() => undefined);
  patch({ speaker: on });
}

export const clearRoomError = () => patch({ error: null });

function member(ship: string, p: Partial<Member>) {
  const m = memberInfo.get(ship) ?? { ship, muted: false, connected: false, speaking: false };
  memberInfo.set(ship, { ...m, ...p });
  emit();
}

// ---------------------------------------------------------------
// the mesh (a host without a call server)

const sigId = (r: Room) => `${ROOM_SIG}${r.host}/${r.name}`;
const fingerprint = (sdp: string) => sdp.match(/a=fingerprint:(\S+ \S+)/)?.[1] ?? '';
const sendSig = (ship: string, _r: Room, s: any) =>
  act({ send: { ship, sig: s } }).catch(() => undefined);

function syncMesh(r: Room) {
  const our = getOur();
  const others = r.present.filter((p) => p !== our);
  for (const p of others) {
    if (!mesh.has(p) && isInitiator(our, p)) {
      const peer = new MeshPeer(r, p);
      mesh.set(p, peer);
      peer.offer().catch(console.warn);
    }
    if (!memberInfo.has(p)) member(p, {});
  }
  for (const [p, peer] of mesh) {
    if (!others.includes(p)) {
      peer.close();
      mesh.delete(p);
      memberInfo.delete(p);
    }
  }
  for (const p of Array.from(memberInfo.keys())) if (!others.includes(p)) memberInfo.delete(p);
  emit();
}

function onSignal(from: string, s: any) {
  const id: string | undefined = (s.offer ?? s.accept ?? s.reject ?? s.hangup ?? s.ring)?.id;
  if (!id?.startsWith(ROOM_SIG)) return; // a 1:1 call: calls.ts
  const [host, name] = id.slice(ROOM_SIG.length).split('/');
  const r = rooms.get(lineRid(host, name));
  if (!r || state.current !== r.rid || r.sfu || line) return;
  if (s.hangup) {
    mesh.get(from)?.close();
    mesh.delete(from);
    memberInfo.delete(from);
    emit();
  } else if (s.offer) {
    let p = mesh.get(from);
    if (!p || p.closed) {
      p = new MeshPeer(r, from);
      mesh.set(from, p);
    }
    p.remoteOffer(s.offer.sdp).catch(console.warn);
  } else if (s.accept) {
    mesh.get(from)?.remoteAnswer(s.accept.sdp).catch(console.warn);
  }
}

/** One other person in a mesh room: their audio, our mic. */
class MeshPeer {
  pc: RTCPeerConnection;
  audio = new Audio();
  channel: RTCDataChannel | null = null;
  closed = false;
  private room: Room;
  private ship: string;
  constructor(room: Room, ship: string) {
    this.room = room;
    this.ship = ship;
    this.audio.autoplay = true;
    const pc = new RTCPeerConnection({ iceServers: ice });
    this.pc = pc;
    mic?.getTracks().forEach((t) => pc.addTrack(t, mic!));
    pc.ontrack = (e) => {
      if (e.track.kind !== 'audio') return;
      this.audio.srcObject = new MediaStream([e.track]);
      this.audio.play().catch(() => undefined);
    };
    pc.ondatachannel = (e) => this.useChannel(e.channel);
    pc.onconnectionstatechange = () => {
      if (this.closed) return;
      const c = pc.connectionState;
      member(ship, { connected: c === 'connected' });
      if (c === 'connected') this.packet(state.muted);
    };
    member(ship, {});
  }
  private useChannel(ch: RTCDataChannel) {
    this.channel = ch;
    ch.onopen = () => this.packet(state.muted);
    ch.onmessage = (m) => {
      // the desktop's packets: { kind: 3 (mute), value: { data } }
      try {
        const d = JSON.parse(typeof m.data === 'string' ? m.data : new TextDecoder().decode(m.data));
        if (d?.kind === 3) member(this.ship, { muted: !!d.value?.data });
      } catch {
        // not one of ours
      }
    };
  }
  packet(muted: boolean) {
    if (this.channel?.readyState === 'open')
      this.channel.send(JSON.stringify({ kind: 3, value: { data: muted } }));
  }
  async offer() {
    // as simple-peer does: the offerer makes the data channel
    this.useChannel(this.pc.createDataChannel(`realm-${Math.random().toString(36).slice(2, 8)}`));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await iceDone(this.pc);
    const sdp = this.pc.localDescription!.sdp;
    sendSig(this.ship, this.room, { offer: { id: sigId(this.room), sdp, fpr: fingerprint(sdp) } });
  }
  async remoteOffer(raw: string) {
    if (raw.startsWith(REALM_SIG)) {
      // the desktop asking to renegotiate (its camera): audio only here, so a receive line is enough
      let req: any = null;
      try {
        req = JSON.parse(raw.slice(REALM_SIG.length));
      } catch {
        return;
      }
      if (req?.transceiverRequest?.kind) this.pc.addTransceiver(req.transceiverRequest.kind, { direction: 'recvonly' });
      if (isInitiator(getOur(), this.ship) && this.pc.signalingState === 'stable') await this.reoffer();
      return;
    }
    await this.pc.setRemoteDescription({ type: 'offer', sdp: raw });
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await iceDone(this.pc);
    const sdp = this.pc.localDescription!.sdp;
    sendSig(this.ship, this.room, { accept: { id: sigId(this.room), sdp, fpr: fingerprint(sdp) } });
  }
  private async reoffer() {
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await iceDone(this.pc);
    const sdp = this.pc.localDescription!.sdp;
    sendSig(this.ship, this.room, { offer: { id: sigId(this.room), sdp, fpr: fingerprint(sdp) } });
  }
  async remoteAnswer(raw: string) {
    const sdp = raw.startsWith(REALM_SIG) ? JSON.parse(raw.slice(REALM_SIG.length)).sdp : raw;
    await this.pc.setRemoteDescription({ type: 'answer', sdp });
  }
  close() {
    this.closed = true;
    try {
      this.pc.close();
    } catch {
      // closed already
    }
    this.audio.srcObject = null;
  }
}

function iceDone(p: RTCPeerConnection) {
  if (p.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise<void>((resolve) => {
    const t = setTimeout(done, 5000);
    function done() {
      clearTimeout(t);
      p.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    function check() {
      if (p.iceGatheringState === 'complete') done();
    }
    p.addEventListener('icegatheringstatechange', check);
  });
}

// ---------------------------------------------------------------
// a party line (Galène)

declare global {
  interface Window {
    ServerConnection?: any;
  }
}

let protocolLoading: Promise<void> | null = null;

/** Galène's client, as the ship serves it (/apps/trunk/protocol.js), once. */
function loadProtocol(): Promise<void> {
  if (window.ServerConnection) return Promise.resolve();
  if (!protocolLoading)
    protocolLoading = Ship.trunkProtocol()
      .then(({ js }) => {
        const s = document.createElement('script');
        s.textContent = js;
        document.head.append(s);
        if (!window.ServerConnection) throw new Error('no ServerConnection');
      })
      .catch(() => {
        protocolLoading = null;
        throw new Error(
          "Couldn't load the call client from your ship. Update %trunk (|install ~ricsul-bilwyt %trunk) and try again."
        );
      });
  return protocolLoading;
}

/**
 * The call server's websocket, from Java (NativeSocket), shaped as a
 * browser WebSocket for protocol.js.
 */
let socketListener: Promise<PluginListenerHandle> | null = null;
const bridged = new Map<string, BridgedSocket>();

class BridgedSocket {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  onopen: ((e: any) => void) | null = null;
  onmessage: ((e: any) => void) | null = null;
  onclose: ((e: any) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  readonly id = `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    if (!socketListener)
      socketListener = Ship.addListener('ws', (e) => bridged.get(e.id)?.event(e));
    bridged.set(this.id, this);
    Ship.wsOpen({ id: this.id, url }).catch(() => this.event({ type: 'close', code: 1006, reason: '' }));
  }
  event(e: { type: string; data?: string; code?: number; reason?: string; message?: string }) {
    if (e.type === 'open') {
      this.readyState = 1;
      this.onopen?.({});
    } else if (e.type === 'message') {
      this.onmessage?.({ data: e.data });
    } else if (e.type === 'error') {
      this.onerror?.({ message: e.message });
    } else if (e.type === 'close') {
      if (this.readyState === 3) return;
      this.readyState = 3;
      bridged.delete(this.id);
      this.onclose?.({ code: e.code ?? 1006, reason: e.reason ?? '' });
    }
  }
  send(text: string) {
    if (this.readyState !== 1) throw new Error('not open');
    Ship.wsSend({ id: this.id, text }).catch(() => undefined);
  }
  close(code = 1000, reason = '') {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    Ship.wsClose({ id: this.id, code, reason }).catch(() => undefined);
  }
}

/** For protocol.js: the call server's sockets go through Java; any other stays the browser's. */
const callServers = new Set<string>();
let socketsPatched = false;
function patchSockets() {
  if (socketsPatched) return;
  socketsPatched = true;
  const Real = window.WebSocket;
  const Patched: any = function (url: string, protocols?: string | string[]) {
    let host = '';
    try {
      host = new URL(url).host;
    } catch {
      // not a URL: the real one complains
    }
    if (callServers.has(host)) return new BridgedSocket(url);
    return new Real(url, protocols);
  };
  Patched.CONNECTING = 0;
  Patched.OPEN = 1;
  Patched.CLOSING = 2;
  Patched.CLOSED = 3;
  Patched.prototype = Real.prototype;
  (window as any).WebSocket = Patched;
}

class PartyLine {
  conn: any = null;
  up: any = null;
  joined = false;
  closed = false;
  canSpeak = false;
  private location: string;
  private token: string;
  constructor(location: string, token: string) {
    this.location = location;
    this.token = token;
  }

  async connect() {
    const { json } = await Ship.sfuStatus({ location: this.location });
    const status = JSON.parse(json || '{}');
    const base = this.location.endsWith('/') ? this.location : `${this.location}/`;
    let endpoint: string = status.endpoint ?? '';
    if (!endpoint) {
      const u = new URL(base);
      endpoint = `${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}/ws`;
    }
    const group: string = status.name || base.split('/group/')[1]?.replace(/\/$/, '') || '';
    callServers.add(new URL(endpoint).host);
    patchSockets();
    await loadProtocol();
    if (this.closed) return;
    this.open(endpoint, group);
  }

  private open(endpoint: string, group: string) {
    const our = getOur();
    const conn = new window.ServerConnection();
    this.conn = conn;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const pl = this;
    conn.onconnected = function () {
      this.join(group, our, { type: 'token', token: pl.token }, { name: our });
    };
    conn.onjoined = function (kind: string, _g: string, perms: string[], _s: any, _d: any, error: string, message: string) {
      if (kind === 'fail' || kind === 'redirect') {
        pl.end(message || error || 'The call server refused.');
        return;
      }
      if (kind === 'leave') return;
      pl.canSpeak = perms.includes('present');
      if (kind === 'join') {
        pl.joined = true;
        retries = 0;
        this.request({ '': ['audio'] });
        if (pl.canSpeak) pl.publish();
        pl.announce();
        patch({ phase: 'in' });
      } else if (kind === 'change' && !pl.canSpeak && pl.up) {
        // the host took our voice (moderation)
        pl.up.close();
        pl.up = null;
      } else if (kind === 'change' && pl.canSpeak && !pl.up) {
        pl.publish();
        pl.announce();
      }
      pl.presence();
    };
    conn.onuser = function (id: string, kind: string) {
      if (kind === 'add' && id !== this.id) pl.announce(id);
      pl.presence();
    };
    conn.onusermessage = function (
      _source: string,
      _dest: string,
      username: string,
      _time: any,
      privileged: boolean,
      kind: string,
      _error: string,
      value: unknown
    ) {
      if (kind === 'kicked' && privileged) {
        pl.end((typeof value === 'string' && value) || 'The host removed you from the room.');
        return;
      }
      if (kind === 'mute' && privileged) {
        setMuted(true);
        return;
      }
      if (kind === ADMIN_MUTE_KIND) {
        const [on, who] = String(value ?? '').split(':', 2);
        if (who === getOur() && on === 'true') setMuted(true);
        return;
      }
      if (!username || username === getOur()) return;
      if (kind === MUTE_KIND) member(username, { muted: value === true || value === 'true' });
    };
    conn.ondownstream = function (s: any) {
      s.ondowntrack = function (track: MediaStreamTrack, _t: any, stream: MediaStream) {
        const username = s.username;
        if (!username || username === getOur() || track.kind !== 'audio') return;
        pl.audioFor(username, s.stream || stream);
      };
      s.onstatus = function (st: string) {
        if (s.username && (st === 'connected' || st === 'completed')) member(s.username, { connected: true });
      };
    };
    conn.onclose = function () {
      if (pl.closed) return;
      if (!pl.joined) {
        pl.end("Couldn't reach the room's call server.");
        return;
      }
      // dropped: a ticket's token is short-lived, so ask the host for a new one
      pl.closed = true;
      pl.teardown();
      line = null;
      rejoin();
    };
    conn.connect(endpoint);
  }

  private audios = new Map<string, HTMLAudioElement>();
  private audioFor(ship: string, stream: MediaStream) {
    let a = this.audios.get(ship);
    if (!a) {
      a = new Audio();
      a.autoplay = true;
      this.audios.set(ship, a);
    }
    a.srcObject = stream;
    a.play().catch(() => undefined);
    member(ship, { connected: true });
  }

  private presence() {
    if (!this.conn || !state.current) return;
    const r = rooms.get(state.current);
    const ships = new Set<string>();
    Object.values<any>(this.conn.users ?? {}).forEach((u) => u?.username && ships.add(u.username));
    if (this.joined) ships.add(getOur());
    if (r) r.present = Array.from(ships);
    const our = getOur();
    for (const s of ships) if (s !== our && !memberInfo.has(s)) memberInfo.set(s, { ship: s, muted: false, connected: false, speaking: false });
    for (const s of Array.from(memberInfo.keys())) if (!ships.has(s)) {
      memberInfo.delete(s);
      this.audios.get(s)?.pause();
      this.audios.delete(s);
    }
    emit();
  }

  /** Our mic, as Talon and the desktop publish it: one up stream labelled 'camera'. */
  private publish() {
    const up = this.conn.newUpStream();
    up.label = 'camera';
    const s = mic || new MediaStream();
    up.setStream(s);
    mic?.getAudioTracks().forEach((t) => {
      t.enabled = !state.muted;
      up.pc.addTransceiver(t, { direction: 'sendonly', streams: [s] });
    });
    // a video line, as the others expect; nothing on it from a phone (yet)
    up.pc.addTransceiver('video', { direction: 'sendonly', streams: [s] });
    this.up = up;
  }

  announce(dest = '', muted = state.muted) {
    if (!this.conn || !this.joined) return;
    this.conn.userMessage(MUTE_KIND, dest, muted);
    this.conn.userMessage(VIDEO_KIND, dest, false);
  }

  setMuted(muted: boolean) {
    this.announce('', muted);
  }

  private teardown() {
    const conn = this.conn;
    this.conn = null;
    this.joined = false;
    this.up = null;
    if (conn) {
      conn.onclose = conn.onerror = conn.onjoined = conn.onuser = null;
      conn.onusermessage = conn.ondownstream = null;
      try {
        conn.close();
      } catch {
        // gone already
      }
    }
    this.audios.forEach((a) => {
      a.pause();
      a.srcObject = null;
    });
    this.audios.clear();
  }

  private end(why: string) {
    if (this.closed) return;
    this.closed = true;
    this.teardown();
    if (line === this) {
      line = null;
      end(why);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.teardown();
  }
}

/** The call server dropped us: a fresh ticket, a few times, then give up. */
function rejoin() {
  const r = state.current ? rooms.get(state.current) : null;
  retries++;
  if (!r || retries > 3) {
    end('Disconnected from the room.');
    return;
  }
  patch({ phase: 'joining' });
  setTimeout(() => {
    if (state.current === r.rid && !line) askTicket(r).catch(() => undefined);
  }, 1000 * retries);
}
