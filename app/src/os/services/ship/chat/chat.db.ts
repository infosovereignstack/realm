import log from 'electron-log';
import { preSig } from '@urbit/aura';

import AbstractDataAccess, {
  DataAccessContructorParams,
} from '../../abstract.db';
import { APIConnection } from '../../api';
import { CHAT_TABLES } from './chat.schema';
import { ChatUpdateTypes, MessagesRow, PathsRow, PeersRow } from './chat.types';
import {
  authorOf,
  channelPath,
  CHAT_PATH_SQL,
  CiteRef,
  clubPath,
  dmPath,
  isShownNest,
  localId,
  messageRows,
  pathRow,
  peerRow,
  reactId,
  reactRow,
  sig,
  storyToFragments,
  undot,
  Whom,
  whomOfPath,
} from './tlon';

interface ChatRow {
  id: number;
  app: string;
  path: string;
  type: string;
  title: string;
  content: string;
  image: string;
  buttons: any;
  link: string;
  metadata: any;
  createdAt: number;
  updatedAt: number;
  readAt: number | null;
  read: boolean;
  dismissedAt: number | null;
  dismissed: boolean;
}

export class ChatDB extends AbstractDataAccess<ChatRow, ChatUpdateTypes> {
  constructor(params: DataAccessContructorParams) {
    params.name = 'chatDB';
    super(params);
    if (params.preload) return;
    this._onError = this._onError.bind(this);
    this._onChatEvent = this._onChatEvent.bind(this);
    this._onChannelEvent = this._onChannelEvent.bind(this);
    this.init = this.init.bind(this);
  }

  // The ship we are, with its sig.
  private our = '';
  // The scry path version each history kind answered to, once probed.
  private historyVersion = new Map<string, string>();
  // nest -> group flag, for every chat channel of our groups.
  private nestGroup = new Map<string, string>();
  private listSync: Promise<void> | null = null;

  async init() {
    const conduit = APIConnection.getInstance().conduit;
    this.our = preSig(conduit.ship);
    this._dropOldChats();
    conduit.watch({
      app: 'chat',
      path: '/v4',
      onEvent: this._onChatEvent,
      onError: this._onError,
    });
    conduit.watch({
      app: 'channels',
      path: '/v4',
      onEvent: this._onChannelEvent,
      onError: this._onError,
    });
    conduit.watch({
      app: 'groups',
      path: '/v1/groups',
      // members come and go all day in big groups; refresh once things settle
      onEvent: () => {
        this.unknownNests.clear();
        this._syncListSoon();
      },
      onError: this._onError,
    });
    await this._syncList();
    this.sendUpdate({ type: 'init', payload: this.getChatList() });
    // Each conversation's newest messages, so the inbox shows them.
    this._backfillAll();
    return;
  }

  protected mapRow(row: any): ChatRow {
    return {
      id: row.id,
      app: row.app,
      path: row.path,
      type: row.type,
      title: row.title,
      content: row.content,
      image: row.image,
      buttons: row.buttons ? JSON.parse(row.buttons) : null,
      link: row.link,
      metadata: row.metadata ? JSON.parse(row.metadata) : null,
      createdAt: row['created-at'],
      updatedAt: row['updated-at'],
      readAt: row['read-at'],
      read: row.read === 1,
      dismissedAt: row['dismissed-at'],
      dismissed: row.dismissed === 1,
    };
  }

  //
  // Tlon: the conversations we are in
  //

  /** Realm's own chat agents kept their rows here; they are gone. */
  private _dropOldChats() {
    if (!this.db?.open) return;
    const keep = CHAT_PATH_SQL('path');
    this.db.exec(`
      DELETE FROM ${CHAT_TABLES.MESSAGES} WHERE NOT ${keep};
      DELETE FROM ${CHAT_TABLES.PATHS} WHERE NOT ${keep};
      DELETE FROM ${CHAT_TABLES.PEERS} WHERE NOT ${keep};
      DELETE FROM ${CHAT_TABLES.PATHS_FLAGS} WHERE NOT ${keep};
      DELETE FROM ${CHAT_TABLES.DELETE_LOGS};
    `);
  }

  /** A channel's path, if it's one of ours (for %activity's sources). */
  channelPathOf(nest: string): string | null {
    const group = this.nestGroup.get(nest);
    return group ? channelPath(group, nest) : null;
  }

  private async _scry(app: string, path: string): Promise<any> {
    try {
      return await APIConnection.getInstance().conduit.scry({ app, path });
    } catch (e) {
      return undefined;
    }
  }

  // Channels we heard from that no group of ours lists, already looked for.
  private unknownNests = new Set<string>();
  /** A channel we don't know: look for it once, not on every message. */
  private _unknownNest(nest: string) {
    if (this.unknownNests.has(nest)) return;
    this.unknownNests.add(nest);
    this._syncListSoon();
  }

