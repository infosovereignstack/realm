// One ship's side of the party-line test. Served same-origin with the
// ship's Eyre (serve.py), it asks %trunk for a ticket and joins with
// Realm's real GaleneLine. Results land on window.results.
import {
  GaleneLine,
  GalenePeer,
} from '../../src/renderer/apps/Rooms/store/GaleneLine';

declare global {
  interface Window {
    bridge: { sfuStatus: (location: string) => Promise<any> };
    results: any;
  }
}

const q = new URLSearchParams(location.search);
const role = q.get('role') ?? 'member';
const host = q.get('host') ?? '~zod';
const name = q.get('name') ?? 'lounge';
const members = (q.get('members') ?? '~zod,~bus').split(',');

const results: any = {
  our: '',
  log: [],
  present: [],
  audioFrom: [],
  mutedSeen: [],
  chat: [],
  data: [],
  joined: false,
  error: null,
};
window.results = results;
const log = (m: string) =>
  results.log.push(`${new Date().toISOString().slice(11, 23)} ${m}`);

// ---- a tiny Eyre channel client ----
const chan = `/~/channel/pl-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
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

async function start(code: string, onFact: (f: any) => void) {
  const r = await fetch('/~/login', {
    method: 'POST',
    credentials: 'include',
    body: `password=${code}`,
  });
  if (!r.ok) throw new Error(`login ${r.status}`);
  results.our = (
    await (await fetch('/~/host', { credentials: 'include' })).text()
  ).trim();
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

const peers: GalenePeer[] = [];
let line: GaleneLine | null = null;
let said = false;

function watch() {
  setInterval(() => {
    results.audioFrom = peers.filter((p) => p.isAudioAttached).map((p) => p.peerId);
    results.mutedSeen = peers.filter((p) => p.isMuted).map((p) => p.peerId);
    if (line && !said && results.present.length >= members.length) {
      said = true;
      line.sendChat(`hi from ${results.our}`);
      line.sendData({ kind: 99 as any, value: { data: results.our } as any });
      if (role === 'member') setTimeout(() => line?.setMuted(true), 1500);
      log('sent chat, data');
    }
  }, 300);
}

async function main() {
  log('start');
  // a generated tone stands in for the mic (no OS permission needed)
  const ctx = new AudioContext();
  const osc = ctx.createOscillator();
  const dest = ctx.createMediaStreamDestination();
  osc.connect(dest);
  osc.start();
  const mic = dest.stream;
  log('mic ok');
  let asked = false;
  await start(q.get('code') ?? '', (fact) => {
    if (fact.ticket && fact.ticket.name === name && asked && !line) {
      log(`ticket from ${fact.ticket.from}: ${fact.ticket.location}`);
      line = new GaleneLine(
        `${host}/${name}`,
        results.our,
        { host, name, location: fact.ticket.location, token: fact.ticket.token },
        (loc) => window.bridge.sfuStatus(loc),
        {
          onPresent: (ships) => {
            results.present = ships;
            results.joined = ships.includes(results.our);
          },
          onPeer: (p) => {
            peers.push(p);
            log(`peer ${p.peerId}`);
          },
          onPeerGone: (s) => log(`gone ${s}`),
          onChat: (from, text) => results.chat.push(`${from}: ${text}`),
          onData: (from, d) => results.data.push(`${from}: ${JSON.stringify(d)}`),
          onAdminMuted: (s, m) => log(`adminmute ${s} ${m}`),
          onEnded: (why) => {
            results.error = `ended: ${why}`;
          },
        }
      );
      line.connect(mic, false).catch((e) => (results.error = e.message));
    } else if (fact.denied) {
      results.error = `denied: ${fact.denied.why}`;
    } else if (fact.open) {
      log(`open ${fact.open.from}/${fact.open.name} sfu=${fact.open['sfu-base']}`);
    }
  });
  if (role === 'host') {
    await poke({
      'open-room': { name, title: 'Lounge', members, admins: [host] },
    });
    log('opened room');
    await new Promise((r) => setTimeout(r, 2000));
  } else {
    await new Promise((r) => setTimeout(r, 4000));
  }
  asked = true;
  await poke({ 'join-room': { host, name } });
  log('asked for a ticket');
  watch();
}

main().catch((e) => (results.error = String(e?.message ?? e)));
