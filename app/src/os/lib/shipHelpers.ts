import { session } from 'electron';
import log from 'electron-log';
import dns from 'dns';

import { Credentials } from '../services/ship/ship.types.ts';

dns.setDefaultResultOrder('ipv4first');

type ServerConnectionData = {
  serverUrl: string;
  serverCode: string;
};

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
    cookie = response.headers.get('set-cookie');
    const ship = cookie?.split('; ')[0].split('=')[0].replace('urbauth-', '');
    const path = cookie?.split('; ')[1].split('=')[1];
    // const maxAge = cookie?.split('; ')[2].split('=')[1];
    const value = cookie?.split('=')[1].split('; ')[0];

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
  const path = credentials.cookie?.split('; ')[1].split('=')[1];
  // const maxAge = credentials.cookie?.split('; ')[2].split('=')[1];
  const value = credentials.cookie?.split('=')[1].split('; ')[0];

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
