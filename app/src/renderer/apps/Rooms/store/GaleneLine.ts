// A %trunk party line, joined the way %trunk means it to be:
//
//   1. the host's %trunk mints a ticket (join-room -> ticket on /calls)
//   2. the ticket's call server gives its websocket (.status, read by the
//      main process)
//   3. Galène's own protocol.js, as the user's ship serves it at
//      /apps/trunk/protocol.js, does everything after that.
//
// Realm publishes the way Talon and trunk's guest page do, so they can
// all show each other: one up stream labelled 'camera' with the mic and
// one video sender (camera or screen take turns on it by replaceTrack),
// plus the talon-mute / talon-video / talon-adminmute usermessages.
// Galène doesn't replay usermessages, so ours go again to each newcomer.
import EventsEmitter from 'events';
import { action, makeObservable, observable, runInAction } from 'mobx';

import type { DataPacket } from './room.types';
import { IAudioAnalyser, SpeakingDetectionAnalyser } from './SpeakingDetector';

declare global {
  interface Window {
    ServerConnection?: any;
  }
}

export const MUTE_KIND = 'talon-mute';
export const VIDEO_KIND = 'talon-video';
export const ADMIN_MUTE_KIND = 'talon-adminmute';
// Realm's own room data (cursors, Notes, etc.), additive like Talon's
// kinds: other clients ignore a kind they don't know.
export const REALM_DATA_KIND = 'realm-data';

let protocolLoading: Promise<void> | null = null;

/** Load Galène's client from the user's ship, once. */
export const loadGaleneProtocol = (): Promise<void> => {
  if (window.ServerConnection) return Promise.resolve();
  if (!protocolLoading) {
    protocolLoading = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'realm-trunk://protocol.js';
      s.onload = () => resolve();
      s.onerror = () => {
        protocolLoading = null;
        s.remove();
        reject(
          new Error(
            "Couldn't load the call client from your ship. Update %trunk (|install ~ricsul-bilwyt %trunk) and try again."
          )
        );
      };
      document.head.append(s);
    });
  }
  return protocolLoading;
};

/**
 * One person on a party line, shaped like PeerClass so the Rooms UI
 * draws Galène participants and mesh peers the same way.
 */
export class GalenePeer extends EventsEmitter {
  @observable peerId: string;
  @observable displayName = '';
  @observable status = 'connecting';
  @observable hasVideo = false;
  @observable isScreenSharing = false;
  @observable isMuted = false;
  @observable isAdminMuted = false;
  @observable isForceMuted = false;
  @observable isSpeaking = false;
  @observable isAudioAttached = false;
  @observable audioStream: MediaStream | null = null;
  @observable videoStream: MediaStream | null = null;
  @observable screenStream: MediaStream | undefined = undefined;
  analysers: IAudioAnalyser[] = [];
  rooms: Map<string, unknown> = new Map();
  // Galène connection ids behind this ship (two devices = one person)
  connections: Set<string> = new Set();
  private rejoin: () => void;

  constructor(peerId: string, rejoin: () => void) {
    super();
    makeObservable(this);
    this.peerId = peerId;
    this.rejoin = rejoin;
  }

  @action
  isSpeakingChanged(isSpeaking: boolean) {
    this.isSpeaking = isSpeaking;
    this.emit('isSpeakingChanged', isSpeaking);
  }

  @action setMuted(muted: boolean) {
    this.isMuted = muted;
  }

  @action setAdminMuted(muted: boolean) {
    this.isAdminMuted = muted;
  }

  @action setStatus(status: string) {
    this.status = status;
  }

  @action
  forceMute() {
    this.isForceMuted = true;
    const audio = document.getElementById(
      `peer-audio-${this.peerId}`
    ) as HTMLAudioElement | null;
    if (audio) audio.muted = true;
  }

  @action
  forceUnmute() {
    this.isForceMuted = false;
    const audio = document.getElementById(
      `peer-audio-${this.peerId}`
    ) as HTMLAudioElement | null;
    if (audio) audio.muted = false;
  }

