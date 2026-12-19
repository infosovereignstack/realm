// Rooms over %trunk (github.com/gwbtc/trunk).
//
// Party lines: a line whose host runs a call server is joined the way
// %trunk means: join-room -> ticket -> the host's Galène, through the
// protocol.js the user's own ship serves (see GaleneLine.ts). Lines on a
// host without a call server fall back to the peer-to-peer mesh below,
// still signalled entirely through %trunk.
//
// Holium's signaling server is gone, so rooms now run on the user's own
// ship. Two shapes share the same RoomModel and UI:
//
//   1:1 calls (a DM): trunk's own protocol, compatible with any trunk
//   client. The caller rings, then sends one complete offer; the callee
//   answers with %accept or declines with %reject; either side hangs up.
//
//   Rooms (space rooms, group chats, Notes): a trunk line hosted by the
//   ship that opened it. The host's %trunk tracks who is present (we
//   heartbeat with %enter-room) and pushes %on-line to every member. The
//   media is a peer-to-peer mesh, as it always was in Realm: each pair
//   signals over trunk under the room-scoped id "room/<host>/<name>". The
//   ship with the higher @p offers, so exactly one side does.
//
// Media never touches a ship. Signalling travels over ames.
import EventsEmitter from 'events';
import { action, makeObservable, observable, runInAction } from 'mobx';
import type { SignalData } from 'simple-peer';

import type {
  TrunkEvent,
  TrunkHostedRoom,
  TrunkIceServer,
  TrunkLine,
  TrunkSfu,
  TrunkSig,
  TrunkStatus,
  TrunkUpdate,
} from 'os/services/ship/trunk/trunk.types';
import { SoundActions } from 'renderer/lib/sound';
import { RealmIPC, TrunkIPC } from 'renderer/stores/ipc';
import { shipStore } from 'renderer/stores/ship.store';

import { GaleneLine, GalenePeer, LINE_DROPPED } from './GaleneLine';
import { LocalPeer } from './LocalPeer';
import { PeerClass } from './Peer';
import {
  DataPacket,
  DataPacketKind,
  MovieControl,
  MovieState,
} from './room.types';
import {
  callRid,
  decodeSdp,
  encodeSignal,
  isInitiator,
  lineName,
  lineOfSpacePath,
  lineRid,
  parseTitle,
  pathInSpace,
  ridOfRoomSig,
  roomSigId,
  sigId,
  spacePathOfLine,
  titleWithPath,
} from './trunkProtocol';

export { callRid, lineRid };
export const providerFromRid = (rid: string) => rid.split('/')[0];

type RoomAccess = 'public' | 'private';
export enum RoomType {
  background = 'background',
  media = 'media',
}
type RoomKind = 'line' | 'call';
type RoomCreateType = {
  rid: string;
  rtype: RoomType;
  provider: string;
  creator: string;
  access?: RoomAccess;
  title: string;
  whitelist?: string[];
  capacity?: number;
  path: string;
  kind?: RoomKind;
  host?: string;
  name?: string;
  callId?: string;
  peerShip?: string;
  sfu?: boolean;
};
export type DeviceType = 'audio-input' | 'audio-output' | 'video-input';

const HEARTBEAT_MS = 30_000; // trunk prunes presence after ~90s
const RING_TIMEOUT_MS = 45_000; // a refused ring is silence, so we time out
const CHAT_KIND = 7; // room chat travels on the data channel now
// Used only when the ship advertises no ICE servers of its own
// (set them with :trunk &trunk-action [%set-ice ...]).
const FALLBACK_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

