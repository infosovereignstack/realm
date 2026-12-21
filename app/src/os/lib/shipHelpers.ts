import { session } from 'electron';
import log from 'electron-log';
import dns from 'dns';

import { Credentials } from '../services/ship/ship.types.ts';

dns.setDefaultResultOrder('ipv4first');

type ServerConnectionData = {
  serverUrl: string;
  serverCode: string;
};

/** Hosts on this computer or a home network: plain http, as a ship serves them. */
const LOCAL_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^.]+\.local|[^.]+)$/i;

/**
 * The addresses a typed ship URL may mean, most likely first. Forgiving, as
 * people type them: "localhost:8080", "localhost:8080/", "http://localhost/",
 * "127.0.0.1:8080/apps/landscape", " https://sampel-palnet.arvo.network/ ".
 * A local address with no port is also tried on 8080 (a ship's usual port
 * when it can't have 80) and 8081-8083 (the next ships on the computer).
 */
export function shipUrlCandidates(input: string): string[] {
  let t = input.trim().replace(/^['"<]+|['">]+$/g, '');
  if (!t) return [];
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t);
  const hostPart = t.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0];
  const host = hostPart.replace(/:\d+$/, '');
  const local = LOCAL_HOST.test(host);
  if (!hasScheme) t = `${local ? 'http' : 'https'}://${t}`;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return [];
  }
  if (!/^https?:$/.test(u.protocol)) return [];
  const out = [u.origin];
  if (local) {
    // a local ship serves plain http: https:// to it can never work
    if (u.protocol === 'https:') out.push(`http://${u.host}`);
    if (!u.port)
      for (const port of [8080, 80, 8081, 8082, 8083])
        out.push(`http://${u.hostname}${port === 80 ? '' : `:${port}`}`);
  }
  return [...new Set(out)];
}

/**
 * Where among [candidates] a ship answers, and its name: the one named
 * [want] if it's there (several ships can share a computer), else the first.
 */
export async function findShipAt(
  candidates: string[],
  want?: string
): Promise<{ url: string; ship: string } | null> {
  const bare = (s: string) => s.trim().toLowerCase().replace(/^~/, '');
  let first: { url: string; ship: string } | null = null;
  for (const url of candidates) {
    try {
      // /~/host: the ship's own name (/~/name is the visitor's, a guest comet)
      const r = await fetch(`${url}/~/host`, {
        signal: AbortSignal.timeout(4000),
      });
      const name = (await r.text()).trim();
      if (!r.ok || !/^~[a-z-]+$/.test(name)) continue;
      if (!want || bare(want) === bare(name)) return { url, ship: name };
      first = first ?? { url, ship: name };
    } catch {
      // not there: the next
    }
  }
  return first;
}

/**
 * Just the `urbauth-~ship=value` pair from a Set-Cookie header (or a cookie
 * string kept from one). Eyre ignores a whole Cookie header it can't parse,
 * and some hosts (Tlon's) add attributes such as Secure or HttpOnly, or a
 * second cookie, so echoing their Set-Cookie back got every request refused.
 */
export function authCookie(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(/urbauth-~?[a-z-]+=[^;,\s]+/);
  return match ? match[0] : null;
}

export async function getCookie({
  serverUrl,
  serverCode,
}: ServerConnectionData) {
  log.info(`Getting cookie for ${serverUrl}`);
  let cookie: string | null;
  const controller = new AbortController();
  // A busy ship can take several seconds to answer a login; at 10s a
  // wrong code sometimes read as "couldn't reach your ship".
  const timeout = setTimeout(() => {
    controller.abort();
  }, 30000);
  // An access code is four words joined by dashes; a pasted one can carry
  // a leading ~, spaces or capitals.
  const code = serverCode
    .trim()
    .replace(/^~/, '')
    .replace(/\s*-\s*|\s+/g, '-')
    .toLowerCase();
  let response: Response;
  try {
    response = await fetch(`${serverUrl}/~/login`, {
      method: 'POST',
      body: `password=${code}`,
      headers: {
        'Content-Type': 'text/plain',
      },
      credentials: 'include', // TODO test this
      signal: controller.signal,
    });
  } catch (e) {
    clearTimeout(timeout);
    log.error(`Error reaching ${serverUrl}`, e);
    throw new Error(
      `Couldn't reach your ship at ${serverUrl}. Check the URL and that your ship is running.`
    );
  }
  try {
    if (response.status === 400) {
      // Eyre answers a wrong code with 400.
      throw new Error(
        "Your ship rejected this access code. Use your ship's +code (in Landscape: System Preferences → Access Key), not your StarTram password."
      );
    }
    if (!response.ok) {
      throw new Error(
        `Your ship didn't accept the login (HTTP ${response.status}). Check the URL and access code.`
      );
    }
    cookie = authCookie(response.headers.get('set-cookie'));
    if (!cookie) throw new Error('Your ship sent no login cookie.');
    const [name, value] = cookie.split('=');
    const ship = name.replace('urbauth-', '');
    const path = '/';

    // const expiresAt = parseInt(maxAge ?? '0') * 1000;

    await session.defaultSession.cookies.remove(serverUrl, `urbauth-${ship}`);
    await session.defaultSession.cookies.set({
      url: serverUrl,
      name: `urbauth-${ship}`,
      value,
      path: path,
    });

    return cookie;
  } catch (e) {
    log.error(`Error getting cookie for ${serverUrl}`, e);
    return Promise.reject(e);
  } finally {
    clearTimeout(timeout);
  }
}

export async function setSessionCookie(credentials: Credentials) {
  const value = authCookie(credentials.cookie)?.split('=')[1];
  const path = '/';

  try {
    // remove current cookie
    await session.defaultSession.cookies.remove(
      `${credentials.url}`,
      `urbauth-${credentials.ship}`
    );

    // set new cookie
    return await session.defaultSession.cookies.set({
      url: `${credentials.url}`,
      name: `urbauth-${credentials.ship}`,
      value,
      // expirationDate: new Date(
      //   Date.now() + parseInt(maxAge ?? '0') * 1000
      // ).getTime(),
      path: path,
    });
  } catch (e) {
    log.error('setSessionCookie error:', e);
  }
}
