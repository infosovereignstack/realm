import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';

import { Avatar, ago, Icon, Tile } from './parts';
import { Reader } from './Reader';
import { Settings } from './Settings';
import { Share, type Draft } from './Share';
import { type Item, KINDS, kindTitle, sameSection, type Section, store } from './store';
import { theme } from './theme';

const s = store;

const Side = observer(({ to, icon, title, count, onRemove }: { to: Section; icon: string; title: string; count?: number; onRemove?: () => void }) => (
  <div className={`side${sameSection(s.section, to) ? ' on' : ''}`}>
    <button onClick={() => s.go(to)}>
      <Icon name={icon} />
      <span className="name">{title}</span>
      {!!count && <span className="n">{count}</span>}
    </button>
    {onRemove && (
      <button className="x" onClick={onRemove} aria-label={`Stop following ${title}`}>
        <Icon name="close" size={13} />
      </button>
    )}
  </div>
));

const AddInterest = () => {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState('');
  if (!open)
    return (
      <button className="add" onClick={() => setOpen(true)}>
        <Icon name="mine" /> Add an interest
      </button>
    );
  return (
    <form
      className="add-form"
      onSubmit={(e) => {
        e.preventDefault();
        s.follow(word);
        setWord('');
        setOpen(false);
      }}
    >
      <input autoFocus value={word} maxLength={40} placeholder="music, hoon, chess…" onChange={(e) => setWord(e.target.value)} onBlur={() => !word && setOpen(false)} />
    </form>
  );
};

const Sidebar = observer(() => (
  <nav className="sidebar">
    <Side to={{ is: 'stream' }} icon="stream" title="Stream" />
    <Side to={{ is: 'hot' }} icon="hot" title="What's hot" />
    <Side to={{ is: 'saved' }} icon="saved" title="Saved" count={s.saved.length} />
    <Side to={{ is: 'mine' }} icon="mine" title="Shared by you" count={s.mine.length} />
    <h2>Categories</h2>
    {KINDS.map((k) => (
      <Side key={k.kind} to={{ is: 'kind', kind: k.kind }} icon={k.icon} title={k.title} count={s.counts.get(k.kind)} />
    ))}
    {s.ownKinds.map((k) => (
      <Side key={k} to={{ is: 'kind', kind: k }} icon="tag" title={kindTitle(k)} count={s.counts.get(k)} />
    ))}
    <h2>Interests</h2>
    {s.interests.map((w) => (
      <Side key={w} to={{ is: 'interest', word: w }} icon="search" title={w} count={s.inSection({ is: 'interest', word: w }).length} onRemove={() => s.unfollow(w)} />
    ))}
    <AddInterest />
  </nav>
));

const through = (i: Item) => {
  if (i.ship && !i.beyond) return s.pals.find((p) => p.ship === i.ship)?.mutual ? 'Pals with each other' : '';
  const [a, b] = i.through;
  if (i.beyond) return `${i.ship || i.post ? 'Friend' : 'From a friend'} of ${s.name(a)}${i.through.length > 1 ? ` and ${i.through.length - 1} more` : ''}`;
  if (i.through.length === 1) return s.name(a);
  if (i.through.length === 2) return `${s.name(a)} and ${s.name(b)}`;
  return `${s.name(a)} and ${i.through.length - 1} more`;
};

const Row = observer(({ i }: { i: Item }) => {
  const ref = useRef<HTMLButtonElement>(null);
  const on = s.picked === i.key;
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [on]);
  return (
    <button ref={ref} className={`row${on ? ' on' : ''}`} onClick={() => s.pick(i.key)}>
      {i.post || i.ship || i.page || i.room ? <Avatar ship={i.by ?? i.ship ?? i.through[0]} size={36} /> : <Tile image={i.image} color={i.color} title={i.title} size={36} />}
      <span className="main">
        <span className="line">
          <b>{i.post ? s.name(i.by!) : i.title}</b>
          <span className="time">{i.at ? ago(i.at) : i.group ? `${i.group.members}` : ''}</span>
          {i.group && <Icon name="groups" size={13} />}
        </span>
        {i.post && <span className="subject">{i.title}</span>}
        {i.about && <span className="snippet">{i.about}</span>}
        <span className="line foot">
          {i.post ? (
            <>
              <span className="kind">{kindTitle(i.kind)}</span>
              {i.beyond && <span>{through(i)}</span>}
              {!!i.post.plus.length && <span>+{i.post.plus.length}</span>}
              {!!i.post.says.length && <span>{i.post.says.length === 1 ? '1 comment' : `${i.post.says.length} comments`}</span>}
            </>
          ) : (
            !!through(i) && <span>{through(i)}</span>
          )}
        </span>
      </span>
    </button>
  );
});

const title = (x: Section) =>
  x.is === 'kind' ? kindTitle(x.kind) : x.is === 'interest' ? x.word : { stream: 'Stream', hot: "What's hot", saved: 'Saved', mine: 'Shared by you' }[x.is];

