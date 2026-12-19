import { GrubberyIPC } from 'renderer/stores/ipc';

import { grub, GrubError } from '../Grubbery/grub';

/** Auspex's JSON API, under /apps/auspex on the ship. */

const BASE = '/apps/auspex/api';

export type Verdict = 'verified' | 'unverified' | 'forged';

export type Attachment = {
  name: string;
  size: number;
  mime: string;
  hash: string;
};
export type AttachRef = { name: string; mime: string; hash: string };

export type Message = {
  id: string;
  from: string;
  to: string[];
  subject: string;
  body: string;
  'body-mime': string;
  sent: number;
  prev: string | null;
  attachments?: Attachment[];
  verdict: Verdict;
  read: boolean;
};

export type Thread = {
  id: string;
  messages: Message[];
  participants: string[];
  last: number;
  unreadable: number;
  archived: boolean;
  labels: string[];
  folded: string[];
};

export type InboxEntry = {
  id: string;
  subject: string;
  from: string;
  snippet: string;
  verdict: Verdict;
  forged: boolean;
  count: number;
  last: number;
  unread: boolean;
  participants: string[];
  unreadable: number;
  archived: boolean;
  labels: string[];
};

export type View = 'inbox' | 'sent' | 'archived' | 'all' | 'label';

export type Page = {
  total: number;
  offset: number;
  limit: number;
  view: View;
  threads: InboxEntry[];
  unread: number;
  labels: string[];
};

export type Draft = {
  id: string;
  to: string[];
  subject: string;
  body: string;
  prev: string | null;
  at: number;
};

export type Refusal = { ship: string; why: string };

/** The /keep stream that moves whenever mail arrives, leaves or changes. */
export const BEACON =
  '/grubbery/api/keep/apps/shell/desks/auspex.desk/desk/data/auspex.auspex_app/beacon/rev';

export const page = async (
  view: View,
  opts: { label?: string; q?: string; offset?: number; limit?: number } = {}
): Promise<Page> => {
  const p = new URLSearchParams({ view });
  if (opts.label) p.set('label', opts.label);
  if (opts.q) p.set('q', opts.q);
  if (opts.offset) p.set('offset', String(opts.offset));
  p.set('limit', String(opts.limit ?? 100));
  const pg = await grub<Page>(`${BASE}/inbox?${p.toString()}`);
  return {
    ...pg,
    threads: Array.isArray(pg.threads) ? pg.threads : [],
    unread: typeof pg.unread === 'number' ? pg.unread : 0,
    labels: Array.isArray(pg.labels) ? pg.labels : [],
  };
};

export const thread = async (id: string): Promise<Thread | null> => {
  try {
    return await grub<Thread>(`${BASE}/thread/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e instanceof GrubError && e.status === 404) return null;
    throw e;
  }
};

export const whoami = () =>
  grub<{ ship: string; caps: { keys: boolean } }>(`${BASE}/whoami`);

export const drafts = async () => {
  const d = await grub<Draft[]>(`${BASE}/drafts`);
  return Array.isArray(d) ? d : [];
};

export const send = async (
  to: string[],
  subject: string,
  body: string,
  prev: string | null,
  attachments: AttachRef[] = []
): Promise<Refusal[]> => {
  const r = await grub<{ refused?: Refusal[] }>(`${BASE}/send`, {
    json: {
      to,
      subject,
      body,
      prev,
      ...(attachments.length ? { attachments } : {}),
    },
  });
  return Array.isArray(r?.refused) ? r.refused : [];
};

export const markRead = (threadId: string, ids: string[]) =>
  ids.length
    ? grub(`${BASE}/read`, { json: { 'thread-id': threadId, 'msg-ids': ids } })
    : Promise.resolve();

export const markUnread = (threadId: string, ids: string[]) =>
  ids.length
    ? grub(`${BASE}/unread`, {
        json: { 'thread-id': threadId, 'msg-ids': ids },
      })
    : Promise.resolve();

export const setArchived = (threadId: string, archived: boolean) =>
  grub(`${BASE}/archive`, { json: { 'thread-id': threadId, archived } });

export const setLabel = (threadId: string, label: string, add: boolean) =>
  grub(`${BASE}/label`, { json: { 'thread-id': threadId, label, add } });

export const deleteThread = (threadId: string) =>
  grub(`${BASE}/delete-thread`, { json: { 'thread-id': threadId } });

/** A draft's id is minted here: an @uv, unique among this ship's drafts. */
export const newDraftId = () => {
  const d = '0123456789abcdefghijklmnopqrstuv';
  const b = new Uint8Array(15);
  crypto.getRandomValues(b);
  const g = (n: number) =>
    [...b.slice(n, n + 5)].map((x) => d[x % 32]).join('');
  // an @uv's leading group carries no leading zero
  const first = d[1 + (b[0] % 31)] + g(1).slice(1);
  return `0v${first}.${g(5)}.${g(10)}`;
};

export const saveDraft = (d: Omit<Draft, 'at'>) =>
  grub(`${BASE}/draft`, {
    json: {
      id: d.id,
      to: d.to,
      subject: d.subject,
      body: d.body,
      prev: d.prev,
    },
  });

export const deleteDraft = (id: string) =>
  grub(`${BASE}/draft-delete`, { json: { id } });

export const MAX_BLOB = 16 * 1024 * 1024;
export const MAX_ATTACH = 16;

export const uploadBlob = async (f: File): Promise<AttachRef> => {
  const bytes = new Uint8Array(await f.arrayBuffer());
  const r = await GrubberyIPC.upload({
    path: `${BASE}/blob`,
    bytes,
    contentType: 'application/octet-stream',
  });
  if (!r.ok || typeof r.data?.hash !== 'string') {
    throw new Error(
      `${f.name}: ${r.data?.error ?? 'could not be uploaded'}`.replace(
        /[.!?]?$/,
        '.'
      )
    );
  }
  return {
    name: f.name,
    mime: f.type || 'application/octet-stream',
    hash: r.data.hash,
  };
};

/**
 * Saves an attachment to Downloads. null when the ship hasn't fetched the
 * bytes yet (it answers 409); otherwise the file it wrote.
 */
export const saveAttachment = async (a: Attachment): Promise<string | null> => {
  const q = new URLSearchParams({ name: a.name, mime: a.mime });
  const r = await GrubberyIPC.saveFile(
    `${BASE}/blob/${encodeURIComponent(a.hash)}?${q.toString()}`,
    a.name
  );
  if (r.status === 409) return null;
  if (!r.ok || !r.file) throw new Error('The attachment could not be saved.');
  return r.file;
};

/** null when the ship hasn't fetched the bytes yet (it answers 409). */
export const getAttachment = async (
  a: Attachment
): Promise<{ dataUrl: string; name: string } | null> => {
  const q = new URLSearchParams({ name: a.name, mime: a.mime });
  const r = await GrubberyIPC.download(
    `${BASE}/blob/${encodeURIComponent(a.hash)}?${q.toString()}`
  );
  if (r.status === 409) return null;
  if (!r.ok || !r.dataUrl) throw new Error('The attachment could not be read.');
  return { dataUrl: r.dataUrl, name: r.name || a.hash };
};

export const fetchAttachment = (a: Attachment, from: string) =>
  grub(`${BASE}/fetch-blob`, { json: { hash: a.hash, from } });

export const subjectFor = (verb: 'Re' | 'Fwd', subject: string) => {
  const s = subject.trim();
  const re = new RegExp(`^${verb}:\\s`, 'i');
  return re.test(s) ? s : `${verb}: ${s}`;
};
