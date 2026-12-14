import { reaction, toJS } from 'mobx';
import { observer } from 'mobx-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { TlonNote } from 'os/services/ship/notes/notes.service';
import { nativeApps } from 'renderer/apps/nativeApps';
import { tlonNotes } from 'renderer/apps/Notes/components/TlonNotebooks/tlonNotes.store';
import { roomTrayConfig } from 'renderer/apps/Rooms/config';
import { useRoomsStore } from 'renderer/apps/Rooms/store/RoomsStoreContext';
import { trayStore } from 'renderer/apps/store';
import { openChatToPath } from 'renderer/lib/useTrayControls';
import { useAppState } from 'renderer/stores/app.store';
import { NotesIPC, PetIPC } from 'renderer/stores/ipc';
import { useShipStore } from 'renderer/stores/ship.store';

import {
  KITTY_HEIGHT,
  KITTY_WIDTH,
  KittySprite,
  MOUSE_CSS,
  MOUSE_HEIGHT,
  MOUSE_WIDTH,
  MouseSprite,
} from './KittySprite';
import { HELPER_BOT_CSS, HelperBotSprite } from './HelperBotSprite';
import { chatPreview, GAMES, PetCard, petStore, PetSticky } from './pet.store';
import { Activity, PetBrain, PetHooks, PetSound, PetView } from './petBrain';

// --------------------------------------------------------------
// sounds, synthesized so nothing ships but code

let audio: AudioContext | null = null;
const ctx = () => (audio = audio ?? new AudioContext());

const noise = (a: AudioContext, seconds: number) => {
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * seconds), a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource();
  src.buffer = buf;
  return src;
};

const SOUNDS: Record<PetSound, () => void> = {
  meow: () => {
    const a = ctx();
    const t = a.currentTime;
    const osc = a.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(480, t);
    osc.frequency.linearRampToValueAtTime(760, t + 0.18);
    osc.frequency.exponentialRampToValueAtTime(430, t + 0.55);
    const f = a.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 3;
    f.frequency.setValueAtTime(1500, t);
    f.frequency.linearRampToValueAtTime(900, t + 0.5);
    const g = a.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.06);
    g.gain.setValueAtTime(0.16, t + 0.3);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.58);
    osc.connect(f).connect(g).connect(a.destination);
    osc.start(t);
    osc.stop(t + 0.6);
  },
  purr: () => {
    const a = ctx();
    const t = a.currentTime;
    const src = noise(a, 2.2);
    const lp = a.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    const g = a.createGain();
    g.gain.value = 0;
    // ~25 rumbles a second
    const lfo = a.createOscillator();
    lfo.frequency.value = 25;
    const depth = a.createGain();
    depth.gain.value = 0.11;
    lfo.connect(depth).connect(g.gain);
    const env = a.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(1, t + 0.3);
    env.gain.setValueAtTime(1, t + 1.8);
    env.gain.linearRampToValueAtTime(0, t + 2.2);
    src.connect(lp).connect(g).connect(env).connect(a.destination);
    src.start(t);
    lfo.start(t);
    src.stop(t + 2.2);
    lfo.stop(t + 2.2);
  },
  chirp: () => {
    const a = ctx();
    [0, 0.14].forEach((d) => {
      const t = a.currentTime + d;
      const osc = a.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(820, t);
      osc.frequency.exponentialRampToValueAtTime(1350, t + 0.09);
      const g = a.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.1, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(g).connect(a.destination);
      osc.start(t);
      osc.stop(t + 0.13);
    });
  },
  // Helper Bot: two quick square-wave bleeps, a little too loud
  beep: () => {
    const a = ctx();
    [0, 0.11].forEach((d, i) => {
      const t = a.currentTime + d;
      const osc = a.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(i ? 1320 : 990, t);
      const g = a.createGain();
      g.gain.setValueAtTime(0.07, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      osc.connect(g).connect(a.destination);
      osc.start(t);
      osc.stop(t + 0.1);
    });
  },
  hiss: () => {
    const a = ctx();
    const t = a.currentTime;
    const src = noise(a, 0.5);
    const hp = a.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2800;
    const g = a.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.06, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
    src.connect(hp).connect(g).connect(a.destination);
    src.start(t);
  },
};

