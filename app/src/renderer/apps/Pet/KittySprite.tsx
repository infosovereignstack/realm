/**
 * Little Kitty, the first Realm Pet.
 *
 * A part-based SVG: body, tail and four legs are paths whose shapes come
 * from the pose table below and morph into each other with CSS `d`
 * transitions; the head is a group that moves as a whole. Walking and
 * running legs are keyframed gaits. Every path in one part keeps the same
 * commands in every pose, so any pose can morph into any other.
 *
 * The cat faces right; the desktop mirrors it to face left. Paws stand on
 * y = 124 in a 160 x 130 box.
 */
import { CSSProperties, memo } from 'react';

export type KittyPose =
  | 'stand'
  | 'walk'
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
/** Where the mouth is, in sprite pixels (for things the kitty carries). */
export const MOUTH = { x: 118 * 0.8, y: 74 * 0.8 };

type Shape = {
  body: string;
  tail: string;
  /** back near, back far, front near, front far: hip, knee, paw */
  bn: string;
  bf: string;
  fn: string;
  ff: string;
  /** head offset and tilt from where it sits when standing */
  head: [number, number, number];
  tailWidth?: number;
  shadow?: number;
};

const TUCKED = {
  bn: 'M58 112 L60 116 L62 119',
  bf: 'M64 112 L66 116 L68 119',
  fn: 'M98 114 L101 118 L104 121',
  ff: 'M94 114 L97 118 L100 121',
};

const STAND: Shape = {
  body: 'M40 84 C40 70 58 68 76 68 C96 68 112 70 112 84 C112 96 96 100 76 100 C56 100 40 98 40 84 Z',
  tail: 'M42 80 C24 72 24 40 30 26 C33 18 40 16 41 23',
  bn: 'M50 92 L49 108 L50 124',
  bf: 'M58 92 L60 108 L60 124',
  fn: 'M102 92 L103 108 L102 124',
  ff: 'M94 92 L94 108 L93 124',
  head: [0, 0, 0],
};

const SIT: Shape = {
  body: 'M56 112 C52 96 66 76 86 72 C100 70 106 84 106 98 C106 116 98 122 82 122 C68 122 58 120 56 112 Z',
  tail: 'M60 118 C52 126 72 128 92 126 C102 125 110 124 114 119',
  bn: 'M68 110 L78 118 L90 124',
  bf: 'M64 112 L72 120 L82 124',
  fn: 'M105 92 L107 108 L108 124',
  ff: 'M99 94 L100 109 L101 124',
  head: [-15, -4, 0],
  shadow: 0.85,
};

const RUN: Shape = {
  body: 'M34 82 C34 72 56 68 78 68 C100 68 118 72 118 82 C118 94 100 96 78 96 C56 96 34 94 34 82 Z',
  tail: 'M36 80 C22 78 12 74 6 66 C3 62 5 57 10 59',
  bn: 'M46 90 L44 106 L42 124',
  bf: 'M54 90 L54 106 L52 124',
  fn: 'M106 90 L108 106 L110 124',
  ff: 'M98 90 L100 106 L102 124',
  head: [6, 4, 0],
  shadow: 1.1,
};