  /** Their audio: one hidden element per person, as PeerClass does. */
  @action
  attachAudio(stream: MediaStream) {
    if (this.audioStream === stream) return;
    this.audioStream = stream;
    this.isAudioAttached = true;
    this.status = 'connected';
    let audio = document.getElementById(
      `peer-audio-${this.peerId}`
    ) as HTMLAudioElement | null;
    if (!audio) {
      audio = document.createElement('audio');
      audio.id = `peer-audio-${this.peerId}`;
      audio.autoplay = true;
      document.body.appendChild(audio);
    }
    audio.srcObject = stream;
    audio.muted = this.isForceMuted;
    this.analysers.forEach((a) => a.detach());
    try {
      this.analysers = [SpeakingDetectionAnalyser.initialize(this)];
    } catch (e) {
      this.analysers = [];
    }
  }

  /** Their camera or shared screen, in the tile Video.tsx renders. */
  @action
  setVideo(on: boolean, stream?: MediaStream | null) {
    if (stream) this.videoStream = stream;
    this.hasVideo = on;
    const video = document.getElementById(
      `peer-video-${this.peerId}`
    ) as HTMLVideoElement | null;
    const wrapper = document.getElementById(
      `peer-video-${this.peerId}-wrapper`
    ) as HTMLDivElement | null;
    if (video) {
      video.srcObject = on ? this.videoStream : null;
      video.playsInline = true;
      video.muted = true;
      video.style.display = on ? 'inline-block' : 'none';
    }
    if (wrapper) wrapper.style.display = on ? 'inline-block' : 'none';
  }

  retry() {
    this.rejoin();
  }

  sendData(_data: Partial<DataPacket>) {
    // a party line's data goes to the whole line; see GaleneLine.sendData
  }

  @action
  destroy() {
    this.analysers.forEach((a) => a.detach());
    this.analysers = [];
    document.getElementById(`peer-audio-${this.peerId}`)?.remove();
    this.setVideo(false);
    this.isAudioAttached = false;
    this.isSpeaking = false;
    this.status = 'closed';
  }
}

export type GaleneTicket = {
  host: string;
  name: string;
  location: string;
  token: string;
};

/** The call server dropped a joined line: the store fetches a new ticket. */
export const LINE_DROPPED = 'line-dropped';

export type GaleneLineEvents = {
  onPresent: (ships: string[]) => void;
  onPeer: (peer: GalenePeer) => void;
  onPeerGone: (ship: string) => void;
  onChat: (from: string, text: string, time: number) => void;
  onData: (from: string, data: DataPacket) => void;
  onAdminMuted: (ship: string, muted: boolean) => void;
  onEnded: (why: string | null) => void;
};

const isTrue = (v: unknown) => v === true || v === 'true';

export class GaleneLine {
  readonly rid: string;
  readonly ourId: string;
  readonly ticket: GaleneTicket;
  private conn: any = null;
  private up: any = null;
  private videoSender: RTCRtpSender | null = null;
  private videoOn = false;
  private muted = false;
  private joined = false;
  private closed = false;
  private tries = 0;
  private endpoint = '';
  private group = '';
  private mic: MediaStream | null = null;
  private peers: Map<string, GalenePeer> = new Map();
  private events: GaleneLineEvents;
  private getStatus: (
    location: string
  ) => Promise<{ endpoint: string; group: string }>;
  canSpeak = false;
  isOperator = false;

  constructor(
    rid: string,
    ourId: string,
    ticket: GaleneTicket,
    getStatus: (
      location: string
    ) => Promise<{ endpoint: string; group: string }>,
    events: GaleneLineEvents
  ) {
    this.rid = rid;
    this.ourId = ourId;
    this.ticket = ticket;
    this.getStatus = getStatus;
    this.events = events;
  }

  async connect(mic: MediaStream | null, muted: boolean) {
    this.mic = mic;
    this.muted = muted;
    const status = await this.getStatus(this.ticket.location);
    this.endpoint = status.endpoint;
    this.group = status.group;
    await loadGaleneProtocol();
    if (this.closed) return;
    this.open();
  }

