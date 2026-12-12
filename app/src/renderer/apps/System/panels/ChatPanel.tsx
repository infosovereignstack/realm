import { observer } from 'mobx-react';

import { RadioGroup } from '@holium/design-system/inputs';

import { ChatFilter, ChatSort } from 'renderer/stores/chat.store';
import { useShipStore } from 'renderer/stores/ship.store';

import { SettingControl } from '../components/SettingControl';
import { SettingPane } from '../components/SettingPane';
import { SettingSection } from '../components/SettingSection';
import { SettingTitle } from '../components/SettingTitle';

const ChatPanelPresenter = () => {
  const { chatStore } = useShipStore();

  return (
    <SettingPane>
      <SettingTitle title="Chat" />
      <SettingSection
        title="Chat menu"
        body={
          <>
            <SettingControl label="Sort by">
              <RadioGroup
                options={[
                  { label: 'Activity', value: 'activity' },
                  { label: 'Alphabetical', value: 'alpha' },
                ]}
                selected={chatStore.chatSort}
                onClick={(value) => chatStore.setChatSort(value as ChatSort)}
              />
            </SettingControl>
            <SettingControl label="Show">
              <RadioGroup
                options={[
                  { label: 'Groups and DMs', value: 'all' },
                  { label: 'DMs only', value: 'dms' },
                  { label: 'Groups only', value: 'groups' },
                ]}
                selected={chatStore.chatFilter}
                onClick={(value) => chatStore.setChatFilter(value as ChatFilter)}
              />
            </SettingControl>
          </>
        }
      />
    </SettingPane>
  );
};

export const ChatPanel = observer(ChatPanelPresenter);
