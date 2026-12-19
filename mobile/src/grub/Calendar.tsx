import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Icon } from '../components';
import * as api from './cal';
import type { Cal, Draft, Repeat, Row } from './cal';
import { Bar, dayName, Notice, Overlay, Sheet, useBack } from './ui';

type ViewKind = 'month' | 'day' | 'list';

const VIEW_KEY = 'realm.calendar.view';
const HIDDEN_KEY = 'realm.calendar.hidden';
const HOUR = 56;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime();
const timeText = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** The rows that fall on `day` (a row spanning days falls on each). */
const onDay = (rows: Row[], day: Date) => {
  const a = startOfDay(day).getTime();
  const b = addDays(day, 1).getTime();
  return rows.filter((r) => {
    const { start, end } = api.rowSpan(r);
    if (r.cat === 'allday') return start.getTime() <= a && end.getTime() >= a;
    const s = start.getTime();
    const e = end.getTime();
    return s < b && (e > a || (s === e && s >= a));
  });
};

const sortRows = (rows: Row[]) =>
  [...rows].sort((x, y) => Number(y.cat === 'allday') - Number(x.cat === 'allday') || x.l - y.l);

export const whenText = (r: Row) => {
  const { start, end } = api.rowSpan(r);
  const f = (d: Date) => d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  if (r.cat === 'allday') return sameDay(start, end) ? `${f(start)}, all-day` : `${f(start)} to ${f(end)}`;
  return sameDay(start, end)
    ? `${f(start)}\n${timeText(start)} to ${timeText(end)}`
    : `${f(start)}, ${timeText(start)} to\n${f(end)}, ${timeText(end)}`;
};

type EditTarget =
  | { kind: 'new'; start: Date; end: Date; allDay: boolean }
  | { kind: 'edit'; row: Row };

