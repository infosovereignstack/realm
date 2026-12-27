import { useEffect, useMemo, useRef, useState } from 'react';

import {
  type Attachment,
  type Contact,
  type Convo,
  type Fragment,
  type Msg,
  addNote,
  addToGallery,
  channelKind,
  deleteMsg,
  editMsg,
  getOur,
} from './data';
import { Avatar, Fragments, Icon, fragmentsText, lineOf, nameOf } from './components';
import { RefCards } from './RefCards';
import { uploadFile } from './uploads';
import { embedKind, youtubeOf } from './embeds';
import { Thread } from './Thread';
import { linkPrefs } from './prefs';
import { PhotoViewer } from './PhotoViewer';
import { onBack as onBackKey } from './back';

/**
 * A group's gallery (%heap) or notebook (%diary): the posts as a grid of
 * pictures, links and text, or as a list of notes; one opened to read;
 * and a form to add one.
 */
export function Board({
  convo,
  msgs,
  contacts,
  loading,
  onBack,
  onChange,
  members = [],
  canLoadOlder = false,
  onLoadOlder,
}: {
  convo: Convo;
  msgs: Msg[];
  contacts: Record<string, Contact>;
  loading: boolean;
  members?: string[];
  canLoadOlder?: boolean;
  onLoadOlder?: () => Promise<void>;
  onBack: () => void;
  onChange: (fn: (list: Msg[]) => Msg[]) => void;
}) {
  const kind = channelKind(convo);
  const gallery = kind === 'heap';
  const [openId, setOpenId] = useState<string | null>(null);
  const [writing, setWriting] = useState<{ edit?: Msg } | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [comments, setComments] = useState(false);
  const [olderBusy, setOlderBusy] = useState(false);
  // Android's back steps out of comments, a form, or the open post, before the board
  useEffect(
    () =>
      comments
        ? onBackKey(() => setComments(false))
        : writing
        ? onBackKey(() => setWriting(null))
        : openId
        ? onBackKey(() => setOpenId(null))
        : undefined,
    [comments, !!writing, openId]
  );
  const more = async () => {
    if (!onLoadOlder || olderBusy) return;
    setOlderBusy(true);
    try {
      await onLoadOlder();
    } finally {
      setOlderBusy(false);
    }
  };
  const posts = useMemo(() => [...msgs].sort((a, b) => b.sent - a.sent), [msgs]);
  const open = openId ? msgs.find((m) => m.id === openId) ?? null : null;

  const remove = async (m: Msg) => {
    setOpenId(null);
    onChange((list) => list.filter((x) => x.id !== m.id));
    try {
      await deleteMsg(convo, m);
    } catch {
      onChange((list) =>
        list.some((x) => x.id === m.id) ? list : [...list, m].sort((a, b) => a.sent - b.sent)
      );
      setError('Your ship didn’t delete that.');
    }
  };

  if (writing) {
    return gallery ? (
      <GalleryForm convo={convo} onDone={() => setWriting(null)} />
    ) : (
      <NoteForm
        convo={convo}
        edit={writing.edit}
        onDone={(changed) => {
          if (changed && writing.edit) {
            const id = writing.edit.id;
            onChange((list) => list.map((m) => (m.id === id ? { ...m, ...changed } : m)));
          }
          setWriting(null);
        }}
      />
    );
  }

  if (open && comments) {
    return (
      <Thread
        convo={convo}
        parent={open}
        contacts={contacts}
        members={members}
        title="Comments"
        onBack={() => setComments(false)}
        onReplies={(fn) => {
          const id = open.id;
          onChange((list) =>
            list.map((m) => {
              if (m.id !== id) return m;
              const thread = fn(m.thread ?? []);
              return { ...m, thread, replies: thread.filter((r) => !r.failed).length };
            })
          );
        }}
      />
    );
  }

  if (open) {
    const mine = open.author === getOur();
    return (
      <div className="screen window">
        <header className="bar">
          <button className="icon-btn" aria-label="Back" onClick={() => setOpenId(null)}>
            <Icon name="back" size={24} />
          </button>
          <div className="bar-title col">
            <span className="ellipsis">
              {open.title || (gallery ? 'Gallery item' : 'Untitled note')}
            </span>
            <span className="bar-sub ellipsis">{convo.title}</span>
          </div>
          {mine && !gallery && (
            <button className="icon-btn" aria-label="Edit" onClick={() => setWriting({ edit: open })}>
              <Icon name="edit" size={20} />
            </button>
          )}
          {mine && (
            <button
              className="icon-btn"
              aria-label="Delete"
              onClick={() => {
                if (window.confirm(`Delete this ${gallery ? 'item' : 'note'} for everyone?`)) remove(open);
              }}
            >
              <Icon name="trash" size={20} />
            </button>
          )}
        </header>
        <div className="reader">
          {!gallery && open.image && (
            <img className="reader-cover" src={open.image} alt="" onClick={() => setViewer(open.image!)} />
          )}
          {!gallery && <h1 className="reader-title">{open.title || 'Untitled'}</h1>}
          <div className="reader-by">
            <Avatar ship={open.author} contact={contacts[open.author]} size={24} radius={5} />
            <span>{nameOf(open.author, contacts)}</span>
            <span className="reader-date">
              {new Date(open.sent).toLocaleDateString([], {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </span>
          </div>
          <div className={`reader-body ${gallery ? 'gallery' : ''}`}>
            {!gallery && open.paragraphs ? (
              open.paragraphs.map((p, i) => (
                <p key={i}>
                  <Fragments fragments={p} contacts={contacts} onImage={setViewer} />
                </p>
              ))
            ) : (
              <Fragments fragments={open.fragments} contacts={contacts} onImage={setViewer} />
            )}
            <RefCards refs={open.refs} />
          </div>
          <button className="comments-btn" onClick={() => setComments(true)}>
            <Icon name="thread" size={18} />
            {open.replies > 0
              ? `${open.replies} ${open.replies === 1 ? 'comment' : 'comments'}`
              : 'Comment'}
          </button>
        </div>
        {viewer && <PhotoViewer src={viewer} onClose={() => setViewer(null)} />}
      </div>
    );
  }

  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={24} />
        </button>
        <span className="avatar letter channel" style={{ width: 32, height: 32 }}>
          <Icon name={gallery ? 'grid' : 'note'} size={18} />
        </span>
        <div className="bar-title col">
          <span className="ellipsis">{convo.title}</span>
          {convo.subtitle && <span className="bar-sub ellipsis">{convo.subtitle}</span>}
        </div>
        <button
          className="icon-btn"
          aria-label={gallery ? 'Add to gallery' : 'New note'}
          onClick={() => setWriting({})}
        >
          <Icon name="plus" size={24} />
        </button>
      </header>
      {error && <div className="composer-error board-error">{error}</div>}
      <div className={gallery ? 'gallery-grid' : 'notes'}>
        {loading && !posts.length && (
          <div className="empty">
            <span className="spinner dark" />
          </div>
        )}
        {!loading && !posts.length && (
          <div className="empty">{gallery ? 'Nothing in this gallery yet' : 'No notes yet'}</div>
        )}
        {posts.map((m) =>
          gallery ? (
            <GalleryCell key={m.id} m={m} onClick={() => setOpenId(m.id)} />
          ) : (
            <button key={m.id} className="note-card" onClick={() => setOpenId(m.id)}>
              {m.image && <img className="note-cover" src={m.image} alt="" loading="lazy" />}
              <div className="note-title">{m.title || 'Untitled'}</div>
              <div className="note-meta">
                {nameOf(m.author, contacts)} ·{' '}
                {new Date(m.sent).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                {m.replies > 0 && ` · ${m.replies} ${m.replies === 1 ? 'comment' : 'comments'}`}
              </div>
              <div className="note-snippet">{fragmentsText(m.fragments).slice(0, 240)}</div>
            </button>
          )
        )}
        {canLoadOlder && posts.length > 0 && (
          <button className="older-btn" onClick={more} disabled={olderBusy}>
            {olderBusy ? <span className="spinner dark" /> : 'Show older'}
          </button>
        )}
      </div>
    </div>
  );
}

function GalleryCell({ m, onClick }: { m: Msg; onClick: () => void }) {
  const image = m.fragments.find((f) => 'image' in f)?.image as string | undefined;
  const link = m.fragments.find((f) => 'link' in f)?.link as string | undefined;
  return (
    <button className="cell" onClick={onClick}>
      {image ? (
        <img src={image} alt="" loading="lazy" />
      ) : link && youtubeOf(link) && linkPrefs().rich ? (
        <>
          <img src={`https://i.ytimg.com/vi/${youtubeOf(link)!.id}/mqdefault.jpg`} alt="" loading="lazy" />
          <span className="cell-play" />
        </>
      ) : link && embedKind(link) === 'image' && linkPrefs().rich ? (
        <img src={link} alt="" loading="lazy" />
      ) : link ? (
        <span className="cell-link">
          <Icon name="link" size={22} />
          <span className="ellipsis">{hostOf(link)}</span>
        </span>
      ) : (
        <span className="cell-text">{lineOf(m)}</span>
      )}
      {m.title && <span className="cell-title ellipsis">{m.title}</span>}
    </button>
  );
}

/** Adds a picture, a link or some text to a gallery. */
function GalleryForm({ convo, onDone }: { convo: Convo; onDone: () => void }) {
  const [text, setText] = useState('');
  const [image, setImage] = useState<Attachment | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<'' | 'uploading' | 'posting'>('');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const pick = async (file?: File) => {
    if (!file) return;
    setError('');
    setPreview(URL.createObjectURL(file));
    setBusy('uploading');
    try {
      setImage(await uploadFile(file));
    } catch (e: any) {
      setPreview(null);
      setError(e?.message || 'The upload failed.');
    } finally {
      setBusy('');
    }
  };

  const post = async () => {
    const t = text.trim();
    if (!image && !t) return;
    setBusy('posting');
    setError('');
    try {
      const isLink = !image && /^https?:\/\/\S+$/.test(t);
      await addToGallery(convo, {
        image: image ?? undefined,
        link: isLink ? t : undefined,
        text: isLink ? undefined : t || undefined,
      });
      onDone();
    } catch {
      setError('Your ship didn’t take that. It wasn’t added.');
      setBusy('');
    }
  };

  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Cancel" onClick={onDone}>
          <Icon name="close" size={22} />
        </button>
        <div className="bar-title">Add to {convo.title}</div>
        <button className="btn small" disabled={!!busy || (!image && !text.trim())} onClick={post}>
          {busy === 'posting' ? 'Adding…' : 'Add'}
        </button>
      </header>
      <div className="form">
        {preview ? (
          <div className="form-preview">
            <img src={preview} alt="" />
            {busy === 'uploading' && (
              <span className="attachment-busy">
                <span className="spinner" />
              </span>
            )}
            <button
              className="attachment-x"
              aria-label="Remove"
              onClick={() => {
                setPreview(null);
                setImage(null);
              }}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ) : (
          <button className="btn ghost wide" onClick={() => fileRef.current?.click()}>
            <Icon name="image" size={18} /> Choose a picture
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <textarea
          className="form-input"
          rows={image ? 3 : 6}
          placeholder={image ? 'Caption (optional)' : 'A link, or some text'}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {error && <p className="card-text small error">{error}</p>}
      </div>
    </div>
  );
}

/** Writes a note, or edits one of ours. */
function NoteForm({
  convo,
  edit,
  onDone,
}: {
  convo: Convo;
  edit?: Msg;
  onDone: (changed?: Partial<Msg>) => void;
}) {
  const [title, setTitle] = useState(edit?.title ?? '');
  const [body, setBody] = useState(edit ? noteText(edit) : '');
  const [cover, setCover] = useState(edit?.image ?? '');
  const [busy, setBusy] = useState<'' | 'uploading' | 'posting'>('');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const pick = async (file?: File) => {
    if (!file) return;
    setError('');
    setBusy('uploading');
    try {
      setCover((await uploadFile(file)).url);
    } catch (e: any) {
      setError(e?.message || 'The upload failed.');
    } finally {
      setBusy('');
    }
  };

  const publish = async () => {
    if (!title.trim() || !body.trim()) return;
    setBusy('posting');
    setError('');
    try {
      if (edit) {
        const fragments = await editMsg(convo, edit, body.trim(), {
          title: title.trim(),
          image: cover,
        });
        onDone({ title: title.trim(), image: cover || undefined, fragments, edited: true });
      } else {
        await addNote(convo, { title: title.trim(), body: body.trim(), cover });
        onDone();
      }
    } catch {
      setError(edit ? 'Your ship didn’t take the edit.' : 'Your ship didn’t take the note. It wasn’t published.');
      setBusy('');
    }
  };

  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Cancel" onClick={() => onDone()}>
          <Icon name="close" size={22} />
        </button>
        <div className="bar-title">{edit ? 'Edit note' : 'New note'}</div>
        <button
          className="btn small"
          disabled={!!busy || !title.trim() || !body.trim()}
          onClick={publish}
        >
          {busy === 'posting' ? (edit ? 'Saving…' : 'Publishing…') : edit ? 'Save' : 'Publish'}
        </button>
      </header>
      <div className="form">
        <input
          className="form-input title"
          placeholder="Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        {cover ? (
          <div className="form-preview">
            <img src={cover} alt="" />
            <button className="attachment-x" aria-label="Remove cover" onClick={() => setCover('')}>
              <Icon name="close" size={14} />
            </button>
          </div>
        ) : (
          <button className="btn ghost wide" disabled={!!busy} onClick={() => fileRef.current?.click()}>
            <Icon name="image" size={18} /> {busy === 'uploading' ? 'Uploading…' : 'Add a cover picture'}
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <textarea
          className="form-input body"
          placeholder="Write your note. A blank line starts a new paragraph."
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        {error && <p className="card-text small error">{error}</p>}
      </div>
    </div>
  );
}

/** A note's text to edit: a blank line between paragraphs, line breaks kept. */
function noteText(m: Msg) {
  const text = (fragments: Fragment[]) =>
    fragments
      .map((f) => {
        const [type, value] = Object.entries(f)[0] ?? [];
        if (type === 'break') return '\n';
        if (type === 'image') return '';
        return typeof value === 'string' ? value : '';
      })
      .join('');
  return (m.paragraphs ?? [m.fragments]).map(text).join('\n\n').trim();
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
