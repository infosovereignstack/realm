/**
 * Calls over %trunk (github.com/gwbtc/trunk), as Realm's desktop makes them
 * from a DM (app/src/renderer/apps/Rooms/store/RoomsStore.ts), so a phone
 * and a desktop can call each other, and any other trunk client:
 *
 *   The caller rings, then sends one complete offer (no trickle ICE: each
 *   SDP travels whole over ames); the callee answers with %accept or
 *   declines with %reject; either side hangs up. Media goes peer to peer
 *   and never touches a ship.
 *
 * The native side (Calls.java) rings while Realm is closed and keeps the
 * caller's ring and offer for us; this file does the WebRTC.
 */
import { getOur } from './data';
import { Ship, poke, scry, watch } from './ship';
import { sig } from './tlon/tlon';

export type CallPhase = 'ringing' | 'connecting' | 'active' | 'ended';

export type CallState = {
  id: string;
  peer: string;
  dir: 'out' | 'in';
  phase: CallPhase;
  muted: boolean;
  speaker: boolean;
  startedAt: number | null;
  /** why it ended, for the moment the screen stays up */
  why?: string;
};

type Sig =
  | { ring: { id: string } }
  | { offer: { id: string; sdp: string; fpr: string } }
  | { accept: { id: string; sdp: string; fpr: string } }
  | { reject: { id: string; reason: string } }
  | { hangup: { id: string } };

const RING_MS = 45_000;
const REALM_SIG = 'realm:'; // simple-peer's non-SDP signals, Realm to Realm
// only when the ship advertises no ICE servers (:trunk &trunk-action [%set-ice ...])
const FALLBACK_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

let state: CallState | null = null;
const listeners = new Set<(s: CallState | null) => void>();
let ready = false;
let ice: RTCIceServer[] = FALLBACK_ICE;

let pc: RTCPeerConnection | null = null;
let local: MediaStream | null = null;
let channel: RTCDataChannel | null = null;
let offerIn: string | null = null; // the caller's offer, until we answer
let ringTimer: ReturnType<typeof setTimeout> | null = null;
let dropTimer: ReturnType<typeof setTimeout> | null = null;
let answering = false;
let renegotiate = false; // asked for a new offer while one is still out
const audio = new Audio();
audio.autoplay = true;

const emit = () => listeners.forEach((f) => f(state));
const patch = (p: Partial<CallState>) => {
  if (!state) return;
  state = { ...state, ...p };
  emit();
};

/** Follows the call on screen; returns a function to stop. */
export function onCall(fn: (s: CallState | null) => void) {
  listeners.add(fn);
  fn(state);
  return () => {
    listeners.delete(fn);
  };
}

export const callsReady = () => ready;

/** Checks for %trunk and starts listening for calls. False if it isn't there. */
export async function initCalls(): Promise<boolean> {
  const v = await scry<{ wire?: number }>('trunk', '/version');
  ready = typeof v?.wire === 'number' && v.wire >= 8;
  if (!ready) return false;
  const servers = await scry<{ url: string; user: string; cred: string }[]>('trunk', '/ice');
  if (Array.isArray(servers) && servers.length) {
    ice = servers.map((s) => (s.user || s.cred ? { urls: s.url, username: s.user, credential: s.cred } : { urls: s.url }));
  }
  watch('trunk', '/calls', onFact);
  return true;
}

