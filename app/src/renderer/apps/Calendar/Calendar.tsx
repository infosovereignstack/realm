import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';

import { grubberyTileImage } from '../Grubbery/tiles';
import {
  AppShell,
  Banner,
  Button,
  Empty,
  Glyph,
  GrubberyGate,
  Input,
  Sheet,
  SheetBody,
  SheetFooter,
  SheetHeader,
  Sidebar,
  SidebarHeading,
  Spacer,
  Spinner,
  Toolbar,
  ToolButton,
} from '../Grubbery/ui';
import * as api from './cal';
import { DeleteSheet, EditTarget, EventPopover, EventSheet } from './Editor';
import {
  addDays,
  MiniMonth,
  MonthView,
  Placed,
  sameDay,
  startOfDay,
  startOfWeek,
  TimeGrid,
} from './Views';

type Mode = 'day' | 'week' | 'month';

const HIDDEN_KEY = 'realm.calendar.hidden';

const Segmented = styled.div`
  display: flex;
  padding: 2px;
  border-radius: 8px;
  background: rgba(var(--rlm-text-rgba), 0.06);
  button {
    all: unset;
    height: 24px;
    padding: 0 14px;
    border-radius: 6px;
    font-size: 12.5px;
    cursor: pointer;
    color: rgba(var(--rlm-text-rgba), 0.7);
  }
  button.on {
    background: rgba(var(--rlm-window-rgba), 1);
    color: rgba(var(--rlm-text-rgba), 1);
    font-weight: 550;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
  }
`;

const Heading = styled.div`
  padding: 0 8px;
  font-size: 20px;
  font-weight: 650;
  letter-spacing: -0.01em;
  white-space: nowrap;
  .y {
    font-weight: 400;
    color: rgba(var(--rlm-text-rgba), 0.55);
  }
`;

const CalRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 13px;
  &:hover {
    background: rgba(var(--rlm-text-rgba), 0.04);
  }
  &:hover .edit {
    opacity: 0.6;
  }
  .box {
    width: 14px;
    height: 14px;
    border-radius: 4px;
    border: 2px solid;
    box-sizing: border-box;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    font-size: 10px;
  }
  .name {
    flex: 1;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .edit {
    opacity: 0;
    cursor: pointer;
    font-size: 12px;
  }
`;

const Swatches = styled.div`
  display: flex;
  gap: 8px;
  span {
    width: 22px;
    height: 22px;
    border-radius: 11px;
    cursor: pointer;
    box-sizing: border-box;
  }
  span.on {
    box-shadow: 0 0 0 2px rgba(var(--rlm-window-rgba), 1),
      0 0 0 4px rgba(var(--rlm-text-rgba), 0.5);
  }
`;

const rangeFor = (mode: Mode, d: Date) => {
  if (mode === 'day')
    return { from: startOfDay(d), to: addDays(startOfDay(d), 1) };
  if (mode === 'week') {
    const s = startOfWeek(d);
    return { from: s, to: addDays(s, 7) };
  }
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const s = startOfWeek(first);
  return { from: s, to: addDays(s, 42) };
};

const CalendarApp = () => {
  const [mode, setMode] = useState<Mode>(
    () => (localStorage.getItem('realm.calendar.mode') as Mode) || 'week'
  );
  const [date, setDate] = useState(new Date());
  const [cals, setCals] = useState<api.Cal[]>([]);
  const [rows, setRows] = useState<api.Row[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(
    () => new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]'))
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditTarget | null>(null);
  const [pop, setPop] = useState<{ p: Placed; x: number; y: number } | null>(
    null
  );
  const [del, setDel] = useState<api.Row | null>(null);
  const [calSheet, setCalSheet] = useState<{ cal?: api.Cal } | null>(null);
  const shell = useRef<HTMLDivElement>(null);

  useEffect(() => localStorage.setItem('realm.calendar.mode', mode), [mode]);
  useEffect(
    () => localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden])),
    [hidden]
  );

  const range = useMemo(
    () => rangeFor(mode, date),
    [mode, date.toDateString()]
  );

  const load = useCallback(async () => {
    try {
      const [cs, rs] = await Promise.all([
        api.calendars(),
        // a little either side, so a long event reaching in still shows
        api.window_(range.from.getTime() - 864e5, range.to.getTime() + 864e5),
      ]);
      setCals(cs);
      setRows(rs);
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? 'Calendar could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [range.from.getTime(), range.to.getTime()]);

  // the ship shows times in its configured zone; with none set, use this computer's
  useEffect(() => {
    api
      .config()
      .then((c) => {
        if (!c.zone) api.setZone(api.localZone()).catch(() => {});
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // changes made elsewhere (the web calendar, a shared calendar) show up soon
  useEffect(() => {
    const t = setInterval(load, 60000);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  // a poke is taken before it's applied: look again a moment after
  const settle = () => {
    load();
    setTimeout(load, 500);
    setTimeout(load, 1500);
  };

  const calById = useMemo(() => new Map(cals.map((c) => [c.id, c])), [cals]);
  const placed: Placed[] = useMemo(
    () =>
      rows
        .filter((r) => !hidden.has(r.cal))
        .map((r) => ({
          row: r,
          color: api.colorOf(r.meta.color || calById.get(r.cal)?.color),
          name: r.meta.name || 'Untitled',
        })),
    [rows, hidden, calById]
  );

  const marked = useMemo(() => {
    const s = new Set<string>();
    placed.forEach((p) => s.add(api.rowSpan(p.row).start.toDateString()));
    return s;
  }, [placed]);

  const step = (n: number) => {
    if (mode === 'day') setDate(addDays(date, n));
    else if (mode === 'week') setDate(addDays(date, 7 * n));
    else
      setDate(
        new Date(
          date.getFullYear(),
          date.getMonth() + n,
          Math.min(date.getDate(), 28)
        )
      );
  };

  const openEvent = (p: Placed, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const s = shell.current!.getBoundingClientRect();
    let x = r.right - s.left + 8;
    if (x + 300 > s.width) x = Math.max(8, r.left - s.left - 308);
    const y = Math.min(Math.max(8, r.top - s.top), s.height - 260);
    setPop({ p, x, y });
  };

  const newAt = (start: Date, end: Date, allDay: boolean) => {
    setPop(null);
    setEdit({ kind: 'new', start, end, allDay });
  };

  const newNow = () => {
    const base =
      mode === 'month' ? date : sameDay(date, new Date()) ? new Date() : date;
    const s = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate(),
      sameDay(base, new Date()) ? base.getHours() + 1 : 9
    );
    newAt(s, new Date(s.getTime() + 36e5), false);
  };

  const writableDefault =
    cals.find((c) => !c.readonly && !hidden.has(c.id))?.id ?? 'default';

  const onKey = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (
      edit ||
      del ||
      calSheet ||
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT'
    )
      return;
    const cmd = e.metaKey || e.ctrlKey;
    if (cmd && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      newNow();
    } else if (cmd && e.key.toLowerCase() === 't') {
      e.preventDefault();
      setDate(new Date());
    } else if (cmd && e.key === '1') setMode('day');
    else if (cmd && e.key === '2') setMode('week');
    else if (cmd && e.key === '3') setMode('month');
    else if (e.key === 'ArrowLeft' && !pop) step(-1);
    else if (e.key === 'ArrowRight' && !pop) step(1);
  };

  const title =
    mode === 'day'
      ? {
          a: date.toLocaleDateString([], { month: 'long', day: 'numeric' }),
          b: `${date.getFullYear()}`,
        }
      : {
          a: date.toLocaleDateString([], { month: 'long' }),
          b: `${date.getFullYear()}`,
        };

  const days =
    mode === 'day'
      ? [startOfDay(date)]
      : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(date), i));

  return (
    <AppShell
      ref={shell}
      tabIndex={-1}
      onKeyDown={onKey}
      style={{ outline: 'none' }}
    >
      <Sidebar width={224}>
        <Toolbar style={{ border: 'none', padding: '0 2px', height: 40 }}>
          <Spacer />
          <ToolButton title="New Event (⌘N)" onClick={newNow}>
            <Glyph.Plus size={17} />
          </ToolButton>
        </Toolbar>
        <MiniMonth selected={date} marked={marked} onPick={(d) => setDate(d)} />
        <SidebarHeading>
          <span>Calendars</span>
          <ToolButton title="New Calendar" onClick={() => setCalSheet({})}>
            <Glyph.Plus size={13} />
          </ToolButton>
        </SidebarHeading>
        {cals.map((c) => {
          const color = api.colorOf(c.color);
          const on = !hidden.has(c.id);
          return (
            <CalRow key={c.id}>
              <span
                className="box"
                style={{
                  borderColor: color,
                  background: on ? color : 'transparent',
                }}
                onClick={() =>
                  setHidden((h) => {
                    const n = new Set(h);
                    if (n.has(c.id)) n.delete(c.id);
                    else n.add(c.id);
                    return n;
                  })
                }
              >
                {on ? '✓' : ''}
              </span>
              <span className="name">{c.name}</span>
              {!c.readonly && (
                <span
                  className="edit"
                  title="Edit calendar"
                  onClick={() => setCalSheet({ cal: c })}
                >
                  •••
                </span>
              )}
            </CalRow>
          );
        })}
      </Sidebar>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          minWidth: 0,
        }}
      >
        <Toolbar style={{ height: 52 }}>
          <Heading>
            {title.a} <span className="y">{title.b}</span>
          </Heading>
          <Spacer />
          <Segmented>
            {(['day', 'week', 'month'] as Mode[]).map((m) => (
              <button
                key={m}
                className={mode === m ? 'on' : ''}
                onClick={() => setMode(m)}
              >
                {m[0].toUpperCase() + m.slice(1)}
              </button>
            ))}
          </Segmented>
          <Spacer />
          <ToolButton title="Previous" onClick={() => step(-1)}>
            <Glyph.ChevronLeft />
          </ToolButton>
          <Button
            style={{ height: 26, padding: '0 10px' }}
            onClick={() => setDate(new Date())}
          >
            Today
          </Button>
          <ToolButton title="Next" onClick={() => step(1)}>
            <Glyph.ChevronRight />
          </ToolButton>
        </Toolbar>
        {error && (
          <Banner tone="error">
            <span>{error}</span>
            <button onClick={load}>Retry</button>
          </Banner>
        )}
        {loading && !rows.length && !error ? (
          <Empty title={<Spinner />} />
        ) : mode === 'month' ? (
          <MonthView
            month={date}
            events={placed}
            selected={date}
            onSelectDay={(d) => setDate(d)}
            onOpenDay={(d) => {
              setDate(d);
              setMode('day');
            }}
            onNew={(d) =>
              newAt(
                new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9),
                new Date(d.getFullYear(), d.getMonth(), d.getDate(), 10),
                false
              )
            }
            onEvent={openEvent}
          />
        ) : (
          <TimeGrid
            days={days}
            events={placed}
            focus={pop ? `${pop.p.row.id}-${pop.p.row.idx}` : null}
            onNew={newAt}
            onEvent={openEvent}
            onOpenDay={(d) => {
              setDate(d);
              setMode('day');
            }}
          />
        )}
      </div>

      {pop && (
        <EventPopover
          row={pop.p.row}
          cal={calById.get(pop.p.row.cal)}
          at={{ x: pop.x, y: pop.y }}
          onClose={() => setPop(null)}
          onEdit={() => {
            setEdit({ kind: 'edit', row: pop.p.row });
            setPop(null);
          }}
          onDelete={() => {
            setDel(pop.p.row);
            setPop(null);
          }}
        />
      )}

      {edit && (
        <EventSheet
          target={edit}
          cals={cals}
          defaultCal={writableDefault}
          onClose={() => {
            setEdit(null);
            shell.current?.focus();
          }}
          onSave={async (d) => {
            if (edit.kind === 'new') await api.addEvent(d);
            else await api.editEvent(edit.row.id, edit.row.cal, d);
            setEdit(null);
            settle();
            shell.current?.focus();
          }}
          onDelete={
            edit.kind === 'edit'
              ? () => {
                  setDel(edit.row);
                  setEdit(null);
                }
              : undefined
          }
        />
      )}

      {del && (
        <DeleteSheet
          row={del}
          onClose={() => setDel(null)}
          onOne={async () => {
            const r = del;
            setDel(null);
            try {
              await api.skipOccurrence(r.id, r.cal, r.l);
              setRows((rs) =>
                rs.filter((x) => !(x.id === r.id && x.idx === r.idx))
              );
              settle();
            } catch (e: any) {
              setError(e?.message);
            }
          }}
          onAll={async () => {
            const r = del;
            setDel(null);
            try {
              await api.deleteEvent(r.id, r.cal);
              setRows((rs) => rs.filter((x) => x.id !== r.id));
              settle();
            } catch (e: any) {
              setError(e?.message);
            }
          }}
        />
      )}

      {calSheet && (
        <CalendarSheet
          cal={calSheet.cal}
          taken={new Set(cals.map((c) => c.id))}
          onClose={() => setCalSheet(null)}
          onDone={() => {
            setCalSheet(null);
            settle();
          }}
        />
      )}
    </AppShell>
  );
};

const CalendarSheet = ({
  cal,
  taken,
  onClose,
  onDone,
}: {
  cal?: api.Cal;
  taken: Set<string>;
  onClose: () => void;
  onDone: () => void;
}) => {
  const [name, setName] = useState(cal?.name ?? '');
  const [color, setColor] = useState(cal?.color ?? api.PALETTE[4]);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!name.trim()) return;
    try {
      if (cal) await api.editCalendar(cal.id, name.trim(), color);
      else {
        const base =
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || `cal-${Date.now()}`;
        let id = base;
        for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
        await api.addCalendar(id, name.trim(), color);
      }
      onDone();
    } catch (e: any) {
      setError(e?.message);
    }
  };

  return (
    <Sheet width={380} onClose={onClose}>
      <SheetHeader>
        <span className="title">{cal ? 'Edit Calendar' : 'New Calendar'}</span>
      </SheetHeader>
      {error && (
        <Banner tone="error">
          <span>{error}</span>
        </Banner>
      )}
      <SheetBody>
        <Input
          autoFocus
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
        />
        <Swatches>
          {api.PALETTE.map((c) => (
            <span
              key={c}
              className={c === color ? 'on' : ''}
              style={{ background: c }}
              onClick={() => setColor(c)}
            />
          ))}
        </Swatches>
        {confirm && cal && (
          <Banner tone="error" style={{ borderRadius: 7 }}>
            <span>
              Delete “{cal.name}” and its {cal.count}{' '}
              {cal.count === 1 ? 'event' : 'events'}?
            </span>
            <button
              onClick={async () => {
                try {
                  await api.deleteCalendar(cal.id);
                  onDone();
                } catch (e: any) {
                  setError(e?.message);
                }
              }}
            >
              Delete
            </button>
          </Banner>
        )}
      </SheetBody>
      <SheetFooter>
        {cal && cal.id !== 'default' && (
          <Button danger onClick={() => setConfirm(true)}>
            Delete
          </Button>
        )}
        <Spacer />
        <Button onClick={onClose}>Cancel</Button>
        <Button primary disabled={!name.trim()} onClick={save}>
          {cal ? 'Save' : 'Add'}
        </Button>
      </SheetFooter>
    </Sheet>
  );
};

export const Calendar = () => (
  <AppShell>
    <GrubberyGate
      app="calendar"
      appName="Calendar"
      grubName="Calendar"
      image={grubberyTileImage('os-calendar')}
    >
      <CalendarApp />
    </GrubberyGate>
  </AppShell>
);
