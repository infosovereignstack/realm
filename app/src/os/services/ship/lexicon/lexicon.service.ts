import log from 'electron-log';
import Database from 'better-sqlite3-multiple-ciphers';

import { BedrockSchema } from 'os/types';

import AbstractService, { ServiceOptions } from '../../abstract.service';
import { APIConnection } from '../../api';
import { Json } from '../../api/types';
import { LexiconUpdateType } from './lexicon.types';

const WordSchema: BedrockSchema = [['word', 't']];

const DefinitionSchema: BedrockSchema = [
  ['definition', 't'],
  ['word-id', 'id'],
];

const SentenceSchema: BedrockSchema = [
  ['sentence', 't'],
  ['word-id', 'id'],
];

// One row per pal, in a ship's own /~ship/lexicon path: how a ship
// tells the ships it shares its Lexicon with who its %pals are.
const PalSchema: BedrockSchema = [['pal', 'p']];
const PAL_TYPE = '/lexicon-pal/0v1';
// How far the Lexicon network reaches: Pals+3 is four hops.
const MAX_HOPS = 4;

const sig = (ship: string) => (ship.startsWith('~') ? ship : `~${ship}`);

/** `/~our/pals-N`: the Lexicon view of our pals network, N hops past our pals. */
export const parseNetworkPath = (path: string) => {
  const m = /^\/(~[a-z-]+)\/pals-([0-3])$/.exec(path);
  return m ? { ship: m[1], radius: Number(m[2]) } : null;
};

const RelatedSchema: BedrockSchema = [
  ['related', 't'],
  ['word-id', 'id'],
];

export enum LEXICON_BEDROCK_TYPES {
  WORD = '/lexicon-word/0v4.fao37.8424p.trcih.kr5je.80jnn', // in dojo (sham (limo [['word' 't'] ~]))
  DEFINITION = '/lexicon-definition/0v3.omons.hajqb.643gt.jd474.8qoj1', //(sham (limo [['definition' 't'] ['word-id' 'id'] ~]))
  SENTENCE = '/lexicon-sentence/0v948nd.km7ue.1brbd.vqei5.hktbo', //(sham (limo [['sentence' 't'] ['word-id' 'id'] ~]))
  RELATED = '/lexicon-related/0v4.j76bl.v9ue2.9u19u.1mma8.641jf', //(sham (limo [['related' 't'] ['word-id' 'id'] ~]))
  VOTE = '/vote/0v0',
}

export enum LEXICON_TABLES {
  WORDS = 'lexicon_words',
  DEFINITIONS = 'lexicon_definitions',
  SENTENCES = 'lexicon_sentences',
  VOTES = 'votes',
}

class LexiconService extends AbstractService<LexiconUpdateType> {
  public db?: Database;

  constructor(options?: ServiceOptions, db?: Database) {
    super('LexiconService', options);
    this.db = db;
    if (options?.preload) {
      return;
    }
  }

  // ship -> hops from us, across %pals, as far as MAX_HOPS.
  private network = new Map<string, number>();
  // The radius the open Lexicon view shows, for live updates.
  private viewRadius = 0;
  private networkSync: Promise<void> | null = null;
  private resyncAgain = false;
  private hereTimer: any = null;

