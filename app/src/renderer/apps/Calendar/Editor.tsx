import { useEffect, useState } from 'react';
import styled from 'styled-components';

import {
  Banner,
  Button,
  FieldLabel,
  Glyph,
  Input,
  Select,
  Sheet,
  SheetBody,
  SheetFooter,
  SheetHeader,
  Spacer,
  Spinner,
  TextArea,
} from '../Grubbery/ui';
import {
  Cal,
  colorOf,
  detail,
  Draft,
  instantOf,
  Repeat,
  repeatOf,
  Row,
} from './cal';

const pad = (n: number) => String(n).padStart(2, '0');
const dateValue = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeValue = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const withDate = (d: Date, v: string) => {
  const [y, m, day] = v.split('-').map(Number);
  if (!y || !m || !day) return d;
  return new Date(y, m - 1, day, d.getHours(), d.getMinutes());
};
const withTime = (d: Date, v: string) => {
  const [h, m] = v.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return d;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m);
};

const Two = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
`;

const When = styled.div`
  display: grid;
  grid-template-columns: 52px 1fr 110px;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: rgba(var(--rlm-text-rgba), 0.6);
`;

const Check = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  cursor: pointer;
  input {
    accent-color: rgba(var(--rlm-accent-rgba), 1);
  }
`;

const TitleInput = styled.input`
  all: unset;
  font-size: 19px;
  font-weight: 650;
  padding: 2px 0 4px;
  user-select: text;
  &::placeholder {
    color: rgba(var(--rlm-text-rgba), 0.3);
  }
`;

export type EditTarget =
  | { kind: 'new'; start: Date; end: Date; allDay: boolean }
  | { kind: 'edit'; row: Row };

const ALERTS: { label: string; v: number | null }[] = [
  { label: 'None', v: null },
  { label: 'At time of event', v: 0 },
  { label: '5 minutes before', v: 5 },
  { label: '15 minutes before', v: 15 },
  { label: '30 minutes before', v: 30 },
  { label: '1 hour before', v: 60 },
  { label: '1 day before', v: 1440 },
];

