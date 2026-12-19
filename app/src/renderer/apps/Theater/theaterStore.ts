// Theater: watch a video together, ship to ship.
//
// One ship hosts a Theater; friends join it by the host's @p. Nothing
// here depends on a room's roster, presence or a call server. The
// handshake rides %trunk's 1:1 signals, which pass between any two
// ships (only rings are filtered by the call policy):
//
//   viewer -> host   offer  theater/<host>/<nonce>   complete SDP offer
//   host -> viewer   accept (same id)                 complete SDP answer
//                    reject (same id)                 why not
//   host -> friend   offer  theater/invite/<nonce>   'realm-theater:'+json
//   either           hangup (same id)                 gone
//   host -> viewer   offer  theater/seen/<nonce>     "your request arrived"
//   friend -> host   offer  theater/seen/<nonce>     "your invitation arrived"
//   us -> us         offer  theater/ping/<nonce>     can Realm hear our ship?
//
// The media then runs straight from the host to each viewer: the film's
// picture and stereo sound, and a voice track both ways. The host mixes
// the voices, so each viewer gets one voice stream (everyone but
// themselves) and nothing is ever renegotiated. A data channel on the
// same connection carries play, pause and seek, who is watching, and
// chat. Other clients ignore signals whose ids they don't know, so a
// Theater never rings anyone.
import { action, makeObservable, observable, runInAction } from 'mobx';

import type { TrunkSig } from 'os/services/ship/trunk/trunk.types';
import type { RoomsStore } from 'renderer/apps/Rooms/store/RoomsStore';
import { fingerprint } from 'renderer/apps/Rooms/store/trunkProtocol';
import { TrunkIPC } from 'renderer/stores/ipc';

const SIG = 'theater/';
const INVITE = 'theater/invite/';
const INVITE_SDP = 'realm-theater:';
const SEEN = 'theater/seen/';
const PING = 'theater/ping/';

const MAX_VIEWERS = 8;
const KNOCK_MS = 60_000;
const JOIN_TIMEOUT_MS = 75_000;
const ICE_WAIT_MS = 4_000;
const STATE_EVERY_MS = 4_000;
const INVITE_TTL_MS = 6 * 3600_000;
const VIDEO_BITRATE = 5_000_000;
const FILM_AUDIO_BITRATE = 256_000;
/** a signal to ourselves comes back in well under a second */
const PING_MS = 6_000;
const CHECK_EVERY_MS = 120_000;
/** how long before a viewer says the host's Realm hasn't answered */
const SEEN_WAIT_MS = 15_000;
const INVITE_ACK_MS = 20_000;

const DEAF =
  "Realm isn't hearing back from your ship, so friends' join requests and invitations can't reach you. Quit and reopen Realm. If that doesn't help, check that %trunk is running on your ship.";

const seenSig = (n: string): TrunkSig => ({
  offer: { id: `${SEEN}${n}`, sdp: '', fpr: '' },
});

export const isTheaterSig = (id: string) => id.startsWith(SIG);

const sigIdOf = (sig: TrunkSig): string =>
  'ring' in sig
    ? sig.ring.id
    : 'offer' in sig
    ? sig.offer.id
    : 'accept' in sig
    ? sig.accept.id
    : 'reject' in sig
    ? sig.reject.id
    : sig.hangup.id;

/** '~sampel-palnet', 'sampel-palnet', ' ~Sampel-Palnet ' → '~sampel-palnet' */
export const normalizeShip = (raw: string) => {
  const s = raw.trim().toLowerCase().replace(/^~?/, '~');
  return /^~[a-z]{3}(-?[a-z]{3})*$/.test(s) ? s : null;
};

const nonce = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

