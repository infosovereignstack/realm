import { useEffect } from 'react';
import { observer } from 'mobx-react';

import { nativeApps } from 'renderer/apps/nativeApps';
import { useRoomsStore } from 'renderer/apps/Rooms/store/RoomsStoreContext';
import { trackEvent } from 'renderer/lib/track';
import { useTrayApps } from 'renderer/apps/store';
import { useAppState } from 'renderer/stores/app.store';
import { chatActivity } from 'renderer/stores/chat.store';
import { useShipStore } from 'renderer/stores/ship.store';

import { InboxBody } from './InboxBody';

type Props = {
  isStandaloneChat?: boolean;
  /** The chat window on the Realm desktop (see StandaloneChatBody). */
  inDesktopWindow?: boolean;
};

export const InboxPresenter = ({
  isStandaloneChat = false,
  inDesktopWindow = false,
}: Props) => {
  const { loggedInAccount, shellStore } = useAppState();
  const { closeActiveApp } = useTrayApps();
  const { chatStore, spacesStore } = useShipStore();
  const roomsStore = useRoomsStore();

  const {
    inboxEntries,
    openGroup,
    openGroupChannels,
    setOpenGroup,
    setStandaloneChat,
    inboxLoader,
    inboxMetadataLoader,
    setChat,
    setSubroute,
    isChatPinned,
  } = chatStore;
  const currentSpace = spacesStore.selected;

  useEffect(() => {
    trackEvent('OPENED', 'CHAT_INBOX');
  }, []);

  return (
    <InboxBody
      inboxes={
        openGroup
          ? openGroupChannels.map((chat) => ({
              kind: 'chat' as const,
              key: chat.path,
              chat,
              activity: chatActivity(chat),
            }))
          : inboxEntries
      }
      openGroupTitle={
        openGroup
          ? openGroupChannels[0]?.metadata.groupTitle || openGroup.slice(1)
          : undefined
      }
      onClickGroup={(space) => setOpenGroup(space)}
      onCloseGroup={() => setOpenGroup(undefined)}
      accountIdentity={loggedInAccount?.serverId}
      spacePath={currentSpace?.path}
      isStandaloneChat={isStandaloneChat}
      isLoading={inboxLoader.isLoading || inboxMetadataLoader.isLoading}
      isChatPinned={isChatPinned}
      onClickInbox={(path) => {
        setChat(path);
        isStandaloneChat ? setStandaloneChat(path) : setChat(path);
        setSubroute('chat');
      }}
      onClickNewInbox={() => {
        setChat('');
        setSubroute('new');
      }}
      onClickStandaloneChat={() => {
        roomsStore.cleanUpCurrentRoom();
        if (inDesktopWindow) {
          shellStore.closeWindow('os-chat');
          shellStore.setStandaloneChat(true);
        } else {
          shellStore.setStandaloneChat(!isStandaloneChat);
        }
      }}
      onClickDesktopChat={
        isStandaloneChat
          ? undefined
          : () => {
              closeActiveApp();
              const win = shellStore.getWindowByAppId('os-chat');
              if (win?.isMinimized) {
                shellStore.toggleMinimized('os-chat');
              } else if (win) {
                shellStore.setActive('os-chat');
              } else {
                shellStore.openWindow(nativeApps['os-chat'] as any);
              }
            }
      }
    />
  );
};

export const Inbox = observer(InboxPresenter);
