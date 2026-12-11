// Two-ship test harness for Realm rooms over %trunk.
//
// Runs in a page served same-origin with a ship's Eyre (see serve.py),
// and uses the same trunkProtocol helpers as RoomsStore together with
// simple-peer in non-trickle mode. Results land on window.results for
// the Playwright driver (run.py) to read.
import type { TrunkSig } from '../../src/os/services/ship/trunk/trunk.types';
import {
  callRid,
  decodeSdp,
  encodeSignal,
  isInitiator,
  lineRid,
  ridOfRoomSig,
  roomSigId,
  sigId,
} from '../../src/renderer/apps/Rooms/store/trunkProtocol';

declare const SimplePeer: any;

type Results = {
  our: string;
  log: string[];
  received: Record<string, string>;
  audioFrom: string[];
  connected: string[];
  done: boolean;
  error?: string;
};
const results: Results = {
  our: '',
  log: [],
  received: {},
  audioFrom: [],
  connected: [],
  done: false,
};
(window as any).results = results;
const log = (m: string) => {
  results.log.push(`${new Date().toISOString().slice(11, 23)} ${m}`);
};

// ---- a tiny Eyre channel client ----
const chan = `/~/channel/harness-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
let eventId = 0;
const put = (actions: any[]) =>
  fetch(chan, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(actions),
  });
const poke = (json: any) =>
  put([
    {
      id: ++eventId,
      action: 'poke',
      ship: results.our.slice(1),
      app: 'trunk',
      mark: 'trunk-action',
      json,
    },
  ]);
const sendSig = (ship: string, sig: TrunkSig) => poke({ send: { ship, sig } });

async function start(code: string, onFact: (f: any) => void) {
  const r = await fetch('/~/login', {
    method: 'POST',
    credentials: 'include',
    body: `password=${code}`,
  });
  if (!r.ok) throw new Error(`login ${r.status}`);
  results.our = (await (await fetch('/~/host', { credentials: 'include' })).text()).trim();
  await put([
    {
      id: ++eventId,
      action: 'subscribe',
      ship: results.our.slice(1),
      app: 'trunk',
      path: '/calls',
    },
  ]);
  const es = new EventSource(chan, { withCredentials: true });
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    put([{ id: ++eventId, action: 'ack', 'event-id': Number(e.lastEventId) }]);
    if (ev.response === 'diff' && ev.json) onFact(ev.json);
  };
}

// ---- peers ----
const peers = new Map<string, any>();
let localStream: MediaStream;

function makePeer(rid: string, them: string, initiator: boolean, sigIdFor: string) {
  const peer = new SimplePeer({
    initiator,
    trickle: false,
    streams: [localStream],
    config: { iceServers: [] }, // two ships on one host: host candidates suffice
  });
  peer.on('signal', (signal: any) => {
    log(`signal ${signal.type ?? Object.keys(signal)[0]} -> ${them}`);
    sendSig(them, encodeSignal(sigIdFor, signal));
  });
  peer.on('connect', () => {
    log(`connected to ${them} (${rid})`);
    results.connected.push(them);
    peer.send(`hello from ${results.our}`);
  });
  peer.on('data', (d: any) => {
    results.received[them] = new TextDecoder().decode(d);
    log(`data from ${them}: ${results.received[them]}`);
  });
  peer.on('track', (track: MediaStreamTrack) => {
    if (track.kind === 'audio' && !results.audioFrom.includes(them)) {
      results.audioFrom.push(them);
      log(`audio track from ${them}`);
    }
  });
  peer.on('error', (e: any) => log(`peer error ${them}: ${e?.message ?? e}`));
  peers.set(them, peer);
  return peer;
}

// ---- scenarios ----
const params = new URLSearchParams(location.search);
const mode = params.get('mode'); // 'room' | 'call-caller' | 'call-callee'
const host = params.get('host') ?? '';
const name = params.get('name') ?? '';
const callee = params.get('callee') ?? '';

async function main() {
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const pendingOffers = new Map<string, string>();

  await start(params.get('code') ?? '', (fact) => {
    if (fact['on-line'] && mode === 'room') {
      const { from, name: n, who } = fact['on-line'];
      const rid = lineRid(from, n);
      log(`on-line ${rid}: ${who.join(' ')}`);
      who
        .filter((p: string) => p !== results.our && !peers.has(p))
        .forEach((p: string) => {
          if (isInitiator(results.our, p)) makePeer(rid, p, true, roomSigId(from, n));
        });
    }
    if (fact.recv) {
      const { from, sig } = fact.recv as { from: string; sig: TrunkSig };
      const id = sigId(sig);
      const roomRid = ridOfRoomSig(id);
      log(`recv ${Object.keys(sig)[0]} from ${from} id=${id}`);
      if (roomRid) {
        const [h, n] = roomRid.split('/');
        if ('offer' in sig) {
          const p = peers.get(from) ?? makePeer(roomRid, from, false, roomSigId(h, n));
          p.signal(decodeSdp(sig.offer.sdp, 'offer'));
        } else if ('accept' in sig) {
          peers.get(from)?.signal(decodeSdp(sig.accept.sdp, 'answer'));
        }
        return;
      }
      // 1:1 call
      if ('ring' in sig) log(`ringing: ${callRid(id)}`);
      if ('offer' in sig && mode === 'call-callee') {
        pendingOffers.set(id, sig.offer.sdp);
        // "answer the call"
        const p = makePeer(callRid(id), from, false, id);
        p.signal(decodeSdp(sig.offer.sdp, 'offer'));
      }
      if ('accept' in sig && mode === 'call-caller') {
        peers.get(from)?.signal(decodeSdp(sig.accept.sdp, 'answer'));
      }
    }
  });
  log(`logged in as ${results.our}, mode ${mode}`);

  if (mode === 'room') {
    await poke({ 'enter-room': { host, name } });
    await poke({ 'who-is-on': { host, name } });
    setInterval(() => poke({ 'enter-room': { host, name } }), 30000);
  } else if (mode === 'call-caller') {
    const id = `rlm-test-${Date.now().toString(36)}`;
    await sendSig(callee, { ring: { id } });
    makePeer(callRid(id), callee, true, id);
  }
}

main().catch((e) => {
  results.error = String(e?.stack ?? e);
});
