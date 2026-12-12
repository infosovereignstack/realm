import { useMemo } from 'react';
import { observer } from 'mobx-react';

import { convertFragmentsToPreview } from '@holium/design-system/blocks';
import { Flex, Icon, Row, Text } from '@holium/design-system/general';
import { timelineDate } from '@holium/design-system/util';

import { ChatModelType } from 'renderer/stores/models/chat.model';
import { useShipStore } from 'renderer/stores/ship.store';

import { ChatAvatar } from '../../components/ChatAvatar';
import { UnreadBadge } from '../../components/UnreadBadge';
import { StyledInboxRow, StyledInboxRowContainer } from './InboxRow.styles';

type Props = {
  space: string;
  title: string;
  image?: string;
  channels: ChatModelType[];
  latest: ChatModelType;
  activity: number;
  onClick: (space: string) => void;
};

/** A group in the inbox; clicking it lists the group's channels. */
const InboxGroupRowPresenter = ({
  space,
  title,
  image,
  channels,
  latest,
  activity,
  onClick,
}: Props) => {
  const { notifStore, spacesStore } = useShipStore();
  const realmSpace = spacesStore.getSpaceByPath(space);
  const unread = channels.reduce(
    (n, c) => n + notifStore.getUnreadCountByPath(c.path),
    0
  );
  const preview = useMemo(() => {
    if (!latest.lastMessage) return 'No messages yet';
    return convertFragmentsToPreview(
      latest.lastMessage.id,
      latest.lastMessage.contents
    );
  }, [latest.lastMessage?.id]);

  return (
    <StyledInboxRowContainer isSelectedSpaceChat={false}>
      <StyledInboxRow className="chat-inbox-row">
        <Row
          style={{ minWidth: 0 }}
          onClick={(e) => {
            e.stopPropagation();
            onClick(space);
          }}
        >
          <Flex
            pointerEvents="none"
            gap={12}
            alignItems="center"
            width="100%"
            minWidth={0}
          >
            <ChatAvatar
              type="space"
              path={latest.path}
              peers={[]}
              image={image || realmSpace?.picture}
              color={realmSpace?.color}
              metadata={{ ...latest.metadata, title }}
              canEdit={false}
            />
            <Flex flex={1} flexDirection="column" minWidth={0}>
              <Flex gap="4px" alignItems="center" minWidth={0}>
                <Flex flex={1} minWidth={0}>
                  <Text.Custom truncate fontWeight={500} fontSize={3}>
                    {title}
                  </Text.Custom>
                </Flex>
                <Text.Custom fontSize={1} opacity={0.3}>
                  {activity ? timelineDate(new Date(activity)) : ''}
                </Text.Custom>
                {unread > 0 && <UnreadBadge count={unread} />}
              </Flex>
              <Flex alignItems="center" gap="6px" minWidth={0}>
                <Text.Custom
                  truncate
                  width={210}
                  fontSize={2}
                  opacity={0.5}
                  style={{ lineHeight: 1.2 }}
                >
                  {latest.lastMessage ? (
                    <>
                      <b>#{latest.metadata.title}</b> {preview}
                    </>
                  ) : (
                    `${channels.length} channel${channels.length === 1 ? '' : 's'}`
                  )}
                </Text.Custom>
                <Flex flex={1} />
                <Icon name="ChevronRight" size={14} opacity={0.3} />
              </Flex>
            </Flex>
          </Flex>
        </Row>
      </StyledInboxRow>
    </StyledInboxRowContainer>
  );
};

export const InboxGroupRow = observer(InboxGroupRowPresenter);
