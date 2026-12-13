/**
 * Which wallet the wallet tray shows. Iris (Nockchain) is the default; the
 * Ethereum wallet (this folder, services/ship/wallet and %realm-wallet) is
 * kept and comes back with:
 *   localStorage.setItem('realm.walletProvider', 'ethereum')
 */
export type WalletProvider = 'iris' | 'ethereum';

const KEY = 'realm.walletProvider';

export const walletProvider = (): WalletProvider =>
  localStorage.getItem(KEY) === 'ethereum' ? 'ethereum' : 'iris';

export const setWalletProvider = (p: WalletProvider) =>
  localStorage.setItem(KEY, p);

// Iris's popup is a fixed 357 x 600; the tray adds 12px padding all round.
export const IRIS_TRAY = { width: 381, height: 624 };
