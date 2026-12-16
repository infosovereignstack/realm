import { observer } from 'mobx-react';
import { CSSProperties, useEffect, useState } from 'react';

import { CheckBox, RadioGroup } from '@holium/design-system/inputs';

import { PET_SOURCE } from 'os/services/ship/pet/pet.constants';
import type { PetMischief } from 'os/services/ship/pet/pet.service';

import { PetIPC } from 'renderer/stores/ipc';

import { HELPER_BOT_CSS, HelperBotSprite } from './HelperBotSprite';
import { COATS, coatFor, KittyPose, KittySprite } from './KittySprite';
import { GAMES, petStore } from './pet.store';

const MISCHIEF: Record<PetMischief, string> = {
  calm: 'Naps a lot, loafs, purrs, and brings your news. Hardly any zoomies.',
  playful:
    'Also chases toy mice and your cursor, bats at the dock, and drags your notes onto the desktop.',
  chaotic:
    'All of that, often, at a run. Sometimes changes your fonts to Comic Sans.',
};

/** The same choice, for a pet named Helper Bot. */
const HELPER_MISCHIEF: Record<PetMischief, string> = {
  calm: 'Mostly stands by and naps. Offers a tip now and then.',
  playful: 'Follows your cursor now and then to offer help, and shares tips.',
  chaotic: 'Helps constantly. Talks a lot, and stands in front of what you’re reading.',
};

/** Click the kitty at the top of the window to see what it can do. */
const SHOWCASE: KittyPose[] = [
  'walk',
  'stride',
  'bat',
  'stretch',
  'loaf',
  'sleep',
  'purr',
  'alarmed',
  'crouch',
  'run',
  'stand',
];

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
  const installing = petStore.status === 'installing';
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
      <KittySprite color="#151515" pose={installing ? 'sleep' : 'sit'} />
      <h2 style={{ margin: 0 }}>Realm Pet</h2>
      <p style={{ margin: 0, maxWidth: 380, lineHeight: 1.5, opacity: 0.8 }}>
        A little kitty for your desktop. It naps, plays, brings you news, and
        carries notes and game invites to your friends. Its settings live on
        your ship, so it follows you to every computer.
      </p>
      {installing ? (
        <p style={{ margin: 0, opacity: 0.7 }}>
          Getting Realm Pet from {PET_SOURCE}. This can take a few minutes.
        </p>
      ) : (
        <button style={button} onClick={() => petStore.install()}>
          Get Realm Pet
        </button>
      )}
      {petStore.error && (
        <p style={{ margin: 0, color: 'rgba(var(--rlm-intent-alert-rgba))' }}>
          {petStore.error}
        </p>
      )}
      <p style={{ margin: 0, fontSize: 12, opacity: 0.55 }}>
        Installs the %pet desk from {PET_SOURCE}.
      </p>
    </div>
  );
});

