import { useEffect, useRef, useState } from 'react';

import { GrubberyIPC } from 'renderer/stores/ipc';

/**
 * The renderer's side of Grubbery: Mail, Calendar and Forum reach their
 * apps on the ship through GrubberyService in the main process, which
 * holds the session.
 */

export type GrubResponse = {
  status: number;
  ok: boolean;
  data: any;
  location?: string;
};

export type AppState = 'ready' | 'missing' | 'unapproved' | 'offline';

export type GrubberyStatus = {
  grubbery: boolean;
  apps: Record<'auspex' | 'calendar' | 'lattice', AppState>;
};

export class GrubError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const reason = (r: GrubResponse) => {
  const d = r.data;
  if (d && typeof d === 'object' && typeof d.error === 'string') return d.error;
  if (r.status === 0) return 'Your ship is not answering.';
  if (typeof d === 'string' && d.length < 200 && d.trim()) return d.trim();
  return `The ship answered ${r.status}.`;
};

export const grub = async <T = any>(
  path: string,
  opts: {
    json?: unknown;
    form?: Record<string, string>;
    method?: 'GET' | 'POST';
  } = {}
): Promise<T> => {
  const r: GrubResponse = await GrubberyIPC.request({
    path,
    json: opts.json,
    form: opts.form,
    method: opts.method,
  });
  if (!r.ok) throw new GrubError(reason(r), r.status);
  return r.data as T;
};

/** Like grub(), but hands back the whole answer (status, Location). */
export const grubRaw = (
  path: string,
  opts: {
    json?: unknown;
    form?: Record<string, string>;
    method?: 'GET' | 'POST';
  } = {}
): Promise<GrubResponse> =>
  GrubberyIPC.request({
    path,
    json: opts.json,
    form: opts.form,
    method: opts.method,
  });

// ── one listener for every window ───────────────────────────────────

type Listener = (u: any) => void;
const listeners = new Set<Listener>();
let wired = false;
const wire = () => {
  if (wired) return;
  wired = true;
  GrubberyIPC.onUpdate((u: any) => listeners.forEach((l) => l(u)));
};
export const onGrubUpdate = (l: Listener) => {
  wire();
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

let keepSeq = 0;

/**
 * Calls `onChange` whenever the Grubbery file at `path` changes (its /keep
 * stream). The first frame is the current value, not a change, so it is
 * skipped; a reconnect calls `onChange` once, since changes may have been
 * missed while the stream was down.
 */
export const useKeep = (path: string | null, onChange: () => void) => {
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    if (!path) return;
    const key = `keep-${++keepSeq}`;
    let frames = 0;
    const off = onGrubUpdate((u) => {
      if (u?.key !== key) return;
      if (u.type === 'keep') {
        frames += 1;
        // the very first frame is the value as it stands; a later
        // connection's first frame may follow missed changes, so it counts
        if (frames === 1) return;
        cb.current();
      }
    });
    GrubberyIPC.keep(key, path);
    return () => {
      off();
      GrubberyIPC.unkeep(key);
    };
  }, [path]);
};

// ── is the app there? ───────────────────────────────────────────────

let lastStatus: GrubberyStatus | null = null;

export const useGrubberyStatus = () => {
  const [status, setStatus] = useState<GrubberyStatus | null>(lastStatus);
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      const st: GrubberyStatus = await GrubberyIPC.status();
      lastStatus = st;
      setStatus(st);
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    check();
  }, []);
  return { status, checking, check };
};

// ── small things every app needs ────────────────────────────────────

const SYL = '(?:[a-z]{6}|[a-z]{3})';
const SHIP_RE = new RegExp(`^~(?:${SYL}(?:-${SYL})*)$`);
const GROUPS = new Set([1, 2, 4, 8]);

/** A @p, by its shape: galaxy, star, planet, moon or comet. */
export const isShip = (s: string) => {
  if (!SHIP_RE.test(s)) return false;
  const parts = s.slice(1).split('-');
  if (!GROUPS.has(parts.length)) return false;
  return parts.length === 1 || parts.every((p) => p.length === 6);
};

/** "~sampel-palnet" from "sampel-palnet", " ~Sampel-Palnet ", etc. */
export const normalizeShip = (s: string) => {
  const t = s.trim().toLowerCase();
  if (!t) return '';
  return t.startsWith('~') ? t : `~${t}`;
};

export const our = () => (window as any).ship as string;

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** Mail-style short time: 9:41 AM today, Yesterday, Tuesday, 12/3/26. */
export const shortTime = (ms: number) => {
  const d = new Date(ms);
  const now = new Date();
  if (sameDay(d, now))
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return 'Yesterday';
  const week = new Date(now);
  week.setDate(now.getDate() - 6);
  if (d > week) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], {
    month: 'numeric',
    day: 'numeric',
    year: '2-digit',
  });
};

export const longTime = (ms: number) =>
  new Date(ms).toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/** Relative, for forum posts: "5m", "3h", "2d", then a date. */
export const ago = (ms: number) => {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
};

export const bytes = (n: number) => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};
