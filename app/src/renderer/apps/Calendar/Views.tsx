import { useEffect, useMemo, useRef, useState } from 'react';
import styled, { css } from 'styled-components';

import { colorOf, Row, rowSpan } from './cal';

export const HOUR = 48;
const SNAP = 15;

export const startOfDay = (d: Date) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) =>
  new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() + n,
    d.getHours(),
    d.getMinutes()
  );
export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();
/** Weeks start on Sunday, as Calendar's do in most places. */
export const startOfWeek = (d: Date) => addDays(startOfDay(d), -d.getDay());

const time = (d: Date) =>
  d
    .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    .replace(':00', '');

export type Placed = { row: Row; color: string; name: string };

const tint = (hex: string, a: number) => {
  const h = hex.replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h.slice(0, 6);
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

// ── month ──────────────────────────────────────────────────────────────

const MonthGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  grid-template-rows: 26px repeat(6, 1fr);
  flex: 1;
  min-height: 0;
  .dow {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding: 0 10px;
    font-size: 11px;
    font-weight: 600;
    color: rgba(var(--rlm-text-rgba), 0.45);
    border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.08);
  }
`;

const Cell = styled.div<{ out: boolean; weekend: boolean; selected: boolean }>`
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-height: 0;
  padding: 4px 4px 2px;
  overflow: hidden;
  border-right: 1px solid rgba(var(--rlm-text-rgba), 0.06);
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.06);
  background: ${(p) =>
    p.weekend ? 'rgba(var(--rlm-text-rgba), 0.018)' : 'none'};
  ${(p) =>
    p.selected &&
    css`
      background: rgba(var(--rlm-accent-rgba), 0.06);
    `}
  .num {
    align-self: flex-end;
    min-width: 22px;
    height: 22px;
    padding: 0 6px;
    border-radius: 11px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12.5px;
    font-weight: 500;
    color: rgba(var(--rlm-text-rgba), ${(p) => (p.out ? 0.3 : 0.85)});
  }
  .num.today {
    background: #ff3b30;
    color: #fff;
    font-weight: 650;
  }
  .more {
    padding: 0 4px;
    font-size: 11px;
    color: rgba(var(--rlm-text-rgba), 0.5);
  }
`;

const Chip = styled.div<{ color: string; allDay: boolean }>`
  display: flex;
  align-items: center;
  gap: 4px;
  height: 18px;
  padding: 0 5px;
  border-radius: 4px;
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  cursor: default;
  ${(p) =>
    p.allDay
      ? css`
          background: ${tint(p.color, 0.22)};
          color: rgba(var(--rlm-text-rgba), 0.95);
        `
      : css`
          &:hover {
            background: rgba(var(--rlm-text-rgba), 0.05);
          }
        `}
  .dot {
    flex-shrink: 0;
    width: 7px;
    height: 7px;
    border-radius: 4px;
    background: ${(p) => p.color};
  }
  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .t {
    color: rgba(var(--rlm-text-rgba), 0.5);
  }