const PetAppPresenter = () => {
  const settings = petStore.settings;
  const state = petStore.state;
  const [name, setName] = useState(settings.name);
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const [sendError, setSendError] = useState('');
  const [inviteTo, setInviteTo] = useState('');
  const [inviteMsg, setInviteMsg] = useState('');
  const [showcase, setShowcase] = useState(-1);

  useEffect(() => {
    if (petStore.status === 'unknown') petStore.refresh();
  }, []);

  useEffect(() => setName(settings.name), [settings.name]);

  useEffect(() => {
    if (petStore.replyTo) {
      setTo(petStore.replyTo);
      petStore.setReplyTo('');
    }
  }, [petStore.replyTo]);

  if (petStore.status !== 'ready') return <Hatch />;

  const send = async () => {
    const ship = normalizeShip(to);
    if (!isShip(ship)) {
      setSendError('That doesn’t look like an @p.');
      return;
    }
    if (!text.trim()) return;
    setSendError('');
    try {
      await PetIPC.send(ship, { kind: 'note', text: text.trim(), game: '' });
      setText('');
    } catch (e) {
      setSendError('Your ship didn’t accept that note.');
    }
  };

  const invite = async () => {
    const ship = normalizeShip(inviteTo);
    if (!isShip(ship)) {
      setInviteMsg('That doesn’t look like an @p.');
      return;
    }
    try {
      await PetIPC.send(ship, {
        kind: 'invite',
        text: 'Let’s play urSketch!',
        game: 'ursketch',
      });
      setInviteMsg(`${settings.name} is on the way to ${ship}.`);
      setInviteTo('');
    } catch (e) {
      setInviteMsg('Your ship didn’t accept that invite.');
    }
  };

  const pose: KittyPose =
    showcase >= 0 ? SHOWCASE[showcase % SHOWCASE.length] : 'sit';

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
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <div
          style={{ cursor: 'pointer', flexShrink: 0 }}
          title="Click to see what it can do"
          onClick={() => setShowcase((i) => i + 1)}
        >
          {petStore.helperBot ? (
            <>
              <style>{HELPER_BOT_CSS}</style>
              <HelperBotSprite pose={pose} />
            </>
          ) : (
            <KittySprite color={settings.color} pose={pose} />
          )}
        </div>
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0 }}>{settings.name}</h2>
          <div style={{ fontSize: 12, opacity: 0.6, marginTop: 4 }}>
            {settings.enabled
              ? 'On your desktop. Click it to pet it, drag it to pick it up, double-click to shoo it away.'
              : 'Asleep in its basket. Turn it on below to let it out onto your desktop.'}
          </div>
          {settings.enabled && (
            <button
              style={{ ...ghost, padding: '4px 10px', fontSize: 12, marginTop: 8 }}
              onClick={() => petStore.callPet()}
            >
              Call {settings.name}
            </button>
          )}
        </div>
      </div>

      <div style={section}>
        <h3 style={heading}>Your pet</h3>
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
              petStore.saveSettings({ name: name.trim() })
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={label}>Coat</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {COATS.map((c) => (
              <button
                type="button"
                key={c.value}
                aria-pressed={coatFor(settings.color) === c}
                onClick={() => petStore.saveSettings({ color: c.value })}
                style={{
                  ...ghost,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 10px',
                  border: coatFor(settings.color) === c
                    ? '2px solid rgba(var(--rlm-accent-rgba))'
                    : '2px solid rgba(var(--rlm-border-rgba))',
                }}
              >
                <span style={{
                  width: 18, height: 18, borderRadius: '50%',
                  background: c.label === 'Calico'
                    ? 'radial-gradient(circle at 25% 25%, #151515 30%, transparent 32%), radial-gradient(circle at 80% 75%, #e39d43 35%, #dcd8d0 37%)'
                    : c.fur,
                }} />
                {c.label}
              </button>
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
              petStore.saveSettings({ mischief: value as PetMischief })
            }
          />
          <span style={{ fontSize: 12, opacity: 0.6 }}>
            {(petStore.helperBot ? HELPER_MISCHIEF : MISCHIEF)[settings.mischief]}
          </span>
        </div>
      </div>

      <div style={section}>
        <h3 style={heading}>On your desktop</h3>
        <CheckBox
          label="Show my pet on the desktop."
          isChecked={settings.enabled}
          onChange={() => petStore.saveSettings({ enabled: !settings.enabled })}
        />
        <CheckBox
          label="Keep it out of the way during calls and full-screen apps."
          isChecked={settings.quiet}
          onChange={() => petStore.saveSettings({ quiet: !settings.quiet })}
        />
        <CheckBox
          label="Let friends’ pets visit me with notes, invites and messages."
          isChecked={settings.visits}
          onChange={() => petStore.saveSettings({ visits: !settings.visits })}
        />
        <span style={{ fontSize: 12, opacity: 0.6 }}>
          When your pet is out and you message a friend who has Realm open,
          your pet runs over to tell them, as long as they haven’t read it yet.
        </span>
      </div>

      <div style={section}>
        <h3 style={heading}>Send a note</h3>
        <span style={{ fontSize: 12, opacity: 0.6, marginTop: -6 }}>
          Your pet carries it to a friend’s Realm desktop. They need Realm Pet
          too.
        </span>
        <input
          style={input}
          placeholder="~sampel-palnet"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <textarea
          style={{ ...input, minHeight: 80, resize: 'vertical' }}
          placeholder="Mrrp."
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
                onClick={() => PetIPC.clearSent()}
              >
                Clear
              </button>
            </div>
            {state.outbox.map((o) => (
              <div key={o.id} style={{ fontSize: 12, display: 'flex', gap: 8 }}>
                <span style={{ fontWeight: 600 }}>{o.to}</span>
                <span style={{ flex: 1, opacity: 0.75, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {o.kind === 'invite' ? `Invite: ${GAMES[o.game] ?? o.game}` : o.text}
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
                      ? 'Their pet refused it: they may not have Realm Pet, have visits turned off, or have too many unread notes from you.'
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
        <h3 style={heading}>Invite a friend to play</h3>
        <span style={{ fontSize: 12, opacity: 0.6, marginTop: -6 }}>
          Your pet shows up on their desktop with a link to play{' '}
          {GAMES.ursketch}.
        </span>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            style={input}
            placeholder="~sampel-palnet"
            value={inviteTo}
            onChange={(e) => setInviteTo(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && inviteTo && invite()}
          />
          <button
            style={{ ...button, whiteSpace: 'nowrap', opacity: inviteTo ? 1 : 0.5 }}
            disabled={!inviteTo}
            onClick={invite}
          >
            Invite to {GAMES.ursketch}
          </button>
        </div>
        {inviteMsg && <span style={{ fontSize: 12, opacity: 0.7 }}>{inviteMsg}</span>}
      </div>

      <div style={section}>
        <h3 style={heading}>From friends’ pets</h3>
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
              <b style={{ flex: 1 }}>
                {n.from}
                {n.kind === 'invite' ? ` invites you to play ${GAMES[n.game] ?? n.game}` : ''}
              </b>
              <span style={{ opacity: 0.6 }}>{ago(n.sent)}</span>
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.4, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {n.text}
            </div>
            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
              <button
                style={{ ...ghost, padding: '4px 10px', fontSize: 12 }}
                onClick={() => petStore.dismissNote(n.id)}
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

export const PetApp = observer(PetAppPresenter);
