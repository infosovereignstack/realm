// What plays a Kino's film on this computer: a <video> (a file, a
// downloaded copy, a link or a stream), or YouTube's or Vimeo's embedded
// player. The store drives each the same way, to follow the host.
import hlsFile from 'hls.js/dist/hls.min.js?url';
import type Hls from 'hls.js';

export interface Player {
  /** what goes on the stage */
  readonly el: HTMLElement;
  readonly time: number;
  readonly duration: number;
  readonly playing: boolean;
  /** happening now: there's no position to share, only play and pause */
  readonly live?: boolean;
  /** still getting to where it was sent */
  readonly busy?: boolean;
  /** resolves once it can play, rejects if it never will */
  readonly ready: Promise<void>;
  /** put it on the stage (a YouTube frame only loads once it's there) */
  mount(parent: HTMLElement): void;
  play(): void;
  pause(): void;
  seek(t: number): void;
  setVolume(v: number): void;
  destroy(): void;
}

export class VideoPlayer implements Player {
  readonly el: HTMLVideoElement;
  readonly ready: Promise<void>;

  constructor(src: string | null, onChange: () => void) {
    const v = document.createElement('video');
    v.playsInline = true;
    v.preload = 'auto';
    v.className = 'kino-video';
    v.controls = false;
    if (src) v.src = src;
    this.el = v;
    this.ready = new Promise((resolve, reject) => {
      v.addEventListener('loadedmetadata', () => resolve(), { once: true });
      v.addEventListener('error', () => reject(new Error('unplayable')), {
        once: true,
      });
    });
    this.ready.catch(() => {});
    ['play', 'pause', 'seeked', 'ended', 'ratechange'].forEach((ev) =>
      v.addEventListener(ev, onChange)
    );
  }

  mount(parent: HTMLElement) {
    if (this.el.parentElement !== parent) parent.prepend(this.el);
  }

  get time() {
    return this.el.currentTime;
  }

  get duration() {
    return Number.isFinite(this.el.duration) ? this.el.duration : 0;
  }

  get playing() {
    return !this.el.paused && !this.el.ended;
  }

  get live() {
    return this.el.duration === Infinity;
  }

  get busy() {
    return this.el.seeking;
  }

  play() {
    this.el.play().catch(() => {});
  }

  pause() {
    this.el.pause();
  }

  seek(t: number) {
    const d = this.duration || t;
    this.el.currentTime = Math.max(0, Math.min(t, d));
  }

  setVolume(v: number) {
    this.el.volume = v;
  }

  destroy() {
    const v = this.el;
    v.pause();
    v.removeAttribute('src');
    v.load();
    v.remove();
  }
}

// ------------------ streams (.m3u8) ------------------ //

let hlsLib: Promise<typeof Hls> | null = null;

/** hls.js, from our own ship, the first time there's a stream to play. */
const loadHls = (): Promise<typeof Hls> =>
  (hlsLib ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    // kept by the browser for a year, so a new version needs a new address
    s.src = `${hlsFile}?v=${__HLS__}`;
    s.onload = () => resolve((window as any).Hls);
    s.onerror = () => {
      hlsLib = null;
      reject(new Error("couldn't load the stream player"));
    };
    document.head.appendChild(s);
  }));

export class HlsPlayer extends VideoPlayer {
  private hls: Hls | null = null;
  private isLive = false;
  private gone = false;

  constructor(url: string, onChange: () => void) {
    super(null, onChange);
    this.start(url, onChange).catch(() => this.native(url));
  }

  private async start(url: string, onChange: () => void) {
    const H = await loadHls();
    if (this.gone) return;
    if (!H.isSupported()) return this.native(url);
    const hls = new H({ capLevelToPlayerSize: true, maxLiveSyncPlaybackRate: 1.1, liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 10 });
    this.hls = hls;
    let retries = 0;
    let started = false;
    hls.on(H.Events.LEVEL_LOADED, (_e, d) => {
      started = true;
      if (this.isLive === d.details.live) return;
      this.isLive = d.details.live;
      onChange();
    });
    hls.on(H.Events.ERROR, (_e, d) => {
      if (!d.fatal) return;
      // a site that refuses pages may still let the browser itself play it
      if (!started) return this.native(url);
      retries += 1;
      if (retries > 5) return this.el.dispatchEvent(new Event('error'));
      if (d.type === H.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
      else setTimeout(() => this.hls?.startLoad(), 1000 * retries);
    });
    hls.loadSource(url);
    hls.attachMedia(this.el);
  }

  private native(url: string) {
    if (this.gone) return;
    this.hls?.destroy();
    this.hls = null;
    this.el.src = url;
  }

  get live() {
    return this.isLive || super.live;
  }

  get time() {
    return this.live ? 0 : super.time;
  }

  get duration() {
    return this.live ? 0 : super.duration;
  }

  /** Live goes on without us while it's paused: back to now. */
  play() {
    const now = this.isLive ? this.hls?.liveSyncPosition : null;
    if (now && now - this.el.currentTime > 5) this.el.currentTime = now;
    super.play();
  }

  seek(t: number) {
    if (!this.live) super.seek(t);
  }

  destroy() {
    this.gone = true;
    this.hls?.destroy();
    this.hls = null;
    super.destroy();
  }
}

// ------------------ Vimeo ------------------ //

let vimeoApi: Promise<any> | null = null;

const loadVimeo = (): Promise<any> =>
  (vimeoApi ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://player.vimeo.com/api/player.js';
    s.onload = () => resolve((window as any).Vimeo);
    s.onerror = () => {
      vimeoApi = null;
      reject(new Error("couldn't load Vimeo"));
    };
    document.head.appendChild(s);
  }));

