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
 * caller's ring and offer for us, and mirrors each call to Android
 * (CallService.java), so a car or headset can carry and answer it; this
 * file does the WebRTC.
 *
 * Video works as the desktop's: a camera is a stream added mid-call (a
 * renegotiation), announced with a data packet (kind 6, as Peer.ts), and
 * dropped the same way.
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
  /** where Android sends the audio: earpiece, speaker, bluetooth or wired */
  route: string;
  /** a car or Bluetooth headset is there to use */
  bluetooth: boolean;
  /** our camera is on, and which one */
  camera: boolean;
  facing: 'user' | 'environment';
  /** they show us video (their camera or screen) */
  theirVideo: boolean;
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
// Realm's data packets (app/src/renderer/apps/Rooms/store/room.types.ts)
const PACKET_MUTE = 3;
const PACKET_SCREEN = 5;
const PACKET_WEBCAM = 6;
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
let camera: MediaStream | null = null; // ours, while it's on
let cameraSender: RTCRtpSender | null = null;
let cameraBusy = false;
let resumeCamera = false; // turned off when Realm went to the background
let theirs: MediaStream | null = null; // their video track, alone
let theirsAnnounced = true; // the desktop says when its camera is off (kind 6)
let audioRoute = { route: 'earpiece', bluetooth: false };

const emit = () => {
  dialTone();
  listeners.forEach((f) => f(state));
};

let placed = ''; // the call Android has taken on, so its sound goes the call's way
let toneOn = false;
/** Heard while a call we placed rings: until they answer, decline, or we give up. */
function dialTone() {
  const on = !!state && state.dir === 'out' && state.phase === 'ringing' && placed === state.id;
  if (on === toneOn) return;
  toneOn = on;
  Ship.dialTone({ on }).catch(() => undefined);
}
const fresh = (id: string, peer: string, dir: 'out' | 'in'): CallState => ({
  id,
  peer,
  dir,
  phase: 'ringing',
  muted: false,
  speaker: false,
  route: audioRoute.route,
  bluetooth: audioRoute.bluetooth,
  camera: false,
  facing: 'user',
  theirVideo: false,
  startedAt: null,
});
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
  const servers = await scry<{ url: string; user: string; cred: string }[]>(
    'trunk',
    '/ice'
  );
  if (Array.isArray(servers) && servers.length) {
    ice = servers.map((s) =>
      s.user || s.cred
        ? { urls: s.url, username: s.user, credential: s.cred }
        : { urls: s.url }
    );
  }
  watch('trunk', '/calls', onFact);
  listenNative();
  // calls through the car or a headset need Android's "nearby devices": asked
  // now, once, rather than while someone's waiting for the call to pick up
  Ship.callPermissions().catch(() => undefined);
  return true;
}

let nativeListening = false;
/** What the user does on the car, a headset or a watch, and where Android sends the audio. */
function listenNative() {
  if (nativeListening) return;
  nativeListening = true;
  Ship.addListener('callAction', (e) => {
    if (state?.id !== e.id) return;
    if (e.action === 'decline') decline();
    else hangup();
  });
  Ship.addListener('callAudio', (e) => {
    audioRoute = { route: e.route, bluetooth: e.bluetooth };
    patch({
      route: e.route,
      bluetooth: e.bluetooth,
      speaker: e.route === 'speaker',
    });
  });
  // the camera can't run in the background: off, and back on return
  document.addEventListener('visibilitychange', () => {
    if (!state || state.phase === 'ended') return;
    if (document.visibilityState === 'hidden' && state.camera) {
      resumeCamera = true;
      setCamera(false).catch(() => undefined);
    } else if (document.visibilityState === 'visible' && resumeCamera) {
      resumeCamera = false;
      setCamera(true).catch(() => undefined);
    }
  });
}

/** Their video, ours (the camera), to show. */
export const theirVideo = () => theirs;
export const ourVideo = () => camera;

const send = (ship: string, s: Sig) =>
  poke('trunk', 'trunk-action', { send: { ship, sig: s } });
const fingerprint = (sdp: string) =>
  sdp.match(/a=fingerprint:(\S+ \S+)/)?.[1] ?? '';
