import { useEffect, useState } from 'react';

import { Button, Text } from '@holium/design-system/general';

import { SettingPane } from '../components/SettingPane';
import { SettingSection } from '../components/SettingSection';
import { SettingTitle } from '../components/SettingTitle';

export const AboutPanel = () => {
  const [version, setVersion] = useState('');

  useEffect(() => {
    window.electron.app.version().then(setVersion);
  }, []);

  return (
    <SettingPane>
      <SettingTitle title="About" />
      <SettingSection
        title="Version"
        body={
          <>
            <Text.Custom fontSize={2} mb={2}>
              {version ? `Realm ${version}` : 'Realm'}
            </Text.Custom>
            <Button.Secondary
              id="about-check-for-updates"
              width="fit-content"
              px={3}
              py={1}
              onClick={() => window.electron.app.checkForUpdates()}
            >
              Check for updates
            </Button.Secondary>
          </>
        }
      />
    </SettingPane>
  );
};
