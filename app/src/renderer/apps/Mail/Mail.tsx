import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import styled, { css } from 'styled-components';

import { ContextMenuOption } from 'renderer/components/ContextMenu/ContextMenu';
import { useContextMenu } from 'renderer/components/ContextMenu/useContextMenu';

import { shortTime, useKeep } from '../Grubbery/grub';
import { grubberyTileImage } from '../Grubbery/tiles';
import {
  AppShell,
  Banner,
  Button,
  Divider,
  Empty,
  Glyph,
  GrubberyGate,
  Input,
  SearchField,
  Sheet,
  SheetBody,
  SheetFooter,
  SheetHeader,
  Sidebar,
  SidebarHeading,
  SidebarItem,
  Spacer,
  Spinner,
  Toolbar,
  ToolbarTitle,
  ToolButton,
  useShipName,
} from '../Grubbery/ui';
import * as api from './auspex';
import { Compose, ComposeIntent } from './Compose';
import { Reader } from './Reader';

type Box =
  | { kind: 'view'; view: Exclude<api.View, 'label'> }
  | { kind: 'label'; label: string }
  | { kind: 'drafts' };

const BOXES: {
  view: Exclude<api.View, 'label'>;
  title: string;
  icon: JSX.Element;
}[] = [
  { view: 'inbox', title: 'Inbox', icon: <Glyph.Inbox /> },
  { view: 'sent', title: 'Sent', icon: <Glyph.Sent /> },
  { view: 'archived', title: 'Archive', icon: <Glyph.Archive /> },
  { view: 'all', title: 'All Mail', icon: <Glyph.AllMail /> },
];

const boxTitle = (b: Box) =>
  b.kind === 'drafts'
    ? 'Drafts'
    : b.kind === 'label'
    ? b.label
    : BOXES.find((x) => x.view === b.view)!.title;

const sameBox = (a: Box, b: Box) =>
  a.kind === b.kind &&
  (a.kind !== 'view' || a.view === (b as any).view) &&
  (a.kind !== 'label' || a.label === (b as any).label);

const ListPane = styled.div`
  display: flex;
  flex-direction: column;
  width: 340px;
  flex-shrink: 0;
  min-height: 0;
  border-right: 1px solid rgba(var(--rlm-text-rgba), 0.07);
`;

const ListHeader = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 10px;
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.07);
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }
  .title {
    font-size: 17px;
    font-weight: 650;
  }
  .sub {
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.5);
  }
`;

const List = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 4px 6px;
  outline: none;
`;

const Row = styled.div<{ selected: boolean; unread: boolean }>`
  position: relative;
  display: flex;
  gap: 8px;
  padding: 9px 10px 10px 20px;
  border-radius: 8px;
  cursor: default;
  &:not(:last-child)::after {
    content: '';
    position: absolute;
    left: 20px;
    right: 10px;
    bottom: 0;
    height: 1px;
    background: rgba(var(--rlm-text-rgba), 0.06);
  }
  .dot {
    position: absolute;
    left: 7px;
    top: 15px;
    width: 8px;
    height: 8px;
    border-radius: 4px;
    background: rgba(var(--rlm-accent-rgba), 1);
  }
  .main {
    flex: 1;
    min-width: 0;
  }
  .line1 {
    display: flex;
    align-items: baseline;
    gap: 6px;
  }
  .from {
    flex: 1;
    font-size: 13.5px;
    font-weight: ${(p) => (p.unread ? 650 : 550)};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .count {
    font-size: 11px;
    padding: 0 5px;
    border-radius: 4px;
    background: rgba(var(--rlm-text-rgba), 0.08);
    color: rgba(var(--rlm-text-rgba), 0.6);
  }
  .time {
    flex-shrink: 0;
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.45);
  }
  .subject {
    margin-top: 1px;
    font-size: 13px;
    font-weight: ${(p) => (p.unread ? 550 : 400)};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .snippet {
    margin-top: 2px;
    font-size: 12.5px;
    line-height: 1.4;
    color: rgba(var(--rlm-text-rgba), 0.5);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .flag {
    display: inline-flex;
    vertical-align: -2px;
    margin-right: 4px;
    color: rgba(var(--rlm-intent-alert-rgba), 1);
  }
  ${(p) =>
    p.selected
      ? css`
          background: rgba(var(--rlm-accent-rgba), 1);
          color: #fff;
          .time,
          .snippet,
          .count {
            color: rgba(255, 255, 255, 0.8);
          }
          .count {
            background: rgba(255, 255, 255, 0.2);
          }
          .dot {
            background: #fff;
          }
          &::after {
            display: none;
          }
        `
      : css`
          &:hover {
            background: rgba(var(--rlm-text-rgba), 0.04);
          }
        `}
`;

