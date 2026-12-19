import { app } from 'electron';
import log from 'electron-log';
import fs from 'fs';
import moment from 'moment';
import path from 'path';

import { S3Client, StorageAcl } from '../../../renderer/lib/S3Client';
import { getCookie } from '../../lib/shipHelpers';
import AbstractService, { ServiceOptions } from '../abstract.service';
import { APIConnection, ConduitSession } from '../api';
import AuthService from '../auth/auth.service';
import ChatService from './chat/chat.service';
import { FriendsService } from './friends/friends.service';
import { GrubberyService } from './grubbery/grubbery.service';
import LexiconService from './lexicon/lexicon.service';
import { NotesService } from './notes/notes.service';
import NotificationsService from './notifications/notifications.service';
import { PetService } from './pet/pet.service';
import { SettingsService } from './settings/settings.service';
import { ShipDB } from './ship.db';
import { Credentials } from './ship.types.ts';
import BazaarService from './spaces/bazaar.service';
import SpacesService from './spaces/spaces.service';
import TheaterService from './theater/theater.service';
import TroveService from './trove/trove.service';
import TrunkService from './trunk/trunk.service';
import WalletService from './wallet/wallet.service';

export type S3CredentialsAndConfig = {
  credentials: {
    accessKeyId: string;
    secretAccessKey: string;
    endpoint: string;
  };
  configuration: {
    currentBucket: string;
    region: string;
    publicUrlBase?: string;
    service?: string;
  };
};

type StorageSettings = {
  credentials: S3CredentialsAndConfig['credentials'] | null;
  configuration: S3CredentialsAndConfig['configuration'] | null;
};

type StoragePlan =
  | { mode: 'memex'; token: string }
  | ({ mode: 's3' } & S3CredentialsAndConfig)
  | { mode: 'none'; why: string };

/** An upload's address, or why it couldn't be made (error, with Location ''). */
export type UploadResult = { Location: string; key: string; error?: string };

/** Tlon's upload service for ships it hosts (%storage's "presigned-url"). */
const MEMEX = 'https://memex.tlon.network';

/** Tlon's own rule (hosting.ts nodeUrlIsHosted): a ship Tlon hosts lives at *.tlon.network. */
function tlonHosted(url?: string): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.endsWith('tlon.network') || host.endsWith('.test.tlon.systems');
  } catch {
    return false;
  }
}

export class ShipService extends AbstractService<any> {
  public patp: string;
  private shipDB?: ShipDB;
  private serviceOptions: ServiceOptions = { preload: false, verbose: false };
  private authService: AuthService | null = null;
  services?: {
    notifications: NotificationsService;
    chat: ChatService;
    friends: FriendsService;
    spaces: SpacesService;
    bazaar: BazaarService;
    wallet: WalletService;
    notes: NotesService;
    lexicon: LexiconService;
    trove: TroveService;
    settings: SettingsService;
    trunk: TrunkService;
    pet: PetService;
    grubbery: GrubberyService;
    theater: TheaterService;
  };

  constructor(
    patp: string,
    password: string,
    clientSideEncryptionKey: string,
    options?: ServiceOptions
  ) {
    super('shipService', options);
    this.patp = patp;
    if (options?.preload) return;
    if (options) {
      this.serviceOptions = options;
    }
    this.shipDB = new ShipDB(this.patp, password, clientSideEncryptionKey);
    // this.encryptDb(password);
    if (options?.verbose) {
      log.info(
        'ship.service.ts:',
        `Created ship database for ${patp} with client-side encryption key`,
        clientSideEncryptionKey
      );
    }
    app.on('quit', () => {
      this.shipDB?.disconnect();
    });
  }

