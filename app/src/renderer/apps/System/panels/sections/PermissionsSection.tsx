import { useEffect, useState } from 'react';
import { observer } from 'mobx-react';

import { Button, Flex, Text } from '@holium/design-system/general';
import { CheckBox } from '@holium/design-system/inputs';

import { MediaAccess, MediaAccessStatus } from 'os/types';
import { MainIPC } from 'renderer/stores/ipc';
import { useShipStore } from 'renderer/stores/ship.store';

import { SettingSection } from '../../components/SettingSection';

type Kind = 'mic' | 'camera';
type Choices = Record<string, { mic?: boolean; camera?: boolean }>;

const statusColor: Record<MediaAccessStatus, string> = {
  granted: '#39a839',
  denied: '#ae2828',
  'not-determined': '#ae2828',
  restricted: '#ae2828',
  unknown: '#ae2828',
};

/**
 * The key the main process uses for an app (main/helpers/media.ts): the
 * <desk> of /apps/<desk>/..., or the first part of a page's path.
 */
const appKey = (app: any): string | null => {
  const href = app.href ?? {};
  if (href.glob?.base) return href.glob.base;
  if (href.site) {
    const parts = String(href.site).split('/').filter(Boolean);
    if (parts[0] === 'apps' && parts[1]) return parts[1];
    return parts[0] ?? null;
  }
  return app.id ?? null;
};

const COLUMN = 96;

const PermissionsSectionPresenter = () => {
  const { bazaarStore } = useShipStore();
  const [media, setMedia] = useState<MediaAccess>({
    camera: 'unknown',
    mic: 'unknown',
    screen: 'unknown',
  });
  const [choices, setChoices] = useState<Choices>({});

  useEffect(() => {
    MainIPC.getMediaStatus().then(setMedia);
    MainIPC.getAppPermissions().then(setChoices);
  }, []);

  const apps: { key: string; title: string }[] = [
    { key: 'realm', title: 'Realm (Party Lines, built-in apps)' },
  ];
  const seen = new Set(['realm']);
  [...bazaarStore.installed]
    .filter((app: any) => app.type === 'urbit')
    .sort((a: any, b: any) => a.title.localeCompare(b.title))
    .forEach((app: any) => {
      const key = appKey(app);
      if (!key || seen.has(key)) return;
      seen.add(key);
      apps.push({ key, title: app.title });
    });

  const isOn = (key: string, kind: Kind) => choices[key]?.[kind] !== false;
  const toggle = (key: string, kind: Kind) =>
    MainIPC.setAppPermission(key, kind, !isOn(key, kind)).then(setChoices);

  const system = (kind: Kind) => {
    const status = kind === 'mic' ? media.mic : media.camera;
    if (status === 'granted') {
      return (
        <Text.Custom fontSize={1} style={{ color: statusColor.granted }}>
          macOS: allowed
        </Text.Custom>
      );
    }
    return (
      <Button.TextButton
        style={{ fontWeight: 400, fontSize: 12 }}
        color="accent"
        onClick={() =>
          (kind === 'mic'
            ? MainIPC.askForMicrophone()
            : MainIPC.askForCamera()
          ).then((s: MediaAccessStatus) =>
            setMedia({ ...media, [kind]: s })
          )
        }
      >
        Allow in macOS
      </Button.TextButton>
    );
  };

  return (
    <SettingSection
      title="Permissions"
      body={
        <Flex flexDirection="column" gap={10} width="100%">
          <Flex alignItems="flex-end" gap={8}>
            <Text.Custom flex={1} fontSize={2} opacity={0.6}>
              App
            </Text.Custom>
            <Flex width={COLUMN} flexDirection="column" alignItems="center">
              <Text.Custom fontSize={2} fontWeight={500}>
                Microphone
              </Text.Custom>
              {system('mic')}
            </Flex>
            <Flex width={COLUMN} flexDirection="column" alignItems="center">
              <Text.Custom fontSize={2} fontWeight={500}>
                Camera
              </Text.Custom>
              {system('camera')}
            </Flex>
          </Flex>
          {apps.map(({ key, title }) => (
            <Flex key={key} alignItems="center" gap={8} height={24}>
              <Text.Custom flex={1} fontSize={2} truncate>
                {title}
              </Text.Custom>
              <Flex width={COLUMN} justifyContent="center">
                <CheckBox
                  isChecked={isOn(key, 'mic')}
                  onChange={() => toggle(key, 'mic')}
                />
              </Flex>
              <Flex width={COLUMN} justifyContent="center">
                <CheckBox
                  isChecked={isOn(key, 'camera')}
                  onChange={() => toggle(key, 'camera')}
                />
              </Flex>
            </Flex>
          ))}
        </Flex>
      }
    />
  );
};

export const PermissionsSection = observer(PermissionsSectionPresenter);
