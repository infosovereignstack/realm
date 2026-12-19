import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';

import {
  Avatar,
  BoxProps,
  Button,
  Flex,
  Icon,
  Spinner,
  Text,
} from '../../../general';
import { InputBox } from '../../input/InputBox/InputBox';
import { isImageLink, parseMediaType } from '../../util/links';
import { FragmentType } from '../Bubble/Bubble.types';
import { Reply } from '../Bubble/Reply';
import { ImageBlock } from '../ImageBlock/ImageBlock';
import { MediaBlock } from '../MediaBlock/MediaBlock';
import {
  CHAT_INPUT_LINE_HEIGHT,
  ChatBox,
  RemoveAttachmentButton,
} from './ChatInput.styles';
import { convertFragmentsToText, parseChatInput } from './fragment-parser';
import { MentionItem, MentionList } from './Mentions';

/** Someone who can be tagged here. */
export type MentionCandidate = {
  patp: string;
  nickname?: string;
  avatar?: string;
  color?: string;
};

/** The ~ (or @) being typed before the caret, and what follows it. */
export function mentionAt(text: string, caret: number) {
  const m = text.slice(0, caret).match(/(^|\s)([~@])([a-z0-9-]{0,56})$/i);
  if (!m) return null;
  return { start: caret - m[2].length - m[3].length, query: m[3].toLowerCase() };
}

