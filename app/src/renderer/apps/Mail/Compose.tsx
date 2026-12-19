import { useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import { useShipStore } from 'renderer/stores/ship.store';

import { bytes, isShip, normalizeShip } from '../Grubbery/grub';
import {
  Banner,
  Button,
  Glyph,
  Sheet,
  SheetHeader,
  ShipAvatar,
  Spacer,
  ToolButton,
} from '../Grubbery/ui';
import {
  AttachRef,
  deleteDraft,
  Draft,
  MAX_ATTACH,
  MAX_BLOB,
  Message,
  newDraftId,
  Refusal,
  saveDraft,
  send,
  uploadBlob,
} from './auspex';

/** What opened the composer. */
export type ComposeIntent =
  | { kind: 'new'; to?: string[] }
  | { kind: 'reply'; message: Message; all: boolean; subject: string }
  | { kind: 'forward'; message: Message; subject: string }
  | { kind: 'draft'; draft: Draft };

const Fields = styled.div`
  display: flex;
  flex-direction: column;
  padding: 0 16px;
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.07);
`;

const FieldRow = styled.div`
  position: relative;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  min-height: 38px;
  padding: 4px 0;
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.06);
  &:last-child {
    border-bottom: none;
  }
  .label {
    width: 58px;
    font-size: 13px;
    color: rgba(var(--rlm-text-rgba), 0.5);
  }
  input {
    all: unset;
    flex: 1;
    min-width: 120px;
    height: 26px;
    font-size: 13px;
    user-select: text;
  }
`;

const Chip = styled.span<{ bad?: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 4px 0 3px;
  border-radius: 6px;
  font-size: 12.5px;
  background: ${(p) =>
    p.bad
      ? 'rgba(var(--rlm-intent-alert-rgba), 0.12)'
      : 'rgba(var(--rlm-accent-rgba), 0.12)'};
  color: ${(p) =>
    p.bad ? 'rgba(var(--rlm-intent-alert-rgba), 1)' : 'inherit'};
  button {
    all: unset;
    cursor: pointer;
    padding: 0 3px;
    opacity: 0.5;
    &:hover {
      opacity: 1;
    }
  }
`;

const Suggestions = styled.div`
  position: absolute;
  top: 100%;
  left: 58px;
  z-index: 5;
  min-width: 260px;
  padding: 4px;
  border-radius: 9px;
  background: rgba(var(--rlm-window-rgba), 1);
  border: 1px solid rgba(var(--rlm-text-rgba), 0.1);
  box-shadow: var(--rlm-box-shadow-2);
`;

const Suggestion = styled.div<{ active: boolean }>`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  font-size: 13px;
  cursor: pointer;
  background: ${(p) => (p.active ? 'rgba(var(--rlm-accent-rgba), 1)' : 'none')};
  color: ${(p) => (p.active ? '#fff' : 'inherit')};
  .nick {
    opacity: 0.7;
    font-size: 12px;
  }
`;

const Body = styled.textarea`
  all: unset;
  box-sizing: border-box;
  flex: 1;
  min-height: 260px;
  padding: 14px 16px;
  font-size: 14px;
  line-height: 1.55;
  white-space: pre-wrap;
  user-select: text;
  overflow-y: auto;
`;

const Context = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  font-size: 12px;
  color: rgba(var(--rlm-text-rgba), 0.55);
  background: rgba(var(--rlm-text-rgba), 0.03);
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.06);
`;

const Files = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 16px 10px;
`;

const FileChip = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 6px 0 9px;
  border-radius: 7px;
  font-size: 12px;
  background: rgba(var(--rlm-text-rgba), 0.06);
  .size {
    opacity: 0.5;
  }
  button {
    all: unset;
    cursor: pointer;
    opacity: 0.5;
    padding: 0 3px;
    &:hover {
      opacity: 1;
    }
  }
`;

const Foot = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px 10px 16px;
  border-top: 1px solid rgba(var(--rlm-text-rgba), 0.07);
  .status {
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.45);
  }
`;

const ComposePresenter = ({
  intent,
  onClose,
  onSent,
  onDraftsChanged,
}: {
  intent: ComposeIntent;
  onClose: () => void;
  onSent: (to: string[], refused: Refusal[]) => void;
  onDraftsChanged: () => void;
}) => {
  const { friends } = useShipStore();
  const me = (window as any).ship as string;

  const initial = useMemo(() => {
    switch (intent.kind) {
      case 'new':
        return { to: intent.to ?? [], subject: '', body: '', prev: null };
      case 'reply': {
        const m = intent.message;
        const to = intent.all
          ? [m.from, ...m.to].filter(
              (s, i, a) => s !== me && a.indexOf(s) === i
            )
          : [m.from === me ? m.to[0] : m.from].filter(Boolean);
        return { to, subject: intent.subject, body: '', prev: m.id };
      }
      case 'forward':
        // never seeded from the thread: a forward goes to someone new
        return {
          to: [],
          subject: intent.subject,
          body: '',
          prev: intent.message.id,
        };
      case 'draft':
        return {
          to: intent.draft.to,
          subject: intent.draft.subject,
          body: intent.draft.body,
          prev: intent.draft.prev,
        };
    }
  }, [intent]);

  const [to, setTo] = useState<string[]>(initial.to);
  const [entry, setEntry] = useState('');
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState(0);

  const draftId = useRef(
    intent.kind === 'draft' ? intent.draft.id : newDraftId()
  );
  const written = useRef(intent.kind === 'draft');
  const dirty = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (intent.kind === 'new' && !initial.to.length) toInput.current?.focus();
    else if (intent.kind === 'forward') toInput.current?.focus();
    else bodyRef.current?.focus();
  }, []);

  const suggestions = useMemo(() => {
    const q = entry.trim().replace(/^~/, '').toLowerCase();
    if (!q) return [];
    return friends.all
      .filter(
        (f: any) =>
          !to.includes(f.patp) &&
          (f.patp.slice(1).startsWith(q) ||
            (f.nickname ?? '').toLowerCase().includes(q))
      )
      .slice(0, 6)
      .map((f: any) => ({
        patp: f.patp as string,
        nickname: f.nickname as string,
      }));
  }, [entry, friends.all, to]);

  const commit = (raw = entry) => {
    const parts = raw
      .split(/[\s,;]+/)
      .map(normalizeShip)
      .filter(Boolean);
    if (!parts.length) return;
    setTo((t) => [...t, ...parts.filter((p) => !t.includes(p))]);
    setEntry('');
    dirty.current = true;
  };

  const all = useMemo(() => {
    const pending = normalizeShip(entry);
    return pending && !to.includes(pending) ? [...to, pending] : to;
  }, [to, entry]);
  const bad = all.filter((s) => !isShip(s));

  // keep a draft as you write, as Mail does
  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(async () => {
      if (!all.length && !subject.trim() && !body.trim()) return;
      try {
        await saveDraft({
          id: draftId.current,
          to: all.filter(isShip),
          subject,
          body,
          prev: initial.prev,
        });
        written.current = true;
        setStatus('Draft saved');
        onDraftsChanged();
      } catch {
        setStatus('Draft not saved');
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [all, subject, body]);

  const touch = () => {
    dirty.current = true;
    setStatus('');
  };

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (f.size > MAX_BLOB) {
        setError(`${f.name} is over 16 MB, the most a ship will carry.`);
        continue;
      }
      if (next.length >= MAX_ATTACH) {
        setError(`A message carries at most ${MAX_ATTACH} files.`);
        break;
      }
      next.push(f);
    }
    setFiles(next);
  };

  const doSend = async () => {
    setError(null);
    const list = all;
    if (!list.length) {
      setError('Add at least one ship to send to.');
      return;
    }
    if (bad.length) {
      setError(
        `${bad.join(', ')} ${bad.length === 1 ? 'is' : 'are'} not a ship name.`
      );
      return;
    }
    if (!subject.trim() && !body.trim() && intent.kind !== 'forward') {
      setError('Write something first.');
      return;
    }
    setBusy(true);
    try {
      const refs: AttachRef[] = [];
      for (let i = 0; i < files.length; i += 1) {
        setStatus(`Uploading ${i + 1} of ${files.length}…`);
        // one at a time: one ship, and "2 of 5" should be true
        // eslint-disable-next-line no-await-in-loop
        refs.push(await uploadBlob(files[i]));
      }
      setStatus('Sending…');
      const refused = await send(list, subject, body, initial.prev, refs);
      if (written.current) {
        try {
          await deleteDraft(draftId.current);
        } catch {
          /* the send went; a stale draft is the lesser problem */
        }
        onDraftsChanged();
      }
      onSent(list, refused);
    } catch (e: any) {
      setStatus('');
      setError(
        `${
          e?.message ?? 'The message could not be sent.'
        } Nothing was sent; everything is still here.`
      );
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    if (written.current) {
      try {
        await deleteDraft(draftId.current);
      } catch {
        /* nothing to do */
      }
      onDraftsChanged();
    }
    onClose();
  };

  const title =
    intent.kind === 'reply'
      ? intent.all
        ? 'Reply All'
        : 'Reply'
      : intent.kind === 'forward'
      ? 'Forward'
      : subject.trim() || 'New Message';

  return (
    <Sheet width={680} onClose={onClose}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          flex: 1,
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            if (!busy) doSend();
          }
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          addFiles(e.dataTransfer.files);
        }}
      >
        <SheetHeader>
          <span className="title">{title}</span>
          <ToolButton title="Close (keeps the draft)" onClick={onClose}>
            <span style={{ fontSize: 18, lineHeight: 1 }}>×</span>
          </ToolButton>
        </SheetHeader>
        {error && (
          <Banner tone="error">
            <span>{error}</span>
            <button onClick={() => setError(null)}>Dismiss</button>
          </Banner>
        )}
        {(intent.kind === 'reply' || intent.kind === 'forward') && (
          <Context>
            {intent.kind === 'reply' ? (
              <Glyph.Reply size={14} />
            ) : (
              <Glyph.Forward size={14} />
            )}
            <span>
              {intent.kind === 'reply' ? 'Replying to ' : 'Forwarding '}
              {intent.message.from}’s message, signed and carried with the
              conversation before it.
            </span>
          </Context>
        )}
        <Fields>
          <FieldRow onClick={() => toInput.current?.focus()}>
            <span className="label">To:</span>
            {to.map((s) => (
              <Chip key={s} bad={!isShip(s)}>
                {isShip(s) && <ShipAvatar patp={s} size={18} />}
                {s}
                <button
                  aria-label={`Remove ${s}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setTo((t) => t.filter((x) => x !== s));
                    touch();
                  }}
                >
                  ×
                </button>
              </Chip>
            ))}
            <input
              ref={toInput}
              value={entry}
              placeholder={to.length ? '' : '~sampel-palnet'}
              onChange={(e) => {
                const v = e.target.value;
                if (/[\s,;]$/.test(v)) commit(v);
                else setEntry(v);
                setPick(0);
                touch();
              }}
              onPaste={(e) => {
                const v = e.clipboardData.getData('text');
                if (/[\s,;]/.test(v.trim())) {
                  e.preventDefault();
                  commit(entry + v);
                }
              }}
              onKeyDown={(e) => {
                if (
                  suggestions.length &&
                  (e.key === 'ArrowDown' || e.key === 'ArrowUp')
                ) {
                  e.preventDefault();
                  setPick(
                    (p) =>
                      (p +
                        (e.key === 'ArrowDown' ? 1 : -1) +
                        suggestions.length) %
                      suggestions.length
                  );
                } else if (e.key === 'Enter' || e.key === 'Tab') {
                  if (suggestions.length) {
                    e.preventDefault();
                    commit(suggestions[pick].patp);
                  } else if (entry.trim()) {
                    e.preventDefault();
                    commit();
                  }
                } else if (e.key === 'Backspace' && !entry && to.length) {
                  setTo((t) => t.slice(0, -1));
                }
              }}
              onBlur={() => setTimeout(() => commit(), 120)}
            />
            {suggestions.length > 0 && (
              <Suggestions>
                {suggestions.map((s, i) => (
                  <Suggestion
                    key={s.patp}
                    active={i === pick}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      commit(s.patp);
                    }}
                  >
                    <ShipAvatar patp={s.patp} size={20} />
                    <span>{s.patp}</span>
                    {s.nickname && <span className="nick">{s.nickname}</span>}
                  </Suggestion>
                ))}
              </Suggestions>
            )}
          </FieldRow>
          <FieldRow>
            <span className="label">Subject:</span>
            <input
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                touch();
              }}
            />
          </FieldRow>
        </Fields>
        <Body
          ref={bodyRef}
          value={body}
          placeholder={intent.kind === 'forward' ? 'Add a note (optional)' : ''}
          onChange={(e) => {
            setBody(e.target.value);
            touch();
          }}
        />
        {files.length > 0 && (
          <Files>
            {files.map((f, i) => (
              <FileChip key={`${f.name}-${i}`}>
                <Glyph.Clip size={13} />
                <span>{f.name}</span>
                <span className="size">{bytes(f.size)}</span>
                <button
                  aria-label={`Remove ${f.name}`}
                  onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </FileChip>
            ))}
          </Files>
        )}
        <Foot>
          <ToolButton
            title="Attach files"
            onClick={() => fileInput.current?.click()}
          >
            <Glyph.Clip />
          </ToolButton>
          <ToolButton title="Delete draft" danger onClick={discard}>
            <Glyph.Trash />
          </ToolButton>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <span className="status">{status}</span>
          <Spacer />
          <Button primary disabled={busy} onClick={doSend} title="Send (⌘↩)">
            <Glyph.Sent size={14} />
            Send
          </Button>
        </Foot>
      </div>
    </Sheet>
  );
};

export const Compose = observer(ComposePresenter);
