// Which hosts we asked "does this group have a room?", and whether they
// answered. Urbit never drops a message: one to a ship that's away waits,
// and is sent again every couple of minutes, until that ship is back. So a
// host is never asked again while a question to it is still waiting; asked
// at every look, the silent ones had thousands waiting for each.
const AGAIN_MS = 24 * 3600_000;
/** the answer came while nobody listened, or never will: once more */
const LOST_MS = 30 * 24 * 3600_000;

type Ask = { at: number; answered: boolean };
type Asks = Record<string, Ask>;

const keyOf = (our: string) => `realm:room-asks:${our}`;
const holds = (a: Ask, now: number) => {
  const age = now - a.at;
  return age >= 0 && age < (a.answered ? AGAIN_MS : LOST_MS);
};

function read(our: string): Asks {
  try {
    const v = JSON.parse(localStorage.getItem(keyOf(our)) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function write(our: string, asks: Asks) {
  const now = Date.now();
  const kept = Object.entries(asks).filter(([, a]) => holds(a, now));
  try {
    localStorage.setItem(keyOf(our), JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // full or blocked: asked again next time
  }
}

/** True, and noted, if [rid] ("~host/name") may be asked about now. */
export function mayAsk(our: string, rid: string): boolean {
  const asks = read(our);
  if (asks[rid] && holds(asks[rid], Date.now())) return false;
  write(our, { ...asks, [rid]: { at: Date.now(), answered: false } });
  return true;
}

/** The question never left our ship. */
export function notAsked(our: string, rid: string) {
  const { [rid]: _, ...rest } = read(our);
  write(our, rest);
}

/** [host] answered about [name]; without a name, about all we asked it. */
export function answered(our: string, host: string, name: string) {
  const asks = read(our);
  const mine = Object.keys(asks).filter((rid) =>
    name ? rid === `${host}/${name}` : rid.startsWith(`${host}/`)
  );
  if (!mine.some((rid) => !asks[rid].answered)) return;
  for (const rid of mine) asks[rid] = { at: Date.now(), answered: true };
  write(our, asks);
}
