// Restreaming: when the host's connection or computer can't keep up, people
// already watching pass the film on to others, who can pass it on again.
//
// Only the film moves. Everyone stays connected to the host for voice, chat
// and play, pause and skip, and the host introduces the two sides, so no
// signals go through ships:
//
//   viewer -> host    can     I know this, and whether I'll pass films on
//   host -> child     feed    get the film from this watcher (n: null: from me)
//   child -> parent   sdp     offer, handed on by the host
//   parent -> child   sdp     answer, handed on by the host
//   child -> host     fed     it's playing here (or it isn't)
//   parent -> host    slow    this one gets a poor picture from me
//   host -> parent    unfeed  stop passing it to that one
//
// Kinos and Theaters from before this ignore all of it and are always
// served by the host.

export type RelayMsg =
  | { t: 'can'; restream: boolean }
  | { t: 'feed'; n: string | null; from?: string }
  | { t: 'sdp'; n: string; sdp: string }
  | { t: 'fed'; n: string; ok: boolean }
  | { t: 'slow'; n: string }
  | { t: 'unfeed'; n: string };

const KINDS = ['can', 'feed', 'sdp', 'fed', 'slow', 'unfeed'];
export const isRelayMsg = (m: any): m is RelayMsg => KINDS.includes(m?.t);

/** in a join request: this viewer can be served by another */
export const RELAY_MARK = 'a=x-kino-relay:1';

/** how many the host serves itself at most, and one watcher passes on to */
export const MAX_DIRECT = 8;
const MAX_CHILDREN = 3;
/** host -> 1 -> 2 -> 3: each hop costs a little quality and delay */
const MAX_DEPTH = 3;

const TICK_MS = 3_000;
/** a new connection starts slow and finds its speed */
const SETTLE_MS = 12_000;
/** in trouble this many looks in a row before anything moves */
const STRAINED_LOOKS = 2;
const MOVE_TIMEOUT_MS = 25_000;
const AVOID_MS = 5 * 60_000;
/** no new pictures for this long: that way of getting them is dead */
const STALL_MS = 5_000;
const WATCH_MS = 1_000;
const FIRST_PICTURE_MS = 15_000;
const MAX_SDP = 20_000;

/** Is this connection sending a worse picture than it should? */
async function limited(pc: RTCPeerConnection): Promise<boolean> {
  let is = false;
  (await pc.getStats()).forEach((s: any) => {
    if (s.type === 'outbound-rtp' && s.kind === 'video')
      is = s.qualityLimitationReason === 'bandwidth' || s.qualityLimitationReason === 'cpu';
  });
  return is;
}

async function pictures(pc: RTCPeerConnection): Promise<number> {
  let n = 0;
  (await pc.getStats()).forEach((s: any) => {
    if (s.type === 'inbound-rtp' && s.kind === 'video') n = s.framesDecoded ?? 0;
  });
  return n;
}

// ------------------ the host's side: who gets it from whom ------------------ //

export type Seat = {
  ship: string;
  pc: RTCPeerConnection;
  /** knows restreaming / is willing to pass films on */
  can: boolean;
  restream: boolean;
  /** whose film they're watching, null for the host's */
  from: string | null;
  since: number;
  /** fewer than MAX_CHILDREN once they've had trouble */
  room: number;
};

type Move = { n: string; parent: string; child: string; at: number; done: boolean };

export class RelayHost {
  private moves = new Map<string, Move>();
  private avoid = new Map<string, number>();
  /** who got a poor picture, and from which watchers */
  private poor = new Map<string, Set<string>>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private looks = 0;
  private limit = MAX_DIRECT;
  private strainedAt = 0;
  private movedAt = 0;
  private looking = false;

  private io: {
    seats: () => Map<string, Seat>;
    /** a film is being streamed and is moving */
    streaming: () => boolean;
    enabled: () => boolean;
    send: (ship: string, m: RelayMsg) => void;
    /** start or stop sending this one the film ourselves */
    serve: (ship: string, on: boolean) => void;
    changed: () => void;
    nonce: () => string;
  };

