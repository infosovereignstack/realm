import { useEffect, useState } from 'react';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import { Button, Flex, Icon, Text } from '@holium/design-system/general';

import { useAppState } from 'renderer/stores/app.store';
import { MainIPC } from 'renderer/stores/ipc';

type Props = {
  /** After Update or Later: close the tray. */
  onDone: () => void;
};

/**
 * A new version of Realm, at the top of the account tray. A quiet check
 * finds it (main/AppUpdater.ts) and the sigil gets a dot instead of the
 * update window opening on its own.
 */
const UpdateCardPresenter = ({ onDone }: Props) => {
  const { shellStore } = useAppState();
  const [current, setCurrent] = useState('');

  useEffect(() => {
    MainIPC.version().then(setCurrent);
  }, []);

  const version = shellStore.updateVersion;
  if (!version || shellStore.updateLater) return null;

  return (
    <Card id="realm-update-card">
      <Flex gap={10} alignItems="center">
        <IconBox>
          <Icon name="CloudDownload" size={20} />
        </IconBox>
        <Flex flexDirection="column" gap={2} flex={1}>
          <Text.Custom fontSize={2} fontWeight={500}>
            Realm {version} is available
          </Text.Custom>
          <Text.Custom fontSize={1} opacity={0.6}>
            {current ? `You're on ${current}. ` : ''}Download it now, then
            restart Realm to install.
          </Text.Custom>
        </Flex>
      </Flex>
      <Flex gap={6} justifyContent="flex-end">
        <Button.Transparent
          className="realm-cursor-hover"
          height={27}
          px="10px"
          onClick={() => {
            shellStore.setUpdateLater();
            onDone();
          }}
        >
          Later
        </Button.Transparent>
        <Button.Primary
          className="realm-cursor-hover"
          height={27}
          px="12px"
          onClick={() => {
            MainIPC.startUpdate();
            onDone();
          }}
        >
          Update
        </Button.Primary>
      </Flex>
    </Card>
  );
};

export const UpdateCard = observer(UpdateCardPresenter);

const Card = styled(Flex)`
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: var(--rlm-border-radius-6);
  background: rgba(var(--rlm-accent-rgba), 0.08);
  color: rgba(var(--rlm-text-rgba));
`;

const IconBox = styled(Flex)`
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: var(--rlm-border-radius-6);
  background: rgba(var(--rlm-accent-rgba), 0.15);
  svg {
    fill: rgba(var(--rlm-accent-rgba));
  }
`;
