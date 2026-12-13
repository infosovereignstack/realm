import log from 'electron-log';

import AbstractService, { ServiceOptions } from '../../abstract.service';
import { APIConnection } from '../../api';

import { GOOSE_DESK, GOOSE_SOURCE } from './goose.constants';

export { GOOSE_DESK, GOOSE_SOURCE };

export type GooseMischief = 'calm' | 'playful' | 'chaotic';

export type GooseSettings = {
  name: string;
  color: string;
  mischief: GooseMischief;
  enabled: boolean;
  quiet: boolean;
  notes: boolean;
};

/** A note another ship's goose brought us. */
export type GooseNote = {
  id: number;
  from: string;
  text: string;
  sent: number;
  seen: boolean;
};

/** A note we sent. */
export type GooseOutgoing = {
  id: number;
  to: string;
  text: string;
  sent: number;
  status: 'sending' | 'delivered' | 'failed';
};

export type GooseState = {
  settings: GooseSettings;
  inbox: GooseNote[];
  outbox: GooseOutgoing[];
};

export type GooseStatus = 'unknown' | 'missing' | 'installing' | 'ready';

export type GooseUpdate =
  | { type: 'status'; payload: { status: GooseStatus; error?: string } }
  | { type: 'state'; payload: GooseState };

/**
 * GooseService
 *
 * Talks to the %goose agent (desks/goose), which keeps the goose's
 * settings on the ship and carries notes from goose to goose. Realm draws
 * the goose itself (renderer/apps/Goose).
 */
export class GooseService extends AbstractService<GooseUpdate> {
  private subscriptionId: number | null = null;
  private status: GooseStatus = 'unknown';

  constructor(options?: ServiceOptions) {
    super('gooseService', options);
  }

  // Methods with a leading underscore stay off the IPC surface.
  private _conduit() {
    return APIConnection.getInstance().conduit;
  }

  private _setStatus(status: GooseStatus, error?: string) {
    this.status = status;
    this.sendUpdate({ type: 'status', payload: { status, error } });
  }

  public async init(): Promise<GooseStatus> {
    const state = await this.getState();
    if (!state) {
      if (this.status !== 'installing') this._setStatus('missing');
      return this.status;
    }
    this._setStatus('ready');
    this.sendUpdate({ type: 'state', payload: state });
    await this._subscribe();
    return 'ready';
  }

  public async getStatus(): Promise<GooseStatus> {
    return this.status;
  }

  public async getState(): Promise<GooseState | null> {
    try {
      const res = await this._conduit().scry({ app: 'goose', path: '/state' });
      return res && typeof res === 'object' && res.settings ? res : null;
    } catch (e) {
      return null;
    }
  }

  /** |install %goose from the moon, then wait for the agent to answer. */
  public async install(): Promise<GooseStatus> {
    if (this.status === 'ready' || this.status === 'installing') {
      return this.status;
    }
    try {
      await this._conduit().poke({
        app: 'hood',
        mark: 'kiln-install',
        json: { ship: GOOSE_SOURCE, desk: GOOSE_DESK, local: GOOSE_DESK },
      });
    } catch (e) {
      log.error('goose.service.ts: kiln-install failed', e);
      this._setStatus('missing', 'Your ship refused to install %goose.');
      return this.status;
    }
    this._setStatus('installing');
    // clay sends no gift when an install finishes, so poll the agent
    const deadline = Date.now() + 10 * 60 * 1000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 3000));
      if (await this.getState()) return this.init();
    }
    this._setStatus(
      'missing',
      `Timed out installing %goose from ${GOOSE_SOURCE}. Make sure your ship can reach it, then try again.`
    );
    return this.status;
  }

  private async _subscribe() {
    if (this.subscriptionId !== null) return;
    await this._conduit().watch({
      app: 'goose',
      path: '/updates',
      onSubscribed: (id: number) => {
        this.subscriptionId = id;
      },
      onEvent: (data: any) => {
        if (data?.settings) this.sendUpdate({ type: 'state', payload: data });
      },
      onQuit: () => {
        this.subscriptionId = null;
        this._subscribe();
      },
      onError: (_id: number, err: any) => {
        log.error('goose.service.ts: /updates error', err);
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

  private _act(json: Record<string, unknown>) {
    return this._conduit().poke({ app: 'goose', mark: 'goose-action', json });
  }

  public async setSettings(settings: GooseSettings) {
    return this._act({ 'set-settings': settings });
  }

  public async send(to: string, text: string) {
    return this._act({ send: { to, text } });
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

export const goosePreload = GooseService.preload(
  new GooseService({ preload: true })
);
