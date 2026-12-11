import log from 'electron-log';

import AbstractService, { ServiceOptions } from '../../abstract.service';
import { APIConnection } from '../../api';
import {
  TrunkIceServer,
  TrunkLine,
  TrunkSig,
  TrunkStatus,
  TrunkUpdate,
} from './trunk.types';

/**
 * TrunkService
 *
 * Talks to the %trunk Gall agent (github.com/gwbtc/trunk) on the
 * user's ship. %trunk only signals: it routes complete SDP between
 * ships over ames and tracks who is present on a line. Media stays
 * peer to peer in the renderer.
 *
 * The oldest %trunk wire this client speaks. Every shape used here
 * exists since wire 8 (presence via %who-is-on / %on-line).
 */
export const TRUNK_MIN_WIRE = 8;

export class TrunkService extends AbstractService<TrunkUpdate> {
  private subscriptionId: number | null = null;

  constructor(options?: ServiceOptions) {
    super('trunkService', options);
    if (options?.preload) {
      return;
    }
  }

  // A method, not a getter: AbstractService.preload reads every
  // prototype member, and a getter would run before any ship connects.
  // The leading underscore keeps it off the IPC surface.
  private _conduit() {
    return APIConnection.getInstance().conduit;
  }

  /**
   * Check that %trunk is installed and new enough, then subscribe to
   * /calls. Everything %trunk tells its owner arrives there.
   */
  public async init(): Promise<TrunkStatus> {
    const status = await this.getStatus();
    if (status.state !== 'ready') {
      log.warn('trunk.service.ts:', 'not subscribing, status', status);
      this.sendUpdate({ type: 'status', payload: status });
      return status;
    }
    await this._subscribe();
    this.sendUpdate({ type: 'status', payload: status });
    return status;
  }

  public async getStatus(): Promise<TrunkStatus> {
    try {
      const res = await this._conduit().scry({ app: 'trunk', path: '/version' });
      const wire = typeof res?.wire === 'number' ? res.wire : null;
      if (wire === null) {
        return { state: 'missing', wire: null, minWire: TRUNK_MIN_WIRE };
      }
      if (wire < TRUNK_MIN_WIRE) {
        return { state: 'outdated', wire, minWire: TRUNK_MIN_WIRE };
      }
      return { state: 'ready', wire, minWire: TRUNK_MIN_WIRE };
    } catch (e) {
      // no desk, or a desk too old to answer the version scry
      return { state: 'missing', wire: null, minWire: TRUNK_MIN_WIRE };
    }
  }

  private async _subscribe() {
    if (this.subscriptionId !== null) return;
    await this._conduit().watch({
      app: 'trunk',
      path: '/calls',
      onSubscribed: (id: number) => {
        this.subscriptionId = id;
        log.info('trunk.service.ts:', 'subscribed to %trunk /calls');
      },
      onEvent: (data: any) => {
        this.sendUpdate({ type: 'event', payload: data });
      },
      onQuit: () => {
        log.warn('trunk.service.ts:', '/calls kicked, resubscribing');
        this.subscriptionId = null;
        this._subscribe();
      },
      onError: (_id: number, err: any) => {
        log.error('trunk.service.ts:', '/calls error', err);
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
  }

  private async _act(json: Record<string, unknown>) {
    return this._conduit().poke({ app: 'trunk', mark: 'trunk-action', json });
  }

  /** ICE servers our ship advertises (STUN/TURN), possibly empty. */
  public async getIceServers(): Promise<TrunkIceServer[]> {
    try {
      const res = await this._conduit().scry({ app: 'trunk', path: '/ice' });
      return Array.isArray(res) ? res : [];
    } catch (e) {
      return [];
    }
  }

  /** Lines this ship hosts. */
  public async getHostedLines(): Promise<TrunkLine[]> {
    try {
      const res = await this._conduit().scry({ app: 'trunk', path: '/rooms' });
      return Array.isArray(res) ? res : [];
    } catch (e) {
      return [];
    }
  }

  /** Lines this ship holds invitations to. */
  public async getLines(): Promise<TrunkLine[]> {
    try {
      const res = await this._conduit().scry({ app: 'trunk', path: '/lines' });
      return Array.isArray(res) ? res : [];
    } catch (e) {
      return [];
    }
  }

  /** Send one signal to another ship. SDP must be complete. */
  public sendSignal(ship: string, sig: TrunkSig) {
    return this._act({ send: { ship, sig } });
  }

  /** Host a line on our ship. Members are who may join; admins may reconfigure. */
  public openRoom(
    name: string,
    title: string,
    members: string[],
    admins: string[]
  ) {
    return this._act({ 'open-room': { name, title, members, admins } });
  }

  public closeRoom(name: string) {
    return this._act({ 'close-room': { name } });
  }

  /** Ask a host whether a line exists (recovers a missed invitation). */
  public peekRoom(host: string, name: string) {
    return this._act({ 'peek-room': { host, name } });
  }

  /** Mark us present on a line. Doubles as the heartbeat (host TTL ~90s). */
  public enterRoom(host: string, name: string) {
    return this._act({ 'enter-room': { host, name } });
  }

  public leaveRoom(host: string, name: string) {
    return this._act({ 'leave-room': { host, name } });
  }

  /** Ask the host who is on a line; answered with an on-line event. */
  public whoIsOn(host: string, name: string) {
    return this._act({ 'who-is-on': { host, name } });
  }
}

export default TrunkService;

// Generate preload
const trunkServiceInstance = TrunkService.preload(
  new TrunkService({ preload: true })
);

export const trunkPreload = {
  ...trunkServiceInstance,
};
