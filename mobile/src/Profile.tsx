import { useRef, useState } from 'react';

import { type Contact, getOur, setProfile } from './data';
import { Avatar, Icon } from './components';
import { uploadFile } from './uploads';

/**
 * A ship's profile from %contacts: picture, name, status and bio.
 * Our own can be edited.
 */
export function Profile({
  ship,
  contacts,
  onBack,
  onMessage,
  onCall,
  onSaved,
}: {
  ship: string;
  contacts: Record<string, Contact>;
  onBack: () => void;
  /** open a DM with them */
  onMessage?: () => void;
  onCall?: () => void;
  onSaved: (c: Contact) => void;
}) {
  const our = getOur();
  const mine = ship === our;
  const c = contacts[ship];
  const [editing, setEditing] = useState(false);

  if (editing)
    return (
      <EditProfile
        contact={c}
        onDone={(saved) => {
          if (saved) onSaved(saved);
          setEditing(false);
        }}
      />
    );

  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={24} />
        </button>
        <div className="bar-title">{mine ? 'Your profile' : 'Profile'}</div>
        {mine && (
          <button className="btn small" onClick={() => setEditing(true)}>
            Edit
          </button>
        )}
      </header>
      <div className="profile">
        {c?.cover && <img className="profile-cover" src={c.cover} alt="" />}
        <div className={`profile-head ${c?.cover ? 'over' : ''}`}>
          <Avatar ship={ship} contact={c} size={88} radius={16} />
          {c?.nickname ? (
            <>
              <h1 className="profile-name">{c.nickname}</h1>
              <div className="profile-patp">{ship}</div>
            </>
          ) : (
            <h1 className="profile-name">{ship}</h1>
          )}
          {c?.status && <div className="profile-status">{c.status}</div>}
        </div>
        {c?.bio && <p className="profile-bio">{c.bio}</p>}
        {!mine && (onMessage || onCall) && (
          <div className="profile-actions">
            {onMessage && (
              <button className="btn" onClick={onMessage}>
                Message
              </button>
            )}
            {onCall && (
              <button className="btn ghost" onClick={onCall}>
                <Icon name="phone" size={18} /> Call
              </button>
            )}
          </div>
        )}
        {mine && !c?.nickname && !c?.avatar && !c?.bio && (
          <p className="card-text small center">
            Add a name and a picture: everyone you talk to sees them.
          </p>
        )}
      </div>
    </div>
  );
}

const COLORS = ['#000000', '#4e9efd', '#e5484d', '#30a46c', '#f76808', '#8e4ec6', '#d6409f', '#12a594'];

function EditProfile({
  contact,
  onDone,
}: {
  contact?: Contact;
  onDone: (saved?: Contact) => void;
}) {
  const our = getOur();
  const [nickname, setNickname] = useState(contact?.nickname ?? '');
  const [status, setStatus] = useState(contact?.status ?? '');
  const [bio, setBio] = useState(contact?.bio ?? '');
  const [avatar, setAvatar] = useState<string | null>(contact?.avatar ?? null);
  const [color, setColor] = useState(contact?.color ?? '#000000');
  const [busy, setBusy] = useState<'upload' | 'save' | null>(null);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const save = async () => {
    setBusy('save');
    setError('');
    try {
      await setProfile({
        nickname: nickname.trim(),
        status: status.trim(),
        bio: bio.trim(),
        avatar,
        color,
      });
      onDone({
        ...(contact ?? { nickname: '', avatar: null, color }),
        nickname: nickname.trim(),
        status: status.trim(),
        bio: bio.trim(),
        avatar,
        color,
      });
    } catch {
      setError('Your ship didn’t take the change.');
      setBusy(null);
    }
  };

  return (
    <div className="screen window">
      <header className="bar">
        <button className="icon-btn" aria-label="Cancel" onClick={() => onDone()}>
          <Icon name="close" size={22} />
        </button>
        <div className="bar-title">Edit profile</div>
        <button className="btn small" disabled={!!busy} onClick={save}>
          {busy === 'save' ? <span className="spinner" /> : 'Save'}
        </button>
      </header>
      <div className="form">
        <div className="profile-pic">
          <Avatar
            ship={our}
            contact={{ nickname, avatar, color }}
            size={88}
            radius={16}
          />
          <div className="profile-pic-actions">
            <button
              className="btn ghost"
              disabled={!!busy}
              onClick={() => fileRef.current?.click()}
            >
              {busy === 'upload' ? <span className="spinner dark" /> : 'Choose picture'}
            </button>
            {avatar && (
              <button className="link-btn" onClick={() => setAvatar(null)}>
                Use my sigil
              </button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              setBusy('upload');
              setError('');
              try {
                setAvatar((await uploadFile(f)).url);
              } catch (err: any) {
                setError(err?.message || 'The upload failed.');
              } finally {
                setBusy(null);
              }
            }}
          />
        </div>
        {!avatar && (
          <>
            <div className="field-label">Sigil color</div>
            <div className="swatches">
              {COLORS.map((x) => (
                <button
                  key={x}
                  aria-label={x}
                  className={`swatch ${color.toLowerCase() === x ? 'on' : ''}`}
                  style={{ background: x }}
                  onClick={() => setColor(x)}
                />
              ))}
            </div>
          </>
        )}
        <div className="field-label">Name</div>
        <input
          className="form-input"
          value={nickname}
          maxLength={60}
          placeholder={our}
          onChange={(e) => setNickname(e.target.value)}
        />
        <div className="field-label">Status</div>
        <input
          className="form-input"
          value={status}
          maxLength={120}
          placeholder="What you’re up to"
          onChange={(e) => setStatus(e.target.value)}
        />
        <div className="field-label">About</div>
        <textarea
          className="form-input body"
          value={bio}
          maxLength={500}
          placeholder="A few words about you"
          onChange={(e) => setBio(e.target.value)}
        />
        {error && <p className="card-text small error">{error}</p>}
      </div>
    </div>
  );
}
