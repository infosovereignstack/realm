import { reaction } from 'mobx';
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
import { NotesIPC } from 'renderer/stores/ipc';
import { useShipStore } from 'renderer/stores/ship.store';

import { GooseCard, gooseStore, GooseSticky } from './goose.store';
import { GooseBrain, GooseView } from './gooseBrain';
import {
  BEAK,
  GOOSE_CSS,
  GOOSE_HEIGHT,
  GOOSE_WIDTH,
  GooseSprite,
} from './GooseSprite';

let audio: AudioContext | null = null;

/** A short synthesized honk. */
const playHonk = () => {
  try {
    audio = audio ?? new AudioContext();
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(540, t);
    osc.frequency.exponentialRampToValueAtTime(340, t + 0.24);
    const filter = audio.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 950;
    filter.Q.value = 2.2;
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.16, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    osc.connect(filter).connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.32);
  } catch (e) {
    // no audio device
  }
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

const cardStyle: React.CSSProperties = {
  position: 'absolute',
  width: 260,
  pointerEvents: 'auto',
  background: 'rgba(var(--rlm-window-rgba))',
  color: 'rgba(var(--rlm-text-rgba))',
  border: '1px solid rgba(var(--rlm-border-rgba))',
  borderRadius: 12,
  boxShadow: '0 10px 30px rgba(0,0,0,0.25)',
  fontSize: 13,
  overflow: 'hidden',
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

const Envelope = () => (
  <svg width="34" height="24" viewBox="0 0 34 24">
    <rect x="1" y="1" width="32" height="22" rx="3" fill="#fffdf6" stroke="#8a7f6a" strokeWidth="1.5" />
    <path d="M2 3 L17 14 L32 3" fill="none" stroke="#8a7f6a" strokeWidth="1.5" />
  </svg>
);

const MiniSticky = () => (
  <svg width="30" height="28" viewBox="0 0 30 28">
    <rect x="1" y="1" width="28" height="26" rx="2" fill="#ffe97a" stroke="#c9a92f" strokeWidth="1.2" />
    <path d="M6 9 H24 M6 14 H22 M6 19 H18" stroke="#b39424" strokeWidth="1.4" />
  </svg>
);

const DesktopGoosePresenter = () => {
  const { authStore, shellStore } = useAppState();
  const { chatStore, notesStore, settingsStore } = useShipStore();
  const roomsStore = useRoomsStore();
  const rootRef = useRef<HTMLDivElement>(null);
  const gooseRef = useRef<HTMLDivElement>(null);
  const tlonCache = useRef<{ at: number; notes: TlonNote[] }>({
    at: 0,
    notes: [],
  });
  const [view, setView] = useState<GooseView>({
    visible: false,
    pose: 'stand',
    facing: 1,
    carry: null,
    bubble: null,
  });

  const brain = useMemo(
    () =>
      new GooseBrain(
        {
          bounds: () => ({
            width: rootRef.current?.clientWidth ?? window.innerWidth,
            height: rootRef.current?.clientHeight ?? window.innerHeight,
          }),
          origin: () => {
            const r = rootRef.current?.getBoundingClientRect();
            return { left: r?.left ?? 0, top: r?.top ?? 0 };
          },
          shouldHide: () => {
            if (!gooseStore.settings.quiet) return false;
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
          playHonk: () => {
            if (settingsStore.systemSoundsEnabled) playHonk();
          },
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
            const candidates: Omit<GooseSticky, 'key' | 'x' | 'y'>[] = [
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
        },
        setView
      ),
    []
  );

  useEffect(() => {
    gooseStore.setChatVisible(
      (path) =>
        trayStore.activeApp === 'messages-tray' &&
        chatStore.isChatSelected(path)
    );
    gooseStore.refresh();
    brain.start();
    const onMove = (e: MouseEvent) => {
      const r = rootRef.current?.getBoundingClientRect();
      brain.pointer = { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
    };
    window.addEventListener('mousemove', onMove, true);
    // someone joins the room you're in
    const stopPeers = reaction(
      () => roomsStore.currentRoomPeers.slice(),
      (peers, prev) => {
        if (!gooseStore.active) return;
        peers
          .filter((p: string) => !prev.includes(p))
          .forEach((p: string) =>
            gooseStore.enqueue({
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
        if (!gooseStore.active) return;
        ringing
          .filter((k) => !prev.includes(k))
          .forEach((k) => {
            const [rid, ship] = k.split('|');
            gooseStore.enqueue({
              key: `call-${rid}`,
              kind: 'call',
              title: `${ship} is calling`,
              body: 'Open Rooms to answer.',
              from: ship,
              rid,
            });
          });
        // a call that stopped ringing takes its card away
        gooseStore.cards
          .filter((c) => c.kind === 'call' && !ringing.some((k) => k.startsWith(`${c.rid}|`)))
          .forEach((c) => gooseStore.closeCard(c.key));
      }
    );
    const stopHonk = reaction(
      () => gooseStore.honkRequest,
      () => brain.honkNow()
    );
    return () => {
      brain.stop();
      window.removeEventListener('mousemove', onMove, true);
      stopPeers();
      stopCalls();
      stopHonk();
    };
  }, []);

  useEffect(() => {
    gooseStore.setOur(authStore.session?.serverId ?? '');
  }, [authStore.session?.serverId]);

  useEffect(() => {
    brain.attach(gooseRef.current);
  }, [view.visible]);

  const openGoose = () => shellStore.openWindow(nativeApps['goose'] as any);

  const openCard = (card: GooseCard) => {
    if (card.kind === 'chat' && card.path) {
      openChatToPath(chatStore, trayStore.setActiveApp, card.path);
      gooseStore.closeCard(card.key);
    } else if (card.kind === 'call') {
      trayStore.setActiveApp('rooms-tray', {
        willOpen: true,
        position: roomTrayConfig.position,
        anchorOffset: roomTrayConfig.anchorOffset,
        dimensions: roomTrayConfig.dimensions,
      });
      gooseStore.closeCard(card.key);
    }
  };

  const openSticky = (sticky: GooseSticky) => {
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

  const color = gooseStore.settings.color;
  const flip = view.facing === -1 ? 'scaleX(-1)' : undefined;

  return (
    <div
      ref={rootRef}
      id="desktop-goose"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 14,
        pointerEvents: 'none',
        overflow: 'hidden',
      }}
    >
      <style>{GOOSE_CSS}</style>
      {gooseStore.stickies.map((s) => (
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
              (x, y) => gooseStore.moveSticky(s.key, x - 90, y - 20),
              () => openSticky(s)
            )
          }
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
            <b style={{ flex: 1, fontSize: 13 }}>{s.title}</b>
            <span
              style={{ cursor: 'pointer', opacity: 0.6 }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => gooseStore.closeSticky(s.key)}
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
      {gooseStore.cards.map((c) => (
        <div key={c.key} style={{ ...cardStyle, left: c.x, top: c.y }}>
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
                gooseStore.moveCard(c.key, x - 130, y - 14)
              )
            }
          >
            <Envelope />
            <b style={{ flex: 1 }}>{c.title}</b>
            <span
              style={{ cursor: 'pointer', opacity: 0.6, fontSize: 16 }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => gooseStore.closeCard(c.key)}
            >
              ×
            </span>
          </div>
          {c.body && (
            <div style={{ padding: '10px 12px', lineHeight: 1.4, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {c.body}
            </div>
          )}
          <div style={{ display: 'flex', gap: 6, padding: '0 12px 10px', justifyContent: 'flex-end' }}>
            {c.kind === 'note' && (
              <>
                <button
                  style={ghostButton}
                  onClick={() => gooseStore.dismissNote(c.noteId as number)}
                >
                  Delete
                </button>
                <button
                  style={buttonStyle}
                  onClick={() => {
                    gooseStore.setReplyTo(c.from ?? '');
                    gooseStore.closeCard(c.key);
                    openGoose();
                  }}
                >
                  Reply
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
      {view.visible && (
        <div
          ref={gooseRef}
          title={gooseStore.settings.name}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: GOOSE_WIDTH,
            height: GOOSE_HEIGHT,
            willChange: 'transform',
            cursor: view.pose === 'held' ? 'grabbing' : 'grab',
          }}
          onPointerDown={(e) =>
            startDrag(
              e,
              rootRef.current,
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
          <div style={{ transform: flip, width: '100%', height: '100%' }}>
            <GooseSprite
              color={color}
              pose={view.pose}
              style={{ pointerEvents: 'visiblePainted' }}
            />
            {view.carry && (
              <div
                style={{
                  position: 'absolute',
                  left: BEAK.x - 10,
                  top: BEAK.y - 4,
                  pointerEvents: 'none',
                }}
              >
                {view.carry === 'card' ? <Envelope /> : <MiniSticky />}
              </div>
            )}
          </div>
          {view.bubble && (
            <div
              style={{
                position: 'absolute',
                bottom: GOOSE_HEIGHT - 6,
                left: view.facing === 1 ? 70 : -40,
                maxWidth: 220,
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
              {view.bubble}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const DesktopGoose = observer(DesktopGoosePresenter);
