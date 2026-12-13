const SPOTIFY_REGEX =
  /(?:https?:\/\/)?(?:www\.)?(?:open\.)?(?:spotify\.com\/)(album|track|artist|playlist)\/(\w+)/;

const MUSIC_LINKS = {
  SPOTIFY: SPOTIFY_REGEX,
  SOUNDCLOUD: /(?:https?:\/\/)?(?:www\.)?(?:soundcloud\.com\/)(\w+)\/(\w+)/,
  APPLE_MUSIC:
    /(?:https?:\/\/)?(?:www\.)?(?:music\.apple\.com\/)(album|track|artist|playlist)\/(\w+)/,
  DEEZER:
    /(?:https?:\/\/)?(?:www\.)?(?:deezer\.com\/)(album|track|artist|playlist)\/(\w+)/,
  TIDAL:
    /(?:https?:\/\/)?(?:www\.)?(?:tidal\.com\/)(album|track|artist|playlist)\/(\w+)/,
  AMAZON_MUSIC:
    /(?:https?:\/\/)?(?:www\.)?(?:music\.amazon\.com\/)(album|track|artist|playlist)\/(\w+)/,
  GOOGLE_PLAY_MUSIC:
    /(?:https?:\/\/)?(?:www\.)?(?:play\.google\.com\/)(music\/m\/)(\w+)/,
  PANDORA:
    /(?:https?:\/\/)?(?:www\.)?(?:pandora\.com\/)(artist|album|song)\/(\w+)/,
};

const TWITTER_REGEX = [
  /(?:https?:\/\/)?(?:www\.)?(?:twitter\.com\/)(\w+)\/status\/(\w+)/,
];

// Video ids are 11 characters of [A-Za-z0-9_-]; \w alone cut off ids with
// a dash. Also www., m., music. and youtube-nocookie.com, plus /shorts/ and
// /live/ links.
const YT_HOST = String.raw`(?:https?:\/\/)?(?:(?:www|m|music)\.)?`;
const YOUTUBE_REGEX = [
  new RegExp(`${YT_HOST}youtube(?:-nocookie)?\\.com\\/watch\\?(?:.*&)?v=([\\w-]{11})`),
  new RegExp(`${YT_HOST}youtu\\.be\\/([\\w-]{11})`),
  new RegExp(`${YT_HOST}youtube(?:-nocookie)?\\.com\\/(?:embed|v|shorts|live)\\/([\\w-]{11})`),
];

/** The video id and start time of a YouTube link, or null. */
export const parseYoutubeLink = (
  link: string
): { id: string; start: number } | null => {
  for (const re of YOUTUBE_REGEX) {
    const m = link.match(re);
    if (!m) continue;
    let start = 0;
    const t = link.match(/[?&#](?:t|start)=(?:(\d+)h)?(?:(\d+)m)?(\d+)?s?/);
    if (t) {
      start =
        Number(t[1] ?? 0) * 3600 + Number(t[2] ?? 0) * 60 + Number(t[3] ?? 0);
    }
    return { id: m[1], start };
  }
  return null;
};

export const isYoutubeLink = (link: string) => parseYoutubeLink(link) !== null;

const VIDEO_REGEX = [
  ...YOUTUBE_REGEX,
  /(?:https?:\/\/)?(?:www\.)?(?:vimeo\.com\/)(\w+)/,
  /(?:https?:\/\/)?(?:www\.)?(?:dailymotion\.com\/)(video\/)(\w+)/,
];

const MEDIA_TYPE = {
  IMAGE: /(\.jpg|\.webp|\.jpeg|\.png|\.gif|\.svg|\.avif|\.tiff)$/i,
  VIDEO: /(\.mp4|\.webm|\.ogg|\.ogv|\.avi|\.mov|\.wmv|\.flv|\.mpg|\.mpeg)$/i,
  AUDIO: /(\.mp3|\.wav|\.ogg|\.oga|\.flac|\.aac|\.m4a)$/i,
  DOCUMENT: /(\.pdf|\.doc|\.docx|\.xls|\.xlsx|\.ppt|\.pptx)$/i,
  LINK: /((http|https|ftp):\/\/)?(www\.)?[a-z0-9]+([-.]{1}[a-z0-9]+)*\.[a-z]{2,5}(:[0-9]{1,5})?(\/.*)?/,
};

type MediaTypes = 'image' | 'video' | 'audio' | 'document' | 'link';
type LinkTypes = 'twitter' | 'media' | 'link' | 'image';

export const isImageLink = (link: string) => {
  return link.match(MEDIA_TYPE.IMAGE);
};

export const isMusicLink = (link: string) => {
  return Object.values(MUSIC_LINKS).some((regex) => link.match(regex));
};

export const isMediaBlock = (link: string) => {
  return (
    VIDEO_REGEX.some((regex) => link.match(regex)) ||
    isMusicLink(link) ||
    link.match(MEDIA_TYPE.VIDEO)
  );
};

export const isTwitterLink = (link: string) => {
  return TWITTER_REGEX.some((regex) => link.match(regex));
};

export const isSpotifyLink = (link: string) => {
  return link.match(SPOTIFY_REGEX);
};

export const isSoundcloudLink = (link: string) => {
  return link.match(MUSIC_LINKS.SOUNDCLOUD);
};

export const parseMediaType = (url: string) => {
  let mediaType: MediaTypes = 'link';
  let linkType: LinkTypes = 'link';

  if (url.match(MEDIA_TYPE.LINK)) {
    mediaType = 'link';
    if (isTwitterLink(url)) {
      linkType = 'twitter';
    }
    if (isMediaBlock(url)) {
      linkType = 'media';
    }
    if (isImageLink(url)) {
      linkType = 'image';
    }
  }
  return { mediaType, linkType };
};
