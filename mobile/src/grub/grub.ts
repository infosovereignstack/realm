import { useEffect, useRef, useState } from 'react';

import { getOur } from '../data';
import { scry, Ship } from '../ship';

/**
 * Mail, Calendar and Forum reach their apps inside Grubbery on the ship
 * through the native side (Grubbery.java), which holds the login, as the
 * desktop's GrubberyService does.
 */

export type GrubResponse = {
  status: number;
  ok: boolean;
  /** parsed JSON, or text when the answer isn't JSON */
  data: any;
  /** where a redirect went (the forum's forms answer 303) */
  location?: string;
};

export type GrubApp = 'auspex' | 'calendar' | 'lattice';
export type AppState = 'ready' | 'missing' | 'unapproved' | 'offline';
export type GrubberyStatus = {
  grubbery: boolean;
  apps: Record<GrubApp, AppState>;
};

export class GrubError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const answer = (r: { status: number; text: string; contentType?: string; location?: string }): GrubResponse => {
  let data: any = r.text;
  if ((r.contentType ?? '').includes('json') || /^\s*[[{]/.test(r.text ?? '')) {
    try {
      data = JSON.parse(r.text);
    } catch {
      data = r.text;
    }
  }
  return {
    status: r.status,
    ok: (r.status >= 200 && r.status < 300) || r.status === 303,
    data,
    location: r.location,
  };
};

type Opts = {
  json?: unknown;
  form?: Record<string, string>;
  method?: 'GET' | 'POST';
};

/** Like grub(), but hands back the whole answer (status, Location). */
export const grubRaw = async (path: string, opts: Opts = {}): Promise<GrubResponse> => {
  let body: string | undefined;
  let contentType: string | undefined;
  if (opts.json !== undefined) {
    body = JSON.stringify(opts.json);
    contentType = 'application/json';
  } else if (opts.form) {
    body = new URLSearchParams(opts.form).toString();
    contentType = 'application/x-www-form-urlencoded';
  }
  try {
    const r = await Ship.http({
      method: opts.method ?? (body !== undefined ? 'POST' : 'GET'),
      path,
      body,
      contentType,
    });
    return answer(r);
  } catch (e: any) {
    return { status: 0, ok: false, data: { error: e?.message ?? 'offline' } };
  }
};

const reason = (r: GrubResponse) => {
  const d = r.data;
  if (d && typeof d === 'object' && typeof d.error === 'string') return d.error;
  if (r.status === 0) return 'Your ship is not answering.';
  if (typeof d === 'string' && d.length < 200 && d.trim() && !d.includes('<')) return d.trim();
  return `The ship answered ${r.status}.`;
};

export const grub = async <T = any>(path: string, opts: Opts = {}): Promise<T> => {
  const r = await grubRaw(path, opts);
  if (!r.ok) throw new GrubError(reason(r), r.status);
  return r.data as T;
};

/** Raw bytes (an attachment), as base64. */
export const upload = async (path: string, base64: string): Promise<GrubResponse> => {
  try {
    return answer(
      await Ship.http({
        method: 'POST',
        path,
        bodyBase64: base64,
        contentType: 'application/octet-stream',
      })
    );
  } catch (e: any) {
    return { status: 0, ok: false, data: { error: e?.message ?? 'offline' } };
  }
};

// ── live changes: Grubbery's /keep streams ───────────────────────────

type KeepFn = (e: { event: string; data: string }) => void;
const keepFns = new Map<string, KeepFn>();
let keepWired = false;
let keepSeq = 0;

/**
 * Calls `onChange` whenever the Grubbery file at `path` changes. Each
 * connection's first frame is the value as it stands; the first one ever
 * is skipped, and a reconnect's counts (changes may have been missed).
 */
export const useKeep = (path: string | null, onChange: () => void) => {
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    if (!path) return;
    if (!keepWired) {
      keepWired = true;
      Ship.addListener('keep', (e) => keepFns.get(e.id)?.(e));
    }
    const id = `keep-${Date.now().toString(36)}-${++keepSeq}`;
    let frames = 0;
    keepFns.set(id, () => {
      frames += 1;
      if (frames > 1) cb.current();
    });
    Ship.keepOpen({ id, path }).catch(() => undefined);
    return () => {
      keepFns.delete(id);
      Ship.keepClose({ id }).catch(() => undefined);
    };
  }, [path]);
};

// ── is the app there? ───────────────────────────────────────────────

const probe = async (path: string): Promise<AppState> => {
  const r = await grubRaw(path);
  if (r.status === 0) return 'offline';
  if (r.ok) return 'ready';
  // Grubbery answers a route nobody has bound (not built, or not allowed yet)
  return r.status === 503 ? 'unapproved' : 'missing';
};

const PROBES: Record<GrubApp, string> = {
  auspex: '/apps/auspex/api/whoami',
  calendar: '/apps/calendar/config.json',
  lattice: '/apps/lattice/forum',
};

let lastStatus: Partial<Record<GrubApp, AppState>> = {};
let lastGrubbery: boolean | null = null;

export const appStatus = async (app: GrubApp) => {
  const [state, pikes] = await Promise.all([
    probe(PROBES[app]),
    lastGrubbery === null ? scry<any>('hood', '/kiln/pikes') : Promise.resolve(null),
  ]);
  if (pikes) lastGrubbery = !!pikes.grubbery;
  lastStatus[app] = state;
  return { state, grubbery: !!lastGrubbery || state === 'ready' };
};

/** Where an app stands; looks again on `check()`. */
export const useAppStatus = (app: GrubApp) => {
  const [state, setState] = useState<AppState | null>(lastStatus[app] ?? null);
  const [grubbery, setGrubbery] = useState<boolean>(lastGrubbery ?? true);
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      const r = await appStatus(app);
      setState(r.state);
      setGrubbery(r.grubbery);
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    check();
  }, []);
  return { state, grubbery, checking, check };
};

/** Grubbery's own pages, for its permits. */
export const forgetStatus = () => {
  lastStatus = {};
  lastGrubbery = null;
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

export const our = () => getOur();

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** Mail-style short time: 9:41 AM today, Yesterday, Tuesday, 12/3/26. */
export const shortTime = (ms: number) => {
  const d = new Date(ms);
  const now = new Date();
  if (sameDay(d, now)) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return 'Yesterday';
  const week = new Date(now);
  week.setDate(now.getDate() - 6);
  if (d > week) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], { month: 'numeric', day: 'numeric', year: '2-digit' });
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

/** Relative, for forum posts. */
export const ago = (ms: number) => {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
};

export const bytes = (n: number) => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

/** A file's bytes as base64, for the bridge. */
export const fileBase64 = (f: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result ?? '');
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.onerror = () => reject(r.error ?? new Error('could not read the file'));
    r.readAsDataURL(f);
  });