const Popover = styled.div`
  position: absolute;
  z-index: 15;
  width: 220px;
  padding: 6px;
  border-radius: 10px;
  background: rgba(var(--rlm-window-rgba), 1);
  border: 1px solid rgba(var(--rlm-text-rgba), 0.1);
  box-shadow: var(--rlm-box-shadow-2);
  .opt {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 28px;
    padding: 0 8px;
    border-radius: 6px;
    font-size: 13px;
    cursor: pointer;
    &:hover {
      background: rgba(var(--rlm-text-rgba), 0.06);
    }
  }
  .check {
    width: 14px;
    color: rgba(var(--rlm-accent-rgba), 1);
  }
`;

type RowItem =
  | { kind: 'thread'; t: api.InboxEntry }
  | { kind: 'draft'; d: api.Draft };

const ThreadRowPresenter = ({
  item,
  selected,
  onClick,
  menu,
}: {
  item: RowItem;
  selected: boolean;
  onClick: () => void;
  menu: ContextMenuOption[];
}) => {
  const name = useShipName();
  const { getOptions, setOptions } = useContextMenu();
  const id = `mail-row-${item.kind === 'thread' ? item.t.id : item.d.id}`;
  useEffect(() => {
    if (getOptions(id) !== menu) setOptions(id, menu);
  }, [id, menu]);

  if (item.kind === 'draft') {
    const d = item.d;
    return (
      <Row id={id} selected={selected} unread={false} onClick={onClick}>
        <div className="main">
          <div className="line1">
            <span className="from">
              <span
                style={{
                  color: selected
                    ? '#fff'
                    : 'rgba(var(--rlm-intent-alert-rgba), 1)',
                }}
              >
                Draft
              </span>{' '}
              {d.to.length ? `to ${d.to.join(', ')}` : ''}
            </span>
            <span className="time">{shortTime(d.at)}</span>
          </div>
          <div className="subject">{d.subject || '(No Subject)'}</div>
          <div className="snippet">{d.body || ' '}</div>
        </div>
      </Row>
    );
  }
  const t = item.t;
  const me = (window as any).ship;
  // in Sent, show who it went to
  const others = t.participants.filter((p) => p !== me);
  const who =
    t.from === me && others.length
      ? `To: ${others.map(name).join(', ')}`
      : name(t.from);
  return (
    <Row id={id} selected={selected} unread={t.unread} onClick={onClick}>
      {t.unread && <span className="dot" />}
      <div className="main">
        <div className="line1">
          <span className="from">{who}</span>
          {t.count > 1 && <span className="count">{t.count}</span>}
          <span className="time">{shortTime(t.last)}</span>
        </div>
        <div className="subject">
          {t.forged && (
            <span
              className="flag"
              title="A message here has a forged signature"
            >
              <Glyph.Warning size={13} />
            </span>
          )}
          {t.subject || '(No Subject)'}
        </div>
        <div className="snippet">
          {t.snippet.replace(/\s+/g, ' ').trim() || ' '}
        </div>
      </div>
    </Row>
  );
};
const ThreadRow = observer(ThreadRowPresenter);

