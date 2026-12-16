import { motion } from 'framer-motion';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import { Avatar, Box, Flex } from '@holium/design-system/general';

import { Pulser } from 'renderer/components';
import { useAppState } from 'renderer/stores/app.store';

import { TrayClock } from '../Clock';

type AccountTrayProps = {
  unreadCount: number;
  onClick: (evt: any) => void;
};

const AccountTrayPresenter = ({ unreadCount, onClick }: AccountTrayProps) => {
  const { loggedInAccount, shellStore, connectionStatus } = useAppState();
  // With auto-reconnect on, the banner is hidden; this dot says the
  // connection is down while Realm keeps trying.
  const showReconnectDot =
    shellStore.autoReconnect &&
    shellStore.reconnectDot &&
    ['disconnected', 'failed', 'stale', 'offline', 'no-internet'].includes(
      connectionStatus
    );

  // A new version of Realm: in the same spot, when not reconnecting.
  const showUpdateDot =
    !showReconnectDot &&
    Boolean(shellStore.updateVersion) &&
    !shellStore.updateLater;

  return (
    <Flex gap={8} alignItems="center">
      <motion.div
        id="account-tray-icon"
        className="realm-cursor-hover"
        style={{
          position: 'relative',
        }}
        whileTap={{ scale: 0.97 }}
        transition={{ scale: 0.2 }}
        onClick={onClick}
      >
        {loggedInAccount ? (
          <AccountPaneStyle>
            <TrayClock />
            <Avatar
              simple
              clickable
              avatar={loggedInAccount.avatar}
              patp={loggedInAccount.serverId}
              size={26}
              borderRadiusOverride="4px"
              sigilColor={[loggedInAccount.color || '#000000', '#FFF']}
            />
          </AccountPaneStyle>
        ) : (
          <Flex>
            <Pulser
              background="rgba(var(--rlm-background-rgba), 0.5)"
              borderRadius={4}
              height={28}
              width={28}
            />
          </Flex>
        )}
        {showReconnectDot && (
          <Box
            title="Reconnecting to your ship…"
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.5 }}
            transition={{ default: { duration: 0.2 } }}
            style={{
              position: 'absolute',
              background: '#F08735',
              border: '2px solid rgba(240, 135, 53, 0.3)',
              borderRadius: '50%',
              backgroundClip: 'padding-box',
              WebkitBackgroundClip: 'padding-box',
              right: -2,
              top: -2,
              height: 11,
              width: 11,
            }}
          />
        )}
        {showUpdateDot && (
          <Box
            id="realm-update-dot"
            title={`Realm ${shellStore.updateVersion} is available`}
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.5 }}
            transition={{ default: { duration: 0.2 } }}
            style={{
              position: 'absolute',
              background: 'rgba(var(--rlm-intent-success-rgba))',
              border: '2px solid rgba(var(--rlm-intent-success-rgba), 0.3)',
              borderRadius: '50%',
              backgroundClip: 'padding-box',
              WebkitBackgroundClip: 'padding-box',
              right: -2,
              top: -2,
              height: 11,
              width: 11,
            }}
          />
        )}
        {unreadCount > 0 && (
          <Box
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{
              opacity: 1,
              scale: 1,
            }}
            exit={{ opacity: 0, scale: 0.5 }}
            transition={{
              default: { duration: 0.2 },
            }}
            style={{
              position: 'absolute',
              background: 'rgba(var(--rlm-accent-rgba))',
              border: '2px solid rgba(var(--rlm-accent-rgba), 0.25)',
              borderRadius: '50%',
              backgroundClip: 'padding-box',
              WebkitBackgroundClip: 'padding-box',
              right: -2,
              bottom: -2,
              height: 11,
              width: 11,
            }}
          />
        )}
      </motion.div>
    </Flex>
  );
};

export const AccountTray = observer(AccountTrayPresenter);

const AccountPaneStyle = styled(Flex)<{ isActive?: boolean }>`
  gap: 10px;
  justify-content: flex-end;
  align-items: center;
  padding: 2px 4px 2px 6px;
  border-radius: 4px;
  transition: var(--transition);
  background: ${(props) =>
    props.isActive ? 'rgba(var(--rlm-overlay-active-rgba))' : 'transparent'};
  &:hover {
    transition: var(--transition);
    background: rgba(var(--rlm-overlay-hover-rgba));
  }
`;
