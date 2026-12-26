import { makeAutoObservable, observable, runInAction } from 'mobx';

// What this device prefers. Kino runs in any browser logged in to the
// ship, so none of this is kept on the ship.

const KEY = 'kino-settings';

/** where a film everyone received first is kept */
export type Keep = 'no' | 'downloads' | 'desktop' | 'folder';

/** What you type to stop restreaming. */
export const SEED = 'The swarm only survives if you seed.';

const EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'mkv'];
/** The host names the file, so it's only ever saved as a video, in the folder. */
export const safeName = (raw: string) => {
  const name = raw.replace(/[\u0000-\u001f\u007f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/^[.\s]+/, '').trim();
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  const known = EXTENSIONS.includes(ext);
  const base = (known ? name.slice(0, dot) : name).trim().slice(0, 120) || 'Film';
  return { base, ext: known ? ext : 'mp4' };
};

// the chosen folder is a handle, which only IndexedDB can keep
const db = <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('kino', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keep');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const r = work(open.result.transaction('keep', mode).objectStore('keep'));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    };
  });

const picker = (window as any).showDirectoryPicker as
  | ((o: { id?: string; mode?: string; startIn?: string }) => Promise<any>)
  | undefined;

class Settings {
  compact = false;
  /** pass films on to others when the host can't keep up */
  restream = true;
  keep: Keep = 'no';
  /** the chosen folder's name, to show */
  folderName = '';
  private folder: any = null;
  /** a film waiting for a click, which the browser wants before it saves */
  waiting: { name: string; blob: Blob } | null = null;
  said: string | null = null;

  constructor() {
    makeAutoObservable<Settings, 'folder'>(this, { folder: observable.ref, waiting: observable.ref });
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
      this.compact = raw.compact === true;
      this.restream = raw.restream !== false;
      if (['downloads', 'desktop', 'folder'].includes(raw.keep)) this.keep = raw.keep;
      this.folderName = String(raw.folderName ?? '');
    } catch {
      // as new
    }
    this.look();
    if (this.keep === 'desktop' || this.keep === 'folder')
      db('readonly', (s) => s.get('folder')).then(
        (h) => runInAction(() => (this.folder = h ?? null)),
        () => {}
      );
  }

  private save() {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        compact: this.compact,
        restream: this.restream,
        keep: this.keep,
        folderName: this.folderName,
      })
    );
  }
  private look() {
    document.documentElement.classList.toggle('compact', this.compact);
  }

  setCompact(on: boolean) {
    this.compact = on;
    this.save();
    this.look();
  }

  setRestream(on: boolean) {
    this.restream = on;
    this.save();
  }

  /** Safari, Firefox and Realm on the phone can't write to a folder. */
  get canPick() {
    return !!picker;
  }

  /** Folders are picked in the browser's own window, so this needs a click. */
  async setKeep(keep: Keep) {
    if (keep === 'desktop' || keep === 'folder') {
      let folder: any;
      try {
        folder = await picker!({
          id: keep === 'desktop' ? 'kino-desktop' : 'kino-folder',
          mode: 'readwrite',
          startIn: keep === 'desktop' ? 'desktop' : 'videos',
        });
      } catch {
        return; // closed without picking
      }
      await db('readwrite', (s) => s.put(folder, 'folder')).catch(() => {});
      runInAction(() => {
        this.folder = folder;
        this.folderName = folder.name;
      });
    }
    runInAction(() => {
      this.keep = keep;
      this.save();
    });
  }

  /** A film arrived whole: keep it where this device's owner wants it. */
  async keepFilm(name: string, blob: Blob) {
    if (this.keep === 'no') return;
    if (this.keep === 'downloads') return this.download(name, blob);
    const ok = (await this.folder?.queryPermission?.({ mode: 'readwrite' }).catch(() => 'denied')) === 'granted';
    if (ok) await this.write(name, blob);
    else runInAction(() => (this.waiting = { name, blob }));
  }

  /** The click a new visit needs before the browser lets us write there again. */
  async saveWaiting() {
    const w = this.waiting;
    if (!w) return;
    this.waiting = null;
    const ok = (await this.folder?.requestPermission?.({ mode: 'readwrite' }).catch(() => 'denied')) === 'granted';
    if (ok) await this.write(w.name, w.blob);
    else this.download(w.name, w.blob);
  }

  dropWaiting() {
    this.waiting = null;
  }
  clearSaid() {
    this.said = null;
  }

  private download(name: string, blob: Blob) {
    const { base, ext } = safeName(name);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${base}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  }

  private async write(name: string, blob: Blob) {
    const { base, ext } = safeName(name);
    try {
      let file = `${base}.${ext}`;
      // never over a file that's there already
      for (let i = 2; await this.has(file); i += 1) file = `${base} (${i}).${ext}`;
      const out = await (await this.folder.getFileHandle(file, { create: true })).createWritable();
      await out.write(blob);
      await out.close();
      runInAction(() => (this.said = `Saved ${file} in ${this.folder.name}.`));
    } catch {
      runInAction(() => (this.said = `Kino couldn’t save the film in ${this.folderName}. Pick the folder again in Settings.`));
    }
  }

  private async has(file: string) {
    try {
      await this.folder.getFileHandle(file);
      return true;
    } catch (e: any) {
      if (e?.name === 'NotFoundError') return false;
      throw e;
    }
  }
}
export const settings = new Settings();