  public async construct() {
    if (!this.shipDB) return;
    const credentials = this.shipDB.getCredentials();
    if (!credentials.cookie) {
      if (this.serviceOptions?.verbose) {
        log.info('ship.service.ts:', 'No cookie found, getting cookie...');
      }
      try {
        const cookie = await getCookie({
          serverUrl: credentials.url,
          serverCode: credentials.code,
        });
        if (cookie) {
          if (this.serviceOptions?.verbose) {
            log.info('ship.service.ts:', 'Got cookie, setting credentials...');
          }
          this.setCredentials(credentials.url, credentials.code, cookie);
          await this._openConduit({ ...credentials, patp: this.patp, cookie });
          this._registerServices();
        } else {
          log.error('ship.service.ts:', 'Failed to get cookie');
        }
      } catch (e) {
        log.error(e);
      }
    } else {
      await this._openConduit(credentials);
      this._registerServices();
    }
  }

  async _openConduit(credentials: any) {
    return new Promise((resolve, reject) => {
      APIConnection.getInstance({
        ...credentials,
        ship: this.patp,
      })
        .conduit.on('connected', () => {
          resolve(null);
        })
        .on('failed', () => {
          log.info('ship.service.ts:', 'Conduit failed');
          this.shipDB?.setCredentials(credentials.url, credentials.code, null);
          this.authService?._setLockfile({ ...credentials, cookie: null });
          APIConnection.getInstance().closeChannel();
          resolve(null);
        })
        .on('refreshed', (session: ConduitSession) => {
          // log.info('ship.service.ts:', 'Conduit refreshed', session);
          this.shipDB?.setCredentials(
            session.url,
            session.code,
            session.cookie
          );
          resolve(null);
        })
        .on('error', (err: any) => {
          log.error('ship.service.ts:', 'Conduit error', err);
          reject(err);
        });
    });
  }

  private _registerServices() {
    if (!this.shipDB) return;
    log.info(
      'ship.service.ts:',
      'Creating ship sub-services (rooms, notifications, chat, friends, spaces, bazaar)...'
    );
    this.services = {
      chat: new ChatService(this.serviceOptions, this.shipDB.db),
      notifications: new NotificationsService(
        this.serviceOptions,
        this.shipDB.db
      ),
      bazaar: new BazaarService(this.serviceOptions, this.shipDB.db),
      spaces: new SpacesService(this.serviceOptions, this.shipDB.db, this.patp),
      friends: new FriendsService(this.serviceOptions, this.shipDB.db),
      wallet: new WalletService(undefined, this.shipDB.db),
      notes: new NotesService(undefined, this.shipDB.db),
      lexicon: new LexiconService(undefined, this.shipDB.db),
      trove: new TroveService(undefined, this.shipDB.db),
      settings: new SettingsService(this.serviceOptions, this.shipDB.db),
      trunk: new TrunkService(this.serviceOptions),
      pet: new PetService(this.serviceOptions),
      grubbery: new GrubberyService(this.serviceOptions),
      theater: new TheaterService(this.serviceOptions),
    };
  }

  public async init(authService: AuthService) {
    this.authService = authService;
    this.initSpaces();
    this.initChat();
    this.initLexicon();
    this.services?.trunk.init();
    this.services?.pet.init();
  }

  private async initSpaces() {
    await this.services?.bazaar.init();
    this.services?.spaces.init();
  }

  private async initChat() {
    await this.services?.chat.init();
    this.services?.notifications.init();
  }

  private async initLexicon() {
    await this.services?.lexicon.init();
  }

  public async getOurPassport() {
    return await this.services?.friends.fetchOur();
  }

  public updateCookie(cookie: string) {
    if (!this.credentials) return;

    this.shipDB?.setCredentials(
      this.credentials.url,
      this.credentials.code,
      cookie
    );
  }

  public setCredentials(url: string, code: string, cookie: string) {
    this.shipDB?.setCredentials(url, code, cookie);
  }

  get credentials(): Credentials | undefined {
    if (!this.shipDB) {
      log.warn('ship.service.ts:', 'No ship database found');
      return undefined;
    }

    return this.shipDB.getCredentials();
  }

  public getServerCode(): string | undefined {
    if (!this.shipDB) {
      log.warn('ship.service.ts:', 'No ship database found');
      return undefined;
    }

    return this.shipDB.getCredentials().code;
  }