const newCallId = () =>
  `rlm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export type OnDataChannel = (
  rid: string,
  peer: string,
  data: DataPacket
) => Promise<void>;

export type OnLeftRoom = (rid: string, peer: string) => void;

export type RoomChat = {
  index: number;
  author: string;
  contents: string;
  isRightAligned: boolean;
  timeReceived: number;
};

export class RoomModel {
  @observable rid: string;
  @observable rtype: RoomType = RoomType.media;
  @observable provider = '';
  @observable creator = '';
  @observable access: RoomAccess = 'public';
  @observable title = '';
  @observable present: string[] = [];
  @observable whitelist: string[] = [];
  @observable capacity = 10;
  @observable path: string;
  @observable kind: RoomKind = 'line';
  @observable host = '';
  @observable name = '';
  @observable callId = '';
  @observable peerShip = '';
  @observable ringing = false;
  // true when the line runs on its host's call server (Galène)
  @observable sfu = false;
  // members the host's %trunk has muted (access-state)
  @observable muted: string[] = [];

  constructor(initialData: RoomCreateType) {
    makeObservable(this);
    this.rid = initialData.rid;
    this.rtype = initialData.rtype;
    this.provider = initialData.provider;
    this.creator = initialData.creator;
    this.access = initialData.access || 'public';
    this.title = initialData.title;
    Object.assign(this, initialData);
    this.whitelist = initialData.whitelist || [];
    if (initialData.capacity) {
      this.capacity = initialData.capacity;
    }
    this.path = initialData.path;
  }

  @action
  update(data: Partial<RoomModel>) {
    if (data.access) this.access = data.access;
    if (data.title !== undefined) this.title = data.title;
    if (data.whitelist) this.whitelist = data.whitelist;
    if (data.present) this.present = data.present;
    if (data.capacity) this.capacity = data.capacity;
    if (data.path !== undefined) this.path = data.path;
    if (data.sfu !== undefined) this.sfu = data.sfu;
    if (data.muted) this.muted = data.muted;
  }

  @action
  setPresent(present: string[]) {
    this.present = present;
  }

  @action
  setRinging(ringing: boolean) {
    this.ringing = ringing;
  }

  @action
  addPeer(patp: string) {
    if (!this.present.includes(patp)) this.present.push(patp);
  }

  @action
  removePeer(patp: string) {
    this.present = this.present.filter((p) => p !== patp);
  }

  @action
  addWhitelist(patp: string) {
    this.whitelist.push(patp);
  }

  @action
  removeWhitelist(patp: string) {
    this.whitelist = this.whitelist.filter((p) => p !== patp);
  }
}

type SpeakingSession = {
  start: number;
  end?: number;
  duration?: number;
};

type ActiveSpeaker = {
  isSpeaking: boolean;
  currentSession: SpeakingSession | null;
  sessions: SpeakingSession[];
};

export class RoomsStore extends EventsEmitter {
  @observable ourId: string;
  @observable ourPeer: LocalPeer;
  @observable path = '';
  @observable provider = 'trunk';
  @observable rooms: Map<string, RoomModel> = observable.map<
    string,
    RoomModel
  >();
  @observable tracking: Map<string, RoomType> = observable.map<
    string,
    RoomType
  >();
  @observable chat: RoomChat[] = [];
  @observable currentRid: string | null = null;
  @observable isMuted = false;
  @observable isSpeaking = false;
  @observable isAudioAttached = false;
  // 'connected' once %trunk answers; 'trunk-missing' / 'trunk-outdated'
  // tell the UI to ask the user to |install ~ricsul-bilwyt %trunk.
  @observable status = 'disconnected';
  @observable trunkStatus: TrunkStatus | null = null;
  @observable peers: Map<string, PeerClass | GalenePeer> = observable.map();
  // our ship's own call server (from %trunk's /sfu); null until read
  @observable ourSfu: TrunkSfu | null = null;
  // the last thing that went wrong joining a line, for the Rooms UI
  @observable roomError: string | null = null;
  // A party line the call server dropped, being joined again.
  @observable reconnecting: string | null = null;
  private partyRetries = new Map<string, number>();
  // the last listen link %trunk minted for us
  @observable listenLink: { rid: string; url: string; expires: number } | null =
    null;
  // ships an admin muted, per line (talon-adminmute / %trunk access-state)
  @observable adminMuted: Map<string, string[]> = observable.map();
  @observable speakers: Map<string, ActiveSpeaker> = observable.map();
  @observable pinnedSpeaker: string | null = null;
  @observable rtcConfig: { iceServers: RTCIceServer[] } = {
    iceServers: FALLBACK_ICE,
  };
  @observable onDataChannel: OnDataChannel = async () => {};
  @observable onLeftRoom: OnLeftRoom = async () => {};

  // 1:1 calls: offers that arrived before the user answered
  private pendingOffers: Map<string, string> = new Map();
  private ringTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  // Theater: the movie someone in our room shows, as they last told it
  @observable movie:
    | (MovieState & { rid: string; host: string; at: number })
    | null = null;
  // the movie we show, if we do: its room, and the element that plays it
  @observable movieRid: string | null = null;
  @observable movieError: string | null = null;
  movieEl: HTMLVideoElement | null = null;
  private movieStream: MediaStream | null = null;
  private movieUrl: string | null = null;
  @observable movieTitle = '';
  private movieTimer: ReturnType<typeof setInterval> | null = null;
  // party lines we're on, and the ones waiting for the host's ticket
  private galene: Map<string, GaleneLine> = new Map();
  private pendingTickets: Map<string, ReturnType<typeof setTimeout>> =
    new Map();

  constructor(ourId: string, _provider?: string) {
    super();
    makeObservable(this);
    this.ourId = ourId;
    this.ourPeer = new LocalPeer(this.ourId);

    this.ourPeer.on('isSpeakingChanged', (isSpeaking) => {
      this.updateActiveSpeaker(this.ourId, isSpeaking);
    });

    this.ourPeer.on('isMutedChanged', (isMuted) => {
      this.galene.forEach((line) => line.setMuted(isMuted));
      this.sendDataToRoom({
        kind: DataPacketKind.MUTE_STATUS,
        value: { data: isMuted },
      });
    });

    this.ourPeer.on('screenSharingStatusChanged', (isScreenSharing) => {
      this.syncPartyVideo();
      if (isScreenSharing) {
        this.meshPeers().forEach((peer) => {
          this.ourPeer.screenStream &&
            peer.setNewStream(this.ourPeer.screenStream);
        });
      } else {
        this.meshPeers().forEach((peer) => {
          if (
            this.ourPeer.screenStream &&
            peer.peer.streams.includes(this.ourPeer.screenStream)
          ) {
            peer.peer.removeStream(this.ourPeer.screenStream);
          }
        });
      }
      this.sendDataToRoom({
        kind: DataPacketKind.SCREENSHARE_CHANGED,
        value: { data: isScreenSharing },
      });
    });

    this.onTrunkUpdate = this.onTrunkUpdate.bind(this);
    this.createPeer = this.createPeer.bind(this);
    this.pinSpeaker = this.pinSpeaker.bind(this);
    this.signalPeer = this.signalPeer.bind(this);

    TrunkIPC.onUpdate(this.onTrunkUpdate);
    this.connect();

    window.addEventListener('offline', () => {
      runInAction(() => (this.status = 'offline'));
      this.rooms.forEach((room) => this.hangupAllPeers(room.rid));
    });
    window.addEventListener('online', () => this.connect());
    window.onbeforeunload = () => this.leaveAll();

    RealmIPC.onUpdate((update) => {
      if (update.type === 'logout') {
        this.leaveAll();
        this.tracking.clear();
        runInAction(() => (this.status = 'disconnected'));
      }
    });
  }

  @action
  registerListeners({
    onDataChannel,
    onLeftRoom,
  }: {
    onDataChannel: OnDataChannel;
    onLeftRoom: OnLeftRoom;
  }) {
    this.onDataChannel = onDataChannel.bind(this);
    this.onLeftRoom = onLeftRoom.bind(this);
    this.kickPeer = this.kickPeer.bind(this);
    this.retryPeer = this.retryPeer.bind(this);
  }

  // peers on the peer-to-peer mesh (not party-line participants)
  meshPeers(): PeerClass[] {
    return Array.from(this.peers.values()).filter(
      (p): p is PeerClass => p instanceof PeerClass
    );
  }

  get currentLine(): GaleneLine | null {
    return (this.currentRid && this.galene.get(this.currentRid)) || null;
  }

  get currentRoom() {
    if (!this.currentRid) return null;
    return this.rooms.get(this.currentRid) ?? null;
  }

  get currentRoomPeers() {
    if (!this.currentRid) return [];
    const room = this.rooms.get(this.currentRid);
    return room?.present.filter((p: string) => p !== this.ourId) || [];
  }

  get currentRoomPresent() {
    if (!this.currentRid) return [];
    const room = this.rooms.get(this.currentRid);
    return (
      room?.present.slice().sort((a, b) => {
        if (a === this.ourId) return -1;
        if (b === this.ourId) return 1;
        return 0;
      }) || []
    );
  }

  get roomsList() {
    return Array.from(this.rooms.values());
  }

  get providerString() {
    return this.ourId;
  }

  getRoomByPath(path: string) {
    return Array.from(this.rooms.values()).find((room) => room.path === path);
  }

  /**
   * Rooms to list in a space. A room belongs to a space when:
   *  - Realm filed it there (its title carries the space path), or
   *  - its host bound it to the space's group, or
   *  - it's the group's own party line (host/name = the group flag),
   *    the way Talon and other %trunk clients name them.
   * Party lines that match none of the spaces you're in are listed in
   * your own space ("/our") so they're never hidden.
   */
  getSpaceRooms(space: string) {
    const ourSpacePath = shipStore.spacesStore.ourSpace?.path;
    const isOurSpace = space === '/our' || (!!space && space === ourSpacePath);
    return Array.from(this.rooms.values()).filter((room) => {
      if (room.kind !== 'line') return pathInSpace(room.path, space);
      if (room.path) {
        if (pathInSpace(room.path, space)) return true;
        return isOurSpace && !this.spaceExists(room.path);
      }
      const groupPath = spacePathOfLine(room.host, room.name);
      if (groupPath === space) return true;
      return isOurSpace && !this.spaceExists(groupPath);
    });
  }

  private spaceExists(path: string) {
    if (path === '/our') return true;
    const segs = path.split('/').filter(Boolean);
    if (segs.length < 2) return false;
    return !!shipStore.spacesStore.getSpaceByPath(`/${segs[0]}/${segs[1]}`);
  }

  /**
   * Ask a space's group host whether the group has a party line. A
   * missed invite otherwise hides it; the answer arrives as an "open"
   * event (or a quiet "denied" when there is none).
   */
  discoverSpaceLine(spacePath: string) {
    if (this.status !== 'connected' || !spacePath || spacePath === '/our') {
      return;
    }
    const line = lineOfSpacePath(spacePath);
    if (!line || line.host === this.ourId) return;
    if (this.rooms.has(lineRid(line.host, line.name))) return;
    TrunkIPC.peekRoom(line.host, line.name).catch(() => {});
  }

  discoverAllSpaceLines() {
    shipStore.spacesStore.spacesList.forEach((space: { path: string }) =>
      this.discoverSpaceLine(space.path)
    );
  }

  getNumRooms(roomType: RoomType): number {
    let result = 0;
    for (const room of this.rooms.values()) {
      if (room.rtype === roomType) result++;
    }
    return result;
  }

  // ------------------ connection to %trunk ------------------ //

  @action
  async connect() {
    this.status = 'connecting';
    const status: TrunkStatus = await TrunkIPC.getStatus();
    this.applyStatus(status);
    if (status.state !== 'ready') return;
    const [ice, lines, hosted, sfu] = await Promise.all([
      TrunkIPC.getIceServers() as Promise<TrunkIceServer[]>,
      TrunkIPC.getLines() as Promise<TrunkLine[]>,
      TrunkIPC.getHostedLines() as Promise<TrunkHostedRoom[]>,
      TrunkIPC.getSfu() as Promise<TrunkSfu | null>,
    ]);
    runInAction(() => {
      this.rtcConfig = { iceServers: this.toRtcIce(ice) };
      this.ourSfu = sfu;
      lines.forEach((l) =>
        this.upsertLine(l.host, l.name, l.title, '', !!l['sfu-base'])
      );
      hosted.forEach((l) => {
        const room = this.upsertLine(
          l.host ?? this.ourId,
          l.name,
          l.title,
          l.group ? `/${l.group.ship}/${l.group.name}` : '',
          // '' sfu-base on a hosted room means the ship's own sidecar
          !!l['sfu-base'] || !!sfu?.configured
        );
        if (l.muted) room.update({ muted: l.muted });
      });
    });
    this.discoverAllSpaceLines();
  }

  @action
  applyStatus(status: TrunkStatus) {
    this.trunkStatus = status;
    this.status =
      status.state === 'ready'
        ? 'connected'
        : status.state === 'outdated'
        ? 'trunk-outdated'
        : 'trunk-missing';
  }

  setProvider(_provider: string) {
    // Rooms ride on the user's own ship now; there is no provider to pick.
  }

  toRtcIce(servers: TrunkIceServer[]): RTCIceServer[] {
    if (!servers?.length) return FALLBACK_ICE;
    return servers.map((s) =>
      s.user || s.cred
        ? { urls: s.url, username: s.user, credential: s.cred }
        : { urls: s.url }
    );
  }

  onTrunkUpdate(update: TrunkUpdate) {
    if (update.type === 'status') {
      if (update.payload.state === 'ready' && this.status !== 'connected') {
        this.connect();
      } else {
        this.applyStatus(update.payload);
      }
      return;
    }
    this.onTrunkEvent(update.payload);
  }

  @action
  onTrunkEvent(event: TrunkEvent) {
    if ('recv' in event) {
      this.onSignal(event.recv.from, event.recv.sig);
    } else if ('open' in event) {
      const { from, name, title } = event.open;
      this.upsertLine(from, name, title, '', !!event.open['sfu-base']);
    } else if ('ticket' in event) {
      this.onTicket(event.ticket);
    } else if ('listen-link' in event) {
      const { name, url, expires } = event['listen-link'];
      const room = Array.from(this.rooms.values()).find(
        (r) => r.kind === 'line' && r.name === name
      );
      this.listenLink = { rid: room?.rid ?? name, url, expires };
      navigator.clipboard?.writeText(url).catch(() => {});
    } else if ('access-state' in event) {
      const { from, name, muted } = event['access-state'];
      const rid = lineRid(from, name);
      this.rooms.get(rid)?.update({ muted });
      this.adminMuted.set(rid, muted);
      if (muted.includes(this.ourId) && this.currentRid === rid) {
        this.ourPeer.mute();
      }
    } else if ('shut' in event) {
      const rid = lineRid(event.shut.from, event.shut.name);
      if (this.tracking.has(rid)) this.endLocally(rid);
      this._removeRoom(rid);
    } else if ('on-line' in event) {
      const { from, name, who } = event['on-line'];
      this.onPresence(lineRid(from, name), who);
    } else if ('denied' in event) {
      console.warn('trunk denied', event.denied);
      const rid = lineRid(event.denied.from, event.denied.name);
      if (this.pendingTickets.has(rid)) {
        this.clearPendingTicket(rid);
        this.roomError = `The host refused: ${event.denied.why}.`;
      }
      if (this.tracking.has(rid)) this.endLocally(rid);
    } else if ('handled' in event) {
      // another of our devices answered or declined this call
      const rid = callRid(event.handled);
      const room = this.rooms.get(rid);
      if (room?.ringing && !this.tracking.has(rid)) this.dropCall(rid);
    }
  }

  @action
  upsertLine(
    host: string,
    name: string,
    rawTitle: string,
    groupPath = '',
    sfu?: boolean
  ) {
    const rid = lineRid(host, name);
    const parsed = parseTitle(rawTitle);
    const title = parsed.title || name;
    const path = parsed.path || groupPath;
    const rtype = name.startsWith('bg-') ? RoomType.background : RoomType.media;
    const existing = this.rooms.get(rid);
    // background lines (cursors, presence) always use the mesh
    const onSfu = rtype === RoomType.background ? false : sfu;
    if (existing) {
      existing.update({ title, path, sfu: onSfu });
      return existing;
    }
    const room = new RoomModel({
      rid,
      rtype,
      provider: host,
      creator: host,
      title,
      path,
      kind: 'line',
      host,
      name,
      sfu: !!onSfu,
    });
    this.rooms.set(rid, room);
    return room;
  }

  // ------------------ signalling ------------------ //

  // Outgoing: carry one simple-peer signal over %trunk.
  signalPeer(to: string, rid: string, signal: SignalData) {
    const room = this.rooms.get(rid);
    if (!room) return;
    const id =
      room.kind === 'call' ? room.callId : roomSigId(room.host, room.name);
    TrunkIPC.sendSignal(to, encodeSignal(id, signal));
  }

  // Incoming: `from` is the ames source, never a claim in the payload.
  @action
  onSignal(from: string, sig: TrunkSig) {
    if ('ring' in sig) return this.onRing(from, sig.ring.id);
    const id = sigId(sig);
    const roomRid = ridOfRoomSig(id);
    if (roomRid) return this.onRoomSignal(roomRid, from, sig);
    return this.onCallSignal(callRid(id), from, sig);
  }

  @action
  onRoomSignal(rid: string, from: string, sig: TrunkSig) {
    const rtype = this.tracking.get(rid);
    // a client ignores any signal for a room it is not in
    if (!rtype) return;
    // a party line's media runs through its call server, never the mesh
    if (this.rooms.get(rid)?.sfu) return;
    if ('hangup' in sig) return this.destroyPeer(rid, from);
    if ('offer' in sig) {
      let peer = this.meshPeer(from);
      if (!peer || peer.peer.destroyed) {
        if (peer) this.destroyPeer(rid, from);
        peer = this.createPeer(rid, rtype, from, false);
      }
      peer?.onReceivedSignal(decodeSdp(sig.offer.sdp, 'offer'));
    } else if ('accept' in sig) {
      this.meshPeer(from)?.onReceivedSignal(
        decodeSdp(sig.accept.sdp, 'answer')
      );
    }
  }

  meshPeer(id: string): PeerClass | undefined {
    const p = this.peers.get(id);
    return p instanceof PeerClass ? p : undefined;
  }

  @action
  onRing(from: string, id: string) {
    if (ridOfRoomSig(id)) return;
    const rid = callRid(id);
    if (this.rooms.has(rid)) return;
    const dm = shipStore.chatStore.inbox.find(
      (c) => c.type === 'dm' && c.peers.some((p) => p.ship === from)
    );
    const room = new RoomModel({
      rid,
      rtype: RoomType.media,
      provider: from,
      creator: from,
      title: from,
      path: dm?.path ?? `/call/${from}`,
      kind: 'call',
      callId: id,
      peerShip: from,
    });
    room.setPresent([from]);
    room.setRinging(true);
    this.rooms.set(rid, room);
    if (shipStore.settingsStore.systemSoundsEnabled) SoundActions.playCall();
    this.ringTimers.set(
      rid,
      setTimeout(() => {
        if (this.rooms.get(rid)?.ringing) this.dropCall(rid);
      }, RING_TIMEOUT_MS)
    );
  }

  @action
  onCallSignal(rid: string, from: string, sig: TrunkSig) {
    const room = this.rooms.get(rid);
    if (!room || room.peerShip !== from) return;
    if ('offer' in sig) {
      const peer = this.meshPeer(from);
      if (this.tracking.has(rid) && peer && !peer.peer.destroyed) {
        // renegotiation mid-call (video, screen share)
        peer.onReceivedSignal(decodeSdp(sig.offer.sdp, 'offer'));
      } else {
        this.pendingOffers.set(rid, sig.offer.sdp);
      }
    } else if ('accept' in sig) {
      room.setRinging(false);
      this.clearRingTimer(rid);
      room.addPeer(from);
      this.meshPeer(from)?.onReceivedSignal(
        decodeSdp(sig.accept.sdp, 'answer')
      );
    } else if ('reject' in sig || 'hangup' in sig) {
      if (shipStore.settingsStore.systemSoundsEnabled)
        SoundActions.playHangup();
      this.dropCall(rid);
    }
  }

  // ------------------ presence ------------------ //

  @action
  onPresence(rid: string, who: string[]) {
    const room = this.rooms.get(rid);
    if (!room) return;
    const before = room.present.slice();
    const rtype = this.tracking.get(rid);
    // on a party line, the call server's roster is the truth
    if (rtype && this.galene.has(rid)) return;
    room.setPresent(who);
    if (!rtype) return;
    if (room.sfu) return; // waiting for the ticket; no mesh
    // we are in this room: connect to newcomers, drop leavers
    who
      .filter((p) => p !== this.ourId)
      .forEach((p) => {
        const existing = this.meshPeer(p);
        if (existing && !existing.peer.destroyed) {
          existing.rooms.set(rid, room);
          return;
        }
        if (isInitiator(this.ourId, p)) {
          this.createPeer(rid, rtype, p, true);
        }
        if (
          !before.includes(p) &&
          rtype === RoomType.media &&
          shipStore.settingsStore.systemSoundsEnabled
        ) {
          SoundActions.playRoomPeerEnter();
        }
      });
    before
      .filter((p) => p !== this.ourId && !who.includes(p))
      .forEach((p) => {
        if (
          rtype === RoomType.media &&
          shipStore.settingsStore.systemSoundsEnabled
        ) {
          SoundActions.playRoomPeerLeave();
        }
        this.destroyPeer(rid, p);
      });
  }

  startHeartbeat() {
    if (this.heartbeat) return;
    this.heartbeat = setInterval(() => {
      this.tracking.forEach((_rtype, rid) => {
        const room = this.rooms.get(rid);
        if (room?.kind === 'line') TrunkIPC.enterRoom(room.host, room.name);
      });
    }, HEARTBEAT_MS);
  }

  stopHeartbeatIfIdle() {
    const anyLine = Array.from(this.tracking.keys()).some(
      (rid) => this.rooms.get(rid)?.kind === 'line'
    );
    if (!anyLine && this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  // ------------------ UI actions ------------------ //

  @action
  pinSpeaker(speakerId: string) {
    this.pinnedSpeaker = speakerId === this.pinnedSpeaker ? null : speakerId;
  }

  @action
  async toggleVideo(enableVideo: boolean) {
    if (!enableVideo) {
      this.meshPeers().forEach((peer) => {
        if (
          this.ourPeer.videoStream &&
          peer.peer.streams.includes(this.ourPeer.videoStream)
        ) {
          peer.peer.removeStream(this.ourPeer.videoStream);
        }
      });
      this.ourPeer.disableVideo();
    } else {
      const stream = await this.ourPeer.enableVideo();
      this.meshPeers().forEach((peer) => stream && peer.setNewStream(stream));
    }
    this.syncPartyVideo();
    this.sendDataToRoom({
      kind: DataPacketKind.WEBCAM_CHANGED,
      value: { data: enableVideo },
    });
  }

  @action
  async toggleScreenShare(enableScreenSharing: boolean) {
    if (!enableScreenSharing) {
      this.meshPeers().forEach((peer) => {
        if (
          this.ourPeer.screenStream &&
          peer.peer.streams.includes(this.ourPeer.screenStream)
        ) {
          peer.peer.removeStream(this.ourPeer.screenStream);
        }
      });
      await this.ourPeer.disableScreenSharing();
    } else {
      await this.ourPeer.enableScreenSharing();
    }
  }

  @action
  setDeviceId(deviceType: DeviceType, deviceId: string) {
    switch (deviceType) {
      case 'audio-input':
        this.ourPeer.setAudioInputDevice(deviceId);
        break;
      case 'audio-output':
        this.ourPeer.setAudioOutputDevice(deviceId);
        break;
      case 'video-input':
        this.ourPeer.setVideoInputDevice(deviceId);
        break;
    }
  }

  @action
  setCurrentRoom(rid: string) {
    this.currentRid = rid;
  }

  // Who a new room's line admits: the space's members, or the chat's.
  resolveMembers(path: string): string[] {
    const members = new Set<string>([this.ourId]);
    const chat = shipStore.chatStore.inbox.find((c) => c.path === path);
    if (chat) {
      chat.peers.forEach((p) => members.add(p.ship));
      return Array.from(members);
    }
    const segs = path.split('/').filter(Boolean);
    if (segs.length >= 2) {
      const spacePath = `/${segs[0]}/${segs[1]}`;
      const space = shipStore.spacesStore.getSpaceByPath(spacePath);
      space?.members?.all?.forEach((_m: any, patp: string) =>
        members.add(patp)
      );
    }
    return Array.from(members);
  }

  dmPeer(path: string): string | null {
    const chat = shipStore.chatStore.inbox.find((c) => c.path === path);
    if (!chat || chat.type !== 'dm') return null;
    return chat.peers.find((p) => p.ship !== this.ourId)?.ship ?? null;
  }

  @action
  async createRoom(
    id: string,
    title: string,
    access: RoomAccess,
    path: string,
    rtype: RoomType = RoomType.media
  ) {
    if (rtype === RoomType.media && !this.ourPeer.audioStream) {
      await this.ourPeer.enableAudio();
    }
    const peerShip = rtype === RoomType.media ? this.dmPeer(path) : null;
    if (peerShip) return this.startCall(peerShip, path, title);

    // On a ship with its own call server, a media room is a %trunk party
    // line. In a space we host, the first one is the group's own line
    // (named for the group, so %trunk binds its roster at birth and
    // Talon finds it); others are bound to the space's group.
    const party = rtype === RoomType.media && !!this.ourSfu?.configured;
    const spaceLine = this.isChatPath(path) ? null : lineOfSpacePath(path);
    const groupLine =
      party &&
      spaceLine &&
      spaceLine.host === this.ourId &&
      `/${spaceLine.host}/${spaceLine.name}` === path &&
      !this.rooms.has(lineRid(this.ourId, spaceLine.name))
        ? spaceLine.name
        : null;
    const name =
      groupLine ?? lineName(id || title, path, rtype === RoomType.background);
    const rid = lineRid(this.ourId, name);
    const room = new RoomModel({
      rid,
      rtype,
      provider: this.ourId,
      creator: this.ourId,
      access,
      title,
      path,
      kind: 'line',
      host: this.ourId,
      name,
      sfu: party,
    });
    this.rooms.set(rid, room);
    await TrunkIPC.openRoom(
      name,
      // the group's own line needs no path: its name says which group
      groupLine ? title : titleWithPath(title, path),
      this.resolveMembers(path),
      [this.ourId]
    );
    if (party && spaceLine && !groupLine) {
      await TrunkIPC.bindRoom(name, {
        ship: spaceLine.host,
        name: spaceLine.name,
      }).catch(() => {});
    }
    // Holium's server put a room's creator in it; callers rely on that.
    // Joining again (StartRoomButton, Notes do) changes nothing.
    await this.joinRoom(rid, rtype);
    return rid;
  }

  @action
  async startCall(peerShip: string, path: string, title: string) {
    const callId = newCallId();
    const rid = callRid(callId);
    const room = new RoomModel({
      rid,
      rtype: RoomType.media,
      provider: this.ourId,
      creator: this.ourId,
      title,
      path,
      kind: 'call',
      callId,
      peerShip,
    });
    room.setPresent([this.ourId]);
    room.setRinging(true);
    this.rooms.set(rid, room);
    this.cleanUpCurrentRoom(rid);
    this.currentRid = rid;
    this.tracking.set(rid, RoomType.media);
    await TrunkIPC.sendSignal(peerShip, { ring: { id: callId } });
    // the initiator's peer gathers ICE, then its one offer goes out
    this.createPeer(rid, RoomType.media, peerShip, true);
    this.ringTimers.set(
      rid,
      setTimeout(() => {
        const r = this.rooms.get(rid);
        if (r?.ringing) {
          TrunkIPC.sendSignal(peerShip, { hangup: { id: callId } });
          this.dropCall(rid);
        }
      }, RING_TIMEOUT_MS)
    );
    return rid;
  }

  @action
  editRoom(title: string, path: string) {
    console.log('edit room', title, path);
  }

  @action
  deleteRoom(rid: string) {
    const room = this.rooms.get(rid);
    if (!room) return;
    if (room.kind === 'call') return this.hangup(rid);
    if (room.host === this.ourId) {
      TrunkIPC.leaveRoom(room.host, room.name);
      TrunkIPC.closeRoom(room.name);
      this.endLocally(rid);
      this._removeRoom(rid);
    } else {
      this.leaveRoom(rid);
    }
  }

  @action
  cleanUpCurrentRoom(exceptRid?: string) {
    const current = this.currentRoom;
    if (current && current.rid !== exceptRid) {
      if (current.kind === 'call') this.hangup(current.rid);
      else this.leaveRoom(current.rid);
    }
    this.pinnedSpeaker = null;
  }

  @action
  async joinRoom(rid: string, rtype: RoomType = RoomType.media) {
    const room = this.rooms.get(rid);
    if (!room) return;
    if (room.kind === 'call') return this.acceptCall(rid);

    if (rtype === RoomType.media) {
      this.cleanUpCurrentRoom(rid);
      this.setCurrentRoom(rid);
      if (!this.ourPeer.audioStream) await this.ourPeer.enableAudio();
    }
    this.tracking.set(rid, rtype);
    room.addPeer(this.ourId);
    if (room.sfu) return this.joinParty(rid);
    await TrunkIPC.enterRoom(room.host, room.name);
    await TrunkIPC.whoIsOn(room.host, room.name);
    this.startHeartbeat();
  }

  @action
  async acceptCall(rid: string) {
    const room = this.rooms.get(rid);
    const offer = this.pendingOffers.get(rid);
    if (!room) return;
    if (!offer) {
      // the caller's offer is still gathering ICE; try again shortly
      setTimeout(
        () => this.rooms.get(rid)?.ringing && this.acceptCall(rid),
        500
      );
      return;
    }
    this.clearRingTimer(rid);
    this.cleanUpCurrentRoom(rid);
    if (!this.ourPeer.audioStream) await this.ourPeer.enableAudio();
    runInAction(() => {
      room.setRinging(false);
      room.addPeer(this.ourId);
      this.currentRid = rid;
      this.tracking.set(rid, RoomType.media);
    });
    this.pendingOffers.delete(rid);
    const peer = this.createPeer(rid, RoomType.media, room.peerShip, false);
    peer?.onReceivedSignal(decodeSdp(offer, 'offer'));
  }

  @action
  declineCall(rid: string) {
    const room = this.rooms.get(rid);
    if (!room || room.kind !== 'call') return;
    TrunkIPC.sendSignal(room.peerShip, {
      reject: { id: room.callId, reason: 'declined' },
    });
    this.dropCall(rid);
  }

  @action
  hangup(rid: string) {
    const room = this.rooms.get(rid);
    if (!room || room.kind !== 'call') return;
    if (room.ringing && room.creator !== this.ourId) {
      return this.declineCall(rid);
    }
    TrunkIPC.sendSignal(room.peerShip, { hangup: { id: room.callId } });
    this.dropCall(rid);
  }

  @action
  dropCall(rid: string) {
    this.clearRingTimer(rid);
    this.pendingOffers.delete(rid);
    this.endLocally(rid);
    this._removeRoom(rid);
  }

  clearRingTimer(rid: string) {
    const t = this.ringTimers.get(rid);
    if (t) clearTimeout(t);
    this.ringTimers.delete(rid);
  }

  @action
  leaveRoom(rid: string) {
    const room = this.rooms.get(rid);
    if (!room) return;
    if (room.kind === 'call') return this.hangup(rid);
    room.removePeer(this.ourId);
    TrunkIPC.leaveRoom(room.host, room.name);
    this.partyRetries.delete(rid);
    if (this.reconnecting === rid) this.reconnecting = null;
    // A host closes a mesh room it leaves empty, as Realm always did. A
    // party line outlives its callers on trunk: leaving only leaves.
    if (!room.sfu && room.host === this.ourId && room.present.length === 0) {
      TrunkIPC.closeRoom(room.name);
      this.endLocally(rid);
      this._removeRoom(rid);
      return;
    }
    this.endLocally(rid);
  }

  // Tear down our side of a room without telling anyone else.
  @action
  endLocally(rid: string) {
    const rtype = this.tracking.get(rid);
    this.tracking.delete(rid);
    this.clearPendingTicket(rid);
    if (this.movieRid === rid) this.stopMovie(false);
    if (this.movie?.rid === rid) this.movie = null;
    this.galene.get(rid)?.close();
    this.galene.delete(rid);
    this.hangupAllPeers(rid);
    this.onLeftRoom(rid, this.ourId);
    if (rtype === RoomType.media && this.currentRid === rid) {
      this.currentRid = null;
      this.chat = [];
      this.ourPeer.disableAll();
    }
    this.stopHeartbeatIfIdle();
  }

  leaveAll() {
    Array.from(this.tracking.keys()).forEach((rid) => {
      const room = this.rooms.get(rid);
      if (room?.kind === 'call') this.hangup(rid);
      else if (room) this.leaveRoom(rid);
    });
  }

  @action
  sendChat(_rid: string, message: string) {
    // a party line's chat is Galène's own, which echoes ours back
    const line = this.currentLine;
    if (line) return line.sendChat(message);
    this.chat.push({
      index: this.chat.length,
      author: this.ourId,
      contents: message,
      timeReceived: Date.now(),
      isRightAligned: true,
    });
    this.sendDataToRoom({
      kind: CHAT_KIND as DataPacketKind,
      value: { data: message } as any,
    });
  }

  @action
  createPeer(
    rid: string,
    rtype: RoomType,
    peerId: string,
    initiator = isInitiator(this.ourId, peerId)
  ) {
    const room = this.rooms.get(rid);
    if (!room) {
      console.error('createPeer: no room with id %o', rid);
      return;
    }
    let peer = this.meshPeer(peerId);
    if (peer && !peer.peer.destroyed) {
      peer.rooms.set(room.rid, room);
      // joining a media room on a connection made for a background one
      if (
        rtype === RoomType.media &&
        this.ourPeer.audioStream &&
        !peer.ourStreams.includes(this.ourPeer.audioStream)
      ) {
        peer.setNewStream(this.ourPeer.audioStream);
      }
      return peer;
    }

    const streams: MediaStream[] = [];
    if (rtype === RoomType.media) {
      if (!this.ourPeer.audioStream) {
        console.error('no local stream');
        return;
      }
      streams.push(this.ourPeer.audioStream);
      if (this.ourPeer.videoStream) streams.push(this.ourPeer.videoStream);
      else if (this.ourPeer.screenStream)
        streams.push(this.ourPeer.screenStream);
    }
    peer = new PeerClass(
      rid,
      this.ourId,
      peerId,
      initiator,
      streams,
      this.signalPeer,
      {
        onDataChannel: async (fromRid, from, data) => {
          if ((data.kind as number) === CHAT_KIND) {
            runInAction(() =>
              this.chat.push({
                author: from,
                contents: String((data.value as any)?.data ?? ''),
                timeReceived: Date.now(),
                isRightAligned: false,
                index: this.chat.length,
              })
            );
            return;
          }
          return this.onDataChannel(fromRid, from, data);
        },
        onLeftRoom: this.onLeftRoom.bind(this),
      },
      this.rtcConfig.iceServers
    );
    peer.on('isSpeakingChanged', (isSpeaking: boolean) => {
      this.updateActiveSpeaker(peerId, isSpeaking);
    });
    peer.rooms.set(rid, room);
    this.peers.set(peerId, peer);
    return peer;
  }

  @action
  retryPeer(peerId: string) {
    this.peers.get(peerId)?.retry();
  }

  @action
  kickPeer(peerId: string) {
    // trunk lines have no kick; drop our connection to them
    if (this.currentRid) this.destroyPeer(this.currentRid, peerId);
  }

  @action
  destroyPeer(rid: string, peerId: string) {
    const peer = this.peers.get(peerId);
    if (peer) {
      peer.rooms.delete(rid);
      if (peer.rooms.size === 0) {
        peer.removeAllListeners();
        peer.destroy();
        this.peers.delete(peerId);
      }
    }
  }

  @action
  hangupAllPeers(rid: string) {
    this.peers.forEach((peer) => {
      peer.rooms.delete(rid);
      if (peer.rooms.size === 0) {
        peer.destroy();
        this.peers.delete(peer.peerId);
      }
    });
  }

  @action
  updateActiveSpeaker(peerId: string, isSpeaking: boolean) {
    if (!this.speakers.has(peerId)) {
      this.speakers.set(peerId, {
        isSpeaking,
        currentSession: null,
        sessions: [],
      });
    }
    const speaker = this.speakers.get(peerId);
    if (!speaker) return;
    if (isSpeaking) {
      speaker.currentSession = { start: Date.now(), end: undefined };
    } else if (speaker.currentSession) {
      speaker.currentSession.end = Date.now();
      speaker.currentSession.duration =
        speaker.currentSession.end - speaker.currentSession.start;
      speaker.sessions.push(speaker.currentSession);
      speaker.currentSession = null;
    }
    speaker.isSpeaking = isSpeaking;
  }

  @action
  sendDataToRoom(data: Partial<DataPacket>) {
    const payload = { ...data } as DataPacket;
    this.galene.forEach((line, rid) => {
      if (!payload.path || payload.path === rid) line.sendData(payload);
    });
    this.meshPeers().forEach((peer) => {
      if (!payload.path || peer.rooms.has(payload.path)) {
        peer.sendData(payload);
      }
    });
  }

  // ------------------ party lines (Galène) ------------------ //

  isChatPath(path: string) {
    return shipStore.chatStore.inbox.some((c) => c.path === path);
  }

  /** Ask the host for a ticket; onTicket takes it to the call server. */
  @action
  async joinParty(rid: string) {
    const room = this.rooms.get(rid);
    if (!room) return;
    this.roomError = null;
    this.clearPendingTicket(rid);
    this.pendingTickets.set(
      rid,
      setTimeout(() => {
        if (!this.pendingTickets.has(rid)) return;
        this.pendingTickets.delete(rid);
        runInAction(() => {
          this.roomError = `${room.host} didn't answer. Is it online?`;
        });
        this.leaveRoom(rid);
      }, 45_000)
    );
    await TrunkIPC.joinRoom(room.host, room.name);
    await TrunkIPC.enterRoom(room.host, room.name);
    TrunkIPC.getRoomAccess(room.host, room.name).catch(() => {});
    this.startHeartbeat();
  }

  clearPendingTicket(rid: string) {
    const t = this.pendingTickets.get(rid);
    if (t) clearTimeout(t);
    this.pendingTickets.delete(rid);
  }

  /**
   * A ticket is a fact every device of the ship sees. Only the device
   * that asked may use it, or a second device drags itself onto the line
   * (trunk's README, "three things that will bite you").
   */
  @action
  onTicket(t: { from: string; name: string; location: string; token: string }) {
    const rid = lineRid(t.from, t.name);
    if (!this.pendingTickets.has(rid)) return;
    this.clearPendingTicket(rid);
    const room = this.rooms.get(rid);
    if (!room || !this.tracking.has(rid)) return;
    const line = new GaleneLine(
      rid,
      this.ourId,
      { host: t.from, name: t.name, location: t.location, token: t.token },
      (location) => TrunkIPC.getSfuStatus(location),
      {
        onPresent: (ships) => this.onPartyPresent(rid, ships),
        onPeer: (peer) =>
          runInAction(() => {
            this.peers.set(peer.peerId, peer);
            peer.on('isSpeakingChanged', (speaking: boolean) =>
              this.updateActiveSpeaker(peer.peerId, speaking)
            );
          }),
        onPeerGone: (ship) =>
          runInAction(() => {
            if (this.movie?.host === ship && this.movie.rid === rid)
              this.movie = null;
            const p = this.peers.get(ship);
            if (p instanceof GalenePeer) {
              p.removeAllListeners();
              this.peers.delete(ship);
            }
          }),
        onChat: (from, text, time) =>
          runInAction(() =>
            this.chat.push({
              index: this.chat.length,
              author: from,
              contents: text,
              timeReceived: time,
              isRightAligned: from === this.ourId,
            })
          ),
        onData: (from, data) =>
          data.kind === DataPacketKind.MOVIE ||
          data.kind === DataPacketKind.MOVIE_CONTROL
            ? this.onMovieData(rid, from, data)
            : this.onDataChannel(rid, from, data),
        onAdminMuted: (ship, muted) => this.onAdminMuted(rid, ship, muted),
        onEnded: (why) => {
          if (why === LINE_DROPPED) return this.rejoinParty(rid);
          runInAction(() => (this.roomError = why));
          this.leaveRoom(rid);
        },
      }
    );
    this.galene.set(rid, line);
    // back on the line after a drop: the movie we show goes on
    if (this.movieRid === rid && this.movieStream)
      line.shareMovie(this.movieStream);
    line
      .connect(this.ourPeer.audioStream ?? null, this.ourPeer.isMuted)
      .then(() => {
        this.partyRetries.delete(rid);
        runInAction(() => {
          if (this.reconnecting === rid) this.reconnecting = null;
        });
        this.syncPartyVideo();
      })
      .catch((e: Error) => {
        runInAction(() => (this.roomError = e.message));
        this.leaveRoom(rid);
      });
  }

  /** The call server dropped us: get a fresh ticket and join again. */
  @action
  rejoinParty(rid: string) {
    this.galene.delete(rid);
    const tries = (this.partyRetries.get(rid) ?? 0) + 1;
    if (tries > 3 || !this.tracking.has(rid)) {
      this.partyRetries.delete(rid);
      this.reconnecting = null;
      this.roomError = 'Disconnected from the line.';
      this.leaveRoom(rid);
      return;
    }
    this.partyRetries.set(rid, tries);
    this.reconnecting = rid;
    setTimeout(() => {
      if (this.tracking.has(rid)) this.joinParty(rid);
    }, 1000 * tries);
  }

  @action
  onPartyPresent(rid: string, ships: string[]) {
    const room = this.rooms.get(rid);
    if (!room) return;
    const before = room.present.slice();
    room.setPresent(ships);
    if (!shipStore.settingsStore.systemSoundsEnabled) return;
    if (ships.some((p) => p !== this.ourId && !before.includes(p))) {
      SoundActions.playRoomPeerEnter();
    }
    if (before.some((p) => p !== this.ourId && !ships.includes(p))) {
      SoundActions.playRoomPeerLeave();
    }
  }

  @action
  onAdminMuted(rid: string, ship: string, muted: boolean) {
    const list = new Set(this.adminMuted.get(rid) ?? []);
    if (muted) list.add(ship);
    else list.delete(ship);
    this.adminMuted.set(rid, Array.from(list));
    const peer = this.peers.get(ship);
    if (peer instanceof GalenePeer) peer.setAdminMuted(muted);
    if (ship === this.ourId && muted) this.ourPeer.mute();
  }

  /** Camera, else shared screen, else nothing, on the party line. */
  syncPartyVideo() {
    const line = this.currentLine;
    if (!line) return;
    const track =
      this.ourPeer.screenStream?.getVideoTracks()[0] ??
      this.ourPeer.videoStream?.getVideoTracks()[0] ??
      null;
    line.setVideoTrack(track).catch(() => {});
  }

  // ------------------ Theater (watch together) ------------------ //

  /** Theater works on party lines, which carry the movie. */
  get canShowMovie() {
    return this.currentRoom?.kind === 'line' && !!this.currentLine;
  }

  /** Whoever in our room shows a movie we can see, us excepted. */
  get movieShower(): GalenePeer | null {
    const rid = this.currentRid;
    if (!rid) return null;
    const room = this.rooms.get(rid);
    for (const ship of room?.present ?? []) {
      const p = this.peers.get(ship);
      if (p instanceof GalenePeer && p.movieStream) return p;
    }
    return null;
  }

  /**
   * Show a video file to the room. It plays here, in an element the
   * Theater window shows, and goes to the line as its own stream.
   */
  @action
  async startMovie(file: File) {
    const rid = this.currentRid;
    const line = this.currentLine;
    this.movieError = null;
    if (!rid || !line) {
      this.movieError = 'Join a room first. Theater shows a movie to a room.';
      return;
    }
    if (!line.canSpeak) {
      this.movieError = "You can't show a movie here: an admin muted you.";
      return;
    }
    this.stopMovie(false);
    const el = document.createElement('video');
    el.playsInline = true;
    el.preload = 'auto';
    const url = URL.createObjectURL(file);
    el.src = url;
    try {
      await new Promise<void>((resolve, reject) => {
        el.onloadedmetadata = () => resolve();
        el.onerror = () => reject(new Error('unplayable'));
      });
      await el.play();
    } catch (e) {
      URL.revokeObjectURL(url);
      el.removeAttribute('src');
      runInAction(() => {
        this.movieError = `Realm can't play ${file.name}. Try an MP4 with H.264 video and AAC sound.`;
      });
      return;
    }
    const stream: MediaStream = (el as any).captureStream();
    runInAction(() => {
      this.movieEl = el;
      this.movieUrl = url;
      this.movieStream = stream;
      this.movieTitle = file.name.replace(/\.[^.]+$/, '');
      this.movieRid = rid;
    });
    line.shareMovie(stream);
    const tell = () => this.sendMovieState();
    ['play', 'pause', 'seeked', 'ended', 'ratechange'].forEach((ev) =>
      el.addEventListener(ev, tell)
    );
    this.movieTimer = setInterval(tell, 4000);
    tell();
  }

  /** Stop showing our movie; tell the room unless the line is going. */
  @action
  stopMovie(tell = true) {
    const rid = this.movieRid;
    if (this.movieTimer) clearInterval(this.movieTimer);
    this.movieTimer = null;
    if (rid) this.galene.get(rid)?.shareMovie(null);
    if (tell && rid) {
      this.sendDataToRoom({
        path: rid,
        kind: DataPacketKind.MOVIE,
        value: {
          movie: {
            title: this.movieTitle,
            playing: false,
            position: 0,
            duration: 0,
            stopped: true,
          },
        },
      });
    }
    const el = this.movieEl;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
      el.remove();
    }
    this.movieStream?.getTracks().forEach((t) => t.stop());
    if (this.movieUrl) URL.revokeObjectURL(this.movieUrl);
    this.movieEl = null;
    this.movieStream = null;
    this.movieUrl = null;
    this.movieRid = null;
  }

  private sendMovieState() {
    const el = this.movieEl;
    const rid = this.movieRid;
    if (!el || !rid) return;
    this.sendDataToRoom({
      path: rid,
      kind: DataPacketKind.MOVIE,
      value: {
        movie: {
          title: this.movieTitle,
          playing: !el.paused && !el.ended,
          position: el.currentTime,
          duration: Number.isFinite(el.duration) ? el.duration : 0,
        },
      },
    });
  }

  /** Play, pause or jump: ours directly, else ask whoever shows it. */
  controlMovie(control: MovieControl) {
    if (this.movieEl) return this.applyMovieControl(control);
    const rid = this.movie?.rid ?? this.currentRid;
    if (!rid) return;
    this.sendDataToRoom({
      path: rid,
      kind: DataPacketKind.MOVIE_CONTROL,
      value: { control },
    });
  }

  private applyMovieControl(control: MovieControl) {
    const el = this.movieEl;
    if (!el) return;
    if (control.action === 'play') el.play().catch(() => {});
    else if (control.action === 'pause') el.pause();
    else if (
      control.action === 'seek' &&
      typeof control.position === 'number' &&
      Number.isFinite(control.position)
    ) {
      el.currentTime = Math.max(
        0,
        Math.min(control.position, el.duration || control.position)
      );
    }
  }

  @action
  onMovieData(rid: string, from: string, data: DataPacket) {
    if (data.kind === DataPacketKind.MOVIE_CONTROL) {
      // anyone in the room may play, pause or jump; we show, so we do it
      if (this.movieRid === rid && data.value?.control)
        this.applyMovieControl(data.value.control);
      return;
    }
    const m = data.value?.movie;
    if (!m) return;
    if (m.stopped) {
      if (this.movie?.host === from) this.movie = null;
      return;
    }
    this.movie = {
      title: String(m.title ?? ''),
      playing: !!m.playing,
      position: Number(m.position) || 0,
      duration: Number(m.duration) || 0,
      rid,
      host: from,
      at: Date.now(),
    };
  }

  @action
  clearMovieError() {
    this.movieError = null;
  }

  /**
   * Mute a member for everyone: %trunk keeps the mute (moderate-member,
   * which the host enforces), and on the call server an operator takes
   * their present permission now, as Talon does.
   */
  @action
  moderateMember(rid: string, ship: string, mute: boolean) {
    const room = this.rooms.get(rid);
    if (!room || room.kind !== 'line') return;
    TrunkIPC.moderateMember(room.host, room.name, ship, mute);
    this.galene.get(rid)?.moderate(ship, mute);
    this.onAdminMuted(rid, ship, mute);
  }

  /** A listen-only link (an hour at most); lands in listenLink. */
  shareListenLink(rid: string, ttl = 3600) {
    const room = this.rooms.get(rid);
    if (!room || room.kind !== 'line') return;
    if (room.host === this.ourId) TrunkIPC.setRoomListen(room.name, true);
    TrunkIPC.shareRoom(room.host, room.name, ttl);
  }

  isLineAdmin(rid: string) {
    const room = this.rooms.get(rid);
    if (!room) return false;
    return room.host === this.ourId || !!this.galene.get(rid)?.isOperator;
  }

  @action
  clearRoomError() {
    this.roomError = null;
  }

  @action
  _setRoom(room: RoomModel) {
    this.rooms.set(room.rid, new RoomModel(room));
  }

  @action
  _removeRoom(rid: string) {
    this.rooms.delete(rid);
  }
}