const Nothing = observer(({ onShare }: { onShare: (d: Partial<Draft>) => void }) => {
  const x = s.section;
  if (s.query) return <p className="nothing">Nothing matches “{s.query}”.</p>;
  if (x.is === 'kind' && x.kind === 'pages' && s.lattice === 'no')
    return <p className="nothing">Pages come from Lattice, an app on Grubbery. Your ship doesn't have it yet.</p>;
  if (s.refreshing || s.waiting || s.asking) return <p className="nothing">Asking your pals' ships…</p>;
  if (x.is === 'interest') return <p className="nothing">Nothing about “{x.word}” yet. It will show up here when a pal shares it.</p>;
  if (x.is === 'saved') return <p className="nothing">Save something and it stays here.</p>;
  return (
    <div className="nothing">
      <p>{x.is === 'stream' || x.is === 'hot' ? 'Your pals haven’t shared anything yet.' : 'Nothing here yet.'}</p>
      <button className="button" onClick={() => onShare(x.is === 'kind' ? { kind: x.kind } : {})}>
        Share something
      </button>
    </div>
  );
});

const ListPane = observer(({ onShare }: { onShare: (d: Partial<Draft>) => void }) => {
  const items = s.found;
  const [most, setMost] = useState(100);
  useEffect(() => setMost(100), [s.section, s.query, s.circle]);
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const at = items.findIndex((i) => i.key === s.picked);
    const to = items[Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (to) s.pick(to.key);
  };
  return (
    <section className="list" onKeyDown={move}>
      <div className="head">
        <h1>{title(s.section)}</h1>
        <span className="sub">
          {s.refreshing
            ? `${s.refreshing.heard.size} of ${s.refreshing.of.size} pals answered`
            : s.waiting || s.asking
              ? 'Asking your pals…'
              : items.length || ''}
        </span>
      </div>
      <div className="search">
        <Icon name="search" size={15} />
        <input value={s.query} placeholder={s.section.is === 'stream' ? 'Search everything' : 'Search'} onChange={(e) => (s.query = e.target.value)} aria-label="Search" />
      </div>
      {!!s.circles.length && (
        <div className="circles" role="group" aria-label="Circles">
          <button className={s.circle ? '' : 'on'} onClick={() => (s.circle = null)}>
            All pals
          </button>
          {s.circles.map((c) => (
            <button key={c.name} className={s.circle === c.name ? 'on' : ''} onClick={() => (s.circle = c.name)}>
              {c.name}
            </button>
          ))}
        </div>
      )}
      <div className="rows">
        {items.slice(0, most).map((i) => (
          <Row key={i.key} i={i} />
        ))}
        {items.length > most && (
          <button className="more" onClick={() => setMost(most + 200)}>
            Show more
          </button>
        )}
        {!items.length && <Nothing onShare={onShare} />}
      </div>
    </section>
  );
});

export const App = observer(() => {
  const [draft, setDraft] = useState<Partial<Draft> | null>(null);
  const [settings, setSettings] = useState(false);
  useEffect(() => {
    s.start();
    const back = () => document.visibilityState === 'visible' && s.stage === 'ready' && s.look();
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);

  if (s.stage !== 'ready')
    return <div className="wait">{s.stage === 'loading' ? 'Looking around…' : 'Open Discovery from your own ship.'}</div>;
  if (!s.up)
    return (
      <div className="wait">
        <h1>Discovery finds things through your pals</h1>
        <p>You need the Pals app, where you add the people you know on Urbit.</p>
        <button className="button go" disabled={s.joining.has('pals')} onClick={() => s.getPals()}>
          {s.joining.has('pals') ? 'Installing…' : 'Get Pals'}
        </button>
      </div>
    );
  return (
    <div className={`app${s.current ? ' reading' : ''}`}>
      <header>
        <h1>Discovery</h1>
        <button className="button go" onClick={() => setDraft({})}>
          <Icon name="share" size={16} /> Share
        </button>
        <button className={`tool${s.refreshing ? ' busy' : ''}`} onClick={() => s.refresh()} disabled={!!s.refreshing} aria-label="Refresh" title="Refresh">
          <Icon name="refresh" />
        </button>
        <button className="tool" onClick={() => setSettings(true)} aria-label="Settings" title="Settings">
          <Icon name="settings" />
        </button>
        {!theme.told && (
          <button className="tool" onClick={theme.flip} aria-label={theme.dark ? 'Light' : 'Dark'} title={theme.dark ? 'Light' : 'Dark'}>
            <Icon name={theme.dark ? 'sun' : 'moon'} />
          </button>
        )}
      </header>
      {(s.lost || s.problem) && (
        <div className="banner" role="alert">
          {s.lost ? 'Your ship isn’t answering. Trying again…' : s.problem}
          {!s.lost && (
            <button onClick={() => (s.problem = null)} aria-label="Close">
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
      )}
      <main>
        <Sidebar />
        <ListPane onShare={setDraft} />
        <Reader onShare={setDraft} />
      </main>
      {settings && <Settings onClose={() => setSettings(false)} />}
      {draft && <Share start={draft} onClose={() => setDraft(null)} />}
    </div>
  );
});
