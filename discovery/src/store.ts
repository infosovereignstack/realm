import { action, computed, makeAutoObservable, observable, runInAction } from 'mobx';

import { connect, getOur, poke, scry, setOnLost, watch } from './ship';
import { target } from './links';

export type Say = { who: string; at: number; text: string };
export type Post = {
  id: string;
  at: number;
  kind: string;
  title: string;
  link: string;
  note: string;
  image: string;
  tags: string[];
  via: string | null;
  limited: boolean;
  plus: string[];
  says: Say[];
};
export type Audience = 'all' | 'pals' | string[];
export type Mine = { audience: Audience; post: Post };
export type Group = {
  flag: string;
  title: string;
  about: string;
  image: string;
  cover: string;
  members: number;
  privacy: 'public' | 'private' | 'secret';
};
export type App = {
  place: string;
  title: string;
  info: string;
  color: string;
  image: string;
  version: number[];
  website: string;
  license: string;
};
export type Pal = { ship: string; lists: string[]; mutual: boolean };
export type Host = { ship: string; groups: string[] | null; apps: string[] | null };
export type Contact = {
  nickname: string;
  bio: string;
  status: string;
  avatar: string;
  cover: string;
  color: string;
  groups: string[];
};
/** a pal's friend, as that pal's Discovery knows them */
export type Friend = { ship: string; groups: Group[]; apps: App[]; posts: Post[] };
/** one such friend, put together from everyone who told us */
export type Far = { through: string[]; groups: Map<string, Group>; apps: Map<string, App>; posts: Post[] };
export type Room = { host: string; title: string; watching: number };
export type Page = { ship: string; path: string };