  async init() {
    //insert all the words/votes/definitions/sentences in our local sqlite database
    const { words, votes, definitions, sentences } = await this._getState();
    this._insertVotes(votes);
    this._insertWords(words);
    this._insertDefinitions(definitions);
    this._insertSentences(sentences);
    const conduit = APIConnection.getInstance().conduit;
    conduit.watch({
      app: 'bedrock',
      path: '/db',
      onEvent: (data: any) => this._onDbChanges(data),
      onError: () => log.warn('lexicon: bedrock /db watch refused'),
    });
    for (const path of ['/targets', '/leeches']) {
      conduit.watch({
        app: 'pals',
        path,
        onEvent: () => this._syncNetwork(),
        onError: () => log.warn('lexicon: %pals watch refused', path),
      });
    }
    conduit.watch({
      app: 'realm-here',
      path: '/updates',
      onEvent: () => this._onRealmHere(),
      onError: () => log.warn('lexicon: %realm-here watch refused'),
    });
    this._syncNetwork();
    return;
  }
  // INSERT statements
  private _insertVotes(votes: any) {
    if (!this.db?.open) return;

    const insert = this.db.prepare(
      `REPLACE INTO ${LEXICON_TABLES.VOTES} (
        id,
        received_at,
        parent_path,
        updated_at,
        revision,
        creator,
        created_at,
        up,
        path,
        type,
        parent_id,
        parent_type,
        v
      ) VALUES (
        @id,
        @received_at, 
        @parent_path, 
        @updated_at,
        @revision,
        @creator,
        @created_at,
        @up,
        @path,
        @type,
        @parent_id,
        @parent_type,
        @v
      )`
    );
    const insertMany = this.db.transaction((votes: any) => {
      for (const vote of votes) {
        insert.run({
          received_at: vote['received-at'],
          parent_path: vote.data['parent-path'],
          updated_at: vote['updated-at'],
          revision: vote['revision'],
          id: vote['id'],
          creator: vote['creator'],
          created_at: vote['created-at'],
          up: vote.data['up'] ? 1 : 0, //conver boolean to 1 or 0
          path: vote['path'],
          type: vote['type'],
          parent_id: vote.data['parent-id'],
          parent_type: vote.data['parent-type'],
          v: 0,
          // fall bock to zero since we have not-null constraint
        });
      }
    });
    insertMany(votes);
  }
  private _insertWords(words: any) {
    if (!this.db?.open) return;

    const insert = this.db.prepare(
      `REPLACE INTO ${LEXICON_TABLES.WORDS} (
        id,
        received_at,
        word,
        updated_at,
        revision,
        created_at,
        path,
        type,
        v
      ) VALUES (
        @id,
        @received_at, 
        @word, 
        @updated_at,
        @revision,
        @created_at,
        @path,
        @type,
        @v
      )`
    );
    const insertMany = this.db.transaction((words: any) => {
      for (const word of words) {
        insert.run({
          received_at: word['received-at'],
          word: word.data['word'], // should be data.word
          updated_at: word['updated-at'],
          revision: word['revision'],
          id: word['id'],
          created_at: word['created-at'],
          path: word['path'],
          type: word['type'],
          v: 0,
        });
      }
    });
    insertMany(words);
  }
  private _insertDefinitions(definitions: any) {
    if (!this.db?.open) return;
    const insert = this.db.prepare(
      `REPLACE INTO ${LEXICON_TABLES.DEFINITIONS} (
        id,
        received_at,
        definition,
        updated_at,
        revision,
        created_at,
        path,
        type,
        word_id,
        v
      ) VALUES (
        @id,
        @received_at, 
        @definition, 
        @updated_at,
        @revision,
        @created_at,
        @path,
        @type,
        @word_id,
        @v
      )`
    );

    const insertMany = this.db.transaction((definitions: any) => {
      for (const definition of definitions) {
        insert.run({
          received_at: definition['received-at'],
          definition: definition.data['definition'],
          updated_at: definition['updated-at'],
          revision: definition['revision'],
          id: definition['id'],
          created_at: definition['created-at'],
          path: definition['path'],
          type: definition['type'],
          word_id: definition.data['word-id'],
          v: 0,
        });
      }
    });
    insertMany(definitions);
  }
  private _insertSentences(sentences: any) {
    if (!this.db?.open) return;

    const insert = this.db.prepare(
      `REPLACE INTO ${LEXICON_TABLES.SENTENCES} (
        id,
        received_at,
        sentence,
        updated_at,
        revision,
        created_at,
        path,
        type,
        word_id,
        v
      ) VALUES (
        @id,
        @received_at, 
        @sentence, 
        @updated_at,
        @revision,
        @created_at,
        @path,
        @type,
        @word_id,
        @v
      )`
    );

    const insertMany = this.db.transaction((sentences: any) => {
      for (const sentence of sentences) {
        insert.run({
          received_at: sentence['received-at'],
          sentence: sentence.data['sentence'],
          updated_at: sentence['updated-at'],
          revision: sentence['revision'],
          id: sentence['id'],
          created_at: sentence['created-at'],
          path: sentence['path'],
          type: sentence['type'],
          word_id: sentence.data['word-id'],
          v: 0,
        });
      }
    });
    insertMany(sentences);
  }
  private _deleteWord(wordId: string) {
    if (!this.db?.open) return;
    const deleteWord = this.db.prepare(
      `DELETE FROM ${LEXICON_TABLES.WORDS} WHERE id = ?`
    );
    deleteWord.run(wordId);
  }
  private _deleteVote(voteId: string) {
    if (!this.db?.open) return;
    const deleteVote = this.db.prepare(
      `DELETE FROM ${LEXICON_TABLES.VOTES} WHERE id = ?`
    );
    deleteVote.run(voteId);
  }
  // database queries
  _getVotes(path: string) {
    if (!this.db?.open) return;
    const query = this.db.prepare(
      `SELECT * FROM ${LEXICON_TABLES.VOTES} WHERE path = ?;`
    );
    const result: any = query.all(path);
    return result;
  }
  _getWords(path: string) {
    if (!this.db?.open) return;
    const query = this.db.prepare(
      `SELECT * FROM ${LEXICON_TABLES.WORDS} WHERE path = ?;`
    );
    const result: any = query.all(path);
    return result;
  }
  _getDefinitions(path: string) {
    if (!this.db?.open) return;
    const query = this.db.prepare(
      `SELECT * FROM ${LEXICON_TABLES.DEFINITIONS} WHERE path = ?;`
    );
    const result: any = query.all(path);
    return result;
  }
  _getSentences(path: string) {
    if (!this.db?.open) return;
    const query = this.db.prepare(
      `SELECT * FROM ${LEXICON_TABLES.SENTENCES} WHERE path = ?;`
    );
    const result: any = query.all(path);
    return result;
  }
  async edit(
    rowID: string,
    path: string,
    type: string,
    data: any,
    schema: BedrockSchema
  ) {
    return APIConnection.getInstance().conduit.poke({
      app: 'bedrock',
      mark: 'db-action',
      json: {
        edit: {
          id: rowID,
          'input-row': {
            path: path,
            type: type,
            data: data,
            schema: schema,
          },
        },
      },
    });
  }
  async remove(rowID: string, path: string, type: string) {
    return APIConnection.getInstance().conduit.poke({
      app: 'bedrock',
      mark: 'db-action',
      json: {
        remove: {
          id: rowID,
          path: path,
          type: type,
        },
      },
    });
  }
  async runThread(
    path: string,
    type: string,
    data: any,
    schema: BedrockSchema
  ) {
    const json: Json = {
      create: {
        path: path,
        type: type,
        data: data,
        schema: schema,
      },
    };
    return APIConnection.getInstance().conduit.thread({
      inputMark: 'db-action',
      outputMark: 'db-vent',
      threadName: 'venter',
      body: json,
      desk: 'realm',
    });
  }
  // Lexicon-specific
  /* async relayWord() {
     *
     * How to get relays working:
     * -below relay creates a row in the relay table,
     *    where the data object is a reference to the original row
     *
     * -never copy the original row, allows fetch it from the original
     *    space and add it to the result of the state fetch so it appears in the UI
     *
     * -new votes should live in current space, but should also show the votes form the
     *    original space
    
    const targetPath = '/~lux/our';

    const data = {
      deleted: false,
      revision: 0,
      protocal: 'all',
      type: LEXICON_BEDROCK_TYPES.WORD,
      id: '/~lux/~2023.6.23..16.58.30..3b60',
      path: '/~lux/randy',
    };
    const json: any = {
      relay: {
        path: targetPath,
        type: 'relay',
        v: 0,
        data: data,
        schema: [],
      },
    };
    return APIConnection.getInstance().conduit.thread({
      inputMark: 'db-action',
      outputMark: 'db-vent',
      threadName: 'venter',
      body: json,
      desk: 'realm',
    });
  }
   */
  async createWord(path: string, word: string) {
    const data = [word];
    path = this._writePath(path);

    return this.runThread(path, LEXICON_BEDROCK_TYPES.WORD, data, WordSchema);
  }
  async editWord(path: string, wordID: string, word: string) {
    const data = [word];
    return await this.edit(
      wordID,
      path,
      LEXICON_BEDROCK_TYPES.WORD,
      data,
      WordSchema
    );
  }
  async removeWord(path: string, wordID: string) {
    return await this.remove(wordID, path, LEXICON_BEDROCK_TYPES.WORD);
  }
  async createDefinition(path: string, wordID: string, definition: string) {
    const data = [definition, wordID];
    path = this._writePath(path);
    return await this.runThread(
      path,
      LEXICON_BEDROCK_TYPES.DEFINITION,
      data,
      DefinitionSchema
    );
  }
  async createSentence(path: string, wordID: string, sentence: string) {
    const data = [sentence, wordID];
    path = this._writePath(path);
    return await this.runThread(
      path,
      LEXICON_BEDROCK_TYPES.SENTENCE,
      data,
      SentenceSchema
    );
  }
  async createRelated(path: string, wordID: string, related: string) {
    const data = [related, wordID];
    path = this._writePath(path);
    return await this.runThread(
      path,
      LEXICON_BEDROCK_TYPES.RELATED,
      data,
      RelatedSchema
    );
  }
  async voteOnWord(
    path: string,
    wordID: string,
    voteId: string,
    vote: boolean | null,
    ship: string
  ) {
    if (vote === null) {
      const row: any = this.db
        ?.prepare(`SELECT path FROM ${LEXICON_TABLES.VOTES} WHERE id = ?`)
        .get(voteId);
      return await this.remove(
        voteId,
        row?.path ?? this._writePath(path),
        LEXICON_BEDROCK_TYPES.VOTE
      );
    } else {
      // A vote lives in our own path; it names the word's path as its parent.
      const parentPath = this._rowPath(wordID) ?? path;
      path = this._writePath(path);
      // Example vote
      const data = {
        up: vote,
        ship,
        'parent-type': LEXICON_BEDROCK_TYPES.WORD,
        'parent-id': wordID,
        'parent-path': parentPath,
      };

      // add conditionals for editing instead of creating
      return await this.runThread(path, LEXICON_BEDROCK_TYPES.VOTE, data, []);
    }
  }
  async subscribePath(path: string) {
    const view = parseNetworkPath(path);
    if (view) {
      // The bedrock /db watch from init carries every path we hold.
      this.viewRadius = view.radius;
      return true;
    }
    return APIConnection.getInstance().conduit.watch({
      app: 'bedrock',
      path: `/path${path}`,
      onEvent: (data) => {
        //send update to the IPC update handler in app.store
        this.sendUpdate({ type: 'lexicon-update', payload: data });
        // sync changes to sql db here
        this.onUpdate(data);
      },
      onError: () => console.log('Subscription rejected.'),
      onQuit: () => console.log('Kicked from subscription.'),
    });
  }
  onUpdate(update: any) {
    if (update.length === 0) return;
    const type = update[0].change;
    if (type === 'add-row') {
      //insert a new row into the db
      const change = update[0].row.type;
      switch (change) {
        case LEXICON_BEDROCK_TYPES.WORD: {
          this._insertWords([update[0].row]);
          break;
        }
        case LEXICON_BEDROCK_TYPES.DEFINITION: {
          this._insertDefinitions([update[0].row]);
          break;
        }
        case LEXICON_BEDROCK_TYPES.SENTENCE: {
          this._insertSentences([update[0].row]);
          break;
        }
        case LEXICON_BEDROCK_TYPES.VOTE: {
          this._insertVotes([update[0].row]);
          break;
        }
      }
    } else if (type === 'del-row') {
      //delete a row from the db
      const change = update[0].type;
      switch (change) {
        case LEXICON_BEDROCK_TYPES.WORD: {
          this._deleteWord(update[0].id);
          break;
        }
        case LEXICON_BEDROCK_TYPES.VOTE: {
          this._deleteVote(update[0].id);
          break;
        }
      }
    }
  }
  getPath(path: string) {
    const view = parseNetworkPath(path);
    if (!view) return this._getPath(path);
    this.viewRadius = view.radius;
    const merged = { words: [], definitions: [], sentences: [], votes: [] } as any;
    for (const p of this._networkPaths(view.radius)) {
      const part: any = this._getPath(p);
      merged.words.push(...(part.words ?? []));
      merged.definitions.push(...(part.definitions ?? []));
      merged.sentences.push(...(part.sentences ?? []));
      merged.votes.push(...(part.votes ?? []));
    }
    return merged;
  }

