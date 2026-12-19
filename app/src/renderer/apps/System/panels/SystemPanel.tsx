import { observer } from 'mobx-react';

import { Flex, Text } from '@holium/design-system/general';
import { CheckBox, RadioGroup } from '@holium/design-system/inputs';

import { useAppState } from 'renderer/stores/app.store';
import { useShipStore } from 'renderer/stores/ship.store';
import {
  REACH_AFTER,
  reachLabel,
  reachSettings,
} from 'renderer/system/desktop/ReachAlarm';

import { SettingControl } from '../components/SettingControl';
import { SettingPane } from '../components/SettingPane';
import { SettingSection } from '../components/SettingSection';
import { SettingTitle } from '../components/SettingTitle';
import { PermissionsSection } from './sections/PermissionsSection';
import { SystemMouseSection } from './sections/SystemMouseSection/SystemMouseSection';
// import { useShipStore } from 'renderer/stores/ship.store';

// const StatusIndicator = styled.div<{ isSubscribed: boolean }>`
//   width: 8px;
//   height: 8px;
//   border-radius: 50%;
//   background-color: ${({ isSubscribed }) =>
//     isSubscribed ? '#38CD7C' : '#EA2424'};
// `;

const SystemPanelPresenter = () => {
  const { settingsStore } = useShipStore();
  const { shellStore } = useAppState();
  // const { bazaarStore, friends, spacesStore, bulletinStore } = useShipStore();

  // const apps: any = [
  // {
  //   name: '%spaces',
  //   path: '/updates',
  //   subscriptionState: spaces.subscriptionState,
  //   subscribing: () => spaces.setSubscriptionStatus('subscribing'),
  // },
  // {
  //   name: '%bazaar',
  //   path: '/updates',
  //   subscriptionState: bazaar.subscriptionState,
  //   subscribing: () => bazaar.setSubscriptionStatus('subscribing'),
  // },
  // {
  //   name: '%bulletin',
  //   path: '/ui',
  //   subscriptionState: bulletin.subscriptionState,
  //   subscribing: () => bulletin.setSubscriptionStatus('subscribing'),
  // },
  // {
  //   name: '%friends',
  //   path: '/all',
  //   subscriptionState: friends.subscriptionState,
  //   subscribing: () => friends.setSubscriptionStatus('subscribing'),
  // },
  // ];

  // const resubscribe = async (appName: string) => {
  //   const app = apps.find((a: any) => a.name === appName);
  //   if (app) app.subscribing();
  //   // await OSActions.resubscribe(appName);
  // };

  // const isSubscribing = apps.some(
  //   (a: any) => a.subscriptionState === 'subscribing'
  // );

  return (
    <SettingPane>
      <SettingTitle title="System" />
      <SettingSection
        title="Interface"
        body={
          <>
            <SettingControl label="Isolation Mode">
              <CheckBox
                label="Prevents the native OS from causing edge events and notifications."
                isChecked={settingsStore.isolationModeEnabled}
                onChange={settingsStore.toggleIsolationMode}
              />
            </SettingControl>
            <SettingControl label="Connection">
              <Flex flexDirection="column" gap={8}>
                <CheckBox
                  label="Reconnect automatically, without showing the connection message."
                  isChecked={shellStore.autoReconnect}
                  onChange={() =>
                    shellStore.setAutoReconnect(!shellStore.autoReconnect)
                  }
                />
                <Flex
                  pl={24}
                  style={{
                    opacity: shellStore.autoReconnect ? 1 : 0.4,
                    pointerEvents: shellStore.autoReconnect ? 'auto' : 'none',
                  }}
                >
                  <CheckBox
                    label="Show an orange dot on my @p in the taskbar while reconnecting."
                    isChecked={shellStore.reconnectDot}
                    disabled={!shellStore.autoReconnect}
                    onChange={() =>
                      shellStore.setReconnectDot(!shellStore.reconnectDot)
                    }
                  />
                </Flex>
              </Flex>
            </SettingControl>
          </>
        }
      />
      <SettingSection
        title="Unable to reach ship"
        body={
          <SettingControl label="Notify me">
            <Flex flexDirection="column" gap={8}>
              <CheckBox
                label="When Realm has been out of touch with my ship for a while."
                isChecked={reachSettings.on}
                onChange={() => reachSettings.set({ on: !reachSettings.on })}
              />
              <Flex
                pl={24}
                flexDirection="column"
                gap={8}
                style={{
                  opacity: reachSettings.on ? 1 : 0.4,
                  pointerEvents: reachSettings.on ? 'auto' : 'none',
                }}
              >
                <Flex alignItems="center" gap={8}>
                  <Text.Custom fontSize={2}>After</Text.Custom>
                  <select
                    value={reachSettings.minutes}
                    onChange={(e) =>
                      reachSettings.set({ minutes: Number(e.target.value) })
                    }
                    style={{
                      background: 'rgba(var(--rlm-input-rgba))',
                      color: 'rgba(var(--rlm-text-rgba))',
                      border: '1px solid rgba(var(--rlm-border-rgba))',
                      borderRadius: 6,
                      padding: '4px 6px',
                    }}
                  >
                    {REACH_AFTER.map((m) => (
                      <option key={m} value={m}>
                        {reachLabel(m)}
                      </option>
                    ))}
                  </select>
                </Flex>
                <CheckBox
                  label="Play an alarm until I click the notification or Realm reconnects."
                  isChecked={reachSettings.alarm}
                  onChange={() =>
                    reachSettings.set({ alarm: !reachSettings.alarm })
                  }
                />
              </Flex>
            </Flex>
          </SettingControl>
        }
      />
      <SettingSection
        title="Sounds"
        body={
          <SettingControl label="System Sounds">
            <CheckBox
              label="Disable system sounds."
              isChecked={!settingsStore.systemSoundsEnabled}
              onChange={settingsStore.toggleSystemSoundsEnabled}
            />
          </SettingControl>
        }
      />
      <SettingSection
        title="App Launcher"
        body={
          <SettingControl label="Realm button opens">
            <RadioGroup
              options={[
                { label: 'Landscape', value: 'landscape' },
                { label: 'Start menu', value: 'start' },
              ]}
              selected={shellStore.appLauncher}
              onClick={(value) =>
                shellStore.setAppLauncher(value as 'landscape' | 'start')
              }
            />
          </SettingControl>
        }
      />
      <SystemMouseSection
        realmCursorEnabled={settingsStore.realmCursorEnabled}
        setRealmCursor={settingsStore.setRealmCursor}
        profileColorForCursorEnabled={
          settingsStore.profileColorForCursorEnabled
        }
        setProfileColorForCursor={settingsStore.setProfileColorForCursor}
      />
      <PermissionsSection />
      {/* <SettingSection
        title="Subscriptions"
        body={
          <>
            TODO
            {apps.map((app: any) => (
              <Flex
                key={app.name}
                flexDirection="row"
                alignItems="center"
                height={24}
                gap={12}
              >
                <StatusIndicator
                  isSubscribed={app.subscriptionState === 'subscribed'}
                />
                <Text.Custom fontWeight={500} width={100}>
                  {app.name}
                </Text.Custom>
                <Text.Custom fontSize={2} opacity={0.7} flex={1}>
                  {app.path}
                </Text.Custom>
                {app.subscriptionState === 'unsubscribed' && (
                  <Button.TextButton
                    style={{ fontWeight: 600 }}
                    isDisabled={isSubscribing}
                    onClick={() => resubscribe(app.name)}
                  >
                    Reconnect
                  </Button.TextButton>
                )}
                {app.subscriptionState === 'subscribing' && (
                  <Spinner size={0} />
                )}
              </Flex>
            ))}
          </>
        }
      /> */}
      {/* <SettingSection title="Mouse">
        <SettingControl label="Cursor type">
          <RadioGroup
            selected={mouseOption}
            options={[
              { label: 'System', value: 'system' },
              { label: 'Realm', value: 'realm' },
            ]}
            onClick={(value: mouseOptionType) => {
              setMouseOption(value);
            }}
          />
        </SettingControl>
      </SettingSection> */}
      {/* <SettingSection
        title="Sounds"
        body={<Text.Custom fontSize={2}>Coming Soon</Text.Custom>}
      /> */}
    </SettingPane>
  );
};

export const SystemPanel = observer(SystemPanelPresenter);
