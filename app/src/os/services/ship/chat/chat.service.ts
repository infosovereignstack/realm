import log from 'electron-log';
import { preSig } from '@urbit/aura';
import Database from 'better-sqlite3-multiple-ciphers';

import { InvitePermissionType } from 'renderer/stores/models/chat.model';

import AbstractService, { ServiceOptions } from '../../abstract.service';
import { APIConnection } from '../../api';
import { ChatDB, chatDBPreload } from './chat.db';
import { ChatPathMetadata, ChatPathType, ChatUpdateTypes } from './chat.types';
import {
  boardKindOf,
  clubPath,
  dmPath,
  dot,
  essay,
  fragmentsToStory,
  newClubId,
  newWritId,
  parseReactId,
  pathRow,
  peerRow,
  redotWrit,
  sig,
  unifiedToGlyph,
  Whom,
  whomOfPath,
} from './tlon';

export class ChatService extends AbstractService<ChatUpdateTypes> {
  public chatDB?: ChatDB;
  constructor(options?: ServiceOptions, db?: Database) {
    super('chatService', options);
    if (options?.preload) {
      return;
    }
    this.chatDB = new ChatDB({ preload: false, db });
    if (options?.verbose) {
      log.info('chat.service.ts:', 'Constructed.');
    }
    this.sendUpdate({ type: 'init', payload: this.chatDB.getChatList() });
  }

  async init() {
    return this.chatDB?.init();
  }

  reset(): void {
    super.removeHandlers();
    this.chatDB?.reset();
  }

  private _conduit() {
    return APIConnection.getInstance().conduit;
  }

  private _our(): string {
    return this.chatDB?._ourShip() ?? preSig(this._conduit().ship);
  }

  private _whom(path: string): Whom {
    const whom = whomOfPath(path);
    if (!whom) throw new Error(`Not a Tlon chat: ${path}`);
    return whom;
  }

  /** A %chat writ delta, or a %channels post action, for one message. */
  private async _pokeMessage(
    whom: Whom,
    msgId: string,
    writDelta: any,
    postAction: any
  ) {
    if (whom.kind === 'dm') {
      return this._conduit().poke({
        app: 'chat',
        mark: 'chat-dm-action-2',
        json: {
          ship: whom.ship,
          diff: { id: redotWrit(msgId), delta: writDelta },
        },
      });
    }
    if (whom.kind === 'club') {
      return this._conduit().poke({
        app: 'chat',
        mark: 'chat-club-action-2',
        json: {
          id: whom.id,
          diff: {
            uid: '0v4',
            delta: { writ: { id: redotWrit(msgId), delta: writDelta } },
          },
        },
      });
    }
    return this._pokeChannel(whom.nest, { post: postAction });
  }

  private _pokeChannel(nest: string, action: any) {
    return this._conduit().poke({
      app: 'channels',
      mark: 'channel-action-2',
      json: { channel: { nest, action } },
    });
  }

  private _pokeClub(id: string, delta: any) {
    return this._conduit().poke({
      app: 'chat',
      mark: 'chat-club-action-2',
      json: { id, diff: { uid: '0v4', delta } },
    });
  }

  /** The Tlon cite for the Realm message a reply quotes. */
  private _cite(whom: Whom, msgId: string) {
    if (whom.kind === 'channel') {
      return { chan: { nest: whom.nest, where: `/msg/${dot(msgId)}` } };
    }
    const nest = whom.kind === 'dm' ? `chat/${whom.ship}` : `chat/${whom.id}`;
    return { chan: { nest, where: `/msg/${redotWrit(msgId)}` } };
  }

