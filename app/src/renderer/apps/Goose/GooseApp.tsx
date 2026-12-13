import { observer } from 'mobx-react';
import { CSSProperties, useEffect, useState } from 'react';

import { CheckBox, RadioGroup } from '@holium/design-system/inputs';

import { GOOSE_SOURCE } from 'os/services/ship/goose/goose.constants';
import type { GooseMischief } from 'os/services/ship/goose/goose.service';

import { GooseIPC } from 'renderer/stores/ipc';

import { gooseStore } from './goose.store';
import { GOOSE_CSS, GooseSprite } from './GooseSprite';

const COLORS = [
  { label: 'Snow', value: '#f4f1e8' },
  { label: 'Grey', value: '#b9b6ae' },
  { label: 'Brown', value: '#a07a55' },
  { label: 'Midnight', value: '#4a4f5c' },
  { label: 'Gold', value: '#e8c15a' },
  { label: 'Pink', value: '#f0b4c6' },
];

const MISCHIEF: Record<GooseMischief, string> = {
  calm: 'Wanders, naps, brings your news. No pranks.',
  playful:
    'Also chases your cursor, pecks the dock, and drags your notes onto the desktop.',
  chaotic: 'All of that, often, at a run.',
};

const section: CSSProperties = {
  background: 'rgba(var(--rlm-card-rgba))',
  border: '1px solid rgba(var(--rlm-border-rgba))',
  borderRadius: 12,
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};

const heading: CSSProperties = { fontSize: 14, fontWeight: 600, margin: 0 };

const label: CSSProperties = { fontSize: 12, fontWeight: 500, opacity: 0.7 };

const input: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid rgba(var(--rlm-border-rgba))',
  background: 'rgba(var(--rlm-input-rgba))',
  color: 'rgba(var(--rlm-text-rgba))',
  fontSize: 13,
  fontFamily: 'inherit',
  outline: 'none',
};

const button: CSSProperties = {
  border: 'none',
  borderRadius: 8,
  padding: '8px 14px',
  fontSize: 13,
  fontWeight: 600,
  cursor: 'pointer',
  background: 'rgba(var(--rlm-accent-rgba))',
  color: '#fff',
};

const ghost: CSSProperties = {
  ...button,
  background: 'rgba(var(--rlm-overlay-hover-rgba))',
  color: 'rgba(var(--rlm-text-rgba))',
};

const ago = (ms: number) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
};

const normalizeShip = (raw: string) => {
  const s = raw.trim().toLowerCase();
  return s.startsWith('~') ? s : `~${s}`;
};

const isShip = (s: string) => /^~[a-z]{3,6}(-{1,2}[a-z]{6})*$/.test(s);

const Hatch = observer(() => {
  const installing = gooseStore.status === 'installing';
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 16,
        padding: '48px 32px',
        textAlign: 'center',
      }}
    >
      <GooseSprite color="#f4f1e8" pose={installing ? 'walk' : 'sit'} />
      <h2 style={{ margin: 0 }}>Realm Goose</h2>
      <p style={{ margin: 0, maxWidth: 380, lineHeight: 1.5, opacity: 0.8 }}>
        A goose for your desktop. It brings you news, carries notes to your
        friends, and gets up to a little mischief. Its settings live on your
        ship, so it follows you to every computer.
      </p>
      {installing ? (
        <p style={{ margin: 0, opacity: 0.7 }}>
          Hatching… installing %goose from {GOOSE_SOURCE}. This can take a few
          minutes.
        </p>
      ) : (
        <button style={button} onClick={() => gooseStore.install()}>
          Hatch your goose
        </button>
      )}
      {gooseStore.error && (
        <p style={{ margin: 0, color: 'rgba(var(--rlm-intent-alert-rgba))' }}>
          {gooseStore.error}
        </p>
      )}
      <p style={{ margin: 0, fontSize: 12, opacity: 0.55 }}>
        Installs the %goose desk from {GOOSE_SOURCE}.
      </p>
    </div>
  );
});

