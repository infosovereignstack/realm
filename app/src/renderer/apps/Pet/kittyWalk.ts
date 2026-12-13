// One cycle per stride. Distances and joints use the original drawing's pixels.
const walks = {
  stride: {
    stride: 230,
    stance: 0.57,
    lift: 35,
    lag: 0.22,
    bob: 4,
    lean: 19,
    bend: 1,
  },
  walk: {
    stride: 188,
    stance: 0.62,
    lift: 23,
    lag: 0.18,
    bob: 3,
    lean: 2,
    bend: 0.67,
  },
};
const tau = 2 * Math.PI;
const { sin, cos, PI } = Math;
export const WALK_SCALE = 0.273;
function step(
  g: typeof walks.walk,
  phase: number,
  front: boolean,
  near: boolean
) {
  const u = (phase + 2 - (front ? g.lag : 0) - (near ? 0 : 0.5)) % 1;
  const v = Math.max(0, (u - g.stance) / (1 - g.stance));
  // The swing starts and ends at ground speed, easing the foot through contact.
  const travel = g.stride * (g.stance / 2 - u + v * v * (3 - 2 * v));
  const lift = sin(v * PI) ** 2;
  const anchor = (front ? 1052 : 914) + (near ? 2 : -2);
  return {
    x: anchor + travel,
    y: 1128 - (near ? 0 : 1) - lift * g.lift,
    lift,
    v,
    u,
  };
}
export function drawWalk(
  c: CanvasRenderingContext2D,
  sheet: HTMLCanvasElement,
  coat: { label: string; fur: string },
  pose: keyof typeof walks,
  distance: number,
  drawParcel: () => void
) {
  const g = walks[pose],
    phase = distance / WALK_SCALE / g.stride,
    a = tau * phase;
  const dark = coat.label === 'Black',
    spotted = coat.label === 'Calico';
  const fur = coat.fur,
    ink = '#111010',
    gold = '#e49e42';
  const stroke = (d: string, w: number, color: string) => {
    c.lineWidth = w;
    c.strokeStyle = color;
    c.stroke(new Path2D(d));
  };
  const photo = (d: string, x: number, y: number, w: number, h: number) => {
    c.save();
    c.clip(new Path2D(d));
    c.drawImage(sheet, x, y, w, h, x, y, w, h);
    c.restore();
  };
  c.lineCap = c.lineJoin = 'round';
  const back = g.lean * 0.15 + g.bob * cos(2 * a + 0.2);
  const chest = g.lean * 0.48 + g.bob * cos(2 * a - 2 * tau * g.lag + 0.2);
  function limb(front: boolean, near: boolean) {
    const { x, y, lift, v, u } = step(g, phase, front, near);
    const sx =
      (front ? 1043 : 918) + (near ? 5 : -5) + 6 * cos(tau * (u - 0.1));
    const sy = (front ? 999 : 995) + (front ? chest : back);
    const dx = x - sx,
      dy = y - sy;
    // Elbow points back, stifle forward. The hock trails the hind knee.
    const curl = lift * (1.25 - 0.65 * v) * g.bend;
    const jx = sx + dx * 0.38 + (front ? -1 : 1) * (12 + curl * 20) * g.bend;
    const jy = sy + dy * 0.42;
    const wx =
      sx + dx * 0.73 + (front ? 4 : -19) * g.bend + (front ? 22 : -8) * curl;
    const wy = sy + dy * 0.71 - 9 * curl;
    const toe = x + 4 - 10 * curl;
    const upper = `M${sx} ${sy} Q${jx} ${jy} ${(jx + wx) / 2} ${(jy + wy) / 2}`;
    const d =
      upper +
      ` Q${wx} ${wy} ${(wx + x) / 2} ${(wy + y) / 2} Q${x} ${y} ${toe} ${y}`;
    const base = near ? fur : dark ? '#292728' : '#c1bbb2';
    stroke(d, near ? 36 : 34, base);
    stroke(upper, near ? 40 : 36, base);
    if (spotted) {
      c.save();
      c.globalAlpha = near ? 1 : 0.86;
      const patch = (
        ax: number,
        ay: number,
        bx: number,
        by: number,
        color: string
      ) => {
        stroke(
          `M${ax} ${ay} Q${(ax + bx) / 2 + 5} ${(ay + by) / 2} ${bx} ${by}`,
          28,
          color
        );
        stroke(`M${ax - 6} ${ay + 3} L${bx - 5} ${by - 4}`, 20, color);
      };
      const mx = (wx + jx) / 2,
        my = (wy + jy) / 2;
      const kneeX = (sx + 2 * jx + mx) / 4,
        kneeY = (sy + 2 * jy + my) / 4;
      const ankleX = (mx + 2 * wx + (wx + x) / 2) / 4,
        ankleY = (my + 2 * wy + (wy + y) / 2) / 4;
      patch(sx, sy, kneeX, kneeY, gold);
      patch(mx, my, ankleX, ankleY, ink);
      if (front === near) patch((wx + x) / 2, (wy + y) / 2, toe, y, gold);
      c.restore();
    }
    if (near) {
      const edge = front ? -1 : 1;
      stroke(
        `M${sx + edge * 19} ${sy - 3} Q${jx + edge * 15} ${jy} ${
          (jx + wx) / 2 + edge * 16
        } ${(jy + wy) / 2}`,
        4,
        dark ? '#ffffff52' : '#372f3047'
      );
    }
  }
  limb(false, false);
  limb(true, false);
  // Tail motion trails the pelvis. Bend the tip separately from the base.
  const sw = sin(a * 0.5),
    tip = sin(a * 0.5 - 1);
  const curve =
    pose === 'stride'
      ? [
          911,
          976 + back,
          818,
          959,
          823 + 46 * sw,
          854 - 58 * sw,
          793 + 52 * sw,
          878 - 69 * sw + 24 * tip,
        ]
      : [910, 971 + back, 825, 915, 864, 866, 812 + 27 * tip, 825 + 7 * sw];
  const tail = `M${curve[0]} ${curve[1]} C${curve.slice(2).join(' ')}`;
  stroke(tail, 42, fur);
  if (spotted) {
    c.save();
    // Keep the patches fixed to the same fraction of the tail as it bends.
    const at = (t: number, d: number) =>
      curve[d] * (1 - t) ** 3 +
      3 * curve[d + 2] * t * (1 - t) ** 2 +
      3 * curve[d + 4] * t * t * (1 - t) +
      curve[d + 6] * t ** 3;
    for (const [start, end, color] of [
      [0.06, 0.11, ink],
      [0.38, 0.53, gold],
      [0.69, 0.77, ink],
      [0.97, 1, gold],
    ] as const) {
      let path = 'M' + at(start, 0) + ' ' + at(start, 1);
      for (let k = 1; k <= 5; k++) {
        const t = start + ((end - start) * k) / 5;
        path += ' L' + at(t, 0) + ' ' + at(t, 1);
      }
      stroke(path, 38, color);
    }
    c.restore();
  }
  stroke(tail, 27, '#0000000b');
  c.save();
  c.translate(915, 995 + back);
  c.rotate(Math.atan2(chest - back, 132));
  c.translate(-915, -995);
  photo(
    'M883 996 Q890 970 895 940 H992 L1026 935 L1074 951 V1031 Q1058 1050 995 1047 Q871 1042 883 996',
    870,
    880,
    250,
    170
  );
  stroke('M914 987 Q904 1007 917 1012', 62, fur);
  stroke('M945 1000 Q948 1019 929 1030', 27, fur);
  c.restore();
  limb(false, true);
  limb(true, true);
  // Keep the original face and ears together, with the neck pivot inside the chest.
  c.save();
  c.translate(1040, 967 + chest + g.lean * 0.5);
  c.rotate((pose === 'stride' ? 0.36 : 0.045) + 0.035 * sin(2 * a - 0.8));
  c.translate(-1040, -967);
  stroke('M1040 942 Q1040 960 1040 978', 52, fur);
  photo(
    'M990 800 H1110 V940 Q1044 981 1013 943 L990 928 Z',
    986,
    805,
    135,
    186
  );
  drawParcel();
  c.restore();
}