`;

export const MonthView = ({
  month,
  events,
  selected,
  onSelectDay,
  onOpenDay,
  onNew,
  onEvent,
}: {
  month: Date;
  events: Placed[];
  selected: Date;
  onSelectDay: (d: Date) => void;
  onOpenDay: (d: Date) => void;
  onNew: (d: Date) => void;
  onEvent: (p: Placed, el: HTMLElement) => void;
}) => {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = startOfWeek(first);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const today = new Date();
  const ref = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState(4);

  // as many lines as fit in a cell
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const h = (el.clientHeight - 26) / 6;
      setRows(Math.max(1, Math.floor((h - 30) / 19)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const byDay = useMemo(() => {
    const m = new Map<string, Placed[]>();
    events.forEach((p) => {
      const { start: s, end: e } = rowSpan(p.row);
      for (let d = startOfDay(s); d <= e; d = addDays(d, 1)) {
        const k = d.toDateString();
        if (!m.has(k)) m.set(k, []);
        m.get(k)!.push(p);
        if (p.row.cat === 'timed') break;
      }
    });
    m.forEach((list) =>
      list.sort(
        (a, b) =>
          (a.row.cat === 'allday' ? 0 : 1) - (b.row.cat === 'allday' ? 0 : 1) ||
          a.row.l - b.row.l
      )
    );
    return m;
  }, [events]);

  return (
    <MonthGrid ref={ref}>
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
        <div key={d} className="dow">
          {d}
        </div>
      ))}
      {days.map((d) => {
        const list = byDay.get(d.toDateString()) ?? [];
        const shown = list.length > rows ? list.slice(0, rows - 1) : list;
        return (
          <Cell
            key={d.toISOString()}
            out={d.getMonth() !== month.getMonth()}
            weekend={d.getDay() === 0 || d.getDay() === 6}
            selected={sameDay(d, selected)}
            onClick={() => onSelectDay(d)}
            onDoubleClick={(e) => {
              if (e.target === e.currentTarget) onNew(d);
            }}
          >
            <span
              className={`num${sameDay(d, today) ? ' today' : ''}`}
              onDoubleClick={() => onOpenDay(d)}
            >
              {d.getDate() === 1 && d.getMonth() !== month.getMonth()
                ? d.toLocaleDateString([], { month: 'short', day: 'numeric' })
                : d.getDate()}
            </span>
            {shown.map((p) => (
              <Chip
                key={`${p.row.id}-${p.row.idx}`}
                color={p.color}
                allDay={p.row.cat === 'allday'}
                onClick={(e) => {
                  e.stopPropagation();
                  onEvent(p, e.currentTarget);
                }}
              >
                {p.row.cat !== 'allday' && <span className="dot" />}
                <span className="name">{p.name}</span>
                {p.row.cat !== 'allday' && (
                  <span className="t">{time(new Date(p.row.l))}</span>
                )}
              </Chip>
            ))}
            {list.length > shown.length && (
              <span
                className="more"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenDay(d);
                }}
              >
                {list.length - shown.length} more
              </span>
            )}
          </Cell>
        );
      })}
    </MonthGrid>
  );
};

// ── week and day ───────────────────────────────────────────────────────

const Grid = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
`;

const DayHeads = styled.div<{ cols: number }>`
  display: grid;
  grid-template-columns: 56px repeat(${(p) => p.cols}, 1fr);
  flex-shrink: 0;
  padding-right: 8px;
  .h {
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: 5px;
    padding: 6px 0;
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.55);
  }
  .n {
    font-size: 18px;
    font-weight: 500;
    color: rgba(var(--rlm-text-rgba), 0.85);
  }
  .today .n {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 28px;
    height: 28px;
    border-radius: 14px;
    background: #ff3b30;
    color: #fff;
    font-weight: 650;
  }
  .today {
    color: #ff3b30;
  }
`;

const AllDayRow = styled.div<{ cols: number }>`
  display: grid;
  grid-template-columns: 56px repeat(${(p) => p.cols}, 1fr);
  flex-shrink: 0;
  padding-right: 8px;
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.1);
  .label {
    padding: 4px 8px 4px 0;
    font-size: 10.5px;
    text-align: right;
    color: rgba(var(--rlm-text-rgba), 0.45);
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 24px;
    padding: 2px;
    border-left: 1px solid rgba(var(--rlm-text-rgba), 0.06);
  }
`;

const Scroll = styled.div`
  flex: 1;
  overflow-y: auto;
  position: relative;
`;

const Body = styled.div<{ cols: number }>`
  position: relative;
  display: grid;
  grid-template-columns: 56px repeat(${(p) => p.cols}, 1fr);
  height: ${HOUR * 24}px;
  .hours {
    position: relative;
  }
  .hours span {
    position: absolute;
    right: 8px;
    transform: translateY(-50%);
    font-size: 10.5px;
    color: rgba(var(--rlm-text-rgba), 0.45);
  }
  .col {
    position: relative;
    border-left: 1px solid rgba(var(--rlm-text-rgba), 0.06);
    background-image: linear-gradient(
      to bottom,
      rgba(var(--rlm-text-rgba), 0.07) 1px,
      transparent 1px
    );
    background-size: 100% ${HOUR}px;
  }
  .col.weekend {
    background-color: rgba(var(--rlm-text-rgba), 0.018);
  }
  .now {
    position: absolute;
    left: -4px;
    right: 0;
    height: 2px;
    background: #ff3b30;
    z-index: 3;
    pointer-events: none;
  }
  .now::before {
    content: '';
    position: absolute;
    left: 0;
    top: -3px;
    width: 8px;
    height: 8px;
    border-radius: 4px;
    background: #ff3b30;
  }
`;

