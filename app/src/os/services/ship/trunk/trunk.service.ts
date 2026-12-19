import log from 'electron-log';

import AbstractService, { ServiceOptions } from '../../abstract.service';
import { APIConnection } from '../../api';
import type { SfuStatus } from './trunk.bridge';
import {
  TrunkHostedRoom,
  TrunkIceServer,
  TrunkLine,
  TrunkSfu,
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
  private subscribing: Promise<void> | null = null;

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
      const res = await this._conduit().scry({
        app: 'trunk',
        path: '/version',
      });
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

  /**
   * Whether our /calls watch is still on the conduit. A reconnect wipes
   * the conduit's watches, and a failed subscribe never lands, so the id
   * alone can't be trusted: without the watch nothing %trunk sends us
   * (signals, invitations, presence) ever arrives, while sending still
   * works.
   */
  public isSubscribed(): boolean {
    const id = this.subscriptionId;
    return id !== null && this._conduit()?.watches?.has(id) === true;
  }

  /**
   * Subscribe to /calls unless a live watch is already there. Safe to
   * call as often as wanted: the renderer calls it on every connect.
   */
  public async ensureSubscribed(): Promise<
    TrunkStatus & { subscribed: boolean }
  > {
    const status = await this.getStatus();
    if (status.state === 'ready' && !this.isSubscribed()) {
      await this._subscribe();
    }
    return { ...status, subscribed: this.isSubscribed() };
  }

  /** Drop our /calls watch, whatever state it is in, and make a new one. */
  public async resubscribe(): Promise<boolean> {
    const old = this.subscriptionId;
    this.subscriptionId = null;
    this.subscribing = null;
    if (old !== null && this._conduit()?.watches?.has(old)) {
      try {
        this._conduit().unsubscribe(old);
      } catch (e) {
        // already gone
      }
    }
    log.warn('trunk.service.ts:', 'resubscribing to /calls on request');
    await this._subscribe();
    return this.isSubscribed();
  }

  private async _subscribe(): Promise<void> {
    if (this.isSubscribed()) return;
    // one at a time: init, a reconnect and the renderer can all ask at once
    if (this.subscribing) return this.subscribing;
    this.subscriptionId = null;
    const attempt = new Promise<void>((resolve) => {
      const done = setTimeout(resolve, 10_000);
      const finish = () => {
        clearTimeout(done);
        resolve();
      };
      this._conduit()
        .watch({
          app: 'trunk',
          path: '/calls',
          onSubscribed: (id: number) => {
            this.subscriptionId = id;
            log.info('trunk.service.ts:', 'subscribed to %trunk /calls');
            finish();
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
            this.subscriptionId = null;
            finish();
          },
        })
        .then((ok: boolean) => {
          if (!ok) {
            log.error('trunk.service.ts:', "couldn't post the /calls watch");
            finish();
          }
        })
        .catch(() => finish());
    });
    this.subscribing = attempt;
    try {
      await attempt;
    } finally {
      if (this.subscribing === attempt) this.subscribing = null;
    }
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
    this.subscribing = null;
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

  /** The ship's own call server, never its key; null if unreadable. */
  public async getSfu(): Promise<TrunkSfu | null> {
    try {
      const res = await this._conduit().scry({ app: 'trunk', path: '/sfu' });
      return res && typeof res === 'object' ? (res as TrunkSfu) : null;
    } catch (e) {
      return null;
    }
  }

  /** A ticket's call server: its websocket endpoint and group name. */
  public async getSfuStatus(location: string): Promise<SfuStatus> {
    // Required here, not at the top: this file is also bundled into the
    // preload, where Electron's protocol module (used by the bridge at
    // import) doesn't exist.
    // eslint-disable-next-line global-require
    const { fetchSfuStatus } = require('./trunk.bridge');
    return fetchSfuStatus(location);
  }

  /** Lines this ship hosts. */
  public async getHostedLines(): Promise<TrunkHostedRoom[]> {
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

  /** Ask a line's host for a ticket; answered with ticket or denied. */
  public joinRoom(host: string, name: string) {
    return this._act({ 'join-room': { host, name } });
  }

  /** Bind (or, with null, unbind) a room we host to a group's roster. */
  public bindRoom(name: string, group: { ship: string; name: string } | null) {
    return this._act({ 'bind-room': { name, group } });
  }

  /** Mute or unmute a member for everyone (host or admins only). */
  public moderateMember(
    host: string,
    name: string,
    who: string,
    mute: boolean
  ) {
    return this._act({ 'moderate-member': { host, name, who, mute } });
  }

  /** Ask for a line's gates and mute set; answered with access-state. */
  public getRoomAccess(host: string, name: string) {
    return this._act({ 'get-room-access': { host, name } });
  }

  /** Turn anonymous listening on or off for a room we host. */
  public setRoomListen(name: string, listen: boolean) {
    return this._act({ 'set-room-listen': { name, listen } });
  }

  /** Mint a listen link (at most an hour); answered with listen-link. */
  public shareRoom(host: string, name: string, ttl: number) {
    return this._act({ 'share-room': { host, name, ttl } });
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
