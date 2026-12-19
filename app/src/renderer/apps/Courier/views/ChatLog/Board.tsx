/**
 * A group's gallery (heap) or notebook (diary), as Realm on the phone
 * shows them: a grid of images, links and notes to self, or a list of
 * notes with their covers. Opening one shows it with its comments
 * (ThreadView); the bar at the bottom adds to it.
 */
import { useRef, useState } from 'react';
import { observer } from 'mobx-react';
import styled from 'styled-components';

import { Button, Flex, Text } from '@holium/design-system/general';

import { IuseStorage } from 'renderer/lib/useStorage';
import { ChatIPC } from 'renderer/stores/ipc';
import { ChatMessageType } from 'renderer/stores/models/chat.model';
import { useShipStore } from 'renderer/stores/ship.store';

import { ChatLogHeader } from '../../components/ChatLogHeader';

export const boardKindOf = (path?: string): 'heap' | 'diary' | null => {
  const m = path?.match(/\/chats\/(heap|diary)\//);
  return m ? (m[1] as 'heap' | 'diary') : null;
};

/** A post's text, plain, for a tile or an excerpt. */
const textOf = (m: ChatMessageType) =>
  m.contents
    .map((c: any) => {
      const [k, v] =
        Object.entries(c).find(([key]) => key !== 'metadata') ?? [];
      if (!k || k === 'image') return '';
      if (k === 'break') return '\n';
      return typeof v === 'string' ? v : '';
    })
    .join('')
    .trim();

const imageOf = (m: ChatMessageType): string | undefined => {
  const meta: any = (m.contents[0] as any)?.metadata;
  if (meta?.image) return meta.image;
  const img: any = m.contents.find((c: any) => c.image);
  return img?.image;
};

const linkOf = (m: ChatMessageType): string | undefined =>
  (m.contents.find((c: any) => c.link) as any)?.link;

export const titleOfPost = (m: ChatMessageType): string =>
  (m.contents[0] as any)?.metadata?.title ?? '';

const when = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year:
      new Date(ms).getFullYear() === new Date().getFullYear()
        ? undefined
        : 'numeric',
  });

const Scroll = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 4px 2px 12px;
`;

const Grid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 8px;
`;

const Tile = styled.button`
  position: relative;
  aspect-ratio: 1;
  border: none;
  border-radius: 8px;
  overflow: hidden;
  padding: 0;
  cursor: pointer;
  background: rgba(var(--rlm-overlay-hover-rgba));
  color: rgba(var(--rlm-text-rgba));
  text-align: left;
  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .text {
    padding: 10px;
    font-size: 13px;
    line-height: 1.35;
    white-space: pre-wrap;
    overflow: hidden;
    height: 100%;
    word-break: break-word;
  }
  .link {
    color: rgba(var(--rlm-accent-rgba));
  }
  .count {
    position: absolute;
    right: 6px;
    bottom: 6px;
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 8px;
    background: rgba(0, 0, 0, 0.55);
    color: white;
  }
  &:hover {
    filter: brightness(0.95);
  }
`;

const Note = styled.button`
  display: flex;
  gap: 12px;
  width: 100%;
  border: none;
  background: none;
  padding: 10px 6px;
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.08);
  cursor: pointer;
  text-align: left;
  color: rgba(var(--rlm-text-rgba));
  border-radius: 6px;
  img {
    width: 64px;
    height: 64px;
    border-radius: 6px;
    object-fit: cover;
    flex: none;
  }
  &:hover {
    background: rgba(var(--rlm-overlay-hover-rgba));
  }
`;

const Field = styled.input`
  width: 100%;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid rgba(var(--rlm-text-rgba), 0.15);
  background: rgba(var(--rlm-input-rgba));
  color: rgba(var(--rlm-text-rgba));
  font-size: 14px;
  outline: none;
  &:focus {
    border-color: rgba(var(--rlm-accent-rgba));
  }
`;

const Area = styled.textarea`
  width: 100%;
  min-height: 160px;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid rgba(var(--rlm-text-rgba), 0.15);
  background: rgba(var(--rlm-input-rgba));
  color: rgba(var(--rlm-text-rgba));
  font-size: 14px;
  font-family: inherit;
  line-height: 1.45;
  resize: vertical;
  outline: none;
  &:focus {
    border-color: rgba(var(--rlm-accent-rgba));
  }
`;

