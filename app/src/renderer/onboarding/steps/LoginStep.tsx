import {
  LoginDialog,
  OnboardDialogDescription,
  OnboardingStorage,
} from '@holium/shared';

import { OnboardingIPC } from 'renderer/stores/ipc';

import { StepProps } from './types';

// A fresh key for encrypting this machine's local databases. It never
// leaves the machine (Holium used to issue one with its hosting account).
const newEncryptionKey = () => {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

/**
 * Local account: no Holium login. The email is only a label for this
 * machine's account and the password unlocks Realm's local data. Your
 * ship is added in the next step with its URL and +code.
 */
export const LoginStep = ({ forcedNextStep, setStep }: StepProps) => {
  const prefilledEmail = OnboardingStorage.get().email ?? '';

  const onLogin = async (email: string, password: string) => {
    const passwordHash = await OnboardingIPC.hashPassword(password);
    if (!passwordHash) return false;

    const existing = await OnboardingIPC.getFirstMasterAccount();
    const encryptionKey =
      (existing && (await OnboardingIPC.getClientEncryptionKey())) ||
      newEncryptionKey();

    const masterAccount =
      existing ??
      (await OnboardingIPC.createMasterAccount({
        email,
        passwordHash,
        encryptionKey,
        authToken: '',
      }));
    if (!masterAccount) return false;

    OnboardingStorage.remove('lastAccountLogin');
    OnboardingStorage.set({
      masterAccountId: masterAccount.id,
      email,
      clientSideEncryptionKey: encryptionKey,
      passwordHash,
      serverType: 'local',
    });
    OnboardingIPC.setClientEncryptionKey(encryptionKey);

    setStep(forcedNextStep ?? '/add-identity');
    return true;
  };

  return (
    <LoginDialog
      prefilledEmail={prefilledEmail}
      label={
        <OnboardDialogDescription>
          This account lives only on this computer. Next, connect your own
          ship with its URL and +code.
        </OnboardDialogDescription>
      }
      onLogin={onLogin}
    />
  );
};
