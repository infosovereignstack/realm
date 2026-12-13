import { CSSProperties } from 'react';

export type GoosePose =
  | 'stand'
  | 'walk'
  | 'run'
  | 'honk'
  | 'peck'
  | 'sit'
  | 'held';

export const GOOSE_WIDTH = 120;
export const GOOSE_HEIGHT = 110;
/** Where the beak tip is, in sprite pixels (facing right). */
export const BEAK = { x: 112, y: 24 };

const shade = (hex: string, amount: number) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (shift: number) =>
    Math.max(0, Math.min(255, ((n >> shift) & 255) + amount));
  return `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`;
};

export const GOOSE_CSS = `
@keyframes goose-step-a { 0%,100% { transform: rotate(18deg); } 50% { transform: rotate(-18deg); } }
@keyframes goose-step-b { 0%,100% { transform: rotate(-18deg); } 50% { transform: rotate(18deg); } }
@keyframes goose-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-2.5px); } }
@keyframes goose-flap { 0%,100% { transform: rotate(0deg); } 50% { transform: rotate(-24deg); } }
@keyframes goose-nudge {
  0%,100% { transform: translate(0,0) rotate(0); }
  20% { transform: translate(-3px,-2px) rotate(-8deg); }
  40% { transform: translate(3px,0) rotate(7deg); }
  60% { transform: translate(-2px,-1px) rotate(-5deg); }
  80% { transform: translate(1px,0) rotate(3deg); }
}
.goose-nudged { animation: goose-nudge 0.6s ease-in-out 2; }
.goose-leg { transform-box: fill-box; transform-origin: 50% 0%; }
.goose-walk .goose-leg-a { animation: goose-step-a 0.42s ease-in-out infinite; }
.goose-walk .goose-leg-b { animation: goose-step-b 0.42s ease-in-out infinite; }
.goose-run .goose-leg-a { animation: goose-step-a 0.22s ease-in-out infinite; }
.goose-run .goose-leg-b { animation: goose-step-b 0.22s ease-in-out infinite; }
.goose-walk .goose-body, .goose-run .goose-body { animation: goose-bob 0.42s ease-in-out infinite; }
.goose-run .goose-body { animation-duration: 0.22s; }
.goose-wing { transform-box: fill-box; transform-origin: 85% 30%; }
.goose-run .goose-wing, .goose-held .goose-wing { animation: goose-flap 0.25s ease-in-out infinite; }
.goose-neck { transform-origin: 74px 62px; transition: transform 0.18s ease-out; }
.goose-peck .goose-neck { transform: rotate(80deg); }
.goose-honk .goose-neck { transform: rotate(-10deg); }
`;

type Props = {
  color: string;
  pose: GoosePose;
  style?: CSSProperties;
};

/** An original side-view goose, facing right. */
export const GooseSprite = ({ color, pose, style }: Props) => {
  const body = color || '#f4f1e8';
  const wing = shade(body, -26);
  const line = shade(body, -70);
  const orange = '#f29a38';
  const sitting = pose === 'sit';
  const open = pose === 'honk';
  return (
    <svg
      className={`goose-${pose}`}
      width={GOOSE_WIDTH}
      height={GOOSE_HEIGHT}
      viewBox={`0 0 ${GOOSE_WIDTH} ${GOOSE_HEIGHT}`}
      style={{ overflow: 'visible', ...style }}
    >
      <ellipse
        cx="54"
        cy={sitting ? 104 : 106}
        rx="30"
        ry="4"
        fill="rgba(0,0,0,0.16)"
      />
      {!sitting && (
        <g stroke={orange} strokeWidth="4" strokeLinecap="round" fill={orange}>
          <g className="goose-leg goose-leg-a">
            <line x1="46" y1="84" x2="46" y2="102" />
            <path d="M46 102 L56 104 L44 106 Z" strokeWidth="2" />
          </g>
          <g className="goose-leg goose-leg-b">
            <line x1="60" y1="84" x2="60" y2="102" />
            <path d="M60 102 L70 104 L58 106 Z" strokeWidth="2" />
          </g>
        </g>
      )}
      <g
        className="goose-body"
        transform={sitting ? 'translate(0 14)' : undefined}
      >
        <path d="M24 62 L8 52 L14 74 Z" fill={body} stroke={line} strokeWidth="1.2" />
        <ellipse
          cx="52"
          cy="68"
          rx="34"
          ry="21"
          fill={body}
          stroke={line}
          strokeWidth="1.2"
        />
        <ellipse
          className="goose-wing"
          cx="48"
          cy="65"
          rx="22"
          ry="12"
          fill={wing}
        />
        <g className="goose-neck">
          <path
            d="M74 62 C82 48 74 36 86 24"
            stroke={line}
            strokeWidth="15.5"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M74 62 C82 48 74 36 86 24"
            stroke={body}
            strokeWidth="13"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="90" cy="22" r="11" fill={body} stroke={line} strokeWidth="1.2" />
          {open ? (
            <>
              <path d="M98 18 L113 13 L99 23 Z" fill={orange} />
              <path d="M98 25 L111 32 L99 27 Z" fill={orange} />
            </>
          ) : (
            <path d="M98 18 L113 23 L98 28 Z" fill={orange} />
          )}
          <circle cx="93" cy="19" r="2" fill="#22201c" />
        </g>
      </g>
    </svg>
  );
};
