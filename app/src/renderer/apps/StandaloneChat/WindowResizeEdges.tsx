import { PointerEvent } from 'react';

/**
 * Wide grab areas along the inside of the window's edges and corners. The
 * native edge of a macOS window is only a few pixels wide, which made the
 * chat window hard to resize. Dragging one resizes the window from the main
 * process (window-resize-* in main/helpers/standalone.ts).
 */
const EDGE = 8;
const CORNER = 16;

type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const cursors: Record<Edge, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
};

const place: Record<Edge, React.CSSProperties> = {
  n: { top: 0, left: CORNER, right: CORNER, height: EDGE },
  s: { bottom: 0, left: CORNER, right: CORNER, height: EDGE },
  e: { right: 0, top: CORNER, bottom: CORNER, width: EDGE },
  w: { left: 0, top: CORNER, bottom: CORNER, width: EDGE },
  nw: { top: 0, left: 0, width: CORNER, height: CORNER },
  ne: { top: 0, right: 0, width: CORNER, height: CORNER },
  sw: { bottom: 0, left: 0, width: CORNER, height: CORNER },
  se: { bottom: 0, right: 0, width: CORNER, height: CORNER },
};

export const WindowResizeEdges = () => {
  const onDown = (edge: Edge) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    window.electron.app.startWindowResize(edge);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    window.electron.app.moveWindowResize();
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    window.electron.app.endWindowResize();
  };

  return (
    <>
      {(Object.keys(place) as Edge[]).map((edge) => (
        <div
          key={edge}
          // Classes shared with app windows, so the system cursor shows the
          // matching resize arrow.
          className={`app-window-resize resize-${edge}`}
          onPointerDown={onDown(edge)}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          style={{
            position: 'fixed',
            zIndex: 2147483000,
            cursor: cursors[edge],
            ...place[edge],
          }}
        />
      ))}
    </>
  );
};
