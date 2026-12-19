import { app, shell } from 'electron';
import log from 'electron-log';
import fs from 'fs';
import nodePath from 'path';

import AbstractService, { ServiceOptions } from '../../abstract.service';
import { APIConnection } from '../../api';

/**
 * GrubberyService
 *
 * Mail (Auspex), Calendar and the Lattice forum run inside Grubbery on the
 * ship, each answering a small JSON API under /apps/<name>. Realm's own
 * windows for them talk to those APIs through here: the main process holds
 * the ship's session cookie, so every request is the owner's.
 *
 * Only these apps' routes are reachable: a renderer can't use this to
 * reach anything else on the ship.
 */

const ALLOWED = [
  '/apps/auspex/',
  '/apps/calendar/',
  '/apps/lattice/',
  '/apps/grubbery/permits',
  '/grubbery/api/keep/',
  '/grubbery/api/poke/apps/shell/desks/calendar.desk/',
];

/** Where Grubbery and its stock apps come from. */
export const GRUBBERY_SOURCE = '~ricsul-bilwyt';

export type GrubApp = 'auspex' | 'calendar' | 'lattice';

export type GrubberyStatus = {
  /** %grubbery is installed and running */
  grubbery: boolean;
  /** each app answers its API */
  apps: Record<GrubApp, 'ready' | 'missing' | 'unapproved' | 'offline'>;
};

export type GrubResponse = {
  status: number;
  ok: boolean;
  /** parsed JSON, or text when the answer isn't JSON */
  data: any;
  /** where a redirect went (the forum's forms answer 303) */
  location?: string;
};

export type GrubberyUpdate =
  | { type: 'keep'; key: string; event: string; data: string }
  | { type: 'keep-closed'; key: string }
  | { type: 'status'; payload: GrubberyStatus };

/**
 * A response body's chunks, whichever fetch made it: the main process's
 * fetch is node-fetch, whose body is a Node stream, not a web stream.
 */
async function* chunks(body: any): AsyncGenerator<Uint8Array> {
  if (typeof body?.getReader === 'function') {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  }
  for await (const c of body as AsyncIterable<Uint8Array | string>) {
    yield typeof c === 'string' ? new TextEncoder().encode(c) : c;
  }
}

const allowed = (path: string) =>
  ALLOWED.some((p) => path.startsWith(p)) && !path.includes('..');

export class GrubberyService extends AbstractService<GrubberyUpdate> {
  private keeps = new Map<string, AbortController>();

  constructor(options?: ServiceOptions) {
    super('grubberyService', options);
  }

  private _conduit() {
    return APIConnection.getInstance().conduit;
  }

  private async _fetch(path: string, init: RequestInit = {}) {
    const conduit = this._conduit();
    const go = () =>
      fetch(`${conduit.shipUrl}${path}`, {
        redirect: 'manual',
        ...init,
        headers: { ...(init.headers as any), Cookie: conduit.cookie ?? '' },
      });
    let res = await go();
    if (res.status === 403 || res.status === 401) {
      // a session that lapsed: Eyre answers the owner gate with 403
      await (conduit as any).refreshCookie?.();
      res = await go();
    }
    return res;
  }

