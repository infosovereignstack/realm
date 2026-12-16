/**
 * Which wallet the wallet tray shows. Nockster (Nockchain, on the user's
 * ship) is the default. Iris Wallet and the Ethereum wallet (this folder,
 * services/ship/wallet and %realm-wallet) are kept and come back with:
 *   localStorage.setItem('realm.walletProvider', 'iris')
 *   localStorage.setItem('realm.walletProvider', 'ethereum')
 */
export type WalletProvider = 'nockster' | 'iris' | 'ethereum';

const KEY = 'realm.walletProvider';

export const walletProvider = (): WalletProvider => {
  const p = localStorage.getItem(KEY);
  return p === 'ethereum' || p === 'iris' ? p : 'nockster';
};

export const setWalletProvider = (p: WalletProvider) =>
  localStorage.setItem(KEY, p);

// Iris's popup is a fixed 357 x 600; the tray adds 12px padding all round.
export const IRIS_TRAY = { width: 381, height: 624 };
export const NOCKSTER_TRAY = { width: 420, height: 700 };
// The Ethereum wallet's tray was 340 x 620.
export const ETHEREUM_TRAY = { width: 340, height: 620 };

export const walletTrayDimensions = () =>
  ({ nockster: NOCKSTER_TRAY, iris: IRIS_TRAY, ethereum: ETHEREUM_TRAY })[
    walletProvider()
  ];
