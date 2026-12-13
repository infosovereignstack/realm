import { CSSProperties, memo, useEffect, useRef } from 'react';

import { drawWalk, WALK_SCALE } from './kittyWalk';

const black: string = require('./black.png');
const calico: string = require('./calico.png');
const cream: string = require('./cream.png');

export type KittyPose =
  | 'stand'
  | 'walk'
  | 'stride'
  | 'run'
  | 'sit'
  | 'purr'
  | 'bat'
  | 'loaf'
  | 'sleep'
  | 'stretch'
  | 'alarmed'
  | 'crouch'
  | 'pounce'
  | 'held';

export type KittyCarry = null | 'note' | 'invite' | 'sticky';

export const KITTY_WIDTH = 128;
export const KITTY_HEIGHT = 104;

// Keep hex values on the wire so older Realm clients can still draw visitors.
export const COATS = [
  {
    label: 'Black',
    value: '#151515',
    sheet: black,
    fur: '#080808',
    eye: '#ffaa00',
  },
  {
    label: 'Cream',
    value: '#eadcc0',
    sheet: cream,
    fur: '#dcd8d0',
    eye: '#60baff',
  },
  {
    label: 'Calico',
    value: '#e39d43',
    sheet: calico,
    fur: '#dcd8d0',
    eye: '#79da76',
  },
];

export function coatFor(color: string) {
  switch (color.toLowerCase()) {
    case '#f7f5f0':
    case '#eadcc0':
      return COATS[1];
    case '#e0893c':
    case '#e39d43':
      return COATS[2];
    default:
      return COATS[0];
  }
}

type Context = CanvasRenderingContext2D;
const sheets = new Map<string, Promise<HTMLCanvasElement>>();

// The original drawings have white paper baked in. Key it once per coat,
// retaining the soft edges of the brush strokes on light and dark desktops.
function loadSheet(src: string) {
  const cached = sheets.get(src);
  if (cached) return cached;
  const image = new Image();
  image.src = src;
  const ready = image.decode().then(() => {
    const sheet = document.createElement('canvas');
    sheet.width = sheet.height = 1200;
    const ctx = sheet.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, 1200, 1200);
    const p = pixels.data;
    const threshold = src === black ? 184 : 41;
    for (let i = 0; i < p.length; i += 4) {
      const ink = 255 - Math.min(p[i], p[i + 1], p[i + 2]);
      if (ink >= threshold) continue;
      const alpha = ink / threshold;
      p[i + 3] *= alpha;
      if (alpha)
        for (let j = i; j < i + 3; j++) p[j] = 255 - (255 - p[j]) / alpha;
    }
    ctx.putImageData(pixels, 0, 0);
    return sheet;
  });
  sheets.set(src, ready);
  return ready;
}

function pivot(ctx: Context, x: number, y: number, angle: number) {
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.translate(-x, -y);
}

function parcel(
  ctx: Context,
  kind: KittyCarry,
  x: number,
  y: number,
  t: number
) {
  if (!kind) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.11 + 0.1 * Math.sin(t * 7));
  const sticky = kind === 'sticky';
  const invite = kind === 'invite';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 5;
  ctx.fillStyle = sticky ? '#ffdf77' : invite ? '#ffbed0' : '#fff2d4';
  ctx.strokeStyle = sticky ? '#dba449' : invite ? '#bb6576' : '#ad8966';
  const paper = new Path2D(
    sticky
      ? 'M-31 0 Q-3 -4 33 1 L31 49 L14 66 L-30 64 Z'
      : 'M-43 1 Q-18 -3 43 0 L45 54 Q20 58 -44 55 Z'
  );
  ctx.fill(paper);
  ctx.stroke(paper);
  ctx.stroke(
    new Path2D(
      sticky
        ? 'M-18 19 Q0 16 18 18 M-18 33 L6 32 M14 63 L14 49 L30 49'
        : 'M-40 5 Q-13 26 0 31 Q14 25 41 4'
    )
  );
  if (!sticky) {
    ctx.fillStyle = invite ? '#ca4161' : '#ed7854';
    ctx.fill(new Path2D('M0 43 C-29 26 -5 15 0 27 C9 13 25 28 0 43'));
  }
  ctx.restore();
}