  private syncTimer: any = null;
  private _syncListSoon() {
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => this._syncList(), 3000);
  }

  private _syncList(): Promise<void> {
    if (!this.listSync) {
      this.listSync = this._doSyncList().finally(() => {
        this.listSync = null;
      });
    }
    return this.listSync;
  }

  private async _doSyncList() {
    if (!this.db?.open) return;
    const now = Date.now();
    const seen = new Set<string>();

    const dms: string[] = (await this._scry('chat', '/dm')) ?? [];
    const invited: string[] = (await this._scry('chat', '/dm/invited')) ?? [];
    for (const ship of [...dms, ...invited]) {
      const path = dmPath(ship);
      seen.add(path);
      this._ensureDm(path, sig(ship), now);
    }

    const clubs: Record<string, any> =
      (await this._scry('chat', '/clubs')) ?? {};
    for (const [id, club] of Object.entries(clubs)) {
      const path = clubPath(id);
      seen.add(path);
      this._ensureClub(path, club, now);
    }

    let groups: Record<string, any> | undefined;
    // The light lists leave out every group's members, which we don't use
    // and which in big groups is most of the work.
    for (const p of [
      '/v2/light/groups',
      '/v1/light/groups',
      '/groups/light',
      '/v3/groups',
    ]) {
      groups = await this._scry('groups', p);
      if (groups && typeof groups === 'object') break;
    }
    for (const [flag, group] of Object.entries(groups ?? {})) {
      const host = flag.split('/')[0];
      const groupTitle = group?.meta?.title || flag;
      for (const [nest, channel] of Object.entries<any>(
        group?.channels ?? {}
      )) {
        if (!isShownNest(nest)) continue;
        this.nestGroup.set(nest, flag);
        const path = channelPath(flag, nest);
        seen.add(path);
        const title = channel?.meta?.title || nest.split('/')[2];
        this._upsertPath(
          pathRow(
            path,
            'space',
            {
              title,
              groupTitle,
              groupImage: group?.meta?.image ?? '',
              creator: host,
              space: `/${flag}`,
              timestamp: '0',
            },
            now
          )
        );
        this._insertPeers([
          peerRow(path, host, 'host', now),
          ...(host === this.our
            ? []
            : [peerRow(path, this.our, 'member', now)]),
        ]);
      }
    }

    // A pinned post is the first of a channel's order.
    const channels = await this._scry('channels', '/v5/channels');
    for (const [nest, channel] of Object.entries<any>(channels ?? {})) {
      const group = this.nestGroup.get(nest);
      if (!group || !Array.isArray(channel?.order)) continue;
      this._setPins(
        channelPath(group, nest),
        channel.order.slice(0, 1).map(undot)
      );
    }

    // Conversations we have left, or groups we are no longer in.
    if (dms.length || Object.keys(clubs).length || groups) {
      const rows: any[] = this.db
        .prepare(`SELECT path FROM ${CHAT_TABLES.PATHS}`)
        .all();
      for (const { path } of rows) {
        if (!seen.has(path) && !path.startsWith('/dm/')) {
          this._deletePathsRow(path);
          this.sendUpdate({ type: 'path-deleted', payload: path });
        }
      }
    }
  }

  private _ensureDm(path: string, ship: string, now: number) {
    const existing = this.getChat(path);
    if (existing) return existing;
    this._upsertPath(
      pathRow(
        path,
        'dm',
        { title: ship, peer: ship, creator: this.our, timestamp: '0' },
        now
      )
    );
    this._insertPeers([
      peerRow(path, this.our, 'host', now),
      ...(ship === this.our ? [] : [peerRow(path, ship, 'member', now)]),
    ]);
    return null;
  }

  private _ensureClub(path: string, club: any, now: number) {
    const team: string[] = club?.team ?? [];
    const title =
      club?.meta?.title ||
      team
        .filter((s) => sig(s) !== this.our)
        .map(sig)
        .join(', ') ||
      'Group chat';
    this._upsertPath(
      pathRow(
        path,
        'group',
        {
          title,
          description: club?.meta?.description ?? '',
          image: club?.meta?.image ?? '',
          creator: this.our,
          timestamp: '0',
        },
        now
      )
    );
    this._insertPeers(
      Array.from(new Set([this.our, ...team.map(sig)])).map((s) =>
        peerRow(path, s, s === this.our ? 'host' : 'member', now)
      )
    );
  }

  /** Inserts a path, keeping the pins and age it already had. */
  private _upsertPath(row: PathsRow) {
    if (!this.db?.open) return;
    const old: any = this.db
      .prepare(
        `SELECT pins, created_at FROM ${CHAT_TABLES.PATHS} WHERE path = ?`
      )
      .get(row.path);
    if (old) {
      (row as any).pins = old.pins ? JSON.parse(old.pins) : [];
      (row as any)['created-at'] = old.created_at;
    }
    this._insertPaths([row]);
    this._ensureFlags(row.path);
  }

  private _setPins(path: string, pins: string[]) {
    if (!this.db?.open) return;
    this.db
      .prepare(`UPDATE ${CHAT_TABLES.PATHS} SET pins = ? WHERE path = ?`)
      .run(JSON.stringify(pins), path);
  }

  setPinnedMessageLocally(path: string, msgId: string | null) {
    this._setPins(path, msgId ? [msgId] : []);
    this.sendUpdate({ type: 'path-updated', payload: this.getChat(path) });
  }

  private _ensureFlags(path: string) {
    if (!this.db?.open) return;
    const has = this.db
      .prepare(`SELECT 1 FROM ${CHAT_TABLES.PATHS_FLAGS} WHERE path = ?`)
      .get(path);
    if (!has) {
      this.db
        .prepare(
          `INSERT INTO ${CHAT_TABLES.PATHS_FLAGS} (path, muted, pinned) VALUES (?, 0, 0)`
        )
        .run(path);
    }
  }

  /** A path for a conversation an event names that we have not listed yet. */
  private _pathForEvent(whom: Whom): string | null {
    const now = Date.now();
    if (whom.kind === 'dm') {
      const path = dmPath(whom.ship);
      if (!this.getChat(path)) {
        this._ensureDm(path, sig(whom.ship), now);
        this.sendUpdate({ type: 'path-added', payload: this.getChat(path) });
      }
      return path;
    }
    if (whom.kind === 'club') {
      const path = clubPath(whom.id);
      if (!this.getChat(path)) {
        this._ensureClub(path, { team: [] }, now);
        this.sendUpdate({ type: 'path-added', payload: this.getChat(path) });
        this._syncList();
      }
      return path;
    }
    const group = this.nestGroup.get(whom.nest);
    if (!group) {
      this._unknownNest(whom.nest);
      return null;
    }
    return channelPath(group, whom.nest);
  }

  //
  // Fetches
  //

  async fetchMessageCountForPath(path: string) {
    return this.selectMessageCountForPath(path);
  }

  async fetchMuted() {
    if (!this.db?.open) return [];
    return this.db
      .prepare(`SELECT path FROM ${CHAT_TABLES.PATHS_FLAGS} WHERE muted = 1`)
      .all()
      .map((r: any) => r.path);
  }

  async fetchPinnedChats() {
    if (!this.db?.open) return [];
    return this.db
      .prepare(`SELECT path FROM ${CHAT_TABLES.PATHS_FLAGS} WHERE pinned = 1`)
      .all()
      .map((r: any) => r.path);
  }

  async fetchPathMetadata() {
    if (!this.db?.open) return { muted: [], pinned: [] };
    const allPaths: any[] = this.db
      .prepare(`SELECT path FROM ${CHAT_TABLES.PATHS}`)
      .all();
    allPaths.forEach(({ path }) => this._ensureFlags(path));
    return {
      muted: await this.fetchMuted(),
      pinned: await this.fetchPinnedChats(),
    };
  }

  /** The newest messages of a conversation, from the ship. */
  async resyncPathIfNeeded(path: string) {
    const added = await this._fetchHistory(path, 100);
    if (added > 0) {
      this.sendUpdate({ type: 'path-history', payload: path });
    }
  }

  private async _backfillAll() {
    if (!this.db?.open) return;
    const paths: string[] = this.db
      .prepare(`SELECT path FROM ${CHAT_TABLES.PATHS}`)
      .all()
      .map((r: any) => r.path);
    let next = 0;
    const worker = async () => {
      while (next < paths.length) {
        const path = paths[next++];
        try {
          await this._fetchHistory(path, 25);
        } catch (e) {
          log.warn('chat backfill', path, e);
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    this.sendUpdate({ type: 'path-history', payload: null });
  }

  /** Scries a conversation's newest [count] posts. Returns how many were new. */
  private async _fetchHistory(path: string, count: number): Promise<number> {
    const whom = whomOfPath(path);
    if (!whom) return 0;
    const isChannel = whom.kind === 'channel';
    const app = isChannel ? 'channels' : 'chat';
    const key = isChannel ? 'posts' : 'writs';
    const tail = (v: string) => {
      if (whom.kind === 'dm')
        return `/${v}/dm/${whom.ship}/writs/newest/${count}/heavy`;
      if (whom.kind === 'club')
        return `/${v}/club/${whom.id}/writs/newest/${count}/heavy`;
      return `/${v}/${whom.nest}/posts/newest/${count}/post`;
    };
    const known = this.historyVersion.get(key);
    const versions = known
      ? [known]
      : isChannel
      ? ['v4', 'v3', 'v2', 'v1', 'v5']
      : ['v4', 'v3', 'v2', 'v1'];
    for (const v of versions) {
      const body = await this._scry(app, tail(v));
      const posts = body?.[key];
      if (!posts || typeof posts !== 'object') continue;
      this.historyVersion.set(key, v);
      let added = 0;
      for (const post of Object.values<any>(posts)) {
        if (post) added += this._ingestPost(path, whom, post).added;
      }
      return added;
    }
    return 0;
  }

  //
  // Tlon: posts as rows
  //

  private _hasMessage(msgId: string) {
    if (!this.db?.open) return false;
    return !!this.db
      .prepare(`SELECT 1 FROM ${CHAT_TABLES.MESSAGES} WHERE msg_id = ? LIMIT 1`)
      .get(msgId);
  }

  /** The local id of a cited post, if we hold it. */
  private _citedId(path: string, cite: CiteRef | null) {
    if (!cite || !this.db?.open) return null;
    const row: any = this.db
      .prepare(
        `SELECT msg_id FROM ${CHAT_TABLES.MESSAGES}
         WHERE (msg_id = ? OR msg_id LIKE ?) AND content_type != 'react' LIMIT 1`
      )
      .get(cite.msgTime, `%/${cite.msgTime}`);
    if (row) return { path, 'msg-id': row.msg_id as string };
    return {
      path,
      'msg-id': cite.author ? `${cite.author}/${cite.msgTime}` : cite.msgTime,
    };
  }

  /** Stores one post or writ, with its reactions and thread replies. */
  private _ingestPost(
    path: string,
    whom: Whom,
    post: any,
    edited = false
  ): { msgId: string | null; added: number } {
    const seal = post?.seal;
    const essayJson = post?.essay;
    if (!seal?.id || !essayJson || post.type === 'tombstone') {
      return { msgId: null, added: 0 };
    }
    const author = authorOf(essayJson.author);
    const msgId = localId(whom, seal.id, author);
    const isNew = !this._hasMessage(msgId);
    const { cite } = storyToFragments(essayJson.content);
    const rows = messageRows(
      path,
      msgId,
      essayJson,
      this._citedId(path, cite),
      edited || (!!post.revision && post.revision !== '0')
    );
    if (!isNew) this._deleteMessagesRow(msgId);
    this._insertMessages(rows);
    this._setReacts(path, msgId, seal.reacts ?? {});
    let added = isNew ? 1 : 0;
    for (const reply of Object.values<any>(seal.replies ?? {})) {
      const rEssay = reply?.['reply-essay'] ?? reply?.memo;
      if (!reply?.seal?.id || !rEssay) continue;
      const rid = localId(whom, reply.seal.id, authorOf(rEssay.author));
      if (!this._hasMessage(rid)) added++;
      this._insertThreadReply(path, msgId, rid, rEssay);
    }
    return { msgId, added };
  }

  private _insertThreadReply(
    path: string,
    parentId: string,
    rid: string,
    rEssay: any
  ) {
    const rows = messageRows(path, rid, rEssay, { path, 'msg-id': parentId });
    rows.forEach((r: any) => {
      r.metadata = { ...r.metadata, 'thread-parent': parentId };
    });
    this._deleteMessagesRow(rid);
    this._insertMessages(rows);
  }

  /** Replaces a message's reactions with [reacts] (author -> emoji). */
  private _setReacts(path: string, msgId: string, reacts: Record<string, any>) {
    if (!this.db?.open) return;
    this.db
      .prepare(
        `DELETE FROM ${CHAT_TABLES.MESSAGES} WHERE content_type = 'react' AND json_extract(reply_to, '$."msg-id"') = ?`
      )
      .run(msgId);
    const now = Date.now();
    const rows = Object.entries(reacts)
      .filter(([, emoji]) => typeof emoji === 'string')
      .map(([author, emoji]) =>
        reactRow(path, msgId, author, emoji as string, now)
      );
    if (rows.length) this._insertMessages(rows);
  }

  private _emitNew(msgId: string) {
    const msg = this.getChatMessage(msgId);
    if (msg) this.sendUpdate({ type: 'message-received', payload: msg });
  }

  private _removeMessage(path: string, msgId: string) {
    if (!this._hasMessage(msgId)) return;
    this._deleteMessagesRow(msgId);
    this.db
      ?.prepare(
        `DELETE FROM ${CHAT_TABLES.MESSAGES} WHERE content_type = 'react' AND json_extract(reply_to, '$."msg-id"') = ?`
      )
      .run(msgId);
    this.sendUpdate({
      type: 'message-deleted',
      payload: { path, 'msg-id': msgId },
    });
  }

  private _addReact(
    path: string,
    msgId: string,
    author: string,
    react: string
  ) {
    if (!this.db?.open) return;
    const id = reactId(msgId, author);
    this._deleteMessagesRow(id);
    this._insertMessages([reactRow(path, msgId, author, react, Date.now())]);
    this._emitNew(id);
  }

  private _delReact(msgId: string, author: string) {
    this._deleteMessagesRow(reactId(msgId, author));
    this.sendUpdate({ type: 'path-history', payload: null });
  }

  //
  // Tlon: live events
  //

  /** %chat /v4: {whom, id, response}. */
  private _onChatEvent(data: any) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const { whom: rawWhom, id, response } = data;
    if (typeof rawWhom !== 'string' || typeof id !== 'string' || !response) {
      return;
    }
    const whom: Whom = rawWhom.startsWith('0v')
      ? { kind: 'club', id: rawWhom }
      : { kind: 'dm', ship: sig(rawWhom) };
    const path = this._pathForEvent(whom);
    if (!path) return;
    const author = id.slice(0, id.indexOf('/'));
    const msgId = localId(whom, id, author);

    if (response.add?.essay) {
      const isNew = !this._hasMessage(msgId);
      this._ingestPost(path, whom, {
        seal: { id, reacts: {}, replies: {} },
        essay: response.add.essay,
      });
      if (isNew) this._emitNew(msgId);
    } else if ('del' in response) {
      this._removeMessage(path, msgId);
    } else if (response['add-react']) {
      const ar = response['add-react'];
      this._addReact(path, msgId, authorOf(ar.author), ar.react);
    } else if ('del-react' in response) {
      this._delReact(msgId, authorOf(response['del-react']));
    } else if (response.reply) {
      const reply = response.reply;
      const rid = localId(whom, reply.id, String(reply.id).split('/')[0]);
      const delta = reply.delta ?? {};
      if (delta.add?.['reply-essay']) {
        const isNew = !this._hasMessage(rid);
        this._insertThreadReply(path, msgId, rid, delta.add['reply-essay']);
        if (isNew) this._emitNew(rid);
      } else if ('del' in delta) {
        this._removeMessage(path, rid);
      }
    }
  }

  /** %channels /v4: {nest, response}. */
  private _onChannelEvent(data: any) {
    const nest: string | undefined = data?.nest;
    const response = data?.response;
    if (!nest || !isShownNest(nest) || !response) return;
    const group = this.nestGroup.get(nest);
    if (!group) {
      this._unknownNest(nest);
      return;
    }
    const whom: Whom = { kind: 'channel', nest, group };
    const path = channelPath(group, nest);

    if (Array.isArray(response.order)) {
      this.setPinnedMessageLocally(
        path,
        response.order[0] ? undot(response.order[0]) : null
      );
      return;
    }
    const wrap = response.post;
    if (!wrap?.id) return;
    const msgId = undot(String(wrap.id));
    const rPost = wrap['r-post'] ?? {};

    if ('set' in rPost) {
      const set = rPost.set;
      if (!set || set.type === 'tombstone') {
        this._removeMessage(path, msgId);
        return;
      }
      const isNew = !this._hasMessage(msgId);
      this._ingestPost(path, whom, set);
      if (isNew) this._emitNew(msgId);
      else {
        const msg = this.getChatMessage(msgId);
        if (msg) this.sendUpdate({ type: 'message-edited', payload: msg });
      }
    } else if (rPost.essay) {
      const existing: any = this.db
        ?.prepare(
          `SELECT reply_to FROM ${CHAT_TABLES.MESSAGES} WHERE msg_id = ? LIMIT 1`
        )
        .get(msgId);
      const replyTo = existing?.reply_to ? JSON.parse(existing.reply_to) : null;
      this._deleteMessagesRow(msgId);
      this._insertMessages(
        messageRows(path, msgId, rPost.essay, replyTo, true)
      );
      const msg = this.getChatMessage(msgId);
      if (msg) this.sendUpdate({ type: 'message-edited', payload: msg });
    } else if (rPost.reacts) {
      this._setReacts(path, msgId, rPost.reacts);
      this.sendUpdate({ type: 'path-history', payload: path });
    } else if (rPost.reply) {
      const reply = rPost.reply;
      const rid = undot(String(reply.id));
      const rReply = reply['r-reply'] ?? {};
      if ('set' in rReply) {
        const set = rReply.set;
        if (!set || set.type === 'tombstone' || !set['reply-essay']) {
          this._removeMessage(path, rid);
          return;
        }
        const isNew = !this._hasMessage(rid);
        this._insertThreadReply(path, msgId, rid, set['reply-essay']);
        if (isNew) this._emitNew(rid);
      }
    }
  }

  private _onError(err: any) {
    log.warn('chat subscription error', err);
  }

  /** What deleting a message, or a reaction, has to ask the ship. */
  describeMessage(msgId: string) {
    if (!this.db?.open) return null;
    const row: any = this.db
      .prepare(
        `SELECT path, content_type, content_data, sender, reply_to, metadata FROM ${CHAT_TABLES.MESSAGES} WHERE msg_id = ? LIMIT 1`
      )
      .get(msgId);
    if (!row) return null;
    const metadata = row.metadata ? JSON.parse(row.metadata) : {};
    return {
      path: row.path as string,
      isReact: row.content_type === 'react',
      emoji: row.content_data as string,
      sender: row.sender as string,
      replyTo: row.reply_to ? JSON.parse(row.reply_to) : null,
      threadParent: (metadata?.['thread-parent'] as string) ?? null,
    };
  }

  /** Our reaction [emoji] in [path], for a reaction not yet echoed back. */
  findOurReact(path: string, emoji: string) {
    if (!this.db?.open) return null;
    const row: any = this.db
      .prepare(
        `SELECT json_extract(reply_to, '$."msg-id"') parent FROM ${CHAT_TABLES.MESSAGES}
         WHERE path = ? AND content_type = 'react' AND sender = ? AND content_data = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(path, this.our, emoji);
    return row?.parent ?? null;
  }

  addLocalPath(row: PathsRow, peers: PeersRow[]) {
    this._upsertPath(row);
    this._insertPeers(peers);
    const chat = this.getChat(row.path);
    this.sendUpdate({ type: 'path-added', payload: chat });
    return chat;
  }

  updateLocalMetadata(path: string, metadata: any) {
    if (!this.db?.open) return;
    this.db
      .prepare(`UPDATE ${CHAT_TABLES.PATHS} SET metadata = ? WHERE path = ?`)
      .run(JSON.stringify(metadata), path);
    this.sendUpdate({ type: 'path-updated', payload: this.getChat(path) });
  }

  removeLocalPath(path: string) {
    this._deletePathsRow(path);
    this.sendUpdate({ type: 'path-deleted', payload: path });
  }

  clearLocalMessages(path: string) {
    this.db
      ?.prepare(`DELETE FROM ${CHAT_TABLES.MESSAGES} WHERE path = ?`)
      .run(path);
    this.sendUpdate({ type: 'path-history', payload: path });
  }

  removeLocalPeer(path: string, ship: string) {
    this._deletePeersRow(path, ship);
    this.sendUpdate({ type: 'peer-deleted', payload: { row: path, ship } });
  }

  addLocalPeer(path: string, ship: string) {
    const row = peerRow(path, ship, 'member', Date.now());
    this._insertPeers([row]);
    this.sendUpdate({ type: 'peer-added', payload: row });
  }

  _ourShip(): string {
    return this.our || preSig(APIConnection.getInstance().conduit.ship);
  }

  private _parseMetadata = (metadata: string) => {
    const mtd = JSON.parse(metadata);
    return {
      ...mtd,
      timestamp: parseInt(mtd.timestamp) || 0,
      reactions: mtd.reactions === 'true',
    };
  };
  // ----------------------------------------------
  // ----------------- DB queries -----------------
  // ----------------------------------------------

  getChatList() {
    if (!this.db?.open) return;
    const query = this.db.prepare(`
      WITH formed_messages AS (
        WITH formed_fragments AS (
            WITH realm_chat as (
                SELECT *
                FROM ${CHAT_TABLES.MESSAGES}
                WHERE ${CHAT_PATH_SQL(
                  'path'
                )} AND content_type != 'react' AND content_type != 'status'
                  AND json_extract(metadata, '$."thread-parent"') IS NULL
                ORDER BY msg_part_id, created_at DESC
            )
            SELECT
                realm_chat.path,
                realm_chat.msg_id,
                realm_chat.msg_part_id,
                json_object(realm_chat.content_type, realm_chat.content_data) content,
                realm_chat.sender,
                realm_chat.created_at,
                realm_chat.updated_at,
                realm_chat.reply_to,
                realm_chat.metadata
            FROM realm_chat
            ORDER BY
                realm_chat.created_at DESC,
                realm_chat.msg_id DESC,
                realm_chat.msg_part_id
        )
        SELECT
            path,
            msg_id,
            msg_part_id,
            json_group_array(content) as contents,
            sender,
            reply_to,
            metadata,
            MAX(created_at) m_created_at,
            MAX(updated_at) m_updated_at
        FROM formed_fragments
        GROUP BY msg_id
        ORDER BY m_created_at DESC,
                msg_id DESC,
                msg_part_id DESC
      ), chat_with_messages AS (
        SELECT
            path,
            json_object('id', msg_id, 'contents', contents, 'createdAt', m_created_at) lastMessage,
            sender lastSender,
            m_created_at created_at,
            m_updated_at updated_at
        FROM formed_messages
        GROUP BY formed_messages.path
      )
      SELECT
        pths.path,
        type,
        metadata,
        (
            SELECT json_group_array(json_object('ship', ship, 'role', role))
            FROM ${CHAT_TABLES.PEERS} prs
            WHERE prs.path = pths.path
        ) AS peers,
        json_extract(metadata, '$.creator') AS host,
        pths.peers_get_backlog peersGetBacklog,
        json_extract(pins, '$[0]') pinnedMessageId,
        lastMessage,
        lastSender,
        pf.muted,
        pf.pinned,
        ifnull(chat_with_messages.created_at, pths.created_at) createdAt,
        ifnull(chat_with_messages.updated_at, pths.updated_at) updatedAt,
        pths.max_expires_at_duration expiresDuration,
        pths.invites
      FROM ${CHAT_TABLES.PATHS} pths
      LEFT JOIN chat_with_messages ON pths.path = chat_with_messages.path
      LEFT JOIN ${CHAT_TABLES.PATHS_FLAGS} pf on pths.path = pf.path
      WHERE ${CHAT_PATH_SQL('pths.path')}
      GROUP BY pths.path
      ORDER BY
          chat_with_messages.created_at DESC,
          json_extract(json(metadata), '$.timestamp') DESC;
    `);
    const result: any = query.all();

    return result.map((row: any) => {
      // deserialize the last message
      const lastMessage = row.lastMessage ? JSON.parse(row.lastMessage) : null;
      if (lastMessage && lastMessage.contents) {
        lastMessage.contents = JSON.parse(lastMessage.contents)
          .map((message: any) => message && JSON.parse(message))
          .map(this._makeCustomContentTypeMessageFormat);
      }
      return {
        ...row,
        peersGetBacklog: row.peersGetBacklog === 1,
        peers: row.peers ? JSON.parse(row.peers) : [],
        metadata: row.metadata ? this._parseMetadata(row.metadata) : null,
        lastMessage,
        pinned: row.pinned === 1,
        muted: row.muted === 1,
      };
    });
  }

  private _makeCustomContentTypeMessageFormat(msg: any) {
    const key = Object.keys(msg)[0];
    const allowed = [
      'markdown',
      'plain',
      'bold',
      'italics',
      'strike',
      'bold-italics',
      'bold-strike',
      'italics-strike',
      'bold-italics-strike',
      'blockquote',
      'inline-code',
      'ship',
      'code',
      'link',
      'image',
      'ur-link',
      'react',
      'status',
      'break',
    ];
    if (allowed.includes(key)) {
      return msg;
    } else {
      return {
        custom: {
          name: key,
          value: msg[key],
        },
        metadata: msg.metadata,
        reactions: msg.reactions,
      };
    }
  }

  getChat(path: string) {
    if (!this.db?.open) return;
    const query = this.db.prepare(`
      WITH formed_messages AS (
        WITH formed_fragments AS (
            WITH realm_chat as (
                SELECT *
                FROM ${CHAT_TABLES.MESSAGES}
                WHERE ${CHAT_PATH_SQL(
                  'path'
                )} AND content_type != 'react' AND content_type != 'status'
                  AND json_extract(metadata, '$."thread-parent"') IS NULL
                ORDER BY msg_part_id, created_at DESC
            )
            SELECT
                realm_chat.path,
                realm_chat.msg_id,
                realm_chat.msg_part_id,
                json_object(realm_chat.content_type, realm_chat.content_data) content,
                realm_chat.sender,
                realm_chat.created_at,
                realm_chat.updated_at,
                realm_chat.reply_to,
                realm_chat.metadata
            FROM realm_chat
            ORDER BY
                realm_chat.created_at DESC,
                realm_chat.msg_id DESC,
                realm_chat.msg_part_id
        )
        SELECT
            path,
            msg_id,
            msg_part_id,
            json_group_array(content) as contents,
            sender,
            reply_to,
            metadata,
            MAX(created_at) m_created_at,
            MAX(updated_at) m_updated_at
        FROM formed_fragments
        GROUP BY msg_id
        ORDER BY m_created_at DESC,
                msg_id DESC,
                msg_part_id DESC
      ), chat_with_messages AS (
        SELECT
            path,
            json_object('id', msg_id, 'contents', contents, 'createdAt', m_created_at) lastMessage,
            sender lastSender,
            m_created_at created_at,
            m_updated_at updated_at
        FROM formed_messages
        GROUP BY formed_messages.path
      )
      SELECT
        pths.path,
        type,
        metadata,
        (
            SELECT json_group_array(json_object('ship', ship, 'role', role))
            FROM ${CHAT_TABLES.PEERS} prs
            WHERE prs.path = pths.path AND ship != ?
        ) AS peers,
        json_extract(metadata, '$.creator') AS host,
        pths.peers_get_backlog peersGetBacklog,
        json_extract(pins, '$[0]') pinnedMessageId,
        lastMessage,
        lastSender,
        pf.muted,
        pf.pinned,
        ifnull(chat_with_messages.created_at, pths.created_at) createdAt,
        ifnull(chat_with_messages.updated_at, pths.updated_at) updatedAt,
        pths.max_expires_at_duration expiresDuration,
        pths.invites
      FROM ${CHAT_TABLES.PATHS} pths
      LEFT JOIN chat_with_messages ON pths.path = chat_with_messages.path
      LEFT JOIN ${CHAT_TABLES.PATHS_FLAGS} pf on pths.path = pf.path
      WHERE pths.path = ?
      GROUP BY pths.path
      ORDER BY
          chat_with_messages.created_at DESC,
          json_extract(json(metadata), '$.timestamp') DESC;
    `);
    const result: any = query.all(
      // @ts-ignore
      preSig(APIConnection.getInstance().conduit.ship),
      path
    );

    const rows = result.map((row: any) => {
      const lastMessage = row.lastMessage ? JSON.parse(row.lastMessage) : null;
      if (lastMessage && lastMessage.contents) {
        lastMessage.contents = JSON.parse(lastMessage.contents)
          .map((message: any) => message && JSON.parse(message))
          .map(this._makeCustomContentTypeMessageFormat);
      }
      return {
        ...row,
        peersGetBacklog: row.peersGetBacklog === 1,
        peers: row.peers ? JSON.parse(row.peers) : [],
        metadata: row.metadata ? this._parseMetadata(row.metadata) : null,
        pinned: row.pinned === 1,
        muted: row.muted === 1,
        lastMessage,
      };
    });
    if (rows.length === 0) return null;
    return rows[0];
  }

  /** A conversation's messages; thread replies wait in their threads (getThread). */
  getChatLog(path: string, _params?: { start: number; amount: number }) {
    return this._chatLog(
      path,
      `AND json_extract(metadata, '$."thread-parent"') IS NULL`
    );
  }

  /** A thread's replies, oldest first. */
  getThread(path: string, parentId: string) {
    return this._chatLog(
      path,
      `AND json_extract(metadata, '$."thread-parent"') = ?`,
      parentId
    );
  }

  private _chatLog(path: string, filter: string, ...args: string[]) {
    if (!this.db?.open) return;
    const query = this.db.prepare(`
      WITH formed_fragments AS (
        WITH realm_chat as (
            SELECT *
            FROM ${CHAT_TABLES.MESSAGES}
            WHERE path = ? AND content_type != 'react' ${filter}
            ORDER BY msg_part_id, created_at DESC
        )
        SELECT
            realm_chat.path,
            realm_chat.msg_id,
            realm_chat.msg_part_id,
            json_object(realm_chat.content_type, realm_chat.content_data, 'metadata', realm_chat.metadata) content,
            realm_chat.sender,
            realm_chat.created_at,
            realm_chat.updated_at,
            realm_chat.expires_at,
            realm_chat.reply_to,
            realm_chat.metadata
        FROM realm_chat
        ORDER BY
            realm_chat.created_at DESC,
            realm_chat.msg_id DESC,
            realm_chat.msg_part_id
        ),
        reactions AS (
            SELECT
              json_extract(msgs.reply_to, '$."msg-id"') reply_msg_id,
              json_group_array(
                  json_object(
                      'msgId', msgs.msg_id,
                      'by', msgs.sender,
                      'emoji', msgs.content_data
                      )
              ) reacts
            FROM ${CHAT_TABLES.MESSAGES} msgs
            WHERE content_type = 'react'
            GROUP BY reply_msg_id
        ),
        threads AS (
            SELECT
              json_extract(metadata, '$."thread-parent"') parent_id,
              COUNT(DISTINCT msg_id) thread_count,
              MAX(created_at) thread_last
            FROM ${CHAT_TABLES.MESSAGES}
            WHERE path = ? AND content_type != 'react'
              AND json_extract(metadata, '$."thread-parent"') IS NOT NULL
            GROUP BY parent_id
        )
        SELECT
          formed_fragments.path,
          formed_fragments.msg_id id,
          json_group_array(json_extract(content, '$')) as contents,
          formed_fragments.sender,
          json_extract(formed_fragments.reply_to, '$."path"') replyToMsgPath,
          json_extract(formed_fragments.reply_to, '$."msg-id"') replyToMsgId,
          formed_fragments.metadata,
          CASE
              WHEN reactions.reacts IS NOT NULL THEN reacts
              WHEN reactions.reacts IS NULL THEN NULL
          END reactions,
          MAX(formed_fragments.created_at) createdAt,
          MAX(formed_fragments.updated_at) updatedAt,
          MAX(formed_fragments.expires_at) expiresAt,
          MAX(threads.thread_count) threadCount,
          MAX(threads.thread_last) threadLast
        FROM formed_fragments
        LEFT OUTER JOIN reactions ON reactions.reply_msg_id = formed_fragments.msg_id
        LEFT OUTER JOIN threads ON threads.parent_id = formed_fragments.msg_id
        GROUP BY formed_fragments.msg_id
        ORDER BY createdAt;
    `);
    const result: any = query.all(path, ...args, path);
    return result.map((row: any) => {
      return {
        ...row,
        metadata: row.metadata ? this._parseMetadata(row.metadata) : [null],
        contents: row.contents
          ? JSON.parse(row.contents)
              .map((content: any) => {
                if (content?.metadata) {
                  content.metadata = JSON.parse(content.metadata);
                }
                return content;
              })
              .map(this._makeCustomContentTypeMessageFormat)
          : null,
        reactions: row.reactions ? JSON.parse(row.reactions) : [],
      };
    });
  }

  getReplyToMessage(replyId: string) {
    return this.getChatMessage(replyId);
  }

  getChatMessage(msgId: string) {
    if (!this.db?.open) return;
    const query = this.db.prepare(`
      SELECT
        path,
        msg_id id,
        json_group_array(json_object(content_type, content_data, 'metadata', metadata)) contents,
        sender,
        json_extract(reply_to, '$."path"') replyToMsgPath,
        json_extract(reply_to, '$."msg-id"') replyToMsgId,
        MAX(created_at) as createdAt,
        MAX(updated_at) as updatedAt,
        MAX(expires_at) as expiresAt
      FROM (SELECT path,
                  msg_id,
                  content_type,
                  content_data,
                  metadata,
                  reply_to,
                  sender,
                  created_at,
                  updated_at,
                  expires_at
            FROM ${CHAT_TABLES.MESSAGES}
            WHERE msg_id = ?
            ORDER BY msg_id, msg_part_id)
      GROUP BY msg_id
      ORDER BY created_at;
    `);
    const result: any = query.all(msgId);
    const rows = result.map((row: any) => {
      return {
        ...row,
        contents: row.contents
          ? JSON.parse(row.contents)
              .map((content: any) => {
                const parsedContent = content;
                if (parsedContent?.metadata) {
                  parsedContent.metadata = JSON.parse(content.metadata);
                }
                return parsedContent;
              })
              .map(this._makeCustomContentTypeMessageFormat)
          : null,
      };
    });
    if (rows.length === 0) return null;
    return rows[0];
  }

  getLastTimestamp(
    table:
      | CHAT_TABLES.PATHS
      | CHAT_TABLES.MESSAGES
      | CHAT_TABLES.PEERS
      | CHAT_TABLES.DELETE_LOGS
      | 'notifications',
    path?: string,
    patp?: string
  ): number {
    if (!this.db?.open) return 0;
    const where =
      path && patp ? ` WHERE path = '${path}' and sender != '${patp}'` : '';
    const column =
      table === CHAT_TABLES.DELETE_LOGS ? 'timestamp' : 'received_at';

    const query = this.db.prepare(`
      SELECT max(${column}) as lastTimestamp
      FROM ${table}${where};
    `);
    const result: any = query.all();
    // subtract 1 to ensure re-fetching that same timestamp so we don't have timing issues
    return Math.max(result[0]?.lastTimestamp - 1, 0) || 0;
  }

  selectMessageCountForPath(path: string) {
    if (!this.db?.open) return;
    const query = this.db.prepare(`
      SELECT count(*)
      FROM ${CHAT_TABLES.MESSAGES}
      WHERE path = '${path}'`);
    const result = query.all();
    return result[0]['count(*)'];
  }

  findChatDM(peer: string, our: string) {
    if (!this.db?.open) return;
    const query = this.db.prepare(`
      SELECT DISTINCT path
      FROM ${CHAT_TABLES.PEERS}
      WHERE ship = '${peer}'
      AND path NOT IN (
        SELECT path
        FROM ${CHAT_TABLES.PEERS}
        WHERE ship NOT IN ('${peer}', '${our}')
      )
      `);
    const result = query.all();
    return result;
  }

  getChatPeers(path: string) {
    if (!this.db?.open) return;
    const query = this.db.prepare(`
      SELECT ship, role
      FROM ${CHAT_TABLES.PEERS}
      WHERE path = ?;
    `);
    const result = query.all(path);
    return result;
  }

  getChatPeer(path: string, ship: string) {
    if (!this.db?.open) return;
    const query = this.db.prepare(`
      SELECT *
      FROM ${CHAT_TABLES.PEERS}
      WHERE path = ? AND ship = ?;
    `);
    const result = query.all(path, ship);
    if (result.length === 0) return null;
    return result[0];
  }

  //
  // Inserts
  //

  setPinned(path: string, pinned: boolean) {
    if (!this.db?.open) return;

    const sql1 = this.db.prepare(
      `UPDATE ${CHAT_TABLES.PATHS_FLAGS} SET pinned = ${
        pinned ? 1 : 0
      } WHERE path = ?;`
    );
    return sql1.run(path);
  }

  setMuted(path: string, muted: boolean) {
    if (!this.db?.open) return;

    const sql1 = this.db.prepare(
      `UPDATE ${CHAT_TABLES.PATHS_FLAGS} SET muted = ${
        muted ? 1 : 0
      } WHERE path = ?;`
    );
    return sql1.run(path);
  }

  private _insertMessages(messages: MessagesRow[]) {
    if (!this.db?.open) return;
    const insert = this.db.prepare(
      `REPLACE INTO ${CHAT_TABLES.MESSAGES} (
        path, 
        msg_id, 
        msg_part_id, 
        content_type, 
        content_data, 
        reply_to, 
        metadata, 
        sender,
        created_at, 
        updated_at,
        expires_at,
        received_at
      ) VALUES (
        @path, 
        @msg_id, 
        @msg_part_id,
        @content_type,
        @content_data,
        @reply_to,
        @metadata,
        @sender,
        @created_at,
        @updated_at,
        @expires_at,
        @received_at
      )`
    );
    const insertMany = this.db.transaction((messages: any) => {
      for (const message of messages) {
        insert.run({
          path: message.path,
          msg_id: message['msg-id'],
          msg_part_id: message['msg-part-id'],
          content_type: message['content-type'],
          content_data: message['content-data'],
          reply_to: JSON.stringify(message['reply-to']),
          metadata: JSON.stringify(message.metadata),
          sender: message.sender,
          created_at: message['created-at'],
          updated_at: message['updated-at'],
          expires_at: message['expires-at'],
          received_at: message['received-at'] || 0, // fall bock to zero since we have not-null constraint
        });
      }
    });
    insertMany(messages);
  }

  private _insertPaths(paths: PathsRow[]) {
    if (!this.db?.open) return;
    if (!paths) return;
    const insert = this.db.prepare(
      `REPLACE INTO ${CHAT_TABLES.PATHS} (
          path, 
          type, 
          metadata, 
          peers_get_backlog,
          pins,
          max_expires_at_duration,
          invites,
          created_at, 
          updated_at,
          received_at
        ) VALUES (@path, @type, @metadata, @peers_get_backlog, @pins, @max_expires_at_duration, @invites, @created_at, @updated_at, @received_at)`
    );
    const insertMany = this.db.transaction((paths: any) => {
      for (const path of paths)
        insert.run({
          path: path.path,
          type: path.type,
          metadata: JSON.stringify(path.metadata),
          peers_get_backlog: path['peers-get-backlog'] === true ? 1 : 0,
          pins: JSON.stringify(path['pins']),
          invites: path.invites,
          max_expires_at_duration: path['max-expires-at-duration'] ?? null,
          created_at: path['created-at'],
          updated_at: path['updated-at'],
          received_at: path['received-at'] || 0, // fall bock to zero since we have not-null constraint
        });
    });
    insertMany(paths);
  }

  private _insertPeers(peers: PeersRow[]) {
    if (!this.db?.open) return;
    if (!peers) return;
    const insert = this.db.prepare(
      `REPLACE INTO ${CHAT_TABLES.PEERS} (
          path, 
          ship, 
          role,
          created_at, 
          updated_at,
          received_at
        ) VALUES (@path, @ship, @role, @created_at, @updated_at, @received_at)`
    );
    const insertMany = this.db.transaction((peers: any) => {
      for (const peer of peers)
        insert.run({
          path: peer.path,
          ship: peer.ship,
          role: peer.role,
          created_at: peer['created-at'],
          updated_at: peer['updated-at'],
          received_at: peer['received-at'] || 0, // fall bock to zero since we have not-null constraint
        });
    });
    insertMany(peers);
  }

  private _deletePathsRow(path: string) {
    if (!this.db?.open) return;
    const deletePath = this.db.prepare(
      `DELETE FROM ${CHAT_TABLES.PATHS} WHERE path = ?`
    );
    deletePath.run(path);
    // delete all messages in that path
    const deleteMessages = this.db.prepare(
      `DELETE FROM ${CHAT_TABLES.MESSAGES} WHERE path = ?`
    );
    deleteMessages.run(path);
    // delete all peers in that path
    const deletePeers = this.db.prepare(
      `DELETE FROM ${CHAT_TABLES.PEERS} WHERE path = ?`
    );
    deletePeers.run(path);
  }

  private _deletePeersRow(path: string, peer: string) {
    if (!this.db?.open) return;
    const deletePath = this.db.prepare(
      `DELETE FROM ${CHAT_TABLES.PEERS} WHERE path = ? AND ship = ?`
    );
    deletePath.run(path, peer);
  }

  private _deleteMessagesRow(msgId: string) {
    if (!this.db?.open) return;
    const deleteMessage = this.db.prepare(
      `DELETE FROM ${CHAT_TABLES.MESSAGES} WHERE msg_id = ?`
    );
    deleteMessage.run(msgId);
    // insert into delete logs
  }
}

export const chatDBPreload = ChatDB.preload(
  new ChatDB({ preload: true, name: 'chatDB' })
);
