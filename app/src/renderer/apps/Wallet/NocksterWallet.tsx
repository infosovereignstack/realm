import { useEffect, useState } from 'react';
import { toJS } from 'mobx';
import { observer } from 'mobx-react';

import { Button, Flex, Spinner, Text } from '@holium/design-system/general';
import { TextInput } from '@holium/design-system/inputs';

import { useTrayApps } from 'renderer/apps/store';
import { useAppState } from 'renderer/stores/app.store';
import { useShipStore } from 'renderer/stores/ship.store';

const DESK = 'nockster';
const SOURCE_KEY = 'realm.nocksterSource';
// Realm's distribution moon carries the %nockster desk.
const DEFAULT_SOURCE = '~dister-dozzod-sarhut';

const READY = ['installed', 'resuming', 'reviving'];

/**
 * Nockster (SWPSCO), the Nockchain wallet that runs on the user's own ship:
 * the %nockster desk serves it at /apps/nockster. Keys stay in the browser
 * storage of this computer; the ship keeps only Nockster's encrypted backup.
 */
const NocksterWalletPresenter = () => {
  const { loggedInAccount, shellStore } = useAppState();
  const { bazaarStore } = useShipStore();
  const { closeActiveApp } = useTrayApps();
  const [source, setSource] = useState(
    () => localStorage.getItem(SOURCE_KEY) || DEFAULT_SOURCE
  );
  const [error, setError] = useState('');
  // Asked to install, but the ship hasn't reported the desk yet.
  const [asked, setAsked] = useState(false);

  const app = bazaarStore.catalog.get(DESK);
  const status = app?.installStatus;

  // Give up waiting after two minutes, so the form comes back.
  useEffect(() => {
    if (!asked) return;
    const t = setTimeout(() => {
      setAsked(false);
      setError(
        'Your ship hasn’t started the install yet. Check that it can reach the ship you install from, then try again.'
      );
    }, 120_000);
    return () => clearTimeout(t);
  }, [asked]);

  if (!loggedInAccount) return null;

  if (app && status && READY.includes(status)) {
    return (
      <Flex flexDirection="column" width="100%" height="100%" gap={8}>
        <webview
          id="nockster-wallet-webview"
          src={`${loggedInAccount.serverUrl}/apps/nockster/`}
          style={{
            flex: 1,
            width: '100%',
            borderRadius: 12,
            overflow: 'hidden',
            background: '#16171b',
          }}
        />
        <Flex justifyContent="flex-end">
          <Button.Transparent
            className="realm-cursor-hover"
            fontSize={1}
            onClick={() => {
              closeActiveApp();
              shellStore.openWindow(toJS(app) as any);
            }}
          >
            Open in a window
          </Button.Transparent>
        </Flex>
      </Flex>
    );
  }

  if (status === 'started' || (asked && !status)) {
    return (
      <Flex
        flex={1}
        height="100%"
        flexDirection="column"
        gap={12}
        justifyContent="center"
        alignItems="center"
      >
        <Spinner size={2} />
        <Text.Body opacity={0.7}>Installing Nockster on your ship…</Text.Body>
      </Flex>
    );
  }

  const install = () => {
    const ship = source.trim().startsWith('~')
      ? source.trim()
      : `~${source.trim()}`;
    if (!/^~[a-z-]+$/.test(ship) || ship === '~') {
      setError('Enter the ship to install it from, like ~sampel-palnet.');
      return;
    }
    setError('');
    localStorage.setItem(SOURCE_KEY, ship);
    setAsked(true);
    bazaarStore.installApp(ship, DESK);
  };

  return (
    <Flex
      flex={1}
      height="100%"
      flexDirection="column"
      gap={12}
      p={4}
      justifyContent="center"
    >
      <Text.Custom fontSize={4} fontWeight={600}>
        Nockster
      </Text.Custom>
      <Text.Body opacity={0.7}>
        Nockster is the Nockchain wallet Realm uses. It runs on your own ship:
        install it there once, and it opens here.
      </Text.Body>
      {status === 'failed' && (
        <Text.Body color="intent-alert">
          The last install didn’t finish. Check the ship and try again.
        </Text.Body>
      )}
      <Text.Label opacity={0.6}>Install from</Text.Label>
      <TextInput
        id="nockster-source"
        name="nockster-source"
        placeholder={DEFAULT_SOURCE}
        value={source}
        onChange={(e) => setSource((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => e.key === 'Enter' && install()}
      />
      {error && <Text.Hint color="intent-alert">{error}</Text.Hint>}
      <Button.Primary
        className="realm-cursor-hover"
        justifyContent="center"
        onClick={install}
      >
        Install Nockster
      </Button.Primary>
    </Flex>
  );
};

export const NocksterWallet = observer(NocksterWalletPresenter);
