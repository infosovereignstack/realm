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
};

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
  | { handled: string };

export type TrunkStatus = {
  state: 'ready' | 'missing' | 'outdated';
  wire: number | null;
  minWire: number;
};

export type TrunkUpdate =
  | { type: 'status'; payload: TrunkStatus }
  | { type: 'event'; payload: TrunkEvent };