type ChatInputProps = {
  id: string;
  selectedChatPath: string;
  disabled?: boolean;
  isFocused?: boolean;
  loading?: boolean;
  attachments?: string[];
  replyTo?: {
    id: string;
    author: string;
    authorColor: string;
    sentAt: string;
    message: FragmentType[];
  };
  editingMessage?: FragmentType[];
  error?: string;
  themeMode?: 'light' | 'dark';
  onPaste?: (evt: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  onSend: (fragments: FragmentType[]) => void;
  onEditConfirm: (fragments: FragmentType[]) => void;
  onCancelEdit?: (evt: React.MouseEvent<HTMLButtonElement>) => void;
  onCancelReply?: () => void;
  onAttachment?: () => void;
  onRemoveAttachment?: (index: number) => void;
  onBlur: () => void;
  /** who can be tagged: typing ~ or @ offers them */
  mentions?: MentionCandidate[];
} & BoxProps;

export const parseStringToFragment = (value: string): FragmentType[] => {
  const fragments = value.split(' ').map((fragment) => ({
    plain: fragment,
  }));
  return fragments;
};

const attachmentHeight = 116;
const replyHeight = 46;

export const ChatInput = ({
  id,
  selectedChatPath,
  replyTo,
  loading,
  tabIndex,
  disabled,
  isFocused,
  editingMessage,
  attachments,
  error,
  themeMode,
  onSend,
  onEditConfirm,
  onCancelEdit,
  onCancelReply,
  onAttachment,
  onRemoveAttachment,
  onPaste,
  onBlur,
  mentions,
  ...chatInputProps
}: ChatInputProps) => {
  const [rows, setRows] = useState(1);
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // tagging: what's typed after ~ or @ offers the people here
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const at = mentions?.length ? mentionAt(value, caret) : null;
  const offered =
    at && dismissed !== at.start
      ? mentions!
          .filter(
            (c) =>
              c.patp.slice(1).includes(at.query) ||
              (c.nickname ?? '').toLowerCase().includes(at.query)
          )
          .slice(0, 6)
      : [];
  const trackCaret = () =>
    setCaret(inputRef.current?.selectionStart ?? value.length);
  const tag = (c: MentionCandidate) => {
    if (!at) return;
    const next = `${value.slice(0, at.start)}${c.patp} ${value.slice(caret)}`;
    const to = at.start + c.patp.length + 1;
    setValue(next);
    setCaret(to);
    setPick(0);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(to, to);
    });
  };

  useEffect(() => {
    if (inputRef.current && isFocused) {
      inputRef.current.focus();
    } else {
      inputRef.current?.blur();
    }
  }, [isFocused, inputRef]);

  useEffect(() => {
    if (editingMessage) {
      const parsedFragments = convertFragmentsToText(editingMessage);
      if (inputRef.current && !isFocused) {
        inputRef.current.value = parsedFragments;
        changeRows(inputRef.current.value, inputRef.current.scrollHeight);
        inputRef.current.focus();
        setValue(parsedFragments);
      } else {
        inputRef.current?.blur();
      }
    }
  }, [editingMessage]);

  const changeRows = (newValue: string, scrollHeight: number) => {
    if (newValue.length < 30 && newValue.split('\n').length < 2) {
      setRows(1);
    } else if (newValue.split('\n').length < value.split('\n').length) {
      setRows(rows - 1);
    } else {
      setRows(scrollHeight / CHAT_INPUT_LINE_HEIGHT);
    }
    setValue(newValue);
  };

  const onChange = (evt: React.ChangeEvent<HTMLTextAreaElement>) => {
    changeRows(evt.target.value, evt.target.scrollHeight);
    setValue(evt.target.value);
    setCaret(evt.target.selectionStart ?? evt.target.value.length);
    setPick(0);
  };

  const onFocus = (evt: React.FocusEvent<HTMLTextAreaElement>) => {
    const savedChat = localStorage.getItem(selectedChatPath);
    if (savedChat) {
      const savedChatAndType = JSON.parse(savedChat);
      if (savedChatAndType.isNew === !editingMessage) {
        evt.target.value = savedChatAndType.value;
        onChange(evt);
      }
    }
  };

  const handleOnBlur = (_evt: React.FocusEvent<HTMLTextAreaElement>) => {
    if (value) {
      const isNew = editingMessage ? false : true;
      localStorage.setItem(
        selectedChatPath,
        JSON.stringify({ isNew: isNew, value: value })
      );
    } else {
      localStorage.removeItem(selectedChatPath);
    }
    onBlur();
  };

  const isDisabled =
    disabled ||
    loading ||
    (value.length === 0 && !attachments) ||
    (value.length === 0 && attachments && attachments.length === 0);

  const onKeyDown = (evt: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (offered.length) {
      if (evt.key === 'ArrowDown' || evt.key === 'ArrowUp') {
        evt.preventDefault();
        const d = evt.key === 'ArrowDown' ? 1 : -1;
        setPick((p) => (p + d + offered.length) % offered.length);
        return;
      }
      if (evt.key === 'Enter' || evt.key === 'Tab') {
        evt.preventDefault();
        tag(offered[Math.min(pick, offered.length - 1)]);
        return;
      }
      if (evt.key === 'Escape') {
        evt.preventDefault();
        setDismissed(at?.start ?? null);
        return;
      }
    }
    if (evt.key === 'Enter' && !evt.shiftKey) {
      evt.preventDefault();
      if (isDisabled) return;
      const fragments = onParseFragments();
      onSendClick(fragments);
    }
  };

  const onParseFragments = () => {
    const parsedFragments = value ? parseChatInput(value) : [];
    let attachmentFragments: FragmentType[] = [];
    if (attachments && attachments.length > 0) {
      attachmentFragments = attachments.map((attachment) => {
        if (isImageLink(attachment)) {
          return { image: attachment };
        } else {
          return {
            link: attachment,
          };
        }
      });
    }
    return [...attachmentFragments, ...parsedFragments];
  };

  const onSendClick = (parsedFragments: FragmentType[]) => {
    localStorage.removeItem(selectedChatPath);
    setValue('');
    if (editingMessage) {
      onEditConfirm(parsedFragments);
      setRows(1);
    } else {
      onSend(parsedFragments);
      setRows(1);
    }
  };

  return (
    <Flex
      width="100%"
      flexDirection="column"
      overflow="visible"
      position="relative"
    >
      {offered.length > 0 && (
        <MentionList>
          {offered.map((c, i) => (
            <MentionItem
              key={c.patp}
              selected={i === Math.min(pick, offered.length - 1)}
              onMouseDown={(e) => {
                // before the textarea blurs
                e.preventDefault();
                tag(c);
              }}
              onMouseEnter={() => setPick(i)}
            >
              <Avatar
                patp={c.patp}
                avatar={c.avatar}
                size={22}
                simple
                borderRadiusOverride="5px"
                sigilColor={[c.color || '#000000', 'white']}
              />
              {c.nickname ? (
                <>
                  <Text.Custom fontWeight={500} fontSize={13} truncate>
                    {c.nickname}
                  </Text.Custom>
                  <Text.Custom fontSize={12} opacity={0.5} truncate>
                    {c.patp}
                  </Text.Custom>
                </>
              ) : (
                <Text.Custom fontWeight={500} fontSize={13} truncate>
                  {c.patp}
                </Text.Custom>
              )}
            </MentionItem>
          ))}
        </MentionList>
      )}
      <InputBox
        inputId={id}
        px={0}
        disabled={disabled}
        error={!!error}
        borderRadius={24}
        {...chatInputProps}
      >
        <Flex
          flex={1}
          flexDirection="column"
          py={2}
          px={2}
          justifyContent="flex-end"
          width="100%"
        >
          {attachments && attachments.length > 0 ? (
            <Flex
              pt="4px"
              px="4px"
              mb="12px"
              gap={8}
              flexDirection="row"
              height={attachmentHeight}
              overflowX="auto"
              overflowY="hidden"
              alignItems="flex-start"
            >
              {attachments.map((attachment: string, index: number) => {
                const { linkType } = parseMediaType(attachment);
                let block = null;
                if (linkType === 'image') {
                  block = (
                    <ImageBlock
                      mb={1}
                      minWidth={100}
                      width="fit-content"
                      showLoader
                      height={100}
                      id={`attachment-${index}`}
                      by={''}
                      image={attachment}
                    />
                  );
                } else {
                  block = (
                    <MediaBlock
                      mb={1}
                      width="fit-content"
                      minWidth={200}
                      height={100}
                      id={`attachment-${index}`}
                      url={attachment}
                    />
                  );
                }
                return (
                  <RemoveAttachmentButton
                    key={index}
                    id={`attachment-image-${index}`}
                  >
                    {block}
                    <motion.div className="chat-attachment-remove-btn">
                      <Button.Base
                        size={24}
                        borderRadius={12}
                        onClick={
                          onRemoveAttachment
                            ? (evt) => {
                                evt.stopPropagation();
                                onRemoveAttachment(index);
                              }
                            : undefined
                        }
                      >
                        <Icon name="Close" size={16} />
                      </Button.Base>
                    </motion.div>
                  </RemoveAttachmentButton>
                );
              })}
            </Flex>
          ) : null}
          {replyTo ? (
            <Flex
              mt="4px"
              mx="4px"
              mb="6px"
              gap={8}
              flexDirection="row"
              height={replyHeight}
              overflowX="hidden"
              alignItems="flex-start"
            >
              <Reply
                id={replyTo.id}
                author={replyTo.author}
                authorColor={replyTo.authorColor}
                themeMode={themeMode}
                message={replyTo.message}
                sentAt={replyTo.sentAt}
                onCancel={onCancelReply}
              />
            </Flex>
          ) : null}
          <Flex flex={1} flexDirection="row" alignItems="flex-end" gap={4}>
            <Flex>
              <Button.IconButton
                size={22}
                onClick={onAttachment}
                disabled={loading}
              >
                {loading ? (
                  <Spinner size={0} />
                ) : (
                  <Icon name="Attachment" size={20} opacity={0.5} />
                )}
              </Button.IconButton>
            </Flex>
            <ChatBox
              id={id}
              ref={inputRef}
              name="chat-input"
              placeholder="New message"
              value={value}
              tabIndex={tabIndex}
              disabled={disabled}
              style={{
                marginTop: 0,
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                height: Math.min(rows, 5) * CHAT_INPUT_LINE_HEIGHT,
              }}
              onChange={onChange}
              onFocus={onFocus}
              onBlur={handleOnBlur}
              onPaste={onPaste}
              onKeyDown={onKeyDown}
              onKeyUp={trackCaret}
              onClick={trackCaret}
            />

            <Flex>
              {editingMessage && (
                <Button.IconButton
                  mr={1}
                  disabled={false}
                  onClick={(evt) => {
                    setValue('');
                    setRows(1);
                    if (onCancelEdit) onCancelEdit(evt);
                  }}
                >
                  <Icon name="Close" size={20} opacity={0.5} />
                </Button.IconButton>
              )}
              <Button.IconButton
                disabled={isDisabled}
                onClick={(evt) => {
                  evt.stopPropagation();
                  const fragments = onParseFragments();
                  onSendClick(fragments);
                }}
              >
                <Icon
                  name={editingMessage ? 'Check' : 'ArrowRightLine'}
                  size={20}
                  opacity={0.5}
                />
              </Button.IconButton>
            </Flex>
          </Flex>
        </Flex>
      </InputBox>
    </Flex>
  );
};