/** Groups without a picture keep a colour in its place. */
export const groupColor = (g?: Group) => (g && /^#[0-9a-f]{3,8}$/i.test(g.image) ? g.image : undefined);

/** One row, whatever it is. */
export type Item = {
  key: string;
  kind: string;
  title: string;
  about: string;
  image?: string;
  color?: string;
  at?: number;
  /** the pals it was found through */
  through: string[];
  tags: string[];
  post?: Post;
  /** whose post it is */
  by?: string;
  /** not our pal's own: one of their friends' */
  beyond?: boolean;
  group?: Group;
  app?: App;
  ship?: string;
  room?: Room;
  page?: Page;
};

export type Section =
  | { is: 'stream' | 'hot' | 'saved' | 'mine' }
  | { is: 'kind'; kind: string }
  | { is: 'interest'; word: string };
export const sameSection = (a: Section, b: Section) => JSON.stringify(a) === JSON.stringify(b);

export const KINDS: { kind: string; title: string; icon: string }[] = [
  { kind: 'apps', title: 'Apps', icon: 'apps' },
  { kind: 'groups', title: 'Groups', icon: 'groups' },
  { kind: 'discussions', title: 'Discussions', icon: 'talk' },
  { kind: 'forums', title: 'Forums', icon: 'forum' },
  { kind: 'pages', title: 'Pages', icon: 'page' },
  { kind: 'profiles', title: 'Profiles', icon: 'person' },
  { kind: 'videos', title: 'Videos', icon: 'video' },
  { kind: 'music', title: 'Music', icon: 'music' },
  { kind: 'themes', title: 'Themes', icon: 'theme' },
];
export const kindTitle = (kind: string) =>
  KINDS.find((k) => k.kind === kind)?.title ?? kind.charAt(0).toUpperCase() + kind.slice(1);

const DAY = 86_400_000;
const PAGES = 'discovery-pages';
type Listing = { at: number; paths: string[] };
const text = (f: any) => String((f && typeof f === 'object' && 'value' in f ? f.value : f) ?? '');
const cssColor = (c: string) => {
  const hex = c.replace(/^0x|^#/, '').replace(/\./g, '').padStart(6, '0').slice(-6);
  return /^[0-9a-f]{6}$/i.test(hex) && hex !== '000000' ? `#${hex}` : '#2b2b2b';
};

class Store {
  our = '';
  /** loading until the ship has said all it knows */
  stage: 'loading' | 'ready' | 'nowhere' = 'loading';
  lost = false;
  problem: string | null = null;

  up = false;
  pals: Pal[] = [];
  leeches: string[] = [];
  hosts = new Map<string, Host>();
  groups = new Map<string, Group>();
  apps = new Map<string, App>();
  posts = new Map<string, Post[]>();
  mine: Mine[] = [];
  /** Friends + 1: our pals' friends too, by the pal who told us */
  plusOne = true;
  beyond = new Map<string, Friend[]>();
  contacts = new Map<string, Contact>();
  /** installed: desk → who from, and where it opens */
  installed = new Map<string, string>();
  joined = new Set<string>();
  joining = new Set<string>();
  rooms: Room[] = [];
  kino = false;
  lattice: 'unknown' | 'yes' | 'no' = 'unknown';
  pages = new Map<string, Listing>();
  asking = 0;
  waiting = 0;
  /** after Refresh: the pals asked, and those that have answered since */
  refreshing: { of: Set<string>; heard: Set<string> } | null = null;

  interests: string[] = [];
  saved: string[] = [];
  hidden: string[] = [];

  section: Section = { is: 'stream' };
  circle: string | null = null;
  query = '';
  picked: string | null = null;

  constructor() {
    makeAutoObservable(this, {
      hosts: observable.shallow,
      groups: observable.shallow,
      apps: observable.shallow,
      posts: observable.shallow,
      beyond: observable.shallow,
      contacts: observable.shallow,
      all: computed,
      found: computed,
      friends: computed,
      go: action.bound,
      pick: action.bound,
    });
    setOnLost((lost) => runInAction(() => (this.lost = lost)));
    try {
      for (const [ship, l] of Object.entries<Listing>(JSON.parse(localStorage.getItem(PAGES) ?? '{}')))
        this.pages.set(ship, l);
    } catch {
      // asked again
    }
  }

  async start() {
    try {
      const our = await connect();
      runInAction(() => (this.our = our));
    } catch {
      runInAction(() => (this.stage = 'nowhere'));
      return;
    }
    watch('discovery', '/page', (e) => this.hear(e));
    this.loadContacts();
    this.loadInstalled();
    this.loadJoined();
    watch('docket', '/charges', () => this.loadInstalled());
  }

  private hear = action((e: any) => {
    if (e.pals) {
      this.up = e.pals.up;
      this.pals = e.pals.pals;
      this.leeches = e.pals.leeches;
      if (this.stage === 'ready') this.look();
    }
    if (e.prefs) Object.assign(this, e.prefs);
    for (const h of e.hosts ?? []) {
      this.hosts.set(h.ship, h);
      if (this.refreshing?.of.has(h.ship)) this.refreshing.heard.add(h.ship);
    }
    if (this.refreshing && this.refreshing.heard.size >= this.refreshing.of.size) this.refreshing = null;
    for (const g of e.groups ?? []) this.groups.set(g.flag, g);
    for (const a of e.apps ?? []) this.apps.set(a.place, a);
    for (const p of e.posts ?? []) this.posts.set(p.ship, p.posts);
    if (e.mine) this.mine = e.mine;
    if ('plusOne' in e) {
      this.plusOne = e.plusOne;
      if (!e.plusOne) this.beyond.clear();
    }
    for (const b of e.beyond ?? []) {
      if (b.friends.length) this.beyond.set(b.via, b.friends);
      else this.beyond.delete(b.via);
    }
    if ('waiting' in e) this.waiting = e.waiting;
    if (e.gone) {
      this.hosts.delete(e.gone);
      this.posts.delete(e.gone);
      this.beyond.delete(e.gone);
    }
    if (e.problem) this.problem = e.problem;
    if (e.joining) {
      if (this.groups.get(e.joining)?.privacy === 'public') this.joined.add(e.joining);
    }
    if ('ready' in e) {
      this.stage = 'ready';
      this.look();
    }
  });

  tell = (what: string, json: unknown) =>
    poke('discovery', 'json', { [what]: json }).catch((e) =>
      runInAction(() => (this.problem = `Your ship didn't take that: ${e.message}.`))
    );

  setPlusOne(on: boolean) {
    if (on === this.plusOne) return;
    this.plusOne = on;
    this.tell('plus-one', on);
  }

  /** Lets the ship ask whoever is due, and nobody else. */
  private lookAt = 0;
  look() {
    if (!this.up || Date.now() - this.lookAt < 5000) return;
    this.lookAt = Date.now();
    this.tell('look', null);
    this.askPinned();
  }

  /** Asks every pal for everything again, now, however recently we did. */
  private refreshEnds: ReturnType<typeof setTimeout> | undefined;
  refresh() {
    if (this.refreshing || !this.pals.length) return;
    this.refreshing = { of: new Set(this.pals.map((p) => p.ship)), heard: new Set() };
    clearTimeout(this.refreshEnds);
    // some are away; what they say later still counts, just not here
    this.refreshEnds = setTimeout(() => runInAction(() => (this.refreshing = null)), 30_000);
    this.tell('refresh', null).then(() => {
      const pinned = [...new Set(this.pals.flatMap((p) => this.contacts.get(p.ship)?.groups ?? []))].slice(0, 300);
      if (pinned.length) this.tell('groups', pinned);
    });
    this.loadContacts();
    this.loadInstalled();
    this.loadJoined();
    this.askPages(true);
    this.askKino();
  }

  /** Groups pals show on their profiles, that we know nothing about yet. */
  private askedPinned = new Set<string>();
  private askPinned() {
    if (this.stage !== 'ready') return;
    const flags = this.pals
      .flatMap((p) => this.contacts.get(p.ship)?.groups ?? [])
      .filter((f) => !this.groups.has(f) && !this.askedPinned.has(f));
    if (!flags.length) return;
    flags.forEach((f) => this.askedPinned.add(f));
    this.tell('groups', [...new Set(flags)].slice(0, 300));
  }

  private async loadContacts() {
    for (const p of ['/v1/directory', '/v1/all', '/all']) {
      const all = await scry<Record<string, any>>('contacts', p);
      if (!all || typeof all !== 'object' || !Object.keys(all).length) continue;
      runInAction(() => {
        for (const [ship, entry] of Object.entries<any>(all)) {
          if (ship.startsWith('0v') || !entry) continue;
          const c = entry.contact ?? entry;
          const pick = (k: string) => text(entry.mod?.[k]) || text(c?.[k]);
          const pinned = c?.groups?.value ?? c?.groups ?? [];
          this.contacts.set(ship.startsWith('~') ? ship : `~${ship}`, {
            nickname: pick('nickname'),
            bio: pick('bio'),
            status: pick('status'),
            avatar: pick('avatar'),
            cover: pick('cover'),
            color: cssColor(text(c?.color)),
            groups: (Array.isArray(pinned) ? pinned : []).map(text).filter((f) => /^~[a-z-]+\/[a-z][a-z0-9-]*$/.test(f)),
          });
        }
      });
      break;
    }
    this.askPinned();
  }

  /** the groups we're in; the short list first, as far as this %groups has it */
  private async loadJoined() {
    for (const p of ['/v2/light/groups', '/groups/light', '/v1/groups', '/groups']) {
      const all = await scry<Record<string, unknown>>('groups', p);
      if (!all || typeof all !== 'object') continue;
      runInAction(() => Object.keys(all).forEach((f) => this.joined.add(f)));
      return;
    }
  }

  private async loadInstalled() {
    const all = await scry<any>('docket', '/charges');
    if (!all?.initial) return;
    runInAction(() => {
      this.installed.clear();
      for (const [desk, c] of Object.entries<any>(all.initial))
        this.installed.set(desk, c.href?.site ?? `/apps/${c.href?.glob?.base ?? desk}/`);
    });
  }

  // ── names ──

  name = (ship: string) => this.contacts.get(ship)?.nickname || ship;
  private listsOf = (ship: string) => this.pals.find((p) => p.ship === ship)?.lists ?? [];
  get circles(): { name: string; count: number }[] {
    const n = new Map<string, number>();
    for (const p of this.pals) for (const l of p.lists) n.set(l, (n.get(l) ?? 0) + 1);
    return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  }
  /** the pals looked at now: everyone, or one circle */
  get within(): Set<string> {
    const c = this.circle;
    return new Set(this.pals.filter((p) => !c || p.lists.includes(c)).map((p) => p.ship));
  }

  /** our pals' friends who aren't ours: what's known of them, and through whom */
  get friends(): Map<string, Far> {
    const out = new Map<string, Far>();
    if (!this.plusOne) return out;
    const inn = this.within;
    const pals = new Set(this.pals.map((p) => p.ship));
    for (const [via, friends] of this.beyond) {
      if (!inn.has(via)) continue;
      for (const f of friends) {
        if (pals.has(f.ship) || f.ship === this.our) continue;
        const had = out.get(f.ship);
        const to: Far = had ?? { through: [], groups: new Map(), apps: new Map(), posts: [] };
        if (!had) out.set(f.ship, to);
        to.through.push(via);
        for (const g of f.groups) to.groups.set(g.flag, g);
        for (const a of f.apps) to.apps.set(a.place, a);
        // two pals may have heard at different times: the one that knows more
        const size = (p: Post) => p.plus.length + p.says.length;
        for (const p of f.posts) {
          const n = to.posts.findIndex((x) => x.id === p.id);
          if (n < 0) to.posts.push(p);
          else if (size(p) > size(to.posts[n])) to.posts[n] = p;
        }
      }
    }
    return out;
  }

  // ── everything there is ──

  get all(): Item[] {
    const inn = this.within;
    const out: Item[] = [];
    const share = (post: Post, by: string, via?: string[]) =>
      out.push({
        key: `post:${by}/${post.id}`,
        kind: post.kind,
        title: post.title,
        about: post.note,
        image: post.image,
        at: post.at,
        through: via ?? [by],
        beyond: !!via,
        tags: post.tags,
        post,
        by,
      });
    if (!this.circle) for (const m of this.mine) share(m.post, this.our);
    for (const [ship, posts] of this.posts) if (inn.has(ship)) for (const p of posts) share(p, ship);

    const groups = new Map<string, string[]>();
    const apps = new Map<string, string[]>();
    const note = (m: Map<string, string[]>, k: string, ship: string) => {
      const l = m.get(k);
      if (!l) m.set(k, [ship]);
      else if (!l.includes(ship)) l.push(ship);
    };
    for (const ship of inn) {
      const h = this.hosts.get(ship);
      for (const f of h?.groups ?? []) note(groups, f, ship);
      for (const f of this.contacts.get(ship)?.groups ?? []) note(groups, f, ship);
      for (const p of h?.apps ?? []) note(apps, p, ship);
    }
    // what pals' friends have, unless a pal has it too
    const near = new Set([...groups.keys(), ...apps.keys()]);
    const far = this.friends;
    const farGroups = new Map<string, Group>();
    const farApps = new Map<string, App>();
    for (const [ship, f] of far) {
      for (const p of f.posts) share(p, ship, f.through);
      for (const [k, g] of f.groups) {
        farGroups.set(k, g);
        if (!near.has(k)) for (const via of f.through) note(groups, k, via);
      }
      for (const [k, a] of f.apps) {
        farApps.set(k, a);
        if (!near.has(k)) for (const via of f.through) note(apps, k, via);
      }
      const c = this.contacts.get(ship);
      out.push({
        key: `ship:${ship}`, kind: 'profiles', title: c?.nickname || ship, about: c?.status || c?.bio || '', through: f.through,
        beyond: true, tags: [], ship,
      });
    }
    for (const [flag, through] of groups) {
      const group = this.groups.get(flag) ?? farGroups.get(flag);
      if (!group) continue;
      const image = /^#|^0x/.test(group.image) ? '' : group.image;
      out.push({
        key: `group:${flag}`, kind: 'groups', title: group.title || flag, about: group.about, image,
        color: groupColor(group), through, beyond: !near.has(flag), tags: [], group,
      });
    }
    for (const [place, through] of apps) {
      const app = this.apps.get(place) ?? farApps.get(place);
      if (!app) continue;
      out.push({
        key: `app:${place}`, kind: 'apps', title: app.title || place, about: app.info, image: app.image,
        color: `#${app.color}`, through, beyond: !near.has(place), tags: [], app,
      });
    }
    for (const ship of inn) {
      const c = this.contacts.get(ship);
      out.push({
        key: `ship:${ship}`, kind: 'profiles', title: c?.nickname || ship, about: c?.status || c?.bio || '', through: [ship],
        tags: this.listsOf(ship), ship,
      });
    }
    for (const [ship, l] of this.pages)
      if (inn.has(ship))
        for (const path of l.paths) {
          const parts = path.split('/').filter(Boolean);
          const last = (parts.at(-1) === 'index' && parts.length > 1 ? parts.at(-2)! : parts.at(-1)) ?? 'index';
          out.push({
            key: `page:${ship}${path}`, kind: 'pages', title: last.replace(/-/g, ' ').replace(/^./, (x) => x.toUpperCase()),
            about: `urb://${ship}${path}`, through: [ship], tags: parts.slice(0, -1), page: { ship, path },
          });
        }
    for (const room of this.rooms)
      out.push({
        key: `kino:${room.host}`, kind: 'videos', title: room.title, about: `${room.watching} watching in Kino now`, through: [room.host], tags: ['kino'], room,
      });
    const hidden = new Set(this.hidden);
    return out.filter((i) => !hidden.has(i.key));
  }

  matches = (i: Item, word: string) => {
    const w = word.toLowerCase();
    return [i.title, i.about, i.post?.link ?? '', i.group?.flag ?? '', i.app?.place ?? '', i.ship ?? '', ...i.tags].some((t) =>
      t.toLowerCase().includes(w)
    );
  };

  static heat = (p: Post) => (p.plus.length + 2 * p.says.length + 1) / Math.pow((Date.now() - p.at) / 3_600_000 + 2, 1.2);

  inSection(s: Section): Item[] {
    const all = this.all;
    const newest = (a: Item, b: Item) => (b.at ?? 0) - (a.at ?? 0);
    const known = (a: Item, b: Item) => b.through.length - a.through.length || a.title.localeCompare(b.title);
    switch (s.is) {
      case 'stream':
        return all.filter((i) => i.post).sort(newest);
      case 'hot':
        return all.filter((i) => i.post).sort((a, b) => Store.heat(b.post!) - Store.heat(a.post!));
      case 'mine':
        return all.filter((i) => i.by === this.our).sort(newest);
      case 'saved':
        return all.filter((i) => this.saved.includes(i.key)).sort(known);
      case 'interest':
        return all.filter((i) => this.matches(i, s.word)).sort((a, b) => newest(a, b) || known(a, b));
      case 'kind':
        return all.filter((i) => i.kind === s.kind).sort((a, b) => newest(a, b) || known(a, b));
    }
  }
  get found(): Item[] {
    const q = this.query.trim();
    // a search looks everywhere from the stream, and in its category elsewhere
    const base = q && this.section.is === 'stream' ? [...this.all] : this.inSection(this.section);
    return q ? base.filter((i) => this.matches(i, q)) : base;
  }
  get current(): Item | undefined {
    return this.picked ? this.all.find((i) => i.key === this.picked) : undefined;
  }
  /** categories people made up */
  get ownKinds(): string[] {
    const known = new Set(KINDS.map((k) => k.kind));
    return [...new Set(this.all.filter((i) => i.post && !known.has(i.kind)).map((i) => i.kind))].sort();
  }
  get counts(): Map<string, number> {
    const n = new Map<string, number>();
    for (const i of this.all) n.set(i.kind, (n.get(i.kind) ?? 0) + 1);
    return n;
  }

  // ── what you do ──

  go(s: Section) {
    this.section = s;
    this.picked = null;
    this.query = '';
    if (s.is === 'kind' && s.kind === 'pages') this.askPages();
    if (s.is === 'kind' && s.kind === 'videos') this.askKino();
  }
  pick(key: string | null) {
    this.picked = key;
  }

  private keepPrefs() {
    this.tell('prefs', { interests: this.interests, saved: this.saved, hidden: this.hidden });
  }
  follow(word: string) {
    const w = word.trim().toLowerCase();
    if (!w || this.interests.includes(w)) return;
    this.interests = [...this.interests, w];
    this.keepPrefs();
    this.go({ is: 'interest', word: w });
  }
  unfollow(word: string) {
    this.interests = this.interests.filter((x) => x !== word);
    this.keepPrefs();
    if (this.section.is === 'interest' && this.section.word === word) this.go({ is: 'stream' });
  }
  toggleSaved(key: string) {
    this.saved = this.saved.includes(key) ? this.saved.filter((k) => k !== key) : [...this.saved, key];
    this.keepPrefs();
  }
  hide(key: string) {
    this.hidden = [...this.hidden, key];
    this.picked = null;
    this.keepPrefs();
  }

  plus(i: Item) {
    if (!i.post || !i.by) return;
    const on = !i.post.plus.includes(this.our);
    if (i.by !== this.our) {
      const plus = on ? [...i.post.plus, this.our] : i.post.plus.filter((p) => p !== this.our);
      this.patch(i, { plus });
    }
    this.tell('plus', { ship: i.by, id: i.post.id, on });
  }
  say(i: Item, words: string) {
    if (!i.post || !i.by) return;
    if (i.by !== this.our) this.patch(i, { says: [...i.post.says, { who: this.our, at: Date.now(), text: words }] });
    this.tell('say', { ship: i.by, id: i.post.id, text: words });
  }
  /** shown at once; the post's own ship has the last word a moment later */
  private patch(i: Item, d: Partial<Post>) {
    if (i.beyond) {
      for (const [via, friends] of this.beyond)
        this.beyond.set(via, friends.map((f) =>
          f.ship === i.by ? { ...f, posts: f.posts.map((p) => (p.id === i.post!.id ? { ...p, ...d } : p)) } : f
        ));
      return;
    }
    this.posts.set(i.by!, (this.posts.get(i.by!) ?? []).map((p) => (p.id === i.post!.id ? { ...p, ...d } : p)));
  }
  share(d: { kind: string; title: string; link: string; note: string; image: string; tags: string[]; via: string | null; audience: Audience }) {
    const audience = typeof d.audience === 'string' ? { [d.audience]: null } : { lists: d.audience };
    return this.tell('share', { ...d, audience });
  }
  drop(id: string) {
    this.picked = null;
    this.tell('drop', id);
  }
  setCircle(ship: string, list: string, on: boolean) {
    this.tell('pal', { ship, lists: [list], on });
  }
  addPal(ship: string) {
    this.tell('pal', { ship, lists: [], on: true });
  }
  install(place: string) {
    this.joining.add(place);
    this.tell('install', place);
  }
  join(g: Group) {
    this.joining.add(g.flag);
    this.tell('join', { flag: g.flag, knock: g.privacy !== 'public' });
  }
  getPals() {
    this.joining.add('pals');
    this.tell('get-pals', null);
  }
  again(ship: string) {
    this.tell('again', ship);
  }

  // ── Kino's public list, if Kino is here ──

  private askedKino = false;
  private askKino() {
    if (!this.installed.has('kino')) return;
    if (!this.askedKino) {
      this.askedKino = true;
      watch('kino', '/page', (rooms) =>
        runInAction(() => {
          this.rooms = Array.isArray(rooms) ? rooms.filter((r) => r.host !== this.our) : [];
        })
      );
    }
    poke('kino', 'json', { look: null }).catch(() => undefined);
  }

  // ── Grubbery: what pals publish with Lattice. Asked through our own
  // Lattice, only when Pages is opened, once a day for each pal. ──

  private pagesBusy = false;
  async askPages(all = false) {
    if (this.pagesBusy) return;
    this.pagesBusy = true;
    try {
      const probe = await fetch('/apps/lattice/beacon-rev', { credentials: 'include' }).catch(() => null);
      const has = !!probe?.ok && !probe.url.includes('/~/login');
      runInAction(() => (this.lattice = has ? 'yes' : 'no'));
      if (!has) return;
      const due = this.pals.map((p) => p.ship).filter((s) => all || Date.now() - (this.pages.get(s)?.at ?? 0) > DAY);
      runInAction(() => (this.asking = due.length));
      const next = async (): Promise<void> => {
        const ship = due.shift();
        if (!ship) return;
        const paths: string[] = [];
        try {
          const r = await fetch(`/apps/lattice/fetch?url=${encodeURIComponent(`urb://${ship}/manifest`)}`, { credentials: 'include' });
          const body = r.ok ? String((await r.json()).body ?? '') : '';
          for (const line of body.split('\n')) {
            const m = /^=>\s*(\/\S+)/.exec(line);
            if (m && paths.length < 300) paths.push(m[1]);
          }
        } catch {
          // no answer today
        }
        runInAction(() => {
          this.pages.set(ship, { at: Date.now(), paths });
          this.asking = due.length;
        });
        localStorage.setItem(PAGES, JSON.stringify(Object.fromEntries(this.pages)));
        return next();
      };
      await Promise.all([next(), next(), next()]);
    } finally {
      this.pagesBusy = false;
      runInAction(() => (this.asking = 0));
    }
  }
  readPage = async (url: string): Promise<string> => {
    const r = await fetch(`/apps/lattice/urb-read?url=${encodeURIComponent(url)}`, { credentials: 'include' });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error(j?.error ?? 'No answer from that ship.');
    if (j.kind === 'board') return (j.posts ?? []).map((p: any) => `${p.title}\n${p.author} · ${p.comments} comments`).join('\n\n');
    return String(j.body ?? j.post?.body ?? '');
  };

  /** what a post's link is about, if we know it already */
  linked(post: Post): Item | undefined {
    const t = target(post.link);
    const key = t.is === 'group' ? `group:${t.flag}` : t.is === 'app' ? `app:${t.place}` : t.is === 'ship' ? `ship:${t.ship}` : '';
    return key ? this.all.find((i) => i.key === key) : undefined;
  }
}

export const our = getOur;
export const store = new Store();
