import log from 'electron-log';
import Database from 'better-sqlite3-multiple-ciphers';

import { cleanNounColor, removeHash } from '@holium/design-system/util';

import AbstractDataAccess from '../../abstract.db';
import { ServiceOptions } from '../../abstract.service';
import { APIConnection } from '../../api';

const sig = (ship: string) => (ship.startsWith('~') ? ship : `~${ship}`);

export type ContactResponse = {
  avatar: string | null;
  cover: string | null;
  bio: string | null;
  nickname: string | null;
  color: string | null;
};

export interface Friend {
  patp: string;
  pinned: boolean;
  tags: string;
  status: string;
  nickname: string;
  avatar: string;
  bio: string;
  color: string;
  cover: string;
  // createdAt: number;
  // updatedAt: number;
}

export class FriendsService extends AbstractDataAccess<Friend, any> {
  constructor(options: ServiceOptions, db?: Database) {
    super({
      preload: options.preload,
      db,
      name: 'friends',
      tableName: 'friends',
      pKey: 'patp',
    });
    if (options.preload) {
      return;
    } else {
      this._init();
    }
    if (options.verbose) {
      log.info('friends.service.ts:', 'Constructed.');
    }
  }

  protected mapRow(row: any): Friend {
    return {
      patp: row.patp,
      pinned: row.pinned === 1,
      tags: row.tags ? JSON.parse(row.tags) : [],
      status: row.status,
      nickname: row.nickname,
      avatar: row.avatar,
      bio: row.bio,
      color: row.color,
      cover: row.cover,
      // updatedAt: row.updatedAt,
      // createdAt: row.createdAt,
    };
  }

  private async _init() {
    await this._sync();
    const conduit = APIConnection.getInstance().conduit;
    // Any change on %pals' side: read its state again.
    for (const path of ['/targets', '/leeches']) {
      conduit.watch({
        app: 'pals',
        path,
        onEvent: () => this._sync(),
        onError: (e: any) => log.warn('pals watch', path, e),
      });
    }
  }

  /** Friends are %pals: targets we added, leeches who added us. */
  private async _sync() {
    const friends: any = await this._fetchFriends();
    if (!friends || !this.db?.open) return;
    const pinned = new Set(
      this.db
        .prepare('SELECT patp FROM friends WHERE pinned = 1')
        .all()
        .map((r: any) => r.patp)
    );
    const insert = this.db.prepare(
      `REPLACE INTO friends (
        patp,
        pinned,
        tags,
        status,
        nickname,
        avatar,
        bio,
        color,
        cover
      ) VALUES (
        @patp,
        @pinned,
        @tags,
        @status,
        @nickname,
        @avatar,
        @bio,
        @color,
        @cover
      )`
    );
    const replaceAll = this.db.transaction((friends: any) => {
      this.db?.prepare('DELETE FROM friends').run();
      Object.entries<any>(friends).forEach(([patp, friend]) => {
        insert.run({
          patp,
          pinned: pinned.has(patp) ? 1 : 0,
          tags: JSON.stringify(friend.tags),
          status: friend.status,
          nickname: friend.contactInfo?.nickname ?? '',
          avatar: friend.contactInfo?.avatar ?? '',
          bio: friend.contactInfo?.bio ?? '',
          color: friend.contactInfo?.color
            ? cleanNounColor(friend.contactInfo.color)
            : '#000',
          cover: friend.contactInfo?.cover ?? '',
        });
      });
    });
    replaceAll(friends);
  }

  async fetchOur() {
    const response = await APIConnection.getInstance().conduit.scry({
      app: 'passport',
      path: '/our-passport',
    });

    return {
      avatar: response.contact.avatar ? response.contact.avatar.img : null,
      cover: response.cover,
      bio: response.contact.bio,
      nickname: response.contact['display-name'],
      color: response.contact.color || '#000000',
    };
  }