/** Calendar on Grubbery's calendar app. */
export function Calendar({ onExit }: { onExit: () => void }) {
  const [view, setView] = useState<ViewKind>(() => (localStorage.getItem(VIEW_KEY) as ViewKind) || 'month');
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const [rows, setRows] = useState<Row[]>([]);
  const [cals, setCals] = useState<Cal[]>([]);
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]');
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Row | null>(null);
  const [edit, setEdit] = useState<EditTarget | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [calsOpen, setCalsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const ticket = useRef(0);

  useEffect(() => localStorage.setItem(VIEW_KEY, view), [view]);
  useEffect(() => localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden)), [hidden]);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  // what's on screen, with a little on either side
  const range = useMemo(() => {
    if (view === 'day') return { from: addDays(day, -1), to: addDays(day, 2) };
    if (view === 'list') return { from: startOfDay(new Date()), to: addDays(new Date(), 90) };
    const first = new Date(day.getFullYear(), day.getMonth(), 1);
    const from = addDays(first, -first.getDay());
    return { from, to: addDays(from, 42) };
  }, [view, view === 'month' ? `${day.getFullYear()}-${day.getMonth()}` : day.getTime()]);

  const load = useCallback(async () => {
    const t = ++ticket.current;
    setLoading(true);
    try {
      const [rs, cs] = await Promise.all([api.window_(range.from.getTime(), range.to.getTime()), api.calendars()]);
      if (t !== ticket.current) return;
      setRows(rs);
      setCals(cs);
      setError(null);
    } catch (e: any) {
      if (t === ticket.current) setError(e?.message ?? 'Your calendar could not be loaded.');
    } finally {
      if (t === ticket.current) setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    load();
  }, [load]);

  // the ship shows times in its zone: if it has none, this phone's
  useEffect(() => {
    api
      .config()
      .then((c) => {
        if (!c.zone) api.setZone(api.localZone()).catch(() => undefined);
      })
      .catch(() => undefined);
    const t = setInterval(() => load(), 60000);
    return () => clearInterval(t);
  }, []);

  // a change takes the ship a moment to show
  const settle = () => {
    load();
    setTimeout(load, 600);
    setTimeout(load, 1800);
  };

  const shown = rows.filter((r) => !hidden.includes(r.cal));
  const calOf = (id: string) => cals.find((c) => c.id === id);
  const colorFor = (r: Row) => api.colorOf(r.meta.color || calOf(r.cal)?.color);

  const step = (n: number) => {
    if (view === 'month') setDay(new Date(day.getFullYear(), day.getMonth() + n, 1));
    else setDay(addDays(day, n));
  };

  const newAt = (start: Date, allDay = false) => {
    const end = allDay ? start : new Date(start.getTime() + 3600e3);
    setEdit({ kind: 'new', start, end, allDay });
  };
  const newNow = () => {
    const base = sameDay(day, new Date()) ? new Date() : new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9);
    const s = new Date(base);
    s.setMinutes(0, 0, 0);
    if (sameDay(day, new Date())) s.setHours(s.getHours() + 1);
    newAt(s);
  };

  const title =
    view === 'month'
      ? day.toLocaleDateString([], { month: 'long', year: 'numeric' })
      : view === 'day'
      ? day.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
      : 'Upcoming';

  return (
    <div className="screen window">
      <Bar title={title} onBack={onExit}>
        <button className="icon-btn" aria-label="Calendars" onClick={() => setCalsOpen(true)}>
          <Icon name="grid" size={20} />
        </button>
        <button className="icon-btn" aria-label="New event" onClick={newNow}>
          <Icon name="plus" size={22} />
        </button>
      </Bar>
      <div className="g-cal-tools">
        <div className="segmented g-seg">
          {(['day', 'month', 'list'] as ViewKind[]).map((v) => (
            <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
              {v === 'day' ? 'Day' : v === 'month' ? 'Month' : 'List'}
            </button>
          ))}
        </div>
        {view !== 'list' && (
          <div className="g-cal-nav">
            <button className="icon-btn" aria-label="Previous" onClick={() => step(-1)}>
              <Icon name="back" size={20} />
            </button>
            <button className="btn ghost small" onClick={() => setDay(startOfDay(new Date()))}>
              Today
            </button>
            <button className="icon-btn" aria-label="Next" onClick={() => step(1)}>
              <Icon name="chevron" size={20} />
            </button>
          </div>
        )}
      </div>
      <Notice text={notice} onClose={() => setNotice(null)} />
      {error && <div className="g-error">{error}</div>}
      {view === 'month' && (
        <MonthView
          day={day}
          rows={shown}
          now={now}
          colorFor={colorFor}
          onPick={setDay}
          onOpen={setOpen}
          onNew={(d) => newAt(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9))}
          loading={loading && !rows.length}
        />
      )}
      {view === 'day' && (
        <DayView day={day} rows={shown} now={now} colorFor={colorFor} onOpen={setOpen} onNew={newAt} onSwipe={step} />
      )}
      {view === 'list' && <ListView rows={shown} colorFor={colorFor} onOpen={setOpen} loading={loading && !rows.length} />}
      {open && (
        <EventSheet
          row={open}
          cal={calOf(open.cal)}
          color={colorFor(open)}
          onClose={() => setOpen(null)}
          onEdit={() => {
            setEdit({ kind: 'edit', row: open });
            setOpen(null);
          }}
          onDelete={() => {
            setDeleting(open);
            setOpen(null);
          }}
        />
      )}
      {deleting && (
        <Sheet onClose={() => setDeleting(null)}>
          <div className="sheet-note">
            Delete “{deleting.meta.name || 'New Event'}”?
            {deleting.kind !== 'once' ? ' This event repeats.' : ''}
          </div>
          {deleting.kind !== 'once' && (
            <button
              className="sheet-item"
              onClick={async () => {
                const r = deleting;
                setDeleting(null);
                try {
                  await api.skipOccurrence(r.id, r.cal, r.l);
                  setRows((x) => x.filter((y) => !(y.id === r.id && y.l === r.l)));
                  settle();
                } catch (e: any) {
                  setNotice(e?.message ?? 'It wasn’t deleted.');
                }
              }}
            >
              <Icon name="trash" size={20} /> Delete This Event Only
            </button>
          )}
          <button
            className="sheet-item danger"
            onClick={async () => {
              const r = deleting;
              setDeleting(null);
              try {
                await api.deleteEvent(r.id, r.cal);
                setRows((x) => x.filter((y) => y.id !== r.id));
                settle();
              } catch (e: any) {
                setNotice(e?.message ?? 'It wasn’t deleted.');
              }
            }}
          >
            <Icon name="trash" size={20} /> {deleting.kind !== 'once' ? 'Delete All Events' : 'Delete Event'}
          </button>
        </Sheet>
      )}
      {edit && (
        <EventEditor
          target={edit}
          cals={cals}
          onClose={() => setEdit(null)}
          onSaved={(d) => {
            setEdit(null);
            setDay(startOfDay(d.start));
            settle();
          }}
        />
      )}
      {calsOpen && (
        <CalendarsSheet
          cals={cals}
          hidden={hidden}
          onToggle={(id) => setHidden((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id]))}
          onClose={() => setCalsOpen(false)}
          onChanged={settle}
        />
      )}
    </div>
  );
}

