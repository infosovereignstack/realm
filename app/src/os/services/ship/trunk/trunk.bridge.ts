/**
 * What the renderer needs from the main process to join a %trunk party
 * line, kept as small as possible so %trunk and Galène stay in charge:
 *
 * - realm-trunk://protocol.js is Galène's client library exactly as the
 *   user's own ship serves it at /apps/trunk/protocol.js (a public route
 *   on wire 12 and later). Realm ships no copy, so the library is always
 *   the one %trunk pinned for the call servers it mints tickets for.
 *
 * - A party line's websocket goes to the call server named in the
 *   ticket. Galène admits a socket with no Origin header (as Talon, a
 *   native client, connects), and refuses Realm's file:// origin, so the
 *   Origin is dropped for those hosts only, and only once a ticket from
 *   %trunk has named them.
 *
 * - The call server's .status (its websocket endpoint) is fetched here,
 *   since the renderer's CSP doesn't let it reach arbitrary hosts.
 */
import { net, protocol, session } from 'electron';
import log from 'electron-log';

import { APIConnection } from '../../api';

export const TRUNK_SCHEME = 'realm-trunk';
const YOUTUBE_REFERER = 'https://org.infosovereignstack.realm/';

// Must run before the app is ready, so this happens at import time.
protocol.registerSchemesAsPrivileged([
  {
    scheme: TRUNK_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

const sfuHosts = new Set<string>();

const shipUrl = (): string | null => {
  try {
    return APIConnection.getInstance().conduit.shipUrl || null;
  } catch (e) {
    return null; // not logged in yet
  }
};

export const installTrunkBridge = () => {
  protocol.handle(TRUNK_SCHEME, async (request) => {
    // realm-trunk://protocol.js and nothing else of the ship
    if (new URL(request.url).host !== 'protocol.js') {
      return new Response('not found', { status: 404 });
    }
    const url = shipUrl();
    if (!url) return new Response('not connected to a ship', { status: 503 });
    try {
      const res = await net.fetch(`${url}/apps/trunk/protocol.js`);
      if (!res.ok) {
        return new Response(`ship answered ${res.status}`, { status: 502 });
      }
      return new Response(await res.text(), {
        headers: { 'content-type': 'application/javascript' },
      });
    } catch (e) {
      log.error('trunk.bridge.ts: protocol.js', e);
      return new Response('ship unreachable', { status: 502 });
    }
  });

  // The one header hook this session may have (a second replaces the
  // first), so it also serves YouTube players in Realm's own pages: YouTube refuses an embed with no
  // Referer (error 153), and Realm's file:// page sends none. YouTube asks
  // apps without a web origin to identify as https://<app id>.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    {
      urls: [
        'ws://*/*',
        'wss://*/*',
        'https://www.youtube.com/embed/*',
        'https://www.youtube-nocookie.com/embed/*',
      ],
    },
    (details, callback) => {
      try {
        const { protocol: scheme } = new URL(details.url);
        if (scheme === 'https:') {
          const h = details.requestHeaders;
          if (!h.Referer && !h.referer) h.Referer = YOUTUBE_REFERER;
        } else if (sfuHosts.has(new URL(details.url).host)) {
          delete details.requestHeaders.Origin;
          delete details.requestHeaders.origin;
        }
      } catch (e) {
        // not a URL we care about
      }
      callback({ requestHeaders: details.requestHeaders });
    }
  );
};

export type SfuStatus = { endpoint: string; group: string };

/**
 * Read a ticket's call server: `<location>.status` gives the websocket
 * endpoint and the group's canonical name. Marks the host as one whose
 * websocket may go without an Origin.
 */
export const fetchSfuStatus = async (location: string): Promise<SfuStatus> => {
  const base = location.endsWith('/') ? location : `${location}/`;
  const res = await net.fetch(`${base}.status`);
  if (!res.ok) throw new Error(`call server answered ${res.status}`);
  const status: any = await res.json();
  const fallbackGroup = base.split('/group/')[1]?.replace(/\/$/, '') ?? '';
  let endpoint: string = status.endpoint ?? '';
  if (!endpoint) {
    const u = new URL(base);
    endpoint = `${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}/ws`;
  }
  sfuHosts.add(new URL(endpoint).host);
  return { endpoint, group: status.name || fallbackGroup };
};
