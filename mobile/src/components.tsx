import { useMemo, type ReactNode } from 'react';
import sigil from '@urbit/sigil-js';

import type { Contact, Fragment } from './data';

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
      case 'plain':
        out.push(<span key={i}>{value}</span>);
        break;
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
          <span key={i} className="mention">
            {nameOf(String(value), contacts)}
          </span>
        );
        break;
      case 'link':
        out.push(
          <a key={i} href={String(value)} target="_blank" rel="noreferrer">
            {String(value)}
          </a>
        );
        break;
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
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
