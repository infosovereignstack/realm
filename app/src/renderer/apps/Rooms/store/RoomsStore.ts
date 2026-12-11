// Rooms over %trunk (github.com/gwbtc/trunk).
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
import { patp2bn } from '@urbit/aura';
import EventsEmitter from 'events';
import { action, makeObservable, observable, runInAction } from 'mobx';
import type { SignalData } from 'simple-peer';

import type {
  TrunkEvent,
  TrunkIceServer,
  TrunkLine,
  TrunkSig,
  TrunkStatus,
  TrunkUpdate,
} from 'os/services/ship/trunk/trunk.types';
import { SoundActions } from 'renderer/lib/sound';
import { RealmIPC, TrunkIPC } from 'renderer/stores/ipc';
import { shipStore } from 'renderer/stores/ship.store';

import { LocalPeer } from './LocalPeer';
import { PeerClass } from './Peer';
import { DataPacket, DataPacketKind } from './room.types';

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
};
export type DeviceType = 'audio-input' | 'audio-output' | 'video-input';

const HEARTBEAT_MS = 30_000; // trunk prunes presence after ~90s
const RING_TIMEOUT_MS = 45_000; // a refused ring is silence, so we time out
const ROOM_SIG = 'room/';
const REALM_SIG = 'realm:'; // non-SDP simple-peer signals, Realm<->Realm only
const CHAT_KIND = 7; // room chat travels on the data channel now
// Used only when the ship advertises no ICE servers of its own
// (set them with :trunk &trunk-action [%set-ice ...]).
const FALLBACK_ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

export const providerFromRid = (rid: string) => rid.split('/')[0];
export const lineRid = (host: string, name: string) => `${host}/${name}`;
export const callRid = (id: string) => `call/${id}`;

const isInitiator = (from: string, to: string) =>
  patp2bn(from) > patp2bn(to);

// FNV-1a, hex. Only needs to keep room names apart.
const hash8 = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};

// A trunk line name is a @tas: lowercase, digits, hyphens, starting
// with a letter, at most 64 bytes.
export const lineName = (title: string, path: string, rtype: RoomType) => {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const prefix = rtype === RoomType.background ? 'bg' : 'rm';
  return [prefix, slug, hash8(`${path}|${title}`)].filter(Boolean).join('-');
};

// The Realm path rides in the line's title so every member can file the
// room under its space or chat: "Lounge [/~zod/our]".
const titleWithPath = (title: string, path: string) =>
  path ? `${title} [${path}]` : title;
const parseTitle = (raw: string) => {
  const m = raw.match(/^(.*) \[(\/[^\]]*)\]$/);
  return m ? { title: m[1], path: m[2] } : { title: raw, path: '' };
};

