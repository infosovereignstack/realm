import { grub, grubRaw } from '../Grubbery/grub';

/**
 * Calendar's API under /apps/calendar on the ship. Reads are JSON routes;
 * every change is a poke on the calendar's ball.
 *
 * Times: a timed row's l and r are real instants. An all-day row's l is
 * midnight UTC of its first day. A new event says its start as a wall
 * clock (written as if UTC) plus the zone that wall clock is in; Realm
 * always uses the computer's own zone.
 */

const BASE = '/apps/calendar';

export type Config = {
  title: string;
  horizon_days: number;
  ball: string;
  ship: string;
  lead_min: number;
  zone: string | null;
};

export type Cal = {
  id: string;
  name: string;
  color: string;
  count: number;
  readonly: boolean;
  kind: string;
};

export type Alarm =
  | { kind: 'before'; s: number; desc: string }
  | Record<string, any>;

export type Row = {
  id: string;
  cal: string;
  cat: 'timed' | 'allday' | 'todo' | 'date';
  kind: string;
  idx: number;
  l: number;
  r: number;
  all: boolean;
  done: boolean;
  alarms: Alarm[];
  meta: {
    name?: string;
    location?: string;
    note?: string | null;
    color?: string;
    tags?: string[];
    ships?: any[];
  };
};

export type EventDetail = {
  id: string;
  cal: string;
  cat: 'timed' | 'allday' | 'todo' | 'date';
  kind: string;
  start_ms: number;
  zone: string | null;
  dur_min?: number;
  span_days?: number;
  count: number;
  until_ms?: number;
  args: Record<string, any>;
  alarms: Alarm[];
  meta: Row['meta'];
};

export const localZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

let cfg: Config | null = null;
export const config = async () => {
  cfg = await grub<Config>(`${BASE}/config.json`);
  return cfg;
};

export const calendars = async () => {
  const cs = await grub<Cal[]>(`${BASE}/calendars.json`);
  return Array.isArray(cs) ? cs : [];
};

export const window_ = async (from: number, to: number) => {
  const w = await grub<{ rows: Row[] }>(
    `${BASE}/window.json?from=${from}&to=${to}`
  );
  return (w?.rows ?? []).filter((r) => r.cat === 'timed' || r.cat === 'allday');
};

export const detail = (id: string, cal: string, idx = 0) =>
  grub<EventDetail>(
    `${BASE}/event.json?id=${encodeURIComponent(id)}&cal=${encodeURIComponent(
      cal
    )}&idx=${idx}`
  );

const poke = async (body: Record<string, unknown>) => {
  if (!cfg) await config();
  const r = await grubRaw(
    `/grubbery/api/poke/${cfg!.ball}/calendar.calendar?blot=/json`,
    {
      json: body,
    }
  );
  if (!r.ok) {
    throw new Error(
      r.status === 0
        ? 'Your ship is not answering.'
        : `The ship refused the change (${r.status}).`
    );
  }
};

/** The ship shows times in the zone set here; Realm sets the computer's. */
export const setZone = (zone: string) => poke({ action: 'config', zone });

export const WD = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export type Draft = {
  name: string;
  location: string;
  note: string;
  cal: string;
  allDay: boolean;
  /** local wall-clock start and end */
  start: Date;
  end: Date;
  repeat: Repeat;
  /** minutes before the start, or null for none */
  alert: number | null;
};

const wallUTC = (d: Date, withTime: boolean) =>
  withTime
    ? Date.UTC(
        d.getFullYear(),
        d.getMonth(),
        d.getDate(),
        d.getHours(),
        d.getMinutes()
      )
    : Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());

const dayIndex = (d: Date) => (d.getDay() + 6) % 7;