  async sendMessage(path: string, fragments: any[]) {
    const whom = this._whom(path);
    const first = fragments[0];
    if (first?.content?.react !== undefined) {
      const target = first['reply-to']?.['msg-id'];
      if (!target) throw new Error('A reaction needs a message');
      await this._react(whom, target, first.content.react);
      return { path, pending: true, content: fragments };
    }
    const replyId = fragments.find((f) => f?.['reply-to']?.['msg-id'])?.[
      'reply-to'
    ]['msg-id'];
    const story = fragmentsToStory(
      fragments,
      replyId ? this._cite(whom, replyId) : undefined
    );
    const sent = Date.now();
    const post = essay(story, this._our(), sent);
    if (whom.kind === 'dm') {
      // A DM someone opened with us waits for our yes; sending is one.
      await this._conduit()
        .poke({
          app: 'chat',
          mark: 'chat-dm-rsvp',
          json: { ship: whom.ship, ok: true },
        })
        .catch(() => undefined);
    }
    await this._pokeMessage(
      whom,
      newWritId(this._our(), sent),
      { add: { essay: post, time: null } },
      { add: post }
    );
    return { path, pending: true, content: fragments };
  }

  /** A reply in [parentId]'s thread, as Tlon's clients send one. */
  /**
   * Adds to a gallery (an image, link or text) or publishes a note (a
   * title, cover and paragraphs), as Tlon's clients write them.
   */
  async addBoardPost(
    path: string,
    post: { paragraphs: any[][]; title?: string; image?: string }
  ) {
    const whom = this._whom(path);
    const kind = boardKindOf(path);
    if (whom.kind !== 'channel' || !kind) {
      throw new Error('Not a gallery or notebook');
    }
    // each paragraph its own verse, as Tlon's notebook editor writes them
    const story = post.paragraphs.flatMap((p) =>
      fragmentsToStory(p.map((f) => (f.content ? f : { content: f })))
    );
    await this._pokeChannel(whom.nest, {
      post: {
        add: essay(story, this._our(), Date.now(), `/${kind}`, {
          title: post.title,
          image: post.image,
        }),
      },
    });
  }

  /**
   * What's unread, per conversation, as Tlon's %activity counts it (the
   * same counts Tlon's apps and Realm on the phone show). Null if the
   * ship didn't answer.
   */
  async getUnreads(): Promise<Record<string, number> | null> {
    let act: Record<string, any> | null = null;
    try {
      act = await this._conduit().scry({
        app: 'activity',
        path: '/v4/activity',
      });
    } catch {
      return null;
    }
    if (!act || typeof act !== 'object') return null;
    const out: Record<string, number> = {};
    for (const [src, sum] of Object.entries<any>(act)) {
      let path: string | null = null;
      if (src.startsWith('ship/')) path = dmPath(src.slice(5));
      else if (src.startsWith('club/')) path = clubPath(src.slice(5));
      else if (src.startsWith('channel/'))
        path = this.chatDB?.channelPathOf(src.slice(8)) ?? null;
      if (path) out[path] = Math.max(0, Number(sum?.count ?? 0) || 0);
    }
    return out;
  }

  /** Tells %activity a conversation has been read, threads too (every device). */
  async markRead(path: string) {
    const whom = this._whom(path);
    const source =
      whom.kind === 'dm'
        ? { dm: { ship: whom.ship } }
        : whom.kind === 'club'
        ? { dm: { club: whom.id } }
        : { channel: { nest: whom.nest, group: whom.group } };
    await this._conduit().poke({
      app: 'activity',
      mark: 'activity-action',
      json: { read: { source, action: { all: { time: null, deep: true } } } },
    });
  }

  async sendThreadReply(path: string, parentId: string, fragments: any[]) {
    const whom = this._whom(path);
    const story = fragmentsToStory(fragments);
    const sent = Date.now();
    const our = this._our();
    const memo = { content: story, author: our, sent };
    if (whom.kind === 'channel') {
      await this._pokeChannel(whom.nest, {
        post: {
          reply: {
            id: dot(parentId),
            action: { add: { ...memo, blob: null } },
          },
        },
      });
    } else {
      await this._pokeMessage(
        whom,
        parentId,
        {
          reply: {
            id: newWritId(our, sent),
            meta: null,
            delta: {
              add: { memo, 'reply-essay': { ...memo, blob: null }, time: null },
            },
          },
        },
        null
      );
    }
    return { path, parentId, sent };
  }