const newCallId = () =>
  `rlm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// ---------------------------------------------------------------
// what %trunk tells us

function onFact(ev: any) {
  if (typeof ev?.handled === 'string') {
    // another of our devices answered or declined
    const s = state as CallState | null;
    if (s && s.id === ev.handled && s.phase === 'ringing' && s.dir === 'in')
      finish('Answered on another device', false);
    return;
  }
  const recv = ev?.recv;
  if (!recv?.sig) return;
  const from = sig(String(recv.from));
  const s: Sig = recv.sig;
  if ('ring' in s) return ringFrom(from, s.ring.id);
  const id =
    'offer' in s
      ? s.offer.id
      : 'accept' in s
      ? s.accept.id
      : 'reject' in s
      ? s.reject.id
      : s.hangup.id;
  if (!state || state.id !== id || state.peer !== from) return;
  if ('offer' in s) {
    if (pc && (state.phase !== 'ringing' || state.dir === 'out'))
      remoteOffer(s.offer.sdp).catch(console.warn);
    else if (!s.offer.sdp.startsWith(REALM_SIG)) offerIn = s.offer.sdp;
  } else if ('accept' in s) {
    clearRing();
    if (state.phase === 'ringing') patch({ phase: 'connecting' });
    pc?.setRemoteDescription({
      type: 'answer',
      sdp: decode(s.accept.sdp),
    }).catch(console.warn);
  } else if ('reject' in s) {
    finish(s.reject.reason === 'busy' ? 'Busy' : 'Declined', false);
  } else {
    finish(
      state.phase === 'ringing' && state.dir === 'in'
        ? 'Missed call'
        : 'Call ended',
      false
    );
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
  state = fresh(id, from, 'in');
  emit();
  ringTimer = setTimeout(
    () =>
      state?.id === id &&
      state.phase === 'ringing' &&
      finish('Missed call', false),
    RING_MS
  );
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
  state = fresh(id, peer, 'out');
  emit();
  await Ship.callPermissions().catch(() => undefined);
  if (state?.id !== id) return;
  // Android first, then the microphone: Android holds the call (and puts it
  // on the car) before the WebView picks where its sound goes, as on a call
  // we answer
  Ship.inCall({ peer, id, out: true }).catch(() => undefined);
  await sleep(300);
  if (state?.id !== id) return;
  placed = id;
  dialTone();
  try {
    local = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return finish('Realm needs the microphone for calls', false);
  }
  if (state?.id !== id) return stopLocal();
  try {
    await send(peer, { ring: { id } });
    pc = newPeer(peer);
    channel = pc.createDataChannel(peer); // as simple-peer's initiator does
    channel.onmessage = (m) => onPacket(m.data);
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
    // answered: the screen says so and the ringing stops at once, even
    // while the caller's offer is still on its way (it gathers ICE for up
    // to 5 s after the ring, then crosses both ships). Before, a tap that
    // came first looked ignored, and people tapped again and again.
    Ship.callHandled({ id: s.id }).catch(() => undefined);
    clearRing();
    patch({ phase: 'connecting' });
    for (let i = 0; i < 60 && !offerIn && state?.id === s.id; i++)
      await sleep(500);
    if (state?.id !== s.id) return;
    if (!offerIn) return finish('The call didn’t connect', true);
    await Ship.callPermissions().catch(() => undefined);
    if (state?.id !== s.id) return;
    try {
      local = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return finish('Realm needs the microphone for calls', true);
    }
    Ship.inCall({ peer: s.peer, id: s.id, out: false }).catch(() => undefined);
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
    send(state.peer, { reject: { id: state.id, reason: 'declined' } }).catch(
      () => undefined
    );
    finish('Declined', false);
  } else hangup();
}

export function hangup() {
  if (!state || state.phase === 'ended') return;
  if (state.dir === 'in' && state.phase === 'ringing') return decline();
  send(state.peer, { hangup: { id: state.id } }).catch(() => undefined);
  finish('Call ended', false, 'local');
}

export function setMuted(muted: boolean) {
  local?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  patch({ muted });
  // the desktop shows a muted pal by this data packet (Peer.ts)
  packet(PACKET_MUTE, muted);
}

function packet(kind: number, data: boolean) {
  try {
    if (channel?.readyState === 'open')
      channel.send(JSON.stringify({ from: getOur(), kind, value: { data } }));
  } catch {
    // no channel yet
  }
}

/** Speaker on, or back to the earpiece (or the car or headset, when there is one). */
export function setSpeaker(speaker: boolean) {
  Ship.setSpeaker({ on: speaker }).catch(() => undefined);
  patch({ speaker });
}

// ---------------------------------------------------------------
// the camera

/** Our camera on or off, mid-call: a stream added or dropped, as the desktop does. */
export async function setCamera(on: boolean) {
  const s = state;
  if (!s || !pc || s.phase === 'ended' || cameraBusy || on === s.camera) return;
  cameraBusy = true;
  try {
    if (on) {
      let cam: MediaStream;
      try {
        cam = await navigator.mediaDevices.getUserMedia({
          video: videoOf(s.facing),
        });
      } catch {
        patch({ why: 'Realm needs the camera for video' });
        return;
      }
      if (state?.id !== s.id || !pc) {
        cam.getTracks().forEach((t) => t.stop());
        return;
      }
      camera = cam;
      cameraSender = pc.addTrack(cam.getVideoTracks()[0], cam);
      patch({ camera: true, why: undefined });
      await renegotiateFor(cameraSender);
      packet(PACKET_WEBCAM, true);
    } else {
      stopCamera();
      patch({ camera: false });
      if (pc && pc.signalingState !== 'closed') await renegotiateFor(null);
      packet(PACKET_WEBCAM, false);
    }
  } catch (e) {
    console.warn('camera', e);
  } finally {
    cameraBusy = false;
  }
}

/** Front camera or back. Their side sees the same track, so no renegotiation. */
export async function flipCamera() {
  const s = state;
  if (!s?.camera || !cameraSender || cameraBusy) return;
  cameraBusy = true;
  const facing = s.facing === 'user' ? 'environment' : 'user';
  try {
    // most phones open one camera at a time: close this one first
    camera?.getTracks().forEach((t) => t.stop());
    const cam = await navigator.mediaDevices.getUserMedia({
      video: videoOf(facing),
    });
    await cameraSender.replaceTrack(cam.getVideoTracks()[0]);
    camera = cam;
    patch({ facing });
  } catch (e) {
    console.warn('flip', e);
    // back to the one we had
    try {
      const cam = await navigator.mediaDevices.getUserMedia({
        video: videoOf(s.facing),
      });
      await cameraSender?.replaceTrack(cam.getVideoTracks()[0]);
      camera = cam;
    } catch {
      // the camera is gone: say so on their side too
      cameraBusy = false;
      return setCamera(false);
    }
  } finally {
    cameraBusy = false;
  }
}

const videoOf = (facing: 'user' | 'environment'): MediaTrackConstraints => ({
  facingMode: facing,
  width: { ideal: 640 },
  height: { ideal: 480 },
  frameRate: { ideal: 24 },
});

function stopCamera() {
  camera?.getTracks().forEach((t) => t.stop());
  camera = null;
  if (cameraSender && pc && pc.signalingState !== 'closed') {
    try {
      pc.removeTrack(cameraSender);
    } catch {
      // already gone
    }
  }
  cameraSender = null;
}

/**
 * Tells the other side about a track we added or dropped. The caller makes
 * every offer (simple-peer's initiator); as the callee we ask it to, and for
 * a new video line if our camera's track has none to ride on yet.
 */
async function renegotiateFor(sender: RTCRtpSender | null) {
  if (!pc || !state) return;
  if (state.dir === 'out') {
    if (pc.signalingState === 'stable') await offer();
    else renegotiate = true;
    return;
  }
  const t = sender
    ? pc.getTransceivers().find((x) => x.sender === sender)
    : null;
  const req =
    t && !t.mid
      ? { type: 'transceiverRequest', transceiverRequest: { kind: 'video' } }
      : { type: 'renegotiate', renegotiate: true };
  await send(state.peer, {
    offer: { id: state.id, sdp: REALM_SIG + JSON.stringify(req), fpr: '' },
  });
}

/** A data packet from their side: muted, camera, screen. */
function onPacket(raw: unknown) {
  let p: any;
  try {
    p = JSON.parse(String(raw));
  } catch {
    return;
  }
  if (p?.kind === PACKET_WEBCAM || p?.kind === PACKET_SCREEN) {
    theirsAnnounced = !!p.value?.data;
    showTheirs();
  }
}

/** Their video is up when there's a live track and they haven't said it's off. */
function showTheirs() {
  const t = theirs?.getVideoTracks()[0];
  const on = !!t && t.readyState === 'live' && !t.muted && theirsAnnounced;
  if (state && state.theirVideo !== on) patch({ theirVideo: on });
}

// ---------------------------------------------------------------
// WebRTC

function newPeer(peer: string) {
  const p = new RTCPeerConnection({ iceServers: ice });
  local?.getTracks().forEach((t) => p.addTrack(t, local!));
  p.ontrack = (e) => {
    if (e.track.kind === 'video') {
      // their camera or screen; a new one replaces the last
      const t = e.track;
      theirs = new MediaStream([t]);
      theirsAnnounced = true;
      patch({}); // a new stream to draw, even if video was already on
      t.onmute =
        t.onunmute =
        t.onended =
          () => theirs?.getVideoTracks()[0] === t && showTheirs();
      showTheirs();
      return;
    }
    audio.srcObject = new MediaStream([e.track]);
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
    channel.onmessage = (m) => onPacket(m.data);
  };
  p.onconnectionstatechange = () => {
    if (pc !== p || !state) return;
    if (p.connectionState === 'connected') {
      if (dropTimer) clearTimeout(dropTimer);
      dropTimer = null;
      if (state.phase !== 'active') {
        patch({ phase: 'active', startedAt: state.startedAt ?? Date.now() });
        Ship.inCall({
          peer,
          id: state.id,
          out: state.dir === 'out',
          active: true,
        }).catch(() => undefined);
        if (state.speaker) setSpeaker(true);
        if (state.camera) packet(PACKET_WEBCAM, true);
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
  await send(state.peer, {
    offer: { id: state.id, sdp, fpr: fingerprint(sdp) },
  });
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
    if (req?.transceiverRequest?.kind)
      pc.addTransceiver(req.transceiverRequest.kind, { direction: 'recvonly' });
    // a callee adding its camera asks only to renegotiate: its track needs a video line to ride on
    else if (req?.renegotiate)
      pc.addTransceiver('video', { direction: 'recvonly' });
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
  await send(state.peer, {
    accept: { id: state.id, sdp, fpr: fingerprint(sdp) },
  });
}

const decode = (sdp: string) =>
  sdp.startsWith(REALM_SIG) ? JSON.parse(sdp.slice(REALM_SIG.length)).sdp : sdp;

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
  camera?.getTracks().forEach((t) => t.stop());
  camera = null;
  cameraSender = null;
  cameraBusy = false;
  resumeCamera = false;
  theirs = null;
  theirsAnnounced = true;
  audio.srcObject = null;
}

/** Ends the call here; [tell] sends a hangup first. The screen stays a moment. */
function finish(why: string, tell: boolean, cause?: string) {
  const s = state;
  if (!s) return;
  if (tell) send(s.peer, { hangup: { id: s.id } }).catch(() => undefined);
  reset();
  Ship.callHandled({ id: s.id }).catch(() => undefined);
  Ship.inCall({ peer: null, why: cause ?? causeOf(why, tell) }).catch(
    () => undefined
  );
  state = { ...s, phase: 'ended', why, camera: false, theirVideo: false };
  emit();
  setTimeout(() => {
    if (state?.id === s.id && state.phase === 'ended') {
      state = null;
      emit();
    }
  }, 1800);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** How a call ended, as Android files it (CallService.causeOf). */
function causeOf(why: string, tell: boolean) {
  if (why === 'Declined') return 'rejected';
  if (why === 'Missed call' || why === 'No answer') return 'missed';
  if (why === 'Busy') return 'busy';
  if (why === 'Answered on another device') return 'elsewhere';
  if (why === 'Call ended') return tell ? 'local' : 'remote';
  return 'error';
}
