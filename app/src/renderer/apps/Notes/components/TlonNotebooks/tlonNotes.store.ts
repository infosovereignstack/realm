import { makeAutoObservable, runInAction } from 'mobx';

import type { TlonNote, TlonNotebook } from 'os/services/ship/notes/notes.service';
import { NotesIPC } from 'renderer/stores/ipc';

/**
 * Notes from Tlon's Notes app (the ship's /notes, "Notebooks" in Realm),
 * shown read-only in Realm's Notes.
 */
class TlonNotesStore {
  notebooks: TlonNotebook[] = [];
  notes: Record<string, TlonNote[]> = {};
  open: Record<string, boolean> = {};
  loading: Record<string, boolean> = {};
  loaded = false;
  selected: TlonNote | null = null;

  constructor() {
    makeAutoObservable(this);
  }

  async loadNotebooks() {
    const list: TlonNotebook[] = await NotesIPC.getTlonNotebooks().catch(
      () => []
    );
    runInAction(() => {
      this.notebooks = [...list].sort((a, b) => a.title.localeCompare(b.title));
      this.loaded = true;
    });
  }

  async toggle(flag: string) {
    this.open[flag] = !this.open[flag];
    if (this.open[flag]) await this.loadNotes(flag);
  }

  async loadNotes(flag: string) {
    this.loading[flag] = true;
    const list: TlonNote[] = await NotesIPC.getTlonNotes(flag).catch(() => []);
    runInAction(() => {
      this.notes[flag] = list;
      this.loading[flag] = false;
    });
  }

  select(note: TlonNote | null) {
    this.selected = note;
  }
}

export const tlonNotes = new TlonNotesStore();