const Block = styled.div<{ color: string; selected?: boolean }>`
  position: absolute;
  box-sizing: border-box;
  padding: 3px 6px;
  border-radius: 5px;
  overflow: hidden;
  font-size: 11.5px;
  line-height: 1.3;
  cursor: default;
  z-index: 2;
  background: ${(p) => tint(p.color, p.selected ? 0.9 : 0.2)};
  border-left: 3px solid ${(p) => p.color};
  color: ${(p) => (p.selected ? '#fff' : 'rgba(var(--rlm-text-rgba), 0.95)')};
  .name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    opacity: 0.7;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
`;

type Laid = Placed & { top: number; height: number; col: number; cols: number };

/** Overlapping events share their day's width, as Calendar draws them. */
const layout = (list: Placed[], day: Date): Laid[] => {
  const dayStart = day.getTime();
  const items = list
    .map((p) => {
      const s = Math.max(p.row.l, dayStart);
      const e = Math.min(
        Math.max(p.row.r, p.row.l + 15 * 6e4),
        dayStart + 864e5
      );
      return { p, s, e };
    })
    .sort((a, b) => a.s - b.s || b.e - a.e);
  const out: Laid[] = [];
  let group: { p: Placed; s: number; e: number; col: number }[] = [];
  let groupEnd = 0;
  const flush = () => {
    const cols = Math.max(1, ...group.map((g) => g.col + 1));
    group.forEach((g) =>
      out.push({
        ...g.p,
        top: ((g.s - dayStart) / 36e5) * HOUR,
        height: Math.max(18, ((g.e - g.s) / 36e5) * HOUR - 2),
        col: g.col,
        cols,
      })
    );
    group = [];
  };
  items.forEach((it) => {
    if (group.length && it.s >= groupEnd) flush();
    const taken = new Set(group.filter((g) => g.e > it.s).map((g) => g.col));
    let col = 0;
    while (taken.has(col)) col += 1;
    group.push({ ...it, col });
    groupEnd = Math.max(groupEnd, it.e);
  });
  if (group.length) flush();
  return out;
};

