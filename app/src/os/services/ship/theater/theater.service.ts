import { app } from 'electron';
import log from 'electron-log';
import fs from 'fs';
import nodePath from 'path';
import { pathToFileURL } from 'url';

import AbstractService, { ServiceOptions } from '../../abstract.service';

/**
 * TheaterService
 *
 * Where a viewer keeps the host's film when a Theater gives everyone
 * their own copy. The renderer receives the file over WebRTC and writes
 * it here in large pieces; the copy plays from disk, so a film of any
 * size doesn't sit in memory. Copies live in the temp folder, are deleted
 * when the film or the Theater ends, and whatever a crash left behind is
 * swept at the next start.
 */
const ID = /^[0-9a-f]{16}$/;
/** room to spare on the disk beyond the film itself */
const SPARE = 1024 ** 3;

type Copy = { fh: fs.promises.FileHandle; path: string; size: number };

const dir = () => nodePath.join(app.getPath('temp'), 'realm-theater');

export class TheaterService extends AbstractService {
  private copies = new Map<string, Copy>();
  private done = new Map<string, string>();

  constructor(options?: ServiceOptions) {
    super('theaterService', options);
    if (options?.preload) return;
    try {
      fs.rmSync(dir(), { recursive: true, force: true });
    } catch (e) {
      log.warn('theater.service.ts: sweep failed', e);
    }
  }

  /** Make room for a copy: false and why if it can't be kept. */
  public async openCopy(
    id: string,
    name: string,
    size: number
  ): Promise<{ ok: boolean; why?: string }> {
    if (!ID.test(id) || !Number.isSafeInteger(size) || size <= 0)
      return { ok: false, why: 'bad request' };
    await this.dropCopy(id);
    try {
      await fs.promises.mkdir(dir(), { recursive: true });
      const st = await fs.promises.statfs(dir());
      if (st.bavail * st.bsize < size + SPARE)
        return { ok: false, why: 'no space' };
      const ext = nodePath.extname(String(name || '')).toLowerCase();
      const safe = /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '';
      const path = nodePath.join(dir(), `${id}${safe}`);
      const fh = await fs.promises.open(path, 'w');
      this.copies.set(id, { fh, path, size });
      return { ok: true };
    } catch (e) {
      log.warn('theater.service.ts: open failed', e);
      return { ok: false, why: 'disk' };
    }
  }

  /** Write one piece at its place in the file. */
  public async writeCopy(
    id: string,
    offset: number,
    data: Uint8Array
  ): Promise<boolean> {
    const c = this.copies.get(id);
    if (!c || !(data instanceof Uint8Array)) return false;
    if (offset < 0 || offset + data.byteLength > c.size) return false;
    try {
      await c.fh.write(data, 0, data.byteLength, offset);
      return true;
    } catch (e) {
      log.warn('theater.service.ts: write failed', e);
      return false;
    }
  }

  /** Close a finished copy; its file:// URL, or null if it's short. */
  public async finishCopy(id: string): Promise<string | null> {
    const c = this.copies.get(id);
    if (!c) return null;
    this.copies.delete(id);
    try {
      await c.fh.close();
      const st = await fs.promises.stat(c.path);
      if (st.size !== c.size) {
        await fs.promises.rm(c.path, { force: true });
        return null;
      }
      this.done.set(id, c.path);
      return pathToFileURL(c.path).href;
    } catch (e) {
      log.warn('theater.service.ts: finish failed', e);
      return null;
    }
  }

  public async dropCopy(id: string): Promise<void> {
    const c = this.copies.get(id);
    this.copies.delete(id);
    const path = c?.path ?? this.done.get(id);
    this.done.delete(id);
    try {
      await c?.fh.close();
    } catch (e) {
      // already closed
    }
    if (path) await fs.promises.rm(path, { force: true }).catch(() => {});
  }

  public async dropAll(): Promise<void> {
    const ids = [...this.copies.keys(), ...this.done.keys()];
    await Promise.all(ids.map((id) => this.dropCopy(id)));
  }
}

export default TheaterService;

// Generate preload
const theaterServiceInstance = TheaterService.preload(
  new TheaterService({ preload: true })
);

export const theaterPreload = {
  ...theaterServiceInstance,
};
