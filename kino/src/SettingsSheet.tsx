/** The cogwheel: what this device prefers. */
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';

import { Choice, Icon } from './parts';
import { type Keep, SEED, settings } from './settings';
import { theme } from './theme';

export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = box.current!;
    if (!el.open) el.showModal();
  }, []);
  return (
    <dialog
      ref={box}
      className="settings"
      aria-label="Settings"
      onClose={onClose}
      onClick={(e) => e.target === box.current && box.current.close()}
    >
      <div className="sheet">
        <div className="line">
          <h1>Settings</h1>
          <button className="round" aria-label="Close" onClick={() => box.current?.close()}>
            <Icon name="close" />
          </button>
        </div>
        <Interface />
        <Downloads />
        <Restreaming />
      </div>
    </dialog>
  );
}

const Interface = observer(function Interface() {
  return (
    <section>
      <h2>Interface</h2>
      <Choice
        label="Interface"
        value={settings.compact ? 'compact' : 'normal'}
        options={[
          { value: 'normal', label: 'Normal' },
          { value: 'compact', label: 'Compact' },
        ]}
        onChange={(v) => settings.setCompact(v === 'compact')}
      />
    </section>
  );
});

const Downloads = observer(function Downloads() {
  const { keep, folderName, canPick } = settings;
  const options: { value: Keep; label: string }[] = [
    { value: 'no', label: 'Don’t keep it' },
    { value: 'downloads', label: 'This computer’s Downloads folder' },
    ...(canPick
      ? [
          { value: 'desktop' as const, label: 'A folder on this computer’s Desktop' },
          { value: 'folder' as const, label: 'Specify a folder' },
        ]
      : []),
  ];
  return (
    <section>
      <h2>Downloads</h2>
      <p className="hint">When everyone receives the file first, keep yours in:</p>
      {theme.told ? (
        <p className="hint">Realm on the phone can’t save films yet. Kino in a browser can.</p>
      ) : (
        <div role="radiogroup" aria-label="Where films are kept" className="options">
          {options.map((o) => (
            <label key={o.value} className="check">
              <input
                type="radio"
                name="keep"
                checked={keep === o.value}
                onChange={() => settings.setKeep(o.value)}
                // picking a folder again needs a click on the one already chosen
                onClick={() => keep === o.value && o.value !== 'no' && o.value !== 'downloads' && settings.setKeep(o.value)}
              />
              <span>
                {o.label}
                {keep === o.value && folderName && (o.value === 'desktop' || o.value === 'folder') && (
                  <span className="sub">{folderName}</span>
                )}
              </span>
            </label>
          ))}
        </div>
      )}
      {!theme.told && canPick && keep !== 'desktop' && (
        <p className="hint">Browsers don’t allow the Desktop itself, only a folder on it.</p>
      )}
    </section>
  );
});

/** Turning it off takes some meaning it. */
const Restreaming = observer(function Restreaming() {
  const [step, setStep] = useState<'' | 'type' | 'sure' | 'sure sure'>('');
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState(false);
  const stop = () => {
    setStep('');
    setText('');
    setWrong(false);
  };
  return (
    <section>
      <h2>Restreaming</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.restream}
          onChange={() => {
            if (!settings.restream) settings.setRestream(true);
            else setStep(step ? '' : 'type');
          }}
        />
        Pass the film on when the host can’t reach everyone
      </label>
      <p className="hint">Uses some of your upload. Watchers who share it can see each other’s IP address.</p>
      {step === 'type' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim() === SEED) setStep('sure');
            else setWrong(true);
          }}
        >
          <label className="hint" htmlFor="seed">
            To turn it off, type: <b>{SEED}</b>
          </label>
          <input
            id="seed"
            className="field"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="done"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setWrong(false);
            }}
          />
          {wrong && <p className="hint wrong">Not quite. It has to match exactly.</p>}
        </form>
      )}
      {step === 'sure' && <Ask text="Are you sure?" onYes={() => setStep('sure sure')} onNo={stop} />}
      {step === 'sure sure' && (
        <Ask
          key="again"
          text="Are you sure you’re sure?"
          onYes={() => {
            settings.setRestream(false);
            stop();
          }}
          onNo={stop}
        />
      )}
    </section>
  );
});

function Ask({ text, onYes, onNo }: { text: string; onYes: () => void; onNo: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = box.current!;
    if (!el.open) el.showModal();
  }, []);
  return (
    <dialog
      ref={box}
      className="ask"
      role="alertdialog"
      aria-label={text}
      onClose={onNo}
      onCancel={(e) => {
        e.preventDefault();
        onNo();
      }}
    >
      <h2>{text}</h2>
      <div className="inline">
        <button className="btn ghost" onClick={onYes}>
          Yes
        </button>
        <button className="btn" autoFocus onClick={onNo}>
          No
        </button>
      </div>
    </dialog>
  );
}