  /** The network as the settings menu shows it: hops -> ships. */
  getNetwork() {
    const byHops: Record<number, string[]> = {};
    this.network.forEach((hops, ship) => {
      (byHops[hops] = byHops[hops] ?? []).push(ship);
    });
    return byHops;
  }

  //
  // The pals network
  //

  private _our() {
    return sig(APIConnection.getInstance().conduit.ship);
  }

  private _ourPath() {
    return `/${this._our()}/lexicon`;
  }

  /** Where a write from the network view goes: our own path. */
  private _writePath(path: string) {
    return parseNetworkPath(path) ? this._ourPath() : path;
  }

  private _rowPath(id: string): string | null {
    if (!this.db?.open) return null;
    for (const table of [
      LEXICON_TABLES.WORDS,
      LEXICON_TABLES.DEFINITIONS,
      LEXICON_TABLES.SENTENCES,
    ]) {
      const row: any = this.db
        .prepare(`SELECT path FROM ${table} WHERE id = ?`)
        .get(id);
      if (row) return row.path;
    }
    return null;
  }

  /** Paths of us and of every ship within [radius] hops past our pals. */
  private _networkPaths(radius: number) {
    const paths = [this._ourPath()];
    this.network.forEach((hops, ship) => {
      if (hops >= 1 && hops <= radius + 1) paths.push(`/${ship}/lexicon`);
    });
    return paths;
  }

