import { useCallback, useState } from 'react';

import { Button, Flex, Icon, Text } from '@holium/design-system/general';
import { TextInput } from '@holium/design-system/inputs';

import { InboxEntry } from 'renderer/stores/chat.store';

import { InboxBodyHeaderContainer } from './InboxBody.styles';
import { InboxBodyList } from './InboxBodyList';
import { InboxBodyLoadingHeader } from './InboxBodyLoadingHeader';

type Props = {
  inboxes: InboxEntry[];
  // The group whose channels are listed, if one is open.
  openGroupTitle?: string;
  onClickGroup: (space: string) => void;
  onCloseGroup: () => void;
  accountIdentity: string | undefined;
  spacePath: string | undefined;
  isLoading: boolean;
  isStandaloneChat?: boolean;
  isChatPinned: (path: string) => boolean;
  onClickInbox: (path: string) => void;
  onClickNewInbox: () => void;
  onClickStandaloneChat: () => void;
  /** Open the chat as a window on the Realm desktop (from the tray). */
  onClickDesktopChat?: () => void;
};

export const InboxBody = ({
  inboxes,
  openGroupTitle,
  onClickGroup,
  onCloseGroup,
  accountIdentity,
  spacePath,
  isLoading,
  isStandaloneChat,
  isChatPinned,
  onClickInbox,
  onClickNewInbox,
  onClickStandaloneChat,
  onClickDesktopChat,
}: Props) => {
  const [searchString, setSearchString] = useState<string>('');

  const searchFilter = useCallback(
    (entry: InboxEntry) => {
      if (!searchString || searchString.trim() === '') return true;
      const title =
        entry.kind === 'group'
          ? `${entry.title} ${entry.channels.map((c) => c.metadata.title).join(' ')}`
          : entry.chat.metadata.title || '';
      return title.toLowerCase().includes(searchString.trim().toLowerCase());
    },
    [searchString]
  );

  const filteredInboxes = inboxes.filter(searchFilter);

  return (
    <Flex width="100%" height="100%" minWidth={0} flexDirection="column">
      <InboxBodyHeaderContainer isStandaloneChat={isStandaloneChat}>
        <Flex width={26}>
          {openGroupTitle ? (
            <Button.IconButton
              className="realm-cursor-hover"
              size={26}
              onClick={(e) => {
                e.stopPropagation();
                onCloseGroup();
              }}
            >
              <Icon name="ArrowLeftLine" size={22} opacity={0.6} />
            </Button.IconButton>
          ) : onClickDesktopChat ? (
            <Button.IconButton
              className="realm-cursor-hover"
              size={26}
              title="Open Chat on the desktop"
              onClick={(e) => {
                e.stopPropagation();
                onClickDesktopChat();
              }}
            >
              <Icon name="Messages" size={24} opacity={0.8} />
            </Button.IconButton>
          ) : (
            <Icon name="Messages" size={24} opacity={0.8} />
          )}
        </Flex>
        <Flex flex={1} pl={3} pr={2} alignItems="center">
          <TextInput
            id="dm-search"
            name="dm-search"
            width="100%"
            borderRadius={16}
            height={32}
            placeholder="Search"
            onChange={(evt) => {
              setSearchString((evt.target as HTMLInputElement).value);
            }}
          />
        </Flex>
        <Flex gap="4px">
          <Button.IconButton
            className="realm-cursor-hover"
            size={26}
            title="Switch to Chat"
            onClick={onClickStandaloneChat}
          >
            <Icon name="Window" size={24} opacity={0.5} />
          </Button.IconButton>
          <Button.IconButton
            className="realm-cursor-hover"
            size={26}
            onClick={(e) => {
              e.stopPropagation();
              onClickNewInbox();
            }}
          >
            <Icon name="Plus" size={24} opacity={0.5} />
          </Button.IconButton>
        </Flex>
      </InboxBodyHeaderContainer>
      {openGroupTitle && (
        <Flex px={isStandaloneChat ? 3 : 1} pb={1}>
          <Text.Custom truncate fontWeight={600} fontSize={2} opacity={0.6}>
            {openGroupTitle}
          </Text.Custom>
        </Flex>
      )}
      {isLoading && isStandaloneChat && <InboxBodyLoadingHeader />}
      <InboxBodyList
        inboxes={filteredInboxes}
        spacePath={spacePath}
        accountIdentity={accountIdentity}
        isStandaloneChat={Boolean(isStandaloneChat)}
        isEmpty={filteredInboxes.length === 0}
        isChatPinned={isChatPinned}
        onClickInbox={onClickInbox}
        onClickGroup={onClickGroup}
      />
    </Flex>
  );
};