export const EventSheet = ({
  target,
  cals,
  defaultCal,
  onClose,
  onSave,
  onDelete,
}: {
  target: EditTarget;
  cals: Cal[];
  defaultCal: string;
  onClose: () => void;
  onSave: (d: Draft) => Promise<void>;
  onDelete?: () => void;
}) => {
  const writable = cals.filter((c) => !c.readonly);
  const [d, setD] = useState<Draft | null>(
    target.kind === 'new'
      ? {
          name: '',
          location: '',
          note: '',
          cal:
            writable.find((c) => c.id === defaultCal)?.id ??
            writable[0]?.id ??
            'default',
          allDay: target.allDay,
          start: target.start,
          end: target.end,
          repeat: 'none',
          alert: null,
        }
      : null
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // an edit reads the whole event: a series' own start, not this occurrence's
  useEffect(() => {
    if (target.kind !== 'edit') return;
    const r = target.row;
    detail(r.id, r.cal, r.idx)
      .then((ev) => {
        const at = typeof ev.args?.at === 'number' ? ev.args.at : 0;
        let start: Date;
        let end: Date;
        if (ev.cat === 'allday') {
          const s = new Date(ev.start_ms);
          start = new Date(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
          end = new Date(
            start.getFullYear(),
            start.getMonth(),
            start.getDate() + Math.max(1, ev.span_days ?? 1) - 1
          );
        } else {
          const wall = ev.start_ms + (ev.kind === 'once' ? 0 : at * 6e4);
          start = new Date(instantOf(wall, ev.zone));
          end = new Date(start.getTime() + (ev.dur_min ?? 60) * 6e4);
        }
        const before = ev.alarms?.find((a: any) => a.kind === 'before');
        setD({
          name: ev.meta?.name ?? '',
          location: ev.meta?.location ?? '',
          note: typeof ev.meta?.note === 'string' ? ev.meta.note : '',
          cal: ev.cal ?? r.cal,
          allDay: ev.cat === 'allday',
          start,
          end,
          repeat: repeatOf(ev.kind),
          alert: before ? Math.round((before as any).s / 60) : null,
        });
      })
      .catch((e) => setError(e?.message ?? 'The event could not be read.'));
  }, []);

  const set = (p: Partial<Draft>) => setD((x) => (x ? { ...x, ...p } : x));

  const save = async () => {
    if (!d) return;
    if (d.end < d.start) {
      setError('The event ends before it starts.');
      return;
    }
    setSaving(true);
    try {
      await onSave(d);
    } catch (e: any) {
      setError(e?.message ?? 'The event could not be saved.');
      setSaving(false);
    }
  };

  const unusualKind =
    target.kind === 'edit' &&
    d &&
    !['once', 'daily', 'weekly', 'monthly', 'yearly'].includes(target.row.kind);

  return (
    <Sheet width={460} onClose={onClose}>
      <SheetHeader>
        <span className="title">
          {target.kind === 'new' ? 'New Event' : 'Edit Event'}
        </span>
      </SheetHeader>
      {error && (
        <Banner tone="error">
          <span>{error}</span>
        </Banner>
      )}
      {!d ? (
        <SheetBody style={{ alignItems: 'center', padding: 40 }}>
          {!error && <Spinner />}
        </SheetBody>
      ) : (
        <SheetBody
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') save();
          }}
        >
          <TitleInput
            autoFocus
            placeholder="New Event"
            value={d.name}
            onChange={(e) => set({ name: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && save()}
          />
          <Input
            placeholder="Add Location"
            value={d.location}
            onChange={(e) => set({ location: e.target.value })}
          />
          <Check>
            <input
              type="checkbox"
              checked={d.allDay}
              onChange={(e) => set({ allDay: e.target.checked })}
            />
            All-day
          </Check>
          <When>
            <span>starts:</span>
            <Input
              type="date"
              value={dateValue(d.start)}
              onChange={(e) => {
                const start = withDate(d.start, e.target.value);
                const shift = start.getTime() - d.start.getTime();
                set({ start, end: new Date(d.end.getTime() + shift) });
              }}
            />
            {!d.allDay ? (
              <Input
                type="time"
                value={timeValue(d.start)}
                onChange={(e) => {
                  const start = withTime(d.start, e.target.value);
                  const shift = start.getTime() - d.start.getTime();
                  set({ start, end: new Date(d.end.getTime() + shift) });
                }}
              />
            ) : (
              <span />
            )}
            <span>ends:</span>
            <Input
              type="date"
              value={dateValue(d.end)}
              onChange={(e) => set({ end: withDate(d.end, e.target.value) })}
            />
            {!d.allDay ? (
              <Input
                type="time"
                value={timeValue(d.end)}
                onChange={(e) => set({ end: withTime(d.end, e.target.value) })}
              />
            ) : (
              <span />
            )}
          </When>
          <Two>
            <FieldLabel>
              Repeat
              <Select
                value={d.repeat}
                onChange={(e) => set({ repeat: e.target.value as Repeat })}
              >
                <option value="none">Never</option>
                <option value="daily">Every Day</option>
                <option value="weekly">
                  Every {d.start.toLocaleDateString([], { weekday: 'long' })}
                </option>
                <option value="monthly">
                  Every Month on the {d.start.getDate()}
                </option>
                <option value="yearly">Every Year</option>
              </Select>
            </FieldLabel>
            <FieldLabel>
              Alert
              <Select
                value={d.alert === null ? 'none' : String(d.alert)}
                onChange={(e) =>
                  set({
                    alert:
                      e.target.value === 'none' ? null : Number(e.target.value),
                  })
                }
              >
                {ALERTS.map((a) => (
                  <option
                    key={a.label}
                    value={a.v === null ? 'none' : String(a.v)}
                  >
                    {a.label}
                  </option>
                ))}
              </Select>
            </FieldLabel>
          </Two>
          {unusualKind && (
            <Banner style={{ borderRadius: 7 }}>
              <span>
                This event repeats in a way Realm can’t show here. Saving sets
                the repeat chosen above.
              </span>
            </Banner>
          )}
          <FieldLabel>
            Calendar
            <Select
              value={d.cal}
              disabled={target.kind === 'edit'}
              onChange={(e) => set({ cal: e.target.value })}
            >
              {(target.kind === 'edit' ? cals : writable).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </FieldLabel>
          <TextArea
            rows={3}
            placeholder="Add Notes"
            value={d.note}
            onChange={(e) => set({ note: e.target.value })}
          />
        </SheetBody>
      )}
      <SheetFooter>
        {onDelete && (
          <Button danger onClick={onDelete}>
            Delete
          </Button>
        )}
        <Spacer />
        <Button onClick={onClose}>Cancel</Button>
        <Button primary disabled={!d || saving} onClick={save}>
          {saving ? 'Saving…' : target.kind === 'new' ? 'Add' : 'Save'}
        </Button>
      </SheetFooter>
    </Sheet>
  );
};

// ── details, in a popover by the event ───────────────────────────────

const Pop = styled.div`
  position: absolute;
  z-index: 16;
  width: 300px;
  padding: 14px 16px 12px;
  border-radius: 12px;
  background: rgba(var(--rlm-window-rgba), 1);
  border: 1px solid rgba(var(--rlm-text-rgba), 0.1);
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.22);
  user-select: text;
  .name {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: 16px;
    font-weight: 650;
    line-height: 1.3;
  }
  .swatch {
    flex-shrink: 0;
    width: 10px;
    height: 10px;
    margin-top: 5px;
    border-radius: 3px;
  }
  .line {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin-top: 8px;
    font-size: 12.5px;
    line-height: 1.45;
    color: rgba(var(--rlm-text-rgba), 0.75);
  }
  .line svg {
    margin-top: 1px;
    opacity: 0.6;
  }
  .note {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid rgba(var(--rlm-text-rgba), 0.07);
    font-size: 12.5px;
    line-height: 1.5;
    white-space: pre-wrap;
    color: rgba(var(--rlm-text-rgba), 0.75);
  }
  .actions {
    display: flex;
    gap: 6px;
    margin-top: 14px;
  }
`;

const REPEAT_TEXT: Record<string, string> = {
  daily: 'Repeats every day',
  weekly: 'Repeats every week',
  monthly: 'Repeats every month',
  yearly: 'Repeats every year',
};

export const whenText = (r: Row) => {
  if (r.cat === 'allday') {
    const s = new Date(r.l);
    const start = new Date(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
    const e = new Date(Math.max(r.l, r.r - 1));
    const end = new Date(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
    const f = (d: Date) =>
      d.toLocaleDateString([], {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
    return start.getTime() === end.getTime()
      ? `${f(start)}, all-day`
      : `${f(start)} to ${f(end)}`;
  }
  const s = new Date(r.l);
  const e = new Date(r.r);
  const day = s.toLocaleDateString([], {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  const t = (d: Date) =>
    d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return s.toDateString() === e.toDateString()
    ? `${day}\n${t(s)} to ${t(e)}`
    : `${day}, ${t(s)} to ${e.toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
      })}, ${t(e)}`;
};

export const EventPopover = ({
  row,
  cal,
  at,
  onClose,
  onEdit,
  onDelete,
}: {
  row: Row;
  cal: Cal | undefined;
  at: { x: number; y: number };
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) => {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (
        (e.key === 'Backspace' || e.key === 'Delete') &&
        !(e.target as HTMLElement).closest('input,textarea')
      )
        onDelete();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const color = colorOf(row.meta.color || cal?.color);
  return (
    <>
      <div
        style={{ position: 'absolute', inset: 0, zIndex: 15 }}
        onMouseDown={onClose}
      />
      <Pop style={{ left: at.x, top: at.y }}>
        <div className="name">
          <span className="swatch" style={{ background: color }} />
          {row.meta.name || 'Untitled'}
        </div>
        <div className="line" style={{ whiteSpace: 'pre-line' }}>
          <Glyph.Clock size={14} />
          <span>{whenText(row)}</span>
        </div>
        {row.meta.location && (
          <div className="line">
            <Glyph.Location size={14} />
            <span>{row.meta.location}</span>
          </div>
        )}
        {REPEAT_TEXT[row.kind] && (
          <div className="line">
            <Glyph.Repeat size={14} />
            <span>{REPEAT_TEXT[row.kind]}</span>
          </div>
        )}
        {cal && (
          <div className="line">
            <Glyph.Board size={14} />
            <span>{cal.name}</span>
          </div>
        )}
        {typeof row.meta.note === 'string' && row.meta.note.trim() && (
          <div className="note">{row.meta.note}</div>
        )}
        {!cal?.readonly && (
          <div className="actions">
            <Button primary onClick={onEdit}>
              Edit
            </Button>
            <Button danger onClick={onDelete}>
              Delete
            </Button>
          </div>
        )}
      </Pop>
    </>
  );
};

export const DeleteSheet = ({
  row,
  onClose,
  onOne,
  onAll,
}: {
  row: Row;
  onClose: () => void;
  onOne: () => void;
  onAll: () => void;
}) => {
  const series = row.kind !== 'once';
  return (
    <Sheet width={400} onClose={onClose}>
      <SheetHeader>
        <span className="title">Delete “{row.meta.name || 'Untitled'}”?</span>
      </SheetHeader>
      <SheetBody>
        <span style={{ fontSize: 13, lineHeight: 1.5, opacity: 0.75 }}>
          {series
            ? 'This event repeats. Delete only this occurrence, or every one?'
            : 'The event is removed from your calendar.'}
        </span>
      </SheetBody>
      <SheetFooter>
        <Button onClick={onClose}>Cancel</Button>
        {series && <Button onClick={onOne}>Delete This Event</Button>}
        <Button danger onClick={onAll}>
          {series ? 'Delete All' : 'Delete'}
        </Button>
      </SheetFooter>
    </Sheet>
  );
};
