import { useEffect, useState } from 'react';
import styled from 'styled-components';

import { Button, Flex, Text } from '@holium/design-system/general';
import { CheckBox } from '@holium/design-system/inputs';

import { ChatIPC } from 'renderer/stores/ipc';

import { SettingPane } from '../components/SettingPane';
import { SettingSection } from '../components/SettingSection';
import { SettingTitle } from '../components/SettingTitle';

/** Where complaints go, as a DM, as from Realm on the phone. */
export const COMPLAINTS_TO = '~sarhut';

const TOPICS = [
  'Something doesn’t work',
  'Messages',
  'Notifications',
  'Calls',
  'Apps',
  'Updates',
  'Something else',
];

const fieldStyle = `
  width: 100%;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid rgba(var(--rlm-border-rgba));
  background: rgba(var(--rlm-input-rgba));
  color: rgba(var(--rlm-text-rgba));
  font-size: 14px;
  font-family: inherit;
  outline: none;
  &:focus {
    border-color: rgba(var(--rlm-accent-rgba));
  }
`;
const Select = styled.select`
  ${fieldStyle}
`;
const Area = styled.textarea`
  ${fieldStyle}
  min-height: 140px;
  line-height: 1.45;
  resize: vertical;
`;

/** A complaint about Realm, sent to ~sarhut as a DM from the user's ship. */
const Complaint = () => {
  const [topic, setTopic] = useState(TOPICS[0]);
  const [details, setDetails] = useState('');
  const [withSystem, setWithSystem] = useState(true);
  const [about, setAbout] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      window.electron.app.version(),
      window.electron.app.system().catch(() => ''),
    ])
      .then(([v, sys]) => setAbout(`Realm ${v}${sys ? ` · ${sys}` : ''}`))
      .catch(() => undefined);
  }, []);

  const submit = async () => {
    const body = details.trim();
    if (!body) return;
    setBusy(true);
    setError('');
    const lines = ['Realm desktop complaint', `Topic: ${topic}`, '', body];
    if (withSystem && about) lines.push('', about);
    const frags: any[] = [];
    lines.forEach((line, i) => {
      if (i) frags.push({ break: null });
      if (line) frags.push({ plain: line });
    });
    try {
      await ChatIPC.sendMessage(
        `/dm/${COMPLAINTS_TO}`,
        frags.map((content) => ({ content, 'reply-to': null, metadata: {} }))
      );
      setSent(true);
    } catch (e) {
      setError('Your ship couldn’t send it. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  if (sent)
    return (
      <Flex flexDirection="column" gap={12}>
        <Text.Custom fontSize={2}>
          Your complaint went to {COMPLAINTS_TO} as a direct message from your
          ship. Any reply will show up in Messages.
        </Text.Custom>
        <Flex>
          <Button.TextButton
            onClick={() => {
              setSent(false);
              setDetails('');
            }}
          >
            Send another
          </Button.TextButton>
        </Flex>
      </Flex>
    );

  return (
    <Flex flexDirection="column" gap={10}>
      <Text.Custom fontSize={2}>
        Tell us what went wrong. It’s sent to {COMPLAINTS_TO} as a direct
        message from your ship.
      </Text.Custom>
      <Text.Custom fontSize={2} fontWeight={500} opacity={0.7}>
        Topic
      </Text.Custom>
      <Select value={topic} onChange={(e) => setTopic(e.target.value)}>
        {TOPICS.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </Select>
      <Text.Custom fontSize={2} fontWeight={500} opacity={0.7}>
        What happened?
      </Text.Custom>
      <Area
        placeholder="What you did, what you expected, and what happened instead."
        value={details}
        onChange={(e) => setDetails(e.target.value)}
      />
      <CheckBox
        label={`Include Realm’s version and my computer’s system${
          about ? ` (${about})` : ''
        }`}
        isChecked={withSystem}
        onChange={() => setWithSystem(!withSystem)}
      />
      {error && (
        <Text.Custom fontSize={2} color="intent-alert">
          {error}
        </Text.Custom>
      )}
      <Flex justifyContent="flex-end">
        <Button.Primary disabled={busy || !details.trim()} onClick={submit}>
          {busy ? 'Sending…' : 'Send'}
        </Button.Primary>
      </Flex>
    </Flex>
  );
};

export const HelpPanel = () => (
  <SettingPane>
    <SettingTitle title="Help" />
    <SettingSection title="Submit a complaint" body={<Complaint />} />
  </SettingPane>
);