const GooseAppPresenter = () => {
  const settings = gooseStore.settings;
  const state = gooseStore.state;
  const [name, setName] = useState(settings.name);
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const [sendError, setSendError] = useState('');

  useEffect(() => {
    if (gooseStore.status === 'unknown') gooseStore.refresh();
  }, []);

  useEffect(() => setName(settings.name), [settings.name]);

  useEffect(() => {
    if (gooseStore.replyTo) {
      setTo(gooseStore.replyTo);
      gooseStore.setReplyTo('');
    }
  }, [gooseStore.replyTo]);

  if (gooseStore.status !== 'ready') return <Hatch />;

  const send = async () => {
    const ship = normalizeShip(to);
    if (!isShip(ship)) {
      setSendError('That doesn’t look like an @p.');
      return;
    }
    if (!text.trim()) return;
    setSendError('');
    try {
      await GooseIPC.send(ship, text.trim());
      setText('');
    } catch (e) {
      setSendError('Your ship didn’t accept that note.');
    }
  };

  return (
    <div
      style={{
        height: '100%',
        overflowY: 'auto',
        padding: 20,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        color: 'rgba(var(--rlm-text-rgba))',
      }}
    >
      <style>{GOOSE_CSS}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <div
          style={{ cursor: 'pointer' }}
          title="Honk"
          onClick={() => gooseStore.requestHonk()}
        >
          <GooseSprite color={settings.color} pose="stand" />
        </div>
        <div>
          <h2 style={{ margin: 0 }}>{settings.name}</h2>
          <div style={{ fontSize: 12, opacity: 0.6, marginTop: 4 }}>
            {settings.enabled
              ? 'On your desktop. Click it to honk, drag it to move it, double-click to shoo it away.'
              : 'Resting. Turn it on below.'}
          </div>
        </div>
      </div>

      <div style={section}>
        <h3 style={heading}>Your goose</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={label}>Name</span>
          <input
            style={input}
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            onBlur={() =>
              name.trim() &&
              name !== settings.name &&
              gooseStore.saveSettings({ name: name.trim() })
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={label}>Feathers</span>
          <div style={{ display: 'flex', gap: 8 }}>
            {COLORS.map((c) => (
              <div
                key={c.value}
                title={c.label}
                onClick={() => gooseStore.saveSettings({ color: c.value })}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  background: c.value,
                  cursor: 'pointer',
                  border:
                    settings.color === c.value
                      ? '3px solid rgba(var(--rlm-accent-rgba))'
                      : '1px solid rgba(var(--rlm-border-rgba))',
                  boxSizing: 'border-box',
                }}
              />
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={label}>Mischief</span>
          <RadioGroup
            options={[
              { label: 'Calm', value: 'calm' },
              { label: 'Playful', value: 'playful' },
              { label: 'Chaotic', value: 'chaotic' },
            ]}
            selected={settings.mischief}
            onClick={(value) =>
              gooseStore.saveSettings({ mischief: value as GooseMischief })
            }
          />
          <span style={{ fontSize: 12, opacity: 0.6 }}>
            {MISCHIEF[settings.mischief]}
          </span>
        </div>
      </div>

      <div style={section}>
        <h3 style={heading}>On your desktop</h3>
        <CheckBox
          label="Show my goose on the desktop."
          isChecked={settings.enabled}
          onChange={() => gooseStore.saveSettings({ enabled: !settings.enabled })}
        />
        <CheckBox
          label="Keep it out of the way during calls and full-screen apps."
          isChecked={settings.quiet}
          onChange={() => gooseStore.saveSettings({ quiet: !settings.quiet })}
        />
        <CheckBox
          label="Let other geese bring me notes."
          isChecked={settings.notes}
          onChange={() => gooseStore.saveSettings({ notes: !settings.notes })}
        />
      </div>

      <div style={section}>
        <h3 style={heading}>Send a note</h3>
        <span style={{ fontSize: 12, opacity: 0.6, marginTop: -6 }}>
          Your goose carries it to a friend’s Realm desktop. They need Realm
          Goose too.
        </span>
        <input
          style={input}
          placeholder="~sampel-palnet"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <textarea
          style={{ ...input, minHeight: 80, resize: 'vertical' }}
          placeholder="Honk."
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1, fontSize: 12, color: 'rgba(var(--rlm-intent-alert-rgba))' }}>
            {sendError}
          </span>
          <span style={{ fontSize: 11, opacity: 0.5 }}>{text.length}/500</span>
          <button
            style={{ ...button, opacity: to && text.trim() ? 1 : 0.5 }}
            disabled={!to || !text.trim()}
            onClick={send}
          >
            Send
          </button>
        </div>
        {!!state?.outbox.length && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <span style={{ ...label, flex: 1 }}>Sent</span>
              <button
                style={{ ...ghost, padding: '4px 8px', fontSize: 11 }}
                onClick={() => GooseIPC.clearSent()}
              >
                Clear
              </button>
            </div>
            {state.outbox.map((o) => (
              <div key={o.id} style={{ fontSize: 12, display: 'flex', gap: 8 }}>
                <span style={{ fontWeight: 600 }}>{o.to}</span>
                <span style={{ flex: 1, opacity: 0.75, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {o.text}
                </span>
                <span
                  style={{
                    opacity: 0.7,
                    color:
                      o.status === 'failed'
                        ? 'rgba(var(--rlm-intent-alert-rgba))'
                        : undefined,
                  }}
                  title={
                    o.status === 'failed'
                      ? 'Their goose refused it: they may not have Realm Goose, have notes turned off, or have too many unread notes from you.'
                      : o.status === 'sending'
                      ? 'Waiting for their ship to answer.'
                      : undefined
                  }
                >
                  {o.status === 'delivered'
                    ? 'Delivered'
                    : o.status === 'failed'
                    ? 'Not delivered'
                    : 'On its way…'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={section}>
        <h3 style={heading}>Notes from other geese</h3>
        {!state?.inbox.length && (
          <span style={{ fontSize: 12, opacity: 0.6 }}>None yet.</span>
        )}
        {state?.inbox.map((n) => (
          <div
            key={n.id}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              paddingBottom: 10,
              borderBottom: '1px solid rgba(var(--rlm-border-rgba))',
            }}
          >
            <div style={{ display: 'flex', gap: 8, fontSize: 12 }}>
              <b style={{ flex: 1 }}>{n.from}</b>
              <span style={{ opacity: 0.6 }}>{ago(n.sent)}</span>
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.4, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {n.text}
            </div>
            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
              <button
                style={{ ...ghost, padding: '4px 10px', fontSize: 12 }}
                onClick={() => gooseStore.dismissNote(n.id)}
              >
                Delete
              </button>
              <button
                style={{ ...button, padding: '4px 10px', fontSize: 12 }}
                onClick={() => setTo(n.from)}
              >
                Reply
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export const GooseApp = observer(GooseAppPresenter);
