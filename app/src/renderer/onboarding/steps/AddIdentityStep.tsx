import { useEffect } from 'react';
import { track } from '@amplitude/analytics-browser';

import {
  AddIdentityDialog,
  defaultTheme,
  OnboardingStorage,
} from '@holium/shared';

import { OnboardingIPC } from 'renderer/stores/ipc';

import { StepProps } from './types';

export const AddIdentityStep = ({ setStep }: StepProps) => {
  useEffect(() => {
    track('Onboarding / Add Identity');
  });

  const onBack = () => {
    setStep('/login');
  };

  const onNext = async (
    typedId: string,
    typedUrl: string,
    serverCode: string
  ) => {
    // training wheels: find the ship at what was typed (localhost:8080,
    // a missing http://, a trailing / or a path), and use its own name
    const found = await OnboardingIPC.findShip(typedUrl, typedId);
    if ('error' in found) throw new Error(found.error);
    const bare = (s: string) => s.trim().toLowerCase().replace(/^~/, '');
    if (bare(typedId) !== bare(found.ship))
      throw new Error(
        `The ship at ${found.url} is ${found.ship}, not ~${bare(
          typedId
        )}. Check the ID, or the address's port if you run more than one ship.`
      );
    const serverId = found.ship;
    const serverUrl = found.url;
    const sanitizedCookie = await OnboardingIPC.getCookieAndOpenConduit({
      serverId,
      serverUrl,
      serverCode,
    });

    if (!sanitizedCookie || !serverId || !serverUrl || !serverCode)
      return false;

    OnboardingStorage.set({
      serverId,
      serverUrl,
      serverCode,
    });

    OnboardingIPC.setCredentials({
      serverId,
      serverCode,
      serverUrl,
    });

    const result = await OnboardingIPC.getFirstMasterAccount();
    if (!result) {
      throw new Error('You have no masterAccount');
    }
    // The local account has no password now; prefer the hash the
    // onboarding step just made over an older master account's.
    const masterAccountId = result.id;
    const passwordHash =
      OnboardingStorage.get().passwordHash ?? result.passwordHash;

    OnboardingStorage.set({
      serverId,
      serverUrl,
      serverCode,
      passwordHash,
      clientSideEncryptionKey: await OnboardingIPC.getClientEncryptionKey(),
    });

    if (!serverId || !passwordHash || !masterAccountId) return false;

    await OnboardingIPC.createAccount(
      {
        accountId: masterAccountId,
        passwordHash,
        serverId,
        serverUrl,
        serverType: 'local',
        avatar: '',
        nickname: '',
        description: '',
        color: '#000000',
        status: 'initial',
        theme: JSON.stringify(defaultTheme),
      },
      passwordHash,
      serverCode
    );

    setStep('/installation');

    return true;
  };

  return <AddIdentityDialog onBack={onBack} onNext={onNext} />;
};