  public decryptDb(password: string) {
    if (!this.shipDB) return;

    log.info('ship.service.ts:', 'Decrypting ship database...');

    this.shipDB.decrypt(password);
  }

  public encryptDb(password: string) {
    if (!this.shipDB) return;

    log.info('ship.service.ts:', 'Encrypting ship database...');

    this.shipDB.encrypt(password);
  }

  public async cleanupServices() {
    this.services?.chat.reset();
    this.services?.notifications.reset();
    this.services?.friends.reset();
    this.services?.spaces.reset();
    this.services?.bazaar.reset();
    this.services?.trunk.reset();
    this.services?.pet.reset();
    this.services?.grubbery.reset();
    this.services?.theater.dropAll();
  }

  public async cleanup() {
    // remove all ipcMain listeners
    this.removeHandlers();
    this.cleanupServices();
    // if the ship is too slow, just skip closing the channel
    // so we dont hang the app for too long
    const timeout = setTimeout(() => {
      Promise.resolve();
      log.warn(
        'ship.service.ts, cleanup(): took too long to close channel, skipping'
      );
    }, 1000);
    await APIConnection.getInstance().closeChannel();
    clearTimeout(timeout);
    this.shipDB?.disconnect();
  }

  public async getOurGroups(): Promise<{ [path: string]: any }> {
    const response = await APIConnection.getInstance().conduit.scry({
      app: 'spaces',
      path: '/groups', // the spaces scry is at the root of the path
    });
    // return response.groups;
    return Array.from(Object.values(response.groups));
  }
  public async getGroup(path: string): Promise<{ [path: string]: any }> {
    const response = await APIConnection.getInstance().conduit.scry({
      app: 'spaces',
      path: `/groups${path}`, // the spaces scry is at the root of the path
    });
    return response;
    // return Array.from(Object.values(response.groups));
  }
  public async getGroupMembers(path: string): Promise<{ [path: string]: any }> {
    return await APIConnection.getInstance().conduit.scry({
      app: 'spaces',
      path: `/groups${path}/members`, // the spaces scry is at the root of the path
    });
    // return Array.from(Object.values(response.groups));
  }

  // ----------------------------------------
  // ------------------ S3 ------------------
  // ----------------------------------------

  /** %storage's settings, as Tlon keeps them (older ships: Realm's %api-store copy). */
  private async _readStorage(): Promise<StorageSettings | null> {
    const conduit = APIConnection.getInstance().conduit;
    const field = (r: any, name: string) =>
      r?.['storage-update']?.[name] ?? r?.[name] ?? null;
    try {
      const [creds, conf] = await Promise.all([
        conduit.scry({ app: 'storage', path: '/credentials' }),
        conduit.scry({ app: 'storage', path: '/configuration' }),
      ]);
      return {
        credentials: field(creds, 'credentials'),
        configuration: field(conf, 'configuration'),
      };
    } catch {
      // no %storage: Realm's own copy of it
    }
    try {
      const [credentials, configuration] = await Promise.all([
        conduit.scry({ app: 'api-store', path: '/credentials' }),
        conduit.scry({ app: 'api-store', path: '/configuration' }),
      ]);
      return { credentials, configuration };
    } catch {
      log.error('ship.service.ts: Failed to read storage settings.');
      return null;
    }
  }