// ── month: a grid, and the picked day's events under it ─────────────

function MonthView({
  day,
  rows,
  now,
  colorFor,
  onPick,
  onOpen,
  onNew,
  loading,
}: {
  day: Date;
  rows: Row[];
  now: Date;
  colorFor: (r: Row) => string;
  onPick: (d: Date) => void;
  onOpen: (r: Row) => void;
  onNew: (d: Date) => void;
  loading: boolean;
}) {
  const first = new Date(day.getFullYear(), day.getMonth(), 1);
  const start = addDays(first, -first.getDay());
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const weeks = days[35].getMonth() !== day.getMonth() ? 5 : 6;
  const picked = sortRows(onDay(rows, day));
  const names = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const swipe = useSwipe((n) => onPick(new Date(day.getFullYear(), day.getMonth() + n, 1)));
  return (
    <div className="g-month-wrap">
      <div className="g-month" {...swipe}>
        {names.map((n, i) => (
          <div key={i} className="g-wd">
            {n}
          </div>
        ))}
        {days.slice(0, weeks * 7).map((d) => {
          const marks = onDay(rows, d).slice(0, 3);
          const out = d.getMonth() !== day.getMonth();
          return (
            <button
              key={d.getTime()}
              className={`g-day${out ? ' out' : ''}${sameDay(d, day) ? ' picked' : ''}${sameDay(d, now) ? ' today' : ''}`}
              onClick={() => (sameDay(d, day) ? undefined : onPick(d))}
              onDoubleClick={() => onNew(d)}
            >
              <span className="g-day-n">{d.getDate()}</span>
              <span className="g-marks">
                {marks.map((r) => (
                  <i key={`${r.id}-${r.l}`} style={{ background: colorFor(r) }} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <div className="g-day-head">
        <span>{dayName(day)}</span>
        <button className="link-btn" onClick={() => onNew(day)}>
          Add Event
        </button>
      </div>
      <div className="list g-agenda">
        {loading && (
          <div className="empty">
            <span className="spinner dark" />
          </div>
        )}
        {!loading && !picked.length && <div className="g-muted center">No events</div>}
        {picked.map((r) => (
          <EventRow key={`${r.id}-${r.l}`} r={r} color={colorFor(r)} onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}

function EventRow({ r, color, onOpen }: { r: Row; color: string; onOpen: (r: Row) => void }) {
  const { start, end } = api.rowSpan(r);
  return (
    <button className="row g-event" onClick={() => onOpen(r)}>
      <span className="g-event-bar" style={{ background: color }} />
      <div className="row-main">
        <div className="row-title">{r.meta.name || 'New Event'}</div>
        {r.meta.location && <div className="row-sub">{r.meta.location}</div>}
      </div>
      <div className="g-event-time">
        {r.cat === 'allday' ? (
          'all-day'
        ) : (
          <>
            <span>{timeText(start)}</span>
            <span className="dim">{timeText(end)}</span>
          </>
        )}
      </div>
    </button>
  );
}

// ── a day, hour by hour ─────────────────────────────────────────────

function DayView({
  day,
  rows,
  now,
  colorFor,
  onOpen,
  onNew,
  onSwipe,
}: {
  day: Date;
  rows: Row[];
  now: Date;
  colorFor: (r: Row) => string;
  onOpen: (r: Row) => void;
  onNew: (d: Date, allDay?: boolean) => void;
  onSwipe: (n: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const todays = onDay(rows, day);
  const allDay = todays.filter((r) => r.cat === 'allday');
  const timed = todays.filter((r) => r.cat !== 'allday');
  const swipe = useSwipe(onSwipe);

  useEffect(() => {
    // open on the morning, or on now
    const h = sameDay(day, new Date()) ? Math.max(0, new Date().getHours() - 1) : 8;
    scroller.current?.scrollTo({ top: h * HOUR });
  }, [day.getTime()]);

  // side by side where they overlap
  const placed = useMemo(() => {
    const a = startOfDay(day).getTime();
    const items = timed
      .map((r) => {
        const { start, end } = api.rowSpan(r);
        const top = Math.max(0, (start.getTime() - a) / 6e4);
        const bottom = Math.min(24 * 60, (end.getTime() - a) / 6e4);
        return { r, top, bottom: Math.max(bottom, top + 20), col: 0, cols: 1 };
      })
      .sort((x, y) => x.top - y.top || y.bottom - x.bottom);
    const groups: (typeof items)[] = [];
    let cur: typeof items = [];
    let reach = -1;
    for (const it of items) {
      if (it.top >= reach && cur.length) {
        groups.push(cur);
        cur = [];
      }
      cur.push(it);
      reach = Math.max(reach, it.bottom);
    }
    if (cur.length) groups.push(cur);
    for (const g of groups) {
      const ends: number[] = [];
      for (const it of g) {
        let c = ends.findIndex((e) => e <= it.top);
        if (c < 0) {
          c = ends.length;
          ends.push(0);
        }
        ends[c] = it.bottom;
        it.col = c;
      }
      g.forEach((it) => (it.cols = ends.length));
    }
    return items;
  }, [timed, day]);

  const nowTop = sameDay(day, now) ? ((now.getTime() - startOfDay(now).getTime()) / 6e4 / 60) * HOUR : null;

  return (
    <div className="g-dayview" {...swipe}>
      {allDay.length > 0 && (
        <div className="g-allday">
          <span className="g-allday-label">all-day</span>
          <div className="g-allday-items">
            {allDay.map((r) => (
              <button
                key={`${r.id}-${r.l}`}
                className="g-chip"
                style={{ background: `${colorFor(r)}26`, borderColor: colorFor(r) }}
                onClick={() => onOpen(r)}
              >
                {r.meta.name || 'New Event'}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="g-hours" ref={scroller}>
        <div
          className="g-hours-inner"
          style={{ height: 24 * HOUR }}
          onClick={(e) => {
            if (e.target !== e.currentTarget) return;
            const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
            const m = Math.floor((y / HOUR) * 4) * 15;
            onNew(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, m));
          }}
        >
          {Array.from({ length: 24 }, (_, h) => (
            <div key={h} className="g-hour" style={{ top: h * HOUR }}>
              <span>{h === 0 ? '' : new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' })}</span>
            </div>
          ))}
          {placed.map(({ r, top, bottom, col, cols }) => {
            const { start } = api.rowSpan(r);
            const h = ((bottom - top) / 60) * HOUR;
            return (
              <button
                key={`${r.id}-${r.l}`}
                className="g-block"
                style={{
                  top: (top / 60) * HOUR,
                  height: Math.max(22, h - 2),
                  left: `calc(56px + (100% - 62px) * ${col / cols})`,
                  width: `calc((100% - 62px) / ${cols} - 2px)`,
                  background: `${colorFor(r)}26`,
                  borderLeftColor: colorFor(r),
                }}
                onClick={() => onOpen(r)}
              >
                <b className={h < 40 ? 'ellipsis' : ''}>{r.meta.name || 'New Event'}</b>
                {h >= 40 && (
                  <span className="ellipsis">
                    {timeText(start)}
                    {r.meta.location ? ` · ${r.meta.location}` : ''}
                  </span>
                )}
              </button>
            );
          })}
          {nowTop !== null && <div className="g-now" style={{ top: nowTop }} />}
        </div>
      </div>
    </div>
  );
}

// ── upcoming, day by day ────────────────────────────────────────────

function ListView({
  rows,
  colorFor,
  onOpen,
  loading,
}: {
  rows: Row[];
  colorFor: (r: Row) => string;
  onOpen: (r: Row) => void;
  loading: boolean;
}) {
  const days = useMemo(() => {
    const out: { day: Date; rows: Row[] }[] = [];
    const today = startOfDay(new Date());
    for (let i = 0; i < 90; i++) {
      const d = addDays(today, i);
      const rs = sortRows(onDay(rows, d));
      if (rs.length) out.push({ day: d, rows: rs });
    }
    return out;
  }, [rows]);
  return (
    <div className="list g-agenda">
      {loading && (
        <div className="empty">
          <span className="spinner dark" />
        </div>
      )}
      {!loading && !days.length && <div className="empty">Nothing in the next three months</div>}
      {days.map(({ day, rows }) => (
        <div key={day.getTime()}>
          <div className="app-letter g-list-day">{dayName(day)}</div>
          {rows.map((r) => (
            <EventRow key={`${r.id}-${r.l}`} r={r} color={colorFor(r)} onOpen={onOpen} />
          ))}
        </div>
      ))}
    </div>
  );
}

// ── an event ────────────────────────────────────────────────────────

const REPEAT_NAME: Record<string, string> = {
  daily: 'Every day',
  weekly: 'Every week',
  monthly: 'Every month',
  yearly: 'Every year',
};

function EventSheet({
  row,
  cal,
  color,
  onClose,
  onEdit,
  onDelete,
}: {
  row: Row;
  cal?: Cal;
  color: string;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const ro = !!cal?.readonly;
  return (
    <Sheet onClose={onClose}>
      <div className="g-ev">
        <div className="g-ev-title">
          <span className="g-ev-dot" style={{ background: color }} />
          {row.meta.name || 'New Event'}
        </div>
        {row.meta.location && <div className="g-ev-line">{row.meta.location}</div>}
        <div className="g-ev-when">{whenText(row)}</div>
        {REPEAT_NAME[row.kind] && <div className="g-ev-line dim">{REPEAT_NAME[row.kind]}</div>}
        {cal && <div className="g-ev-line dim">{cal.name}</div>}
        {row.meta.note && <div className="g-ev-note">{row.meta.note}</div>}
      </div>
      {!ro && (
        <div className="g-ev-actions">
          <button className="btn ghost" onClick={onEdit}>
            <Icon name="edit" size={16} /> Edit
          </button>
          <button className="btn danger" onClick={onDelete}>
            <Icon name="trash" size={16} /> Delete
          </button>
        </div>
      )}
    </Sheet>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeValue = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const withDate = (d: Date, v: string) => {
  const [y, m, day] = v.split('-').map(Number);
  if (!y) return d;
  return new Date(y, m - 1, day, d.getHours(), d.getMinutes());
};
const withTime = (d: Date, v: string) => {
  const [h, m] = v.split(':').map(Number);
  if (Number.isNaN(h)) return d;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m);
};

const ALERTS: { v: number | null; name: string }[] = [
  { v: null, name: 'None' },
  { v: 0, name: 'At time of event' },
  { v: 5, name: '5 minutes before' },
  { v: 15, name: '15 minutes before' },
  { v: 30, name: '30 minutes before' },
  { v: 60, name: '1 hour before' },
  { v: 1440, name: '1 day before' },
];

function EventEditor({
  target,
  cals,
  onClose,
  onSaved,
}: {
  target: EditTarget;
  cals: Cal[];
  onClose: () => void;
  onSaved: (d: Draft) => void;
}) {
  const writable = cals.filter((c) => !c.readonly);
  const [d, setD] = useState<Draft | null>(() =>
    target.kind === 'new'
      ? {
          name: '',
          location: '',
          note: '',
          cal: writable.find((c) => c.id === 'default')?.id ?? writable[0]?.id ?? 'default',
          allDay: target.allDay,
          start: target.start,
          end: target.end,
          repeat: 'none',
          alert: null,
        }
      : null
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // an edit reads the whole event: a series' own start, not this occurrence's
  useEffect(() => {
    if (target.kind !== 'edit') return;
    const r = target.row;
    api
      .detail(r.id, r.cal, r.idx)
      .then((ev) => {
        const at = typeof ev.args?.at === 'number' ? ev.args.at : 0;
        let start: Date;
        let end: Date;
        if (ev.cat === 'allday') {
          const s = new Date(ev.start_ms);
          start = new Date(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
          end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + Math.max(1, ev.span_days ?? 1) - 1);
        } else {
          const wall = ev.start_ms + (ev.kind === 'once' ? 0 : at * 6e4);
          start = new Date(api.instantOf(wall, ev.zone));
          end = new Date(start.getTime() + (ev.dur_min ?? 60) * 6e4);
        }
        const before = ev.alarms?.find((a: any) => a.kind === 'before');
        setD({
          name: ev.meta?.name ?? '',
          location: ev.meta?.location ?? '',
          note: typeof ev.meta?.note === 'string' ? ev.meta.note : '',
          cal: ev.cal ?? r.cal,
          allDay: ev.cat === 'allday',
          start,
          end,
          repeat: api.repeatOf(ev.kind),
          alert: before ? Math.round((before as any).s / 60) : null,
        });
      })
      .catch((e) => setError(e?.message ?? 'The event could not be read.'));
  }, []);

  const set = (p: Partial<Draft>) => setD((x) => (x ? { ...x, ...p } : x));

  const save = async () => {
    if (!d) return;
    if (d.end < d.start) {
      setError('The event ends before it starts.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (target.kind === 'edit') await api.editEvent(target.row.id, target.row.cal, d);
      else await api.addEvent(d);
      onSaved(d);
    } catch (e: any) {
      setError(e?.message ?? 'It wasn’t saved.');
      setSaving(false);
    }
  };

  const repeatLabel = (r: Repeat) =>
    !d
      ? r
      : r === 'none'
      ? 'Never'
      : r === 'daily'
      ? 'Every day'
      : r === 'weekly'
      ? `Every ${d.start.toLocaleDateString([], { weekday: 'long' })}`
      : r === 'monthly'
      ? `Every month on the ${ordinal(d.start.getDate())}`
      : 'Every year';

  return (
    <Overlay onClose={onClose}>
      <Bar title={target.kind === 'edit' ? 'Edit Event' : 'New Event'} onBack={onClose}>
        <button className="btn small" disabled={!d || saving} onClick={save}>
          {saving ? 'Saving…' : target.kind === 'edit' ? 'Done' : 'Add'}
        </button>
      </Bar>
      {!d ? (
        <div className="empty">{error ?? <span className="spinner dark" />}</div>
      ) : (
        <div className="form">
          <input
            className="form-input title"
            placeholder="Title"
            value={d.name}
            autoFocus={target.kind === 'new'}
            onChange={(e) => set({ name: e.target.value })}
          />
          <input className="form-input" placeholder="Location" value={d.location} onChange={(e) => set({ location: e.target.value })} />
          <label className="g-toggle">
            <span>All-day</span>
            <input type="checkbox" checked={d.allDay} onChange={(e) => set({ allDay: e.target.checked })} />
          </label>
          <div className="g-when">
            <span className="field-label">Starts</span>
            <div className="g-when-row">
              <input
                className="form-input"
                type="date"
                value={dateValue(d.start)}
                onChange={(e) => {
                  const start = withDate(d.start, e.target.value);
                  const shift = start.getTime() - d.start.getTime();
                  set({ start, end: new Date(d.end.getTime() + shift) });
                }}
              />
              {!d.allDay && (
                <input
                  className="form-input"
                  type="time"
                  value={timeValue(d.start)}
                  onChange={(e) => {
                    const start = withTime(d.start, e.target.value);
                    const shift = start.getTime() - d.start.getTime();
                    set({ start, end: new Date(d.end.getTime() + shift) });
                  }}
                />
              )}
            </div>
            <span className="field-label">Ends</span>
            <div className="g-when-row">
              <input className="form-input" type="date" value={dateValue(d.end)} onChange={(e) => set({ end: withDate(d.end, e.target.value) })} />
              {!d.allDay && (
                <input className="form-input" type="time" value={timeValue(d.end)} onChange={(e) => set({ end: withTime(d.end, e.target.value) })} />
              )}
            </div>
          </div>
          <span className="field-label">Repeat</span>
          <select className="form-input" value={d.repeat} onChange={(e) => set({ repeat: e.target.value as Repeat })}>
            {(['none', 'daily', 'weekly', 'monthly', 'yearly'] as Repeat[]).map((r) => (
              <option key={r} value={r}>
                {repeatLabel(r)}
              </option>
            ))}
          </select>
          {!d.allDay && (
            <>
              <span className="field-label">Alert</span>
              <select
                className="form-input"
                value={d.alert === null ? 'none' : String(d.alert)}
                onChange={(e) => set({ alert: e.target.value === 'none' ? null : Number(e.target.value) })}
              >
                {ALERTS.map((a) => (
                  <option key={a.name} value={a.v === null ? 'none' : String(a.v)}>
                    {a.name}
                  </option>
                ))}
              </select>
            </>
          )}
          {writable.length > 1 && (
            <>
              <span className="field-label">Calendar</span>
              <select className="form-input" value={d.cal} onChange={(e) => set({ cal: e.target.value })}>
                {writable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </>
          )}
          <textarea className="form-input g-notes" placeholder="Notes" value={d.note} onChange={(e) => set({ note: e.target.value })} />
          {error && <div className="g-error">{error}</div>}
        </div>
      )}
    </Overlay>
  );
}

// ── calendars ───────────────────────────────────────────────────────

function CalendarsSheet({
  cals,
  hidden,
  onToggle,
  onClose,
  onChanged,
}: {
  cals: Cal[];
  hidden: string[];
  onToggle: (id: string) => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState<Cal | 'new' | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState(api.PALETTE[4]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useBack(!!editing, () => setEditing(null));

  const begin = (c: Cal | 'new') => {
    setEditing(c);
    setName(c === 'new' ? '' : c.name);
    setColor(c === 'new' ? api.PALETTE[(cals.length + 4) % api.PALETTE.length] : api.colorOf(c.color));
    setError(null);
  };

  const save = async () => {
    if (!name.trim() || !editing) return;
    setBusy(true);
    try {
      if (editing === 'new') {
        const id = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `cal-${Date.now().toString(36)}`;
        await api.addCalendar(cals.some((c) => c.id === id) ? `${id}-${Date.now().toString(36)}` : id, name.trim(), color);
      } else await api.editCalendar(editing.id, name.trim(), color);
      setEditing(null);
      onChanged();
    } catch (e: any) {
      setError(e?.message ?? 'It wasn’t saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet onClose={onClose}>
      {editing ? (
        <div className="g-calform">
          <div className="sheet-note">{editing === 'new' ? 'New Calendar' : 'Edit Calendar'}</div>
          <input className="form-input" placeholder="Name" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
          <div className="g-palette">
            {api.PALETTE.map((p) => (
              <button key={p} aria-label={p} className={color === p ? 'on' : ''} style={{ background: p }} onClick={() => setColor(p)} />
            ))}
          </div>
          {error && <div className="g-error">{error}</div>}
          <div className="g-ev-actions">
            {editing !== 'new' && editing.id !== 'default' && (
              <button
                className="btn danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await api.deleteCalendar(editing.id);
                    setEditing(null);
                    onChanged();
                  } catch (e: any) {
                    setError(e?.message ?? 'It wasn’t deleted.');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Delete
              </button>
            )}
            <span style={{ flex: 1 }} />
            <button className="btn ghost" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button className="btn" disabled={busy || !name.trim()} onClick={save}>
              {editing === 'new' ? 'Add' : 'Save'}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="sheet-note">Calendars</div>
          {cals.map((c) => (
            <div key={c.id} className="g-calrow">
              <button className="sheet-item g-calrow-main" onClick={() => onToggle(c.id)}>
                <span
                  className={`g-check round${hidden.includes(c.id) ? '' : ' on'}`}
                  style={hidden.includes(c.id) ? { borderColor: api.colorOf(c.color) } : { background: api.colorOf(c.color), borderColor: api.colorOf(c.color) }}
                >
                  {!hidden.includes(c.id) && <Icon name="check" size={12} />}
                </span>
                {c.name}
              </button>
              {!c.readonly && (
                <button className="icon-btn" aria-label={`Edit ${c.name}`} onClick={() => begin(c)}>
                  <Icon name="edit" size={18} />
                </button>
              )}
            </div>
          ))}
          <button className="sheet-item" onClick={() => begin('new')}>
            <Icon name="plus" size={20} /> Add Calendar
          </button>
        </>
      )}
    </Sheet>
  );
}

/** A sideways swipe: -1 back, 1 forward. */
function useSwipe(onSwipe: (n: number) => void) {
  const at = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (e: React.TouchEvent) => {
      at.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const a = at.current;
      at.current = null;
      if (!a) return;
      const dx = e.changedTouches[0].clientX - a.x;
      const dy = e.changedTouches[0].clientY - a.y;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx < 0 ? 1 : -1);
    },
  };
}

function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}
