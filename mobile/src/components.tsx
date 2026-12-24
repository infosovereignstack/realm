import { useMemo, useState, type ReactNode } from 'react';
import sigil from '@urbit/sigil-js';

import { type Contact, type Fragment, type Msg, splitLinks } from './data';
import { refsText } from './refs';
import { Embed, embedKind } from './embeds';
import { linkPrefs } from './prefs';

/** A ship's avatar: its picture, else its sigil, as Realm draws them. */
export function Avatar({
  ship,
  contact,
  image,
  size = 40,
  radius = 8,
}: {
  ship?: string;
  contact?: Contact;
  image?: string;
  size?: number;
  radius?: number;
}) {
  const pic = image || contact?.avatar;
  const color = contact?.color && contact.color !== '#000000' ? contact.color : '#2b2b2b';
  const svg = useMemo(() => {
    if (pic || !ship) return null;
    try {
      return sigil({ point: ship, size, background: color, foreground: '#ffffff', space: 'default' });
    } catch {
      return null; // moons and comets have no sigil
    }
  }, [ship, size, color, pic]);
  const style = { width: size, height: size, borderRadius: radius, flex: 'none' as const };
  if (pic) return <img className="avatar" src={pic} style={{ ...style, objectFit: 'cover' }} alt="" />;
  if (svg) return <span className="avatar" style={style} dangerouslySetInnerHTML={{ __html: svg }} />;
  const letter = (ship ?? '?').replace('~', '').slice(0, 1).toUpperCase();
  return (
    <span className="avatar letter" style={{ ...style, background: color, fontSize: size * 0.45 }}>
      {letter}
    </span>
  );
}

export const nameOf = (ship: string, contacts: Record<string, Contact>) =>
  contacts[ship]?.nickname || ship;

/** A message's fragments as text, links, mentions and pictures. */
export function Fragments({
  fragments,
  contacts,
  onImage,
}: {
  fragments: Fragment[];
  contacts: Record<string, Contact>;
  onImage?: (src: string) => void;
}) {
  const out: ReactNode[] = [];
  fragments.forEach((f, i) => {
    const [type, value] = Object.entries(f)[0] ?? [];
    switch (type) {
      case 'plain': {
        // addresses typed as text (by older clients): links, and their players
        const parts = splitLinks(String(value ?? ''));
        if (parts.length === 1 && parts[0].text !== undefined) {
          out.push(<span key={i}>{value}</span>);
          break;
        }
        parts.forEach((p, j) =>
          p.link
            ? out.push(<RichLink key={`${i}-${j}`} url={p.link} onImage={onImage} keepLink />)
            : out.push(<span key={`${i}-${j}`}>{p.text}</span>)
        );
        break;
      }
      case 'break':
        out.push(<br key={i} />);
        break;
      case 'bold':
        out.push(<b key={i}>{value}</b>);
        break;
      case 'italics':
        out.push(<i key={i}>{value}</i>);
        break;
      case 'strike':
        out.push(<s key={i}>{value}</s>);
        break;
      case 'bold-italics':
        out.push(<b key={i}><i>{value}</i></b>);
        break;
      case 'bold-strike':
      case 'italics-strike':
      case 'bold-italics-strike':
        out.push(<s key={i}>{value}</s>);
        break;
      case 'inline-code':
        out.push(<code key={i}>{value}</code>);
        break;
      case 'code':
        out.push(<pre key={i}>{value}</pre>);
        break;
      case 'blockquote':
        out.push(<blockquote key={i}>{value}</blockquote>);
        break;
      case 'ship':
        out.push(
          <span key={i} className="mention" title={String(value)}>
            {/* a tag, plainly: @ and their name, on a tint */}
            {contacts[String(value)]?.nickname
              ? `@${contacts[String(value)]!.nickname}`
              : String(value)}
          </span>
        );
        break;
      case 'link': {
        out.push(<RichLink key={i} url={String(value)} onImage={onImage} />);
        break;
      }
      case 'image':
        out.push(
          <img
            key={i}
            className="msg-image"
            src={String(value)}
            alt=""
            loading="lazy"
            onClick={() => onImage?.(String(value))}
          />
        );
        break;
      default:
        if (typeof value === 'string') out.push(<span key={i}>{value}</span>);
    }
  });
  return <>{out}</>;
}

/** Plain text of fragments, for previews. */
export function fragmentsText(fragments: Fragment[]): string {
  return fragments
    .map((f) => {
      const [type, value] = Object.entries(f)[0] ?? [];
      if (type === 'image') return '📷 Image';
      if (type === 'break') return ' ';
      return typeof value === 'string' ? value : '';
    })
    .join('')
    .trim();
}

/** A message as one line for a list: its words, or what it shares. */
export const lineOf = (m: Msg) => fragmentsText(m.fragments) || refsText(m.refs);

