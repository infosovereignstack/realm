// Kino: watch a video together, ship to ship.
//
// It grew out of Realm's Theater, and still speaks its language: the
// ids below keep the old name, so Kino and Realms that have it watch
// together.
//
// One ship hosts a Kino; friends join it by the host's @p. Nothing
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
//   us -> us         offer  theater/ping/<nonce>     can Kino hear our ship?
//   us -> us         offer  theater/who/<nonce>      is one of our devices hosting?
//   us -> us         offer  theater/mine/<nonce>     this device is (or has that request)
//
// The media then runs straight from the host to each viewer: the film's
// picture and stereo sound, and a voice track both ways. The host mixes
// the voices, so each viewer gets one voice stream (everyone but
// themselves) and nothing is ever renegotiated. A data channel on the
// same connection carries play, pause and seek, who is watching, and
// chat. Other clients ignore signals whose ids they don't know, so a
// Kino never rings anyone.
//
// Instead of streaming, the host can give everyone a copy of the file
// first (sent over the same connection, saved to disk by the main
// process), or show a link (see links.ts) that everyone loads
// themselves. Then each computer plays its own and follows the host's
// play, pause and seek.
//
// A streamed film can also go from watcher to watcher when the host can't
// keep up: see relay.ts.
//
// Pals find a Public or Friends Kino on their home screen: it is
// announced as a %trunk line named realm-theater whose members are our
// mutual pals. %trunk tells each member once when it opens, changes or
// closes, and their ship keeps the list, so nobody polls anyone.
//
// A Public one is also listed for everyone: our ship's %kino tells the
// discovery ship (desk/lib/kino.hoon) its name and how many watch, and
// asks it for the list when the home screen shows.
import { configure, makeObservable, observable, reaction, runInAction } from 'mobx';

import {
  fingerprint,
  FriendsIPC,
  notify,
  CopyIPC,
  RoomsIPC,
  type PublicRoom,
  TrunkIPC,
  type TrunkHostedRoom,
  type TrunkLine,
  type TrunkSig,
} from './shims';

// the desktop's store, as it is: its changes needn't all be in actions
configure({ enforceActions: 'never' });

import { findVideo, type LinkSource } from './links';
import { HlsPlayer, type Player, VideoPlayer, VimeoPlayer, YouTubePlayer } from './players';
import { isRelayMsg, MAX_DIRECT, RELAY_MARK, RelayHost, type RelayMsg, RelayPeer, type Seat } from './relay';
import { settings } from './settings';

const SIG = 'theater/';
const INVITE = 'theater/invite/';
const INVITE_SDP = 'realm-theater:';
const SEEN = 'theater/seen/';
/** the %trunk line that tells pals our Kino is open */
export const KINO_LINE = 'realm-theater';
const PING = 'theater/ping/';
const MINE = 'theater/mine/';
const WHO = 'theater/who/';
/** how long our other devices get to say they're the ones hosting */
const TAKEN_WAIT_MS = 4_000;

const MAX_VIEWERS = MAX_DIRECT;
/** with watchers passing the film on */
const MAX_RELAYED = 24;
/** copies going out at once; the rest wait their turn */
const MAX_COPYING = 8;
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
/** how long before a viewer says the host hasn't answered */
const SEEN_WAIT_MS = 15_000;
const INVITE_ACK_MS = 20_000;

/** a copy goes out in pieces this big (Chromium takes up to 256 KiB) */
const PIECE = 64 * 1024;
const READ_SIZE = 1024 * 1024;
const BUFFER_HIGH = 8 * 1024 * 1024;
const BUFFER_LOW = 2 * 1024 * 1024;
/** and is written to disk in batches this big */
const WRITE_BATCH = 4 * 1024 * 1024;
const PROGRESS_EVERY_MS = 500;
const FOLLOW_EVERY_MS = 1_000;
const PALS_TTL_MS = 60_000;
/** how long a link or YouTube gets to start loading */
const READY_MS = 25_000;
/** re-check (locally) whether our pals changed while hosting */
const ANNOUNCE_CHECK_MS = 10 * 60_000;
/** a public Kino says it's still open (the discovery ship waits 11 minutes) */
const REPORT_EVERY_MS = 5 * 60_000;
/** people come and go in bunches: one report for them all */
const REPORT_WAIT_MS = 2_000;

const DEAF =
  "Kino isn't hearing back from your ship, so friends' join requests and invitations can't reach you. Reload Kino. If that doesn't help, check that %trunk is running on your ship.";

const seenSig = (n: string): TrunkSig => ({
  offer: { id: `${SEEN}${n}`, sdp: '', fpr: '' },
});

export const isKinoSig = (id: string) => id.startsWith(SIG);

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

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });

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

/** who comes straight in; everyone else knocks */
export type Access = 'public' | 'friends' | 'invite';
/** how a file reaches everyone */
export type Delivery = 'stream' | 'copy';
/** where everyone's picture comes from */
export type Source =
  | { kind: 'stream' }
  | { kind: 'copy'; id: string; name: string; size: number }
  | LinkSource;

export type MovieState = {
  title: string;
  playing: boolean;
  position: number;
  duration: number;
  /** a live stream: everyone's at now, more or less */
  live?: boolean;
  /** missing from a 0.0.22 host: it streamed */
  source?: Source;
};
export type MovieControl = {
  action: 'play' | 'pause' | 'seek';
  position?: number;
};
/** got: how much of a copy they have (0..1), -1 if they can't keep one */
/** from: the watcher who passes them the film, when that isn't the host */
export type Member = { ship: string; mic: boolean; got?: number | null; from?: string };
export type PalKino = { host: string; title: string };
export type ChatLine = { from: string; text: string; time: number };
export type Knock = { ship: string; id: string; sdp: string; at: number };
export type Invite = { host: string; title: string; at: number };

type Viewer = Seat & {
  id: string;
  dc: RTCDataChannel | null;
  open: boolean;
  mic: boolean;
  video: RTCRtpSender | null;
  film: RTCRtpSender | null;
  mix: MediaStreamAudioDestinationNode | null;
  voiceEl: HTMLAudioElement | null;
  source: MediaStreamAudioSourceNode | null;
  /** the copy they're getting or have, and how much */
  copyId: string | null;
  got: number | null;
  fileDc: RTCDataChannel | null;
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
      hostOnly?: boolean;
    }
  | { t: 'settings'; hostOnly: boolean; title?: string }
  | { t: 'progress'; id: string; got: number }
  | { t: 'roster'; roster: Member[] }
  | { t: 'movie'; movie: MovieState | null }
  | { t: 'chat'; from?: string; text: string; time?: number }
  | { t: 'control'; action: MovieControl['action']; position?: number }
  | { t: 'mic'; on: boolean }
  | { t: 'bye'; why?: string }
  | RelayMsg;