  /** Profiles from Tlon's %contacts, or Realm's %passport on older ships. */
  private async _fetchProfiles(): Promise<Record<string, any>> {
    const conduit = APIConnection.getInstance().conduit;
    const value = (field: any) =>
      field && typeof field === 'object' && 'value' in field
        ? field.value
        : field ?? null;
    const profiles: Record<string, any> = {};
    let tlon: any;
    for (const path of ['/v1/directory', '/v1/all', '/v1/book']) {
      tlon = await conduit.scry({ app: 'contacts', path }).catch(() => undefined);
      if (tlon && typeof tlon === 'object' && Object.keys(tlon).length) break;
    }
    if (tlon && typeof tlon === 'object' && Object.keys(tlon).length) {
      for (const [ship, entry] of Object.entries<any>(tlon)) {
        const c = Array.isArray(entry) ? entry[0] : entry?.contact ?? entry;
        if (!c) continue;
        profiles[sig(ship)] = {
          nickname: value(c.nickname) ?? '',
          avatar: value(c.avatar) ?? null,
          bio: value(c.bio) ?? '',
          color: value(c.color) || '#000000',
          cover: value(c.cover) ?? null,
        };
      }
      return profiles;
    }
    const passport = await conduit
      .scry({ app: 'passport', path: '/contacts' })
      .catch(() => undefined);
    for (const c of passport ?? []) {
      profiles[sig(c.ship)] = {
        avatar: c.avatar ? c.avatar.img : null,
        cover: null,
        bio: c.bio,
        nickname: c['display-name'],
        color: c.color || '#000000',
      };
    }
    return profiles;
  }

  private async _fetchFriends() {
    const pals = await APIConnection.getInstance()
      .conduit.scry({ app: 'pals', path: '/json' })
      .catch(() => undefined);
    if (!pals) {
      log.warn('friends: %pals did not answer; is it installed?');
      return null;
    }
    const profiles = await this._fetchProfiles();
    const outgoing: Record<string, any> = pals.outgoing ?? {};
    const incoming: Record<string, any> = pals.incoming ?? {};
    const result: any = {};
    const ships = new Set([
      ...Object.keys(outgoing).map(sig),
      ...Object.keys(incoming).map(sig),
    ]);
    for (const ship of ships) {
      const bare = ship.slice(1);
      const out = outgoing[bare];
      const inc = !!incoming[bare];
      result[ship] = {
        status: out && inc ? 'fren' : out ? 'following' : 'follower',
        tags: out?.lists ?? [],
        pinned: false,
        contactInfo: profiles[ship] ?? null,
      };
    }
    return result;
  }

  private _palsCommand(verb: 'meet' | 'part', ship: string, lists: string[]) {
    return APIConnection.getInstance().conduit.poke({
      app: 'pals',
      mark: 'pals-command',
      json: { [verb]: { ship: sig(ship), in: lists } },
    });
  }

  public async getFriends() {
    return this.find();
  }

  public async addFriend(patp: string) {
    await this._palsCommand('meet', patp, []);
    await this._sync();
    return this.findOne(sig(patp));
  }

  /** Pinning stays on this computer; tags are %pals lists. */
  public async editFriend(
    patp: string,
    payload: { pinned: boolean; tags: string[] }
  ) {
    const ship = sig(patp);
    const old = this.findOne(ship);
    const before: string[] = (old?.tags as any) ?? [];
    const after = payload.tags ?? [];
    const added = after.filter((t) => !before.includes(t));
    const removed = before.filter((t) => !after.includes(t));
    if (added.length) await this._palsCommand('meet', ship, added);
    if (removed.length) await this._palsCommand('part', ship, removed);
    this.db
      ?.prepare('UPDATE friends SET pinned = ?, tags = ? WHERE patp = ?')
      .run(payload.pinned ? 1 : 0, JSON.stringify(after), ship);
    return this.findOne(ship);
  }

  public async removeFriend(patp: string) {
    await this._palsCommand('part', patp, []);
    this.db?.prepare('DELETE FROM friends WHERE patp = ?').run(sig(patp));
  }

  saveContact(
    patp: string,
    data: {
      nickname: string;
      avatar?: string;
      color?: string;
      bio?: string;
      cover?: string;
    }
  ) {
    const preparedData: Record<string, any> = {
      nickname: data.nickname,
      color: data.color ? removeHash(data.color) : null,
      avatar: data.avatar ?? null,
      bio: data.bio || null,
      cover: data.cover ?? null,
    };
    const payload = {
      app: 'friends',
      mark: 'friends-action',
      json: {
        'set-contact': {
          ship: patp,
          'contact-info': preparedData,
        },
      },
    };

    return APIConnection.getInstance().conduit.poke(payload);
  }
}

export const friendsInitSql = `
  create table if not exists friends (
    patp text PRIMARY KEY not null,
    pinned integer not null default 0,
    tags text not null default '[]',
    status text not null default '',
    nickname text default '',
    avatar text default '',
    bio text default '',
    color text default '#000',
    cover text default ''
  );
  create unique index if not exists friends_patp_uindex on friends (patp);
`;

export const friendsWipeSql = `
drop table if exists friends;
`;

export const friendsPreload = FriendsService.preload(
  new FriendsService({ preload: true })
);
