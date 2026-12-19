/**
 * A message's thread, over the chat: the message, its replies (oldest
 * first), and a box to reply in, as Tlon's clients and Realm on the phone
 * show them. Replies arrive live (the chat's threadTick goes up).
 */
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import { ChatInput } from '@holium/design-system/blocks';
import { Button, Flex, Icon, Text } from '@holium/design-system/general';

import { useAppState } from 'renderer/stores/app.store';
import { ChatIPC } from 'renderer/stores/ipc';
import { ChatMessageType } from 'renderer/stores/models/chat.model';
import { useShipStore } from 'renderer/stores/ship.store';

import { useMentionCandidates } from '../../components/ChatInputBox';
import { ChatMessage } from '../../components/ChatMessage';
import { boardKindOf, titleOfPost } from './Board';

const Scroll = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 4px 2px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
`;

const Divider = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 4px;
  font-size: 12px;
  opacity: 0.5;
  &::after {
    content: '';
    flex: 1;
    height: 1px;
    background: rgba(var(--rlm-text-rgba), 0.25);
  }
`;

type Props = { isStandaloneChat?: boolean; ourColor: string };

const ThreadViewPresenter = ({ isStandaloneChat, ourColor }: Props) => {
  const { theme } = useAppState();
  const { chatStore, friends } = useShipStore();
  const chat = chatStore.selectedChat;
  const parentId = chat?.threadParentId ?? null;
  const parent = chat?.messages.find((m) => m.id === parentId) ?? null;
  const mentions = useMentionCandidates();
  const [replies, setReplies] = useState<ChatMessageType[]>([]);
  const [error, setError] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  // the thread, again whenever a reply comes or goes
  useEffect(() => {
    if (!chat || !parentId) return;
    let live = true;
    Promise.resolve(ChatIPC.getThread(chat.path, parentId)).then((rows) => {
      if (live) setReplies((rows ?? []) as ChatMessageType[]);
    });
    return () => {
      live = false;
    };
  }, [chat?.path, parentId, chat?.threadTick]);

  // stays at the newest while you're there
  useEffect(() => {
    const el = scrollRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [replies.length]);

  if (!chat || !parentId) return null;
  const parentAuthor = parent
    ? friends.getContactAvatarMetadata(parent.sender)
    : null;
  // a gallery item or note: its title and cover, and comments, not a thread
  const board = boardKindOf(chat.path);
  const postTitle = parent ? titleOfPost(parent) : '';
  const cover =
    board === 'diary' ? (parent?.contents[0] as any)?.metadata?.image : '';

  const send = async (fragments: any[]) => {
    if (!fragments.length) return;
    setError('');
    atBottom.current = true;
    try {
      await ChatIPC.sendThreadReply(
        chat.path,
        parentId,
        fragments.map((content) => ({
          content,
          'reply-to': null,
          metadata: {},
        }))
      );
    } catch (e) {
      setError('Your ship didn’t take the reply. Try again.');
    }
  };

  return (
    <Flex flex={1} height="100%" width="100%" flexDirection="column">
      <Flex
        alignItems="center"
        gap={8}
        pb={isStandaloneChat ? 0 : '12px'}
        p={isStandaloneChat ? '12px' : undefined}
      >
        <Button.IconButton
          size={26}
          onClick={(evt) => {
            evt.stopPropagation();
            chat.closeThread();
          }}
        >
          <Icon name="ArrowLeftLine" size={22} opacity={0.5} />
        </Button.IconButton>
        <Flex flexDirection="column" minWidth={0}>
          <Text.Custom fontWeight={600} fontSize={15}>
            {board
              ? postTitle || (board === 'heap' ? 'Gallery' : 'Note')
              : 'Thread'}
          </Text.Custom>
          <Text.Custom fontSize={12} opacity={0.5} truncate>
            {parentAuthor
              ? `with ${parentAuthor.nickname || parentAuthor.patp}`
              : chat.metadata.title}
          </Text.Custom>
        </Flex>
      </Flex>
      <Scroll
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {cover && (
          <img
            src={cover}
            alt=""
            style={{
              width: '100%',
              maxHeight: 220,
              objectFit: 'cover',
              borderRadius: 8,
              marginBottom: 4,
            }}
          />
        )}
        {parent ? (
          <ChatMessage
            message={parent}
            ourColor={ourColor}
            isPrevGrouped={false}
            isNextGrouped={false}
            inThread
          />
        ) : (
          <Text.Custom opacity={0.5} fontSize={13} p={2}>
            The message this thread belongs to isn’t loaded.
          </Text.Custom>
        )}
        <Divider>
          {board
            ? replies.length === 0
              ? 'No comments yet'
              : replies.length === 1
              ? '1 comment'
              : `${replies.length} comments`
            : replies.length === 0
            ? 'No replies yet'
            : replies.length === 1
            ? '1 reply'
            : `${replies.length} replies`}
        </Divider>
        {replies.map((r, i) => (
          <ChatMessage
            key={r.id}
            message={r}
            ourColor={ourColor}
            isPrevGrouped={i > 0 && replies[i - 1].sender === r.sender}
            isNextGrouped={
              i < replies.length - 1 && replies[i + 1].sender === r.sender
            }
            inThread
          />
        ))}
      </Scroll>
      <Flex
        width="100%"
        p={isStandaloneChat ? '12px' : undefined}
        flexDirection="column"
      >
        <ChatInput
          id="thread-input"
          selectedChatPath={`${chat.path}#thread/${parentId}`}
          isFocused
          themeMode={theme.mode as 'light' | 'dark'}
          error={error}
          mentions={mentions}
          onSend={send}
          onEditConfirm={() => undefined}
          onBlur={() => undefined}
        />
      </Flex>
    </Flex>
  );
};

export const ThreadView = observer(ThreadViewPresenter);