export class KinoStore {
  ourId = '';
  mode: 'idle' | 'hosting' | 'joining' | 'watching' = 'idle';
  /** the Kino's name */
  title = '';
  /** the host's @p (ours when hosting) */
  host = '';
  roster: Member[] = [];
  /** the film's state; `at` is when we learned it, for the time line */
  movie: (MovieState & { at: number }) | null = null;
  chat: ChatLine[] = [];
  knocks: Knock[] = [];
  invites: Invite[] = [];
  invited: string[] = [];
  recent: string[] = [];
  error: string | null = null;
  notice: string | null = null;
  status: string | null = null;
  micOn = false;
  savedTitle = '';
  /** viewer: the film as it arrives */
  filmStream: MediaStream | null = null;
  /** what plays here: the host's film, or a viewer's own copy or link */
  player: Player | null = null;
  /** bumped when the player changes state, to redraw controls */
  playerTick = 0;
  movieTitle = '';
  /** host: who comes straight in */
  access: Access = 'friends';
  /** host: stream the file, or give everyone a copy first */
  delivery: Delivery = 'stream';
  /** only the host plays, pauses and skips */
  hostOnly = false;
  /** viewer: our copy so far, while it arrives */
  copy: { got: number; size: number; failed?: string } | null =
    null;
  /** Kinos our pals have open, as their ships told ours */
  palKinos: PalKino[] = [];
  /** Public Kinos, as the discovery ship lists them */
  publicKinos: PublicRoom[] = [];
  /** whether a signal to our own ship came back: null until checked */
  hearing: boolean | null = null;

  /** %trunk on our ship: whether it's there, and its ICE servers */
  private trunk: { ready: boolean; ice: RTCIceServer[] } = {
    ready: false,
    ice: [],
  };
  private viewers = new Map<string, Viewer>();
  private joined: Joined | null = null;
  private joinTimer: ReturnType<typeof setTimeout> | null = null;
  private knockTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private stateTimer: ReturnType<typeof setInterval> | null = null;
  private capture: MediaStream | null = null;
  private movieUrl: string | null = null;
  /** what everyone plays now (host), or what the host said (viewer) */
  private source: Source | null = null;
  /** host: the file a copy is made from */
  private copyFile: File | null = null;
  /** viewer: the copy we keep, by id */
  private localCopy: string | null = null;
  private followTimer: ReturnType<typeof setInterval> | null = null;
  private pals: { at: number; set: Set<string> } | null = null;
  /** the line we last announced, so an unchanged one isn't sent again */
  private announced: string | null = null;
  /** what the discovery ship was last told, null if we're not listed */
  private reported: string | null = null;
  private reportTimer: ReturnType<typeof setTimeout> | null = null;
  private ac: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micGain: GainNode | null = null;
  private windowTimer: ReturnType<typeof setTimeout> | null = null;
  private windowOpen = false;
  private pings = new Map<string, () => void>();
  /** join requests another of our devices is answering */
  private taken = new Set<string>();
  private checking: Promise<boolean> | null = null;
  private joinSeen = false;
  private seenTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingInvites = new Map<
    string,
    { ship: string; timer: ReturnType<typeof setTimeout> }
  >();

  private relays = new RelayHost({
    seats: () => this.viewers,
    streaming: () => this.mode === 'hosting' && this.source?.kind === 'stream' && !!this.player?.playing,
    enabled: () => settings.restream,
    send: (ship, m) => {
      const v = this.viewers.get(ship);
      if (v) this.sendTo(v, m);
    },
    serve: (ship) => {
      const v = this.viewers.get(ship);
      if (v) this.fillFilm(v);
    },
    changed: () => this.publishRoster(),
    nonce,
  });
  private relay = new RelayPeer({
    ice: () => this.iceConfig(),
    send: (m) => {
      const dc = this.joined?.dc;
      if (dc?.readyState === 'open') dc.send(JSON.stringify(m));
    },
    enabled: () => settings.restream,
    direct: () => this.joined?.film ?? null,
    show: (s) => runInAction(() => (this.filmStream = s)),
    playing: () => !!this.movie?.playing && this.source?.kind === 'stream',
    iceDone,
    stereo: stereoOpus,
    videoBitrate: VIDEO_BITRATE,
    audioBitrate: FILM_AUDIO_BITRATE,
  });

  constructor() {
    makeObservable(this, {
      ourId: observable,
      mode: observable,
      title: observable,
      host: observable,
      roster: observable,
      movie: observable.ref,
      chat: observable,
      knocks: observable,
      invites: observable,
      invited: observable,
      recent: observable,
      error: observable,
      notice: observable,
      status: observable,
      micOn: observable,
      savedTitle: observable,
      filmStream: observable.ref,
      player: observable.ref,
      playerTick: observable,
      movieTitle: observable,
      access: observable,
      delivery: observable,
      hostOnly: observable,
      copy: observable.ref,
      palKinos: observable,
      publicKinos: observable,
      hearing: observable,
    });
    reaction(
      () => settings.restream,
      (on) => {
        if (this.mode === 'hosting' && !on) this.relays.gather();
        else if (this.mode === 'watching') this.relay.hello();
      }
    );
    // keep checking while it matters: a Kino open, or the window up
    // to receive invitations
    setInterval(() => {
      if (this.ready && (this.windowOpen || this.mode === 'hosting'))
        this.checkLine();
    }, CHECK_EVERY_MS);
    // pals added or removed while we host: the line follows, if it changed
    setInterval(() => {
      if (this.mode === 'hosting') this.announce(true);
    }, ANNOUNCE_CHECK_MS);
    setInterval(() => {
      this.reported = this.reported && '';
      this.report();
    }, REPORT_EVERY_MS);
    // closed: pals stop seeing it, and everyone here hears it at once
    window.addEventListener('pagehide', () => {
      if (this.mode === 'hosting') this.closeKino();
      else if (this.active) this.leave();
    });
  }