  // %channels' c-react names the reacting ship `ship`; %chat's writ
  // deltas name it `author`. With `author`, %channels drops the poke.
  private async _react(whom: Whom, msgId: string, unified: string) {
    const react = unifiedToGlyph(unified);
    const thread = this.chatDB?.describeMessage(msgId)?.threadParent;
    if (whom.kind === 'channel') {
      if (thread) {
        return this._pokeChannel(whom.nest, {
          post: {
            reply: {
              id: dot(thread),
              action: {
                'add-react': { id: dot(msgId), ship: this._our(), react },
              },
            },
          },
        });
      }
      return this._pokeChannel(whom.nest, {
        post: { 'add-react': { id: dot(msgId), ship: this._our(), react } },
      });
    }
    const delta = { 'add-react': { author: this._our(), react } };
    if (thread) {
      return this._pokeMessage(
        whom,
        thread,
        { reply: { id: redotWrit(msgId), meta: null, delta } },
        null
      );
    }
    return this._pokeMessage(whom, msgId, delta, null);
  }

  private async _unreact(whom: Whom, msgId: string) {
    if (whom.kind === 'channel') {
      return this._pokeChannel(whom.nest, {
        post: { 'del-react': { id: dot(msgId), ship: this._our() } },
      });
    }
    return this._pokeMessage(whom, msgId, { 'del-react': this._our() }, null);
  }

  async toggleMutedChat(path: string, mute: boolean) {
    this.chatDB?.setMuted(path, mute);
  }

  async setPinnedMessage(path: string, msgId: string) {
    const whom = this._whom(path);
    if (whom.kind === 'channel') {
      await this._pokeChannel(whom.nest, { order: [dot(msgId)] });
    }
    this.chatDB?.setPinnedMessageLocally(path, msgId);
  }

  async clearPinnedMessage(path: string) {
    const whom = this._whom(path);
    if (whom.kind === 'channel') {
      await this._pokeChannel(whom.nest, { order: [] });
    }
    this.chatDB?.setPinnedMessageLocally(path, null);
  }

  async editMessage(path: string, msgId: string, fragments: any[]) {
    const whom = this._whom(path);
    if (whom.kind !== 'channel') {
      throw new Error('Tlon does not edit direct messages');
    }
    const old = this.chatDB?.getChatMessage(msgId);
    const replyId = old?.replyToMsgId;
    const story = fragmentsToStory(
      fragments.map((f) => (f.content ? f : { content: f })),
      replyId ? this._cite(whom, replyId) : undefined
    );
    await this._pokeChannel(whom.nest, {
      post: {
        edit: {
          id: dot(msgId),
          essay: (() => {
            const kind = boardKindOf(path);
            const m: any = old?.contents?.[0]?.metadata ?? {};
            return essay(
              story,
              this._our(),
              old?.createdAt ?? Date.now(),
              kind ? `/${kind}` : '/chat',
              kind ? { title: m.title, image: m.image } : null
            );
          })(),
        },
      },
    });
  }

  async deleteMessage(path: string, msgId: string) {
    const whom = this._whom(path);
    const react = parseReactId(msgId);
    if (react) return this._unreact(whom, react.msgId);
    const info = this.chatDB?.describeMessage(msgId);
    if (!info) {
      // A reaction not yet echoed back: `${emoji}-${~ship}`.
      const dash = msgId.lastIndexOf('-~');
      if (dash > 0) {
        const parent = this.chatDB?.findOurReact(path, msgId.slice(0, dash));
        if (parent) return this._unreact(whom, parent);
      }
      return undefined;
    }
    if (info.isReact) return this._unreact(whom, info.replyTo['msg-id']);
    if (info.threadParent) {
      if (whom.kind === 'channel') {
        return this._pokeChannel(whom.nest, {
          post: {
            reply: { id: dot(info.threadParent), action: { del: dot(msgId) } },
          },
        });
      }
      return this._pokeMessage(
        whom,
        info.threadParent,
        { reply: { id: redotWrit(msgId), meta: null, delta: { del: null } } },
        null
      );
    }
    return this._pokeMessage(whom, msgId, { del: null }, { del: dot(msgId) });
  }