  private open() {
    const ServerConnection = window.ServerConnection;
    const conn = new ServerConnection();
    this.conn = conn;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const line = this;

    conn.onconnected = function () {
      // Galène names us by the token's sub, our @p; a readable name rides
      // in the per-user data, as trunk's README asks.
      this.join(
        line.group,
        line.ourId,
        { type: 'token', token: line.ticket.token },
        { name: line.ourId }
      );
    };

    conn.onjoined = function (
      kind: string,
      _group: string,
      perms: string[],
      _status: any,
      _data: any,
      error: string,
      message: string
    ) {
      if (kind === 'fail' || kind === 'redirect') {
        line.end(message || error || 'The call server refused.');
        return;
      }
      if (kind === 'leave') return;
      line.canSpeak = perms.includes('present');
      line.isOperator = perms.includes('op');
      if (kind === 'join') {
        line.joined = true;
        line.tries = 0;
        this.request({ '': ['audio', 'video'] });
        if (line.canSpeak) line.publish();
        line.announce();
      } else if (kind === 'change' && !line.canSpeak && line.up) {
        // an operator took our present permission (moderation)
        line.up.close();
        line.up = null;
        line.videoSender = null;
      } else if (kind === 'change' && line.canSpeak && !line.up) {
        line.publish();
        line.announce();
      }
      line.publishPresence();
    };

    conn.onuser = function (id: string, kind: string) {
      if (kind === 'add' && id !== this.id) line.announce(id);
      if (kind === 'delete') line.dropConnection(id);
      line.publishPresence();
    };

    conn.onusermessage = function (
      source: string,
      _dest: string,
      username: string,
      _time: any,
      privileged: boolean,
      kind: string,
      _error: string,
      value: unknown
    ) {
      if (kind === 'kicked' && privileged) {
        line.end(
          (typeof value === 'string' && value) ||
            'The host removed you from the line.'
        );
        return;
      }
      if (kind === 'mute' && privileged) {
        // Galène's own moderation: an operator asked us to mute
        line.events.onAdminMuted(line.ourId, true);
        return;
      }
      if (kind === ADMIN_MUTE_KIND) {
        // the subject rides in value: "true:~ship" / "false:~ship"
        const [on, who] = String(value ?? '').split(':', 2);
        if (who) line.events.onAdminMuted(who, on === 'true');
        return;
      }
      if (!username || username === line.ourId) return;
      const peer = line.peerFor(username, source);
      if (kind === MUTE_KIND) peer.setMuted(isTrue(value));
      else if (kind === VIDEO_KIND) peer.setVideo(isTrue(value));
      else if (kind === REALM_DATA_KIND) {
        try {
          const data =
            typeof value === 'string' ? JSON.parse(value) : (value as any);
          if (data && typeof data === 'object')
            line.events.onData(username, data);
        } catch (e) {
          // another client's malformed data: ignore
        }
      }
    };

    conn.onchat = function (
      _id: string,
      _source: string,
      _dest: string,
      username: string,
      time: Date,
      _privileged: boolean,
      _history: boolean,
      kind: string,
      message: string
    ) {
      if (kind && kind !== 'me') return;
      line.events.onChat(username, message, time ? +time : Date.now());
    };

    conn.ondownstream = function (s: any) {
      s.ondowntrack = function (
        track: MediaStreamTrack,
        _tr: RTCRtpTransceiver,
        stream: MediaStream
      ) {
        const username = s.username;
        if (!username || username === line.ourId) return;
        const peer = line.peerFor(username, s.source);
        const ms = s.stream || stream;
        if (track.kind === 'audio') peer.attachAudio(ms);
        else if (track.kind === 'video') peer.setVideo(peer.hasVideo, ms);
      };
      s.onstatus = function (st: string) {
        const username = s.username;
        if (!username) return;
        const peer = line.peers.get(username);
        if (!peer) return;
        if (st === 'connected' || st === 'completed')
          peer.setStatus('connected');
        else if (st === 'failed') peer.setStatus('failed');
      };
    };

    conn.onerror = function () {
      // a close follows and says what happened
    };

    conn.onclose = function () {
      if (line.closed) return;
      if (!line.joined && line.tries === 0) {
        line.end("Couldn't reach the line's call server.");
        return;
      }
      // A drop we didn't ask for. The ticket's token is short-lived, so
      // rejoining with it again fails; the store asks the host for a new
      // ticket instead, as trunk's guest page does.
      line.end(LINE_DROPPED);
    };

    conn.connect(this.endpoint);
  }

