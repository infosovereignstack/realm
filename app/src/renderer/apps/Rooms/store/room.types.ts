import { MultiplayerPayload, PresenceBroadcast } from '@holium/realm-presence';

export enum DataPacket_Kind {
  DATA = 0,
  CURSOR = 1,
  TRACK_META = 2,
  MUTE_STATUS = 3,
  SPEAKING_CHANGED = 4,
  SCREENSHARE_CHANGED = 5,
  WEBCAM_CHANGED = 6,
  UNRECOGNIZED = -1,
}

export enum DataPacketKind {
  DATA = 0,
  CURSOR = 1,
  TRACK_META = 2,
  MUTE_STATUS = 3,
  SPEAKING_CHANGED = 4,
  SCREENSHARE_CHANGED = 5,
  WEBCAM_CHANGED = 6,
  // Theater: the shower's playback state, and a viewer's request
  MOVIE = 7,
  MOVIE_CONTROL = 8,
  UNRECOGNIZED = -1,
}

export enum PeerEvent {
  Connected = 'connected',
  Disconnected = 'disconnected',
  Failed = 'failed',
  New = 'new',
  Closed = 'closed',
  Dialing = 'dialing',
  Redialing = 'redialing',
  MediaStreamAdded = 'mediaStreamAdded',
  MediaStreamRemoved = 'mediaStreamRemoved',
  AudioTrackAdded = 'audioTrackAdded',
  AudioTrackRemoved = 'audioTrackRemoved',
  VideoTrackAdded = 'videoTrackAdded',
  VideoTrackRemoved = 'videoTrackRemoved',
  AudioPlaybackStarted = 'audioPlaybackStarted',
  AudioPlaybackStopped = 'audioPlaybackStopped',
  AudioPlaybackFailed = 'audioPlaybackFailed',
  IsSpeakingChanged = 'isSpeakingChanged',
  ReceivedData = 'receivedData',
  Muted = 'muted',
  Unmuted = 'unmuted',
  DeviceSourceChanged = 'deviceSourceChanged',
}

export enum ConnectionState {
  Disconnected = 'disconnected',
  Connecting = 'connecting',
  Connected = 'connected',
  Reconnecting = 'reconnecting',
}

export enum ConnectionQuality {
  Excellent = 'excellent',
  Good = 'good',
  Poor = 'poor',
  Unknown = 'unknown',
}

export enum PeerConnectionState {
  Disconnected = 'disconnected',
  Connecting = 'connecting',
  Connected = 'connected',
  Failed = 'failed',
  New = 'new',
  Closed = 'closed',
  Destroyed = 'destroyed',
  Redialing = 'redialing',
  Broadcasting = 'broadcasting',
}

export interface DataPacket {
  from: string;
  path?: string;
  kind: DataPacketKind;
  value: {
    multiplayer?: MultiplayerPayload;
    broadcast?: PresenceBroadcast;
    data?: boolean; // Used to toggle screen/cam/mic in Rooms.
    movie?: MovieState;
    control?: MovieControl;
  };
}

/** What the person showing a movie tells the room, every few seconds. */
export type MovieState = {
  title: string;
  playing: boolean;
  position: number; // seconds
  duration: number; // seconds
  stopped?: boolean;
};

/** A viewer asks the shower to play, pause or jump. */
export type MovieControl = {
  action: 'play' | 'pause' | 'seek';
  position?: number;
};
export enum TrackKind {
  Audio = 'audio',
  Video = 'video',
  Unknown = 'unknown',
}
declare global {
  interface Window {
    webkitAudioContext: () => AudioContext;
    cancelAnimationFrame: (frameId: number) => undefined;
  }
}