  /**
   * Where uploads go, decided as Tlon's app decides (storageApi.ts): a ship
   * Tlon hosts uses Tlon's storage (Memex) when %storage says
   * "presigned-url" or it has no S3 of its own; every other ship uses its own
   * S3, whatever that switch says.
   */
  private async _storagePlan(): Promise<StoragePlan> {
    const s = await this._readStorage();
    const c = s?.credentials;
    const f = s?.configuration;
    const ownS3 = Boolean(
      c?.endpoint?.trim() &&
        c?.accessKeyId?.trim() &&
        c?.secretAccessKey?.trim()
    );
    const presigned = f?.service === 'presigned-url';
    if (tlonHosted(this.credentials?.url) && (presigned || !ownS3)) {
      try {
        const token = await APIConnection.getInstance().conduit.scry({
          app: 'genuine',
          path: '/secret',
        });
        if (typeof token === 'string' && token.trim())
          return { mode: 'memex', token: token.trim() };
      } catch {
        // falls through to the message below
      }
      return {
        mode: 'none',
        why: "Tlon's hosted storage didn't answer for your ship. Try again, or add your own S3 storage in Tlon's settings.",
      };
    }
    if (ownS3 && c && f?.currentBucket) {
      return { mode: 's3', credentials: c, configuration: f };
    }
    if (presigned) {
      return {
        mode: 'none',
        why: "Your ship's storage is set to Tlon's hosted storage, which works only for ships Tlon hosts. Add your own S3 storage in Tlon's settings.",
      };
    }
    return {
      mode: 'none',
      why: 'To upload, set up S3 storage for your ship in Tlon\u2019s settings (Storage).',
    };
  }

  /** Whether uploads can work, and if not, why (no keys leave this process). */
  public async storageStatus(): Promise<{ canUpload: boolean; why?: string }> {
    const plan = await this._storagePlan();
    return plan.mode === 'none'
      ? { canUpload: false, why: plan.why }
      : { canUpload: true };
  }

  /** The ship's own S3 settings, for deleting files (null on Tlon's storage). */
  public async _getS3Bucket(): Promise<S3CredentialsAndConfig | null> {
    const plan = await this._storagePlan();
    return plan.mode === 's3'
      ? { credentials: plan.credentials, configuration: plan.configuration }
      : null;
  }

  public async uploadFileAnon(
    args: FileUploadParams
  ): Promise<UploadResult | null> {
    return this.uploadFile(args, true);
  }

  public async uploadFile(
    args: FileUploadParams,
    withoutName?: boolean
  ): Promise<UploadResult | null> {
    try {
      let fileContent: Buffer | undefined;
      let fileName = 'clipboard';
      let fileExtension = '';
      if (args.source === 'file' && typeof args.content === 'string') {
        fileContent = fs.readFileSync(args.content);
        const base = path.basename(args.content);
        const dot = base.lastIndexOf('.');
        fileName = dot > 0 ? base.slice(0, dot) : base;
        fileExtension = dot > 0 ? base.slice(dot + 1) : '';
      } else if (args.source === 'buffer') {
        fileContent = Buffer.from(args.content, 'base64');
        if (args.fileName) {
          const dot = args.fileName.lastIndexOf('.');
          fileName = dot > 0 ? args.fileName.slice(0, dot) : args.fileName;
          fileExtension = dot > 0 ? args.fileName.slice(dot + 1) : '';
        }
      }
      if (!fileContent) throw new Error('No file content found');
      if (!fileExtension)
        fileExtension = (args.contentType.split('/')[1] ?? '').replace(
          /[^a-z0-9]/gi,
          ''
        );
      const contentType = args.contentType || 'application/octet-stream';
      const safeName =
        fileName.replace(/[^\w.-]+/g, '-').slice(0, 60) || 'file';
      const ext = fileExtension ? `.${fileExtension}` : '';

      const plan = await this._storagePlan();
      if (plan.mode === 'none')
        return { Location: '', key: '', error: plan.why };

      if (plan.mode === 'memex') {
        const who = this.patp.replace(/^~/, '');
        const key = `${who}/${moment.utc().format('YYYY.M.D..HH.mm.ss')}-${
          withoutName ? 'upload' : safeName
        }${ext}`;
        const ask = await fetch(`${MEMEX}/v1/${who}/upload`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: plan.token,
            contentLength: fileContent.length,
            contentType,
            fileName: key,
          }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!ask.ok)
          return {
            Location: '',
            key: '',
            error: `Tlon's hosted storage refused the upload (${ask.status}).`,
          };
        const got = (await ask.json()) as { url?: string; filePath?: string };
        if (!got?.url || !got?.filePath)
          return {
            Location: '',
            key: '',
            error: "Tlon's hosted storage gave no upload address.",
          };
        const put = await fetch(got.url, {
          method: 'PUT',
          headers: {
            'Content-Type': contentType,
            'Cache-Control': 'public, max-age=3600',
          },
          body: fileContent,
          signal: AbortSignal.timeout(300_000),
        });
        if (!put.ok)
          return {
            Location: '',
            key: '',
            error: `Tlon's hosted storage refused the file (${put.status}).`,
          };
        return { Location: got.filePath, key };
      }

      // the ship's own S3
      const { credentials, configuration } = plan;
      // a little shim for an endpoint that starts with the bucket
      const scheme = credentials.endpoint.startsWith('http://')
        ? 'http'
        : 'https';
      let endp = credentials.endpoint
        .replace(/^https?:\/\//, '')
        .replace(/\/+$/, '');
      if (endp.split('.')[0] === configuration.currentBucket) {
        endp = endp.split('.').slice(1).join('.');
      }
      const client = new S3Client({
        endpoint: `${scheme}://${endp}`,
        credentials,
        region: configuration.region || 'us-east-1',
        // the address returned below is path-style too, as Tlon's app uses
        forcePathStyle: true,
      });
      const key = `${this.patp}/${moment().unix()}${
        withoutName ? '' : '-' + safeName
      }${ext}`;
      const params = {
        Bucket: configuration.currentBucket,
        Key: key,
        Body: fileContent,
        ACL: StorageAcl.PublicRead,
        ContentType: contentType,
      };
      let uploadResponse;
      try {
        uploadResponse = await client.upload(params).promise();
      } catch (e: any) {
        // public-read isn't for every storage (Cloudflare R2: 501, uniform access: 400)
        const status = e?.$metadata?.httpStatusCode;
        if (status !== 400 && status !== 501) throw e;
        const { ACL: _acl, ...noAcl } = params;
        uploadResponse = await client.upload(noAcl as any).promise();
      }
      if (uploadResponse['$metadata'].httpStatusCode !== 200)
        throw new Error('upload refused');
      const Location = configuration.publicUrlBase
        ? `${configuration.publicUrlBase.replace(/\/+$/, '')}/${key}`
        : `${scheme}://${endp}/${params.Bucket}/${key}`;
      return { Location, key };
    } catch (err) {
      log.error('ship.service.ts: Failed to upload file.', err);
      return null;
    }
  }