const MailPresenter = () => {
  const [box, setBox] = useState<Box>({ kind: 'view', view: 'inbox' });
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<api.Page | null>(null);
  const [inboxUnread, setInboxUnread] = useState(0);
  const [labels, setLabels] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<api.Draft[]>([]);
  const [limit, setLimit] = useState(100);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [thread, setThread] = useState<api.Thread | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [compose, setCompose] = useState<ComposeIntent | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [labelMenu, setLabelMenu] = useState<{ x: number; y: number } | null>(
    null
  );
  const [newLabel, setNewLabel] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef(box);
  boxRef.current = box;

  // search as you type, a beat after the last key
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const loadList = useCallback(async () => {
    const b = boxRef.current;
    try {
      const [inbox, ds] = await Promise.all([
        api.page('inbox', { limit: 1 }),
        api.drafts(),
      ]);
      setInboxUnread(inbox.unread);
      setLabels(inbox.labels);
      setDrafts(ds.sort((a, z) => z.at - a.at));
      if (b.kind !== 'drafts') {
        const pg = await api.page(b.kind === 'label' ? 'label' : b.view, {
          label: b.kind === 'label' ? b.label : undefined,
          q: query || undefined,
          limit,
        });
        if (sameBox(b, boxRef.current)) setPage(pg);
      }
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? 'Mail could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [query, limit]);

  const loadThread = useCallback(async (id: string | null, quiet = false) => {
    if (!id) {
      setThread(null);
      return;
    }
    if (!quiet) setThreadLoading(true);
    try {
      const t = await api.thread(id);
      setThread(t);
      setThreadError(null);
      const unread = t?.messages.filter((m) => !m.read).map((m) => m.id) ?? [];
      if (t && unread.length) {
        await api.markRead(t.id, unread);
        // reading moves no beacon: reflect it here
        setPage((p) =>
          p
            ? {
                ...p,
                unread: p.threads.some((x) => x.id === t.id && x.unread)
                  ? Math.max(0, p.unread - 1)
                  : p.unread,
                threads: p.threads.map((x) =>
                  x.id === t.id ? { ...x, unread: false } : x
                ),
              }
            : p
        );
        setInboxUnread((n) => Math.max(0, n - 1));
      }
    } catch (e: any) {
      setThreadError(e?.message ?? 'The conversation could not be loaded.');
    } finally {
      setThreadLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    loadList();
  }, [box, query, limit]);

  useEffect(() => {
    if (box.kind === 'drafts') return;
    loadThread(selected);
  }, [selected]);

  // mail arriving, leaving or changing anywhere moves Auspex's beacon
  useKeep(api.BEACON, () => {
    loadList();
    if (selected && box.kind !== 'drafts') loadThread(selected, true);
  });

  const items: RowItem[] = useMemo(() => {
    if (box.kind === 'drafts') {
      const needle = query.toLowerCase();
      return drafts
        .filter(
          (d) =>
            !needle ||
            `${d.subject} ${d.body} ${d.to.join(' ')}`
              .toLowerCase()
              .includes(needle)
        )
        .map((d) => ({ kind: 'draft', d }));
    }
    return (page?.threads ?? []).map((t) => ({ kind: 'thread', t }));
  }, [box, page, drafts, query]);

  const ids = items.map((i) => (i.kind === 'thread' ? i.t.id : i.d.id));
  const current = items.find(
    (i) => (i.kind === 'thread' ? i.t.id : i.d.id) === selected
  );
  const entry = current?.kind === 'thread' ? current.t : null;

  const choose = (b: Box) => {
    setBox(b);
    setSelected(null);
    setThread(null);
    setPage(null);
    setLimit(100);
  };

  const latest = (t: api.Thread | null) =>
    t ? [...t.messages].sort((a, b) => b.sent - a.sent)[0] : null;
  const subjectOf = (t: api.Thread) =>
    [...t.messages]
      .sort((a, b) => a.sent - b.sent)
      .find((m) => m.subject.trim())?.subject ?? '';

  const reply = (all: boolean) => {
    const m = latest(thread);
    if (!thread || !m) return;
    setCompose({
      kind: 'reply',
      message: m,
      all,
      subject: api.subjectFor('Re', subjectOf(thread)),
    });
  };
  const forward = () => {
    const m = latest(thread);
    if (!thread || !m) return;
    setCompose({
      kind: 'forward',
      message: m,
      subject: api.subjectFor('Fwd', subjectOf(thread)),
    });
  };

  const moveOn = (id: string) => {
    const i = ids.indexOf(id);
    const next = ids[i + 1] ?? ids[i - 1] ?? null;
    setSelected(next === id ? null : next);
  };

  const archive = async (id = selected) => {
    if (!id) return;
    const t = page?.threads.find((x) => x.id === id);
    const to = !(t?.archived ?? false);
    try {
      await api.setArchived(id, to);
      setNotice(to ? 'Moved to Archive.' : 'Moved to Inbox.');
      if (
        (box.kind === 'view' && box.view === 'inbox' && to) ||
        (box.kind === 'view' && box.view === 'archived' && !to)
      )
        moveOn(id);
      loadList();
    } catch (e: any) {
      setError(e?.message);
    }
  };

  const remove = async (id: string) => {
    setConfirmDelete(null);
    try {
      await api.deleteThread(id);
      moveOn(id);
      loadList();
    } catch (e: any) {
      setError(e?.message);
    }
  };

  const toggleUnread = async (id = selected) => {
    if (!id) return;
    const t = page?.threads.find((x) => x.id === id);
    if (!t) return;
    try {
      const full = id === thread?.id ? thread : await api.thread(id);
      if (!full) return;
      const msgIds = full.messages.map((m) => m.id);
      if (t.unread) await api.markRead(id, msgIds);
      else {
        // Mail marks the newest message unread
        const newest = latest(full);
        if (newest) await api.markUnread(id, [newest.id]);
      }
      loadList();
    } catch (e: any) {
      setError(e?.message);
    }
  };

  const toggleLabel = async (label: string, add: boolean) => {
    if (!selected) return;
    try {
      await api.setLabel(selected, label, add);
      loadList();
      loadThread(selected, true);
    } catch (e: any) {
      setError(e?.message);
    }
  };

  const menuFor = (item: RowItem): ContextMenuOption[] => {
    if (item.kind === 'draft') {
      return [
        {
          id: `${item.d.id}-open`,
          label: 'Open Draft',
          onClick: () => setCompose({ kind: 'draft', draft: item.d }),
        },
        {
          id: `${item.d.id}-del`,
          label: 'Delete Draft',
          icon: 'Trash',
          iconColor: '#ff6240',
          labelColor: '#ff6240',
          onClick: async () => {
            await api.deleteDraft(item.d.id);
            loadList();
          },
        },
      ];
    }
    const t = item.t;
    return [
      {
        id: `${t.id}-unread`,
        label: t.unread ? 'Mark as Read' : 'Mark as Unread',
        onClick: () => toggleUnread(t.id),
      },
      {
        id: `${t.id}-archive`,
        label: t.archived ? 'Move to Inbox' : 'Archive',
        onClick: () => archive(t.id),
      },
      {
        id: `${t.id}-delete`,
        label: 'Delete',
        icon: 'Trash',
        iconColor: '#ff6240',
        labelColor: '#ff6240',
        onClick: () => setConfirmDelete(t.id),
      },
    ];
  };
  // menus are kept per row; rebuild only when the rows do
  const menus = useMemo(
    () => new Map(items.map((i) => [i, menuFor(i)])),
    [items]
  );

  const onKey = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (compose || confirmDelete) return;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    const cmd = e.metaKey || e.ctrlKey;
    if (cmd && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      setCompose({ kind: 'new' });
    } else if (cmd && e.key.toLowerCase() === 'f' && !e.shiftKey) {
      e.preventDefault();
      searchRef.current?.focus();
    } else if (typing) {
      return;
    } else if (cmd && e.shiftKey && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      reply(true);
    } else if (cmd && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      reply(false);
    } else if (cmd && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      forward();
    } else if (cmd && e.shiftKey && e.key.toLowerCase() === 'u') {
      e.preventDefault();
      toggleUnread();
    } else if (e.ctrlKey && e.metaKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      archive();
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && entry) {
      e.preventDefault();
      setConfirmDelete(entry.id);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const i = selected ? ids.indexOf(selected) : -1;
      const n =
        e.key === 'ArrowDown'
          ? Math.min(ids.length - 1, i + 1)
          : Math.max(0, i - 1);
      if (ids[n]) {
        setSelected(ids[n]);
        document
          .getElementById(`mail-row-${ids[n]}`)
          ?.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'Enter' && current?.kind === 'draft') {
      setCompose({ kind: 'draft', draft: current.d });
    }
  };

  const total = box.kind === 'drafts' ? drafts.length : page?.total ?? 0;
  // Auspex counts unread across the inbox only; elsewhere, count what is listed
  const unreadHere =
    box.kind === 'drafts'
      ? 0
      : box.kind === 'view' && box.view === 'inbox' && !query
      ? page?.unread ?? 0
      : page?.threads.filter((t) => t.unread).length ?? 0;
  const inSent = box.kind === 'view' && box.view === 'sent';
  const canAct = !!entry && !!thread && box.kind !== 'drafts';

  return (
    <AppShell
      ref={shellRef}
      tabIndex={-1}
      onKeyDown={onKey}
      style={{ outline: 'none' }}
    >
      <Sidebar width={210}>
        <Toolbar style={{ border: 'none', padding: '0 2px', height: 40 }}>
          <Spacer />
          <ToolButton
            title="New Message (⌘N)"
            onClick={() => setCompose({ kind: 'new' })}
          >
            <Glyph.Compose size={17} />
          </ToolButton>
        </Toolbar>
        <SidebarHeading>Mailboxes</SidebarHeading>
        {BOXES.map((b) => (
          <SidebarItem
            key={b.view}
            icon={b.icon}
            label={b.title}
            count={b.view === 'inbox' ? inboxUnread : undefined}
            active={box.kind === 'view' && box.view === b.view}
            onClick={() => choose({ kind: 'view', view: b.view })}
          />
        ))}
        <SidebarItem
          icon={<Glyph.Draft />}
          label="Drafts"
          count={drafts.length || undefined}
          active={box.kind === 'drafts'}
          onClick={() => choose({ kind: 'drafts' })}
        />
        {labels.length > 0 && <SidebarHeading>Labels</SidebarHeading>}
        {labels.map((l) => (
          <SidebarItem
            key={l}
            icon={<Glyph.Tag />}
            label={l}
            active={box.kind === 'label' && box.label === l}
            onClick={() => choose({ kind: 'label', label: l })}
          />
        ))}
      </Sidebar>

      <ListPane>
        <ListHeader>
          <div className="head">
            <span className="title">{boxTitle(box)}</span>
            <span className="sub">
              {loading && !page && box.kind !== 'drafts'
                ? ''
                : unreadHere
                ? `${unreadHere} unread`
                : `${total} ${
                    box.kind === 'drafts'
                      ? total === 1
                        ? 'draft'
                        : 'drafts'
                      : total === 1
                      ? 'conversation'
                      : 'conversations'
                  }`}
            </span>
          </div>
          <SearchField
            value={q}
            onChange={setQ}
            inputRef={searchRef}
            placeholder={`Search ${boxTitle(box)}`}
          />
        </ListHeader>
        {error && (
          <Banner tone="error">
            <span>{error}</span>
            <button onClick={() => loadList()}>Retry</button>
          </Banner>
        )}
        <List>
          {loading && !items.length ? (
            <Empty title={<Spinner />} />
          ) : !items.length ? (
            <Empty
              title={
                query
                  ? 'No Results'
                  : box.kind === 'drafts'
                  ? 'No Drafts'
                  : 'No Mail'
              }
            >
              {query
                ? `Nothing in ${boxTitle(box)} matches “${query}”.`
                : box.kind === 'view' && box.view === 'inbox'
                ? 'Mail other ships send you arrives here, signed by the sender.'
                : null}
            </Empty>
          ) : (
            items.map((item) => {
              const id = item.kind === 'thread' ? item.t.id : item.d.id;
              return (
                <ThreadRow
                  key={id}
                  item={item}
                  selected={selected === id}
                  menu={menus.get(item) ?? []}
                  onClick={() => {
                    setSelected(id);
                    if (item.kind === 'draft')
                      setCompose({ kind: 'draft', draft: item.d });
                  }}
                />
              );
            })
          )}
          {page &&
            box.kind !== 'drafts' &&
            page.threads.length < page.total && (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'center',
                  padding: 12,
                }}
              >
                <Button onClick={() => setLimit((l) => l + 100)}>
                  Load More
                </Button>
              </div>
            )}
        </List>
      </ListPane>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          minWidth: 0,
        }}
      >
        <Toolbar>
          <ToolbarTitle>
            <span className="title">
              {entry ? entry.subject || '(No Subject)' : ''}
            </span>
          </ToolbarTitle>
          <Spacer />
          <ToolButton
            title={entry?.archived ? 'Move to Inbox' : 'Archive (⌃⌘A)'}
            disabled={!canAct}
            onClick={() => archive()}
          >
            {entry?.archived ? <Glyph.Inbox /> : <Glyph.Archive />}
          </ToolButton>
          <ToolButton
            title="Delete (⌫)"
            danger
            disabled={!canAct}
            onClick={() => entry && setConfirmDelete(entry.id)}
          >
            <Glyph.Trash />
          </ToolButton>
          <Divider />
          <ToolButton
            title="Reply (⌘R)"
            disabled={!canAct}
            onClick={() => reply(false)}
          >
            <Glyph.Reply />
          </ToolButton>
          <ToolButton
            title="Reply All (⇧⌘R)"
            disabled={!canAct}
            onClick={() => reply(true)}
          >
            <Glyph.ReplyAll />
          </ToolButton>
          <ToolButton
            title="Forward (⇧⌘F)"
            disabled={!canAct}
            onClick={forward}
          >
            <Glyph.Forward />
          </ToolButton>
          <Divider />
          <ToolButton
            title={
              entry?.unread ? 'Mark as Read (⇧⌘U)' : 'Mark as Unread (⇧⌘U)'
            }
            disabled={!canAct || inSent}
            onClick={() => toggleUnread()}
          >
            <Glyph.Envelope />
          </ToolButton>
          <ToolButton
            title="Labels"
            disabled={!canAct}
            onClick={(e) => {
              const r = (
                e.currentTarget as HTMLElement
              ).getBoundingClientRect();
              const s = shellRef.current!.getBoundingClientRect();
              setLabelMenu(
                labelMenu
                  ? null
                  : { x: r.right - s.left - 220, y: r.bottom - s.top + 4 }
              );
            }}
          >
            <Glyph.Tag />
          </ToolButton>
        </Toolbar>
        {notice && (
          <Banner>
            <span>{notice}</span>
            <button onClick={() => setNotice(null)}>OK</button>
          </Banner>
        )}
        {box.kind === 'drafts' ? (
          <Empty title={drafts.length ? 'Select a Draft' : 'No Drafts'}>
            {drafts.length ? 'Drafts open in a new message window.' : null}
          </Empty>
        ) : (
          <Reader
            thread={selected ? thread : null}
            loading={threadLoading}
            error={threadError}
          />
        )}
      </div>

      {labelMenu && thread && (
        <>
          <div
            style={{ position: 'absolute', inset: 0, zIndex: 14 }}
            onMouseDown={() => setLabelMenu(null)}
          />
          <Popover style={{ left: labelMenu.x, top: labelMenu.y }}>
            {labels.map((l) => {
              const on = thread.labels.includes(l);
              return (
                <div
                  key={l}
                  className="opt"
                  onClick={() => toggleLabel(l, !on)}
                >
                  <span className="check">{on ? '✓' : ''}</span>
                  {l}
                </div>
              );
            })}
            <form
              style={{ padding: labels.length ? '6px 2px 2px' : 2 }}
              onSubmit={(e) => {
                e.preventDefault();
                const l = newLabel.trim();
                if (!l) return;
                toggleLabel(l, true);
                setNewLabel('');
              }}
            >
              <Input
                autoFocus
                placeholder="New label"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
              />
            </form>
          </Popover>
        </>
      )}

      {compose && (
        <Compose
          intent={compose}
          onClose={() => {
            setCompose(null);
            loadList();
            shellRef.current?.focus();
          }}
          onDraftsChanged={() =>
            api
              .drafts()
              .then((d) => setDrafts(d.sort((a, z) => z.at - a.at)))
              .catch(() => {})
          }
          onSent={(to, refused) => {
            setCompose(null);
            if (refused.length) {
              const bad = new Set(refused.map((r) => r.ship));
              const went = to.filter((s) => !bad.has(s));
              const missed = refused
                .map((r) => `${r.ship} (${r.why})`)
                .join(', ');
              setNotice(
                went.length
                  ? `Sent to ${went.join(', ')}, but not to ${missed}.`
                  : `Not sent to ${missed}.`
              );
            } else {
              setNotice(`Sent to ${to.join(', ')}.`);
            }
            loadList();
            if (selected) loadThread(selected, true);
            shellRef.current?.focus();
          }}
        />
      )}

      {confirmDelete && (
        <Sheet width={380} onClose={() => setConfirmDelete(null)}>
          <SheetHeader>
            <span className="title">Delete this conversation?</span>
          </SheetHeader>
          <SheetBody>
            <span style={{ fontSize: 13, lineHeight: 1.5, opacity: 0.75 }}>
              It is removed from your ship for good. The other ships in it keep
              their copies.
            </span>
          </SheetBody>
          <SheetFooter>
            <Button onClick={() => setConfirmDelete(null)}>Cancel</Button>
            <Button danger autoFocus onClick={() => remove(confirmDelete)}>
              Delete
            </Button>
          </SheetFooter>
        </Sheet>
      )}
    </AppShell>
  );
};

const MailApp = observer(MailPresenter);

export const Mail = () => (
  <AppShell>
    <GrubberyGate
      app="auspex"
      appName="Mail"
      grubName="Auspex"
      image={grubberyTileImage('os-mail')}
    >
      <MailApp />
    </GrubberyGate>
  </AppShell>
);
