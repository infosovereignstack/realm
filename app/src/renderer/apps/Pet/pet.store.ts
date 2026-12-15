import { makeAutoObservable, runInAction } from 'mobx';

import type {
  PetNote,
  PetProfile,
  PetSettings,
  PetState,
  PetStatus,
  PetUpdate,
  PetVisit,
} from 'os/services/ship/pet/pet.service';
import { ChatIPC, PetIPC } from 'renderer/stores/ipc';

export const DEFAULT_SETTINGS: PetSettings = {
  kind: 'kitty',
  name: 'Little Kitty',
  color: '#151515',
  mischief: 'playful',
  enabled: false,
  quiet: false,
  visits: true,
};

/** Something a pet brings onto the desktop. */
export type PetDelivery = {
  key: string;
  kind: 'note' | 'invite' | 'chat' | 'room' | 'call';
  title: string;
  body?: string;
  from?: string;
  /** chat path, for chat visits */
  path?: string;
  /** %activity source that must still be unread, for chat visits */
  source?: string;
  rid?: string;
  noteId?: number;
  game?: string;
  /** the pet that carries it, for visitors */
  pet?: PetProfile;
};

/** A card a pet dropped on the desktop. */
export type PetCard = PetDelivery & { x: number; y: number };

/** One of your notes, dragged onto the desktop. */
export type PetSticky = {
  key: string;
  title: string;
  body: string;
  x: number;
  y: number;
  noteId: string;
  source: 'realm' | 'tlon';
  flag?: string;
};

export const HELPER_BOT_SHIP = '~disden-talhes';

const VISIT_COOLDOWN = 60 * 1000;
const MAX_CARDS = 4;
const MAX_STICKIES = 3;

export const GAMES: Record<string, string> = { ursketch: 'urSketch' };

/** The text of a chat message, or null for one a pet should skip. */
export const chatPreview = (contents: any): string | null => {
  let parts = contents;
  if (typeof parts === 'string') {
    try {
      parts = JSON.parse(parts);
    } catch (e) {
      return null;
    }
  }
  if (!Array.isArray(parts)) return null;
  const out: string[] = [];
  for (const frag of parts) {
    if (!frag || typeof frag !== 'object') continue;
    if ('react' in frag || 'status' in frag) return null;
    for (const [k, v] of Object.entries(frag)) {
      if (k === 'metadata' || typeof v !== 'string') continue;
      out.push(k === 'image' ? '[image]' : v);
    }
  }
  const text = out.join(' ').trim();
  return text ? text.slice(0, 160) : null;
};

class PetStore {
  status: PetStatus = 'unknown';
  error = '';
  state: PetState | null = null;
  /** what our own pet will bring: room joins, calls */
  queue: PetDelivery[] = [];
  /** what friends' pets will bring: notes, invites, chat visits */
  visits: PetDelivery[] = [];
  cards: PetCard[] = [];
  stickies: PetSticky[] = [];
  our = '';
  /** Set by "Reply" on a note card; the Realm Pet window prefills it. */
  replyTo = '';
  /** Ask the pet to come and say hello (from the Realm Pet window). */
  callRequest = 0;

  private announced = new Set<number>();
  private lastVisit: Record<string, number> = {};
  /** the newest message from someone else in each chat, as it arrives */
  private lastText: Record<string, string> = {};
  /** The latest message in a chat, for a visit's card; set by the desktop. */
  private previewOf: (path: string) => string | null = () => null;

  constructor() {
    makeAutoObservable<
      PetStore,
      'announced' | 'lastVisit' | 'lastText' | 'previewOf'
    >(this, {
      announced: false,
      lastVisit: false,
      lastText: false,
      previewOf: false,
    });
    PetIPC.onUpdate(this.onUpdate);
    ChatIPC.onUpdate(({ type, payload }: { type: string; payload: any }) => {
      if (type !== 'message-received' || !payload?.path) return;
      if (payload.sender === this.our) return;
      const text = chatPreview(payload.contents);
      if (text) this.lastText[payload.path] = text;
    });
    window.addEventListener('realm-chat-sent', (e: Event) =>
      this.onMessageSent((e as CustomEvent).detail)
    );
  }