export function timeLabel(ms: number) {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const days = (now.getTime() - ms) / 86400000;
  if (days < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function Icon({ name, size = 22 }: { name: string; size?: number }) {
  const paths: Record<string, string> = {
    back: 'M15 18l-6-6 6-6',
    send: 'M4 12l16-8-6 16-2-6-8-2z',
    arrow: 'M5 12h14M13 6l6 6-6 6',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    close: 'M6 6l12 12M18 6L6 18',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3',
    eye: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    reply: 'M9 17l-5-5 5-5M4 12h11a5 5 0 0 1 5 5v2',
    down: 'M6 9l6 6 6-6',
    thread: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 9h8M8 13h5',
    user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    share: 'M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13',
    users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
    leave: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    phone:
      'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8.1 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.8 2z',
    clip: 'M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5',
    mic: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3',
    'mic-off': 'M2 2l20 20M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.9-.6M17 16.9A7 7 0 0 1 5 12v-2M19 10v2c0 .8-.1 1.5-.4 2.2M12 19v3',
    speaker: 'M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14',
    hangup:
      'M10.7 13.3a16 16 0 0 0 3.4 2.6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.8 2v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.4 19.4 0 0 1-3.4-2.7M5.2 13.2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8.1 9.8M22 2L2 22',
    chevron: 'M9 18l6-6-6-6',
    file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
    video: 'M23 7l-7 5 7 5V7zM14 5H3a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z',
    'video-off': 'M16 16v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m5.7 0H14a2 2 0 0 1 2 2v3.3l1 1L23 7v10M1 1l22 22',
    flip: 'M1 4v6h6M23 20v-6h-6M20.5 9A9 9 0 0 0 5.6 5.6L1 10m22 4l-4.6 4.4A9 9 0 0 1 3.5 15',
    bluetooth: 'M6.5 6.5l11 11L12 23V1l5.5 5.5-11 11',
    check: 'M20 6L9 17l-5-5',
    bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
    'check-all': 'M2 12l5 5L18 6M12 16l1 1L22 8',
    copy: 'M20 9h-9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
    edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
    trash: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6',
    plus: 'M12 5v14M5 12h14',
    grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
    note: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8',
    image: 'M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21',
    link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
    alert: 'M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01',
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}

/**
 * A link, and its player or preview under it, as the settings have it:
 * always, never, or once the link is held.
 */
function RichLink({
  url,
  onImage,
  keepLink = false,
}: {
  url: string;
  onImage?: (src: string) => void;
  /** show the address even for a picture (it was typed as text) */
  keepLink?: boolean;
}) {
  const kind = embedKind(url);
  const prefs = linkPrefs();
  const [held, setHeld] = useState(false);
  const show = !!kind && (prefs.rich || held);
  const holdable = !!kind && !prefs.rich && prefs.onHold;
  return (
    <>
      {/* a picture link is the picture (as on the desktop); the rest keep their link */}
      {(keepLink || kind !== 'image' || !show) && (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className={holdable && !held ? 'holdable' : undefined}
          onContextMenu={(e) => {
            if (!holdable) return;
            // the hold is for the preview, not the message's menu
            e.preventDefault();
            e.stopPropagation();
            setHeld((h) => !h);
          }}
        >
          {url}
        </a>
      )}
      {show && <Embed url={url} onImage={onImage} />}
    </>
  );
}

/**
 * A long press, for elements Android's WebView gives no context menu
 * (buttons): props to spread on the element. The tap that ends a hold
 * doesn't count as a click. One finger at a time, so the state is shared
 * (and survives the re-renders a hold causes).
 */
const press = { timer: null as ReturnType<typeof setTimeout> | null, x: 0, y: 0, held: false };
// the click a hold ends with lands on whatever the hold opened (a menu's backdrop): not a click
if (typeof window !== 'undefined')
  window.addEventListener(
    'click',
    (e) => {
      if (!press.held) return;
      press.held = false;
      e.preventDefault();
      e.stopPropagation();
    },
    true
  );
// after a context menu Android sends no click at all: then the next tap is a real one
if (typeof window !== 'undefined')
  window.addEventListener(
    'pointerup',
    () => {
      if (press.held) setTimeout(() => (press.held = false), 300);
    },
    true
  );
const cancelPress = () => {
  if (press.timer) clearTimeout(press.timer);
  press.timer = null;
};
export function longPress(onLong: () => void, ms = 480) {
  return {
    onPointerDown: (e: React.PointerEvent) => {
      cancelPress();
      press.held = false;
      press.x = e.clientX;
      press.y = e.clientY;
      press.timer = setTimeout(() => {
        press.timer = null;
        press.held = true;
        navigator.vibrate?.(12);
        onLong();
      }, ms);
    },
    onPointerMove: (e: React.PointerEvent) => {
      // a scroll, not a hold
      if (Math.abs(e.clientX - press.x) > 10 || Math.abs(e.clientY - press.y) > 10) cancelPress();
    },
    onPointerUp: cancelPress,
    onPointerCancel: cancelPress,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}