const POSES: Record<KittyPose, Shape> = {
  stand: STAND,
  walk: STAND,
  run: RUN,
  sit: SIT,
  purr: SIT,
  bat: { ...SIT, fn: 'M105 92 L114 85 L124 78', head: [-13, -4, -8] },
  loaf: {
    body: 'M42 108 C42 88 58 82 78 82 C98 82 112 90 112 108 C112 121 100 124 78 124 C56 124 42 121 42 108 Z',
    tail: 'M46 118 C52 127 76 127 96 125 C103 124 108 122 110 118',
    ...TUCKED,
    head: [-6, 18, 0],
    shadow: 0.95,
  },
  sleep: {
    body: 'M46 106 C46 86 62 80 80 80 C100 80 114 90 114 106 C114 121 98 124 80 124 C62 124 46 121 46 106 Z',
    tail: 'M48 114 C54 128 90 130 108 123 C116 120 120 114 116 108',
    ...TUCKED,
    head: [-14, 30, 14],
    shadow: 0.9,
  },
  // the play bow from the drawing: rear up, chest and chin down, tail high
  stretch: {
    body: 'M38 70 C38 58 54 56 70 64 C88 74 106 86 112 98 C116 108 102 110 92 104 C72 94 46 90 38 70 Z',
    tail: 'M42 64 C30 48 30 22 36 12 C40 6 48 6 48 14',
    bn: 'M46 80 L44 102 L46 124',
    bf: 'M54 80 L56 102 L56 124',
    fn: 'M104 102 L118 120 L136 124',
    ff: 'M98 104 L110 121 L128 124',
    head: [4, 36, -6],
    shadow: 1.15,
  },
  // arched back, on tiptoe, tail puffed straight up
  alarmed: {
    body: 'M42 92 C40 66 58 48 76 48 C94 48 112 66 110 92 C108 98 96 94 76 94 C56 94 44 98 42 92 Z',
    tail: 'M46 76 C36 62 36 42 38 28 C39 22 40 18 42 14',
    bn: 'M50 90 L47 107 L45 124',
    bf: 'M58 92 L58 108 L57 124',
    fn: 'M104 90 L107 107 L109 124',
    ff: 'M96 92 L98 108 L99 124',
    head: [2, 2, 0],
    tailWidth: 13,
  },
  // low and still before a pounce
  crouch: {
    body: 'M40 102 C40 92 56 88 76 90 C96 92 114 98 114 110 C114 119 98 121 76 119 C56 117 40 112 40 102 Z',
    tail: 'M42 100 C30 102 18 106 10 102 C6 100 4 96 8 94',
    bn: 'M50 108 L60 116 L52 124',
    bf: 'M56 110 L66 118 L60 124',
    fn: 'M104 112 L98 118 L110 124',
    ff: 'M98 113 L92 119 L104 124',
    head: [6, 34, 0],
    shadow: 1.1,
  },
  pounce: {
    body: 'M30 80 C30 70 54 64 78 64 C102 64 122 68 122 78 C122 90 102 92 78 92 C54 92 30 90 30 80 Z',
    tail: 'M32 78 C18 76 8 72 2 70 C-1 69 -1 65 3 64',
    bn: 'M42 86 L30 92 L18 96',
    bf: 'M48 88 L38 96 L26 100',
    fn: 'M108 86 L120 82 L132 78',
    ff: 'M102 88 L114 86 L126 84',
    head: [8, 2, 0],
    shadow: 0.7,
  },
  // dangling from your pointer
  held: {
    body: 'M66 58 C58 74 60 94 70 104 C78 112 90 108 92 98 C96 82 90 62 82 54 C78 50 70 50 66 58 Z',
    tail: 'M72 102 C68 112 68 118 72 124 C74 128 78 128 78 124',
    bn: 'M70 100 L68 112 L68 122',
    bf: 'M80 104 L80 115 L80 124',
    fn: 'M86 72 L90 84 L90 94',
    ff: 'M80 74 L83 86 L83 96',
    head: [-40, -28, 0],
    shadow: 0,
  },
};

const HEAD_X = 118;
const HEAD_Y = 62;

/** A leg's keyframes for a gait: paw planted ahead, planted behind, lifted. */
const gait = (
  name: string,
  hip: [number, number],
  stride: number,
  lift: number,
  knee: number
) => {
  const [hx, hy] = hip;
  const planted = (fx: number) =>
    `path("M${hx} ${hy} L${(hx + fx) / 2 + knee} 108 L${fx} 124")`;
  const lifted = `path("M${hx} ${hy} L${hx + knee * 2} ${108 - lift} L${
    hx + stride * 0.3
  } ${124 - lift * 1.6}")`;
  return `@keyframes ${name} {
  0%, 100% { d: ${planted(hx + stride)}; }
  55% { d: ${planted(hx - stride)}; }
  78% { d: ${lifted}; }
}`;
};