  attach(ourId: string, trunk: { ready: boolean; ice: RTCIceServer[] }) {
    this.trunk = trunk;
    if (this.ourId !== ourId) {
      this.ourId = ourId;
      this.load();
    }
  }

  /** Kino needs %trunk on our ship for the handshake. */
  get ready() {
    return this.trunk.ready;
  }

  get active() {
    return this.mode !== 'idle';
  }

  // ------------------ saved bits ------------------ //

  private get key() {
    return `kino.${this.ourId}`;
  }

  private load() {
    try {
      const raw = JSON.parse(localStorage.getItem(this.key) || '{}');
      this.recent = Array.isArray(raw.recent) ? raw.recent.slice(0, 8) : [];
      this.invited = Array.isArray(raw.invited) ? raw.invited : [];
      this.savedTitle = typeof raw.title === 'string' ? raw.title : '';
      if (['public', 'friends', 'invite'].includes(raw.access))
        this.access = raw.access;
      if (['stream', 'copy'].includes(raw.delivery))
        this.delivery = raw.delivery;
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
        access: this.access,
        delivery: this.delivery,
      })
    );
  }

  private remember(host: string) {
    this.recent = [host, ...this.recent.filter((h) => h !== host)].slice(0, 8);
    this.save();
  }

  forget(host: string) {
    this.recent = this.recent.filter((h) => h !== host);
    this.save();
  }

  uninvite(ship: string) {
    this.invited = this.invited.filter((s) => s !== ship);
    this.save();
  }

  clearError() {
    this.error = null;
  }

  clearNotice() {
    this.notice = null;
  }

  private iceConfig(): RTCConfiguration {
    return { iceServers: this.trunk.ice };
  }

  /** Resolves false (and says so) if our own ship refused to send it. */
  private send(ship: string, sig: TrunkSig): Promise<boolean> {
    return Promise.resolve(TrunkIPC.sendSignal(ship, sig)).then(
      () => true,
      () => {
        runInAction(
          () =>
            (this.error = `Your ship wouldn't send that to ${ship}. Is Kino still connected to your ship?`)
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
  onSignal(from: string, sig: TrunkSig) {
    const id = sigIdOf(sig);
    if (id.startsWith(PING)) {
      if (from === this.ourId) this.pings.get(id.slice(PING.length))?.();
      return;
    }
    if (id.startsWith(WHO)) {
      if (from === this.ourId && this.mode === 'hosting')
        this.send(this.ourId, { offer: { id: `${MINE}${id.slice(WHO.length)}`, sdp: '', fpr: '' } });
      return;
    }
    if (id.startsWith(MINE)) {
      if (from === this.ourId) this.taken.add(id.slice(MINE.length));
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
    else if ('hangup' in sig) this.endWatching(`${from} closed the Kino.`);
  }

  // ------------------ hosting ------------------ //

  openKino(title: string) {
    if (!this.ready) {
      this.error = "Kino needs %trunk on your ship. Install %trunk on your ship (it's what calls and rooms use).";
      return;
    }
    if (this.active) return;
    const name = title.trim().slice(0, 80) || `${this.ourId}'s Kino`;
    this.mode = 'hosting';
    this.title = name;
    this.host = this.ourId;
    this.chat = [];
    this.movie = null;
    this.error = null;
    this.savedTitle = title.trim();
    this.save();
    this.publishRoster();
    this.relays.start();
    this.checkLine();
    this.announce();
  }

  closeKino(why = 'closed') {
    if (this.mode !== 'hosting') return;
    this.relays.stop();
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
    this.hostOnly = false;
    this.announce();
  }

  private onJoinOffer(from: string, id: string, sdp: string) {
    const n = id.split('/')[2] ?? '';
    if (this.mode !== 'hosting') {
      // another of our devices may be the one hosting: it says so
      setTimeout(() => {
        if (!this.taken.delete(n)) this.send(from, { reject: { id, reason: 'not open' } });
      }, TAKEN_WAIT_MS);
      return;
    }
    // say at once that it arrived, so they don't wait in the dark
    if (n) {
      this.send(from, seenSig(n));
      this.send(this.ourId, { offer: { id: `${MINE}${n}`, sdp: '', fpr: '' } });
    }
    // the same ship again (a reload, a second try): the new one wins
    const old = this.viewers.get(from);
    if (old) {
      this.closeViewer(old);
      this.viewers.delete(from);
      this.relays.left(from);
    }
    this.knocks = this.knocks.filter((k) => k.ship !== from);
    const room = settings.restream && sdp.includes(RELAY_MARK) ? MAX_RELAYED : MAX_VIEWERS;
    if (this.viewers.size >= room) {
      this.send(from, { reject: { id, reason: 'full' } });
      return;
    }
    this.mayComeIn(from).then((yes) => {
      if (this.mode !== 'hosting') return;
      if (yes) this.admit(from, id, sdp);
      else this.knock(from, id, sdp);
    });
  }

  /** Public lets anyone in, Friends our mutual pals, and always the invited. */
  private async mayComeIn(ship: string) {
    if (this.access === 'public' || this.invited.includes(ship)) return true;
    if (this.access === 'friends') return (await this.loadPals()).has(ship);
    return false;
  }

  private knock(from: string, id: string, sdp: string) {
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
    notify(`${from} wants to come in`);
  }

  private refuse(k: Knock, reason: string) {
    const t = this.knockTimers.get(k.id);
    if (t) clearTimeout(t);
    this.knockTimers.delete(k.id);
    this.send(k.ship, { reject: { id: k.id, reason } });
  }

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
      copyId: null,
      got: null,
      fileDc: null,
      can: false,
      restream: false,
      from: null,
      since: Date.now(),
      room: 2,
    };
    this.viewers.set(ship, v);
    pc.ondatachannel = (e) => this.hostChannel(v, e.channel);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        v.since = Date.now();
        this.setBitrates(v);
      }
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
      if (!video || !film || !voice) throw new Error('not a Kino offer');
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
        hostOnly: this.hostOnly,
      });
      this.publishRoster();
      this.sendCopy(v);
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
        if (this.hostOnly) return;
        this.applyControl({ action: msg.action, position: msg.position });
      } else if (msg.t === 'progress') {
        if (this.source?.kind !== 'copy' || msg.id !== this.source.id) return;
        const got = Number(msg.got);
        v.got = got < 0 ? -1 : Math.max(0, Math.min(1, got));
        if (v.got === 1 || v.got === -1) {
          v.fileDc?.close();
          this.viewers.forEach((w) => this.sendCopy(w));
        }
        this.publishRoster();
      } else if (msg.t === 'chat') {
        this.addChat(v.ship, msg.text);
      } else if (msg.t === 'mic') {
        v.mic = !!msg.on;
        this.publishRoster();
      } else if (msg.t === 'bye') {
        this.dropViewer(v.ship, v.id);
      } else if (isRelayMsg(msg)) this.relays.onMessage(v.ship, msg);
    };
  }

  private dropViewer(ship: string, id?: string) {
    const v = this.viewers.get(ship);
    if (!v || (id && v.id !== id)) return;
    this.viewers.delete(ship);
    this.closeViewer(v);
    this.relays.left(ship);
    this.viewers.forEach((w) => this.sendCopy(w));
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
    v.fileDc?.close();
    v.dc?.close();
    v.pc.close();
  }

  private sendTo(v: Viewer, msg: Msg) {
    if (v.dc?.readyState === 'open') v.dc.send(JSON.stringify(msg));
  }

  private broadcast(msg: Msg) {
    this.viewers.forEach((v) => this.sendTo(v, msg));
  }

  private publishRoster() {
    if (this.mode !== 'hosting') return;
    const copying = this.source?.kind === 'copy';
    const roster: Member[] = [
      { ship: this.ourId, mic: this.micOn, got: copying ? 1 : null },
    ];
    this.viewers.forEach((v) => {
      if (v.open)
        roster.push({
          ship: v.ship,
          mic: v.mic,
          got: copying ? v.got : null,
          ...(v.from && this.source?.kind === 'stream' ? { from: v.from } : {}),
        });
    });
    this.roster = roster;
    this.broadcast({ t: 'roster', roster });
    this.reportSoon();
  }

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
              (this.notice = `No word back from ${ship} yet. If they don't see your invitation, they may be offline, or not have Realm or Kino open. They can still join with your name, ${this.ourId}.`)
          );
        }, INVITE_ACK_MS),
      });
      this.send(ship, { offer: { id: `${INVITE}${n}`, sdp, fpr: '' } });
      this.notice = `Invited ${ship}. They can join from their Kino.`;
    }
    return true;
  }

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
      this.status = `${from} got your request. Waiting for them to let you in…`;
      return;
    }
    const p = this.pendingInvites.get(n);
    if (p && p.ship === from) {
      clearTimeout(p.timer);
      this.pendingInvites.delete(n);
      this.notice = `${from} got your invitation.`;
    }
  }

  private onInviteFailed(from: string, n: string) {
    const p = this.pendingInvites.get(n);
    if (!p || p.ship !== from) return;
    clearTimeout(p.timer);
    this.pendingInvites.delete(n);
    this.notice = `Couldn't deliver your invitation to ${from}: their ship didn't take it. They can still join with your name, ${this.ourId}.`;
  }

  // ------------------ the film (host) ------------------ //

  /** Show a file: streamed, or as a copy for everyone, per `delivery`. */
  async startMovie(file: File) {
    if (this.mode !== 'hosting') return;
    this.stopMovie(false);
    runInAction(() => (this.error = null));
    const url = URL.createObjectURL(file);
    const p = new VideoPlayer(url, () => this.onPlayerChange());
    const copying = this.delivery === 'copy';
    try {
      await p.ready;
      // a copy waits for the host's play, so everyone can get it first
      if (!copying) await p.el.play();
    } catch (e) {
      p.destroy();
      URL.revokeObjectURL(url);
      runInAction(
        () =>
          (this.error = `Kino can't play ${file.name}. MP4 and MKV files with H.264 or HEVC video and AAC sound always work.`)
      );
      return;
    }
    if (this.mode !== 'hosting') {
      p.destroy();
      URL.revokeObjectURL(url);
      return;
    }
    this.movieUrl = url;
    if (copying) {
      this.copyFile = file;
      this.source = {
        kind: 'copy',
        id: nonce(),
        name: file.name,
        size: file.size,
      };
    } else {
      const el = p.el as any;
      const grab = el.captureStream ?? el.mozCaptureStream;
      if (!grab) {
        p.destroy();
        URL.revokeObjectURL(url);
        this.movieUrl = null;
        runInAction(
          () =>
            (this.error =
              "This browser can't stream a file as it plays. Choose “Everyone receives the file first” instead, or host from Realm or Chrome.")
        );
        return;
      }
      const cap: MediaStream = grab.call(el);
      // a captured element swaps its tracks when it seeks past the end or
      // restarts; send whatever it has now
      cap.onaddtrack = () => this.viewers.forEach((v) => this.fillFilm(v));
      cap.onremovetrack = () => this.viewers.forEach((v) => this.fillFilm(v));
      this.capture = cap;
      this.source = { kind: 'stream' };
    }
    this.showPlayer(p, file.name.replace(/\.[^.]+$/, ''));
    this.viewers.forEach((v) => this.fillFilm(v));
    if (copying) {
      this.viewers.forEach((v) => this.sendCopy(v));
      this.publishRoster();
    }
    this.watchForSilence(p, file.name);
  }

  /**
   * Show a link: a video file or stream anyone can load, or a YouTube or
   * Vimeo video. Every computer loads it itself and follows the host.
   */
  async startLink(raw: string): Promise<boolean> {
    if (this.mode !== 'hosting') return false;
    const sorry = (why: string) => {
      runInAction(() => (this.error = why));
      return false;
    };
    let found;
    try {
      found = await findVideo(raw);
    } catch (e) {
      return sorry((e as Error).message);
    }
    if (this.mode !== 'hosting') return false;
    runInAction(() => (this.error = null));
    let { source } = found;
    let title = found.title ?? '';
    const framed = source.kind !== 'link';
    let p = this.playerFor(source);
    if (framed) {
      // these frames load only on the stage: show it, then wait
      this.stopMovie(false);
      this.source = source;
      if (found.start) p.seek(found.start);
      p.play();
      this.showPlayer(p, title);
    }
    try {
      try {
        await withTimeout(p.ready, READY_MS);
      } catch (e) {
        // a stream can hide behind any address
        if (source.kind !== 'link' || source.hls || /\.(mp4|m4v|webm|mkv|mov)$/i.test(source.url)) throw e;
        p.destroy();
        source = { ...source, hls: true };
        p = this.playerFor(source);
        await withTimeout(p.ready, READY_MS);
      }
    } catch (e) {
      if (this.player === p) this.stopMovie();
      else p.destroy();
      return sorry(
        source.kind === 'youtube'
          ? "YouTube won't play that video here. Its owner may not allow it outside YouTube."
          : source.kind === 'vimeo'
          ? "Vimeo won't play that video here. Its owner may only allow it on some sites, or it's private."
          : "Kino can't play that link. It needs to lead to the video itself (MP4, WebM or an .m3u8 stream), not to a page with a video on it."
      );
    }
    if (this.mode !== 'hosting' || (framed && this.player !== p)) {
      if (!framed) p.destroy();
      return false;
    }
    if ((p instanceof YouTubePlayer || p instanceof VimeoPlayer) && p.title) {
      title = p.title.slice(0, 120);
      runInAction(() => (this.movieTitle = title));
    }
    if (!framed) {
      // what was on stays on until the new one can play
      this.stopMovie(false);
      this.source = source;
      this.showPlayer(p, title);
      p.play();
    }
    this.sendMovieState();
    return true;
  }

  private playerFor(source: Source): Player {
    const changed = () => this.onPlayerChange();
    if (source.kind === 'youtube')
      return new YouTubePlayer(source.video, changed, (code) =>
        runInAction(
          () =>
            (this.error =
              code === 101 || code === 150 || code === 153
                ? "This video's owner doesn't allow it to play outside YouTube."
                : "YouTube couldn't play this video.")
        )
      );
    if (source.kind === 'vimeo') return new VimeoPlayer(source.video, source.hash, changed);
    if (source.kind === 'link')
      return source.hls || /\.m3u8/i.test(source.url)
        ? new HlsPlayer(source.url, changed)
        : new VideoPlayer(source.url, changed);
    throw new Error('no player for that');
  }

  private showPlayer(p: Player, title: string) {
    this.player = p;
    this.movieTitle = title;
    this.stateTimer = setInterval(() => this.sendMovieState(), STATE_EVERY_MS);
    this.sendMovieState();
  }

  private onPlayerChange() {
    this.playerTick += 1;
    if (this.mode === 'hosting') this.sendMovieState();
  }

  /**
   * A file can open and play while one of its tracks can't be decoded:
   * MKVs with AC3, E-AC3 or DTS sound play with no sound at all, and
   * nothing reports an error. Once it has played a couple of seconds,
   * look at what was actually decoded.
   */
  private watchForSilence(p: Player, name: string) {
    if (!(p instanceof VideoPlayer)) return;
    const el = p.el;
    const check = () => {
      if (el.currentTime < 2) return;
      el.removeEventListener('timeupdate', check);
      if (this.player !== p) return;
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
            ? `${name} plays, but its picture is in a format Kino can't show. Converting it fixes that: ${fix}`
            : `No sound is coming from ${name}. If it should have sound, it's in a format Kino can't play (often AC3 or DTS in MKV files). Converting just the sound fixes that and keeps the picture as it is: ${fix}`)
      );
    };
    el.addEventListener('timeupdate', check);
  }

  stopMovie(tell = true) {
    if (this.stateTimer) clearInterval(this.stateTimer);
    this.stateTimer = null;
    this.player?.destroy();
    this.player = null;
    this.capture?.getTracks().forEach((t) => t.stop());
    this.capture = null;
    if (this.movieUrl) URL.revokeObjectURL(this.movieUrl);
    this.movieUrl = null;
    this.movieTitle = '';
    this.source = null;
    this.copyFile = null;
    this.viewers.forEach((v) => {
      v.video?.replaceTrack(null).catch(() => {});
      v.film?.replaceTrack(null).catch(() => {});
      v.fileDc?.close();
      v.fileDc = null;
      v.copyId = null;
      v.got = null;
    });
    if (tell) {
      this.broadcast({ t: 'movie', movie: null });
      this.publishRoster();
    }
  }

  // ------------------ copies (host) ------------------ //

  /**
   * Send the film to one viewer on its own data channel: a header, then
   * the file in pieces, paced by what the channel has buffered.
   */
  private async sendCopy(v: Viewer) {
    const src = this.source;
    const file = this.copyFile;
    if (src?.kind !== 'copy' || !file || !v.open || v.copyId === src.id) return;
    const going = [...this.viewers.values()].filter(
      (w) => w.copyId === src.id && w.got !== 1 && w.got !== -1
    ).length;
    if (going >= MAX_COPYING) return;
    v.copyId = src.id;
    v.got = 0;
    v.fileDc?.close();
    const dc = v.pc.createDataChannel(`file:${src.id}`, { ordered: true });
    v.fileDc = dc;
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = BUFFER_LOW;
    const live = () =>
      dc.readyState === 'open' &&
      v.fileDc === dc &&
      this.source?.kind === 'copy' &&
      this.source.id === src.id;
    try {
      await new Promise<void>((resolve, reject) => {
        dc.onopen = () => resolve();
        dc.onclose = () => reject(new Error('closed'));
      });
      dc.send(JSON.stringify({ id: src.id, name: src.name, size: src.size }));
      for (let off = 0; off < file.size; ) {
        if (dc.bufferedAmount > BUFFER_HIGH)
          await new Promise<void>((resolve) => {
            dc.onbufferedamountlow = () => resolve();
            dc.onclose = () => resolve();
          });
        if (!live()) return;
        // eslint-disable-next-line no-await-in-loop
        const buf = await file.slice(off, off + READ_SIZE).arrayBuffer();
        if (!live()) return;
        for (let i = 0; i < buf.byteLength; i += PIECE)
          dc.send(buf.slice(i, i + PIECE));
        off += buf.byteLength;
      }
    } catch (e) {
      // they left, or the film changed
    }
  }

  // ------------------ the film (everyone) ------------------ //

  private fillFilm(v: Viewer) {
    // whoever gets it from another watcher doesn't need it from us
    const cap = v.from ? null : this.capture;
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
    const p = this.player;
    if (!p || !this.source) return null;
    return {
      title: this.movieTitle,
      playing: p.playing,
      position: p.time,
      duration: p.duration,
      ...(p.live ? { live: true } : {}),
      source: this.source,
    };
  }

  private sendMovieState() {
    this.broadcast({ t: 'movie', movie: this.movieState() });
  }

  private applyControl(c: MovieControl) {
    const p = this.player;
    if (!p) return;
    if (c.action === 'play') p.play();
    else if (c.action === 'pause') p.pause();
    else if (c.action === 'seek' && typeof c.position === 'number')
      p.seek(c.position);
  }

  /** Whether we may play, pause and seek right now. */
  get canControl() {
    return this.mode === 'hosting' || !this.hostOnly;
  }

  /** Play, pause or seek: ours directly, theirs by asking the host. */
  controlMovie(c: MovieControl) {
    if (this.mode === 'hosting') return this.applyControl(c);
    if (this.hostOnly) return;
    const dc = this.joined?.dc;
    if (dc?.readyState === 'open')
      dc.send(JSON.stringify({ t: 'control', ...c }));
  }

  // ------------------ settings (host) ------------------ //

  /** A new name for the Kino we host: everyone watching sees it at once. */
  rename(raw: string) {
    const name = raw.trim().slice(0, 80);
    if (this.mode !== 'hosting') return;
    this.title = name || `${this.ourId}'s Kino`;
    this.savedTitle = name;
    this.save();
    this.broadcast({ t: 'settings', hostOnly: this.hostOnly, title: this.title });
    this.announce();
  }

  setAccess(a: Access) {
    this.access = a;
    this.save();
    this.announce();
  }

  setDelivery(d: Delivery) {
    this.delivery = d;
    this.save();
  }

  setHostOnly(on: boolean) {
    this.hostOnly = on;
    if (this.mode === 'hosting')
      this.broadcast({ t: 'settings', hostOnly: on });
  }

  /** Our mutual pals, from %pals cached a minute. */
  private async loadPals(fresh = false): Promise<Set<string>> {
    if (!fresh && this.pals && Date.now() - this.pals.at < PALS_TTL_MS)
      return this.pals.set;
    let set = this.pals?.set ?? new Set<string>();
    try {
      const rows: any[] = (await FriendsIPC.getFriends()) ?? [];
      set = new Set(
        rows
          .filter((r) => r?.status === 'fren')
          .map((r) => normalizeShip(String(r.patp)))
          .filter((x): x is string => !!x && x !== this.ourId)
      );
    } catch (e) {
      // keep what we had
    }
    this.pals = { at: Date.now(), set };
    return set;
  }

  /**
   * Tell our pals (or stop telling them) that our Kino is open, by
   * opening or closing its %trunk line. Sent only when something they'd
   * see changed: the title, the pals, or whether it's listed at all.
   */
  private async announce(fresh = false) {
    this.report();
    const listed = this.mode === 'hosting' && this.access !== 'invite';
    if (!listed) {
      if (this.announced === null) return;
      this.announced = null;
      TrunkIPC.closeRoom(KINO_LINE).catch(() => {});
      return;
    }
    const pals = [...(await this.loadPals(fresh))].sort();
    if (this.mode !== 'hosting' || this.access === 'invite') return;
    const key = JSON.stringify([this.title, pals]);
    if (key === this.announced) return;
    this.announced = key;
    TrunkIPC.openRoom(KINO_LINE, this.title, pals, []).catch(() => {
      this.announced = null;
    });
  }

  // ------------------ public Kinos ------------------ //

  /** Tell the discovery ship what's new about our public Kino, or that it's over. */
  private report() {
    if (this.reportTimer) clearTimeout(this.reportTimer);
    this.reportTimer = null;
    if (this.mode !== 'hosting' || this.access !== 'public') {
      if (this.reported === null) return;
      this.reported = null;
      RoomsIPC.close().catch(() => {});
      return;
    }
    const watching = Math.max(1, this.roster.length);
    const key = JSON.stringify([this.title, watching]);
    if (key === this.reported) return;
    this.reported = key;
    RoomsIPC.open(this.title, watching).catch(() => {
      // said again with the next change, or in a few minutes
      if (this.reported === key) this.reported = '';
    });
  }

  private reportSoon() {
    if (this.access !== 'public' || this.reported === null) return;
    if (!this.reportTimer)
      this.reportTimer = setTimeout(() => this.report(), REPORT_WAIT_MS);
  }

  /** Ask for the list again; it arrives in onPublic. */
  look() {
    if (this.ready) RoomsIPC.look().catch(() => {});
  }

  onPublic(rooms: PublicRoom[]) {
    this.publicKinos = rooms.filter((r) => r.host !== this.ourId);
    // still listed from a Kino that never closed (a crash)
    if (rooms.length > this.publicKinos.length && this.mode !== 'hosting')
      this.unlessHosting(() => RoomsIPC.close());
  }

  // ------------------ pals' Kinos ------------------ //

  /** What our ship knows at connect: pals' open Kinos, and our own. */
  onLines(lines: TrunkLine[], hosted: TrunkHostedRoom[]) {
    this.palKinos = (lines ?? [])
      .filter((l) => l.name === KINO_LINE)
      .map((l) => ({
        host: normalizeShip(String(l.host)) ?? '',
        title: l.title ?? '',
      }))
      .filter((t) => t.host && t.host !== this.ourId);
    // a line left open by a Kino that didn't close (a crash, a quit): close
    // it, unless another of our devices says it's hosting
    if (
      this.mode !== 'hosting' &&
      (hosted ?? []).some((h) => h.name === KINO_LINE)
    )
      this.unlessHosting(() => TrunkIPC.closeRoom(KINO_LINE));
  }

  /** Do this unless another of our devices says it's the one hosting. */
  private unlessHosting(clear: () => Promise<unknown>) {
    const n = nonce();
    this.send(this.ourId, { offer: { id: `${WHO}${n}`, sdp: '', fpr: '' } });
    setTimeout(() => {
      if (!this.taken.delete(n) && this.mode !== 'hosting')
        clear().catch(() => {});
    }, TAKEN_WAIT_MS);
  }

  onLineOpen(from: string, title: string) {
    const host = normalizeShip(String(from));
    if (!host || host === this.ourId) return;
    const known = this.palKinos.some((t) => t.host === host);
    this.palKinos = [
      { host, title: title ?? '' },
      ...this.palKinos.filter((t) => t.host !== host),
    ];
    if (known || this.windowOpen || this.mode !== 'idle') return;
    notify(`${host} opened a Kino`);
  }

  onLineShut(from: string) {
    const host = normalizeShip(String(from));
    this.palKinos = this.palKinos.filter((t) => t.host !== host);
  }

  /** Read the list again from our own ship: a local scry, no traffic. */
  async refreshLines() {
    try {
      const lines = (await TrunkIPC.getLines()) as TrunkLine[];
      runInAction(() => {
        this.palKinos = (lines ?? [])
          .filter((l) => l.name === KINO_LINE)
          .map((l) => ({
            host: normalizeShip(String(l.host)) ?? '',
            title: l.title ?? '',
          }))
          .filter((t) => t.host && t.host !== this.ourId);
      });
    } catch (e) {
      // keep what we had
    }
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
      if (!navigator.mediaDevices) {
        runInAction(
          () =>
            (this.error =
              'The microphone only works when your ship is opened over https.')
        );
        return;
      }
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
              "Kino can't use your microphone. Allow it for this page, and for Realm in your device's settings.")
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
            "That's your own ship. Host a Kino instead, and friends join you.")
      );
      return;
    }
    if (!this.ready) {
      runInAction(
        () =>
          (this.error =
            "Kino needs %trunk on your ship. Install %trunk on your ship (it's what calls and rooms use).")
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
    // the host opens one more channel per copy it sends us
    pc.ondatachannel = (e) => {
      if (this.joined?.pc === pc && e.channel.label.startsWith('file:'))
        this.receiveCopy(e.channel);
    };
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
      this.endWatching("Kino couldn't set up the connection.");
      return;
    }
    if (this.joined?.id !== id) return;
    if (!(await heard)) {
      if (this.joined?.id === id) this.endWatching(DEAF);
      return;
    }
    if (this.joined?.id !== id) return;
    const sdp = `${pc.localDescription?.sdp ?? ''}${RELAY_MARK}\r\n`;
    const sent = await this.send(host, {
      offer: { id, sdp, fpr: fingerprint(sdp) },
    });
    if (!sent) {
      this.endWatching(
        `Your ship wouldn't send your request to ${host}. Is Kino still connected to your ship?`
      );
      return;
    }
    this.remember(host);
    this.seenTimer = setTimeout(() => {
      this.seenTimer = null;
      if (this.mode === 'joining' && this.joined?.id === id && !this.joinSeen)
        runInAction(
          () =>
            (this.status = `Asked ${host}, but no word back yet. Still waiting…`)
        );
    }, SEEN_WAIT_MS);
    this.joinTimer = setTimeout(() => {
      if (this.mode === 'joining' && this.joined?.id === id)
        this.endWatching(
          this.joinSeen
            ? `${host} didn't let you in in time. Try again, or ask them to watch for your request.`
            : `${host} never answered. They need their Kino open on a device that's connected to their ship. Reloading it often helps.`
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
      this.endWatching(`${this.host}'s answer didn't make sense to Kino.`);
    }
  }

  private onRejected(reason: string) {
    const h = this.host;
    const why: Record<string, string> = {
      'not open': `${h} doesn't have a Kino open right now.`,
      declined: `${h} didn't let you in.`,
      'no answer': `${h} didn't answer your knock.`,
      full: `${h}'s Kino is full.`,
      closed: `${h} closed the Kino.`,
      unreachable: `Couldn't reach ${h}'s ship.`,
      'bad offer': `${h}'s Kino couldn't read the request. Is it up to date?`,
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
      this.relay.hello();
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
          this.hostOnly = !!msg.hostOnly;
          this.onMovie(msg.movie);
        } else if (msg.t === 'roster') {
          this.roster = Array.isArray(msg.roster) ? msg.roster : [];
        } else if (msg.t === 'movie') {
          this.onMovie(msg.movie);
        } else if (msg.t === 'settings') {
          this.hostOnly = !!msg.hostOnly;
          if (msg.title) this.title = String(msg.title).slice(0, 80);
        } else if (msg.t === 'chat' && msg.from) {
          this.chat.push({
            from: msg.from,
            text: String(msg.text).slice(0, 1000),
            time: msg.time ?? Date.now(),
          });
          if (this.chat.length > 200) this.chat.splice(0, 50);
        }
      });
      if (msg.t === 'bye') this.endWatching(`${this.host} closed the Kino.`);
      else if (isRelayMsg(msg)) this.relay.onMessage(msg);
    };
  }

  /** Leave the Kino we're watching. */
  leave() {
    const j = this.joined;
    if (!j) return;
    if (j.dc.readyState === 'open') j.dc.send(JSON.stringify({ t: 'bye' }));
    this.send(this.host, { hangup: { id: j.id } });
    this.endWatching(null);
  }

  private endWatching(why: string | null) {
    const j = this.joined;
    this.relay.stop();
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
    this.dropLocal();
    this.hostOnly = false;
    this.mode = 'idle';
    this.status = null;
    this.filmStream = null;
    this.roster = [];
    this.movie = null;
    this.title = '';
    this.host = '';
    this.error = why;
  }

  // ------------------ following the host (viewer) ------------------ //

  /** The host's film changed or moved: load what it needs, then follow. */
  private onMovie(m: MovieState | null) {
    this.movie = m ? { ...m, at: Date.now() } : null;
    const src = m?.source ?? (m ? { kind: 'stream' as const } : null);
    const same = JSON.stringify(src) === JSON.stringify(this.source) && !!src;
    if (!same) {
      this.dropLocal();
      this.source = src;
      if (src && (src.kind === 'link' || src.kind === 'youtube' || src.kind === 'vimeo'))
        this.loadLocal(this.playerFor(src), m?.title ?? '');
      // a copy plays once it has arrived (receiveCopy)
    }
    this.follow();
  }

  private async loadLocal(p: Player, title: string) {
    runInAction(() => {
      this.player = p;
      this.movieTitle = title;
    });
    try {
      await withTimeout(p.ready, READY_MS);
    } catch (e) {
      if (this.player !== p) return;
      runInAction(
        () =>
          (this.error =
            this.source?.kind === 'youtube'
              ? "YouTube won't play this video here."
              : this.source?.kind === 'vimeo'
              ? "Vimeo won't play this video here."
              : `Kino can't play the host's link here.`)
      );
      return;
    }
    if (this.player !== p) return;
    this.followTimer = setInterval(() => this.follow(), FOLLOW_EVERY_MS);
    this.follow();
  }

  /** Match the host: where it is now, and whether it plays. */
  private follow() {
    const p = this.player;
    const m = this.movie;
    if (!p || !m || this.mode !== 'watching') return;
    const d = p.duration || m.duration;
    let target = m.position + (m.playing ? (Date.now() - m.at) / 1000 : 0);
    if (d) target = Math.min(target, d);
    // a link buffers as it goes; a copy is all here
    const slack = this.source?.kind === 'copy' ? 0.75 : 1.5;
    const live = m.live || p.live;
    if (!live && !p.busy && Math.abs(p.time - target) > (m.playing ? slack : 0.15)) p.seek(target);
    if (m.playing && !p.playing) p.play();
    else if (!m.playing && p.playing) p.pause();
  }

  /** Our player, our copy and the timer that follows: all gone. */
  private dropLocal() {
    if (this.followTimer) clearInterval(this.followTimer);
    this.followTimer = null;
    if (this.mode !== 'hosting') {
      this.player?.destroy();
      this.player = null;
    }
    if (this.localCopy) CopyIPC.dropCopy(this.localCopy).catch(() => {});
    this.localCopy = null;
    this.copy = null;
    if (this.mode !== 'hosting') this.source = null;
  }

  /** Wait (a little) for the host to say which film is showing. */
  private async showingCopy(id: string) {
    for (let i = 0; i < 50; i += 1) {
      const src = this.source;
      if (src?.kind === 'copy' && src.id === id) return src;
      if (this.mode !== 'watching' && this.mode !== 'joining') return null;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  }

  /**
   * Receive a copy of the film and keep it on disk; then play it. The
   * channel can open before the host's word on what's showing has been
   * read, so the header waits for that; pieces queue behind it.
   */
  private receiveCopy(dc: RTCDataChannel) {
    dc.binaryType = 'arraybuffer';
    // our copy has a name of its own: the host's id isn't ours to trust
    const local = nonce();
    let hostId = '';
    let name = '';
    let size = 0;
    let headed = false;
    let failed = false;
    let got = 0;
    let written = 0;
    let batch: Uint8Array[] = [];
    let batched = 0;
    let lastReport = 0;
    let finishing = false;
    let queue: Promise<boolean> = Promise.resolve(false);
    const mine = () => this.localCopy === local;
    const report = (frac: number) => {
      const j = this.joined;
      if (j?.dc.readyState === 'open' && hostId)
        j.dc.send(JSON.stringify({ t: 'progress', id: hostId, got: frac }));
    };
    const fail = (why: string) => {
      if (failed) return;
      failed = true;
      report(-1);
      dc.close();
      CopyIPC.dropCopy(local).catch(() => {});
      runInAction(() => {
        if (this.copy && mine()) this.copy = { ...this.copy, failed: why };
      });
    };
    const flush = () => {
      if (!batched) return;
      const data = new Uint8Array(batched);
      let at = 0;
      batch.forEach((b) => {
        data.set(b, at);
        at += b.byteLength;
      });
      const offset = written;
      written += batched;
      batch = [];
      batched = 0;
      queue = queue.then((ok) =>
        ok ? CopyIPC.writeCopy(local, offset, data) : false
      );
    };
    const finish = async () => {
      if (finishing) return;
      finishing = true;
      const ok = await queue;
      if (!mine() || failed) return;
      if (!ok) {
        fail("Kino couldn't save the film.");
        return;
      }
      const url = await CopyIPC.finishCopy(local);
      if (!mine()) return;
      if (!url) {
        fail("The film didn't arrive whole.");
        return;
      }
      report(1);
      dc.close();
      const film = CopyIPC.blob(local);
      if (film) settings.keepFilm(name, film).catch(() => {});
      runInAction(() => (this.copy = { got: size, size }));
      this.loadLocal(
        new VideoPlayer(url, () => this.onPlayerChange()),
        this.movie?.title ?? ''
      );
    };
    const onHeader = (raw: string) => {
      let h: any;
      try {
        h = JSON.parse(raw);
      } catch (err) {
        dc.close();
        return;
      }
      headed = true;
      hostId = String(h?.id ?? '');
      queue = this.showingCopy(hostId).then(async (src) => {
        if (!src) {
          dc.close();
          return false;
        }
        size = src.size;
        name = src.name;
        if (this.localCopy && this.localCopy !== local)
          CopyIPC.dropCopy(this.localCopy).catch(() => {});
        runInAction(() => {
          this.localCopy = local;
          this.copy = { got, size };
        });
        const r = await CopyIPC.openCopy(local, src.name, src.size).catch(
          () => null
        );
        if (r?.ok) {
          // all of it came before we knew its size: finish it now
          if (got >= size)
            setTimeout(() => {
              if (got > size) fail("The film didn't arrive whole.");
              else {
                flush();
                finish();
              }
            });
          return true;
        }
        fail(
          r?.why === 'no space'
            ? "There isn't enough free disk space for the film."
            : "Kino couldn't save the film."
        );
        return false;
      });
    };
    dc.onmessage = (e) => {
      if (failed) return;
      if (typeof e.data === 'string') {
        if (!headed) onHeader(e.data);
        return;
      }
      if (!headed) return;
      const piece = new Uint8Array(e.data as ArrayBuffer);
      batch.push(piece);
      batched += piece.byteLength;
      got += piece.byteLength;
      // the size is known once the header checks out; until then, gather
      const total =
        size || (this.source?.kind === 'copy' ? this.source.size : 0);
      if (total && got > total) {
        fail("The film didn't arrive whole.");
        return;
      }
      if (batched >= WRITE_BATCH || (total && got === total)) flush();
      if (total && got === total) {
        finish();
        return;
      }
      const now = Date.now();
      if (total && now - lastReport > PROGRESS_EVERY_MS) {
        lastReport = now;
        runInAction(() => {
          if (this.copy && mine()) this.copy = { ...this.copy, got };
        });
        report(got / total);
      }
    };
    dc.onclose = () => {
      if (!failed && mine() && size && got < size)
        runInAction(() => {
          if (this.copy && this.mode === 'watching')
            this.copy = { ...this.copy, failed: 'The film stopped arriving.' };
        });
    };
  }

  // ------------------ invitations ------------------ //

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
    notify(`${from} invites you`);
    return true;
  }

  /** An invitation Realm heard while Kino was closed, handed over in our address. */
  invitedBy(host: string, title: string) {
    this.onInvite(host, INVITE_SDP + JSON.stringify({ title }));
  }

  dismissInvite(host: string) {
    this.invites = this.invites.filter((i) => i.host !== host);
  }

  // ------------------ the window ------------------ //

  // Closing the Kino window leaves (or closes) the Kino. A short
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
      if (this.mode === 'hosting') this.closeKino();
      else if (this.joined) this.leave();
    }, 500);
  }
}

export const store = new KinoStore();