const fingerprint = (sdp: string) =>
  sdp.match(/a=fingerprint:(\S+ \S+)/)?.[1] ?? '';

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
  @observable peers: Map<string, PeerClass> = observable.map();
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

  constructor(ourId: string, _provider?: string) {
    super();
    makeObservable(this);
    this.ourId = ourId;
    this.ourPeer = new LocalPeer(this.ourId);

    this.ourPeer.on('isSpeakingChanged', (isSpeaking) => {
      this.updateActiveSpeaker(this.ourId, isSpeaking);
    });

    this.ourPeer.on('isMutedChanged', (isMuted) => {
      this.sendDataToRoom({
        kind: DataPacketKind.MUTE_STATUS,
        value: { data: isMuted },
      });
    });

    this.ourPeer.on('screenSharingStatusChanged', (isScreenSharing) => {
      if (isScreenSharing) {
        this.peers.forEach((peer) => {
          this.ourPeer.screenStream &&
            peer.setNewStream(this.ourPeer.screenStream);
        });
      } else {
        this.peers.forEach((peer) => {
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

  getSpaceRooms(space: string) {
    return Array.from(this.rooms.values()).filter((room) =>
      room.path?.includes(space)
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
    const [ice, lines, hosted] = await Promise.all([
      TrunkIPC.getIceServers() as Promise<TrunkIceServer[]>,
      TrunkIPC.getLines() as Promise<TrunkLine[]>,
      TrunkIPC.getHostedLines() as Promise<TrunkLine[]>,
    ]);
    runInAction(() => {
      this.rtcConfig = { iceServers: this.toRtcIce(ice) };
      lines.forEach((l) => this.upsertLine(l.host, l.name, l.title));
      hosted.forEach((l) =>
        this.upsertLine(l.host ?? this.ourId, l.name, l.title)
      );
    });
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
      this.upsertLine(from, name, title);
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
      if (this.tracking.has(rid)) this.endLocally(rid);
    } else if ('handled' in event) {
      // another of our devices answered or declined this call
      const rid = callRid(event.handled);
      const room = this.rooms.get(rid);
      if (room?.ringing && !this.tracking.has(rid)) this.dropCall(rid);
    }
  }

  @action
  upsertLine(host: string, name: string, rawTitle: string) {
    const rid = lineRid(host, name);
    const { title, path } = parseTitle(rawTitle);
    const rtype = name.startsWith('bg-') ? RoomType.background : RoomType.media;
    const existing = this.rooms.get(rid);
    if (existing) {
      existing.update({ title, path });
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
      room.kind === 'call' ? room.callId : `${ROOM_SIG}${room.host}/${room.name}`;
    let sig: TrunkSig;
    if (signal.type === 'offer' && signal.sdp) {
      sig = { offer: { id, sdp: signal.sdp, fpr: fingerprint(signal.sdp) } };
    } else if (signal.type === 'answer' && signal.sdp) {
      sig = { accept: { id, sdp: signal.sdp, fpr: fingerprint(signal.sdp) } };
    } else {
      // renegotiate / transceiverRequest: Realm peers only
      sig = { offer: { id, sdp: REALM_SIG + JSON.stringify(signal), fpr: '' } };
    }
    TrunkIPC.sendSignal(to, sig);
  }

  decodeSdp(sdp: string, type: 'offer' | 'answer'): SignalData {
    if (sdp.startsWith(REALM_SIG)) return JSON.parse(sdp.slice(REALM_SIG.length));
    return { type, sdp } as SignalData;
  }

  // Incoming: `from` is the ames source, never a claim in the payload.
  @action
  onSignal(from: string, sig: TrunkSig) {
    if ('ring' in sig) return this.onRing(from, sig.ring.id);
    const id =
      'offer' in sig
        ? sig.offer.id
        : 'accept' in sig
        ? sig.accept.id
        : 'reject' in sig
        ? sig.reject.id
        : sig.hangup.id;

    if (id.startsWith(ROOM_SIG)) {
      const [host, name] = id.slice(ROOM_SIG.length).split('/');
      return this.onRoomSignal(lineRid(host, name), from, sig);
    }
    return this.onCallSignal(callRid(id), from, sig);
  }

  @action
  onRoomSignal(rid: string, from: string, sig: TrunkSig) {
    const rtype = this.tracking.get(rid);
    // a client ignores any signal for a room it is not in
    if (!rtype) return;
    if ('hangup' in sig) return this.destroyPeer(rid, from);
    if ('offer' in sig) {
      let peer = this.peers.get(from);
      if (!peer || peer.peer.destroyed) {
        if (peer) this.destroyPeer(rid, from);
        peer = this.createPeer(rid, rtype, from, false);
      }
      peer?.onReceivedSignal(this.decodeSdp(sig.offer.sdp, 'offer'));
    } else if ('accept' in sig) {
      this.peers.get(from)?.onReceivedSignal(
        this.decodeSdp(sig.accept.sdp, 'answer')
      );
    }
  }

  @action
  onRing(from: string, id: string) {
    if (id.startsWith(ROOM_SIG)) return;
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
      const peer = this.peers.get(from);
      if (this.tracking.has(rid) && peer && !peer.peer.destroyed) {
        // renegotiation mid-call (video, screen share)
        peer.onReceivedSignal(this.decodeSdp(sig.offer.sdp, 'offer'));
      } else {
        this.pendingOffers.set(rid, sig.offer.sdp);
      }
    } else if ('accept' in sig) {
      room.setRinging(false);
      this.clearRingTimer(rid);
      room.addPeer(from);
      this.peers.get(from)?.onReceivedSignal(
        this.decodeSdp(sig.accept.sdp, 'answer')
      );
    } else if ('reject' in sig || 'hangup' in sig) {
      if (shipStore.settingsStore.systemSoundsEnabled) SoundActions.playHangup();
      this.dropCall(rid);
    }
  }

  // ------------------ presence ------------------ //

  @action
  onPresence(rid: string, who: string[]) {
    const room = this.rooms.get(rid);
    if (!room) return;
    const before = room.present.slice();
    room.setPresent(who);
    const rtype = this.tracking.get(rid);
    if (!rtype) return;
    // we are in this room: connect to newcomers, drop leavers
    who
      .filter((p) => p !== this.ourId)
      .forEach((p) => {
        const existing = this.peers.get(p);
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
      this.peers.forEach((peer) => {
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
      this.peers.forEach((peer) => stream && peer.setNewStream(stream));
    }
    this.sendDataToRoom({
      kind: DataPacketKind.WEBCAM_CHANGED,
      value: { data: enableVideo },
    });
  }

  @action
  async toggleScreenShare(enableScreenSharing: boolean) {
    if (!enableScreenSharing) {
      this.peers.forEach((peer) => {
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
      space?.members?.all?.forEach((_m: any, patp: string) => members.add(patp));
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

    const name = lineName(id || title, path, rtype);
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
    });
    this.rooms.set(rid, room);
    await TrunkIPC.openRoom(
      name,
      titleWithPath(title, path),
      this.resolveMembers(path),
      [this.ourId]
    );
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
      setTimeout(() => this.rooms.get(rid)?.ringing && this.acceptCall(rid), 500);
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
    peer?.onReceivedSignal(this.decodeSdp(offer, 'offer'));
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
    // a host closes a line it leaves empty, as Realm always did
    if (room.host === this.ourId && room.present.length === 0) {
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
    let peer = this.peers.get(peerId);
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
      else if (this.ourPeer.screenStream) streams.push(this.ourPeer.screenStream);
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
    this.peers.forEach((peer) => {
      if (!payload.path || peer.rooms.has(payload.path)) {
        peer.sendData(payload);
      }
    });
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

