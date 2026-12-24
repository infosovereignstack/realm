/**
 * What a message points to, other than the message it answers: a group, a
 * post somewhere else, or an app. Tlon keeps these as "cites" in the story.
 */
import { type Msg, toMsg, toReply } from './data';
import { once, scry } from './ship';
import { sig, undot, dot } from './tlon/tlon';

export type Ref = (
  | { kind: 'group'; flag: string }
  | { kind: 'post'; nest: string; time: string; reply?: string }
  | { kind: 'app'; ship: string; desk: string }
) & {
  /** as Tlon has it, to keep it when the message is edited */
  cite: any;
};

export function refOf(cite: any): Ref | null {
  if (typeof cite?.group === 'string') return { kind: 'group', flag: sig(cite.group), cite };
  if (typeof cite?.desk?.flag === 'string') {
    const [ship, desk] = cite.desk.flag.split('/');
    return ship && desk ? { kind: 'app', ship: sig(ship), desk, cite } : null;
  }
  const chan = cite?.chan;
  if (typeof chan?.nest === 'string' && typeof chan.where === 'string') {
    // /msg/<time>, /msg/~author/<time>, /curio/<time>, /note/<time>, any with /<reply> after
    const n = (chan.where.match(/\/[0-9][0-9.]*/g) ?? []).map((x: string) => undot(x.slice(1)));
    return n.length ? { kind: 'post', nest: chan.nest, time: n[0], reply: n[1], cite } : null;
  }
  return null;
}

/** Everything a story points to, in order. */
export const refsOf = (story: any): Ref[] =>
  (Array.isArray(story) ? story : []).flatMap((v: any) => {
    const r = v?.block?.cite ? refOf(v.block.cite) : null;
    return r ? [r] : [];
  });

/** The post a message answers is drawn as a quote, and its reply is addressed to it; the rest are cards. */
export function withoutAnswered(refs?: Ref[]) {
  const i = refs?.findIndex((r) => r.kind === 'post') ?? -1;
  return i < 0 ? refs : refs!.filter((_, j) => j !== i);
}

/** A message that is only references, in words (a list has no room for cards). */
export const refsText = (refs?: Ref[]) =>
  !refs?.length
    ? ''
    : refs[0].kind === 'group'
    ? 'Shared a group'
    : refs[0].kind === 'app'
    ? 'Shared an app'
    : 'Shared a post';

export type GroupCard = {
  flag: string;
  title: string;
  description?: string;
  image?: string;
  members?: number;
  privacy?: string;
};
export type PostCard = { nest: string; post: Msg | null };

/** kept while Realm runs: the same card is often drawn again */
const kept = new Map<string, Promise<any>>();
function keep<T>(key: string, get: () => Promise<T | null>): Promise<T | null> {
  const had = kept.get(key);
  if (had) return had;
  const p = get().catch(() => null);
  kept.set(key, p);
  // no answer now may be one later
  p.then((v) => v === null && setTimeout(() => kept.delete(key), 30_000));
  return p;
}

/** A group we aren't in, as its host describes it. Null if it can't be seen or the host is away. */
export const groupCard = (flag: string) =>
  keep<GroupCard>(`group ${flag}`, async () => {
    const r = await once('groups', `/v1/foreigns/${flag}/preview`, 15_000);
    const p = r?.preview;
    if (!p?.meta) return null;
    return {
      flag,
      title: p.meta.title || flag,
      description: p.meta.description || undefined,
      image: p.meta.image || undefined,
      members: Number(p['member-count']) || undefined,
      privacy: p.privacy,
    };
  });

/** The post a reference points to: our ship asks the channel's host, if we don't have it. */
export const postCard = (ref: Ref & { kind: 'post' }) =>
  keep<PostCard>(`post ${ref.nest} ${ref.time} ${ref.reply ?? ''}`, async () => {
    if (!/^(chat|heap|diary)\/~/.test(ref.nest) || ref.nest.split('/').length !== 3) return null;
    const at = `/v1/said/${ref.nest}/post/${dot(ref.time)}${ref.reply ? `/${dot(ref.reply)}` : ''}`;
    const r = (await once('channels', at, 15_000))?.reference;
    if (!r) return null;
    const post = r.post
      ? toMsg(r.post)
      : r.reply
      ? toReply(r.reply.reply ?? r.reply, String(r.reply['id-post'] ?? ref.time))
      : null;
    return post ? { nest: ref.nest, post } : null;
  });

export type AppCard = { title: string; info?: string; image?: string; color?: string };
export const appCard = (ref: Ref & { kind: 'app' }) =>
  keep<AppCard>(`app ${ref.ship}/${ref.desk}`, async () => {
    const t = await scry<any>('treaty', `/treaty/${ref.ship}/${ref.desk}`);
    if (!t?.title) return null;
    return { title: t.title, info: t.info || undefined, image: t.image || undefined };
  });
