import { makeAutoObservable, runInAction } from 'mobx';

import type {
  GooseSettings,
  GooseState,
  GooseStatus,
  GooseUpdate,
} from 'os/services/ship/goose/goose.service';
import { ChatIPC, GooseIPC } from 'renderer/stores/ipc';

export const DEFAULT_SETTINGS: GooseSettings = {
  name: 'Goose',
  color: '#f4f1e8',
  mischief: 'playful',
  enabled: true,
  quiet: false,
  notes: true,
};

/** Something the goose brings onto the desktop. */
export type GooseDelivery = {
  key: string;
  kind: 'note' | 'chat' | 'room' | 'call';
  title: string;
  body?: string;
  from?: string;
  path?: string;
  rid?: string;
  noteId?: number;
};

/** A card the goose dropped on the desktop. */
export type GooseCard = GooseDelivery & { x: number; y: number };

/** One of your notes, dragged onto the desktop. */
export type GooseSticky = {
  key: string;
  title: string;
  body: string;
  x: number;
  y: number;
  noteId: string;
  source: 'realm' | 'tlon';
  flag?: string;
};

const CHAT_COOLDOWN = 60 * 1000;
const MAX_CARDS = 4;
const MAX_STICKIES = 3;

/** The text of a chat message, or null for one the goose should skip. */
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

class GooseStore {
  status: GooseStatus = 'unknown';
  error = '';
  state: GooseState | null = null;
  queue: GooseDelivery[] = [];
  cards: GooseCard[] = [];
  stickies: GooseSticky[] = [];
  our = '';
  /** Set by "Reply" on a note card; the Goose window prefills it. */
  replyTo = '';
  /** Ask the goose to honk now (from the Goose window). */
  honkRequest = 0;

  private announced = new Set<number>();
  private lastChat: Record<string, number> = {};
  /** Decides whether a chat path is on screen; set by the desktop. */
  private chatVisible: (path: string) => boolean = () => false;

  constructor() {
    makeAutoObservable<GooseStore, 'announced' | 'lastChat' | 'chatVisible'>(
      this,
      { announced: false, lastChat: false, chatVisible: false }
    );
    GooseIPC.onUpdate(this.onUpdate);
    ChatIPC.onUpdate(this.onChat);
  }

  get settings(): GooseSettings {
    return this.state?.settings ?? DEFAULT_SETTINGS;
  }

  /** Is there a goose on the desktop? */
  get active() {
    return this.status === 'ready' && this.settings.enabled;
  }

  get unseenCount() {
    return this.state?.inbox.filter((n) => !n.seen).length ?? 0;
  }

  setOur(patp: string) {
    this.our = patp;
  }

  setChatVisible(fn: (path: string) => boolean) {
    this.chatVisible = fn;
  }

  async refresh() {
    const [status, state] = await Promise.all([
      GooseIPC.getStatus(),
      GooseIPC.getState(),
    ]);
    runInAction(() => {
      if (state) {
        this.status = 'ready';
        this._setState(state);
      } else if (status) {
        this.status = status;
      }
    });
  }

  onUpdate = (update: GooseUpdate) => {
    runInAction(() => {
      if (update.type === 'status') {
        this.status = update.payload.status;
        this.error = update.payload.error ?? '';
      } else if (update.type === 'state') {
        this.status = 'ready';
        this._setState(update.payload);
      }
    });
  };

  private _setState(state: GooseState) {
    this.state = state;
    // notes the goose hasn't brought in yet, oldest first
    [...state.inbox]
      .reverse()
      .filter((n) => !n.seen && !this.announced.has(n.id))
      .forEach((n) => {
        this.announced.add(n.id);
        this.enqueue({
          key: `note-${n.id}`,
          kind: 'note',
          title: `Note from ${n.from}`,
          body: n.text,
          from: n.from,
          noteId: n.id,
        });
      });
    // a note dismissed elsewhere takes its card with it
    const ids = new Set(state.inbox.map((n) => n.id));
    this.cards = this.cards.filter(
      (c) => c.kind !== 'note' || ids.has(c.noteId as number)
    );
  }

  onChat = ({ type, payload }: { type: string; payload: any }) => {
    if (type !== 'message-received' || !this.active || !payload) return;
    const { path, sender } = payload;
    if (!path || !sender || sender === this.our) return;
    if (this.chatVisible(path)) return;
    const now = Date.now();
    if (now - (this.lastChat[path] ?? 0) < CHAT_COOLDOWN) return;
    const body = chatPreview(payload.contents);
    if (!body) return;
    this.lastChat[path] = now;
    this.enqueue({
      key: `chat-${payload.id ?? now}`,
      kind: 'chat',
      title: `Message from ${sender}`,
      body,
      from: sender,
      path,
    });
  };

  enqueue(delivery: GooseDelivery) {
    if (
      this.queue.some((d) => d.key === delivery.key) ||
      this.cards.some((c) => c.key === delivery.key)
    ) {
      return;
    }
    this.queue.push(delivery);
  }

  takeNext(): GooseDelivery | undefined {
    return this.queue.shift();
  }

  dropCard(delivery: GooseDelivery, x: number, y: number) {
    this.cards.push({ ...delivery, x, y });
    if (this.cards.length > MAX_CARDS) this.cards.shift();
    if (delivery.kind === 'note' && delivery.noteId !== undefined) {
      GooseIPC.markSeen(delivery.noteId);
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
    return GooseIPC.dismiss(id);
  }

  addSticky(sticky: GooseSticky) {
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

  requestHonk() {
    this.honkRequest += 1;
  }

  async saveSettings(patch: Partial<GooseSettings>) {
    const next = { ...this.settings, ...patch };
    if (this.state) this.state = { ...this.state, settings: next };
    await GooseIPC.setSettings(next);
  }

  async install() {
    this.error = '';
    this.status = 'installing';
    const status = await GooseIPC.install();
    runInAction(() => {
      this.status = status;
    });
  }
}

export const gooseStore = new GooseStore();
