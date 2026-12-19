// Copied from the desktop (app/src/renderer/apps/Theater/players.ts).
// What plays a Theater's film on this computer: a <video> (a file, a
// downloaded copy or a link) or YouTube's embedded player. The store
// drives either one the same way, to follow the host.

export interface Player {
  /** what goes on the stage */
  readonly el: HTMLElement;
  readonly time: number;
  readonly duration: number;
  readonly playing: boolean;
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

  constructor(src: string, onChange: () => void) {
    const v = document.createElement('video');
    v.playsInline = true;
    v.preload = 'auto';
    v.className = 'theater-video';
    v.controls = false;
    v.src = src;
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
 * and rebuilt, where it was, if the Theater window is opened again.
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
    box.className = 'theater-video theater-youtube';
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