  constructor(io: RelayHost['io']) {
    this.io = io;
  }

  start() {
    this.stop();
    this.timer = setInterval(() => this.look().catch(() => {}), TICK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.moves.clear();
    this.avoid.clear();
    this.poor.clear();
    this.looks = 0;
    this.limit = MAX_DIRECT;
    this.strainedAt = this.movedAt = 0;
  }

  onMessage(ship: string, m: RelayMsg) {
    const seat = this.io.seats().get(ship);
    if (!seat) return;
    if (m.t === 'can') {
      seat.can = true;
      seat.restream = !!m.restream;
      if (!seat.restream) this.dropChildren(ship);
    } else if (m.t === 'sdp') {
      const move = this.moves.get(m.n);
      if (!move || typeof m.sdp !== 'string' || m.sdp.length > MAX_SDP) return;
      const other = ship === move.child ? move.parent : ship === move.parent ? move.child : null;
      if (other) this.io.send(other, { t: 'sdp', n: m.n, sdp: m.sdp });
    } else if (m.t === 'fed') {
      const move = this.moves.get(m.n);
      if (!move || (ship !== move.child && ship !== move.parent)) return;
      if (m.ok && ship === move.child) this.settle(move);
      else if (!m.ok) this.undo(move);
    } else if (m.t === 'slow') {
      const move = this.moves.get(m.n);
      if (!move?.done || move.parent !== ship) return;
      const had = this.poor.get(move.child) ?? new Set();
      this.poor.set(move.child, had.add(ship));
      // poor from one after another: it's their own connection
      if (had.size > 1) return;
      seat.room = Math.max(0, this.children(ship).length - 1);
      const other = this.busy(move.child) ? null : this.parentFor(move.child);
      if (other) this.move(move.child, other.ship);
    }
  }

  /** Someone left: whoever got the film from them gets it from us again. */
  left(ship: string) {
    this.dropChildren(ship);
    [...this.moves.values()].forEach((m) => {
      if (m.child !== ship) return;
      this.moves.delete(m.n);
      this.io.send(m.parent, { t: 'unfeed', n: m.n });
    });
  }

  /** Restreaming was turned off here: serve everyone ourselves. */
  gather() {
    [...this.moves.values()].forEach((m) => this.undo(m, false));
  }

  private dropChildren(ship: string) {
    [...this.moves.values()].forEach((m) => m.parent === ship && this.undo(m, false));
  }

  private children(ship: string) {
    return [...this.io.seats().values()].filter((s) => s.from === ship);
  }

  private busy(ship: string) {
    return [...this.moves.values()].some((m) => !m.done && (m.child === ship || m.parent === ship));
  }

  private depth(ship: string): number {
    let d = 1;
    let at = this.io.seats().get(ship)?.from;
    while (at && d < 20) {
      d += 1;
      at = this.io.seats().get(at)?.from;
    }
    return d;
  }

  /** How many hops it is from this one to the end of its own line. */
  private height(ship: string, hops = 0): number {
    if (hops > MAX_DEPTH) return hops;
    return 1 + Math.max(0, ...this.children(ship).map((c) => this.height(c.ship, hops + 1)));
  }

  private below(ship: string, top: string): boolean {
    let at: string | null | undefined = ship;
    for (let i = 0; at && i < 20; i += 1) {
      if (at === top) return true;
      at = this.io.seats().get(at)?.from;
    }
    return false;
  }

  /** Who could pass the film to this one: closest to us first, then the least busy. */
  private parentFor(child: string): Seat | null {
    const now = Date.now();
    const kids = (s: Seat) => this.children(s.ship).length;
    const fit = [...this.io.seats().values()].filter(
      (s) =>
        !this.below(s.ship, child) &&
        s.can &&
        s.restream &&
        s.pc.connectionState === 'connected' &&
        now - s.since > SETTLE_MS &&
        kids(s) < s.room &&
        this.depth(s.ship) + this.height(child) <= MAX_DEPTH &&
        !this.busy(s.ship) &&
        this.io.seats().get(child)?.from !== s.ship &&
        (this.avoid.get(`${s.ship} ${child}`) ?? 0) < now
    );
    fit.sort((a, b) => this.depth(a.ship) - this.depth(b.ship) || kids(a) - kids(b) || a.since - b.since);
    return fit[0] ?? null;
  }

  private async look() {
    if (this.looking) return;
    this.looking = true;
    try {
      const now = Date.now();
      this.moves.forEach((m) => {
        if (!m.done && now - m.at > MOVE_TIMEOUT_MS) this.undo(m);
      });
      if (!this.io.enabled() || !this.io.streaming()) {
        this.looks = 0;
        return;
      }
      const direct = [...this.io.seats().values()].filter(
        (s) => !s.from && s.pc.connectionState === 'connected'
      );
      const settled = direct.filter((s) => now - s.since > SETTLE_MS);
      const slow = (await Promise.all(settled.map((s) => limited(s.pc).catch(() => false)))).filter(Boolean).length;
      // one slow viewer has a slow connection; most of them slow means it's us
      // (once we know it's us, one is enough)
      const known = this.strainedAt && now - this.strainedAt < AVOID_MS;
      const strained = known ? slow > 0 && direct.length > 1 : slow >= 2 && slow * 2 >= settled.length;
      this.looks = strained ? this.looks + 1 : 0;
      if (this.looks >= STRAINED_LOOKS && now - this.movedAt > SETTLE_MS) {
        this.limit = Math.max(1, Math.min(this.limit, direct.length) - 1);
        this.strainedAt = now;
        this.looks = 0;
      } else if (!strained && now - this.strainedAt > AVOID_MS) this.limit = MAX_DIRECT;
      if (direct.length <= this.limit) return;
      // whoever passes it on to nobody first, and of those the newest
      const movable = direct
        .filter((s) => s.can && !this.busy(s.ship))
        .sort((a, b) => this.height(a.ship) - this.height(b.ship) || b.since - a.since);
      for (const s of movable) {
        const parent = this.parentFor(s.ship);
        if (parent) {
          this.move(s.ship, parent.ship);
          return;
        }
      }
    } finally {
      this.looking = false;
    }
  }

  private move(child: string, parent: string) {
    const m: Move = { n: this.io.nonce(), parent, child, at: Date.now(), done: false };
    this.moves.set(m.n, m);
    this.movedAt = m.at;
    this.io.send(child, { t: 'feed', n: m.n, from: parent });
  }

  /** The child sees the film from its parent: we can stop sending it. */
  private settle(m: Move) {
    const seat = this.io.seats().get(m.child);
    if (!seat || m.done) return;
    m.done = true;
    // where they had it from before
    [...this.moves.values()].forEach((o) => {
      if (o === m || o.child !== m.child) return;
      this.moves.delete(o.n);
      this.io.send(o.parent, { t: 'unfeed', n: o.n });
    });
    seat.from = m.parent;
    this.movedAt = Date.now();
    this.io.serve(m.child, false);
    this.io.changed();
  }

  /** It didn't work, or it's over: back to us. */
  private undo(m: Move, wary = true) {
    if (!this.moves.delete(m.n)) return;
    if (wary) this.avoid.set(`${m.parent} ${m.child}`, Date.now() + AVOID_MS);
    this.io.send(m.parent, { t: 'unfeed', n: m.n });
    const seat = this.io.seats().get(m.child);
    if (!seat) return;
    // a second home that didn't work out: the first still stands
    const kept = [...this.moves.values()].some((o) => o.child === m.child && o.done);
    if (kept) return;
    seat.from = null;
    this.io.serve(m.child, true);
    this.io.send(m.child, { t: 'feed', n: null });
    this.io.changed();
  }
}

// ------------------ a watcher's side: getting it, and passing it on ------------------ //

type Feed = { n: string; pc: RTCPeerConnection; stream: MediaStream; live: boolean };

export class RelayPeer {
  private feed: Feed | null = null;
  private next: Feed | null = null;
  private kids = new Map<string, { pc: RTCPeerConnection; video: RTCRtpSender; film: RTCRtpSender; since: number; slow: number }>();
  private watch: ReturnType<typeof setInterval> | null = null;
  private asked = 0;
  private seen = { n: 0, at: 0 };