const shapeCss = (pose: KittyPose, s: Shape) => {
  const p = `.kitty-${pose}`;
  const [tx, ty, rot] = s.head;
  return `${p} .k-body { d: path("${s.body}"); }
${p} .k-tail { d: path("${s.tail}"); stroke-width: ${s.tailWidth ?? 7}px; }
${p} .k-bn { d: path("${s.bn}"); }
${p} .k-bf { d: path("${s.bf}"); }
${p} .k-fn { d: path("${s.fn}"); }
${p} .k-ff { d: path("${s.ff}"); }
${p} .k-head { transform: translate(${tx}px, ${ty}px) rotate(${rot}deg); }
${p} .k-shadow { transform: scaleX(${s.shadow ?? 1}); opacity: ${
    s.shadow === 0 ? 0 : 1
  }; }`;
};

export const KITTY_CSS = `
.kitty .k-shape { transition: d .38s cubic-bezier(.4,.1,.3,1), stroke-width .3s; }
.kitty .k-head { transform-box: view-box; transform-origin: ${HEAD_X}px ${HEAD_Y}px;
  transition: transform .38s cubic-bezier(.4,.1,.3,1); }
.kitty .k-shadow { transform-box: view-box; transform-origin: 78px 124px; transition: transform .38s, opacity .2s; }
.kitty .k-ear { transform-box: view-box; transition: transform .2s; }
.kitty .k-ear-l { transform-origin: 108px 50px; }
.kitty .k-ear-r { transform-origin: 128px 50px; }
.kitty .k-lid { transform-box: view-box; transform-origin: ${HEAD_X}px ${HEAD_Y}px; transition: transform .25s; }
.kitty .k-eyes-open { transform-box: view-box; transform-origin: ${HEAD_X}px ${HEAD_Y}px;
  animation: k-blink 5.3s infinite; transition: opacity .15s; }
.kitty .k-look { transform: translate(calc(var(--px, 0) * 1px), calc(var(--py, 0) * 1px)); }
.kitty .k-pupil { transform-box: fill-box; transform-origin: center; transition: transform .2s; }
.kitty .k-eyes-shut, .kitty .k-eyes-happy, .kitty .k-zzz, .kitty .k-purrs { opacity: 0; transition: opacity .2s; }
.kitty .k-all { transform-box: view-box; transform-origin: 78px 124px; }
@keyframes k-blink { 0%, 93%, 100% { transform: scaleY(1); } 95.5% { transform: scaleY(.08); } }
@keyframes k-bob { from { transform: translateY(0); } to { transform: translateY(-1.4px); } }
@keyframes k-gallop { 0%, 100% { transform: translateY(0) rotate(0); } 50% { transform: translateY(-5px) rotate(-3deg); } }
@keyframes k-hop { 0% { transform: translateY(0); } 35% { transform: translateY(-20px); } 70% { transform: translateY(0); } 85% { transform: translateY(-3px); } 100% { transform: translateY(0); } }
@keyframes k-wiggle { from { transform: translateX(-1.4px) rotate(-.6deg); } to { transform: translateX(1.4px) rotate(.6deg); } }
@keyframes k-purr { from { transform: translate(-.35px, .2px); } to { transform: translate(.35px, -.2px); } }
@keyframes k-breathe { from { transform: scale(1, 1); } to { transform: scale(1.018, 1.035); } }
@keyframes k-z { 0% { opacity: 0; transform: translate(0, 4px); } 30% { opacity: 1; } 100% { opacity: 0; transform: translate(8px, -16px); } }
@keyframes k-purr-line { 0% { opacity: 0; transform: translateX(0); } 40% { opacity: .8; } 100% { opacity: 0; transform: translateX(6px); } }
@keyframes k-tail-stand { from { d: path("${STAND.tail}"); } to { d: path("M42 80 C22 74 18 44 22 30 C24 22 30 18 33 24"); } }
@keyframes k-tail-sit { from { d: path("${SIT.tail}"); } to { d: path("M60 118 C52 126 72 128 92 126 C102 125 110 122 113 114"); } }
@keyframes k-tail-swish { from { d: path("${POSES.crouch.tail}"); } to { d: path("M42 100 C30 98 18 96 10 100 C6 102 4 106 8 108"); } }
@keyframes k-tail-sleep { from { d: path("${POSES.sleep.tail}"); } to { d: path("M48 114 C54 128 90 130 108 123 C116 120 121 116 118 110"); } }
@keyframes k-bat { 0%, 100% { d: path("M105 92 L114 85 L124 78"); } 50% { d: path("M105 92 L117 91 L129 92"); } }
${gait('k-walk-bn', [50, 92], 7, 4, -2)}
${gait('k-walk-bf', [58, 92], 7, 4, -2)}
${gait('k-walk-fn', [102, 92], 7, 4, 2)}
${gait('k-walk-ff', [94, 92], 7, 4, 2)}
${gait('k-run-bn', [46, 90], 14, 8, -3)}
${gait('k-run-bf', [54, 90], 14, 8, -3)}
${gait('k-run-fn', [106, 90], 14, 8, 3)}
${gait('k-run-ff', [98, 90], 14, 8, 3)}
${(Object.keys(POSES) as KittyPose[]).map((k) => shapeCss(k, POSES[k])).join('\n')}
.kitty-stand .k-tail { animation: k-tail-stand 2.8s ease-in-out infinite alternate; }
.kitty-sit .k-tail, .kitty-purr .k-tail, .kitty-bat .k-tail { animation: k-tail-sit 2.2s ease-in-out infinite alternate; }
.kitty-crouch .k-tail { animation: k-tail-swish .45s ease-in-out infinite alternate; }
.kitty-sleep .k-tail { animation: k-tail-sleep 4s ease-in-out infinite alternate; }
.kitty-walk .k-bn { animation: k-walk-bn .62s linear infinite; }
.kitty-walk .k-ff { animation: k-walk-ff .62s linear infinite; }
.kitty-walk .k-bf { animation: k-walk-bf .62s linear infinite -.31s; }
.kitty-walk .k-fn { animation: k-walk-fn .62s linear infinite -.31s; }
.kitty-walk .k-all { animation: k-bob .31s ease-in-out infinite alternate; }
.kitty-run .k-bn { animation: k-run-bn .34s linear infinite; }
.kitty-run .k-bf { animation: k-run-bf .34s linear infinite -.04s; }
.kitty-run .k-fn { animation: k-run-fn .34s linear infinite -.17s; }
.kitty-run .k-ff { animation: k-run-ff .34s linear infinite -.21s; }
.kitty-run .k-all { animation: k-gallop .34s ease-in-out infinite; }
.kitty-bat .k-fn { animation: k-bat .28s ease-in-out infinite; }
.kitty-crouch .k-all { animation: k-wiggle .16s ease-in-out infinite alternate; }
.kitty-alarmed .k-all { animation: k-hop .5s ease-out 1; }
.kitty-purr .k-all { animation: k-purr .045s linear infinite alternate; }
.kitty-loaf .k-all, .kitty-sleep .k-all { animation: k-breathe 1.9s ease-in-out infinite alternate; }
.kitty-alarmed .k-ear-l { transform: rotate(-38deg); }
.kitty-alarmed .k-ear-r { transform: rotate(38deg); }
.kitty-crouch .k-ear-l { transform: rotate(-10deg); }
.kitty-crouch .k-ear-r { transform: rotate(10deg); }
.kitty-alarmed .k-lid { transform: scale(1.14); }
.kitty-alarmed .k-pupil { transform: scale(.45); }
.kitty-crouch .k-pupil, .kitty-pounce .k-pupil { transform: scale(1.12); }
.kitty-loaf .k-lid { transform: scaleY(.62); }
.kitty-sleep .k-eyes-open, .kitty-purr .k-eyes-open { opacity: 0; }
.kitty-sleep .k-eyes-shut, .kitty-purr .k-eyes-happy { opacity: 1; }
.kitty-sleep .k-zzz { opacity: 1; }
.kitty-sleep .k-zzz text { animation: k-z 3s linear infinite; transform-box: fill-box; }
.kitty-sleep .k-zzz text:nth-child(2) { animation-delay: -1s; }
.kitty-sleep .k-zzz text:nth-child(3) { animation-delay: -2s; }
.kitty-purr .k-purrs { opacity: 1; }
.kitty-purr .k-purrs path { animation: k-purr-line 1.2s ease-out infinite; transform-box: fill-box; }
.kitty-purr .k-purrs path:nth-child(2) { animation-delay: -.6s; }
`;