  private _inView(path: string) {
    return this._networkPaths(this.viewRadius).includes(path);
  }

  private _onDbChanges(data: any) {
    const changes: any[] = Array.isArray(data) ? data : [];
    let palsChanged = false;
    const visible: any[] = [];
    for (const change of changes) {
      const type = change?.row?.type ?? change?.type;
      if (type === PAL_TYPE) {
        palsChanged = true;
        continue;
      }
      this.onUpdate([change]);
      const path = change?.row?.path ?? change?.path;
      if (!path || this._inView(path)) visible.push(change);
    }
    if (visible.length) {
      this.sendUpdate({ type: 'lexicon-update', payload: visible });
    }
    if (palsChanged) this._syncNetwork();
  }

  private _poke(json: any) {
    return APIConnection.getInstance()
      .conduit.poke({ app: 'bedrock', mark: 'db-action', json })
      .catch((e: any) => log.warn('lexicon: bedrock refused', Object.keys(json)[0], e));
  }

  /** One sync at a time; a request during one runs it once more after. */
  private _syncNetwork(): Promise<void> {
    if (this.networkSync) {
      this.resyncAgain = true;
      return this.networkSync;
    }
    this.networkSync = this._doSyncNetwork()
      .catch((e) => log.warn('lexicon: network sync failed', e))
      .finally(() => {
        this.networkSync = null;
        if (this.resyncAgain) {
          this.resyncAgain = false;
          this._syncNetwork();
        }
      });
    return this.networkSync;
  }