  private peerFor(username: string, connectionId?: string) {
    let peer = this.peers.get(username);
    if (!peer) {
      peer = new GalenePeer(username, () => this.reconnect());
      peer.rooms.set(this.rid, true);
      this.peers.set(username, peer);
      this.events.onPeer(peer);
    }
    if (connectionId) peer.connections.add(connectionId);
    return peer;
  }

  private dropConnection(id: string) {
    this.peers.forEach((peer, ship) => {
      if (!peer.connections.delete(id)) return;
      if (peer.connections.size === 0) {
        peer.destroy();
        this.peers.delete(ship);
        this.events.onPeerGone(ship);
      }
    });
  }

  /** Everyone on the line, by @p (a guest by its guest id), us included. */
  private publishPresence() {
    if (!this.conn) return;
    const ships = new Set<string>();
    Object.values(this.conn.users ?? {}).forEach((u: any) => {
      if (u?.username) ships.add(u.username);
    });
    if (this.joined) ships.add(this.ourId);
    // make sure everyone present has a tile, even before media arrives
    Object.entries(this.conn.users ?? {}).forEach(([id, u]: [string, any]) => {
      if (u?.username && u.username !== this.ourId)
        this.peerFor(u.username, id);
    });
    this.events.onPresent(Array.from(ships));
  }

  private publish() {
    const up = this.conn.newUpStream();
    up.label = 'camera';
    const s = this.mic || new MediaStream();
    up.setStream(s);
    this.mic?.getAudioTracks().forEach((t) => {
      t.enabled = !this.muted;
      up.pc.addTransceiver(t, { direction: 'sendonly', streams: [s] });
    });
    this.videoSender = up.pc.addTransceiver('video', {
      direction: 'sendonly',
      streams: [s],
    }).sender;
    this.up = up;
  }

  /** Our mic and video state, to everyone or to one newcomer. */
  private announce(dest = '') {
    if (!this.conn || !this.joined) return;
    this.conn.userMessage(MUTE_KIND, dest, this.muted);
    this.conn.userMessage(VIDEO_KIND, dest, this.videoOn);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.mic?.getAudioTracks().forEach((t) => (t.enabled = !muted));
    this.announce();
  }

  /** Camera or a shared screen on our one video sender; null for none. */
  async setVideoTrack(track: MediaStreamTrack | null) {
    this.videoOn = !!track;
    if (this.videoSender) await this.videoSender.replaceTrack(track);
    this.announce();
  }

  sendChat(text: string) {
    this.conn?.chat('', '', text);
  }

  sendData(data: Partial<DataPacket>) {
    if (!this.joined) return;
    this.conn?.userMessage(REALM_DATA_KIND, '', JSON.stringify(data), true);
  }

  /**
   * Operator moderation, the way Talon does it: take the member's
   * present permission on the call server and tell everyone it was an
   * admin. The lasting mute is %trunk's (moderate-member), sent by the
   * caller.
   */
  moderate(ship: string, mute: boolean) {
    if (!this.conn || !this.isOperator) return;
    Object.entries(this.conn.users ?? {}).forEach(([id, u]: [string, any]) => {
      if (u?.username === ship) {
        this.conn.userAction(mute ? 'unpresent' : 'present', id);
      }
    });
    this.conn.userMessage(ADMIN_MUTE_KIND, '', `${mute}:${ship}`);
  }

  private reconnect() {
    if (this.closed) return;
    this.teardown();
    this.tries = 0;
    this.open();
  }

  private teardown() {
    const conn = this.conn;
    this.conn = null;
    this.joined = false;
    this.up = null;
    this.videoSender = null;
    if (conn) {
      conn.onclose = conn.onerror = conn.onjoined = conn.onuser = null;
      conn.onusermessage = conn.ondownstream = conn.onchat = null;
      try {
        conn.close();
      } catch (e) {
        // already gone
      }
    }
    this.peers.forEach((peer, ship) => {
      peer.destroy();
      this.events.onPeerGone(ship);
    });
    this.peers.clear();
  }

  private end(why: string | null) {
    if (this.closed) return;
    this.closed = true;
    this.teardown();
    runInAction(() => this.events.onEnded(why));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.teardown();
  }
}
