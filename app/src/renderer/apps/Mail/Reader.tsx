import { useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import { GrubberyIPC } from 'renderer/stores/ipc';

import { bytes, longTime, shortTime } from '../Grubbery/grub';
import {
  Banner,
  Empty,
  Glyph,
  ShipAvatar,
  Spinner,
  useShipName,
} from '../Grubbery/ui';
import {
  Attachment,
  fetchAttachment,
  Message,
  saveAttachment,
  Thread,
} from './auspex';

const Pane = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
`;

const Scroll = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 18px 22px 40px;
`;

const Subject = styled.h1`
  margin: 2px 0 14px;
  font-size: 21px;
  font-weight: 650;
  line-height: 1.25;
  letter-spacing: -0.01em;
  user-select: text;
`;

const Labels = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin: -6px 0 14px;
  span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 20px;
    padding: 0 7px;
    border-radius: 5px;
    font-size: 11.5px;
    background: rgba(var(--rlm-text-rgba), 0.07);
    color: rgba(var(--rlm-text-rgba), 0.7);
  }
`;

const Card = styled.div<{ open: boolean }>`
  margin-bottom: 10px;
  border-radius: 10px;
  border: 1px solid rgba(var(--rlm-text-rgba), 0.08);
  background: rgba(var(--rlm-card-rgba), ${(p) => (p.open ? 0.55 : 0.3)});
  overflow: hidden;
`;

const Head = styled.div<{ open: boolean }>`
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px ${(p) => (p.open ? 10 : 12)}px;
  cursor: pointer;
  .who {
    flex: 1;
    min-width: 0;
  }
  .from {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13.5px;
    font-weight: 600;
  }
  .patp {
    font-weight: 400;
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.5);
  }
  .to,
  .snippet {
    margin-top: 2px;
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.5);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .when {
    flex-shrink: 0;
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.5);
  }
`;

const Verdict = styled.span<{ tone: 'ok' | 'warn' | 'bad' }>`
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  font-weight: 500;
  color: ${(p) =>
    p.tone === 'ok'
      ? 'rgba(var(--rlm-intent-success-rgba), 1)'
      : p.tone === 'bad'
      ? 'rgba(var(--rlm-intent-alert-rgba), 1)'
      : 'rgba(var(--rlm-text-rgba), 0.5)'};
`;

const MessageBody = styled.div`
  padding: 2px 14px 16px 52px;
  font-size: 14px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
  cursor: text;
`;

const Files = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 0 14px 14px 52px;
`;

const FileTile = styled.button`
  all: unset;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 260px;
  height: 40px;
  padding: 0 12px 0 10px;
  border-radius: 8px;
  cursor: pointer;
  background: rgba(var(--rlm-text-rgba), 0.05);
  border: 1px solid rgba(var(--rlm-text-rgba), 0.07);
  &:hover {
    background: rgba(var(--rlm-text-rgba), 0.08);
  }
  .name {
    font-size: 12.5px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    font-size: 11px;
    color: rgba(var(--rlm-text-rgba), 0.5);
  }
`;

const verdictOf = (m: Message) =>
  m.verdict === 'verified' ? (
    <Verdict tone="ok" title="Signed by this ship's current key">
      <Glyph.Shield size={12} />
      Verified
    </Verdict>
  ) : m.verdict === 'forged' ? (
    <Verdict tone="bad" title="The signature does not match this ship">
      <Glyph.Warning size={12} />
      Forged
    </Verdict>
  ) : (
    <Verdict tone="warn" title="The sender's keys aren't known yet">
      Unverified
    </Verdict>
  );

const AttachmentTile = ({ a, from }: { a: Attachment; from: string }) => {
  const [state, setState] = useState<
    'idle' | 'busy' | 'fetching' | 'saved' | 'error'
  >('idle');
  const [file, setFile] = useState<string | null>(null);

  const open = async () => {
    if (state === 'busy' || state === 'fetching') return;
    if (state === 'saved' && file) {
      GrubberyIPC.reveal(file);
      return;
    }
    setState('busy');
    try {
      let got = await saveAttachment(a);
      if (!got) {
        // the bytes haven't come over yet: ask the ship for them, then look again
        setState('fetching');
        await fetchAttachment(a, from);
        for (let i = 0; i < 10 && !got; i += 1) {
          // eslint-disable-next-line no-await-in-loop
          await new Promise((r) => setTimeout(r, 2000));
          // eslint-disable-next-line no-await-in-loop
          got = await saveAttachment(a);
        }
      }
      if (!got) {
        setState('error');
        return;
      }
      setFile(got);
      setState('saved');
      GrubberyIPC.reveal(got);
    } catch {
      setState('error');
    }
  };

  return (
    <FileTile
      onClick={open}
      onDoubleClick={() => file && GrubberyIPC.openFile(file)}
      title={
        state === 'saved'
          ? 'Show in Finder (double-click to open)'
          : `Save ${a.name} to Downloads`
      }
    >
      {state === 'busy' || state === 'fetching' ? (
        <Spinner size={16} />
      ) : (
        <Glyph.Clip />
      )}
      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <span className="name">{a.name}</span>
        <span className="meta">
          {state === 'fetching'
            ? `Fetching from ${from}…`
            : state === 'error'
            ? 'Not available yet. Try again.'
            : state === 'saved'
            ? 'Saved to Downloads'
            : bytes(a.size)}
        </span>
      </span>
    </FileTile>
  );
};