  private async _doSyncNetwork() {
    const conduit = APIConnection.getInstance().conduit;
    const our = this._our();
    const ourPath = this._ourPath();
    const pals = await conduit.scry({ app: 'pals', path: '/json' });
    if (!pals) {
      log.warn('lexicon: %pals did not answer; is it installed?');
      return;
    }
    const ourPals = Object.keys(pals.outgoing ?? {}).map(sig);
    let state = await conduit.scry({ app: 'bedrock', path: '/db' });
    if (!state) return;

    // Our own path, which we host.
    const hasPath = (state.paths ?? []).some((p: any) => p.path === ourPath);
    if (!hasPath) {
      await this._poke({
        'create-path': {
          path: ourPath,
          replication: 'host',
          peers: [{ ship: our, role: 'host' }],
        },
      });
      state = (await conduit.scry({ app: 'bedrock', path: '/db' })) ?? state;
    }

    // Publish our pals, as rows of our path.
    const palRows: any[] =
      (state['data-tables'] ?? []).find((t: any) => t.type === PAL_TYPE)?.rows ?? [];
    const palOf = (r: any) => sig(String(r.data?.pal ?? ''));
    const mine = palRows.filter((r) => r.path === ourPath);
    const published = new Set(mine.map(palOf));
    for (const pal of ourPals) {
      if (!published.has(pal)) {
        await this._poke({
          create: { path: ourPath, type: PAL_TYPE, data: [pal], schema: PalSchema },
        });
      }
    }
    for (const row of mine) {
      if (!ourPals.includes(palOf(row))) {
        await this._poke({ remove: { id: row.id, path: ourPath, type: PAL_TYPE } });
      }
    }

    // Walk the pals graph: our pals from %pals, everyone else's from
    // the pal rows of the paths they share with us.
    const palsOf = (ship: string) =>
      ship === our
        ? ourPals
        : palRows.filter((r) => r.path === `/${ship}/lexicon`).map(palOf);
    const hops = new Map<string, number>([[our, 0]]);
    let frontier = [our];
    for (let d = 1; d <= MAX_HOPS && frontier.length; d++) {
      const next: string[] = [];
      for (const ship of frontier) {
        for (const pal of palsOf(ship)) {
          if (!hops.has(pal)) {
            hops.set(pal, d);
            next.push(pal);
          }
        }
      }
      frontier = next;
    }
    hops.delete(our);
    this.network = hops;

    // Share our path with the ships of the network that run Realm, and
    // only with them. Bedrock tells every peer about every other one, so
    // a ship without Realm would only pile up messages it can't take.
    const peers: string[] = (state.peers ?? [])
      .filter((p: any) => p.path === ourPath && p.ship !== our)
      .map((p: any) => sig(p.ship));
    const here = await this._realmShips(Array.from(new Set([...hops.keys(), ...peers])));
    if (here) {
      // Peers that don't run Realm, or that we can't tell about and that
      // left the network, go quietly: nothing is sent to them.
      const drop = peers.filter(
        (s) => here[s] === false || (!hops.has(s) && here[s] !== true)
      );
      if (drop.length) {
        await this._poke({ 'drop-peers': { path: ourPath, ships: drop } });
      }
      // Realm ships that left the network are told, as before.
      for (const ship of peers) {
        if (!hops.has(ship) && here[ship] === true) {
          await this._poke({ 'kick-peer': { path: ourPath, ship } });
        }
      }
      for (const ship of hops.keys()) {
        if (here[ship] === true && !peers.includes(ship)) {
          await this._poke({ 'add-peer': { path: ourPath, ship, role: 'member' } });
        }
      }
    } else {
      log.warn('lexicon: %realm-here did not answer; not changing who we share with');
    }
    this.sendUpdate({ type: 'lexicon-network', payload: this.getNetwork() });
  }

