import { FC, useCallback, useEffect } from 'react';
import { observer } from 'mobx-react';

import { Icon } from '@holium/design-system/general';
import { BarButton } from '@holium/design-system/os';

import { useTrayApps } from 'renderer/apps/store';
import {
  walletProvider,
  walletTrayDimensions,
} from 'renderer/apps/Wallet/walletProvider';
import { calculateAnchorPoint } from 'renderer/lib/position';

const position = 'top-left';
const anchorOffset = { x: 4, y: 24 };
const dimensions = walletTrayDimensions;

export const WalletTrayPresenter: FC = () => {
  const { activeApp, setActiveApp, setTrayAppCoords, setTrayAppDimensions } =
    useTrayApps();

  // Iris only loads when it is the wallet: its provider then reaches apps.
  useEffect(() => {
    if (walletProvider() === 'iris') window.electron.app.irisInfo();
  }, []);

  const onButtonClick = useCallback(
    (evt: any) => {
      if (activeApp === 'wallet-tray') {
        setActiveApp(null);
        evt.stopPropagation();
        return;
      }
      const { left, bottom }: any = calculateAnchorPoint(
        evt,
        anchorOffset,
        position,
        dimensions()
      );
      setTrayAppCoords({
        left,
        bottom,
      });
      setTrayAppDimensions(dimensions());
      setActiveApp('wallet-tray');
    },
    [activeApp, setActiveApp, setTrayAppCoords, setTrayAppDimensions]
  );

  return (
    <BarButton
      id="wallet-tray-icon"
      height={28}
      width={28}
      isSelected={activeApp === 'wallet-tray'}
      whileTap={{ scale: 0.95 }}
      transition={{ scale: 0.1 }}
      onClick={onButtonClick}
    >
      <Icon name="WalletTray" size={24} pointerEvents="none" />
    </BarButton>
  );
};

export const WalletTray = observer(WalletTrayPresenter);