const send = (ship: string, s: Sig) => poke('trunk', 'trunk-action', { send: { ship, sig: s } });
const fingerprint = (sdp: string) => sdp.match(/a=fingerprint:(\S+ \S+)/)?.[1] ?? '';
const newCallId = () => `rlm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// ---------------------------------------------------------------
// what %trunk tells us

function onFact(ev: any) {
  if (typeof ev?.handled === 'string') {
    // another of our devices answered or declined
    const s = state as CallState | null;
    if (s && s.id === ev.handled && s.phase === 'ringing' && s.dir === 'in') finish('Answered on another device', false);
    return;
  }
  const recv = ev?.recv;
  if (!recv?.sig) return;
  const from = sig(String(recv.from));
  const s: Sig = recv.sig;
  if ('ring' in s) return ringFrom(from, s.ring.id);
  const id = 'offer' in s ? s.offer.id : 'accept' in s ? s.accept.id : 'reject' in s ? s.reject.id : s.hangup.id;
  if (!state || state.id !== id || state.peer !== from) return;
  if ('offer' in s) {
    if (pc && (state.phase !== 'ringing' || state.dir === 'out')) remoteOffer(s.offer.sdp).catch(console.warn);
    else if (!s.offer.sdp.startsWith(REALM_SIG)) offerIn = s.offer.sdp;
  } else if ('accept' in s) {
    clearRing();
    if (state.phase === 'ringing') patch({ phase: 'connecting' });
    pc?.setRemoteDescription({ type: 'answer', sdp: decode(s.accept.sdp) }).catch(console.warn);
  } else if ('reject' in s) {
    finish(s.reject.reason === 'busy' ? 'Busy' : 'Declined', false);
  } else {
    finish(state.phase === 'ringing' && state.dir === 'in' ? 'Missed call' : 'Call ended', false);
  }
}

function ringFrom(from: string, id: string) {
  if (id.startsWith('room/')) return; // a room's mesh, not a call
  if (state?.id === id) return;
  if (state && state.phase !== 'ended') {
    send(from, { reject: { id, reason: 'busy' } }).catch(() => undefined);
    return;
  }
  reset();
  state = { id, peer: from, dir: 'in', phase: 'ringing', muted: false, speaker: false, startedAt: null };
  emit();
  ringTimer = setTimeout(() => state?.id === id && state.phase === 'ringing' && finish('Missed call', false), RING_MS);
}

/** A call that rang while we weren't listening (from the notification). */
export async function adoptCall(id: string, answerNow: boolean) {
  if (state?.id !== id) {
    const c = await Ship.takeCall({ id });
    if (!c.id || !c.from) return; // it ended meanwhile
    ringFrom(c.from, c.id);
    if (c.offer) offerIn = c.offer;
  }
  if (answerNow) answer();
}

// ---------------------------------------------------------------
// what the user does

export async function startCall(peer: string) {
  if (!ready || (state && state.phase !== 'ended')) return;
  reset();
  const id = newCallId();
  state = { id, peer, dir: 'out', phase: 'ringing', muted: false, speaker: false, startedAt: null };
  emit();
  try {
    local = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return finish('Realm needs the microphone for calls', false);
  }
  if (state?.id !== id) return stopLocal();
  Ship.inCall({ peer }).catch(() => undefined);
  try {
    await send(peer, { ring: { id } });
    pc = newPeer(peer);
    channel = pc.createDataChannel(peer); // as simple-peer's initiator does
    await offer();
  } catch {
    return finish('Your ship couldn’t place the call', false);
  }
  ringTimer = setTimeout(() => {
    if (state?.id === id && state.phase === 'ringing') {
      send(peer, { hangup: { id } }).catch(() => undefined);
      finish('No answer', false);
    }
  }, RING_MS);
}

export async function answer() {
  const s = state;
  if (!s || s.dir !== 'in' || s.phase !== 'ringing' || answering) return;
  answering = true;
  try {
    // the caller's offer can still be gathering ICE: give it a moment
    for (let i = 0; i < 30 && !offerIn && state?.id === s.id; i++) await sleep(500);
    if (state?.id !== s.id) return;
    if (!offerIn) return finish('The call didn’t connect', true);
    Ship.callHandled({ id: s.id }).catch(() => undefined);
    clearRing();
    patch({ phase: 'connecting' });
    try {
      local = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return finish('Realm needs the microphone for calls', true);
    }
    Ship.inCall({ peer: s.peer }).catch(() => undefined);
    pc = newPeer(s.peer);
    await pc.setRemoteDescription({ type: 'offer', sdp: offerIn });
    offerIn = null;
    const a = await pc.createAnswer();
    await pc.setLocalDescription(a);
    await iceDone(pc);
    const sdp = pc.localDescription!.sdp;
    await send(s.peer, { accept: { id: s.id, sdp, fpr: fingerprint(sdp) } });
  } catch (e) {
    console.warn('answer', e);
    finish('The call didn’t connect', true);
  } finally {
    answering = false;
  }
}

export function decline() {
  if (!state) return;
  if (state.dir === 'in' && state.phase === 'ringing') {
    send(state.peer, { reject: { id: state.id, reason: 'declined' } }).catch(() => undefined);
    finish('Declined', false);
  } else hangup();
}

export function hangup() {
  if (!state || state.phase === 'ended') return;
  if (state.dir === 'in' && state.phase === 'ringing') return decline();
  send(state.peer, { hangup: { id: state.id } }).catch(() => undefined);
  finish('Call ended', false);
}

export function setMuted(muted: boolean) {
  local?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  patch({ muted });
  // the desktop shows a muted pal by this data packet (Peer.ts, kind 3)
  try {
    if (channel?.readyState === 'open') channel.send(JSON.stringify({ from: getOur(), kind: 3, value: { data: muted } }));
  } catch {
    // no channel yet
  }
}

export function setSpeaker(speaker: boolean) {
  Ship.setSpeaker({ on: speaker }).catch(() => undefined);
  patch({ speaker });
}

// ---------------------------------------------------------------
// WebRTC

function newPeer(peer: string) {
  const p = new RTCPeerConnection({ iceServers: ice });
  local?.getTracks().forEach((t) => p.addTrack(t, local!));
  p.ontrack = (e) => {
    if (e.track.kind !== 'audio') return; // video from a desktop pal is left out on the phone
    audio.srcObject = e.streams[0] ?? new MediaStream([e.track]);
    audio.play().catch(() => undefined);
  };
  p.onsignalingstatechange = () => {
    if (pc === p && p.signalingState === 'stable' && renegotiate) {
      renegotiate = false;
      offer().catch(console.warn);
    }
  };
  p.ondatachannel = (e) => {
    channel = e.channel;
  };
  p.onconnectionstatechange = () => {
    if (pc !== p || !state) return;
    if (p.connectionState === 'connected') {
      if (dropTimer) clearTimeout(dropTimer);
      dropTimer = null;
      if (state.phase !== 'active') {
        patch({ phase: 'active', startedAt: state.startedAt ?? Date.now() });
        setSpeaker(state.speaker);
      }
    } else if (p.connectionState === 'failed') {
      send(peer, { hangup: { id: state.id } }).catch(() => undefined);
      finish('The connection was lost', false);
    } else if (p.connectionState === 'disconnected') {
      // a network switch can recover on its own; give it a few seconds
      if (!dropTimer) {
        dropTimer = setTimeout(() => {
          if (pc === p && p.connectionState !== 'connected' && state) {
            send(peer, { hangup: { id: state.id } }).catch(() => undefined);
            finish('The connection was lost', false);
          }
        }, 10_000);
      }
    }
  };
  return p;
}

/** Our offer, whole, once ICE gathering is done. */
async function offer() {
  if (!pc || !state) return;
  const o = await pc.createOffer();
  await pc.setLocalDescription(o);
  await iceDone(pc);
  const sdp = pc.localDescription!.sdp;
  await send(state.peer, { offer: { id: state.id, sdp, fpr: fingerprint(sdp) } });
}

/** An offer during the call: a renegotiation, or a desktop asking us for one. */
async function remoteOffer(raw: string) {
  if (!pc || !state) return;
  if (raw.startsWith(REALM_SIG)) {
    let req: any;
    try {
      req = JSON.parse(raw.slice(REALM_SIG.length));
    } catch {
      return;
    }
    if (req?.transceiverRequest?.kind) pc.addTransceiver(req.transceiverRequest.kind, { direction: 'recvonly' });
    if ((req?.renegotiate || req?.transceiverRequest) && state.dir === 'out') {
      // never replace an offer still waiting for its answer
      if (pc.signalingState === 'stable') await offer();
      else renegotiate = true;
    }
    return;
  }
  await pc.setRemoteDescription({ type: 'offer', sdp: raw });
  const a = await pc.createAnswer();
  await pc.setLocalDescription(a);
  await iceDone(pc);
  const sdp = pc.localDescription!.sdp;
  await send(state.peer, { accept: { id: state.id, sdp, fpr: fingerprint(sdp) } });
}

const decode = (sdp: string) => (sdp.startsWith(REALM_SIG) ? JSON.parse(sdp.slice(REALM_SIG.length)).sdp : sdp);

function iceDone(p: RTCPeerConnection) {
  if (p.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise<void>((resolve) => {
    // simple-peer waits up to 5 s too; what's gathered by then goes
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

function clearRing() {
  if (ringTimer) clearTimeout(ringTimer);
  ringTimer = null;
}

function stopLocal() {
  local?.getTracks().forEach((t) => t.stop());
  local = null;
}

function reset() {
  clearRing();
  if (dropTimer) clearTimeout(dropTimer);
  dropTimer = null;
  try {
    pc?.close();
  } catch {
    // already closed
  }
  pc = null;
  channel = null;
  offerIn = null;
  renegotiate = false;
  stopLocal();
  audio.srcObject = null;
}

/** Ends the call here; [tell] sends a hangup first. The screen stays a moment. */
function finish(why: string, tell: boolean) {
  const s = state;
  if (!s) return;
  if (tell) send(s.peer, { hangup: { id: s.id } }).catch(() => undefined);
  reset();
  Ship.callHandled({ id: s.id }).catch(() => undefined);
  Ship.inCall({ peer: null }).catch(() => undefined);
  state = { ...s, phase: 'ended', why };
  emit();
  setTimeout(() => {
    if (state?.id === s.id && state.phase === 'ended') {
      state = null;
      emit();
    }
  }, 1800);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