export const TimeGrid = ({
  days,
  events,
  focus,
  onNew,
  onEvent,
  onOpenDay,
}: {
  days: Date[];
  events: Placed[];
  focus: string | null;
  onNew: (start: Date, end: Date, allDay: boolean) => void;
  onEvent: (p: Placed, el: HTMLElement) => void;
  onOpenDay?: (d: Date) => void;
}) => {
  const scroll = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(new Date());
  const [drag, setDrag] = useState<{
    day: number;
    a: number;
    b: number;
  } | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  // open on the working day, or a little before now
  useEffect(() => {
    if (!scroll.current) return;
    const h = days.some((d) => sameDay(d, now))
      ? Math.max(0, now.getHours() - 2)
      : 7.5;
    scroll.current.scrollTop = h * HOUR;
  }, [days[0]?.getTime()]);

  const allDay = (d: Date) =>
    events.filter((p) => {
      if (p.row.cat !== 'allday') return false;
      const { start, end } = rowSpan(p.row);
      return startOfDay(d) >= startOfDay(start) && startOfDay(d) <= end;
    });
  const timed = (d: Date) => {
    const s = d.getTime();
    const e = s + 864e5;
    return events.filter(
      (p) =>
        p.row.cat === 'timed' &&
        p.row.l < e &&
        Math.max(p.row.r, p.row.l + 1) > s
    );
  };

  /** The minute under the pointer, on the 15-minute slot it falls in. */
  const minuteAt = (e: React.MouseEvent, el: HTMLElement, round = false) => {
    const y = e.clientY - el.getBoundingClientRect().top;
    const m = ((y / HOUR) * 60) / SNAP;
    return Math.max(
      0,
      Math.min(24 * 60, (round ? Math.round(m) : Math.floor(m)) * SNAP)
    );
  };

  const finishDrag = () => {
    if (!drag) return;
    const d = days[drag.day];
    const a = Math.min(drag.a, drag.b);
    let b = Math.max(drag.a, drag.b);
    if (b - a < SNAP * 2) b = a + 60;
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, a);
    const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, b);
    setDrag(null);
    onNew(start, end, false);
  };

  return (
    <Grid onMouseUp={finishDrag} onMouseLeave={() => drag && finishDrag()}>
      <DayHeads cols={days.length}>
        <div />
        {days.map((d) => (
          <div
            key={d.toISOString()}
            className={`h${sameDay(d, now) ? ' today' : ''}`}
            onDoubleClick={() => onOpenDay?.(d)}
          >
            {d.toLocaleDateString([], { weekday: 'short' })}
            <span className="n">{d.getDate()}</span>
          </div>
        ))}
      </DayHeads>
      <AllDayRow cols={days.length}>
        <div className="label">all-day</div>
        {days.map((d) => (
          <div
            key={d.toISOString()}
            className="col"
            onDoubleClick={(e) => {
              if (e.target === e.currentTarget) onNew(d, d, true);
            }}
          >
            {allDay(d).map((p) => (
              <Chip
                key={`${p.row.id}-${p.row.idx}`}
                color={p.color}
                allDay
                onClick={(e) => onEvent(p, e.currentTarget)}
                style={
                  focus === `${p.row.id}-${p.row.idx}`
                    ? { background: p.color, color: '#fff' }
                    : undefined
                }
              >
                <span className="name">{p.name}</span>
              </Chip>
            ))}
          </div>
        ))}
      </AllDayRow>
      <Scroll ref={scroll}>
        <Body cols={days.length}>
          <div className="hours">
            {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
              <span key={h} style={{ top: h * HOUR }}>
                {new Date(2000, 0, 1, h).toLocaleTimeString([], {
                  hour: 'numeric',
                })}
              </span>
            ))}
          </div>
          {days.map((d, di) => (
            <div
              key={d.toISOString()}
              className={`col${
                d.getDay() === 0 || d.getDay() === 6 ? ' weekend' : ''
              }`}
              onMouseDown={(e) => {
                if (e.button !== 0 || e.target !== e.currentTarget) return;
                const m = minuteAt(e, e.currentTarget);
                setDrag({ day: di, a: m, b: m + 60 });
              }}
              onMouseMove={(e) => {
                if (!drag || drag.day !== di) return;
                const m = minuteAt(e, e.currentTarget, true);
                setDrag({
                  ...drag,
                  b: m <= drag.a ? m : Math.max(m, drag.a + SNAP),
                });
              }}
            >
              {sameDay(d, now) && (
                <div
                  className="now"
                  style={{
                    top: ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR,
                  }}
                />
              )}
              {layout(timed(d), d).map((p) => {
                const key = `${p.row.id}-${p.row.idx}`;
                const s = new Date(p.row.l);
                return (
                  <Block
                    key={key}
                    color={p.color}
                    selected={focus === key}
                    style={{
                      top: p.top + 1,
                      height: p.height,
                      left: `calc(${(p.col / p.cols) * 100}% + 2px)`,
                      width: `calc(${100 / p.cols}% - 4px)`,
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => onEvent(p, e.currentTarget)}
                  >
                    <div
                      className="name"
                      style={
                        p.height < 44 ? { whiteSpace: 'nowrap' } : undefined
                      }
                    >
                      {p.name}
                    </div>
                    {p.height > 30 && (
                      <div className="meta">
                        {time(s)}
                        {p.row.meta.location ? ` · ${p.row.meta.location}` : ''}
                      </div>
                    )}
                  </Block>
                );
              })}
              {drag && drag.day === di && (
                <Block
                  color="#3d8bff"
                  style={{
                    top: (Math.min(drag.a, drag.b) / 60) * HOUR + 1,
                    height: Math.max(
                      18,
                      (Math.abs(drag.b - drag.a) / 60) * HOUR - 2
                    ),
                    left: 2,
                    right: 2,
                    pointerEvents: 'none',
                  }}
                >
                  <div className="name">New Event</div>
                  <div className="meta">
                    {time(new Date(2000, 0, 1, 0, Math.min(drag.a, drag.b)))} –{' '}
                    {time(new Date(2000, 0, 1, 0, Math.max(drag.a, drag.b)))}
                  </div>
                </Block>
              )}
            </div>
          ))}
        </Body>
      </Scroll>
    </Grid>
  );
};