/**
 * Vimeo's player in its frame. It answers questions later rather than at
 * once, so what it last said is kept here, and the time runs on from there.
 */
export class VimeoPlayer implements Player {
  readonly el: HTMLDivElement;
  readonly ready: Promise<void>;
  duration = 0;
  title = '';
  private v: any = null;
  private gone = false;
  private at = { time: 0, when: 0 };
  private isPlaying = false;
  private wantPlay = false;
  private seeking = false;
  private volume = 1;
  private resolveReady: () => void = () => {};
  private rejectReady: (e: Error) => void = () => {};
  private video: string;
  private hash?: string;
  private onChange: () => void;

  constructor(video: string, hash: string | undefined, onChange: () => void) {
    this.video = video;
    this.hash = hash;
    this.onChange = onChange;
    this.el = document.createElement('div');
    this.el.className = 'kino-video kino-frame';
    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.ready.catch(() => {});
  }

  mount(parent: HTMLElement) {
    if (this.el.parentElement === parent && this.v) return;
    parent.prepend(this.el);
    this.build().catch((e) => this.rejectReady(e));
  }

  private async build() {
    const from = this.time;
    this.v = null;
    this.el.textContent = '';
    const V = await loadVimeo();
    if (this.gone) return;
    const url = `https://vimeo.com/${this.video}${this.hash ? `/${this.hash}` : ''}`;
    const v = new V.Player(this.el, { url, controls: false, dnt: true, autopause: false, playsinline: true, title: false, byline: false, portrait: false });
    this.v = v;
    const say = (time: number) => (this.at = { time, when: Date.now() });
    const state = (playing: boolean) => (d: any) => {
      if (this.v !== v) return;
      say(d.seconds);
      this.isPlaying = playing;
      this.onChange();
    };
    v.on('play', state(true));
    v.on('pause', state(false));
    v.on('ended', state(false));
    v.on('timeupdate', (d: any) => this.v === v && !this.seeking && say(d.seconds));
    v.on('seeked', (d: any) => {
      if (this.v !== v) return;
      this.seeking = false;
      say(d.seconds);
      this.onChange();
    });
    await v.ready();
    [this.duration, this.title] = await Promise.all([v.getDuration(), v.getVideoTitle()]);
    if (this.gone || this.v !== v) return;
    v.setVolume(this.volume).catch(() => {});
    if (from) this.seek(from);
    if (this.wantPlay) this.play();
    this.resolveReady();
    this.onChange();
  }

  get time() {
    const run = this.isPlaying && !this.seeking ? (Date.now() - this.at.when) / 1000 : 0;
    const t = this.at.time + Math.min(run, 1);
    return this.duration ? Math.min(t, this.duration) : t;
  }

  get playing() {
    return this.isPlaying || (this.wantPlay && !this.v);
  }

  get busy() {
    return this.seeking;
  }

  play() {
    this.wantPlay = true;
    this.v?.play().catch(() => {});
  }

  pause() {
    this.wantPlay = false;
    this.v?.pause().catch(() => {});
  }

  seek(t: number) {
    const to = Math.max(0, this.duration ? Math.min(t, this.duration - 0.1) : t);
    this.at = { time: to, when: Date.now() };
    if (!this.v) return;
    this.seeking = true;
    const done = () => (this.seeking = false);
    this.v.setCurrentTime(to).then(done, done);
  }

  setVolume(n: number) {
    this.volume = n;
    this.v?.setVolume(n).catch(() => {});
  }

  destroy() {
    this.gone = true;
    this.v?.destroy().catch(() => {});
    this.v = null;
    this.el.remove();
  }
}

// ------------------ YouTube ------------------ //

let ytApi: Promise<any> | null = null;

