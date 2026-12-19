/**
 * Someone calling us one to one (a DM call, from a phone or another
 * desktop): a card over the desktop that rings until it's answered,
 * declined, or the caller gives up, and a system notification when Realm
 * isn't in front. Answering opens the Rooms tray, where the call is.
 */
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import { Avatar, Flex, Icon, Text } from '@holium/design-system/general';

import { trayStore } from 'renderer/apps/store';
import { useShipStore } from 'renderer/stores/ship.store';

import { roomTrayConfig } from './config';
import { useRoomsStore } from './store/RoomsStoreContext';

const Card = styled(Flex)`
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  width: 340px;
  padding: 14px 16px;
  gap: 12px;
  align-items: center;
  border-radius: 14px;
  background: rgba(var(--rlm-window-rgba), 0.96);
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.25);
  backdrop-filter: blur(24px);
  pointer-events: auto;
  z-index: 1000;
  animation: realm-call-in 0.25s ease-out;
  @keyframes realm-call-in {
    from {
      opacity: 0;
      transform: translate(-50%, -12px);
    }
  }
`;

const Round = styled.button<{ bg: string }>`
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: none;
  display: flex;
  align-items: center;
  justify-content: center;
  background: ${(p) => p.bg};
  cursor: pointer;
  &:hover {
    filter: brightness(1.08);
  }
`;

const IncomingCallPresenter = () => {
  const roomsStore = useRoomsStore();
  const { friends, settingsStore } = useShipStore();

  const ringing = Array.from(roomsStore.rooms.values()).find(
    (r) => r.kind === 'call' && r.ringing && r.creator !== roomsStore.ourId
  );
  const rid = ringing?.rid;
  const from = ringing?.peerShip ?? '';
  const who = from ? friends.getContactAvatarMetadata(from) : null;
  const name = who?.nickname || from;

  // why answering didn't work (no microphone), until the next call
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => setFailed(null), [rid]);

  // rings until answered, declined or given up on
  const bell = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    if (!rid) return;
    let note: Notification | null = null;
    if (settingsStore.systemSoundsEnabled) {
      const a = new Audio('sounds/voice-ring.wav');
      a.loop = true;
      a.play().catch(() => undefined);
      bell.current = a;
    }
    if (!document.hasFocus()) {
      try {
        note = new Notification(`${name} is calling`, {
          body: 'Open Realm to answer',
          silent: true,
        });
        note.onclick = () => window.focus();
      } catch {
        // no notifications here: the card and the ring are enough
      }
    }
    return () => {
      bell.current?.pause();
      bell.current = null;
      note?.close();
    };
  }, [rid]);

  if (!ringing || !rid) return null;

  const answer = async () => {
    bell.current?.pause();
    try {
      await roomsStore.acceptCall(rid);
    } catch (e: any) {
      setFailed(
        /audio|microphone|permission|notallowed/i.test(String(e?.message ?? e))
          ? 'Realm can’t use your microphone. Allow it in System Settings › Privacy & Security › Microphone, then answer again.'
          : 'Realm couldn’t answer the call. Try again.'
      );
      return;
    }
    trayStore.setActiveApp('rooms-tray', {
      willOpen: true,
      position: roomTrayConfig.position,
      anchorOffset: roomTrayConfig.anchorOffset,
      dimensions: roomTrayConfig.dimensions,
    });
  };

  return (
    <Card>
      <Avatar
        patp={from}
        avatar={who?.avatar}
        size={44}
        borderRadiusOverride="10px"
        sigilColor={[who?.color || '#000000', 'white']}
        simple
      />
      <Flex flex={1} flexDirection="column" minWidth={0} gap={2}>
        <Text.Custom fontWeight={600} fontSize={15} truncate>
          {name}
        </Text.Custom>
        <Text.Custom fontSize={12} opacity={0.6} truncate>
          {who?.nickname ? `${from} · ` : ''}Incoming call
        </Text.Custom>
        {failed && (
          <Text.Custom
            fontSize={12}
            color="intent-alert"
            style={{ whiteSpace: 'normal' }}
          >
            {failed}
          </Text.Custom>
        )}
      </Flex>
      <Round
        bg="#e5484d"
        aria-label="Decline"
        title="Decline"
        onClick={() => roomsStore.declineCall(rid)}
      >
        <span style={{ display: 'flex', transform: 'rotate(135deg)' }}>
          <Icon name="Phone" size={20} fill={'white' as any} />
        </span>
      </Round>
      <Round bg="#30a46c" aria-label="Answer" title="Answer" onClick={answer}>
        <Icon name="Phone" size={20} fill={'white' as any} />
      </Round>
    </Card>
  );
};

export const IncomingCall = observer(IncomingCallPresenter);
