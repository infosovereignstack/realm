import { useState } from 'react';

/**
 * Rich links, as Realm's desktop chat shows them (design-system
 * util/links.ts and MediaBlock): YouTube, Spotify and SoundCloud players,
 * tweets, video and audio files, and links to pictures as pictures.
 * Like the desktop, there is no preview server: other links stay links.
 */

// Video ids are 11 characters of [A-Za-z0-9_-]; www., m., music.,
// youtube-nocookie.com, /shorts/ and /live/ links too (as on the desktop).
const YT_HOST = String.raw`(?:https?:\/\/)?(?:(?:www|m|music)\.)?`;
const YOUTUBE = [
  new RegExp(`${YT_HOST}youtube(?:-nocookie)?\\.com\\/watch\\?(?:.*&)?v=([\\w-]{11})`),
  new RegExp(`${YT_HOST}youtu\\.be\\/([\\w-]{11})`),
  new RegExp(`${YT_HOST}youtube(?:-nocookie)?\\.com\\/(?:embed|v|shorts|live)\\/([\\w-]{11})`),
];
const SPOTIFY =
  /^(?:https?:\/\/)?(?:open\.)?spotify\.com\/((?:intl-[a-z]+\/)?(?:album|track|artist|playlist|episode|show)\/\w+)/;
const SOUNDCLOUD = /^(?:https?:\/\/)?(?:www\.|m\.)?soundcloud\.com\/[\w-]+\/[\w-]+/;
const TWEET = /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:twitter|x)\.com\/\w+\/status\/(\d+)/;
const VIMEO = /^(?:https?:\/\/)?(?:www\.)?vimeo\.com\/(\d+)/;
const IMAGE = /\.(jpe?g|webp|png|gif|svg|avif)(\?.*)?$/i;
const VIDEO = /\.(mp4|webm|ogv|mov|m4v)(\?.*)?$/i;
const AUDIO = /\.(mp3|wav|oga|ogg|flac|aac|m4a)(\?.*)?$/i;

export function youtubeOf(link: string): { id: string; start: number } | null {
  for (const re of YOUTUBE) {
    const m = link.match(re);
    if (!m) continue;
    let start = 0;
    const t = link.match(/[?&#](?:t|start)=(?:(\d+)h)?(?:(\d+)m)?(\d+)?s?/);
    if (t) start = Number(t[1] ?? 0) * 3600 + Number(t[2] ?? 0) * 60 + Number(t[3] ?? 0);
    return { id: m[1], start };
  }
  return null;
}

export type EmbedKind =
  | 'youtube'
  | 'spotify'
  | 'soundcloud'
  | 'tweet'
  | 'vimeo'
  | 'image'
  | 'video'
  | 'audio'
  | null;

export function embedKind(url: string): EmbedKind {
  if (!/^https?:\/\//i.test(url)) return null;
  if (youtubeOf(url)) return 'youtube';
  if (SPOTIFY.test(url)) return 'spotify';
  if (SOUNDCLOUD.test(url)) return 'soundcloud';
  if (TWEET.test(url)) return 'tweet';
  if (VIMEO.test(url)) return 'vimeo';
  const path = url.split('#')[0];
  if (IMAGE.test(path)) return 'image';
  if (VIDEO.test(path)) return 'video';
  if (AUDIO.test(path)) return 'audio';
  return null;
}

/** The player or picture for [url], under its link; nothing for a plain link. */
export function Embed({ url, onImage }: { url: string; onImage?: (src: string) => void }) {
  const kind = embedKind(url);
  const [playing, setPlaying] = useState(false);
  switch (kind) {
    case 'youtube': {
      const yt = youtubeOf(url)!;
      if (!playing)
        return (
          <button
            className="embed video-thumb"
            aria-label="Play video"
            onClick={(e) => {
              e.stopPropagation();
              setPlaying(true);
            }}
          >
            <img src={`https://i.ytimg.com/vi/${yt.id}/hqdefault.jpg`} alt="" loading="lazy" />
            <span className="play" />
          </button>
        );
      const params = new URLSearchParams({ rel: '0', modestbranding: '1', autoplay: '1', playsinline: '1' });
      if (yt.start) params.set('start', String(yt.start));
      return (
        <iframe
          className="embed video"
          src={`https://www.youtube-nocookie.com/embed/${yt.id}?${params}`}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          title="YouTube video"
        />
      );
    }
    case 'vimeo': {
      const id = url.match(VIMEO)![1];
      return (
        <iframe
          className="embed video"
          src={`https://player.vimeo.com/video/${id}?dnt=1`}
          allow="autoplay; fullscreen; picture-in-picture"
          allowFullScreen
          loading="lazy"
          title="Vimeo video"
        />
      );
    }
    case 'spotify': {
      const path = url.match(SPOTIFY)![1].replace(/^intl-[a-z]+\//, '');
      return (
        <iframe
          className="embed spotify"
          src={`https://open.spotify.com/embed/${path}`}
          allow="encrypted-media; clipboard-write"
          loading="lazy"
          title="Spotify"
        />
      );
    }
    case 'soundcloud':
      return (
        <iframe
          className="embed soundcloud"
          src={`https://w.soundcloud.com/player/?url=${encodeURIComponent(
            url
          )}&visual=true&buying=false&liking=false&download=false&sharing=false&show_comments=false&show_playcount=false`}
          loading="lazy"
          title="SoundCloud"
        />
      );
    case 'tweet': {
      const id = url.match(TWEET)![1];
      return (
        <iframe
          className="embed tweet"
          src={`https://platform.twitter.com/embed/Tweet.html?dnt=true&id=${id}&lang=en&theme=${
            document.documentElement.classList.contains('dark') ? 'dark' : 'light'
          }`}
          loading="lazy"
          title="Post on X"
        />
      );
    }
    case 'image':
      return (
        <img
          className="msg-image"
          src={url}
          alt=""
          loading="lazy"
          onClick={(e) => {
            e.stopPropagation();
            onImage?.(url);
          }}
        />
      );
    case 'video':
      return <video className="embed file-video" src={url} controls playsInline preload="metadata" />;
    case 'audio':
      return <audio className="embed file-audio" src={url} controls preload="none" />;
    default:
      return null;
  }
}
