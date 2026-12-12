import { Flex, Text, WindowedList } from '@holium/design-system/general';

import { InboxEntry } from 'renderer/stores/chat.store';

import { InboxListContainer } from './InboxBody.styles';
import { InboxGroupRow } from './InboxGroupRow';
import { InboxRow } from './InboxRow';

type Props = {
  inboxes: InboxEntry[];
  spacePath: string | undefined;
  isEmpty: boolean;
  isStandaloneChat: boolean;
  accountIdentity: string | undefined;
  isChatPinned: (path: string) => boolean;
  onClickInbox: (path: string) => void;
  onClickGroup: (space: string) => void;
};

export const InboxBodyList = ({
  inboxes,
  isEmpty,
  isStandaloneChat,
  spacePath,
  accountIdentity,
  isChatPinned,
  onClickInbox,
  onClickGroup,
}: Props) => {
  if (isEmpty) {
    return (
      <Flex
        flex={1}
        flexDirection="column"
        justifyContent="center"
        alignItems="center"
        gap={8}
        paddingLeft={isStandaloneChat ? 12 : 0}
      >
        <Text.Custom
          width={200}
          fontSize={3}
          fontWeight={500}
          textAlign="center"
          opacity={0.5}
        >
          No chats yet.
        </Text.Custom>
        <Text.Custom width={200} fontSize={3} textAlign="center" opacity={0.3}>
          Click the <b>+</b> to start.
        </Text.Custom>
      </Flex>
    );
  }

  return (
    <InboxListContainer isStandaloneChat={isStandaloneChat}>
      <WindowedList
        data={inboxes}
        shiftScrollbar={!isStandaloneChat}
        overscan={25}
        increaseViewportBy={{
          top: 400,
          bottom: 400,
        }}
        itemContent={(index, entry) => {
          if (entry.kind === 'group') {
            return (
              <InboxGroupRow
                key={entry.key}
                space={entry.space}
                title={entry.title}
                image={entry.image}
                channels={entry.channels}
                latest={entry.latest}
                activity={entry.activity}
                onClick={onClickGroup}
              />
            );
          }
          const inbox = entry.chat;
          const pinnedAt = (i: number) => {
            const e = inboxes[i];
            return !!e && e.kind === 'chat' && isChatPinned(e.chat.path);
          };
          const lastIsPinned = index > 0 && pinnedAt(index - 1);
          const nextIsPinned = pinnedAt(index + 1);

          return (
            <InboxRow
              key={`inbox-${inbox.path}-${index}`}
              inbox={inbox}
              isAdmin={accountIdentity ? inbox.isHost(accountIdentity) : false}
              isSelectedSpaceChat={inbox.metadata.space === spacePath}
              lastIsPinned={lastIsPinned}
              nextIsPinned={nextIsPinned}
              isPinned={isChatPinned(inbox.path)}
              isStandaloneChat={isStandaloneChat}
              onClickInbox={onClickInbox}
            />
          );
        }}
      />
    </InboxListContainer>
  );
};