const COMIC_ID = 'pet-comic-sans';
const setComicSans = (on: boolean) => {
  const existing = document.getElementById(COMIC_ID);
  if (!on) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const style = document.createElement('style');
  style.id = COMIC_ID;
  style.textContent = `*:not(svg):not(svg *) { font-family: "Comic Sans MS", "Comic Sans", "Chalkboard SE", "Comic Neue", cursive !important; }`;
  document.head.appendChild(style);
};

const plain = (md: string) =>
  md
    .replace(/[#*_`>]+/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim();

/** Drag with the pointer; a press that doesn't move is a click. */
const startDrag = (
  e: React.PointerEvent,
  root: HTMLElement | null,
  onMove: (x: number, y: number) => void,
  onClick?: () => void,
  onStart?: () => void
) => {
  if (e.button !== 0 || !root) return;
  e.stopPropagation();
  const o = root.getBoundingClientRect();
  const sx = e.clientX;
  const sy = e.clientY;
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
    if (!moved) onStart?.();
    moved = true;
    onMove(ev.clientX - o.left, ev.clientY - o.top);
  };
  // capture phase: Realm's own handlers stop pointerup from bubbling
  const up = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    if (!moved) onClick?.();
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
};

const DESKTOP_CSS = `
@keyframes pet-batted { 0% { transform: rotate(0); } 25% { transform: rotate(-9deg) translateX(-2px); } 55% { transform: rotate(6deg); } 100% { transform: rotate(0); } }
.pet-batted { animation: pet-batted .45s ease-in-out; }
@keyframes pet-card-in { from { opacity: 0; transform: translateY(14px) scale(.96); } to { opacity: 1; transform: none; } }
`;

const cardStyle: React.CSSProperties = {
  position: 'absolute',
  width: 280,
  pointerEvents: 'auto',
  background: 'rgba(var(--rlm-window-rgba))',
  color: 'rgba(var(--rlm-text-rgba))',
  border: '1px solid rgba(var(--rlm-border-rgba))',
  borderRadius: 12,
  boxShadow: '0 10px 30px rgba(0,0,0,0.25)',
  fontSize: 13,
  overflow: 'hidden',
  animation: 'pet-card-in .25s ease-out',
};

const buttonStyle: React.CSSProperties = {
  border: 'none',
  borderRadius: 6,
  padding: '5px 10px',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
  background: 'rgba(var(--rlm-accent-rgba))',
  color: '#fff',
};

const ghostButton: React.CSSProperties = {
  ...buttonStyle,
  background: 'rgba(var(--rlm-overlay-hover-rgba))',
  color: 'rgba(var(--rlm-text-rgba))',
};

const CardIcon = ({ kind }: { kind: PetCard['kind'] }) =>
  kind === 'invite' ? (
    <svg width="30" height="22" viewBox="0 0 30 22">
      <rect x="1" y="1" width="28" height="20" rx="3" fill="#ffd9e6" stroke="#d0678c" strokeWidth="1.4" />
      <path d="M7 15 L16 6 L19 9 L10 18 L6.5 18.5 Z" fill="#f6c21c" stroke="#9a6d10" strokeWidth=".8" />
      <circle cx="23" cy="7" r="2" fill="#d0678c" />
      <circle cx="23" cy="14" r="2" fill="#6aa7d8" />
    </svg>
  ) : (
    <svg width="30" height="22" viewBox="0 0 30 22">
      <rect x="1" y="1" width="28" height="20" rx="3" fill="#fffdf6" stroke="#8a7f6a" strokeWidth="1.4" />
      <path d="M2 3 L15 12.5 L28 3" fill="none" stroke="#8a7f6a" strokeWidth="1.4" />
    </svg>
  );

const Bubble = ({
  text,
  facing,
  above = false,
}: {
  text: string;
  facing: 1 | -1;
  /** centred over the head (Helper Bot) rather than off to one side */
  above?: boolean;
}) => (
  <div
    style={{
      position: 'absolute',
      bottom: KITTY_HEIGHT + (above ? 6 : -4),
      left: above ? '50%' : facing === 1 ? 64 : -60,
      transform: above ? 'translateX(-50%)' : undefined,
      textAlign: above ? 'center' : undefined,
      border: above ? '2px solid #4a5361' : undefined,
      maxWidth: 230,
      width: 'max-content',
      padding: '6px 10px',
      borderRadius: 12,
      background: '#fffdf6',
      color: '#2a261d',
      fontWeight: 700,
      fontSize: 13,
      boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
      pointerEvents: 'none',
    }}
  >
    {text}
  </div>
);

/** One pet on the desktop, driven by a brain. */
const PetActor = ({
  brain,
  view,
  petRef,
  root,
  color,
  name,
  helper = false,
}: {
  brain: PetBrain;
  view: PetView;
  petRef: React.RefObject<HTMLDivElement>;
  root: () => HTMLElement | null;
  color: string;
  name: string;
  helper?: boolean;
}) => (
  <div
    data-pet-actor=""
    ref={petRef}
    title={name}
    style={{
      position: 'absolute',
      left: 0,
      top: 0,
      width: KITTY_WIDTH,
      height: KITTY_HEIGHT,
      willChange: 'transform',
      cursor: view.pose === 'held' ? 'grabbing' : 'grab',
    }}
    onPointerDown={(e) =>
      startDrag(
        e,
        root(),
        (x, y) => brain.dragTo(x, y),
        () => brain.onClick(),
        () => {
          brain.pickUp();
          const up = () => {
            window.removeEventListener('pointerup', up, true);
            brain.drop();
          };
          window.addEventListener('pointerup', up, true);
        }
      )
    }
    onDoubleClick={() => brain.shoo()}
  >
    {helper ? (
      // never mirrored, so its label stays readable; the eyes still turn
      <HelperBotSprite
        pose={view.pose}
        facing={view.facing}
        style={{ pointerEvents: 'auto', ['--f' as any]: view.facing }}
      />
    ) : (
      <div
        style={{
          transform: view.facing === -1 ? 'scaleX(-1)' : undefined,
          width: '100%',
          height: '100%',
        }}
      >
        <KittySprite
          color={color}
          pose={view.pose}
          walkDistance={brain.walkDistance}
          carry={view.carry}
          style={{ pointerEvents: 'auto' }}
        />
      </div>
    )}
    {view.bubble && <Bubble text={view.bubble} facing={view.facing} above={helper} />}
  </div>
);

const initialView: PetView = {
  visible: false,
  pose: 'stand',
  facing: 1,
  carry: null,
  bubble: null,
  color: null,
  name: null,
  mouse: false,
};

const DesktopPetPresenter = () => {
  const { authStore, shellStore } = useAppState();
  const { chatStore, notesStore, settingsStore, bazaarStore } = useShipStore();
  const roomsStore = useRoomsStore();
  const rootRef = useRef<HTMLDivElement>(null);
  const petRef = useRef<HTMLDivElement>(null);
  const mouseRef = useRef<HTMLDivElement>(null);
  const visitorRef = useRef<HTMLDivElement>(null);
  const tlonCache = useRef<{ at: number; notes: TlonNote[] }>({
    at: 0,
    notes: [],
  });
  const [view, setView] = useState<PetView>(initialView);
  const [visitorView, setVisitorView] = useState<PetView>(initialView);

  const hooks: PetHooks = useMemo(
    () => ({
      bounds: () => ({
        width: rootRef.current?.clientWidth ?? window.innerWidth,
        height: rootRef.current?.clientHeight ?? window.innerHeight,
      }),
      origin: () => {
        const r = rootRef.current?.getBoundingClientRect();
        return { left: r?.left ?? 0, top: r?.top ?? 0 };
      },
      shouldHide: () => {
        if (!petStore.settings.quiet) return false;
        if (roomsStore.currentRoom) return true;
        const root = rootRef.current;
        if (!root) return false;
        const w = root.clientWidth;
        const h = root.clientHeight - 56;
        return Array.from(
          document.querySelectorAll<HTMLElement>('[id^="app-window-"]')
        ).some((el) => {
          const r = el.getBoundingClientRect();
          return r.width >= w * 0.95 && r.height >= h * 0.9;
        });
      },
      sound: (s: PetSound) => {
        if (!settingsStore.systemSoundsEnabled) return;
        try {
          SOUNDS[s]();
        } catch (e) {
          // no audio device
        }
      },
      comicSans: setComicSans,
      pickNote: async () => {
        const cache = tlonCache.current;
        if (Date.now() - cache.at > 10 * 60 * 1000) {
          cache.at = Date.now();
          try {
            const books = await NotesIPC.getTlonNotebooks();
            if (books.length) {
              const book = books[Math.floor(Math.random() * books.length)];
              cache.notes = await NotesIPC.getTlonNotes(book.flag);
            }
          } catch (e) {
            cache.notes = [];
          }
        }
        const candidates: Omit<PetSticky, 'key' | 'x' | 'y'>[] = [
          ...notesStore.personalNotes.map((n) => ({
            title: n.title || 'Untitled',
            body: '',
            noteId: n.id,
            source: 'realm' as const,
          })),
          ...cache.notes.map((n) => ({
            title: n.title || 'Untitled',
            body: plain(n.body).slice(0, 220),
            noteId: n.id,
            source: 'tlon' as const,
            flag: n.flag,
          })),
        ];
        if (!candidates.length) return null;
        return candidates[Math.floor(Math.random() * candidates.length)];
      },
    }),
    []
  );

  const brain = useMemo(() => new PetBrain('home', hooks, setView), []);
  const visitor = useMemo(
    () => new PetBrain('visitor', hooks, setVisitorView),
    []
  );

  useEffect(() => {
    petStore.setPreviewOf((path) => {
      const chat = chatStore.inbox.find((c) => c.path === path);
      return chat?.lastMessage ? chatPreview(toJS(chat.lastMessage.contents)) : null;
    });
    petStore.refresh();
    brain.start();
    // for poking at the pet from devtools
    (window as any).__realmPet = {
      perform: (kind: Activity) => brain.perform(kind),
    };
    visitor.start();
    const local = (e: { clientX: number; clientY: number }) => {
      const r = rootRef.current?.getBoundingClientRect();
      return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
    };
    let lastMove = { x: 0, y: 0, t: 0 };
    const onMove = (e: MouseEvent) => {
      const p = local(e);
      brain.pointer = p;
      visitor.pointer = p;
      // a fast swipe right past the pet startles it
      const t = performance.now();
      const dt = t - lastMove.t;
      if (dt > 0 && dt < 60) {
        const speed = Math.hypot(p.x - lastMove.x, p.y - lastMove.y) / (dt / 1000);
        if (speed > 3200 && brain.near(p.x, p.y, 120)) brain.startle();
      }
      lastMove = { ...p, t };
    };
    // a click near the pet (not on it) startles it
    const onDown = (e: PointerEvent) => {
      if (petRef.current?.contains(e.target as Node)) return;
      const p = local(e);
      if (brain.near(p.x, p.y, 100)) brain.startle();
    };
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('pointerdown', onDown, true);
    // a window opening or closing right next to the pet startles it
    let rects = new Map<string, DOMRect>();
    const snapshot = () =>
      new Map(
        Array.from(document.querySelectorAll<HTMLElement>('[id^="app-window-"]')).map(
          (el) => [el.id, el.getBoundingClientRect()] as [string, DOMRect]
        )
      );
    const stopWindows = reaction(
      () => shellStore.windows.size,
      () =>
        setTimeout(() => {
          const now = snapshot();
          const changed = [
            ...Array.from(now.entries()).filter(([id]) => !rects.has(id)),
            ...Array.from(rects.entries()).filter(([id]) => !now.has(id)),
          ].map(([, r]) => r);
          rects = now;
          const o = hooks.origin();
          const { x, y } = brain.position;
          if (
            changed.some(
              (r) =>
                x > r.left - o.left - 60 &&
                x < r.right - o.left + 60 &&
                y > r.top - o.top - 30 &&
                y - KITTY_HEIGHT < r.bottom - o.top + 30
            )
          ) {
            brain.startle();
          }
        }, 80)
    );
    rects = snapshot();
    // someone joins the room you're in
    const stopPeers = reaction(
      () => roomsStore.currentRoomPeers.slice(),
      (peers, prev) => {
        if (!petStore.active) return;
        peers
          .filter((p: string) => !prev.includes(p))
          .forEach((p: string) =>
            petStore.enqueue({
              key: `room-${p}-${Date.now()}`,
              kind: 'room',
              title: `${p} joined the room`,
            })
          );
      }
    );
    // someone is calling you
    const stopCalls = reaction(
      () =>
        Array.from(roomsStore.rooms.values())
          .filter(
            (r) => r.kind === 'call' && r.ringing && r.creator !== roomsStore.ourId
          )
          .map((r) => `${r.rid}|${r.peerShip}`),
      (ringing, prev) => {
        if (petStore.active) {
          ringing
            .filter((k) => !prev.includes(k))
            .forEach((k) => {
              const [rid, ship] = k.split('|');
              petStore.enqueue({
                key: `call-${rid}`,
                kind: 'call',
                title: `${ship} is calling`,
                body: 'Open Rooms to answer.',
                from: ship,
                rid,
              });
            });
        }
        // a call that stopped ringing takes its card away
        petStore.cards
          .filter((c) => c.kind === 'call' && !ringing.some((k) => k.startsWith(`${c.rid}|`)))
          .forEach((c) => petStore.closeCard(c.key));
      }
    );
    const stopCall = reaction(
      () => petStore.callRequest,
      () => brain.come()
    );
    // a chat card goes away once its message has been read
    const prune = setInterval(() => petStore.pruneReadCards(), 15000);
    return () => {
      brain.stop();
      visitor.stop();
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('pointerdown', onDown, true);
      stopWindows();
      stopPeers();
      stopCalls();
      stopCall();
      clearInterval(prune);
    };
  }, []);

  useEffect(() => {
    petStore.setOur(authStore.session?.serverId ?? '');
  }, [authStore.session?.serverId]);

  useEffect(() => {
    brain.attach(petRef.current, mouseRef.current);
  }, [view.visible, view.mouse]);

  useEffect(() => {
    visitor.attach(visitorRef.current);
  }, [visitorView.visible]);

  const openPetApp = () => shellStore.openWindow(nativeApps['pet'] as any);

  const openCard = (card: PetCard) => {
    if (card.kind === 'chat' && card.path) {
      openChatToPath(chatStore, trayStore.setActiveApp, card.path);
      if (card.source) PetIPC.markRead(card.source);
      petStore.closeCard(card.key);
    } else if (card.kind === 'call') {
      trayStore.setActiveApp('rooms-tray', {
        willOpen: true,
        position: roomTrayConfig.position,
        anchorOffset: roomTrayConfig.anchorOffset,
        dimensions: roomTrayConfig.dimensions,
      });
      petStore.closeCard(card.key);
    }
  };

  const playGame = (card: PetCard) => {
    const game = card.game || 'ursketch';
    const app = bazaarStore.getApp(game);
    if (app && app.installStatus === 'installed') {
      shellStore.openWindow(toJS(app) as any);
    } else if (card.from) {
      // fetch the game from the friend who invited us
      bazaarStore.installApp(card.from, game);
    }
    petStore.closeCard(card.key);
    if (card.noteId !== undefined) petStore.dismissNote(card.noteId);
  };

  const openSticky = (sticky: PetSticky) => {
    shellStore.openWindow(nativeApps['os-notes'] as any);
    if (sticky.source === 'realm') {
      tlonNotes.select(null);
      notesStore.setSelectedNoteId({ id: sticky.noteId });
    } else {
      const note = tlonCache.current.notes.find((n) => n.id === sticky.noteId);
      notesStore.setSelectedNoteId({ id: null });
      if (note) tlonNotes.select(note);
    }
  };

  const gameInstalled = (game?: string) =>
    bazaarStore.getApp(game || 'ursketch')?.installStatus === 'installed';

  return (
    <div
      ref={rootRef}
      id="desktop-pet"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 14,
        pointerEvents: 'none',
        overflow: 'hidden',
      }}
    >
      <style>{MOUSE_CSS + DESKTOP_CSS + HELPER_BOT_CSS}</style>
      {petStore.stickies.map((s) => (
        <div
          key={s.key}
          style={{
            position: 'absolute',
            left: s.x,
            top: s.y,
            width: 180,
            minHeight: 120,
            padding: '10px 12px',
            background: '#ffe97a',
            color: '#3d3410',
            borderRadius: 3,
            boxShadow: '0 8px 20px rgba(0,0,0,0.22)',
            transform: 'rotate(-2deg)',
            pointerEvents: 'auto',
            cursor: 'pointer',
            fontSize: 12,
          }}
          onPointerDown={(e) =>
            startDrag(
              e,
              rootRef.current,
              (x, y) => petStore.moveSticky(s.key, x - 90, y - 20),
              () => openSticky(s)
            )
          }
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
            <b style={{ flex: 1, fontSize: 13 }}>{s.title}</b>
            <span
              style={{ cursor: 'pointer', opacity: 0.6 }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => petStore.closeSticky(s.key)}
            >
              ×
            </span>
          </div>
          {s.body && (
            <div style={{ marginTop: 6, lineHeight: 1.35, whiteSpace: 'pre-wrap' }}>
              {s.body}
            </div>
          )}
          <div style={{ marginTop: 8, fontSize: 10, opacity: 0.6 }}>
            From your Notes. Click to open.
          </div>
        </div>
      ))}
      {petStore.cards.map((c) => (
        <div
          key={c.key}
          className="pet-card"
          data-kind={c.kind}
          style={{ ...cardStyle, left: c.x, top: c.y }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 10px',
              background: 'rgba(var(--rlm-overlay-hover-rgba))',
              cursor: 'grab',
            }}
            onPointerDown={(e) =>
              startDrag(e, rootRef.current, (x, y) =>
                petStore.moveCard(c.key, x - 140, y - 14)
              )
            }
          >
            <CardIcon kind={c.kind} />
            <b style={{ flex: 1 }}>{c.title}</b>
            <span
              style={{ cursor: 'pointer', opacity: 0.6, fontSize: 16 }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => petStore.closeCard(c.key)}
            >
              ×
            </span>
          </div>
          {c.body && (
            <div
              style={{
                padding: '10px 12px',
                lineHeight: 1.4,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {c.body}
            </div>
          )}
          {c.pet && (
            <div style={{ padding: '0 12px 6px', fontSize: 11, opacity: 0.55 }}>
              Brought by {c.from}'s {c.pet.name || 'pet'}
            </div>
          )}
          <div
            style={{
              display: 'flex',
              gap: 6,
              padding: '4px 12px 10px',
              justifyContent: 'flex-end',
            }}
          >
            {c.kind === 'note' && (
              <>
                <button
                  style={ghostButton}
                  onClick={() => petStore.dismissNote(c.noteId as number)}
                >
                  Delete
                </button>
                <button
                  style={buttonStyle}
                  onClick={() => {
                    petStore.setReplyTo(c.from ?? '');
                    petStore.closeCard(c.key);
                    openPetApp();
                  }}
                >
                  Reply
                </button>
              </>
            )}
            {c.kind === 'invite' && (
              <>
                <button
                  style={ghostButton}
                  onClick={() => petStore.dismissNote(c.noteId as number)}
                >
                  Not now
                </button>
                <button style={buttonStyle} onClick={() => playGame(c)}>
                  {gameInstalled(c.game)
                    ? `Play ${GAMES[c.game || 'ursketch'] ?? c.game}`
                    : `Get ${GAMES[c.game || 'ursketch'] ?? c.game}`}
                </button>
              </>
            )}
            {c.kind === 'chat' && (
              <button style={buttonStyle} onClick={() => openCard(c)}>
                Open chat
              </button>
            )}
            {c.kind === 'call' && (
              <button style={buttonStyle} onClick={() => openCard(c)}>
                Open Rooms
              </button>
            )}
          </div>
        </div>
      ))}
      {view.mouse && (
        <div
          ref={mouseRef}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: MOUSE_WIDTH,
            height: MOUSE_HEIGHT,
            willChange: 'transform',
            pointerEvents: 'none',
          }}
        >
          <MouseSprite />
        </div>
      )}
      {visitorView.visible && (
        <PetActor
          brain={visitor}
          view={visitorView}
          petRef={visitorRef}
          root={() => rootRef.current}
          color={visitorView.color ?? '#151515'}
          name={visitorView.name ?? 'A visiting pet'}
        />
      )}
      {view.visible && (
        <PetActor
          brain={brain}
          view={view}
          petRef={petRef}
          root={() => rootRef.current}
          color={petStore.settings.color}
          name={petStore.settings.name}
          helper={petStore.helperBot}
        />
      )}
    </div>
  );
};

export const DesktopPet = observer(DesktopPetPresenter);
