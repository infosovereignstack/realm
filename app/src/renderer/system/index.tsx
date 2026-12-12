import { useEffect, useMemo, useRef } from 'react';
import { Layer, ViewPort } from 'react-spaces';
import { observer } from 'mobx-react';

import { ConnectionStatus } from '@holium/design-system/os';

import { ConduitState } from 'os/services/api';
import { RoomsStoreProvider } from 'renderer/apps/Rooms/store/RoomsStoreProvider';
// import { ConnectionStatus } from 'renderer/components';
import { useAppState } from 'renderer/stores/app.store';
import { RealmIPC } from 'renderer/stores/ipc';
import { useShipStore } from 'renderer/stores/ship.store';

import { Desktop } from './desktop/Desktop';
import { DialogManager } from './dialog/DialogManager';
// import { RealmTitlebar } from './Titlebar';

const getCssVar = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name);

const DOWN_STATES = [
  'disconnected',
  'failed',
  'stale',
  'offline',
  'no-internet',
];
const RETRY_DELAYS = [2000, 5000, 10000, 30000];

const ShellPresenter = () => {
  const { loggedInAccount, shellStore, authStore, theme, connectionStatus } =
    useAppState();
  const { settingsStore } = useShipStore();
  const { session } = authStore;

  const DialogLayer = useMemo(
    () => (
      <DialogManager
        dialogId={shellStore.dialogId}
        dialogProps={shellStore.dialogProps}
      />
    ),
    [shellStore.dialogId, shellStore.dialogProps]
  );

  // Auto-reconnect (Settings > System > Interface): while the connection is
  // down, try again with a growing pause (2s, 5s, 10s, then every 30s).
  const retry = useRef<{ timer?: ReturnType<typeof setTimeout>; n: number }>({
    n: 0,
  });
  const isDown = DOWN_STATES.includes(connectionStatus);
  useEffect(() => {
    const r = retry.current;
    if (!shellStore.autoReconnect || !isDown) {
      if (r.timer) clearTimeout(r.timer);
      r.timer = undefined;
      if (!isDown) r.n = 0;
      return;
    }
    if (r.timer) return;
    const delay = RETRY_DELAYS[Math.min(r.n, RETRY_DELAYS.length - 1)];
    r.timer = setTimeout(() => {
      r.timer = undefined;
      r.n += 1;
      RealmIPC.reconnectConduit();
    }, delay);
    return () => {
      if (r.timer) clearTimeout(r.timer);
      r.timer = undefined;
    };
  }, [shellStore.autoReconnect, isDown, connectionStatus]);

  useEffect(() => {
    const mouseRgba = getCssVar('--rlm-mouse-color');

    // Sync mouse layer. Wait for a bit to make sure it is mounted.
    setTimeout(() => {
      if (settingsStore.profileColorForCursorEnabled) {
        window.electron.app.setMouseColor(session?.color ?? '#4E9EFD');
      } else {
        window.electron.app.setMouseColor(mouseRgba ?? '#4E9EFD');
      }
    }, 500);
  }, [
    session?.color,
    settingsStore.realmCursorEnabled,
    settingsStore.profileColorForCursorEnabled,
    loggedInAccount?.serverId, // For switching ships with different settings.
  ]);

  if (!loggedInAccount) {
    return null;
  }

  return (
    <RoomsStoreProvider ourId={loggedInAccount.serverId}>
      <ViewPort>
        <Layer zIndex={2}>{DialogLayer}</Layer>
        <Desktop />
        <Layer zIndex={20}>
          {!shellStore.autoReconnect && (
            <ConnectionStatus
              serverId={loggedInAccount?.serverId || ''}
              themeMode={theme.mode as 'light' | 'dark'}
              status={connectionStatus as ConduitState}
              onReconnect={() => {
                console.log('reconnect');
                RealmIPC.reconnectConduit();
              }}
              onSendBugReport={() => {
                console.log('send bug report');
              }}
            />
          )}
        </Layer>
        {/* TODO make DragBar work */}
        {/* <Layer zIndex={21}>{!isFullscreen && <DragBar />}</Layer> */}
      </ViewPort>
    </RoomsStoreProvider>
  );
};

export const Shell = observer(ShellPresenter);
