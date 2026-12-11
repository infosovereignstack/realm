import { useEffect, useRef, useState } from 'react';

import { Flex, Spinner, Text } from '@holium/design-system/general';
import { OnboardingStorage } from '@holium/shared';

import { OnboardingIPC } from 'renderer/stores/ipc';

import { StepProps } from './types';

// A fresh key for encrypting this machine's local databases. It never
// leaves the machine (Holium used to issue one with its hosting account).
const newEncryptionKey = () => {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

// Label for the machine's local account. There is no email or password:
// your ship's URL and +code, added in the next step, are what matter.
const LOCAL_ACCOUNT_LABEL = 'local';

/**
 * No account page. This step sets up the local account by itself and
 * moves straight on to connecting your ship.
 */
export const LoginStep = ({ forcedNextStep, setStep }: StepProps) => {
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    (async () => {
      const passwordHash = await OnboardingIPC.hashPassword('');
      if (!passwordHash) throw new Error('could not hash');

      const existing = await OnboardingIPC.getFirstMasterAccount();
      const encryptionKey =
        (existing && (await OnboardingIPC.getClientEncryptionKey())) ||
        newEncryptionKey();

      const masterAccount =
        existing ??
        (await OnboardingIPC.createMasterAccount({
          email: LOCAL_ACCOUNT_LABEL,
          passwordHash,
          encryptionKey,
          authToken: '',
        }));
      if (!masterAccount) throw new Error('no master account');

      OnboardingStorage.remove('lastAccountLogin');
      OnboardingStorage.set({
        masterAccountId: masterAccount.id,
        email: LOCAL_ACCOUNT_LABEL,
        clientSideEncryptionKey: encryptionKey,
        passwordHash,
        serverType: 'local',
      });
      OnboardingIPC.setClientEncryptionKey(encryptionKey);

      setStep(forcedNextStep ?? '/add-identity');
    })().catch((e) => {
      console.error(e);
      setError(
        'Could not set up Realm on this computer. Restart it and try again.'
      );
    });
  }, []);

  return (
    <Flex flexDirection="column" alignItems="center" gap={12}>
      {error ? <Text.Body>{error}</Text.Body> : <Spinner size={2} />}
    </Flex>
  );
};
