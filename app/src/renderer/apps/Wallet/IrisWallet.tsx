import { useEffect, useState } from 'react';

import { Flex, Spinner, Text } from '@holium/design-system/general';

/**
 * Iris Wallet's own popup, shown in the wallet tray. Iris runs as an
 * extension in Realm's main process (src/main/helpers/iris.ts); its keys stay
 * in Iris's extension storage on this computer.
 */
export const IrisWallet = () => {
  const [popup, setPopup] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    window.electron.app
      .irisInfo()
      .then((info) => setPopup(info?.popup ?? null))
      .catch(() => setPopup(null));
  }, []);

  if (popup === undefined) {
    return (
      <Flex flex={1} height="100%" justifyContent="center" alignItems="center">
        <Spinner size={2} />
      </Flex>
    );
  }
  if (popup === null) {
    return (
      <Flex flex={1} height="100%" p={4} justifyContent="center" alignItems="center">
        <Text.Body opacity={0.7} textAlign="center">
          Iris Wallet could not be loaded. Check Realm's log for details.
        </Text.Body>
      </Flex>
    );
  }
  return (
    <webview
      id="iris-wallet-webview"
      src={popup}
      style={{
        width: '100%',
        height: '100%',
        borderRadius: 12,
        overflow: 'hidden',
        background: '#fff',
      }}
    />
  );
};