  private io: {
    ice: () => RTCConfiguration;
    send: (m: RelayMsg) => void;
    enabled: () => boolean;
    /** the film straight from the host */
    direct: () => MediaStream | null;
    /** show this one */
    show: (s: MediaStream | null) => void;
    playing: () => boolean;
    iceDone: (pc: RTCPeerConnection) => Promise<void>;
    stereo: (sdp: string) => string;
    videoBitrate: number;
    audioBitrate: number;
  };

  constructor(io: RelayPeer['io']) {
    this.io = io;
  }

  hello() {
    this.io.send({ t: 'can', restream: this.io.enabled() && !onMobileData() });
  }

  stop() {
    if (this.watch) clearInterval(this.watch);
    this.watch = null;
    this.feed?.pc.close();
    this.next?.pc.close();
    this.feed = this.next = null;
    this.kids.forEach((k) => k.pc.close());
    this.kids.clear();
  }

  onMessage(m: RelayMsg) {
    if (m.t === 'feed') {
      if (m.n) this.take(m.n).catch(() => m.n && this.failed(m.n));
      else this.home();
    } else if (m.t === 'sdp') {
      const f = this.next;
      if (f && f.n === m.n)
        f.pc.setRemoteDescription({ type: 'answer', sdp: this.io.stereo(m.sdp) }).catch(() => this.failed(m.n));
      else if (!this.kids.has(m.n)) this.give(m.n, m.sdp).catch(() => this.refuse(m.n));
    } else if (m.t === 'unfeed') {
      this.kids.get(m.n)?.pc.close();
      this.kids.delete(m.n);
    }
  }

