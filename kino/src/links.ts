// What a pasted link is, and where its video is. Archive and Dropbox pages
// are turned into the file itself by the host, so everyone else just gets
// a video link.
import { youTubeId, youTubeStart } from './players';

export type LinkSource =
  /** hls: a stream (.m3u8), live or not */
  | { kind: 'link'; url: string; hls?: boolean }
  | { kind: 'youtube'; video: string }
  | { kind: 'vimeo'; video: string; hash?: string };

export type Found = { source: LinkSource; title?: string; start?: number };

const base = (name: string) => name.replace(/\.[^.]+$/, '').slice(0, 120);
const fileName = (url: URL) => {
  const last = url.pathname.split('/').pop() || '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

/** vimeo.com/123, /123/<hash> (unlisted), /channels/x/123, player.vimeo.com/video/123?h=<hash> */
const vimeo = (url: URL): LinkSource | null => {
  const host = url.hostname.replace(/^www\./, '');
  if (host !== 'vimeo.com' && host !== 'player.vimeo.com') return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const i = parts.findIndex((p) => /^\d{5,}$/.test(p));
  if (i < 0) return null;
  const hash = url.searchParams.get('h') ?? parts[i + 1] ?? '';
  return { kind: 'vimeo', video: parts[i], ...(/^[0-9a-f]{6,}$/i.test(hash) ? { hash } : {}) };
};

/** t=90, t=1m30s, #t=90 */
const vimeoStart = (url: URL) => {
  const at = new URLSearchParams(url.hash.slice(1)).get('t');
  return youTubeStart(new URL(`https://x/?t=${encodeURIComponent(at ?? url.searchParams.get('t') ?? '')}`));
};

const dropbox = (url: URL): Found | null => {
  if (!/^(www\.)?dropbox\.com$/.test(url.hostname) || !/^\/(s|scl)\//.test(url.pathname)) return null;
  if (url.pathname.startsWith('/scl/fo/')) throw new Error('That’s a Dropbox folder. Paste the link to the video file in it.');
  const raw = new URL(url.href);
  raw.searchParams.delete('dl');
  raw.searchParams.set('raw', '1');
  return { source: { kind: 'link', url: raw.href }, title: base(fileName(url)) };
};

type ArchiveFile = { name: string; format?: string; size?: string; source?: string; private?: string };
const isVideo = (f: ArchiveFile) => /\.(mp4|m4v|webm)$/i.test(f.name);

/** archive.org/details/<item>, or one file of it. */
async function archive(url: URL): Promise<Found | null> {
  if (!/^(www\.)?archive\.org$/.test(url.hostname)) return null;
  const m = /^\/(details|embed|download)\/([^/]+)(?:\/(.+))?$/.exec(url.pathname);
  if (!m) return null;
  const [, , item, rest] = m;
  const wanted = rest ? decodeURIComponent(rest.replace(/\/$/, '')) : '';
  const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(item)}`);
  const all = await res.json();
  const files: ArchiveFile[] = Array.isArray(all?.files) ? all.files.filter((f: ArchiveFile) => f.private !== 'true') : [];
  const stem = (f: string) => f.replace(/(\.ia|_512kb)?\.[^.]+$/i, '');
  const videos = files.filter(isVideo).filter((f) => !wanted || f.name === wanted || stem(f.name) === stem(wanted));
  if (!videos.length) throw new Error('Kino found no video it can play in that Internet Archive item.');
  // the Archive's own H.264 copies play everywhere; its 512Kb ones are small.
  // Of several films in one item, the first.
  const rank = (f: ArchiveFile) =>
    f.name === wanted ? 0 : /h\.264/i.test(f.format ?? '') ? 1 : /512kb/i.test(f.format ?? '') ? 3 : 2;
  videos.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const file = videos[0].name;
  const title = Array.isArray(all.metadata?.title) ? all.metadata.title[0] : all.metadata?.title;
  return {
    source: {
      kind: 'link',
      url: `https://archive.org/download/${encodeURIComponent(item)}/${file.split('/').map(encodeURIComponent).join('/')}`,
    },
    title: (wanted ? base(file.split('/').pop() ?? file) : String(title ?? item)).slice(0, 120),
  };
}

/** Throws, with something to tell the host, when there's nothing to play. */
export async function findVideo(raw: string): Promise<Found> {
  let url: URL;
  try {
    url = new URL(raw.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('not a web link');
  } catch {
    throw new Error('That isn’t a link Kino can play. Paste a YouTube, Vimeo, Internet Archive or Dropbox link, or a link to a video or stream.');
  }
  const yt = youTubeId(url);
  if (yt) return { source: { kind: 'youtube', video: yt }, title: 'YouTube video', start: youTubeStart(url) };
  const vm = vimeo(url);
  if (vm) return { source: vm, title: 'Vimeo video', start: vimeoStart(url) };
  const box = dropbox(url);
  if (box) return box;
  if (/(^|\.)archive\.org$/.test(url.hostname)) {
    const film = await archive(url).catch((e) => {
      if (e instanceof TypeError || e instanceof SyntaxError) throw new Error('Kino couldn’t reach the Internet Archive.');
      throw e;
    });
    if (film) return film;
  }
  const hls = /\.m3u8?$/i.test(url.pathname) || /\.m3u8/i.test(url.search);
  const name = base(fileName(url));
  return {
    source: { kind: 'link', url: url.href, ...(hls ? { hls } : {}) },
    title: hls && (!name || /^(index|master|playlist|main|manifest|live)$/i.test(name)) ? url.hostname : name || url.hostname,
  };
}
