import log from 'electron-log';

import AbstractService, { ServiceOptions } from '../../abstract.service';
import { APIConnection } from '../../api';

import { PET_DESK, PET_SOURCE } from './pet.constants';

export { PET_DESK, PET_SOURCE };

export type PetMischief = 'calm' | 'playful' | 'chaotic';

export type PetSettings = {
  kind: string;
  name: string;
  color: string;
  mischief: PetMischief;
  enabled: boolean;
  quiet: boolean;
  visits: boolean;
};

/** How a pet looks on someone else's desktop. */
export type PetProfile = { kind: string; name: string; color: string };

export type PetParcelKind = 'note' | 'invite';

/** A note or game invite another ship's pet brought us. */
export type PetNote = {
  id: number;
  from: string;
  kind: PetParcelKind;
  text: string;
  game: string;
  pet: PetProfile;
  sent: number;
  seen: boolean;
};

/** A note or invite we sent. */
export type PetOutgoing = {
  id: number;
  to: string;
  kind: PetParcelKind;
  text: string;
  game: string;
  sent: number;
  status: 'sending' | 'delivered' | 'failed';
};

export type PetState = {
  settings: PetSettings;
  inbox: PetNote[];
  outbox: PetOutgoing[];
};

/** A friend messaged us, and their pet came to say so. Not stored. */
export type PetVisit = { from: string; club: string; pet: PetProfile };

export type PetStatus = 'unknown' | 'missing' | 'installing' | 'ready';

export type PetUpdate =
  | { type: 'status'; payload: { status: PetStatus; error?: string } }
  | { type: 'state'; payload: PetState }
  | { type: 'visit'; payload: PetVisit };

/**
 * PetService
 *
 * Talks to the %pet agent (desks/pet), which keeps the pet's settings on
 * the ship and carries notes, game invites and visits from pet to pet.
 * Realm draws the pet itself (renderer/apps/Pet).
 *
 * Realm Pet comes with Realm: when the ship doesn't have %pet yet, init()
 * installs it from the moon. The pet starts switched off.
 */
export class PetService extends AbstractService<PetUpdate> {
  private subscriptionId: number | null = null;
  private status: PetStatus = 'unknown';

  constructor(options?: ServiceOptions) {
    super('petService', options);
  }

  // Methods with a leading underscore stay off the IPC surface.
  private _conduit() {
    return APIConnection.getInstance().conduit;
  }

  private _setStatus(status: PetStatus, error?: string) {
    this.status = status;
    this.sendUpdate({ type: 'status', payload: { status, error } });
  }

  public async init(): Promise<PetStatus> {
    const state = await this.getState();
    if (!state) {
      if (this.status === 'unknown') {
        // first time on this ship: fetch the desk in the background
        this.install();
        return 'installing';
      }
      if (this.status !== 'installing') this._setStatus('missing');
      return this.status;
    }
    this._setStatus('ready');
    this.sendUpdate({ type: 'state', payload: state });
    await this._subscribe();
    return 'ready';
  }

  public async getStatus(): Promise<PetStatus> {
    return this.status;
  }

  public async getState(): Promise<PetState | null> {
    try {
      const res = await this._conduit().scry({ app: 'pet', path: '/state' });
      return res && typeof res === 'object' && res.settings ? res : null;
    } catch (e) {
      return null;
    }
  }

  /** |install %pet from the moon, then wait for the agent to answer. */
  public async install(): Promise<PetStatus> {
    if (this.status === 'ready' || this.status === 'installing') {
      return this.status;
    }
    this._setStatus('installing');
    try {
      await this._conduit().poke({
        app: 'hood',
        mark: 'kiln-install',
        json: { ship: PET_SOURCE, desk: PET_DESK, local: PET_DESK },
      });
    } catch (e) {
      log.error('pet.service.ts: kiln-install failed', e);
      this._setStatus('missing', 'Your ship refused to install %pet.');
      return this.status;
    }
    // clay sends no gift when an install finishes, so poll the agent
    const deadline = Date.now() + 10 * 60 * 1000;
    while (Date.now() < deadline && this.status === ('installing' as PetStatus)) {
      await new Promise((r) => setTimeout(r, 3000));
      if (await this.getState()) return this.init();
    }
    if (this.status !== ('installing' as PetStatus)) return this.status;
    this._setStatus(
      'missing',
      `Timed out installing %pet from ${PET_SOURCE}. Make sure your ship can reach it, then try again.`
    );
    return this.status;
  }