  /** The film we see now, wherever it comes from. */
  private get film(): MediaStream | null {
    return this.feed?.live ? this.feed.stream : this.io.direct();
  }

  private showing() {
    const s = this.film;
    this.io.show(s);
    // and so does everyone we pass it on to
    this.kids.forEach((k) => {
      k.video.replaceTrack(s?.getVideoTracks()[0] ?? null).catch(() => {});
      k.film.replaceTrack(s?.getAudioTracks()[0] ?? null).catch(() => {});
    });
  }

  // getting it from another watcher

  private async take(n: string) {
    this.next?.pc.close();
    const pc = new RTCPeerConnection(this.io.ice());
    const video = pc.addTransceiver('video', { direction: 'recvonly' });
    const film = pc.addTransceiver('audio', { direction: 'recvonly' });
    const f: Feed = { n, pc, live: false, stream: new MediaStream([video.receiver.track, film.receiver.track]) };
    this.next = f;
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') this.failed(n);
    };
    await pc.setLocalDescription({ type: 'offer', sdp: this.io.stereo((await pc.createOffer()).sdp ?? '') });
    await this.io.iceDone(pc);
    if (this.next !== f) return;
    this.io.send({ t: 'sdp', n, sdp: pc.localDescription?.sdp ?? '' });
    // keep watching what we have until pictures come this way
    const until = Date.now() + MOVE_TIMEOUT_MS - 5_000;
    let first = 0;
    while (this.next === f && Date.now() < until) {
      if (pc.connectionState === 'connected') {
        first ||= Date.now();
        if ((await pictures(pc)) > 2) break;
        if (Date.now() - first > FIRST_PICTURE_MS) break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (this.next !== f) return;
    if (!((await pictures(pc)) > 2)) return this.failed(n);
    this.next = null;
    const old = this.feed;
    f.live = true;
    this.feed = f;
    this.showing();
    old?.pc.close();
    this.seen = { n: 0, at: Date.now() };
    this.io.send({ t: 'fed', n, ok: true });
    this.keepWatch();
  }

  /** That way didn't work, or stopped working: the host sends it instead. */
  private failed(n: string) {
    const f = this.next?.n === n ? this.next : this.feed?.n === n ? this.feed : null;
    if (!f) return;
    if (f === this.next) this.next = null;
    else this.feed = null;
    f.pc.close();
    if (f.live) this.showing();
    this.io.send({ t: 'fed', n, ok: false });
  }

  /** The host sends it itself again. */
  private home() {
    this.next?.pc.close();
    this.next = null;
    const f = this.feed;
    this.feed = null;
    if (!f) return;
    this.showing();
    f.pc.close();
  }

  // passing it on

  private refuse(n: string) {
    this.kids.get(n)?.pc.close();
    this.kids.delete(n);
    this.io.send({ t: 'fed', n, ok: false });
  }

  private async give(n: string, sdp: string) {
    const s = this.film;
    if (!this.io.enabled() || !s || this.kids.size > MAX_CHILDREN) return this.refuse(n);
    const pc = new RTCPeerConnection(this.io.ice());
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && this.kids.get(n)?.pc === pc) this.refuse(n);
      if (pc.connectionState === 'connected') this.setBitrates(n);
    };
    await pc.setRemoteDescription({ type: 'offer', sdp });
    const ts = pc.getTransceivers();
    const video = ts.find((t) => t.receiver.track.kind === 'video');
    const film = ts.find((t) => t.receiver.track.kind === 'audio');
    if (!video || !film) throw new Error('not a film offer');
    video.direction = film.direction = 'sendonly';
    this.kids.set(n, { pc, video: video.sender, film: film.sender, since: Date.now(), slow: 0 });
    const v = s.getVideoTracks()[0];
    v.contentHint = 'motion';
    await video.sender.replaceTrack(v);
    await film.sender.replaceTrack(s.getAudioTracks()[0] ?? null);
    await pc.setLocalDescription({ type: 'answer', sdp: this.io.stereo((await pc.createAnswer()).sdp ?? '') });
    await this.io.iceDone(pc);
    if (this.kids.get(n)?.pc !== pc) return;
    this.io.send({ t: 'sdp', n, sdp: pc.localDescription?.sdp ?? '' });
    this.keepWatch();
  }

