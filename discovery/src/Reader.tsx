import { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';

import { target } from './links';
import { Avatar, ago, Icon, safeImage, Tile } from './parts';
import type { Draft } from './Share';
import { type App, type Group, groupColor, type Item, kindTitle, type Page, type Post, store } from './store';

const s = store;
const members = (g: Group) => `${g.members} ${g.members === 1 ? 'member' : 'members'}`;
type OnShare = (d: Partial<Draft>) => void;

const Out = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a className="button" href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);

const Install = observer(({ place }: { place: string }) => {
  const [sure, setSure] = useState(false);
  const desk = place.split('/')[1];
  const at = s.installed.get(desk);
  if (at) return <Out href={at}>Open</Out>;
  if (s.joining.has(place)) return <button className="button" disabled>Installing…</button>;
  if (sure)
    return (
      <button className="button go" onClick={() => s.install(place)}>
        Yes, install it from {place.split('/')[0]}
      </button>
    );
  return (
    <button className="button go" onClick={() => setSure(true)}>
      Install
    </button>
  );
});

const Join = observer(({ g }: { g: Group }) => {
  if (s.joined.has(g.flag)) return <Out href="/apps/groups/">Open Groups</Out>;
  if (s.joining.has(g.flag)) return <button className="button" disabled>{g.privacy === 'public' ? 'Joining…' : 'Asked'}</button>;
  return (
    <button className="button go" onClick={() => s.join(g)}>
      {g.privacy === 'public' ? 'Join' : 'Ask to join'}
    </button>
  );
});

const Keep = observer(({ i, onShare }: { i: Item; onShare: OnShare }) => {
  const saved = s.saved.includes(i.key);
  const own = i.by === s.our;
  const link = i.post?.link ?? (i.group ? `group:${i.group.flag}` : i.app ? `app:${i.app.place}` : i.page ? `urb://${i.page.ship}${i.page.path}` : i.ship ? `ship:${i.ship}` : '');
  return (
    <div className="keep">
      <button className={`tool${saved ? ' lit' : ''}`} onClick={() => s.toggleSaved(i.key)} title={saved ? 'Saved' : 'Save'} aria-label={saved ? 'Remove from Saved' : 'Save'}>
        <Icon name="saved" full={saved} />
      </button>
      {!own && !i.room && !i.post?.limited && (
        <button
          className="tool"
          title="Share"
          aria-label="Share"
          onClick={() =>
            onShare({
              kind: i.kind,
              title: i.title,
              link,
              image: i.post?.image ?? (safeImage(i.image)?.startsWith('https') ? i.image : ''),
              tags: i.post?.tags ?? [],
              via: i.by ?? null,
            })
          }
        >
          <Icon name="share" />
        </button>
      )}
      {own ? (
        <button className="tool" title="Remove" aria-label="Remove" onClick={() => s.drop(i.post!.id)}>
          <Icon name="trash" />
        </button>
      ) : (
        <button className="tool" title="Hide" aria-label="Hide" onClick={() => s.hide(i.key)}>
          <Icon name="hide" />
        </button>
      )}
    </div>
  );
});

const Ships = observer(({ ships, label }: { ships: string[]; label: string }) => (
  <>
    <h3>{label}</h3>
    <div className="ships">
      {ships.slice(0, 40).map((p) => (
        <button key={p} onClick={() => (s.friends.has(p) || s.pals.some((x) => x.ship === p)) && s.pick(`ship:${p}`)} title={p}>
          <Avatar ship={p} size={24} /> {s.name(p)}
        </button>
      ))}
    </div>
  </>
));

const Links = observer(({ items, label }: { items: Item[]; label: string }) =>
  items.length ? (
    <>
      <h3>{label}</h3>
      <div className="links">
        {items.map((i) => (
          <button key={i.key} onClick={() => s.pick(i.key)}>
            <Tile image={i.image} color={i.color} title={i.title} size={28} />
            <span>{i.title}</span>
          </button>
        ))}
      </div>
    </>
  ) : null
);

const GroupView = ({ g, i }: { g: Group; i: Item }) => (
  <>
    {safeImage(g.cover) && <img className="cover" src={g.cover} alt="" />}
    <div className="top">
      <Tile image={i.image} color={i.color} title={i.title} size={64} />
      <div>
        <h1>{i.title}</h1>
        <p className="sub">
          {g.flag} · {members(g)} · {g.privacy}
        </p>
      </div>
    </div>
    <div className="acts"><Join g={g} /></div>
    {g.about && <p className="words">{g.about}</p>}
    <Ships ships={i.through} label="Found through" />
  </>
);

