import { observer } from 'mobx-react';
import styled from 'styled-components';

import { Flex, Icon, Text } from '@holium/design-system/general';

import { useAppState } from 'renderer/stores/app.store';
import { MainIPC } from 'renderer/stores/ipc';

type Props = {
  /** After a click: close the tray. */
  onDone: () => void;
};

/**
 * A new version of Realm, at the top of the account tray. A quiet check
 * finds it (main/AppUpdater.ts) and the sigil gets a dot, instead of the
 * update window opening on its own. Clicking the card opens that window.
 */
const UpdateCardPresenter = ({ onDone }: Props) => {
  const { shellStore } = useAppState();
  if (!shellStore.updateVersion) return null;

  return (
    <Card
      id="realm-update-card"
      className="realm-cursor-hover"
      onClick={() => {
        MainIPC.startUpdate();
        onDone();
      }}
    >
      <IconBox>
        <Icon name="CloudDownload" size={20} />
      </IconBox>
      <Text.Custom fontSize={2} fontWeight={500}>
        A Realm update is available
      </Text.Custom>
    </Card>
  );
};

export const UpdateCard = observer(UpdateCardPresenter);

const Card = styled(Flex)`
  align-items: center;
  gap: 10px;
  padding: 8px;
  border-radius: var(--rlm-border-radius-6);
  background: rgba(var(--rlm-accent-rgba), 0.08);
  color: rgba(var(--rlm-text-rgba));
  transition: var(--transition);
  &:hover {
    cursor: pointer;
    background: rgba(var(--rlm-accent-rgba), 0.14);
  }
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