/** The film's Opus in stereo at music rates; the voice m-line keeps mono. */
const stereoOpus = (sdp: string) => {
  const m = /a=rtpmap:(\d+) opus\/48000\/2/i.exec(sdp);
  if (!m) return sdp;
  const pt = m[1];
  return sdp.replace(
    new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`),
    (_line, params: string) => {
      const kept = params
        .split(';')
        .filter(
          (p) => !/^(stereo|sprop-stereo|maxaveragebitrate)=/.test(p.trim())
        );
      kept.push(
        'stereo=1',
        'sprop-stereo=1',
        `maxaveragebitrate=${FILM_AUDIO_BITRATE}`
      );
      return `a=fmtp:${pt} ${kept.join(';')}`;
    }
  );
};

/** Wait for every ICE candidate: trunk carries one complete SDP each way. */
const iceDone = (pc: RTCPeerConnection) =>
  new Promise<void>((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const t = setTimeout(resolve, ICE_WAIT_MS);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(t);
        resolve();
      }
    });
  });

const notify = (title: string, body: string) => {
  try {
    const n = new Notification(title, { body, silent: false });
    n.onclick = () => {
      import('renderer/stores/app.store').then(({ appState }) =>
        import('renderer/apps/nativeApps').then(({ nativeApps }) =>
          appState.shellStore.openWindow(nativeApps['os-theater'] as any)
        )
      );
    };
  } catch (e) {
    // no notifications here; the Theater window shows it anyway
  }
};

export type MovieState = {
  title: string;
  playing: boolean;
  position: number;
  duration: number;
};
export type MovieControl = {
  action: 'play' | 'pause' | 'seek';
  position?: number;
};
export type Member = { ship: string; mic: boolean };
export type ChatLine = { from: string; text: string; time: number };
export type Knock = { ship: string; id: string; sdp: string; at: number };
export type Invite = { host: string; title: string; at: number };

type Viewer = {
  ship: string;
  id: string;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  open: boolean;
  mic: boolean;
  video: RTCRtpSender | null;
  film: RTCRtpSender | null;
  mix: MediaStreamAudioDestinationNode | null;
  voiceEl: HTMLAudioElement | null;
  source: MediaStreamAudioSourceNode | null;
};

type Joined = {
  id: string;
  pc: RTCPeerConnection;
  dc: RTCDataChannel;
  voiceSender: RTCRtpSender;
  voiceEl: HTMLAudioElement;
  film: MediaStream;
};

type Msg =
  | {
      t: 'welcome';
      title: string;
      movie: MovieState | null;
      chat: ChatLine[];
    }
  | { t: 'roster'; roster: Member[] }
  | { t: 'movie'; movie: MovieState | null }
  | { t: 'chat'; from?: string; text: string; time?: number }
  | { t: 'control'; action: MovieControl['action']; position?: number }
  | { t: 'mic'; on: boolean }
  | { t: 'bye'; why?: string };

export class TheaterStore {
  @observable ourId = '';
  @observable mode: 'idle' | 'hosting' | 'joining' | 'watching' = 'idle';
  /** the Theater's name */
  @observable title = '';
  /** the host's @p (ours when hosting) */
  @observable host = '';
  @observable roster: Member[] = [];
  /** the film's state; `at` is when we learned it, for the time line */
  @observable movie: (MovieState & { at: number }) | null = null;
  @observable chat: ChatLine[] = [];
  @observable knocks: Knock[] = [];
  @observable invites: Invite[] = [];
  @observable invited: string[] = [];
  @observable recent: string[] = [];
  @observable error: string | null = null;
  @observable notice: string | null = null;
  @observable status: string | null = null;
  @observable micOn = false;
  @observable savedTitle = '';
  /** viewer: the film as it arrives */
  @observable filmStream: MediaStream | null = null;
  /** host: the element playing the file */
  @observable movieEl: HTMLVideoElement | null = null;
  @observable movieTitle = '';
  /** whether a signal to our own ship came back: null until checked */
  @observable hearing: boolean | null = null;

  private rooms: RoomsStore | null = null;
  private viewers = new Map<string, Viewer>();
  private joined: Joined | null = null;
  private joinTimer: ReturnType<typeof setTimeout> | null = null;
  private knockTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private stateTimer: ReturnType<typeof setInterval> | null = null;
  private capture: MediaStream | null = null;
  private movieUrl: string | null = null;
  private ac: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micGain: GainNode | null = null;
  private windowTimer: ReturnType<typeof setTimeout> | null = null;
  private windowOpen = false;
  private pings = new Map<string, () => void>();
  private checking: Promise<boolean> | null = null;
  private joinSeen = false;
  private seenTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingInvites = new Map<
    string,
    { ship: string; timer: ReturnType<typeof setTimeout> }
  >();

  constructor() {
    makeObservable(this);
    // keep checking while it matters: a Theater open, or the window up
    // to receive invitations
    setInterval(() => {
      if (this.ready && (this.windowOpen || this.mode === 'hosting'))
        this.checkLine();
    }, CHECK_EVERY_MS);
  }

  @action
  attach(rooms: RoomsStore) {
    this.rooms = rooms;
    if (this.ourId !== rooms.ourId) {
      this.ourId = rooms.ourId;
      this.load();
    }
  }

  /** Theater needs %trunk on our ship for the handshake. */
  get ready() {
    return this.rooms?.status === 'connected';
  }

  get trunkStatus() {
    return this.rooms?.status ?? 'disconnected';
  }

  get active() {
    return this.mode !== 'idle';
  }

  // ------------------ saved bits ------------------ //

  private get key() {
    return `realm.theater.${this.ourId}`;
  }

  @action
  private load() {
    try {
      const raw = JSON.parse(localStorage.getItem(this.key) || '{}');
      this.recent = Array.isArray(raw.recent) ? raw.recent.slice(0, 8) : [];
      this.invited = Array.isArray(raw.invited) ? raw.invited : [];
      this.savedTitle = typeof raw.title === 'string' ? raw.title : '';
    } catch (e) {
      this.recent = [];
      this.invited = [];
    }
  }

  private save() {
    localStorage.setItem(
      this.key,
      JSON.stringify({
        recent: this.recent,
        invited: this.invited,
        title: this.savedTitle,
      })
    );
  }

  @action
  private remember(host: string) {
    this.recent = [host, ...this.recent.filter((h) => h !== host)].slice(0, 8);
    this.save();
  }

  @action
  forget(host: string) {
    this.recent = this.recent.filter((h) => h !== host);
    this.save();
  }

  @action
  uninvite(ship: string) {
    this.invited = this.invited.filter((s) => s !== ship);
    this.save();
  }

  @action
  clearError() {
    this.error = null;
  }

  @action
  clearNotice() {
    this.notice = null;
  }

  private iceConfig(): RTCConfiguration {
    return { iceServers: this.rooms?.rtcConfig.iceServers ?? [] };
  }

  /** Resolves false (and says so) if our own ship refused to send it. */
  private send(ship: string, sig: TrunkSig): Promise<boolean> {
    return Promise.resolve(TrunkIPC.sendSignal(ship, sig)).then(
      () => true,
      () => {
        runInAction(
          () =>
            (this.error = `Your ship wouldn't send that to ${ship}. Is Realm still connected to your ship?`)
        );
        return false;
      }
    );
  }

  // ------------------ can we hear our ship? ------------------ //

  /**
   * Send a signal to our own ship and wait for it on /calls. If it
   * doesn't come back, nothing a friend sends would either: remake the
   * subscription and try once more, then say so.
   */
  checkLine(): Promise<boolean> {
    if (this.checking) return this.checking;
    const run = (async () => {
      let ok = await this.ping();
      if (!ok) {
        await Promise.resolve(TrunkIPC.resubscribe()).catch(() => false);
        ok = await this.ping();
      }
      runInAction(() => {
        this.hearing = ok;
        if (!ok) this.error = DEAF;
        else if (this.error === DEAF) this.error = null;
      });
      return ok;
    })();
    this.checking = run;
    run.finally(() => {
      if (this.checking === run) this.checking = null;
    });
    return run;
  }

  private ping(): Promise<boolean> {
    if (!this.ourId) return Promise.resolve(false);
    const n = nonce();
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        clearTimeout(timer);
        this.pings.delete(n);
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), PING_MS);
      this.pings.set(n, () => finish(true));
      this.send(this.ourId, {
        offer: { id: `${PING}${n}`, sdp: '', fpr: '' },
      }).then((sent) => {
        if (!sent) finish(false);
      });
    });
  }

  // ------------------ signals ------------------ //

  // `from` is the ames source, never a claim in the payload
  @action
  onSignal(from: string, sig: TrunkSig) {
    const id = sigIdOf(sig);
    if (id.startsWith(PING)) {
      if (from === this.ourId) this.pings.get(id.slice(PING.length))?.();
      return;
    }
    if (id.startsWith(SEEN)) {
      if ('offer' in sig) this.onSeen(from, id.slice(SEEN.length));
      return;
    }
    if (id.startsWith(INVITE)) {
      const n = id.slice(INVITE.length);
      if ('offer' in sig) {
        // tell the host it arrived, so they know we have it
        if (this.onInvite(from, sig.offer.sdp)) this.send(from, seenSig(n));
      } else if ('reject' in sig) this.onInviteFailed(from, n);
      return;
    }
    const host = id.slice(SIG.length).split('/')[0];
    if (host === this.ourId) {
      if ('offer' in sig) this.onJoinOffer(from, id, sig.offer.sdp);
      else if ('hangup' in sig) this.dropViewer(from, id);
      return;
    }
    // an answer from the host we asked (trunk's own "couldn't deliver"
    // also comes back in the host's name, as reject 'unreachable')
    const j = this.joined;
    if (!j || j.id !== id || from !== this.host) return;
    if ('accept' in sig) this.onAccepted(sig.accept.sdp);
    else if ('reject' in sig) this.onRejected(sig.reject.reason);
    else if ('hangup' in sig) this.endWatching(`${from} closed the Theater.`);
  }

  // ------------------ hosting ------------------ //

  @action
  openTheater(title: string) {
    if (!this.ready) {
      this.error = "Theater needs %trunk on your ship. Open Rooms' settings.";
      return;
    }
    if (this.active) return;
    const name = title.trim().slice(0, 80) || `${this.ourId}'s Theater`;
    this.mode = 'hosting';
    this.title = name;
    this.host = this.ourId;
    this.chat = [];
    this.movie = null;
    this.error = null;
    this.savedTitle = title.trim();
    this.save();
    this.publishRoster();
    this.checkLine();
  }

  @action
  closeTheater(why = 'closed') {
    if (this.mode !== 'hosting') return;
    this.broadcast({ t: 'bye', why });
    this.viewers.forEach((v) => {
      this.send(v.ship, { hangup: { id: v.id } });
      this.closeViewer(v);
    });
    this.viewers.clear();
    this.knocks.forEach((k) => this.refuse(k, 'closed'));
    this.knocks = [];
    this.stopMovie(false);
    this.stopMic();
    this.mode = 'idle';
    this.roster = [];
    this.movie = null;
    this.title = '';
    this.host = '';
  }

  @action
  private onJoinOffer(from: string, id: string, sdp: string) {
    if (this.mode !== 'hosting') {
      this.send(from, { reject: { id, reason: 'not open' } });
      return;
    }
    // say at once that it arrived, so they don't wait in the dark
    const n = id.split('/')[2];
    if (n) this.send(from, seenSig(n));
    // the same ship again (a reload, a second try): the new one wins
    const old = this.viewers.get(from);
    if (old) {
      this.closeViewer(old);
      this.viewers.delete(from);
    }
    this.knocks = this.knocks.filter((k) => k.ship !== from);
    if (this.viewers.size >= MAX_VIEWERS) {
      this.send(from, { reject: { id, reason: 'full' } });
      return;
    }
    if (this.invited.includes(from)) {
      this.admit(from, id, sdp);
      return;
    }
    const knock = { ship: from, id, sdp, at: Date.now() };
    this.knocks.push(knock);
    this.knockTimers.set(
      id,
      setTimeout(() => {
        runInAction(() => {
          if (!this.knocks.some((k) => k.id === id)) return;
          this.knocks = this.knocks.filter((k) => k.id !== id);
        });
        this.refuse(knock, 'no answer');
      }, KNOCK_MS)
    );
    notify(
      `${from} wants to join your Theater`,
      'Open Theater to let them in.'
    );
  }

  private refuse(k: Knock, reason: string) {
    const t = this.knockTimers.get(k.id);
    if (t) clearTimeout(t);
    this.knockTimers.delete(k.id);
    this.send(k.ship, { reject: { id: k.id, reason } });
  }

  @action
  letIn(ship: string) {
    const k = this.knocks.find((x) => x.ship === ship);
    if (!k) return;
    this.knocks = this.knocks.filter((x) => x !== k);
    const t = this.knockTimers.get(k.id);
    if (t) clearTimeout(t);
    this.knockTimers.delete(k.id);
    if (!this.invited.includes(ship)) {
      this.invited = [...this.invited, ship];
      this.save();
    }
    this.admit(k.ship, k.id, k.sdp);
  }

  @action
  decline(ship: string) {
    const k = this.knocks.find((x) => x.ship === ship);
    if (!k) return;
    this.knocks = this.knocks.filter((x) => x !== k);
    this.refuse(k, 'declined');
  }

  private async admit(ship: string, id: string, sdp: string) {
    const pc = new RTCPeerConnection(this.iceConfig());
    const v: Viewer = {
      ship,
      id,
      pc,
      dc: null,
      open: false,
      mic: false,
      video: null,
      film: null,
      mix: null,
      voiceEl: null,
      source: null,
    };
    this.viewers.set(ship, v);
    pc.ondatachannel = (e) => this.hostChannel(v, e.channel);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') this.setBitrates(v);
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed')
        this.dropViewer(ship, id);
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      const ts = pc.getTransceivers();
      const video = ts.find((t) => t.receiver.track.kind === 'video');
      const audios = ts.filter((t) => t.receiver.track.kind === 'audio');
      const film = audios[0];
      const voice = audios[1];
      if (!video || !film || !voice) throw new Error('not a Theater offer');
      video.direction = 'sendonly';
      film.direction = 'sendonly';
      voice.direction = 'sendrecv';
      v.video = video.sender;
      v.film = film.sender;
      // their voice: heard here, and mixed into everyone else's
      const ac = this.audio();
      v.mix = ac.createMediaStreamDestination();
      this.micGain?.connect(v.mix);
      this.viewers.forEach((w) => {
        if (w !== v && w.source && v.mix) w.source.connect(v.mix);
      });
      await voice.sender.replaceTrack(v.mix.stream.getAudioTracks()[0]);
      const theirs = new MediaStream([voice.receiver.track]);
      v.voiceEl = new Audio();
      v.voiceEl.srcObject = theirs;
      v.voiceEl.play().catch(() => {});
      v.source = ac.createMediaStreamSource(theirs);
      this.viewers.forEach((w) => {
        if (w !== v && w.mix && v.source) v.source.connect(w.mix);
      });
      this.fillFilm(v);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription({
        type: 'answer',
        sdp: stereoOpus(answer.sdp ?? ''),
      });
      await iceDone(pc);
      const local = pc.localDescription?.sdp ?? '';
      if (this.viewers.get(ship) !== v) return;
      this.send(ship, { accept: { id, sdp: local, fpr: fingerprint(local) } });
    } catch (e) {
      this.send(ship, { reject: { id, reason: 'bad offer' } });
      this.dropViewer(ship, id);
    }
  }

  private hostChannel(v: Viewer, dc: RTCDataChannel) {
    v.dc = dc;
    dc.onopen = () => {
      v.open = true;
      this.sendTo(v, {
        t: 'welcome',
        title: this.title,
        movie: this.movieState(),
        chat: this.chat.slice(-50),
      });
      this.publishRoster();
    };
    dc.onclose = () => this.dropViewer(v.ship, v.id);
    dc.onmessage = (e) => {
      let msg: Msg;
      try {
        msg = JSON.parse(String(e.data));
      } catch (err) {
        return;
      }
      if (msg.t === 'control') {
        this.applyControl({ action: msg.action, position: msg.position });
      } else if (msg.t === 'chat') {
        this.addChat(v.ship, msg.text);
      } else if (msg.t === 'mic') {
        v.mic = !!msg.on;
        this.publishRoster();
      } else if (msg.t === 'bye') {
        this.dropViewer(v.ship, v.id);
      }
    };
  }

  @action
  private dropViewer(ship: string, id?: string) {
    const v = this.viewers.get(ship);
    if (!v || (id && v.id !== id)) return;
    this.viewers.delete(ship);
    this.closeViewer(v);
    this.publishRoster();
  }

  private closeViewer(v: Viewer) {
    try {
      v.source?.disconnect();
      v.mix?.disconnect();
    } catch (e) {
      // already disconnected
    }
    if (v.voiceEl) v.voiceEl.srcObject = null;
    v.dc?.close();
    v.pc.close();
  }

  private sendTo(v: Viewer, msg: Msg) {
    if (v.dc?.readyState === 'open') v.dc.send(JSON.stringify(msg));
  }

  private broadcast(msg: Msg) {
    this.viewers.forEach((v) => this.sendTo(v, msg));
  }

  @action
  private publishRoster() {
    if (this.mode !== 'hosting') return;
    const roster: Member[] = [{ ship: this.ourId, mic: this.micOn }];
    this.viewers.forEach((v) => {
      if (v.open) roster.push({ ship: v.ship, mic: v.mic });
    });
    this.roster = roster;
    this.broadcast({ t: 'roster', roster });
  }

  @action
  private addChat(from: string, raw: string) {
    const text = String(raw ?? '')
      .trim()
      .slice(0, 1000);
    if (!text) return;
    const line = { from, text, time: Date.now() };
    this.chat.push(line);
    if (this.chat.length > 200) this.chat.splice(0, this.chat.length - 200);
    this.broadcast({ t: 'chat', ...line });
  }

  @action
  invite(raw: string) {
    const ship = normalizeShip(raw);
    if (!ship) {
      this.error = `"${raw}" isn't a ship name.`;
      return false;
    }
    if (ship === this.ourId) return false;
    if (!this.invited.includes(ship)) {
      this.invited = [...this.invited, ship];
      this.save();
    }
    if (this.mode === 'hosting') {
      const sdp = INVITE_SDP + JSON.stringify({ title: this.title });
      const n = nonce();
      this.pendingInvites.forEach((p, k) => {
        if (p.ship !== ship) return;
        clearTimeout(p.timer);
        this.pendingInvites.delete(k);
      });
      this.pendingInvites.set(n, {
        ship,
        timer: setTimeout(() => {
          if (!this.pendingInvites.delete(n)) return;
          runInAction(
            () =>
              (this.notice = `No word back from ${ship}'s Realm yet. If they don't see your invitation, they may be offline, or need to reopen or update Realm. They can still join with your name, ${this.ourId}.`)
          );
        }, INVITE_ACK_MS),
      });
      this.send(ship, { offer: { id: `${INVITE}${n}`, sdp, fpr: '' } });
      this.notice = `Invited ${ship}. They can join from their Theater.`;
    }
    return true;
  }

  @action
  private onSeen(from: string, n: string) {
    const j = this.joined;
    if (
      j &&
      this.mode === 'joining' &&
      from === this.host &&
      j.id.endsWith(`/${n}`)
    ) {
      this.joinSeen = true;
      if (this.seenTimer) clearTimeout(this.seenTimer);
      this.seenTimer = null;
      this.status = `${from}'s Realm got your request. Waiting for them to let you in…`;
      return;
    }
    const p = this.pendingInvites.get(n);
    if (p && p.ship === from) {
      clearTimeout(p.timer);
      this.pendingInvites.delete(n);
      this.notice = `${from}'s Realm got your invitation.`;
    }
  }

  @action
  private onInviteFailed(from: string, n: string) {
    const p = this.pendingInvites.get(n);
    if (!p || p.ship !== from) return;
    clearTimeout(p.timer);
    this.pendingInvites.delete(n);
    this.notice = `Couldn't deliver your invitation to ${from}: their ship didn't take it. They can still join with your name, ${this.ourId}.`;
  }

  // ------------------ the film (host) ------------------ //

  async startMovie(file: File) {
    if (this.mode !== 'hosting') return;
    this.stopMovie(false);
    runInAction(() => (this.error = null));
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    el.src = url;
    el.playsInline = true;
    el.preload = 'auto';
    const title = file.name.replace(/\.[^.]+$/, '');
    try {
      await new Promise<void>((resolve, reject) => {
        el.onloadedmetadata = () => resolve();
        el.onerror = () => reject(new Error('unplayable'));
      });
      await el.play();
    } catch (e) {
      URL.revokeObjectURL(url);
      runInAction(
        () =>
          (this.error = `Realm can't play ${file.name}. MP4 and MKV files with H.264 or HEVC video and AAC sound always work.`)
      );
      return;
    }
    const cap: MediaStream = (el as any).captureStream();
    // a captured element swaps its tracks when it seeks past the end or
    // restarts; send whatever it has now
    cap.onaddtrack = () => this.viewers.forEach((v) => this.fillFilm(v));
    cap.onremovetrack = () => this.viewers.forEach((v) => this.fillFilm(v));
    this.capture = cap;
    this.movieUrl = url;
    const tell = () => this.sendMovieState();
    ['play', 'pause', 'seeked', 'ended', 'ratechange'].forEach((ev) =>
      el.addEventListener(ev, tell)
    );
    runInAction(() => {
      this.movieEl = el;
      this.movieTitle = title;
    });
    this.viewers.forEach((v) => this.fillFilm(v));
    this.stateTimer = setInterval(tell, STATE_EVERY_MS);
    this.sendMovieState();
    this.watchForSilence(el, file.name);
  }

  /**
   * A file can open and play while one of its tracks can't be decoded:
   * MKVs with AC3, E-AC3 or DTS sound play with no sound at all, and
   * nothing reports an error. Once it has played a couple of seconds,
   * look at what was actually decoded.
   */
  private watchForSilence(el: HTMLVideoElement, name: string) {
    const check = () => {
      if (el.currentTime < 2) return;
      el.removeEventListener('timeupdate', check);
      if (this.movieEl !== el) return;
      const v = el as HTMLVideoElement & {
        webkitAudioDecodedByteCount?: number;
      };
      const noPicture = el.videoWidth === 0;
      const noSound = v.webkitAudioDecodedByteCount === 0;
      if (!noPicture && !noSound) return;
      const fix = noPicture
        ? 'ffmpeg -i in.mkv -c:v libx264 -c:a aac out.mp4'
        : 'ffmpeg -i in.mkv -c:v copy -c:a aac -b:a 256k out.mp4';
      runInAction(
        () =>
          (this.notice = noPicture
            ? `${name} plays, but its picture is in a format Realm can't show. Converting it fixes that: ${fix}`
            : `No sound is coming from ${name}. If it should have sound, it's in a format Realm can't play (often AC3 or DTS in MKV files). Converting just the sound fixes that and keeps the picture as it is: ${fix}`)
      );
    };
    el.addEventListener('timeupdate', check);
  }

  @action
  stopMovie(tell = true) {
    if (this.stateTimer) clearInterval(this.stateTimer);
    this.stateTimer = null;
    const el = this.movieEl;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
      el.remove();
    }
    this.capture?.getTracks().forEach((t) => t.stop());
    this.capture = null;
    if (this.movieUrl) URL.revokeObjectURL(this.movieUrl);
    this.movieUrl = null;
    this.movieEl = null;
    this.movieTitle = '';
    this.viewers.forEach((v) => {
      v.video?.replaceTrack(null).catch(() => {});
      v.film?.replaceTrack(null).catch(() => {});
    });
    if (tell) this.broadcast({ t: 'movie', movie: null });
  }

  private fillFilm(v: Viewer) {
    const cap = this.capture;
    const video = cap?.getVideoTracks()[0] ?? null;
    const audio = cap?.getAudioTracks()[0] ?? null;
    if (video) video.contentHint = 'motion';
    if (audio) audio.contentHint = 'music';
    if (v.video && v.video.track !== video)
      v.video.replaceTrack(video).catch(() => {});
    if (v.film && v.film.track !== audio)
      v.film.replaceTrack(audio).catch(() => {});
  }

  private setBitrates(v: Viewer) {
    const set = (s: RTCRtpSender | null, bps: number) => {
      if (!s) return;
      const p = s.getParameters();
      if (!p.encodings?.length) p.encodings = [{}];
      p.encodings[0].maxBitrate = bps;
      s.setParameters(p).catch(() => {});
    };
    set(v.video, VIDEO_BITRATE);
    set(v.film, FILM_AUDIO_BITRATE);
  }

  private movieState(): MovieState | null {
    const el = this.movieEl;
    if (!el) return null;
    return {
      title: this.movieTitle,
      playing: !el.paused && !el.ended,
      position: el.currentTime,
      duration: Number.isFinite(el.duration) ? el.duration : 0,
    };
  }

  private sendMovieState() {
    this.broadcast({ t: 'movie', movie: this.movieState() });
  }

  private applyControl(c: MovieControl) {
    const el = this.movieEl;
    if (!el) return;
    if (c.action === 'play') el.play().catch(() => {});
    else if (c.action === 'pause') el.pause();
    else if (c.action === 'seek' && typeof c.position === 'number') {
      const d = Number.isFinite(el.duration) ? el.duration : c.position;
      el.currentTime = Math.max(0, Math.min(c.position, d));
    }
  }

  /** Play, pause or seek: ours directly, theirs by asking the host. */
  controlMovie(c: MovieControl) {
    if (this.mode === 'hosting') return this.applyControl(c);
    const dc = this.joined?.dc;
    if (dc?.readyState === 'open')
      dc.send(JSON.stringify({ t: 'control', ...c }));
  }

  sendChat(text: string) {
    if (this.mode === 'hosting') return this.addChat(this.ourId, text);
    const dc = this.joined?.dc;
    if (dc?.readyState === 'open') dc.send(JSON.stringify({ t: 'chat', text }));
  }

  // ------------------ voice ------------------ //

  private audio() {
    if (!this.ac) {
      this.ac = new AudioContext({ sampleRate: 48000 });
      this.micGain = this.ac.createGain();
    }
    if (this.ac.state === 'suspended') this.ac.resume().catch(() => {});
    return this.ac;
  }

  async toggleMic() {
    if (!this.active) return;
    if (!this.micStream) {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (e) {
        runInAction(
          () =>
            (this.error =
              "Realm can't use your microphone. Check System Settings › Privacy › Microphone.")
        );
        return;
      }
      const track = this.micStream.getAudioTracks()[0];
      track.enabled = false;
      if (this.mode === 'hosting') {
        const ac = this.audio();
        if (this.micGain)
          ac.createMediaStreamSource(this.micStream).connect(this.micGain);
      } else if (this.joined) {
        await this.joined.voiceSender.replaceTrack(track);
      }
    }
    const on = !this.micOn;
    this.micStream.getAudioTracks().forEach((t) => (t.enabled = on));
    runInAction(() => (this.micOn = on));
    if (this.mode === 'hosting') this.publishRoster();
    else {
      const dc = this.joined?.dc;
      if (dc?.readyState === 'open') dc.send(JSON.stringify({ t: 'mic', on }));
    }
  }

  @action
  private stopMic() {
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.micOn = false;
    if (this.ac) {
      this.ac.close().catch(() => {});
      this.ac = null;
      this.micGain = null;
    }
  }

  // ------------------ watching ------------------ //

  async join(raw: string) {
    const host = normalizeShip(raw);
    if (!host) {
      runInAction(() => (this.error = `"${raw}" isn't a ship name.`));
      return;
    }
    if (host === this.ourId) {
      runInAction(
        () =>
          (this.error =
            "That's your own ship. Host a Theater instead, and friends join you.")
      );
      return;
    }
    if (!this.ready) {
      runInAction(
        () =>
          (this.error =
            "Theater needs %trunk on your ship. Open Rooms' settings.")
      );
      return;
    }
    if (this.active) return;
    runInAction(() => {
      this.mode = 'joining';
      this.host = host;
      this.title = '';
      this.chat = [];
      this.roster = [];
      this.movie = null;
      this.error = null;
      this.invites = this.invites.filter((i) => i.host !== host);
      this.status = `Asking ${host} to let you in…`;
    });
    const pc = new RTCPeerConnection(this.iceConfig());
    const video = pc.addTransceiver('video', { direction: 'recvonly' });
    const film = pc.addTransceiver('audio', { direction: 'recvonly' });
    const voice = pc.addTransceiver('audio', { direction: 'sendrecv' });
    const dc = pc.createDataChannel('theater', { ordered: true });
    const voiceEl = new Audio();
    voiceEl.srcObject = new MediaStream([voice.receiver.track]);
    const filmStream = new MediaStream([
      video.receiver.track,
      film.receiver.track,
    ]);
    const id = `${SIG}${host}/${nonce()}`;
    this.joined = {
      id,
      pc,
      dc,
      voiceSender: voice.sender,
      voiceEl,
      film: filmStream,
    };
    this.joinSeen = false;
    // no point asking if the answer couldn't reach us
    const heard =
      this.hearing === true ? Promise.resolve(true) : this.checkLine();
    this.viewerChannel(dc);
    pc.onconnectionstatechange = () => {
      if (this.joined?.pc !== pc) return;
      if (pc.connectionState === 'failed') {
        this.endWatching(
          `Couldn't connect to ${host} directly. One of your networks blocks direct connections; a relay (TURN) server in %trunk's settings gets around that.`
        );
      }
    };
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription({
        type: 'offer',
        sdp: stereoOpus(offer.sdp ?? ''),
      });
      await iceDone(pc);
    } catch (e) {
      this.endWatching("Realm couldn't set up the connection.");
      return;
    }
    if (this.joined?.id !== id) return;
    if (!(await heard)) {
      if (this.joined?.id === id) this.endWatching(DEAF);
      return;
    }
    if (this.joined?.id !== id) return;
    const sdp = pc.localDescription?.sdp ?? '';
    const sent = await this.send(host, {
      offer: { id, sdp, fpr: fingerprint(sdp) },
    });
    if (!sent) {
      this.endWatching(
        `Your ship wouldn't send your request to ${host}. Is Realm still connected to your ship?`
      );
      return;
    }
    this.remember(host);
    this.seenTimer = setTimeout(() => {
      this.seenTimer = null;
      if (this.mode === 'joining' && this.joined?.id === id && !this.joinSeen)
        runInAction(
          () =>
            (this.status = `Asked ${host}, but no word back from their Realm yet. Still waiting…`)
        );
    }, SEEN_WAIT_MS);
    this.joinTimer = setTimeout(() => {
      if (this.mode === 'joining' && this.joined?.id === id)
        this.endWatching(
          this.joinSeen
            ? `${host} didn't let you in in time. Try again, or ask them to watch for your request.`
            : `${host}'s Realm never answered. They need Realm open (and connected to their ship) with a Theater open. Quitting and reopening Realm often fixes it.`
        );
    }, JOIN_TIMEOUT_MS);
  }

  private async onAccepted(sdp: string) {
    const j = this.joined;
    if (!j) return;
    this.joinSeen = true;
    if (this.seenTimer) clearTimeout(this.seenTimer);
    this.seenTimer = null;
    runInAction(() => (this.status = `Connecting to ${this.host}…`));
    try {
      await j.pc.setRemoteDescription({ type: 'answer', sdp: stereoOpus(sdp) });
    } catch (e) {
      this.endWatching(`${this.host}'s answer didn't make sense to Realm.`);
    }
  }

  private onRejected(reason: string) {
    const h = this.host;
    const why: Record<string, string> = {
      'not open': `${h} doesn't have a Theater open right now.`,
      declined: `${h} didn't let you in.`,
      'no answer': `${h} didn't answer your knock.`,
      full: `${h}'s Theater is full.`,
      closed: `${h} closed the Theater.`,
      unreachable: `Couldn't reach ${h}'s ship.`,
      'bad offer': `${h}'s Realm couldn't read the request. Is it up to date?`,
    };
    this.endWatching(why[reason] ?? `${h} said no: ${reason}.`);
  }

  private viewerChannel(dc: RTCDataChannel) {
    dc.onopen = () => {
      const j = this.joined;
      if (!j || j.dc !== dc) return;
      if (this.joinTimer) clearTimeout(this.joinTimer);
      this.joinTimer = null;
      j.voiceEl.play().catch(() => {});
      runInAction(() => {
        this.mode = 'watching';
        this.status = null;
        this.filmStream = j.film;
      });
    };
    dc.onclose = () => {
      if (this.joined?.dc === dc && this.mode === 'watching')
        this.endWatching(`The connection to ${this.host} closed.`);
    };
    dc.onmessage = (e) => {
      let msg: Msg;
      try {
        msg = JSON.parse(String(e.data));
      } catch (err) {
        return;
      }
      runInAction(() => {
        if (msg.t === 'welcome') {
          this.title = String(msg.title ?? '').slice(0, 80);
          this.chat = Array.isArray(msg.chat) ? msg.chat.slice(-50) : [];
          this.movie = msg.movie ? { ...msg.movie, at: Date.now() } : null;
        } else if (msg.t === 'roster') {
          this.roster = Array.isArray(msg.roster) ? msg.roster : [];
        } else if (msg.t === 'movie') {
          this.movie = msg.movie ? { ...msg.movie, at: Date.now() } : null;
        } else if (msg.t === 'chat' && msg.from) {
          this.chat.push({
            from: msg.from,
            text: String(msg.text).slice(0, 1000),
            time: msg.time ?? Date.now(),
          });
          if (this.chat.length > 200) this.chat.splice(0, 50);
        }
      });
      if (msg.t === 'bye') this.endWatching(`${this.host} closed the Theater.`);
    };
  }

  /** Leave the Theater we're watching. */
  leave() {
    const j = this.joined;
    if (!j) return;
    if (j.dc.readyState === 'open') j.dc.send(JSON.stringify({ t: 'bye' }));
    this.send(this.host, { hangup: { id: j.id } });
    this.endWatching(null);
  }

  @action
  private endWatching(why: string | null) {
    const j = this.joined;
    this.joined = null;
    if (this.joinTimer) clearTimeout(this.joinTimer);
    this.joinTimer = null;
    if (this.seenTimer) clearTimeout(this.seenTimer);
    this.seenTimer = null;
    if (j) {
      j.voiceEl.srcObject = null;
      j.dc.onclose = null;
      j.dc.close();
      j.pc.close();
    }
    this.stopMic();
    this.mode = 'idle';
    this.status = null;
    this.filmStream = null;
    this.roster = [];
    this.movie = null;
    this.title = '';
    this.host = '';
    this.error = why;
  }

  // ------------------ invitations ------------------ //

  @action
  private onInvite(from: string, sdp: string): boolean {
    if (!sdp.startsWith(INVITE_SDP)) return false;
    let title = '';
    try {
      title = String(JSON.parse(sdp.slice(INVITE_SDP.length)).title ?? '');
    } catch (e) {
      return false;
    }
    const now = Date.now();
    this.invites = [
      { host: from, title: title.slice(0, 80), at: now },
      ...this.invites.filter(
        (i) => i.host !== from && now - i.at < INVITE_TTL_MS
      ),
    ];
    notify(`${from} invites you to Theater`, title || 'Watch together');
    return true;
  }

  @action
  dismissInvite(host: string) {
    this.invites = this.invites.filter((i) => i.host !== host);
  }

  // ------------------ the window ------------------ //

  // Closing the Theater window leaves (or closes) the Theater. A short
  // delay lets a remount of the same window keep it.
  windowOpened() {
    if (this.windowTimer) clearTimeout(this.windowTimer);
    this.windowTimer = null;
    this.windowOpen = true;
    if (this.ready) this.checkLine();
  }

  windowClosed() {
    this.windowOpen = false;
    if (this.windowTimer) clearTimeout(this.windowTimer);
    this.windowTimer = setTimeout(() => {
      this.windowTimer = null;
      if (this.mode === 'hosting') this.closeTheater();
      else if (this.joined) this.leave();
    }, 500);
  }
}

export const theaterStore = new TheaterStore();
// for trying it out from the developer console
(window as any).__realmTheater = theaterStore;