  get settings(): PetSettings {
    return this.state?.settings ?? DEFAULT_SETTINGS;
  }

  /**
   * ~disden-talhes's pet is always Helper Bot. Anyone else gets it by
   * naming their pet "Helper Bot", which is how we try it out.
   */
  get helperBot() {
    return (
      this.helperShip ||
      this.settings.name.trim().toLowerCase() === 'helper bot'
    );
  }

  /** Signed in as HELPER_BOT_SHIP (however the account stored it: with or without the ~). */
  get helperShip() {
    return (
      `~${this.our.trim().toLowerCase().replace(/^~/, '')}` === HELPER_BOT_SHIP
    );
  }

  /** Should the home pet be on the desktop? Helper Bot comes even when the pet is off. */
  get onDesktop() {
    return this.active || this.helperShip;
  }

  /** Is our own pet on the desktop? */
  get active() {
    return this.status === 'ready' && this.settings.enabled;
  }

  get unseenCount() {
    return this.state?.inbox.filter((n) => !n.seen).length ?? 0;
  }

  setOur(patp: string) {
    this.our = patp;
  }

  setPreviewOf(fn: (path: string) => string | null) {
    this.previewOf = fn;
  }

  async refresh() {
    let status: PetStatus | undefined;
    let state: PetState | null = null;
    try {
      [status, state] = await Promise.all([
        PetIPC.getStatus(),
        PetIPC.getState(),
      ]);
    } catch (e) {
      return; // not logged in yet: updates will come
    }
    runInAction(() => {
      if (state) {
        this.status = 'ready';
        this._setState(state);
      } else if (status) {
        this.status = status;
      }
    });
  }

  onUpdate = (update: PetUpdate) => {
    runInAction(() => {
      if (update.type === 'status') {
        this.status = update.payload.status;
        this.error = update.payload.error ?? '';
      } else if (update.type === 'state') {
        this.status = 'ready';
        this._setState(update.payload);
      } else if (update.type === 'visit') {
        this.onVisit(update.payload);
      }
    });
  };

  private _setState(state: PetState) {
    this.state = state;
    // notes and invites not brought in yet, oldest first
    [...state.inbox]
      .reverse()
      .filter((n) => !n.seen && !this.announced.has(n.id))
      .forEach((n) => {
        this.announced.add(n.id);
        this.addVisit(this.noteDelivery(n));
      });
    // a note dismissed elsewhere takes its card with it
    const ids = new Set(state.inbox.map((n) => n.id));
    this.cards = this.cards.filter(
      (c) =>
        (c.kind !== 'note' && c.kind !== 'invite') ||
        ids.has(c.noteId as number)
    );
  }

  private noteDelivery(n: PetNote): PetDelivery {
    const game = GAMES[n.game] ?? n.game;
    return {
      key: `note-${n.id}`,
      kind: n.kind === 'invite' ? 'invite' : 'note',
      title:
        n.kind === 'invite'
          ? `${n.from} invites you to play ${game}`
          : `Note from ${n.from}`,
      body: n.text,
      from: n.from,
      noteId: n.id,
      game: n.game,
      pet: n.pet,
    };
  }

  /** A friend messaged us and their pet set off to tell us. */
  onVisit(v: PetVisit) {
    const path = v.club ? `/club/${v.club}` : `/dm/${v.from}`;
    const source = v.club ? `club/${v.club}` : `ship/${v.from}`;
    this.addVisit({
      key: `visit-${path}`,
      kind: 'chat',
      title: `${v.pet.name || 'A pet'} brings a message from ${v.from}`,
      from: v.from,
      path,
      source,
      pet: v.pet,
    });
  }

