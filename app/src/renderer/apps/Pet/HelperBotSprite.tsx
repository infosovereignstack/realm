import { CSSProperties, memo, useEffect, useRef, useState } from 'react';

import { PetIPC } from 'renderer/stores/ipc';

import { KITTY_HEIGHT, KITTY_WIDTH, KittyPose } from './KittySprite';

// ----------------------------------------------------------------
// Glurff's Helper Bot, as ~nolset's official Glurff has it: an NPC wearing the
// ready-made "Worker · Green" (Minifantasy RTS Humans), wandering and saying
// its line. The sheet comes from Glurff on the user's own ship (see
// PetService.glurffSheet); Realm carries no copy. Layout from Glurff's
// ui/src/world/adventure-data.js: 32 px frames; walk at y 0 (4 frames), idle
// at y 128 (16), dmg at y 256 (4); rows 0 = facing right, 1 = left.
export const HELPER_BOT_SHEET = 'rts-humans-units-worker-green';
export const HELPER_BOT_LINES = [
  'just call my orrery man. schedule with my armillary. actually bro i just use talon. it’s in glurff man. just auspex me why haven’t you alrea',
];
const FRAME = 32;
// the figure is ~10 px tall in its 32 px frame: 8x makes it about kitty-sized
const SCALE = 8;
const CLIPS = {
  walk: { y: 0, frames: 4, ms: 200 },
  run: { y: 0, frames: 4, ms: 100 },
  idle: { y: 128, frames: 16, ms: 200 },
  dmg: { y: 256, frames: 4, ms: 100 },
};

let sheet: Promise<HTMLImageElement | null> | null = null;
const loadSheet = () =>
  (sheet ??= PetIPC.glurffSheet(HELPER_BOT_SHEET)
    .then((url: string | null) => {
      if (!url) return null;
      const img = new Image();
      img.src = url;
      return img.decode().then(() => img);
    })
    .catch(() => null)
    // try again next time if Glurff wasn't there
    .then((img: HTMLImageElement | null) => {
      if (!img) sheet = null;
      return img;
    }));

/** Where the figure stands inside a frame: its feet and middle. */
const measure = (img: HTMLImageElement) => {
  const c = document.createElement('canvas');
  c.width = FRAME;
  c.height = FRAME;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.drawImage(img, 0, CLIPS.idle.y, FRAME, FRAME, 0, 0, FRAME, FRAME);
  const d = g.getImageData(0, 0, FRAME, FRAME).data;
  let x0 = FRAME, x1 = 0, y1 = 0;
  for (let y = 0; y < FRAME; y++)
    for (let x = 0; x < FRAME; x++)
      if (d[(y * FRAME + x) * 4 + 3] > 0) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
  return x1 < x0 ? { mid: FRAME / 2, feet: FRAME } : { mid: (x0 + x1 + 1) / 2, feet: y1 + 1 };
};

