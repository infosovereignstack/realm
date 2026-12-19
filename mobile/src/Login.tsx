import { shipOf } from './patp';
import { useState } from 'react';

import { Ship } from './ship';
import { Avatar, Icon } from './components';

/**
 * Realm's login screen, for a phone: the wallpaper, the ship's avatar and
 * name, and one rounded field with the arrow button inside it. The first
 * time it also asks where the ship is.
 */
export function Login({
  saved,
  onLoggedIn,
}: {
  saved: { ship: string | null; url: string | null };
  onLoggedIn: (ship: string) => void;
}) {
  const [url, setUrl] = useState(saved.url ?? '');
  const [code, setCode] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const guess = shipFromUrl(url) ?? saved.ship ?? undefined;

  const submit = async () => {
    if (!url.trim()) return setError('Enter your ship’s URL');
    if (!code.trim()) return setError('Enter your access code');
    setBusy(true);
    setError('');
    try {
      const { ship } = await Ship.login({ url: url.trim(), code: code.trim() });
      onLoggedIn(ship);
    } catch (e: any) {
      const m = String(e?.message ?? e);
      setError(
        m.includes('code')
          ? 'That access code didn’t work'
          : 'Couldn’t reach your ship. Check the URL and your connection.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-center">
        <div className="login-avatar">
          {guess ? (
            <Avatar ship={guess} size={88} radius={10} />
          ) : (
            <img src="/realm-mark.svg" width={88} height={88} alt="" />
          )}
        </div>
        <div className="login-name">{guess ?? 'Realm'}</div>
        <div className="login-sub">{guess ? 'Log in to your ship' : 'Connect your Urbit ship'}</div>

        <div className="login-fields">
          <div className="glass-input">
            <input
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Ship URL (sampel-palnet.startram.io)"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setError('');
              }}
            />
          </div>
          <div className="glass-input">
            <input
              type={show ? 'text' : 'password'}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Access code"
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setError('');
              }}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
            />
            <button className="icon-btn dim" aria-label="Show code" onClick={() => setShow(!show)}>
              <Icon name="eye" size={20} />
            </button>
            {busy ? (
              <span className="spinner" />
            ) : (
              <button className="icon-btn" aria-label="Log in" onClick={submit}>
                <Icon name="arrow" size={22} />
              </button>
            )}
          </div>
          <div className="login-error">
            {error ||
              (insecure(url)
                ? 'This address isn’t https: your access code would cross the internet unencrypted.'
                : '')}
          </div>
        </div>
      </div>
      <div className="login-foot">
        Your access code is in Landscape under System Preferences → Access Key, or
        run <code>+code</code> in your ship’s dojo.
      </div>
    </div>
  );
}

function shipFromUrl(url: string): string | null {
  const host = url.replace(/^https?:\/\//, '').split(/[/:]/)[0];
  const first = host.split('.')[0];
  // sampel-palnet, a moon like dister-dozzod-sarhut, any ship by name
  return first.includes('-') || first.length === 6 ? shipOf(first) : null;
}

/** http:// to somewhere that isn't this phone or a home network. */
function insecure(url: string) {
  const m = /^http:\/\/([^/:]+)/i.exec(url.trim());
  if (!m) return false;
  const h = m[1];
  return !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[^.]+\.local$)/.test(h);
}