  /** We sent a chat message: our pet runs off to tell the others. */
  onMessageSent({ path, peers }: { path: string; peers: string[] }) {
    if (!this.active || !path) return;
    let to: string[] = [];
    let club = '';
    if (path.startsWith('/dm/')) {
      to = [path.slice(4)];
    } else if (path.startsWith('/club/')) {
      club = path.slice(6);
      to = (peers ?? []).filter((p) => p !== this.our).slice(0, 8);
    } else {
      return; // group channels are too busy for pets
    }
    if (!to.length) return;
    const now = Date.now();
    if (now - (this.lastVisit[path] ?? 0) < VISIT_COOLDOWN) return;
    this.lastVisit[path] = now;
    PetIPC.visit(to, club);
  }

  addVisit(d: PetDelivery) {
    if (this.has(d.key)) return;
    this.visits.push(d);
  }

  enqueue(d: PetDelivery) {
    if (this.has(d.key)) return;
    this.queue.push(d);
  }

  private has(key: string) {
    return (
      this.queue.some((d) => d.key === key) ||
      this.visits.some((d) => d.key === key) ||
      this.cards.some((c) => c.key === key)
    );
  }

  takeNext(): PetDelivery | undefined {
    return this.queue.shift();
  }

  takeVisit(): PetDelivery | undefined {
    return this.visits.shift();
  }

  /** Put a delivery back to try again later. */
  requeue(d: PetDelivery, visitor: boolean) {
    if (visitor) this.visits.unshift(d);
    else this.queue.unshift(d);
  }

  /** Should this delivery still be made? Chat visits only while unread. */
  async stillWanted(d: PetDelivery) {
    if (!d.source) return true;
    return PetIPC.isUnread(d.source);
  }

  dropCard(d: PetDelivery, x: number, y: number) {
    if (d.path) {
      // the newest message by the time the pet arrives
      d = { ...d, body: this.lastText[d.path] ?? this.previewOf(d.path) ?? undefined };
    }
    this.cards = this.cards.filter((c) => c.key !== d.key);
    this.cards.push({ ...d, x, y });
    if (this.cards.length > MAX_CARDS) this.cards.shift();
    if (d.noteId !== undefined) PetIPC.markSeen(d.noteId);
  }

  /** Take away chat cards whose messages have been read. */
  async pruneReadCards() {
    const chats = this.cards.filter((c) => c.source);
    for (const c of chats) {
      if (!(await PetIPC.isUnread(c.source as string))) this.closeCard(c.key);
    }
  }

  closeCard(key: string) {
    this.cards = this.cards.filter((c) => c.key !== key);
  }

  moveCard(key: string, x: number, y: number) {
    const card = this.cards.find((c) => c.key === key);
    if (card) {
      card.x = x;
      card.y = y;
    }
  }

  dismissNote(id: number) {
    this.cards = this.cards.filter((c) => c.noteId !== id);
    return PetIPC.dismiss(id);
  }

  addSticky(sticky: PetSticky) {
    this.stickies = this.stickies.filter((s) => s.noteId !== sticky.noteId);
    this.stickies.push(sticky);
    if (this.stickies.length > MAX_STICKIES) this.stickies.shift();
  }

  moveSticky(key: string, x: number, y: number) {
    const sticky = this.stickies.find((s) => s.key === key);
    if (sticky) {
      sticky.x = x;
      sticky.y = y;
    }
  }

  closeSticky(key: string) {
    this.stickies = this.stickies.filter((s) => s.key !== key);
  }

  setReplyTo(patp: string) {
    this.replyTo = patp;
  }

  callPet() {
    this.callRequest += 1;
  }

  async saveSettings(patch: Partial<PetSettings>) {
    const next = { ...this.settings, ...patch };
    if (this.state) this.state = { ...this.state, settings: next };
    await PetIPC.setSettings(next);
  }

  async install() {
    this.error = '';
    this.status = 'installing';
    const status = await PetIPC.install();
    runInAction(() => {
      this.status = status;
    });
  }
}

export const petStore = new PetStore();
