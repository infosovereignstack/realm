// The row shapes tlon.ts (shared with Realm desktop) builds. The phone app
// only uses its translation helpers, not Realm's SQLite rows.
export type PathsRow = {
  path: string;
  type: string;
  metadata: any;
  invites: string;
  pins: string[];
  'max-expires-at-duration': number;
  'peers-get-backlog': boolean;
  'created-at': number;
  'updated-at': number;
};

export type MessagesRow = {
  path: string;
  sender: string;
  'msg-id': string;
  'msg-part-id': number;
  content: { [key: string]: string };
  'reply-to': string;
  metadata: any;
  'created-at': number;
  'updated-at': number;
  'expires-in': number | null;
};

export type PeersRow = { path: string; ship: string; role: string };
