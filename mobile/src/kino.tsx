/**
 * Kino (watch a video together) is an app on the ship, the %kino desk from
 * Realm's distribution moon. This is what Realm does for it: hears
 * invitations and pals' Kinos while it's closed, opens it, and gets it.
 * Its signals keep the names of Realm's old Theater, which it grew from.
 */
import { useEffect, useRef, useState } from 'react';

import { Icon } from './components';
import { getOur } from './data';
import { Ship, poke, scry, watch } from './ship';
import { type ShipApp, loadApps } from './shipApps';
import { Bar, useBack } from './grub/ui';
import tile from './kino-tile.jpg';

export const KINO_DESK = 'kino';
const KINO_SOURCE = '~dister-dozzod-sarhut';
const LINE = 'realm-theater';
const INVITE = 'theater/invite/';
const WHO = 'theater/who/';
const MINE = 'theater/mine/';
const INVITE_SDP = 'realm-theater:';

export const KINO_TILE = {
  title: 'Kino',
  color: '#1a1a1a',
  blurb: 'Watch a video together',
  image: tile,
};

/** Something for the user, and what Kino should do when it's tapped (its address). */
export type KinoNote = { title: string; body: string; go: Record<string, string> };

const sig = (s: string) => (s.startsWith('~') ? s : `~${s}`);
let started = false;
/** [say] hears of invitations and of pals who open a Kino. */
export async function listenForKino(say: (n: KinoNote) => void) {
  if (started) return;
  const v = await scry<{ wire?: number }>('trunk', '/version');
  if (typeof v?.wire !== 'number' || v.wire < 8 || started) return;
  started = true;
  watch('trunk', '/calls', (ev: any) => {
    const offer = ev?.recv?.sig?.offer;
    if (offer?.id === asked) asked = '';
    if (typeof offer?.id === 'string' && offer.id.startsWith(INVITE)) {
      const from = sig(String(ev.recv.from));
      if (!String(offer.sdp).startsWith(INVITE_SDP)) return;
      let title = '';
      try {
        title = String(JSON.parse(offer.sdp.slice(INVITE_SDP.length)).title ?? '').slice(0, 80);
      } catch {
        return;
      }
      // the host is told it arrived
      const seen = { id: `theater/seen/${offer.id.slice(INVITE.length)}`, sdp: '', fpr: '' };
      poke('trunk', 'trunk-action', { send: { ship: from, sig: { offer: seen } } }).catch(() => undefined);
      say({ title: `${from} invites you to Kino`, body: title || 'Watch together', go: { invite: from, title } });
    } else if (ev?.open?.name === LINE) {
      const from = sig(String(ev.open.from));
      if (from === getOur()) return;
      say({ title: `${from} opened a Kino`, body: ev.open.title || 'Watch together', go: {} });
    }
  });
  checkOurs().catch(() => undefined);
}

/** the question out: is one of our devices hosting? */
let asked = '';
/**
 * Our Kino is still listed from before Realm started. If none of our devices
 * says it's hosting, it ended without closing (a crash, say): take it down.
 */
async function checkOurs() {
  const hosted = await scry<any[]>('trunk', '/rooms');
  if (!Array.isArray(hosted) || !hosted.some((l) => l?.name === LINE)) return;
  const n = Math.random().toString(16).slice(2);
  asked = `${MINE}${n}`;
  const who = { id: `${WHO}${n}`, sdp: '', fpr: '' };
  await poke('trunk', 'trunk-action', { send: { ship: getOur(), sig: { offer: who } } });
  setTimeout(() => {
    if (asked === `${MINE}${n}`)
      poke('trunk', 'trunk-action', { 'close-room': { name: LINE } }).catch(() => undefined);
  }, 5000);
}

/** Kino as installed on the ship, or null. */
export async function findKino(): Promise<ShipApp | null> {
  const s = await Ship.session();
  return (await loadApps(s.url ?? '')).find((a) => a.desk === KINO_DESK) ?? null;
}

/** Kino's address for [go], in the colours Realm has. */
export const kinoAt = (app: ShipApp, go: Record<string, string>): ShipApp => ({
  ...app,
  path: `${app.path}#${new URLSearchParams({
    theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
    ...go,
  })}`,
});

/** Not on the ship yet: one button gets it, and it opens when it's there. */
export function GetKino({ onBack, onReady }: { onBack: () => void; onReady: (app: ShipApp) => void }) {
  const [state, setState] = useState<'' | 'getting' | 'slow' | 'failed'>('');
  const live = useRef(true);
  useBack(true, onBack);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const get = async () => {
    setState('getting');
    try {
      await poke('hood', 'kiln-install', { ship: KINO_SOURCE, desk: KINO_DESK, local: KINO_DESK });
    } catch {
      return setState('failed');
    }
    const from = Date.now();
    while (live.current) {
      const app = await findKino().catch(() => null);
      if (!live.current) return;
      if (app) return onReady(app);
      if (Date.now() - from > 60_000) setState('slow');
      await new Promise((r) => setTimeout(r, 3000));
    }
  };
  return (
    <div className="screen window">
      <Bar title="Kino" onBack={onBack} />
      <div className="empty get-kino">
        <img src={KINO_TILE.image} alt="" />
        <b>Watch a video together</b>
        <p>
          Host a video and your friends watch along, with voice and chat. Kino runs on your own ship and
          comes from {KINO_SOURCE}.
        </p>
        {state === 'failed' && <p>Your ship couldn’t start the install. Try again in a moment.</p>}
        {state === 'slow' && <p>Still installing. It opens here when it’s ready.</p>}
        <button className="btn" disabled={state === 'getting' || state === 'slow'} onClick={get}>
          {state === 'getting' || state === 'slow' ? 'Installing…' : 'Get Kino'}
        </button>
      </div>
    </div>
  );
}

/** Its row in Apps while it isn't installed. */
export function GetKinoRow({ onClick }: { onClick: () => void }) {
  return (
    <button className="row" onClick={onClick}>
      <span className="app-glyph realm" style={{ width: 40, height: 40, borderRadius: 10, background: KINO_TILE.color, flex: 'none' }}>
        <img src={KINO_TILE.image} alt="" />
      </span>
      <span className="row-main">
        <span className="row-title" style={{ display: 'block' }}>{KINO_TILE.title}</span>
        <span className="row-sub" style={{ display: 'block' }}>{KINO_TILE.blurb}</span>
      </span>
      <Icon name="plus" size={20} />
    </button>
  );
}