  private setBitrates(n: string) {
    const k = this.kids.get(n);
    const set = (s: RTCRtpSender, bps: number) => {
      const p = s.getParameters();
      if (!p.encodings?.length) return;
      p.encodings[0].maxBitrate = bps;
      s.setParameters(p).catch(() => {});
    };
    if (!k) return;
    set(k.video, this.io.videoBitrate);
    set(k.film, this.io.audioBitrate);
  }

  private keepWatch() {
    this.watch ??= setInterval(() => this.look().catch(() => {}), WATCH_MS);
  }

  private async look() {
    const now = Date.now();
    const f = this.feed;
    if (f) {
      const n = await pictures(f.pc);
      if (n !== this.seen.n || !this.io.playing()) this.seen = { n, at: now };
      else if (now - this.seen.at > STALL_MS) this.failed(f.n);
    }
    if (now - this.asked < TICK_MS) return;
    this.asked = now;
    if (!this.io.playing()) return;
    for (const [n, k] of this.kids) {
      if (now - k.since < SETTLE_MS) continue;
      k.slow = (await limited(k.pc).catch(() => false)) ? k.slow + 1 : 0;
      if (k.slow < STRAINED_LOOKS) continue;
      k.slow = 0;
      this.io.send({ t: 'slow', n });
    }
  }
}

/** Passing a film on over someone's mobile data would cost them. */
function onMobileData() {
  const c = (navigator as any).connection;
  return c?.type === 'cellular' || !!c?.saveData;
}
