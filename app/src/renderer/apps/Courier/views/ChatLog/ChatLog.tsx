import { useEffect, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react';

import {
  extractOGData,
  fetchOGData,
  measureImage,
  measureTweet,
} from '@holium/design-system/blocks';
import { WindowedListRef } from '@holium/design-system/general';
import { parseMediaType } from '@holium/design-system/util';

import { useTrayApps } from 'renderer/apps/store';
import { trackEvent } from 'renderer/lib/track';
import { useStorage } from 'renderer/lib/useStorage';
import { useAppState } from 'renderer/stores/app.store';
import { useShipStore } from 'renderer/stores/ship.store';

import { Board, boardKindOf } from './Board';
import { ChatLogBody } from './ChatLogBody';
import { ThreadView } from './ThreadView';
import { placeUnreadLine } from './unreadLine';

type Props = {
  isStandaloneChat?: boolean;
};

export const ChatLogPresenter = ({ isStandaloneChat = false }: Props) => {
  const storage = useStorage();
  const { loggedInAccount, theme } = useAppState();
  const { dimensions, innerNavigation } = useTrayApps();
  const { notifStore, friends, chatStore, spacesStore } = useShipStore();
  const { selectedChat, inbox } = chatStore;
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isFetching, setIsFetching] = useState(false);

  const listRef = useRef<WindowedListRef>(null);

  const { color: ourColor } = useMemo(() => {
    if (!loggedInAccount) return { color: '#000' };
    return friends.getContactAvatarMetadata(loggedInAccount.serverId);
  }, []);

  useEffect(() => {
    trackEvent('OPENED', 'CHAT_LOG');
  }, []);

  useEffect(() => {
    if (!selectedChat || !loggedInAccount?.serverId) return;
    if (!hasLoaded && !isFetching) {
      setIsFetching(true);
      selectedChat.fetchMessages().then(() => {
        setIsFetching(false);
        setHasLoaded(true);
      });
    }
  }, [hasLoaded, isFetching]);

  // what was unread when the chat opened: the unread line goes above it
  const openUnread = useRef<{ path: string; count: number; placed: boolean }>({
    path: '',
    count: 0,
    placed: false,
  });

  useEffect(() => {
    if (!selectedChat || !loggedInAccount?.serverId) return;

    const unreadCount = notifStore.getUnreadCountByPath(selectedChat.path);
    if (openUnread.current.path !== selectedChat.path)
      openUnread.current = {
        path: selectedChat.path,
        count: unreadCount,
        placed: false,
      };
    if (unreadCount > 0) {
      notifStore.readPath('realm-chat', selectedChat.path);
    }

    if (listRef.current && messages.length > 0) {
      let goalIndex = messages.length - 1;
      const matchingIndex = messages.findIndex((m) => m.id === innerNavigation);
      if (matchingIndex !== -1) {
        goalIndex = matchingIndex;
      }
      // console.log('scrolling to index', goalIndex);

      listRef.current.scrollToIndex({
        index: goalIndex,
        align: 'start',
        behavior: innerNavigation === '' ? 'auto' : 'smooth',
      });
    }
  }, [selectedChat?.path, listRef.current, innerNavigation]);

  const replyToFormatted = useMemo(() => {
    if (selectedChat?.replyingMsg) {
      const {
        color: authorColor,
        nickname,
        patp,
      } = friends.getContactAvatarMetadata(selectedChat.replyingMsg.sender);
      return {
        id: selectedChat.replyingMsg.id,
        author: nickname || patp,
        authorColor,
        sentAt: selectedChat.replyingMsg.updatedAt.toString(),
        message: selectedChat.replyingMsg.contents,
      };
    }
    return null;
  }, [selectedChat?.replyingMsg, listRef.current]);

  // once the messages are here: place the line, and open at it
  const count = selectedChat?.messages.length ?? 0;
  useEffect(() => {
    const o = openUnread.current;
    if (!selectedChat || o.placed || !count || o.path !== selectedChat.path)
      return;
    o.placed = true;
    const list = selectedChat.messages;
    const id = placeUnreadLine(
      o.path,
      list,
      o.count,
      loggedInAccount?.serverId ?? ''
    );
    const at = id ? list.findIndex((m) => m.id === id) : -1;
    if (at > 0 && !innerNavigation)
      // a little of what came before stays in view above the line
      setTimeout(
        () =>
          listRef.current?.scrollToIndex({
            index: Math.max(0, at - 1),
            align: 'start',
            behavior: 'auto',
          }),
        50
      );
  }, [selectedChat?.path, count]);

  if (!selectedChat || !loggedInAccount) return null;
  const { path, messages } = selectedChat;

  const showPin =
    selectedChat.pinnedMessageId !== null && !selectedChat.hidePinned;

  const containerWidth = isStandaloneChat ? 434 : dimensions.width - 24;

  const onMessageSend = async (fragments: any[]) => {
    if (!selectedChat) return;
    const measuredFrags = await Promise.all(
      fragments.map(async (frag) => {
        let metadata: { [key: string]: string } = {};
        if (Object.keys(frag)[0] === 'image') {
          const { width, height } = await measureImage(
            frag.image,
            containerWidth
          );
          metadata = { width, height };
        }
        if (Object.keys(frag)[0] === 'link') {
          const { linkType } = parseMediaType(frag.link);
          if (linkType === 'twitter') {
            // premeasure twitter
            const { width, height } = await measureTweet(
              frag.link,
              containerWidth
            );
            metadata = { linkType: 'twitter', width, height };
          } else {
            const result = await fetchOGData(frag.link);
            if (result.linkType === 'opengraph') {
              metadata = {
                linkType: 'opengraph',
                ogData: JSON.stringify(extractOGData(result.data)) as string,
              };
            } else {
              metadata = {
                linkType: 'url',
              };
            }
          }
        }
        if (Object.keys(frag)[0] === 'custom') {
          const cust = frag.custom;
          if (cust.name === 'space') {
            const match = spacesStore.getSpaceByPath(
              cust.value.replace(/^\/spaces/, '')
            );
            if (match) {
              metadata = {
                space: JSON.stringify(match),
              };
            }
          }
          if (cust.name === 'realm-chat') {
            const match = inbox.find((i) => i.path === cust.value);
            if (match) {
              metadata = {
                chat: JSON.stringify(match),
              };
            }
          }
        }
        return {
          content: frag,
          'reply-to': selectedChat.replyingMsg
            ? {
                path: selectedChat.path,
                'msg-id': selectedChat.replyingMsg?.id,
              }
            : null,
          metadata,
        };
      })
    );
    selectedChat.sendMessage(path, measuredFrags);
  };
  const onEditConfirm = (fragments: any[]) => {
    if (!selectedChat || !selectedChat.editingMsg) return;
    selectedChat.saveEditedMessage(
      selectedChat.editingMsg.id,
      fragments.map((frag) => {
        return {
          content: frag,
          'reply-to': null,
          metadata: {},
        };
      })
    );
  };

  if (selectedChat.threadParentId)
    return (
      <ThreadView isStandaloneChat={isStandaloneChat} ourColor={ourColor} />
    );

  if (boardKindOf(path))
    return (
      <Board
        path={path}
        isMuted={selectedChat.muted}
        isStandaloneChat={isStandaloneChat}
        storage={storage}
      />
    );

  return (
    <ChatLogBody
      path={path}
      storage={storage}
      isMuted={selectedChat.muted}
      showPin={showPin}
      pinnedChatMessage={selectedChat.pinnedChatMessage}
      ourColor={ourColor}
      themeMode={theme.mode as 'light' | 'dark'}
      listRef={listRef}
      replyTo={replyToFormatted}
      isStandaloneChat={isStandaloneChat}
      onEditConfirm={onEditConfirm}
      onSend={onMessageSend}
    />
  );
};

export const ChatLog = observer(ChatLogPresenter);