const body = (d: Draft) => {
  const kind = d.repeat === 'none' ? 'once' : d.repeat;
  const at = d.allDay ? 0 : d.start.getHours() * 60 + d.start.getMinutes();
  const args: Record<string, any> =
    kind === 'once'
      ? {}
      : kind === 'daily'
      ? { at }
      : kind === 'weekly'
      ? { days: [WD[dayIndex(d.start)]], at }
      : kind === 'monthly'
      ? { day: d.start.getDate(), at }
      : { month: d.start.getMonth() + 1, day: d.start.getDate(), at };
  const meta: Record<string, any> = { name: d.name.trim() || 'New Event' };
  if (d.location.trim()) meta.location = d.location.trim();
  if (d.note.trim()) meta.note = d.note.trim();
  const b: Record<string, any> = {
    cat: d.allDay ? 'allday' : 'timed',
    meta,
    cal: d.cal,
    kind,
    args,
    alarms:
      d.alert === null ? [] : [{ kind: 'before', s: d.alert * 60, desc: '' }],
  };
  if (d.allDay) {
    b.start_ms = wallUTC(d.start, false);
    const days = Math.round((wallUTC(d.end, false) - b.start_ms) / 864e5) + 1;
    b.span_days = Math.max(1, days);
  } else {
    // a repeating event's time of day rides in args.at
    b.start_ms = wallUTC(d.start, kind === 'once');
    b.zone = localZone();
    b.fin = 'dur';
    b.dur_min = Math.max(
      5,
      Math.round((d.end.getTime() - d.start.getTime()) / 6e4)
    );
  }
  return b;
};

export const addEvent = (d: Draft) =>
  poke({
    action: 'add-event',
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}@${
      cfg?.ship ?? 'realm'
    }`,
    ...body(d),
  });

/** Changes the whole event (every occurrence of a series). */
export const editEvent = (id: string, home: string, d: Draft) =>
  poke({ action: 'edit-event', id, home, ...body(d) });

export const deleteEvent = (id: string, home: string) =>
  poke({ action: 'del-event', id, home });

/** Drops one occurrence of a series; `l` is that occurrence's row.l. */
export const skipOccurrence = (id: string, home: string, l: number) =>
  poke({ action: 'skip-at', id, home, start_ms: l });

export const addCalendar = (id: string, name: string, color: string) =>
  poke({ action: 'add-calendar', id, name, color });

export const editCalendar = (id: string, name: string, color: string) =>
  poke({ action: 'edit-calendar', id, name, color });

export const deleteCalendar = (id: string) =>
  poke({ action: 'del-calendar', id });

/** A row's start and end as local Dates (all-day rows: local midnights). */
export const rowSpan = (r: Row) => {
  if (r.cat === 'allday') {
    const s = new Date(r.l);
    const start = new Date(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
    const e = new Date(Math.max(r.l, r.r - 1));
    const end = new Date(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
    return { start, end };
  }
  return { start: new Date(r.l), end: new Date(Math.max(r.r, r.l)) };
};

/** A wall clock in `zone`, given as if UTC, to the real instant. */
export const instantOf = (wallMs: number, zone: string | null) => {
  if (!zone || zone === 'none' || zone === 'UTC') return wallMs;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    return wallMs;
  }
  let guess = wallMs;
  for (let i = 0; i < 2; i += 1) {
    const p: Record<string, string> = {};
    fmt.formatToParts(guess).forEach((x) => {
      p[x.type] = x.value;
    });
    const seen = Date.UTC(
      +p.year,
      +p.month - 1,
      +p.day,
      +p.hour % 24,
      +p.minute
    );
    guess += wallMs - seen;
  }
  return guess;
};

export const repeatOf = (kind: string): Repeat =>
  (['daily', 'weekly', 'monthly', 'yearly'] as Repeat[]).includes(
    kind as Repeat
  )
    ? (kind as Repeat)
    : 'none';

export const PALETTE = [
  '#ff5a4f',
  '#ff9f0a',
  '#f5c400',
  '#34c759',
  '#3d8bff',
  '#8b5cf6',
  '#ff6bb5',
  '#8e8e93',
];

export const colorOf = (c?: string) =>
  c && /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#3d8bff';