const AppView = ({ a, i }: { a: App; i: Item }) => (
  <>
    <div className="top">
      <Tile image={i.image} color={i.color} title={i.title} size={64} />
      <div>
        <h1>{i.title}</h1>
        <p className="sub">
          {a.place} · {a.version.join('.')}{a.license && ` · ${a.license}`}
        </p>
      </div>
    </div>
    <div className="acts">
      <Install place={a.place} />
      {/^https?:\/\//.test(a.website) && <Out href={a.website}>Website</Out>}
    </div>
    {a.info && <p className="words">{a.info}</p>}
    <Ships ships={i.through} label="Found through" />
  </>
);

const Circles = observer(({ ship }: { ship: string }) => {
  const [name, setName] = useState('');
  const pal = s.pals.find((p) => p.ship === ship);
  if (!pal)
    return <div className="acts"><button className="button go" onClick={() => s.addPal(ship)}>Add to your pals</button></div>;
  return (
    <>
      <h3>Circles</h3>
      <div className="circles wrap">
        {s.circles.map((c) => {
          const on = pal.lists.includes(c.name);
          return (
            <button key={c.name} className={on ? 'on' : ''} aria-pressed={on} onClick={() => s.setCircle(ship, c.name, !on)}>
              {c.name}
            </button>
          );
        })}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const l = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
            if (l) s.setCircle(ship, l, true);
            setName('');
          }}
        >
          <input value={name} maxLength={30} placeholder="New circle" onChange={(e) => setName(e.target.value)} aria-label="New circle" />
        </form>
      </div>
    </>
  );
});

const PersonView = observer(({ ship }: { ship: string }) => {
  const c = s.contacts.get(ship);
  const far = s.friends.get(ship);
  const theirs = s.all.filter((i) =>
    !i.ship && (far ? i.by === ship || (i.group && far.groups.has(i.group.flag)) || (i.app && far.apps.has(i.app.place)) : i.through.includes(ship) && !i.beyond)
  );
  return (
    <>
      {safeImage(c?.cover) && <img className="cover" src={c!.cover} alt="" />}
      <div className="top">
        <Avatar ship={ship} size={64} />
        <div>
          <h1>{s.name(ship)}</h1>
          <p className="sub">{ship}{c?.status && ` · ${c.status}`}</p>
        </div>
      </div>
      {c?.bio && <p className="words">{c.bio}</p>}
      {far ? (
        <>
          <div className="acts"><button className="button go" onClick={() => s.addPal(ship)}>Add to your pals</button></div>
          <Ships ships={far.through} label="Friend of" />
        </>
      ) : (
        <Circles ship={ship} />
      )}
      <Links label="Shared" items={theirs.filter((i) => i.post)} />
      <Links label="Groups" items={theirs.filter((i) => i.group)} />
      <Links label="Apps" items={theirs.filter((i) => i.app)} />
      <Links label="Pages" items={theirs.filter((i) => i.page).slice(0, 20)} />
    </>
  );
});

const PageText = ({ url }: { url: string }) => {
  const [body, setBody] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  useEffect(() => {
    let on = true;
    setBody(null);
    setWhy('');
    s.readPage(url).then((t) => on && setBody(t), (e) => on && setWhy(e.message));
    return () => {
      on = false;
    };
  }, [url]);
  return (
    <>
      <div className="acts"><Out href={`/apps/lattice?url=${encodeURIComponent(url)}`}>Open in Lattice</Out></div>
      {why ? <p className="sub">{why}</p> : body === null ? <p className="sub">Fetching it…</p> : <p className="words">{body.slice(0, 20_000)}</p>}
    </>
  );
};
const PageView = ({ p, i }: { p: Page; i: Item }) => (
  <>
    <div className="by">
      <Avatar ship={p.ship} size={36} />
      <div><b>{s.name(p.ship)}</b><p className="sub">{`urb://${p.ship}${p.path}`}</p></div>
    </div>
    <h1>{i.title}</h1>
    <PageText url={`urb://${p.ship}${p.path}`} />
  </>
);

