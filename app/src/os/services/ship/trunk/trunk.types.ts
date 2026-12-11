// Shapes mirror lib/trunk-json.hoon in github.com/gwbtc/trunk.

export type TrunkSig =
  | { ring: { id: string } }
  | { offer: { id: string; sdp: string; fpr: string } }
  | { accept: { id: string; sdp: string; fpr: string } }
  | { reject: { id: string; reason: string } }
  | { hangup: { id: string } };

export type TrunkIceServer = { url: string; user: string; cred: string };

export type TrunkLine = {
  host: string;
  name: string;
  title: string;
  listen: boolean;
  'sfu-base'?: string;
  // /x/rooms only: the group a hosted room's roster is bound to
  group?: { ship: string; name: string } | null;
};

// /x/rooms: a line we host. sfu-base '' means the ship's own sidecar.
export type TrunkHostedRoom = TrunkLine & {
  'custom-sfu'?: boolean;
  members?: string[];
  admins?: string[];
  muted?: string[];
};

// /x/sfu: the ship's own call server, never its key
export type TrunkSfu = { base: string; group: string; configured: boolean };

// Facts on /calls that this client acts on. Others are ignored.
export type TrunkEvent =
  | { recv: { from: string; sig: TrunkSig } }
  | {
      open: {
        from: string;
        name: string;
        title: string;
        listen: boolean;
        'sfu-base': string;
      };
    }
  | { shut: { from: string; name: string } }
  | { 'on-line': { from: string; name: string; who: string[] } }
  | { denied: { from: string; name: string; why: string } }
  | {
      ticket: { from: string; name: string; location: string; token: string };
    }
  | { 'listen-link': { name: string; url: string; expires: number } }
  | {
      'access-state': {
        from: string;
        name: string;
        join: string[] | null;
        speak: string[] | null;
        muted: string[];
      };
    }
  | { present: { from: string; name: string; n: number } }
  | { handled: string };

export type TrunkStatus = {
  state: 'ready' | 'missing' | 'outdated';
  wire: number | null;
  minWire: number;
};

export type TrunkUpdate =
  | { type: 'status'; payload: TrunkStatus }
  | { type: 'event'; payload: TrunkEvent };