  /**
   * Which of these ships run Realm, as far as %realm-here knows yet:
   * true, false, or missing while it is still asking (it reads each
   * ship's marker by remote scry, at most weekly, without messaging it;
   * each answer comes on /updates and syncs the network again).
   * Null when %realm-here isn't there (an older realm desk).
   */
  private async _realmShips(ships: string[]): Promise<Record<string, boolean> | null> {
    const conduit = APIConnection.getInstance().conduit;
    try {
      if (ships.length) {
        await conduit.poke({ app: 'realm-here', mark: 'json', json: { probe: ships } });
      }
      const res = await conduit.scry({ app: 'realm-here', path: '/ships' });
      return res && typeof res === 'object' ? res : null;
    } catch (e) {
      return null;
    }
  }

  /** %realm-here learned about a ship: sync once things settle. */
  private _onRealmHere() {
    clearTimeout(this.hereTimer);
    this.hereTimer = setTimeout(() => this._syncNetwork(), 5000);
  }
  _getPath(path: string) {
    // fetch from db all the rows lexicon needs at the given path
    const words = this._getWords(path);
    const definitions = this._getDefinitions(path);
    const sentences = this._getSentences(path);
    const votes = this._getVotes(path);
    return { words, definitions, sentences, votes };
  }
  async _getState() {
    const result = await APIConnection.getInstance().conduit.scry({
      app: 'bedrock',
      path: '/db',
    });

    let words: any = [];
    let votes: any = [];
    let definitions: any = [];
    let sentences: any = [];

    if (result) {
      result['data-tables'].forEach((item: any) => {
        if (item.type === LEXICON_BEDROCK_TYPES.WORD) {
          words = item.rows;
        } else if (item.type === LEXICON_BEDROCK_TYPES.VOTE) {
          votes = item.rows;
        } else if (item.type === LEXICON_BEDROCK_TYPES.DEFINITION) {
          definitions = item.rows;
        } else if (item.type === LEXICON_BEDROCK_TYPES.SENTENCE) {
          sentences = item.rows;
        }
      });
    }
    return { words, votes, definitions, sentences };
  }
  async getDictonaryDefinition(word: string) {
    try {
      const result = await fetch(
        'https://api.dictionaryapi.dev/api/v2/entries/en/' + word
      );
      const data = await result.json();
      return data;
    } catch (e) {
      return [];
    }
  }
}

export default LexiconService;

// Generate preload
const LexiconServiceInstance = LexiconService.preload(
  new LexiconService({ preload: true })
);

export const lexiconPreload = {
  ...LexiconServiceInstance,
};