/** What a post's link opens, shown where it can be. */
const Linked = observer(({ post }: { post: Post }) => {
  const t = target(post.link);
  const known = s.linked(post);
  const flag = t.is === 'group' ? t.flag : '';
  useEffect(() => {
    // a group none of our pals has shown us
    if (flag && !s.groups.has(flag)) s.tell('groups', [flag]);
  }, [flag]);
  switch (t.is) {
    case 'video':
      return t.youtube ? (
        <iframe className="film" src={`https://www.youtube-nocookie.com/embed/${t.youtube}`} title={post.title} allow="fullscreen; encrypted-media; picture-in-picture" allowFullScreen />
      ) : (
        <video className="film" src={t.url} controls preload="metadata" />
      );
    case 'audio':
      return <audio className="sound" src={t.url} controls preload="metadata" />;
    case 'web':
      return <div className="acts"><Out href={t.url}>Open {new URL(t.url).hostname.replace(/^www\./, '')}</Out></div>;
    case 'group': {
      const g = s.groups.get(t.flag);
      return (
        <div className="card">
          <Tile image={g?.image} color={groupColor(g)} title={g?.title || t.flag.split('/')[1]} size={44} />
          <div className="main"><b>{g?.title || t.flag}</b><p className="sub">{g ? `${members(g)} · ${g.privacy}` : t.flag}</p></div>
          {g && <Join g={g} />}
        </div>
      );
    }
    case 'app': {
      const a = s.apps.get(t.place);
      return (
        <div className="card">
          <Tile image={a?.image} color={a && `#${a.color}`} title={a?.title || t.place.split('/')[1]} size={44} />
          <div className="main"><b>{a?.title || t.place.split('/')[1]}</b><p className="sub">{a?.info || t.place}</p></div>
          <Install place={t.place} />
        </div>
      );
    }
    case 'ship':
      return (
        <div className="card">
          <Avatar ship={t.ship} size={44} />
          <div className="main"><b>{s.name(t.ship)}</b><p className="sub">{t.ship}</p></div>
          {known ? <button className="button" onClick={() => s.pick(known.key)}>View</button> : t.ship !== s.our && <button className="button go" onClick={() => s.addPal(t.ship)}>Add to your pals</button>}
        </div>
      );
    case 'page':
      return <PageText url={t.url} />;
    default:
      return null;
  }
});

const audienceText = (post: Post) => {
  const m = s.mine.find((x) => x.post.id === post.id);
  if (!m) return post.limited ? 'Limited' : 'Public';
  return m.audience === 'all' ? 'Public' : m.audience === 'pals' ? 'Your pals' : m.audience.join(', ');
};

const PostView = observer(({ post, i }: { post: Post; i: Item }) => {
  const [words, setWords] = useState('');
  const plussed = post.plus.includes(s.our);
  return (
    <>
      <div className="by">
        <Avatar ship={i.by!} size={40} />
        <div>
          <b>{s.name(i.by!)}</b>
          <p className="sub">
            {ago(post.at)} · {audienceText(post)}{post.via && ` · via ${s.name(post.via)}`}{i.beyond && ` · friend of ${s.name(i.through[0])}`}
          </p>
        </div>
      </div>
      <h1>{post.title}</h1>
      {post.note && <p className="words">{post.note}</p>}
      {safeImage(post.image) && <img className="picture" src={post.image} alt="" />}
      <Linked post={post} />
      <div className="tags">
        <button onClick={() => s.go({ is: 'kind', kind: post.kind })}>{kindTitle(post.kind)}</button>
        {post.tags.map((t) => (
          <button key={t} onClick={() => s.follow(t)} title={`Follow ${t}`}>#{t}</button>
        ))}
      </div>
      <div className="acts">
        <button className={`button plus${plussed ? ' lit' : ''}`} aria-pressed={plussed} disabled={i.by === s.our && !post.plus.length} onClick={() => i.by !== s.our && s.plus(i)} title={post.plus.map(s.name).join(', ')}>
          +{Math.max(1, post.plus.length)}
        </button>
      </div>
      <div className="says">
        {post.says.map((x, n) => (
          <div key={n} className="say">
            <Avatar ship={x.who} size={28} />
            <div><b>{s.name(x.who)}</b> <span className="sub">{ago(x.at)}</span><p>{x.text}</p></div>
          </div>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (words.trim()) s.say(i, words.trim());
            setWords('');
          }}
        >
          <input value={words} maxLength={600} placeholder="Add a comment" onChange={(e) => setWords(e.target.value)} />
          <button className="tool" aria-label="Send" disabled={!words.trim()}><Icon name="send" /></button>
        </form>
      </div>
    </>
  );
});

export const Reader = observer(({ onShare }: { onShare: OnShare }) => {
  const i = s.current;
  return (
    <section className="reader">
      {i ? (
        <>
          <div className="bar">
            <button className="tool back" onClick={() => s.pick(null)} aria-label="Back"><Icon name="back" /></button>
            <span className="grow" />
            <Keep i={i} onShare={onShare} />
          </div>
          <article key={i.key}>
            {i.post ? <PostView post={i.post} i={i} />
              : i.group ? <GroupView g={i.group} i={i} />
              : i.app ? <AppView a={i.app} i={i} />
              : i.page ? <PageView p={i.page} i={i} />
              : i.room ? (
                <>
                  <div className="by"><Avatar ship={i.room.host} size={40} /><div><b>{s.name(i.room.host)}</b><p className="sub">{i.about}</p></div></div>
                  <h1>{i.title}</h1>
                  <div className="acts"><Out href={`/apps/kino/#join=${i.room.host}`}>Watch in Kino</Out></div>
                </>
              ) : i.ship ? <PersonView ship={i.ship} /> : null}
          </article>
        </>
      ) : (
        <div className="empty">Nothing selected</div>
      )}
    </section>
  );
});