  public async deleteFile(args: { key: string }): Promise<any> {
    return await new Promise((resolve, reject) => {
      this._getS3Bucket()
        .then(async (response) => {
          log.info('ship.service.ts: deleting from S3');
          if (!response) return;
          // a little shim to handle people who accidentally included their bucket at the front of the credentials.endpoint
          let endp = response.credentials.endpoint;
          if (endp.split('.')[0] === response.configuration.currentBucket) {
            endp = endp.split('.').slice(1).join('.');
          }
          const client = new S3Client({
            credentials: response.credentials,
            endpoint: endp,
          });

          const params = {
            Bucket: response.configuration.currentBucket,
            Key: args.key,
          };
          const result = await client.delete(params).promise();
          resolve(result);
        })
        .catch(reject);
    });
  }

  getPassport() {
    if (!this.services) return;
    return this.services.friends.fetchOur();
  }

  updatePassport(
    nickname: string,
    bio?: string,
    avatar?: string,
    color?: string,
    cover?: string
  ) {
    if (!this.services) return;

    return this.services.friends.saveContact(this.patp, {
      nickname,
      bio,
      avatar,
      color,
      cover,
    });
  }

  static _deleteShipDB(patp: string) {
    const dbPath = path.join(app.getPath('userData'), `${patp}.sqlite`);
    if (fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
    }
  }
}

export default ShipService;

// Generate preload
export const shipPreload = ShipService.preload(
  new ShipService('', '', '', { preload: true })
);

export interface FileUploadParams {
  source: 'file' | 'buffer';
  // when source='file', content is filename; otherwise
  //   content should be clipboard contents (base64)
  content: string;
  contentType: string;
  /** for a buffer: the file's own name, if it has one */
  fileName?: string;
}
