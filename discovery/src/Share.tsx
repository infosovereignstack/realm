import { useState } from 'react';
import { observer } from 'mobx-react-lite';

import { readLink } from './links';
import { type Audience, KINDS, kindTitle, store } from './store';

export type Draft = { kind: string; title: string; link: string; note: string; image: string; tags: string[]; via: string | null };

const s = store;

export const Share = observer(({ start, onClose }: { start: Partial<Draft>; onClose: () => void }) => {
  const [link, setLink] = useState(start.link ?? '');
  const [title, setTitle] = useState(start.title ?? '');
  const [note, setNote] = useState(start.note ?? '');
  const [kind, setKind] = useState(start.kind ? kindTitle(start.kind) : '');
  const [tags, setTags] = useState((start.tags ?? []).join(', '));
  const [who, setWho] = useState<Audience>('all');
  const read = readLink(link);
  const ready = !!title.trim() && !!kind.trim() && !!read;
  const circle = (c: string) => {
    const l = Array.isArray(who) ? who : [];
    const next = l.includes(c) ? l.filter((x) => x !== c) : [...l, c];
    setWho(next.length ? next : 'pals');
  };
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const typed = kind.trim().toLowerCase();
    s.share({
      kind: KINDS.find((k) => k.title.toLowerCase() === typed)?.kind ?? typed.slice(0, 32),
      title: title.trim(),
      link: read!.link,
      note: note.trim(),
      image: start.image ?? '',
      tags: [...new Set(tags.split(/[,#\s]+/).map((t) => t.toLowerCase()).filter(Boolean))].slice(0, 12),
      via: start.via ?? null,
      audience: who,
    });
    s.go({ is: 'stream' });
    onClose();
  };
  return (
    <div className="veil" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <form className="sheet" onSubmit={send} role="dialog" aria-label="Share">
        <h1>Share</h1>
        <label>
          Link
          <input
            autoFocus={!start.link}
            value={link}
            placeholder="https://…, ~ship/group, ~ship"
            onChange={(e) => {
              setLink(e.target.value);
              const k = readLink(e.target.value)?.kind;
              if (k && (!kind || KINDS.some((x) => x.title === kind))) setKind(kindTitle(k));
            }}
          />
          {!read && <span className="bad">Discovery can't read that link.</span>}
        </label>
        <label>
          Title
          <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Note
          <textarea rows={3} maxLength={3000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="two">
          <label>
            Category
            <input value={kind} maxLength={30} list="kinds" placeholder="Pick one or make one" onChange={(e) => setKind(e.target.value)} />
            <datalist id="kinds">
              {[...KINDS.map((k) => k.title), ...s.ownKinds.map(kindTitle)].map((k) => (
                <option key={k} value={k} />
              ))}
            </datalist>
          </label>
          <label>
            Interests
            <input value={tags} placeholder="hoon, jazz" onChange={(e) => setTags(e.target.value)} />
          </label>
        </div>
        <div className="label">Who sees it</div>
        <div className="circles wrap">
          <button type="button" className={who === 'all' ? 'on' : ''} onClick={() => setWho('all')}>Public</button>
          <button type="button" className={who === 'pals' ? 'on' : ''} onClick={() => setWho('pals')}>Your pals</button>
          {s.circles.map((c) => (
            <button type="button" key={c.name} className={Array.isArray(who) && who.includes(c.name) ? 'on' : ''} onClick={() => circle(c.name)}>
              {c.name}
            </button>
          ))}
        </div>
        <div className="acts end">
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button className="button go" disabled={!ready}>Share</button>
        </div>
      </form>
    </div>
  );
});