  private async _answer(res: Response): Promise<GrubResponse> {
    const text = await res.text();
    let data: any = text;
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('json') || /^\s*[[{]/.test(text)) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return {
      status: res.status,
      ok: res.ok || res.status === 303,
      data,
      location: res.headers.get('location') ?? undefined,
    };
  }

  /** GET or POST one of the apps' routes. `form` sends a urlencoded body. */
  public async request(args: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    path: string;
    json?: unknown;
    form?: Record<string, string>;
  }): Promise<GrubResponse> {
    if (!allowed(args.path)) {
      return { status: 400, ok: false, data: { error: 'not an app route' } };
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    let body: string | undefined;
    if (args.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(args.json);
    } else if (args.form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(args.form).toString();
    }
    try {
      const res = await this._fetch(args.path, {
        method: args.method ?? (body ? 'POST' : 'GET'),
        headers,
        body,
      });
      return await this._answer(res);
    } catch (e: any) {
      return { status: 0, ok: false, data: { error: e?.message ?? 'offline' } };
    }
  }

  /** POST raw bytes (an attachment). */
  public async upload(args: {
    path: string;
    bytes: Uint8Array;
    contentType: string;
    headers?: Record<string, string>;
  }): Promise<GrubResponse> {
    if (!allowed(args.path)) {
      return { status: 400, ok: false, data: { error: 'not an app route' } };
    }
    try {
      const res = await this._fetch(args.path, {
        method: 'POST',
        headers: {
          'Content-Type': args.contentType || 'application/octet-stream',
          Accept: 'application/json',
          ...(args.headers ?? {}),
        },
        body: Buffer.from(args.bytes),
      });
      return await this._answer(res);
    } catch (e: any) {
      return { status: 0, ok: false, data: { error: e?.message ?? 'offline' } };
    }
  }

  /** GET bytes (an attachment), as a data URL the renderer can show or save. */
  public async download(path: string): Promise<{
    ok: boolean;
    status: number;
    dataUrl?: string;
    type?: string;
    /** the name the ship gave in Content-Disposition (sanitised there) */
    name?: string;
  }> {
    if (!allowed(path)) return { ok: false, status: 400 };
    try {
      const res = await this._fetch(path, { headers: { Accept: '*/*' } });
      if (!res.ok) return { ok: false, status: res.status };
      const type =
        res.headers.get('content-type') ?? 'application/octet-stream';
      const buf = Buffer.from(await res.arrayBuffer());
      const disp = res.headers.get('content-disposition') ?? '';
      const name = /;\s*filename="([^"]*)"/.exec(disp)?.[1] || undefined;
      return {
        ok: true,
        status: res.status,
        type,
        name,
        dataUrl: `data:${type};base64,${buf.toString('base64')}`,
      };
    } catch {
      return { ok: false, status: 0 };
    }
  }

  /** Files saveFile wrote: the only ones reveal() and openFile() will touch. */
  private saved = new Set<string>();

  /**
   * Fetches an attachment and writes it to the Downloads folder, as Mail
   * does, under a name that doesn't overwrite anything already there.
   */
  public async saveFile(
    path: string,
    name: string
  ): Promise<{ ok: boolean; status: number; file?: string }> {
    if (!allowed(path)) return { ok: false, status: 400 };
    try {
      const res = await this._fetch(path, { headers: { Accept: '*/*' } });
      if (!res.ok) return { ok: false, status: res.status };
      const buf = Buffer.from(await res.arrayBuffer());
      const base =
        nodePath.basename(name || 'attachment').replace(/[/\\:\0]/g, '_') ||
        'attachment';
      const dir = app.getPath('downloads');
      const ext = nodePath.extname(base);
      const stem = base.slice(0, base.length - ext.length);
      let file = nodePath.join(dir, base);
      for (let n = 2; fs.existsSync(file); n += 1) {
        file = nodePath.join(dir, `${stem} ${n}${ext}`);
      }
      await fs.promises.writeFile(file, buf);
      this.saved.add(file);
      return { ok: true, status: res.status, file };
    } catch (e) {
      log.warn('grubbery: save failed', e);
      return { ok: false, status: 0 };
    }
  }

  public reveal(file: string) {
    if (this.saved.has(file)) shell.showItemInFolder(file);
  }

  public async openFile(file: string) {
    if (this.saved.has(file)) await shell.openPath(file);
  }

  /**
   * Follows a Grubbery /keep stream (server-sent events) and relays each
   * frame as a 'keep' update under `key`. Reconnects with backoff, as
   * Auspex's own client does, until unkeep(key).
   */
  public async keep(key: string, path: string): Promise<boolean> {
    if (!allowed(path)) return false;
    this.unkeep(key);
    const ac = new AbortController();
    this.keeps.set(key, ac);
    let wait = 3000;
    const run = async () => {
      while (!ac.signal.aborted) {
        const began = Date.now();
        try {
          const res = await this._fetch(path, {
            headers: { Accept: 'text/event-stream' },
            signal: ac.signal,
          });
          if (!res.ok || !res.body) throw new Error(`keep ${res.status}`);
          const dec = new TextDecoder();
          let buf = '';
          for await (const value of chunks(res.body)) {
            buf += dec.decode(value, { stream: true });
            const frames = buf.split(/\r?\n\r?\n/);
            buf = frames.pop() ?? '';
            for (const f of frames) {
              const lines = f.split(/\r?\n/);
              const event =
                lines
                  .find((l) => l.startsWith('event:'))
                  ?.slice(6)
                  .trim() ?? '';
              const data = lines
                .filter((l) => l.startsWith('data:'))
                .map((l) => l.slice(5).trim())
                .join('\n');
              this.sendUpdate({ type: 'keep', key, event, data });
            }
          }
        } catch (e: any) {
          if (ac.signal.aborted) break;
          log.info('grubbery.service.ts: keep dropped', key, e?.message);
        }
        if (ac.signal.aborted) break;
        // a stream that held a while was a working one: start again from the floor
        if (Date.now() - began > 10000) wait = 3000;
        await new Promise((r) => setTimeout(r, wait * (0.5 + Math.random())));
        wait = Math.min(wait * 2, 30000);
      }
      this.sendUpdate({ type: 'keep-closed', key });
    };
    run();
    return true;
  }

  /** At logout: drop every stream. */
  public reset() {
    for (const ac of this.keeps.values()) ac.abort();
    this.keeps.clear();
  }

  public unkeep(key: string) {
    this.keeps.get(key)?.abort();
    this.keeps.delete(key);
  }

  /** Is Grubbery here, and does each app answer? */
  public async status(): Promise<GrubberyStatus> {
    const probe = async (path: string) => {
      const r = await this.request({ path });
      if (r.status === 0) return 'offline' as const;
      if (r.ok) return 'ready' as const;
      // grubbery answers a route nobody has bound (an app not built or not
      // permitted yet) with its own 404 or 503
      return r.status === 503 ? ('unapproved' as const) : ('missing' as const);
    };
    let grubbery = false;
    try {
      const desks = await this._conduit().scry({
        app: 'hood',
        path: '/kiln/pikes',
      });
      grubbery = !!desks?.grubbery;
    } catch {
      grubbery = false;
    }
    const [auspex, calendar, lattice] = await Promise.all([
      probe('/apps/auspex/api/whoami'),
      probe('/apps/calendar/config.json'),
      probe('/apps/lattice/forum'),
    ]);
    const st: GrubberyStatus = {
      grubbery: grubbery || auspex === 'ready' || calendar === 'ready',
      apps: { auspex, calendar, lattice },
    };
    this.sendUpdate({ type: 'status', payload: st });
    return st;
  }

  /** |install ~ricsul-bilwyt %grubbery: Grubbery sets up Mail, Calendar and Lattice itself. */
  public async installGrubbery(): Promise<boolean> {
    try {
      await this._conduit().poke({
        app: 'hood',
        mark: 'kiln-install',
        json: { ship: GRUBBERY_SOURCE, desk: 'grubbery', local: 'grubbery' },
      });
      return true;
    } catch (e) {
      log.error('grubbery.service.ts: kiln-install failed', e);
      return false;
    }
  }
}

export default GrubberyService;

export const grubberyPreload = GrubberyService.preload(
  new GrubberyService({ preload: true })
);
