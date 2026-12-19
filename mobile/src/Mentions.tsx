import { type Contact, knowShips } from './data';
import { Avatar } from './components';

/** The ~ship being typed just before the caret, if any. */
export function mentionAt(text: string, caret: number) {
  const before = text.slice(0, caret);
  const m = before.match(/(^|\s)~([a-z-]{0,56})$/);
  if (!m) return null;
  return { start: caret - m[2].length - 1, q: m[2] };
}

/** Ships to suggest for [q]: the chat's members first, then contacts. */
export function suggest(
  q: string,
  members: string[],
  contacts: Record<string, Contact>,
  our: string
) {
  const seen = new Set<string>([our]);
  const out: string[] = [];
  const want = q.toLowerCase();
  const fits = (s: string) =>
    !want ||
    s.slice(1).startsWith(want) ||
    s.includes(`-${want}`) ||
    (contacts[s]?.nickname ?? '').toLowerCase().includes(want);
  for (const s of [...members, ...Object.keys(contacts)]) {
    if (seen.has(s)) continue;
    seen.add(s);
    if (fits(s)) out.push(s);
    if (out.length >= 5) break;
  }
  return out;
}

/** Puts [ship] in place of the ~ being typed; returns the text and where the caret goes. */
export function pickMention(text: string, caret: number, ship: string) {
  const at = mentionAt(text, caret);
  if (!at) return { text, caret };
  knowShips([ship]);
  const next = `${text.slice(0, at.start)}${ship} ${text.slice(caret)}`;
  return { text: next, caret: at.start + ship.length + 1 };
}

/** A small list over the composer, while a ~ship is being typed. */
export function Mentions({
  text,
  caret,
  members,
  contacts,
  our,
  onPick,
}: {
  text: string;
  caret: number;
  members: string[];
  contacts: Record<string, Contact>;
  our: string;
  onPick: (ship: string) => void;
}) {
  const at = mentionAt(text, caret);
  if (!at) return null;
  const ships = suggest(at.q, members, contacts, our);
  if (!ships.length) return null;
  return (
    <div className="mentions">
      {ships.map((s) => (
        <button
          key={s}
          className="mention-item"
          // keep the keyboard up
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onPick(s)}
        >
          <Avatar ship={s} contact={contacts[s]} size={24} radius={5} />
          {contacts[s]?.nickname ? (
            <>
              <b className="ellipsis">{contacts[s].nickname}</b>
              <span className="mention-patp ellipsis">{s}</span>
            </>
          ) : (
            <b className="ellipsis">{s}</b>
          )}
        </button>
      ))}
    </div>
  );
}