  private async _subscribe() {
    if (this.subscriptionId !== null) return;
    await this._conduit().watch({
      app: 'pet',
      path: '/updates',
      onSubscribed: (id: number) => {
        this.subscriptionId = id;
      },
      onEvent: (data: any) => {
        if (data?.settings) this.sendUpdate({ type: 'state', payload: data });
        else if (data?.visit)
          this.sendUpdate({ type: 'visit', payload: data.visit });
      },
      onQuit: () => {
        this.subscriptionId = null;
        this._subscribe();
      },
      onError: (_id: number, err: any) => {
        log.error('pet.service.ts: /updates error', err);
      },
    });
  }

  public reset() {
    if (this.subscriptionId !== null) {
      try {
        this._conduit().unsubscribe(this.subscriptionId);
      } catch (e) {
        // the conduit may already be gone at logout
      }
    }
    this.subscriptionId = null;
    this.status = 'unknown';
  }

  /**
   * Whether Tlon's %activity still counts something unread for a source,
   * e.g. `ship/~zod` for a DM or `club/0v1.abcde` for a group DM. A pet
   * only delivers a message the person hasn't read yet. If %activity
   * can't be asked, we can't tell, so we say unread.
   */
  public async isUnread(source: string): Promise<boolean> {
    try {
      const res = await this._conduit().scry({
        app: 'activity',
        path: '/v4/activity',
      });
      const entry = res?.[source];
      if (!entry) return false;
      return (entry.count ?? 0) > 0 || !!entry.unread;
    } catch (e) {
      return true;
    }
  }

  /**
   * A ready-made character sheet from Glurff on our own ship, as a data URL;
   * null when Glurff isn't installed. Helper Bot is drawn from it. Realm
   * ships none of Glurff's art (its Minifantasy licence forbids passing it
   * on): it shows the copy the ship already serves, as Glurff itself does.
   * Fetched here because the ship only serves it with our cookie.
   */
  public async glurffSheet(key: string): Promise<string | null> {
    if (!/^[a-z0-9-]{1,80}$/.test(key)) return null;
    try {
      const res = await this._conduit().getPath(
        `/apps/glurff/characters/premade/${key}.png`
      );
      if (!res?.ok || !String(res.headers.get('content-type')).startsWith('image/png')) {
        return null;
      }
      const bytes = Buffer.from(await res.arrayBuffer());
      return `data:image/png;base64,${bytes.toString('base64')}`;
    } catch (e) {
      return null;
    }
  }

  /** Tell Tlon's %activity a DM or group DM has been read. */
  public async markRead(source: string) {
    const [kind, id] = source.split('/');
    const src =
      kind === 'ship'
        ? { dm: { ship: id } }
        : kind === 'club'
        ? { dm: { club: id } }
        : null;
    if (!src) return;
    try {
      await this._conduit().poke({
        app: 'activity',
        mark: 'activity-action',
        json: {
          read: { source: src, action: { all: { time: null, deep: false } } },
        },
      });
    } catch (e) {
      log.error('pet.service.ts: marking read failed', e);
    }
  }

  private _act(json: Record<string, unknown>) {
    return this._conduit().poke({ app: 'pet', mark: 'pet-action', json });
  }

  public async setSettings(settings: PetSettings) {
    return this._act({ 'set-settings': settings });
  }

  public async send(
    to: string,
    parcel: { kind: PetParcelKind; text: string; game: string }
  ) {
    return this._act({ send: { to, parcel } });
  }

  /** We just messaged these ships: our pet goes to tell them. */
  public async visit(to: string[], club: string) {
    if (this.status !== 'ready') return;
    return this._act({ visit: { to, club } });
  }

  public async markSeen(id: number) {
    return this._act({ seen: id });
  }

  public async dismiss(id: number) {
    return this._act({ dismiss: id });
  }

  public async clearSent() {
    return this._act({ 'clear-sent': null });
  }
}

export const petPreload = PetService.preload(new PetService({ preload: true }));