/** YouTube's IFrame Player API, loaded once.  */
const loadYouTube = (): Promise<any> => {
  const w = window as any;
  if (w.YT?.Player) return Promise.resolve(w.YT);
  if (ytApi) return ytApi;
  ytApi = new Promise((resolve, reject) => {
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      if (typeof prev === 'function') prev();
      resolve(w.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => {
      ytApi = null;
      reject(new Error("couldn't load YouTube"));
    };
    document.head.appendChild(s);
  });
  return ytApi;
};

/** The YouTube video id in a link, or null if it isn't a YouTube video. */
export const youTubeId = (url: URL): string | null => {
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else {
      const m = /^\/(embed|shorts|live|v)\/([^/?#]+)/.exec(url.pathname);
      if (m) id = m[2];
    }
  }
  return id && /^[\w-]{6,20}$/.test(id) ? id : null;
};

/** Where to start a YouTube link (its t= or start=), in seconds. */
export const youTubeStart = (url: URL): number => {
  const t = url.searchParams.get('t') ?? url.searchParams.get('start') ?? '';
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(t);
  if (!t || !m) return 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
};

const YT_PLAYING = 1;
const YT_BUFFERING = 3;

/**
 * YouTube's player in its frame. The frame loads only once it's on the
 * page, and moving it reloads it, so it is built when the stage mounts it
 * and rebuilt, where it was, if the Kino is opened again.
 */
export class YouTubePlayer implements Player {
  readonly el: HTMLDivElement;
  readonly ready: Promise<void>;
  private yt: any = null;
  private gen = 0;
  private gone = false;
  private resolveReady: () => void = () => {};
  private rejectReady: (e: Error) => void = () => {};
  /** what we last asked for: buffering counts as playing if we said play */
  private wantPlay = false;
  private volume = 1;
  private lastTime = 0;

  private videoId: string;
  private onChange: () => void;
  private onFail?: (code: number) => void;

  constructor(
    videoId: string,
    onChange: () => void,
    onFail?: (code: number) => void
  ) {
    this.videoId = videoId;
    this.onChange = onChange;
    this.onFail = onFail;
    const box = document.createElement('div');
    box.className = 'kino-video kino-frame';
    this.el = box;
    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.ready.catch(() => {});
  }

  mount(parent: HTMLElement) {
    if (this.el.parentElement === parent && this.yt) return;
    parent.prepend(this.el);
    this.build();
  }

  private build() {
    const at = this.time;
    try {
      this.yt?.destroy?.();
    } catch (e) {
      // already gone
    }
    this.yt = null;
    this.el.textContent = '';
    const inner = document.createElement('div');
    this.el.appendChild(inner);
    this.gen += 1;
    const gen = this.gen;
    loadYouTube().then(
      (YT) => {
        if (this.gone || gen !== this.gen) return;
        const yt = new YT.Player(inner, {
          videoId: this.videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            playsinline: 1,
            controls: 0,
            disablekb: 1,
            rel: 0,
            fs: 0,
            iv_load_policy: 3,
            start: Math.floor(at),
          },
          events: {
            onReady: () => {
              if (this.gone || gen !== this.gen) return;
              this.yt = yt;
              yt.setVolume(Math.round(this.volume * 100));
              if (at) yt.seekTo(at, true);
              if (this.wantPlay) yt.playVideo();
              this.resolveReady();
              this.onChange();
            },
            onStateChange: () => this.onChange(),
            onError: (e: any) => {
              const code = Number(e?.data ?? 0);
              this.rejectReady(new Error(`youtube ${code}`));
              this.onFail?.(code);
            },
          },
        });
      },
      (e) => this.rejectReady(e)
    );
  }

  get time() {
    const t = this.yt?.getCurrentTime?.();
    if (typeof t === 'number') this.lastTime = t;
    return this.lastTime;
  }

  get duration() {
    return this.yt?.getDuration?.() ?? 0;
  }

  /** the video's own title, once YouTube has said */
  get title(): string {
    return String(this.yt?.getVideoData?.()?.title ?? '');
  }

  get playing() {
    const s = this.yt?.getPlayerState?.();
    return s === YT_PLAYING || (s === YT_BUFFERING && this.wantPlay);
  }

  play() {
    this.wantPlay = true;
    this.yt?.playVideo?.();
  }

  pause() {
    this.wantPlay = false;
    this.yt?.pauseVideo?.();
  }

  seek(t: number) {
    this.lastTime = Math.max(0, t);
    this.yt?.seekTo?.(this.lastTime, true);
  }

  setVolume(v: number) {
    this.volume = v;
    this.yt?.setVolume?.(Math.round(v * 100));
  }

  destroy() {
    this.gone = true;
    try {
      this.yt?.destroy?.();
    } catch (e) {
      // already gone
    }
    this.el.remove();
  }
}