const MessageCardPresenter = ({
  m,
  open,
  onToggle,
}: {
  m: Message;
  open: boolean;
  onToggle: () => void;
}) => {
  const name = useShipName();
  const display = name(m.from);
  return (
    <Card open={open}>
      <Head open={open} onClick={onToggle}>
        <ShipAvatar patp={m.from} size={28} />
        <div className="who">
          <div className="from">
            {display}
            {display !== m.from && <span className="patp">{m.from}</span>}
            {verdictOf(m)}
          </div>
          {open ? (
            <div className="to">To: {m.to.join(', ')}</div>
          ) : (
            <div className="snippet">
              {m.body.split('\n').find((l) => l.trim()) ?? ''}
            </div>
          )}
        </div>
        <div className="when" title={longTime(m.sent)}>
          {open ? longTime(m.sent) : shortTime(m.sent)}
        </div>
      </Head>
      {open && m.verdict === 'forged' && (
        <Banner
          tone="error"
          style={{ margin: '0 14px 10px 52px', borderRadius: 7 }}
        >
          <span>
            This message’s signature doesn’t match {m.from}. It may not be from
            them.
          </span>
        </Banner>
      )}
      {open && <MessageBody>{m.body || ' '}</MessageBody>}
      {open && m.attachments && m.attachments.length > 0 && (
        <Files>
          {m.attachments.map((a) => (
            <AttachmentTile key={a.hash} a={a} from={m.from} />
          ))}
        </Files>
      )}
    </Card>
  );
};
const MessageCard = observer(MessageCardPresenter);

export const Reader = ({
  thread,
  loading,
  error,
}: {
  thread: Thread | null;
  loading: boolean;
  error: string | null;
}) => {
  const messages = useMemo(
    () => (thread ? [...thread.messages].sort((a, b) => a.sent - b.sent) : []),
    [thread]
  );
  // Mail's conversation view: the latest message open, and any you
  // hadn't read; the rest folded to a line
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const seen = useRef<{ thread?: string; ids: Set<string> }>({
    ids: new Set(),
  });
  useEffect(() => {
    const fresh = seen.current.thread !== thread?.id;
    const s = new Set<string>();
    messages.forEach((m, i) => {
      if (i === messages.length - 1 || !m.read) s.add(m.id);
    });
    if (fresh) setOpened(s);
    else {
      // a message arriving in the open conversation opens; the rest stay as left
      const arrived = messages
        .filter((m) => !seen.current.ids.has(m.id))
        .map((m) => m.id);
      if (arrived.length) setOpened((o) => new Set([...o, ...arrived]));
    }
    seen.current = {
      thread: thread?.id,
      ids: new Set(messages.map((m) => m.id)),
    };
  }, [thread?.id, messages]);

  if (error)
    return <Empty title="Couldn’t open this conversation">{error}</Empty>;
  if (!thread) {
    return loading ? (
      <Empty title={<Spinner />} />
    ) : (
      <Empty title="No Message Selected" />
    );
  }

  const subject =
    messages.find((m) => m.subject.trim())?.subject.trim() || '(No Subject)';

  return (
    <Pane>
      <Scroll>
        <Subject>{subject}</Subject>
        {thread.labels.length > 0 && (
          <Labels>
            {thread.labels.map((l) => (
              <span key={l}>
                <Glyph.Tag size={11} />
                {l}
              </span>
            ))}
          </Labels>
        )}
        {thread.unreadable > 0 && (
          <Banner style={{ borderRadius: 8, marginBottom: 10 }}>
            <span>
              {thread.unreadable === 1
                ? 'One stored message'
                : `${thread.unreadable} stored messages`}{' '}
              in this conversation can’t be read by this version of Auspex.
            </span>
          </Banner>
        )}
        {messages.map((m) => (
          <MessageCard
            key={m.id}
            m={m}
            open={opened.has(m.id)}
            onToggle={() =>
              setOpened((s) => {
                const n = new Set(s);
                if (n.has(m.id)) n.delete(m.id);
                else n.add(m.id);
                return n;
              })
            }
          />
        ))}
      </Scroll>
    </Pane>
  );
};