/** A little lighter for dark fur, a little darker for light fur. */
const shade = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  const out = rgb.map((c) =>
    Math.round(lum < 0.45 ? c + (255 - c) * 0.16 : c * 0.84)
  );
  return `rgb(${out.join(',')})`;
};

const isLight = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return (
    0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) >
    150
  );
};

const Carry = ({ carry }: { carry: KittyCarry }) => {
  if (!carry) return null;
  if (carry === 'sticky') {
    return (
      <g transform="translate(108 70) rotate(-6)">
        <rect width="20" height="18" rx="1.5" fill="#ffe97a" stroke="#c9a92f" strokeWidth=".9" />
        <path d="M4 6 H16 M4 10 H14 M4 14 H11" stroke="#b39424" strokeWidth="1" />
      </g>
    );
  }
  const invite = carry === 'invite';
  return (
    <g transform="translate(106 70) rotate(-5)">
      <rect
        width="24"
        height="16"
        rx="2"
        fill={invite ? '#ffd9e6' : '#fffdf6'}
        stroke={invite ? '#d0678c' : '#8a7f6a'}
        strokeWidth="1"
      />
      {invite ? (
        <>
          <path d="M5 11 L13 4 L15.5 6.5 L7.5 13.5 L4.5 14 Z" fill="#f6c21c" stroke="#9a6d10" strokeWidth=".6" />
          <circle cx="19" cy="5" r="1.4" fill="#d0678c" />
          <circle cx="19" cy="10" r="1.4" fill="#6aa7d8" />
        </>
      ) : (
        <path d="M1.5 2 L12 9.5 L22.5 2" fill="none" stroke="#8a7f6a" strokeWidth="1" />
      )}
    </g>
  );
};