// ── the mini month in the sidebar ─────────────────────────────────────

const Mini = styled.div`
  padding: 4px 6px 8px;
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 2px 6px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .nav {
    display: flex;
    gap: 2px;
  }
  .nav button {
    all: unset;
    width: 20px;
    height: 20px;
    border-radius: 5px;
    text-align: center;
    cursor: pointer;
    color: rgba(var(--rlm-text-rgba), 0.6);
    &:hover {
      background: rgba(var(--rlm-text-rgba), 0.07);
    }
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    row-gap: 1px;
  }
  .dow {
    font-size: 9.5px;
    font-weight: 600;
    text-align: center;
    color: rgba(var(--rlm-text-rgba), 0.4);
    padding-bottom: 3px;
  }
  .d {
    position: relative;
    height: 22px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    border-radius: 11px;
    cursor: pointer;
    font-variant-numeric: tabular-nums;
    &:hover {
      background: rgba(var(--rlm-text-rgba), 0.06);
    }
  }
  .d.out {
    color: rgba(var(--rlm-text-rgba), 0.3);
  }
  .d.sel {
    background: rgba(var(--rlm-text-rgba), 0.12);
    font-weight: 600;
  }
  .d.today {
    color: #ff3b30;
    font-weight: 700;
  }
  .d.today.sel {
    background: #ff3b30;
    color: #fff;
  }
  .d .mark {
    position: absolute;
    bottom: 1px;
    width: 3px;
    height: 3px;
    border-radius: 2px;
    background: rgba(var(--rlm-text-rgba), 0.35);
  }
`;

export const MiniMonth = ({
  selected,
  marked,
  onPick,
}: {
  selected: Date;
  marked: Set<string>;
  onPick: (d: Date) => void;
}) => {
  const [month, setMonth] = useState(
    new Date(selected.getFullYear(), selected.getMonth(), 1)
  );
  useEffect(() => {
    setMonth(new Date(selected.getFullYear(), selected.getMonth(), 1));
  }, [selected.getFullYear(), selected.getMonth()]);
  const start = startOfWeek(month);
  const today = new Date();
  return (
    <Mini>
      <div className="head">
        <span>
          {month.toLocaleDateString([], { month: 'long', year: 'numeric' })}
        </span>
        <span className="nav">
          <button
            onClick={() =>
              setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))
            }
          >
            ‹
          </button>
          <button
            onClick={() =>
              setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))
            }
          >
            ›
          </button>
        </span>
      </div>
      <div className="grid">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
          <span key={i} className="dow">
            {d}
          </span>
        ))}
        {Array.from({ length: 42 }, (_, i) => addDays(start, i)).map((d) => (
          <span
            key={d.toISOString()}
            className={[
              'd',
              d.getMonth() !== month.getMonth() ? 'out' : '',
              sameDay(d, selected) ? 'sel' : '',
              sameDay(d, today) ? 'today' : '',
            ].join(' ')}
            onClick={() => onPick(d)}
          >
            {d.getDate()}
            {marked.has(d.toDateString()) && !sameDay(d, selected) && (
              <span className="mark" />
            )}
          </span>
        ))}
      </div>
    </Mini>
  );
};

export { colorOf };
