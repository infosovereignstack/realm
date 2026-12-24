import { type ReactNode, createContext, useContext, useEffect, useState } from 'react';

import type { Contact, Convo } from './data';
import { type AppCard, type GroupCard, type PostCard, type Ref, appCard, groupCard, postCard } from './refs';
import { Fragments, fragmentsText, nameOf, timeLabel } from './components';

/** What the cards need from the app: which groups we're in, and going to things. */
export type RefWorld = {
  convos: Convo[];
  contacts: Record<string, Contact>;
  openGroup: (flag: string) => void;
  openConvo: (c: Convo) => void;
  joinGroup: (flag: string) => Promise<void>;
  askToJoin: (flag: string) => Promise<void>;
};
export const RefContext = createContext<RefWorld | null>(null);

/** Something a card loads: undefined while it's on its way, null if it can't be had. */
function useCard<T>(load: (() => Promise<T | null>) | null, key: string) {
  const [v, set] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    if (!load) return;
    let live = true;
    set(undefined);
    load().then((x) => live && set(x));
    return () => {
      live = false;
    };
  }, [key]);
  return v;
}

/** The groups, posts and apps a message points to, a card each. */
export function RefCards({ refs }: { refs?: Ref[] }) {
  if (!refs?.length) return null;
  return (
    <>
      {refs.map((r, i) =>
        r.kind === 'group' ? (
          <GroupRef key={i} flag={r.flag} />
        ) : r.kind === 'post' ? (
          <PostRef key={i} r={r} />
        ) : (
          <AppRef key={i} r={r} />
        )
      )}
    </>
  );
}

function Tile({ image, title }: { image?: string; title: string }) {
  const [broken, setBroken] = useState(false);
  if (image && /^(https?:|data:image)/.test(image) && !broken)
    return <img className="ref-tile" src={image} alt="" onError={() => setBroken(true)} />;
  return (
    <span className="ref-tile letter" style={{ background: image?.startsWith('#') ? image : '#4E9EFD' }}>
      {title.replace(/^~/, '').charAt(0).toUpperCase() || '#'}
    </span>
  );
}

const Card = ({ onClick, children }: { onClick?: () => void; children: ReactNode }) => (
  <div
    className="ref-card"
    role={onClick ? 'button' : undefined}
    onClick={(e) => {
      if (!onClick) return;
      e.stopPropagation();
      onClick();
    }}
  >
    {children}
  </div>
);

function GroupRef({ flag }: { flag: string }) {
  const world = useContext(RefContext);
  const channels = world?.convos.filter((c) => c.whom.kind === 'channel' && c.whom.group === flag) ?? [];
  const inIt = channels[0];
  const seen = useCard<GroupCard>(inIt ? null : () => groupCard(flag), `${flag} ${!!inIt}`);
  const [state, setState] = useState<'' | 'busy' | 'joining' | 'asked' | 'failed'>('');
  const host = flag.split('/')[0];
  const title = inIt?.subtitle || seen?.title || flag.split('/')[1] || flag;
  const by = `Group by ${nameOf(host, world?.contacts ?? {})}`;
  const open = seen?.privacy === 'public';
  const go = async (ask: boolean) => {
    if (!world) return;
    setState('busy');
    try {
      await (ask ? world.askToJoin(flag) : world.joinGroup(flag));
      setState(ask ? 'asked' : 'joining');
    } catch {
      setState('failed');
    }
  };
  const sub = inIt
    ? `${by} · you’re in it`
    : seen === undefined
    ? by
    : seen === null
    ? `${by} · secret, or its host is away`
    : [by, seen.members ? `${seen.members} ${seen.members === 1 ? 'member' : 'members'}` : '']
        .filter(Boolean)
        .join(' · ');
  return (
    <Card onClick={inIt ? () => world?.openGroup(flag) : undefined}>
      <Tile image={inIt?.image ?? seen?.image} title={title} />
      <span className="ref-main">
        <b className="ellipsis">{title}</b>
        <span className="ref-sub">{sub}</span>
        {seen?.description && !inIt && <span className="ref-sub two">{seen.description}</span>}
        {state === 'failed' && <span className="ref-sub">That didn’t go through. Try again.</span>}
      </span>
      {!inIt && (seen?.privacy === 'public' || seen?.privacy === 'private') && (
        <button
          className="btn small"
          disabled={state !== '' && state !== 'failed'}
          onClick={(e) => {
            e.stopPropagation();
            go(!open);
          }}
        >
          {state === 'asked'
            ? 'Asked'
            : state === 'busy' || state === 'joining'
            ? open
              ? 'Joining…'
              : 'Asking…'
            : open
            ? 'Join'
            : 'Ask to join'}
        </button>
      )}
    </Card>
  );
}

export function PostRef({ r }: { r: Ref & { kind: 'post' } }) {
  const world = useContext(RefContext);
  const card = useCard<PostCard>(() => postCard(r), `${r.nest} ${r.time} ${r.reply}`);
  const contacts = world?.contacts ?? {};
  const convo = world?.convos.find((c) => c.whom.kind === 'channel' && c.whom.nest === r.nest);
  const where = convo ? `${convo.subtitle ?? ''} · ${convo.title}` : r.nest.split('/')[2] ?? r.nest;
  const m = card?.post;
  return (
    <Card onClick={convo ? () => world?.openConvo(convo) : undefined}>
      <span className="ref-main">
        <span className="ref-sub ellipsis">{where}</span>
        {m ? (
          <>
            <span className="ref-by">
              <b>{nameOf(m.author, contacts)}</b> <span className="ref-sub">{timeLabel(m.sent)}</span>
            </span>
            {m.title && <b>{m.title}</b>}
            <span className="ref-body">
              {m.fragments.some((f) => 'image' in f) ? (
                <Fragments fragments={m.fragments.slice(0, 6)} contacts={contacts} />
              ) : (
                fragmentsText(m.fragments).slice(0, 280)
              )}
            </span>
          </>
        ) : (
          <span className="ref-sub">
            {card === undefined ? 'Loading the post…' : 'This post can’t be shown: it’s private, deleted, or its host is away.'}
          </span>
        )}
      </span>
    </Card>
  );
}

function AppRef({ r }: { r: Ref & { kind: 'app' } }) {
  const card = useCard<AppCard>(() => appCard(r), `${r.ship}/${r.desk}`);
  const title = card?.title ?? r.desk;
  return (
    <Card>
      <Tile image={card?.image} title={title} />
      <span className="ref-main">
        <b className="ellipsis">{title}</b>
        <span className="ref-sub">App from {r.ship}</span>
        {card?.info && <span className="ref-sub two">{card.info}</span>}
      </span>
    </Card>
  );
}
