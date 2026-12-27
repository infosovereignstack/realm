import { useEffect, useRef } from 'react';

import { onBack } from './back';
import { Icon } from './components';

const DOUBLE_MS = 280;
const SLOP = 10;

type Pt = { x: number; y: number };

/**
 * A photo, full screen. Pinch or double-tap to zoom, drag to move around.
 * A tap closes it while it isn't zoomed; back and the cross always do.
 */
export function PhotoViewer({ src, onClose }: { src: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => onBack(() => close.current()), []);

  useEffect(() => {
    const el = box.current!;
    const pic = img.current!;
    // where the photo is: its centre from the screen's centre, and its size
    let at: Pt = { x: 0, y: 0 };
    let scale = 1;
    const fingers = new Map<number, Pt>();
    let start: Pt = { x: 0, y: 0 };
    // the fingers did more than tap
    let moved = false;
    let lastTap: (Pt & { t: number }) | null = null;
    let closing: ReturnType<typeof setTimeout> | undefined;

    /** From the middle of the screen, as [at] is. */
    const point = (e: PointerEvent): Pt => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
    };
    /** Far enough to see every pixel of a large photo. */
    const most = () => Math.min(12, Math.max(4, (pic.naturalWidth / (pic.clientWidth || 1)) * 1.5));
    const draw = (smooth: boolean) => {
      // its edges stay at the screen's edges or beyond them
      const mx = Math.max(0, (pic.clientWidth * scale - el.clientWidth) / 2);
      const my = Math.max(0, (pic.clientHeight * scale - el.clientHeight) / 2);
      at = { x: Math.min(mx, Math.max(-mx, at.x)), y: Math.min(my, Math.max(-my, at.y)) };
      pic.style.transition = smooth ? 'transform 0.2s ease-out' : 'none';
      pic.style.transform = `translate(${at.x}px, ${at.y}px) scale(${scale})`;
    };
    /** Zoom to [next], with what was under [from] now under [to]. */
    const zoom = (next: number, from: Pt, to: Pt) => {
      const k = next / scale;
      at = { x: to.x - (from.x - at.x) * k, y: to.y - (from.y - at.y) * k };
      scale = next;
    };
    const pinch = () => {
      const [a, b] = [...fingers.values()];
      return {
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      };
    };

    const down = (e: PointerEvent) => {
      clearTimeout(closing);
      if (fingers.size >= 2) return;
      const p = point(e);
      if (fingers.size) moved = true;
      else {
        moved = false;
        start = p;
      }
      fingers.set(e.pointerId, p);
      el.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const was = fingers.get(e.pointerId);
      if (!was) return;
      const p = point(e);
      if (fingers.size === 2) {
        const before = pinch();
        fingers.set(e.pointerId, p);
        const now = pinch();
        // a little under full size while pinching; it springs back
        const next = Math.min(most(), Math.max(0.8, (scale * now.gap) / before.gap));
        zoom(next, before.mid, now.mid);
        draw(false);
        return;
      }
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < SLOP) return;
      moved = true;
      fingers.set(e.pointerId, p);
      if (scale <= 1) return;
      at = { x: at.x + p.x - was.x, y: at.y + p.y - was.y };
      draw(false);
    };
    const up = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId) || fingers.size) return;
      if (scale < 1.05) {
        scale = 1;
        draw(true);
      }
      if (moved || e.type === 'pointercancel') {
        lastTap = null;
        return;
      }
      const p = point(e);
      const t = e.timeStamp;
      if (lastTap && t - lastTap.t < DOUBLE_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40) {
        lastTap = null;
        if (scale > 1) scale = 1;
        else zoom(2.5, p, p);
        draw(true);
        return;
      }
      lastTap = { ...p, t };
      // it may be the first half of a double tap
      if (scale === 1) closing = setTimeout(() => close.current(), DOUBLE_MS);
    };
    // the phone turned: keep the photo on the screen
    const turned = () => draw(false);

    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    window.addEventListener('resize', turned);
    return () => {
      clearTimeout(closing);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      window.removeEventListener('resize', turned);
    };
  }, []);

  return (
    <div className="viewer">
      <div className="viewer-photo" ref={box}>
        <img ref={img} src={src} alt="" draggable={false} />
      </div>
      <button className="viewer-close" aria-label="Close" onClick={onClose}>
        <Icon name="close" size={24} />
      </button>
    </div>
  );
}