// Coordinates are in the supplied 1200px sheets. Draw moving pieces around
// their joints, keeping each coat's painted markings attached to the limb.
function paint(
  ctx: Context,
  sheet: HTMLCanvasElement,
  coat: (typeof COATS)[number],
  pose: KittyPose,
  carry: KittyCarry,
  t: number,
  dx: number,
  dy: number,
  distance = t * 64
) {
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, KITTY_WIDTH, KITTY_HEIGHT);
  const wave = Math.sin(t * 2.5);
  const breathe = (1 - Math.cos(t * 2)) * 0.018;
  const place = (
    x: number,
    floor: number,
    scale: number,
    flip = false,
    lift = 0
  ) => {
    ctx.translate(64, 102 - lift);
    ctx.scale(flip ? -scale : scale, scale);
    ctx.translate(-x, -floor);
  };
  const part = (x: number, y: number, w: number, h: number) =>
    ctx.drawImage(sheet, x, y, w, h, x, y, w, h);
  const cut = (outline: string, draw: () => void) => {
    ctx.save();
    ctx.clip(new Path2D(outline));
    draw();
    ctx.restore();
  };
  const dot = (x: number, y: number, r: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  const eyes = (x: number, y: number, spread: number) => {
    const blink = Math.max(0, 1 - Math.abs((t % 4.3) - 3.9) * 9);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(x + side * spread, y - side * 2);
      ctx.scale(1, 1 - 0.9 * blink);
      ctx.fillStyle = coat.eye;
      ctx.beginPath();
      ctx.ellipse(0, 0, 17, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#071015';
      ctx.beginPath();
      ctx.ellipse(dx * 2, dy * 2, 9, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };
  if (pose === 'alarmed' || pose === 'held') {
    const jump =
      pose === 'held' ? 0 : 15 * Math.sin(Math.min(1, t * 2.3) * Math.PI);
    place(220, 508, 0.22, true, jump);
    pivot(ctx, 220, 300, wave * (pose === 'held' ? 0.05 : 0.015));
    part(112, 260, 211, 250);
    ctx.save();
    pivot(ctx, 275, 281, Math.sin(t * 24) * 0.04);
    part(245, 118, 102, 145);
    ctx.restore();
    if (pose === 'alarmed') part(95, 205, 20, 90);
    return;
  }
  if (pose === 'sleep' || pose === 'purr') {
    place(899, 741, 0.34, true);
    ctx.translate(0, 737);
    ctx.scale(1, 1 + breathe * 1.5);
    ctx.translate(0, -737);
    if (pose === 'purr') ctx.translate(Math.sin(t * 42) * 1.8, 0);
    part(752, 560, 290, 186);
    return;
  }
  if (pose === 'loaf' || pose === 'sit' || pose === 'crouch') {
    place(256, 811, 0.35);
    const crouch = pose === 'crouch';
    ctx.translate(crouch ? Math.sin(t * 25) * 5 : 0, 810);
    ctx.scale(1, (pose === 'sit' ? 1.16 : crouch ? 0.88 : 1) + breathe);
    ctx.translate(0, -810);
    part(135, 652, 244, 165);
    // Cover the painted eyes before blinking or looking at the pointer.
    dot(305, 732, 23, coat.fur);
    dot(345, 727, 23, coat.fur);
    eyes(325, 730, 20);
    parcel(ctx, carry, 336, 754, t);
    return;
  }
  if (pose === 'stretch' || pose === 'pounce') {
    place(600, 537, 0.255);
    const reach = pose === 'pounce' ? 1 : 0.5 - 0.5 * Math.cos(t * 3);
    ctx.translate(540, 470);
    ctx.transform(1 + 0.12 * reach, 0, -0.08 * reach, 1 - 0.06 * reach, 0, 0);
    ctx.translate(-540, -470);
    ctx.save();
    pivot(ctx, 538, 308, wave * 0.13);
    part(485, 150, 79, 158);
    ctx.restore();
    part(485, 306, 230, 235);
    return;
  }
  if (pose === 'bat') {
    place(525, 1043, 0.265, true);
    const tap = (1 - Math.cos(t * 6)) / 2;
    const body = () => part(374, 680, 336, 365);
    const paw =
      'M370 941 L450 925 L506 912 L512 956 L465 972 L430 1020 L370 1020 Z';
    cut(
      'M370 680 H710 V1045 H370 V1020 L430 1020 L465 970 L480 955 L480 921 L450 925 L370 941 Z',
      body
    );
    ctx.save();
    pivot(ctx, 488, 941, 0.34 * (1 - tap));
    cut(paw, body);
    ctx.restore();
    const x = 360 - 20 * Math.sin(t * 3);
    dot(x, 1023, 13, '#ff332841');
    dot(x, 1023, 8, '#ff3026');
    dot(x - 2, 1021, 3, '#ffb198');
    return;
  }

  if (pose === 'walk' || pose === 'stride') {
    place(945, 1146, WALK_SCALE);
    drawWalk(ctx, sheet, coat, pose, distance, () =>
      parcel(ctx, carry, 1060, 939, t)
    );
    return;
  }
  const run = pose === 'run';
  const phase = t * 16;
  const stride = run ? (1 - Math.cos(phase)) / 2 : 0;
  place(945, 1149, WALK_SCALE, false, run ? Math.sin(phase) ** 2 * 5 : 0);
  ctx.save();
  pivot(ctx, 895, 971, wave * 0.12);
  cut('M785 790 H879 L911 956 L894 996 H785 Z', () => part(785, 790, 130, 210));
  ctx.restore();
  // Rear and front pairs swing in opposition. The far paws pass behind
  // the near ones as they cross, lifting on the return stroke.
  dot(910, 1033, 30, coat.fur);
  dot(1044, 1033, 26, coat.fur);
  const leg = (x: number, dir: number, outline: string) => {
    ctx.save();
    const lift = run ? Math.max(0, dir * Math.sin(phase)) : 0;
    ctx.translate(0, -lift * 20);
    pivot(ctx, x, 1040, dir * stride * 1.05);
    cut(outline, () => part(850, 1020, 252, 135));
    ctx.restore();
  };
  leg(927, 1, 'M913 1040 H946 L974 1155 H926 L910 1093 Z');
  leg(1038, -1, 'M997 1040 H1052 L1043 1098 L1021 1155 H980 Z');
  leg(910, -1, 'M876 1029 H940 L915 1094 L897 1155 H850 Z');
  leg(1051, 1, 'M1015 1029 H1074 L1102 1155 H1060 L1036 1096 Z');
  cut('M879 790 H1110 V1048 H875 L875 990 L884 978 L897 948 L879 940 Z', () =>
    part(875, 790, 235, 258)
  );
  parcel(ctx, carry, 1060, 939, t);
}

type Props = {
  color: string;
  pose: KittyPose;
  carry?: KittyCarry;
  walkDistance?: () => number;
  style?: CSSProperties;
};
export const KittySprite = memo(
  ({ color, pose, carry = null, walkDistance, style }: Props) => {
    const ref = useRef<HTMLCanvasElement>(null);
    const coat = coatFor(color);
    useEffect(() => {
      const canvas = ref.current!;
      const ctx = canvas.getContext('2d')!;
      const actor = canvas.closest<HTMLElement>('[data-pet-actor]');
      let frame = 0;
      let stopped = false;
      loadSheet(coat.sheet)
        .then((sheet) => {
          if (stopped) return;
          const start = performance.now();
          let last = -Infinity;
          const tick = (now: number) => {
            if (pose === 'walk' || pose === 'stride' || now - last >= 32) {
              last = now;
              paint(
                ctx,
                sheet,
                coat,
                pose,
                carry,
                (now - start) / 1000,
                Number(actor?.style.getPropertyValue('--px')) || 0,
                Number(actor?.style.getPropertyValue('--py')) || 0,
                walkDistance?.()
              );
            }
            frame = requestAnimationFrame(tick);
          };
          tick(start);
        })
        .catch((error) => {
          sheets.delete(coat.sheet);
          console.error('Could not load Realm Pet artwork', error);
        });
      return () => {
        stopped = true;
        cancelAnimationFrame(frame);
      };
    }, [coat, pose, carry, walkDistance]);
    // Leave the desktop clickable above a resting cat.
    const resting = ['loaf', 'sit', 'sleep', 'purr', 'crouch'].includes(pose);
    return (
      <canvas
        ref={ref}
        width={KITTY_WIDTH * 2}
        height={KITTY_HEIGHT * 2}
        aria-label={coat.label + ' cat, ' + pose}
        style={{
          width: KITTY_WIDTH,
          height: KITTY_HEIGHT,
          clipPath: resting
            ? 'inset(32% 9% 0 round 12px)'
            : pose === 'stride'
            ? 'none'
            : 'inset(0 5% 0 round 8px)',
          ...style,
        }}
      />
    );
  }
);

export const MOUSE_WIDTH = 40;
export const MOUSE_HEIGHT = 24;

export const MOUSE_CSS = `
@keyframes m-scurry { from { transform: translateY(0); } to { transform: translateY(-1.5px); } }
@keyframes m-feet { from { d: path("M14 20 L11 23 M24 20 L27 23"); } to { d: path("M14 20 L17 23 M24 20 L21 23"); } }
.toy-mouse .m-body { animation: m-scurry .08s linear infinite alternate; }
.toy-mouse .m-feet { animation: m-feet .08s linear infinite alternate; }
`;

/** The toy mouse the kitty chases. Faces right. */
export const MouseSprite = () => (
  <svg
    className="toy-mouse"
    width={MOUSE_WIDTH}
    height={MOUSE_HEIGHT}
    viewBox="0 0 40 24"
    style={{ overflow: 'visible' }}
    strokeLinecap="round"
  >
    <path
      d="M12 16 C-2 21 3 6 -7 12 Q-11 14 -12 11"
      stroke="#dc8f90"
      strokeWidth="2.6"
      fill="none"
    />
    <g className="m-body">
      <path
        className="m-feet"
        d="M14 20 L11 23 M24 20 L27 23"
        stroke="#d47e83"
        strokeWidth="3"
      />
      <path
        d="M7 16 C7 5 21 3 30 9 Q44 17 33 20 C20 23 6 22 7 16"
        fill="#928b98"
      />
      <path
        d="M10 15 Q14 7 21 10"
        stroke="#afa7b2"
        strokeWidth="5"
        fill="none"
        opacity=".7"
      />
      <ellipse cx="23" cy="7" rx="6" ry="7" fill="#817886" />
      <path
        d="M21 8 Q22 2 25 7"
        stroke="#f4b2ae"
        strokeWidth="3.7"
        fill="none"
      />
      <ellipse cx="31" cy="13" rx="4" ry="5" fill="#ffbe4b" />
      <ellipse cx="32" cy="13" rx="2.5" ry="3.5" fill="#17131a" />
      <circle cx="38" cy="17" r="2.5" fill="#e88581" />
    </g>
  </svg>
);
