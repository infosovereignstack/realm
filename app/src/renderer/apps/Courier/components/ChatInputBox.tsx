import {
  ClipboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  ChatInput,
  MentionCandidate,
  setShipLabel,
} from '@holium/design-system/blocks';
import { Box } from '@holium/design-system/general';

import { FileUploadParams } from 'os/services/ship/ship.service';
import { useFileUpload } from 'renderer/lib/useFileUpload';
import { IuseStorage } from 'renderer/lib/useStorage';
import { ShipIPC } from 'renderer/stores/ipc';
import { ChatMessageType } from 'renderer/stores/models/chat.model';
import { useShipStore } from 'renderer/stores/ship.store';

type CourierInputProps = {
  replyTo?: any;
  storage: IuseStorage;
  selectedChatPath: string;
  editMessage?: ChatMessageType | null;
  themeMode: 'light' | 'dark';
  onSend: (fragments: any[]) => void;
  onAttachmentChange: (attachmentCount: number) => void;
  onCancelEdit?: (evt: React.MouseEvent<HTMLButtonElement>) => void;
  onCancelReply?: () => void;
  onEditConfirm: (fragments: any[]) => void;
};

export const ChatInputBox = ({
  replyTo,
  storage,
  selectedChatPath,
  editMessage,
  themeMode,
  onSend,
  onEditConfirm,
  onCancelEdit,
  onCancelReply,
  onAttachmentChange,
}: CourierInputProps) => {
  const [isFocused, setIsFocused] = useState(false);

  const mentions = useMentionCandidates();
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string>();

  const [attachments, setAttachment] = useState<string[]>([]);
  const mediaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (replyTo) {
      setIsFocused(true);
    }
  }, [replyTo]);

  const { canUpload, promptUpload } = useFileUpload({ storage });
  useEffect(() => {
    // send attachment count to parent
    onAttachmentChange(attachments.length);
  }, [attachments]);

  const uploadFile = useCallback(
    async (params: FileUploadParams) => {
      setIsUploading(true);
      setUploadError('');

      try {
        const data = await ShipIPC.uploadFileAnon(params);
        if (!data) throw new Error('Failed upload, please try again.');
        if (data.error) throw new Error(data.error);

        setAttachment([...attachments, data.Location]);
      } catch (e: string | any) {
        setUploadError(
          typeof e === 'string'
            ? e
            : e?.message || 'Failed upload, please try again.'
        );
      } finally {
        setIsUploading(false);
      }
    },
    [attachments]
  );

  const onAttachment = () => {
    if (!mediaRef.current) return;
    promptUpload(mediaRef.current)
      .then((file: File) => {
        const params: FileUploadParams = {
          source: 'file',
          content: window.electron.app.getPathForFile(file),
          contentType: file.type,
        };
        uploadFile(params);
      })
      .catch((e) => console.error(e));
  };

  const onPaste = useCallback(
    async (evt: ClipboardEvent<HTMLTextAreaElement>) => {
      try {
        if (!canUpload) return;
        const fileReader = new FileReader();
        const clipboardItems = await navigator.clipboard.read();
        if (!clipboardItems || clipboardItems.length === 0) return;
        const clipboardItem = clipboardItems[0];
        if (!clipboardItem.types || clipboardItem.types.length === 0) return;
        const type = clipboardItem.types[0];
        if (type.startsWith('image/')) {
          evt.preventDefault();
          evt.stopPropagation();
          const blob = await clipboardItem.getType(type);
          // we can now use blob here
          // const content = await blob.text();
          fileReader.addEventListener('loadend', () => {
            // reader.result contains the contents of blob as a data url
            const dataUrl = fileReader.result;
            if (dataUrl && typeof dataUrl === 'string') {
              const base64 = dataUrl.substring(dataUrl.indexOf(',') + 1);
              const params: FileUploadParams = {
                source: 'buffer',
                content: base64,
                contentType: type,
              };
              uploadFile(params);
            }
          });
          fileReader.readAsDataURL(blob);
        }
      } catch (err) {
        console.error(err);
      }
    },
    [canUpload, uploadFile]
  );

  return (
    <Box
      initial={{
        opacity: 0,
      }}
      animate={{ opacity: 1 }}
      transition={{
        // delay: 0.2,
        duration: 0.1,
      }}
      onAnimationComplete={() => setIsFocused(true)}
    >
      <div ref={mediaRef} style={{ display: 'none' }}></div>
      <ChatInput
        id="chat-log-input"
        selectedChatPath={selectedChatPath}
        replyTo={replyTo}
        isFocused={isFocused}
        loading={isUploading}
        onSend={(fragments) => {
          onSend(fragments);
          setAttachment([]);
        }}
        themeMode={themeMode}
        attachments={attachments}
        onAttachment={onAttachment}
        onRemoveAttachment={(index: number) => {
          const newAttachments = [...attachments];
          newAttachments.splice(index, 1);
          setAttachment(newAttachments);
        }}
        error={uploadError}
        onPaste={onPaste}
        editingMessage={editMessage?.contents}
        onEditConfirm={onEditConfirm}
        onCancelEdit={onCancelEdit}
        onCancelReply={onCancelReply}
        onBlur={() => setIsFocused(false)}
        mentions={mentions}
      />
    </Box>
  );
};

/**
 * Who can be tagged in the open chat: its members first, then everyone
 * known. Also makes tags read as the name the user knows someone by.
 */
export function useMentionCandidates(): MentionCandidate[] {
  const { chatStore, friends } = useShipStore();
  useEffect(() => {
    setShipLabel((patp) => {
      const nick = friends.getContactAvatarMetadata(patp).nickname;
      return nick ? `@${nick}` : patp;
    });
  }, []);
  const chat = chatStore.selectedChat;
  return useMemo<MentionCandidate[]>(() => {
    const our = window.ship;
    const seen = new Set<string>();
    const out: MentionCandidate[] = [];
    const add = (patp: string) => {
      if (!patp || patp === our || seen.has(patp)) return;
      seen.add(patp);
      const c = friends.getContactAvatarMetadata(patp);
      out.push({
        patp,
        nickname: c.nickname || undefined,
        avatar: c.avatar || undefined,
        color: c.color,
      });
    };
    chat?.peers.forEach((p) => add(p.ship));
    friends.all.forEach((f) => add(f.patp));
    return out;
  }, [chat?.path, chat?.peers.length, friends.all.length]);
}