const GlurffBot = ({
  img,
  pose,
  facing,
  style,
}: {
  img: HTMLImageElement;
  pose: KittyPose;
  facing: 1 | -1;
  style?: CSSProperties;
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const spot = useRef(measure(img));
  const state = useRef({ pose, facing });
  state.current = { pose, facing };
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const draw = (now: number) => {
      const g = ref.current?.getContext('2d');
      if (g) {
        const { pose: p, facing: f } = state.current;
        const clip =
          p === 'run' ? CLIPS.run
          : p === 'walk' || p === 'stride' || p === 'pounce' ? CLIPS.walk
          : p === 'alarmed' ? CLIPS.dmg
          : CLIPS.idle;
        const frame = Math.floor((now - start) / clip.ms) % clip.frames;
        const row = f === -1 ? 1 : 0;
        const dx = KITTY_WIDTH / 2 - spot.current.mid * SCALE;
        const dy = KITTY_HEIGHT - spot.current.feet * SCALE;
        g.clearRect(0, 0, KITTY_WIDTH, KITTY_HEIGHT);
        g.imageSmoothingEnabled = false;
        g.drawImage(
          img,
          frame * FRAME, clip.y + row * FRAME, FRAME, FRAME,
          dx, dy, FRAME * SCALE, FRAME * SCALE
        );
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [img]);
  return (
    <canvas
      ref={ref}
      width={KITTY_WIDTH}
      height={KITTY_HEIGHT}
      style={{ display: 'block', imageRendering: 'pixelated', ...style }}
    />
  );
};

/**
 * Helper Bot: the pet ~disden-talhes gets (and anyone who names their pet
 * "Helper Bot"). Same box as the kitty so the brain and bubbles line up.
 * Eyes follow the pointer through --px/--py, set by the brain each frame.
 */
export const HELPER_BOT_CSS = `
@keyframes hb-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
@keyframes hb-step-l { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
@keyframes hb-step-r { 0%,100% { transform: translateY(-6px); } 50% { transform: translateY(0); } }
@keyframes hb-wave { 0%,100% { transform: rotate(-20deg); } 50% { transform: rotate(-60deg); } }
@keyframes hb-blink { 0%,92%,100% { transform: scaleY(1); } 96% { transform: scaleY(.1); } }
@keyframes hb-light { 0%,100% { fill: #ff5a4e; } 50% { fill: #ffe14e; } }
@keyframes hb-shake { 0%,100% { transform: translateX(0); } 25% { transform: translateX(-3px); } 75% { transform: translateX(3px); } }
.hb .hb-body { animation: hb-bob 1.4s ease-in-out infinite; transform-box: view-box; }
.hb.walking .hb-body { animation-duration: .5s; }
.hb.walking .hb-leg-l { animation: hb-step-l .5s ease-in-out infinite; }
.hb.walking .hb-leg-r { animation: hb-step-r .5s ease-in-out infinite; }
.hb.running .hb-body, .hb.running .hb-leg-l, .hb.running .hb-leg-r { animation-duration: .25s; }
.hb .hb-arm { transform-origin: 92px 60px; transform-box: view-box; transform: rotate(-20deg); }
.hb.waving .hb-arm { animation: hb-wave .4s ease-in-out infinite; }
.hb .hb-eyes { transform-origin: 64px 40px; transform-box: view-box; animation: hb-blink 4s infinite; }
.hb .hb-pupil { transform: translate(calc(var(--px, 0) * var(--f, 1) * 1.6px), calc(var(--py, 0) * 1.6px)); }
.hb .hb-light { animation: hb-light .8s steps(1) infinite; }
.hb.alarmed .hb-body { animation: hb-shake .15s linear infinite; }
`;

const WAVING: KittyPose[] = ['bat', 'purr', 'sit', 'alarmed', 'held'];

const StandInBot = memo(
  ({ pose, style }: { pose: KittyPose; style?: CSSProperties }) => {
    const walking = pose === 'walk' || pose === 'stride' || pose === 'run';
    const cls = [
      'hb',
      walking && 'walking',
      pose === 'run' && 'running',
      WAVING.includes(pose) && 'waving',
      pose === 'alarmed' && 'alarmed',
    ]
      .filter(Boolean)
      .join(' ');
    const sleeping = pose === 'sleep' || pose === 'loaf';
    return (
      <svg
        className={cls}
        width={KITTY_WIDTH}
        height={KITTY_HEIGHT}
        viewBox="0 0 128 104"
        style={{ display: 'block', overflow: 'visible', ...style }}
      >
        <ellipse cx="64" cy="101" rx="30" ry="3" fill="rgba(0,0,0,0.18)" />
        {/* legs */}
        <g className="hb-leg-l">
          <rect x="49" y="78" width="9" height="18" rx="3" fill="#8b95a3" />
          <rect x="44" y="93" width="17" height="7" rx="3" fill="#4a5361" />
        </g>
        <g className="hb-leg-r">
          <rect x="70" y="78" width="9" height="18" rx="3" fill="#8b95a3" />
          <rect x="67" y="93" width="17" height="7" rx="3" fill="#4a5361" />
        </g>
        <g className="hb-body">
          {/* antenna */}
          <line x1="64" y1="18" x2="64" y2="6" stroke="#4a5361" strokeWidth="3" />
          <circle className="hb-light" cx="64" cy="5" r="5" fill="#ff5a4e" />
          {/* head */}
          <rect x="34" y="17" width="60" height="40" rx="12" fill="#cfd6df" stroke="#4a5361" strokeWidth="3" />
          <rect x="41" y="25" width="46" height="24" rx="8" fill="#1d2633" />
          <g className="hb-eyes">
            {sleeping ? (
              <>
                <path d="M48 38 h10" stroke="#7df9ff" strokeWidth="3" strokeLinecap="round" />
                <path d="M70 38 h10" stroke="#7df9ff" strokeWidth="3" strokeLinecap="round" />
              </>
            ) : (
              <g className="hb-pupil">
                <circle cx="53" cy="37" r="5" fill="#7df9ff" />
                <circle cx="75" cy="37" r="5" fill="#7df9ff" />
              </g>
            )}
          </g>
          {/* body */}
          <rect x="40" y="56" width="48" height="26" rx="8" fill="#e8b04a" stroke="#4a5361" strokeWidth="3" />
          <text x="64" y="74" textAnchor="middle" fontSize="11" fontWeight="900" fill="#4a5361" fontFamily="sans-serif">
            HELP
          </text>
          {/* arms: the right one waves */}
          <rect x="26" y="59" width="15" height="7" rx="3.5" fill="#8b95a3" transform="rotate(25 40 62)" />
          <g className="hb-arm">
            <rect x="88" y="57" width="20" height="7" rx="3.5" fill="#8b95a3" />
            <circle cx="109" cy="60.5" r="6" fill="#cfd6df" stroke="#4a5361" strokeWidth="2" />
          </g>
        </g>
      </svg>
    );
  }
);

/** Glurff's Helper Bot when the ship has Glurff; the stand-in robot if not. */
export const HelperBotSprite = ({
  pose,
  facing = 1,
  style,
}: {
  pose: KittyPose;
  facing?: 1 | -1;
  style?: CSSProperties;
}) => {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    let live = true;
    loadSheet().then((i) => live && setImg(i));
    return () => {
      live = false;
    };
  }, []);
  return (
    <div style={{ position: 'relative', width: KITTY_WIDTH, height: KITTY_HEIGHT }}>
      {/* its name over its head, as in Glurff */}
      <div
        style={{
          position: 'absolute',
          top: img ? 4 : -14,
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '1px 6px',
          borderRadius: 4,
          background: 'rgba(20,20,28,0.72)',
          color: '#fff',
          fontSize: 10,
          fontWeight: 700,
          fontFamily: 'ui-monospace, Menlo, monospace',
          whiteSpace: 'nowrap',
          pointerEvents: 'none',
        }}
      >
        Helper Bot
      </div>
      {img ? (
        <GlurffBot img={img} pose={pose} facing={facing} style={style} />
      ) : (
        <StandInBot pose={pose} style={style} />
      )}
    </div>
  );
};