  /** Tlon keeps every message; this only forgets them on this computer. */
  async clearChatBacklog(path: string) {
    this.chatDB?.clearLocalMessages(path);
  }

  async createChat(
    peers: string[],
    type: ChatPathType,
    metadata: ChatPathMetadata
  ) {
    const our = this._our();
    const others = Array.from(new Set(peers.map(sig))).filter((p) => p !== our);
    const now = Date.now();
    if (type === 'dm' || type === 'self' || others.length <= 1) {
      const ship = others[0] ?? our;
      const path = dmPath(ship);
      if (!this.chatDB?.getChat(path)) {
        this.chatDB?.addLocalPath(
          pathRow(
            path,
            'dm',
            { ...metadata, title: ship, peer: ship, creator: our },
            now
          ),
          [
            peerRow(path, our, 'host', now),
            ...(ship === our ? [] : [peerRow(path, ship, 'member', now)]),
          ]
        );
      }
      return { path };
    }
    if (type === 'space') {
      throw new Error("A space's chats are its group's chat channels");
    }
    const id = newClubId();
    await this._conduit().poke({
      app: 'chat',
      mark: 'chat-club-create',
      json: { id, hive: others },
    });
    await this._pokeClub(id, {
      meta: {
        title: metadata.title ?? '',
        description: metadata.description ?? '',
        image: metadata.image ?? '',
        cover: '',
      },
    }).catch((e) => log.warn('club meta', e));
    const path = clubPath(id);
    this.chatDB?.addLocalPath(
      pathRow(path, 'group', { ...metadata, creator: our }, now),
      [our, ...others].map((s) =>
        peerRow(path, s, s === our ? 'host' : 'member', now)
      )
    );
    return { path };
  }

  async togglePinnedChat(path: string, pinned: boolean) {
    this.chatDB?.setPinned(path, pinned);
  }

  async editChatMetadata(
    path: string,
    metadata: ChatPathMetadata,
    _invites: InvitePermissionType,
    _peersGetBacklog: boolean,
    _expiresDuration: number
  ) {
    const whom = this._whom(path);
    if (whom.kind === 'club') {
      await this._pokeClub(whom.id, {
        meta: {
          title: metadata.title ?? '',
          description: metadata.description ?? '',
          image: metadata.image ?? '',
          cover: '',
        },
      });
    }
    this.chatDB?.updateLocalMetadata(path, metadata);
  }

  async addPeerToChat(path: string, ship: string, _host?: string) {
    const whom = this._whom(path);
    if (whom.kind !== 'club') {
      throw new Error('Only group chats take new members here');
    }
    if (sig(ship) === this._our()) {
      await this._pokeClub(whom.id, { team: { ship: this._our(), ok: true } });
    } else {
      await this._pokeClub(whom.id, {
        hive: { by: this._our(), for: sig(ship), add: true },
      });
    }
    this.chatDB?.addLocalPeer(path, sig(ship));
  }

  async removePeerFromChat(path: string, ship: string) {
    const whom = this._whom(path);
    if (whom.kind !== 'club') {
      throw new Error('Only group chats remove members here');
    }
    await this._pokeClub(whom.id, {
      hive: { by: this._our(), for: sig(ship), add: false },
    });
    this.chatDB?.removeLocalPeer(path, sig(ship));
  }

  async leaveChat(path: string) {
    const whom = this._whom(path);
    try {
      if (whom.kind === 'club') {
        await this._pokeClub(whom.id, {
          team: { ship: this._our(), ok: false },
        });
      } else if (whom.kind === 'dm') {
        await this._conduit().poke({
          app: 'chat',
          mark: 'chat-dm-rsvp',
          json: { ship: whom.ship, ok: false },
        });
      } else {
        await this._pokeChannel(whom.nest, { leave: null });
      }
    } catch (err) {
      log.error('leaveChat', err);
      throw new Error('Failed to leave chat');
    }
    this.chatDB?.removeLocalPath(path);
  }
}

export default ChatService;

// Generate preload
export const chatServicePreload = ChatService.preload(
  new ChatService({ preload: true })
);

export const chatPreload = {
  ...chatServicePreload,
  ...chatDBPreload,
};