type Props = {
  color: string;
  pose: KittyPose;
  carry?: KittyCarry;
  style?: CSSProperties;
};

const KittySpriteBase = ({ color, pose, carry = null, style }: Props) => {
  const far = shade(color);
  const light = isLight(color);
  const inner = light ? '#e7a3b6' : '#5d3b49';
  const leg = { fill: 'none', strokeWidth: 5.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg
      className={`kitty kitty-${pose}`}
      width={KITTY_WIDTH}
      height={KITTY_HEIGHT}
      viewBox="0 0 160 130"
      style={{
        overflow: 'visible',
        filter: light
          ? 'drop-shadow(0 0 0.6px rgba(0,0,0,.55))'
          : 'drop-shadow(0 0 0.8px rgba(255,255,255,.6))',
        ...style,
      }}
    >
      <ellipse className="k-shadow" cx="78" cy="125" rx="38" ry="4" fill="rgba(0,0,0,.22)" />
      <g className="k-all">
        <path className="k-shape k-tail" d={STAND.tail} stroke={color} strokeWidth={7} fill="none" strokeLinecap="round" />
        <path className="k-shape k-bf" d={STAND.bf} stroke={far} {...leg} />
        <path className="k-shape k-ff" d={STAND.ff} stroke={far} {...leg} />
        <path className="k-shape k-body" d={STAND.body} fill={color} />
        <path className="k-shape k-bn" d={STAND.bn} stroke={color} {...leg} />
        <path className="k-shape k-fn" d={STAND.fn} stroke={color} {...leg} />
        <g className="k-head">
          <g className="k-ear k-ear-l">
            <path d="M101 55 L102 37 L115 47 Z" fill={color} stroke={color} strokeWidth="3" strokeLinejoin="round" />
            <path d="M104.5 49 L105 41.5 L110.5 46.5 Z" fill={inner} />
          </g>
          <g className="k-ear k-ear-r">
            <path d="M121 47 L134 37 L135 55 Z" fill={color} stroke={color} strokeWidth="3" strokeLinejoin="round" />
            <path d="M125.5 46.5 L131 41.5 L131.5 49 Z" fill={inner} />
          </g>
          <ellipse cx={HEAD_X} cy={63} rx="20" ry="17" fill={color} />
          <g className="k-lid">
            <g className="k-eyes-open">
              {[110, 127].map((cx) => (
                <g key={cx}>
                  <circle cx={cx} cy={62} r="8" fill="#f6c21c" stroke="#b78a0c" strokeWidth=".7" />
                  <g className="k-look">
                    <g className="k-pupil">
                      <circle cx={cx} cy={62} r="6" fill="#0b0b0b" />
                      <circle cx={cx - 2.3} cy={59.5} r="1.9" fill="#fff" />
                      <circle cx={cx + 2} cy={64} r=".8" fill="#fff" opacity=".75" />
                    </g>
                  </g>
                </g>
              ))}
            </g>
          </g>
          <g className="k-eyes-shut" stroke={light ? '#3a3a3a' : '#c9c9c9'} strokeWidth="1.5" fill="none" strokeLinecap="round">
            <path d="M104 62 Q110 66.5 116 62" />
            <path d="M121 62 Q127 66.5 133 62" />
          </g>
          <g className="k-eyes-happy" stroke="#f6c21c" strokeWidth="2" fill="none" strokeLinecap="round">
            <path d="M104 64 Q110 57 116 64" />
            <path d="M121 64 Q127 57 133 64" />
          </g>
          <path d="M116 70 L121 70 L118.5 72.6 Z" fill="#e88aa6" />
          <path
            d="M118.5 72.6 Q116.8 75 114.8 74.2 M118.5 72.6 Q120.2 75 122.2 74.2"
            stroke={light ? '#6b5b5b' : '#8a8a8a'}
            strokeWidth=".8"
            fill="none"
            strokeLinecap="round"
          />
          <g stroke={light ? '#9a8f8f' : '#a9a9a9'} strokeWidth=".6" opacity=".7" strokeLinecap="round">
            <path d="M107 70 L93 67.5 M107 72 L93 73" />
            <path d="M130 70 L144 67.5 M130 72 L144 73" />
          </g>
          <Carry carry={carry} />
        </g>
        <g className="k-purrs" stroke={light ? '#7a6a6a' : '#d8d8d8'} strokeWidth="1.2" fill="none" strokeLinecap="round">
          <path d="M112 92 q3 -3 0 -6" />
          <path d="M116 98 q3 -3 0 -6" />
        </g>
      </g>
      <g className="k-zzz" fill="#fff" stroke="rgba(0,0,0,.55)" strokeWidth="2.4" style={{ paintOrder: 'stroke', fontWeight: 800, fontFamily: 'system-ui, sans-serif' }}>
        <text x="112" y="78" fontSize="11">z</text>
        <text x="122" y="70" fontSize="13">z</text>
        <text x="132" y="62" fontSize="15">Z</text>
      </g>
    </svg>
  );
};

export const KittySprite = memo(KittySpriteBase);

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
  <svg className="toy-mouse" width={MOUSE_WIDTH} height={MOUSE_HEIGHT} viewBox="0 0 40 24" style={{ overflow: 'visible' }}>
    <path d="M9 16 C4 16 2 12 -4 14 C-8 15 -9 18 -12 17" stroke="#c58f9a" strokeWidth="1.2" fill="none" strokeLinecap="round" />
    <g className="m-body">
      <path className="m-feet" d="M14 20 L11 23 M24 20 L27 23" stroke="#c58f9a" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M8 16 C8 9 16 7 24 9 C30 10 34 13 37 16 C33 19 28 20 20 20 C12 20 8 19 8 16 Z" fill="#a3a8ae" />
      <circle cx="26" cy="9" r="3.6" fill="#a3a8ae" />
      <circle cx="26" cy="9" r="2" fill="#f2b8c6" />
      <circle cx="31" cy="13.5" r="1.1" fill="#1a1a1a" />
      <circle cx="37" cy="16" r="1.2" fill="#e88aa6" />
    </g>
  </svg>
);