const URL_RE = /^https?:\/\/\S+$/;

/** Lines of text as fragments: links stay links, lines keep their breaks. */
const lineFragments = (text: string) => {
  const out: any[] = [];
  text.split('\n').forEach((line, i) => {
    if (i) out.push({ break: null });
    line.split(/(https?:\/\/[^\s<>"]+)/).forEach((part) => {
      if (!part) return;
      out.push(URL_RE.test(part) ? { link: part } : { plain: part });
    });
  });
  return out;
};

type Props = {
  path: string;
  isMuted: boolean;
  isStandaloneChat: boolean;
  storage: IuseStorage;
};

const BoardPresenter = ({
  path,
  isMuted,
  isStandaloneChat,
  storage,
}: Props) => {
  const { chatStore, friends } = useShipStore();
  const { selectedChat, setSubroute, chatLoader } = chatStore;
  const kind = boardKindOf(path);
  const [composing, setComposing] = useState(false);
  const [title, setTitle] = useState('');
  const [cover, setCover] = useState('');
  const [body, setBody] = useState('');
  const [image, setImage] = useState<{ url: string; w: number; h: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  if (!selectedChat || !kind) return null;
  // newest first, as Tlon shows them
  const posts = selectedChat.messages
    .filter((m) => !m.pending || m.contents.length)
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt);
  const isGallery = kind === 'heap';
  const name = (patp: string) =>
    friends.getContactAvatarMetadata(patp).nickname || patp;

  const reset = () => {
    setComposing(false);
    setTitle('');
    setCover('');
    setBody('');
    setImage(undefined);
    setError('');
  };

  const pickImage = async (file?: File) => {
    if (!file) return;
    setError('');
    try {
      const url = await storage.upload(file);
      const dims = await new Promise<{ w: number; h: number }>((res) => {
        const img = new Image();
        img.onload = () => res({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => res({ w: 0, h: 0 });
        img.src = URL.createObjectURL(file);
      });
      if (isGallery) setImage({ url, ...dims });
      else setCover(url);
    } catch (e: any) {
      setError(e?.message || 'The upload failed.');
    }
  };

  const post = async () => {
    setBusy(true);
    setError('');
    try {
      if (isGallery) {
        const frags: any[] = [];
        if (image)
          frags.push({
            image: image.url,
            metadata: { width: String(image.w), height: String(image.h) },
          });
        if (body.trim()) frags.push(...lineFragments(body.trim()));
        if (!frags.length) return;
        await ChatIPC.addBoardPost(path, {
          paragraphs: [frags],
          title: title.trim() || undefined,
        });
      } else {
        if (!title.trim() || !body.trim()) {
          setError('A note needs a title and some text.');
          return;
        }
        await ChatIPC.addBoardPost(path, {
          paragraphs: body
            .split(/\n{2,}/)
            .map((p) => p.trim())
            .filter(Boolean)
            .map(lineFragments),
          title: title.trim(),
          image: cover.trim() || undefined,
        });
      }
      reset();
    } catch (e: any) {
      setError(e?.message || 'Your ship didn’t take it. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const canPost = isGallery
    ? !!image || !!body.trim()
    : !!title.trim() && !!body.trim();

  return (
    <Flex flex={1} height="100%" width="100%" flexDirection="column">
      <ChatLogHeader
        path={path}
        isMuted={isMuted}
        isStandaloneChat={isStandaloneChat}
        hasMenu
        onBack={() => setSubroute('inbox')}
      />
      {composing ? (
        <Flex
          flex={1}
          flexDirection="column"
          gap={10}
          p={isStandaloneChat ? '12px' : '4px 2px'}
          overflowY="auto"
        >
          <Text.Custom fontWeight={600} fontSize={15}>
            {isGallery ? 'Add to the gallery' : 'New note'}
          </Text.Custom>
          <Field
            placeholder={isGallery ? 'Title (optional)' : 'Title'}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
          {isGallery ? (
            image ? (
              <Flex alignItems="center" gap={8}>
                <img
                  src={image.url}
                  alt=""
                  style={{ maxHeight: 120, maxWidth: 200, borderRadius: 6 }}
                />
                <Button.TextButton onClick={() => setImage(undefined)}>
                  Remove
                </Button.TextButton>
              </Flex>
            ) : null
          ) : (
            <Field
              placeholder="Cover image address (optional)"
              value={cover}
              onChange={(e) => setCover(e.target.value)}
            />
          )}
          <Area
            placeholder={
              isGallery
                ? 'A link, or some text'
                : 'Write your note. A blank line starts a new paragraph.'
            }
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              pickImage(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {error && (
            <Text.Custom fontSize={13} color="intent-alert">
              {error}
            </Text.Custom>
          )}
          <Flex gap={8} alignItems="center">
            <Button.TextButton
              disabled={!storage.canUpload || storage.uploading}
              title={storage.canUpload ? undefined : storage.why}
              onClick={() => fileRef.current?.click()}
            >
              {storage.uploading
                ? 'Uploading…'
                : isGallery
                ? 'Upload an image'
                : 'Upload a cover'}
            </Button.TextButton>
            <Flex flex={1} />
            <Button.TextButton onClick={reset}>Cancel</Button.TextButton>
            <Button.Primary
              disabled={!canPost || busy || storage.uploading}
              onClick={post}
            >
              {busy ? 'Posting…' : isGallery ? 'Add' : 'Publish'}
            </Button.Primary>
          </Flex>
        </Flex>
      ) : (
        <>
          <Scroll style={{ padding: isStandaloneChat ? 12 : undefined }}>
            {posts.length === 0 ? (
              <Text.Custom opacity={0.5} fontSize={14} p={3} textAlign="center">
                {chatLoader.isLoading
                  ? 'Loading…'
                  : isGallery
                  ? 'Nothing in this gallery yet.'
                  : 'No notes in this notebook yet.'}
              </Text.Custom>
            ) : isGallery ? (
              <Grid>
                {posts.map((m) => {
                  const img = imageOf(m);
                  const link = linkOf(m);
                  const text = titleOfPost(m) || textOf(m);
                  return (
                    <Tile
                      key={m.id}
                      title={`${name(m.sender)} · ${when(m.createdAt)}`}
                      onClick={() => selectedChat.openThread(m.id)}
                    >
                      {img ? (
                        <img src={img} alt={text} loading="lazy" />
                      ) : (
                        <div className={link ? 'text link' : 'text'}>
                          {text || link}
                        </div>
                      )}
                      {!!m.threadCount && (
                        <span className="count">💬 {m.threadCount}</span>
                      )}
                    </Tile>
                  );
                })}
              </Grid>
            ) : (
              posts.map((m) => {
                const img = imageOf(m);
                const excerpt = textOf(m).replace(/\s+/g, ' ').slice(0, 160);
                return (
                  <Note
                    key={m.id}
                    onClick={() => selectedChat.openThread(m.id)}
                  >
                    {img && <img src={img} alt="" loading="lazy" />}
                    <Flex flexDirection="column" gap={3} minWidth={0}>
                      <Text.Custom fontWeight={600} fontSize={15}>
                        {titleOfPost(m) || 'Untitled'}
                      </Text.Custom>
                      <Text.Custom fontSize={12} opacity={0.55}>
                        {name(m.sender)} · {when(m.createdAt)}
                        {m.threadCount
                          ? ` · ${m.threadCount} comment${
                              m.threadCount === 1 ? '' : 's'
                            }`
                          : ''}
                      </Text.Custom>
                      {excerpt && (
                        <Text.Custom fontSize={13} opacity={0.75}>
                          {excerpt}
                        </Text.Custom>
                      )}
                    </Flex>
                  </Note>
                );
              })
            )}
          </Scroll>
          <Flex
            p={isStandaloneChat ? '12px' : '8px 0 0'}
            justifyContent="flex-end"
          >
            <Button.Primary onClick={() => setComposing(true)}>
              {isGallery ? 'Add to gallery' : 'New note'}
            </Button.Primary>
          </Flex>
        </>
      )}
    </Flex>
  );
};

export const Board = observer(BoardPresenter);
