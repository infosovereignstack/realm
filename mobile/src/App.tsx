import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';

import {
  type NotificationState,
  type PhoneApp,
  type SharedItems,
  Ship,
  catchUp,
  setFeedMark,
  watch,
} from './ship';
import { SharePicker } from './SharePicker';
import {
  type Contact,
  type Convo,
  type Msg,
  channelKind,
  createClub,
  dmConvo,
  eventFor,
  getOur,
  loadContacts,
  loadHeads,
  loadHistory,
  loadInbox,
  loadMembers,
  loadInvites,
  joinGroup,
  askToJoin,
  declineInvite,
  leaveGroup,
  type GroupInvite,
  loadNewest,
  loadOlder,
  knowShips,
  markRead,
  markGroupRead,
  mergeNewest,
  mergeOlder,
  setOur,
  unreadFromOf,
} from './data';
import { backAll, backOverlay, onBack as onBackKey } from './back';
import { Profile } from './Profile';
import { RoomBar, RoomView, RoomsList } from './Rooms';
import { type RoomsState, discover, initRooms, onRooms, roomsState } from './lines';
import {
  addCachedMsg,
  cachedInbox,
  cachedMsgs,
  cachedMsgsNow,
  dropCachedMsg,
  forget,
  isFresh,
  keepFresh,
  markFresh,
  markStale,
  putCachedMsgs,
  saveInbox,
  saveMsgs,
  warmCache,
} from './cache';
import { fragmentsText, lineOf } from './components';
import { RefContext, type RefWorld } from './RefCards';
import { Login } from './Login';
import { Inbox } from './Inbox';
import { Chat } from './Chat';
import { Settings } from './Settings';
import { Board } from './Board';
import { NewChat } from './NewChat';
import { Complaint } from './Complaint';
import { Call } from './Call';
import { AppScreen, Apps, TopBar } from './Apps';
import { type ShipApp, loadApps } from './shipApps';
import { Gate, PERMITS, type RealmAppId } from './grub/ui';
import { Mail } from './grub/Mail';
import { Calendar } from './grub/Calendar';
import { Forum } from './grub/Forum';
import { GetKino, KINO_DESK, type KinoNote, findKino, kinoAt, listenForKino } from './kino';
import type { Mode } from './ModeSwitch';
import {
  type CallState,
  adoptCall,
  initCalls,
  onCall,
  startCall,
} from './calls';

/** how long Realm is open before it mentions an update (Updater.java waits as long) */
const SETTLE_MS = 60_000;
/** how long out of touch before the sigil says so: a reconnect takes a second or two */
const LOST_MS = 8_000;
/** asked for everything longer ago than this: ask again, quietly */
const FULL_EVERY_MS = 30 * 60_000;

type Screen =
  | 'starting'
  | 'login'
  | 'inbox'
  | 'chat'
  | 'settings'
  | 'app'
  | 'new'
  | 'complaint'
  | 'rooms'
  | 'realm'
  | 'getkino';

export default function App() {
  const [screen, setScreen] = useState<Screen>('starting');
  const [saved, setSaved] = useState<{
    ship: string | null;
    url: string | null;
  }>({ ship: null, url: null });
  const [status, setStatus] = useState('offline');
  const [convos, setConvos] = useState<Convo[]>([]);
  const [contacts, setContacts] = useState<Record<string, Contact>>({});
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [open, setOpen] = useState<Convo | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  /** what was unread in the open chat when it opened, for the unread line */
  const [openUnread, setOpenUnread] = useState<{
    count: number;
    from: string | null;
  } | null>(null);
  const [loadingChat, setLoadingChat] = useState(false);
  /** where the open chat's oldest page begins, and whether there's more before it */
  const older = useRef<{ key: string | null; more: boolean }>({ key: null, more: false });
  const [canOlder, setCanOlder] = useState(false);
  const [members, setMembers] = useState<string[]>([]);
  /** whose profile is shown over the screen */
  const [profile, setProfile] = useState<string | null>(null);
  const [invites, setInvites] = useState<GroupInvite[]>([]);
  const [rooms, setRooms] = useState<RoomsState>(roomsState);
  /** the rooms list: one group's, or (null) all */
  const [roomsGroup, setRoomsGroup] = useState<string | null>(null);
  /** the room we're in, on screen */
  const [roomOpen, setRoomOpen] = useState(false);
  useEffect(() => onRooms(setRooms), []);
  useEffect(() => (roomOpen ? onBackKey(() => setRoomOpen(false)) : undefined), [roomOpen]);
  useEffect(() => {
    if (!rooms.current) setRoomOpen(false);
  }, [rooms.current]);
  const roomsStarted = useRef(false);
  /** shared from another app, waiting for a conversation to go to */
  const [share, setShare] = useState<SharedItems | null>(null);
  /** …and once one is picked: for its composer */
  const [draft, setDraft] = useState<{ path: string; items: SharedItems } | null>(null);
  useEffect(() => (share ? onBackKey(() => setShare(null)) : undefined), [share]);
  const invitesRef = useRef(invites);
  invitesRef.current = invites;
  useEffect(() => (profile ? onBackKey(() => setProfile(null)) : undefined), [profile]);
  const [notif, setNotif] = useState<NotificationState | null>(null);
  /** the group whose channels are listed (the desktop's group → channels → chat) */
  const [group, setGroup] = useState<string | null>(null);
  const [call, setCall] = useState<CallState | null>(null);
  const [canCall, setCanCall] = useState(false);
  const callRef = useRef(call);
  callRef.current = call;
  const pendingCall = useRef<{ id: string; answer: boolean } | null>(null);
  const [update, setUpdate] = useState<string | null>(null);
  /** open for a minute: now an update may be mentioned */
  const [settled, setSettled] = useState(false);
  /** out of touch with the ship, and not just for a moment */
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (status === 'connected') {
      setLost(false);
      return;
    }
    const t = setTimeout(() => setLost(true), LOST_MS);
    return () => clearTimeout(t);
  }, [status === 'connected']);
  /** the top bar's slider: messages or the ship's apps. Realm opens on messages. */
  const [mode, setMode] = useState<Mode>('messages');
  const [apps, setApps] = useState<ShipApp[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  // Realm OS: the phone's own apps (null on an ordinary phone)
  const [phoneApps, setPhoneApps] = useState<PhoneApp[] | null>(null);
  const realmOS = useRef(false);
  const [app, setApp] = useState<ShipApp | null>(null);
  const appRef = useRef(app);
  appRef.current = app;
  /** Realm's own Mail, Calendar or Forum, open */
  const [realmApp, setRealmApp] = useState<RealmAppId | null>(null);
  /** a Kino invitation, or a pal's Kino, shown over whatever's open */
  const [kinoNote, setKinoNote] = useState<KinoNote | null>(null);
  const kinoTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sayKino = useCallback((n: KinoNote) => {
    // Kino itself shows them
    if (appRef.current?.desk === KINO_DESK) return;
    setKinoNote(n);
    clearTimeout(kinoTimer.current);
    kinoTimer.current = setTimeout(() => setKinoNote(null), 12000);
  }, []);
  /** what Kino was wanted for, while it's being installed */
  const kinoFor = useRef<Record<string, string>>({});
  /** a mail notification's conversation */
  const [mailThread, setMailThread] = useState<string | null>(null);

  const previewsRef = useRef(previews);
  previewsRef.current = previews;
  const convosRef = useRef(convos);
  convosRef.current = convos;
  const openRef = useRef(open);
  openRef.current = open;
  const groupRef = useRef(group);
  groupRef.current = group;
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const pendingOpen = useRef<string | null>(null);
  /** the user is looking at this chat right now */
  const seeing = (path: string) =>
    openRef.current?.path === path && document.visibilityState === 'visible';

  // ---------------------------------------------------------------
  // loading

  // a conversation's time is its newest message, where activity hasn't one
  const bump = useCallback((path: string, sent: number) => {
    setConvos((list) =>
      list.some((c) => c.path === path && c.recency < sent)
        ? list
            .map((c) => (c.path === path ? { ...c, recency: sent } : c))
            .sort(
              (a, b) =>
                Number(!!b.invited) - Number(!!a.invited) ||
                b.recency - a.recency
            )
        : list
    );
  }, []);

  const loadPreviews = useCallback(async (list: Convo[]) => {
    for (const c of list) {
      const [last] = (await loadHistory(c.path, 1)).slice(-1);
      if (last) {
        const who = last.author === getOur() ? 'You: ' : '';
        const line = who + lineOf(last);
        setPreviews((p) => ({ ...p, [c.path]: line }));
        bump(c.path, last.sent);
      }
    }
  }, []);

  const openGroup = useCallback((flag: string) => {
    setGroup(flag);
    // the channels further down the list have no preview yet
    const missing = convosRef.current.filter(
      (c) =>
        c.whom.kind === 'channel' &&
        c.whom.group === flag &&
        !previewsRef.current[c.path]
    );
    loadPreviews(missing);
  }, []);

  /** the groups' lines, and who's in them */
  const startRooms = useCallback((list: Convo[]) => {
    const flags = Array.from(
      new Set(list.flatMap((c) => (c.whom.kind === 'channel' ? [c.whom.group] : [])))
    );
    if (!roomsStarted.current) {
      roomsStarted.current = true;
      initRooms(flags).catch(() => {
        roomsStarted.current = false;
      });
    } else discover(flags);
  }, []);

  /** the chat a notification was tapped for, once we know of it */
  const openPending = useCallback((list: Convo[]) => {
    const c = pendingOpen.current && list.find((x) => x.path === pendingOpen.current);
    if (!c) return;
    pendingOpen.current = null;
    openConvo(c);
  }, []);

  /** when the ship was last asked for the whole inbox */
  const fullAt = useRef(0);

  /** Asks the ship for the whole inbox. False if it didn't answer. */
  const refreshInbox = useCallback(async (): Promise<boolean> => {
    setLoadingInbox(true);
    try {
      const list = await loadInbox().catch(() => null);
      // out of reach: keep what's shown (the cache); the reconnect looks again
      if (!list) return false;
      const heads = await loadHeads(list);
      for (const c of list) {
        const m = heads?.get(c.path);
        if (m) c.recency = Math.max(c.recency, m.sent);
        if (seeing(c.path)) c.unread = 0;
      }
      list.sort(
        (a, b) => Number(!!b.invited) - Number(!!a.invited) || b.recency - a.recency
      );
      convosRef.current = list;
      setConvos(list);
      fullAt.current = Date.now();
      openPending(list);
      startRooms(list);
      if (heads) {
        const lines: Record<string, string> = {};
        for (const [path, m] of heads) {
          lines[path] = (m.author === getOur() ? 'You: ' : '') + lineOf(m);
          // the newest message, there when its chat is opened
          if (openRef.current?.path !== path) addCachedMsg(getOur(), path, m);
        }
        setPreviews((p) => ({ ...p, ...lines }));
      } else {
        // an older Tlon: one conversation at a time, those near the top
        await loadPreviews(list.filter((c) => !c.invited).slice(0, 20));
      }
      return true;
    } finally {
      setLoadingInbox(false);
    }
  }, []);

  /**
   * Brings the page up to date: with what the service heard meanwhile,
   * which is all of it unless the connection was lost for good; only then
   * is the ship asked for everything. One at a time.
   */
  const syncing = useRef(Promise.resolve());
  const sync = useCallback(() => {
    syncing.current = syncing.current.then(async () => {
      const { whole, now } = await catchUp();
      openPending(convosRef.current);
      if (whole) {
        if (Date.now() - fullAt.current > FULL_EVERY_MS)
          setTimeout(() => {
            if (Date.now() - fullAt.current > FULL_EVERY_MS) refreshInbox();
          }, 5000);
        return;
      }
      // some was missed: no chat's messages are sure to be all there
      markStale();
      const c = openRef.current;
      const [ok] = await Promise.all([
        refreshInbox(),
        c
          ? loadNewest(c.path).then((page) => {
              if (openRef.current?.path !== c.path || page.failed) return;
              setMsgs((list) => mergeNewest(list, page.msgs));
              markFresh(c.path);
              // opened while out of reach: now it can page back
              if (!older.current.key) {
                older.current = { key: page.oldest, more: page.full };
                setCanOlder(page.full);
              }
            })
          : null,
      ]);
      if (!ok) return;
      setFeedMark(now);
      // likely opened next: their messages, ahead of time
      convosRef.current
        .filter((x) => x.unread > 0 && !x.invited)
        .slice(0, 5)
        .forEach((x) => prefetch(x.path));
    }).catch(() => undefined);
    return syncing.current;
  }, []);

  const start = useCallback(
    async (ship: string) => {
      setOur(ship);
      warmCache(ship);
      // what we saw last time, at once, while we catch up
      const cached = await cachedInbox(ship);
      if (cached) {
        if (!convosRef.current.length) convosRef.current = cached.convos;
        setConvos((now) => (now.length ? now : cached.convos));
        setPreviews((now) => ({ ...cached.previews, ...now }));
        setContacts((now) => ({ ...cached.contacts, ...now }));
        knowShips(Object.keys(cached.contacts));
        if (cached.mark) {
          setFeedMark(cached.mark);
          await keepFresh(ship);
        }
        fullAt.current = cached.fullAt ?? 0;
      }
      // the page listens from here on (below), and catches up
      setScreen('inbox');
      Ship.notificationState()
        .then(setNotif)
        .catch(() => undefined);
      const calls = () =>
        initCalls().then((ok) => {
          setCanCall(ok);
          const p = pendingCall.current;
          pendingCall.current = null;
          if (ok && p) adoptCall(p.id, p.answer);
        });
      // someone's calling: that first. Otherwise messages go before the rest
      const first = !!pendingCall.current;
      if (first) calls();
      setTimeout(
        () => {
          if (!first) calls();
          listenForKino(sayKino).catch(() => undefined);
          if (convosRef.current.length) startRooms(convosRef.current);
          refreshInvites();
          loadContacts().then((c) => {
            if (!Object.keys(c).length) return;
            knowShips(Object.keys(c));
            setContacts(c);
          });
        },
        cached ? 2500 : 0
      );
    },
    []
  );

  /** invitations; a group we were joining that's gone from them has joined: list it */
  const refreshInvites = useCallback(async () => {
    const list = await loadInvites().catch(() => null);
    if (!list) return;
    const before = invitesRef.current;
    setInvites(list);
    if (before.some((b) => !list.some((x) => x.flag === b.flag))) refreshInbox();
  }, []);

  const openConvo = useCallback(async (c: Convo) => {
    // a chat belongs to Messages: back from it goes there
    setMode('messages');
    // back from a channel goes to its group's channel list
    setGroup(c.whom.kind === 'channel' ? c.whom.group : null);
    setOpen(c);
    // what Realm has for it, drawn at once: the cache, with every message
    // that came while the chat was closed (the notification's among them)
    const now = cachedMsgsNow(getOur(), c.path);
    setMsgs(now ?? []);
    if (!now)
      cachedMsgs(getOur(), c.path).then((m) => {
        // only while the ship hasn't answered yet
        if (openRef.current?.path === c.path && m.length)
          setMsgs((shown) => (shown.length ? shown : m));
      });
    // nothing missed since the ship last gave it whole: no spinner, and
    // only the newest few are asked for, to catch edits and reactions
    const quick = !!now?.length && isFresh(c.path);
    setOpenUnread(c.unread > 0 ? { count: c.unread, from: c.unreadFrom ?? null } : null);
    setScreen('chat');
    Ship.setOpenChat({ chat: c.path });
    setLoadingChat(!quick);
    older.current = { key: null, more: false };
    setCanOlder(false);
    setMembers(c.members ?? (c.peer ? [c.peer] : []));
    if (c.whom.kind === 'channel')
      loadMembers(c.whom.group).then((m) => {
        if (openRef.current?.path === c.path) {
          setMembers(m);
          knowShips(m);
        }
      });
    try {
      // enough to reach the first unread message
      const page = await loadNewest(c.path, quick ? 40 : Math.max(100, c.unread + 30));
      if (openRef.current?.path === c.path && !page.failed) {
        setMsgs((shown) =>
          quick
            ? mergeNewest(shown, page.msgs)
            : // the cache drew it already: keep what's being sent
              [...page.msgs, ...shown.filter((m) => m.pending || m.failed)].sort(
                (a, b) => a.sent - b.sent
              )
        );
        if (!quick || page.full) {
          older.current = { key: page.oldest, more: page.full };
          setCanOlder(page.full);
        }
        markFresh(c.path);
      }
    } finally {
      setLoadingChat(false);
    }
    // always: a notification can open a chat before the inbox has heard of its unreads
    markRead(c);
    setConvos((list) =>
      list.map((x) => (x.path === c.path ? { ...x, unread: 0 } : x))
    );
  }, []);

  /**
   * A message came for a chat that isn't open: fetch its newest messages in
   * the background (one chat at a time, a few seconds after the last
   * message), so opening it from the notification needs nothing more.
   */
  const prefetchTimers = useRef(new Map<string, any>());
  const prefetching = useRef(Promise.resolve());
  const prefetch = useCallback((path: string) => {
    if (isFresh(path)) return;
    const timers = prefetchTimers.current;
    clearTimeout(timers.get(path));
    timers.set(
      path,
      setTimeout(() => {
        timers.delete(path);
        prefetching.current = prefetching.current.then(async () => {
          if (isFresh(path) || openRef.current?.path === path) return;
          const c = convosRef.current.find((x) => x.path === path);
          const page = await loadNewest(path, Math.max(100, (c?.unread ?? 0) + 30)).catch(() => null);
          if (!page || page.failed || openRef.current?.path === path) return;
          putCachedMsgs(getOur(), path, page.msgs);
          markFresh(path);
        });
      }, 3000)
    );
  }, []);

  const refreshPhoneApps = useCallback(async () => {
    if (!realmOS.current) return;
    try {
      const r = await Ship.phoneApps();
      setPhoneApps(r.apps.sort((a, b) => a.label.localeCompare(b.label)));
    } catch {
      // keep what's shown
    }
  }, []);

  useEffect(() => {
    Ship.realmOS()
      .then((r) => {
        realmOS.current = r.on;
        if (r.on) refreshPhoneApps();
      })
      .catch(() => undefined);
  }, []);

  const refreshApps = useCallback(async () => {
    refreshPhoneApps();
    setLoadingApps(true);
    try {
      const s = await Ship.session();
      setApps(await loadApps(s.url ?? ''));
    } finally {
      setLoadingApps(false);
    }
  }, []);

  const changeMode = useCallback((m: Mode) => {
    setMode(m);
    if (m === 'apps') refreshApps();
  }, []);

  const openApp = useCallback((a: ShipApp) => {
    setApp(a.desk === KINO_DESK && !a.path.includes('#') ? kinoAt(a, {}) : a);
    setScreen('app');
  }, []);

  const openKino = useCallback(async (go: Record<string, string>) => {
    setKinoNote(null);
    const found = await findKino().catch(() => null);
    if (found) return openApp(kinoAt(found, go));
    kinoFor.current = go;
    setScreen('getkino');
  }, []);

  const closeApp = useCallback(() => {
    setApp(null);
    setScreen('inbox');
  }, []);

  const openRealm = useCallback((id: RealmAppId) => {
    setRealmApp(id);
    setScreen('realm');
  }, []);

  const closeRealm = useCallback(() => {
    setRealmApp(null);
    setMailThread(null);
    // they're listed in Apps: back goes there
    setMode('apps');
    setScreen('inbox');
  }, []);

  const openMail = useCallback((thread: string) => {
    setMailThread(thread);
    setRealmApp('mail');
    setScreen('realm');
  }, []);

  const loadOlderMsgs = useCallback(async () => {
    const c = openRef.current;
    const o = older.current;
    if (!c || !o.key || !o.more) return;
    const page = await loadOlder(c.path, o.key, 60);
    if (openRef.current?.path !== c.path) return;
    older.current = { key: page.oldest ?? o.key, more: page.full };
    setCanOlder(page.full);
    if (page.msgs.length) setMsgs((list) => mergeOlder(list, page.msgs));
  }, []);

  const closeConvo = useCallback(() => {
    setOpen(null);
    setScreen('inbox');
    Ship.setOpenChat({ chat: null });
  }, []);

  // keep what's shown for next time
  useEffect(() => {
    if (screen === 'login' || screen === 'starting' || !convos.length) return;
    saveInbox(getOur(), { convos, previews, contacts, fullAt: fullAt.current });
  }, [convos, previews, contacts]);
  useEffect(() => {
    if (open && !loadingChat && msgs.length) saveMsgs(getOur(), open.path, msgs);
  }, [msgs, loadingChat]);

  // ---------------------------------------------------------------
  // start-up, live events, back button

  useEffect(() => {
    Ship.session().then((s) => {
      setSaved({ ship: s.ship, url: s.url });
      setStatus(s.status);
      if (s.launchChat) pendingOpen.current = s.launchChat;
      if (s.launchCall)
        pendingCall.current = { id: s.launchCall, answer: s.launchAnswer };
      if (s.loggedIn && s.ship) start(s.ship);
      else setScreen('login');
      if (s.launchUpdate && s.loggedIn) setScreen('settings');
      if (s.launchMail && s.loggedIn) openMail(s.launchMail);
    });
    // a newer Realm? (the service also looks every few hours.) Not the first
    // thing to hear on opening it: a minute later, if it's still on screen
    let hiddenAt = 0;
    let settling: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      clearTimeout(settling);
      settling = setTimeout(() => {
        setSettled(true);
        Ship.updateInfo({ check: true })
          .then((i) => setUpdate(i.latest))
          .catch(() => undefined);
      }, SETTLE_MS);
    };
    settle();
    Ship.addListener('share', (items) => {
      if (items.text || items.files.length) setShare(items);
    });
    Ship.addListener('update', (i) => setUpdate(i.latest));
    Ship.addListener('openMail', (e) => {
      if (screenRef.current !== 'login' && screenRef.current !== 'starting') openMail(e.thread);
    });
    Ship.addListener('openUpdate', () => {
      if (screenRef.current !== 'login' && screenRef.current !== 'starting')
        setScreen('settings');
    });
    let wasConnected = false;
    Ship.addListener('status', (e) => {
      setStatus(e.status);
      const now = e.status === 'connected';
      // back in touch: was anything missed?
      if (now && !wasConnected && screenRef.current !== 'login' && screenRef.current !== 'starting') sync();
      wasConnected = now;
    });
    onCall(setCall);
    Ship.addListener('call', (e) => adoptCall(e.id, e.answer));
    Ship.addListener('open', (e) => {
      const c = convosRef.current.find((x) => x.path === e.chat);
      if (c) openConvo(c);
      else pendingOpen.current = e.chat;
    });
    CapApp.addListener('backButton', () => {
      // a call stays on; back just leaves Realm
      if (callRef.current && callRef.current.phase !== 'ended')
        CapApp.minimizeApp();
      else if (backOverlay()) return;
      else if (screenRef.current === 'chat') closeConvo();
      else if (screenRef.current === 'app')
        // back within the app first, then out to the list
        Ship.appBack()
          .then((r) => {
            if (!r.went) closeApp();
          })
          .catch(closeApp);
      else if (screenRef.current === 'inbox' && groupRef.current)
        setGroup(null);
      else if (screenRef.current === 'settings') setScreen('inbox');
      else if (screenRef.current === 'new') setScreen('inbox');
      else if (screenRef.current === 'complaint') setScreen('settings');
      else if (screenRef.current === 'rooms') setScreen('inbox');
      else if (screenRef.current === 'realm') closeRealm();
      // Realm OS: Realm is the home screen, there's nothing under it
      else if (!realmOS.current) CapApp.minimizeApp();
    });
    // Realm OS: Home leaves whatever is open, as a launcher does
    Ship.addListener('home', () => {
      const s = screenRef.current;
      if (s === 'login' || s === 'starting') return;
      if (callRef.current && callRef.current.phase !== 'ended') return;
      backAll();
      if (s === 'chat') closeConvo();
      else if (s === 'app') closeApp();
      else if (s === 'realm') closeRealm();
      else setScreen('inbox');
      setGroup(null);
    });
    CapApp.addListener('pause', () => {
      hiddenAt = Date.now();
      clearTimeout(settling);
    });
    CapApp.addListener('resume', () => {
      // opened anew (not just back from a file picker): that minute again
      if (Date.now() - hiddenAt > SETTLE_MS) setSettled(false);
      settle();
      // apps may have come or gone while Realm was away
      refreshPhoneApps();
      if (screenRef.current === 'login' || screenRef.current === 'starting')
        return;
      sync();
      // the open chat got messages while Realm was away: seen now
      const c = convosRef.current.find((x) => x.path === openRef.current?.path);
      if (c) {
        Ship.setOpenChat({ chat: c.path });
        if (c.unread > 0) {
          markRead(c);
          setConvos((list) => list.map((x) => (x.path === c.path ? { ...x, unread: 0 } : x)));
        }
      }
    });
  }, []);

  useEffect(() => {
    if (screen === 'login' || screen === 'starting') return;
    // unread counts, as %activity tells them: also what's read on another device
    const onActivity = (data: any) => {
      const sums = data?.activity;
      if (!sums || !convosRef.current.some((c) => sums[c.source])) return;
      setConvos((list) =>
        list
          .map((c) => {
            const sum = sums[c.source];
            if (!sum) return c;
            return {
              ...c,
              unread: seeing(c.path) ? 0 : Number(sum.count ?? 0),
              unreadFrom: unreadFromOf(c.whom, sum),
              recency: Math.max(c.recency, Number(sum.recency ?? 0)),
            };
          })
          .sort(
            (a, b) =>
              Number(!!b.invited) - Number(!!a.invited) ||
              b.recency - a.recency
          )
      );
    };
    const onEvent = (app: string) => (data: any) => {
      const ev = eventFor(app, data);
      if (!ev) return;
      let path = ev.path;
      if (path.startsWith('nest:')) {
        const nest = path.slice(5);
        const c = convosRef.current.find(
          (x) => x.whom.kind === 'channel' && x.whom.nest === nest
        );
        if (!c) return;
        path = c.path;
      }
      const isOpen = openRef.current?.path === path;
      if (ev.reply) {
        const r = ev.reply;
        if (isOpen)
          setMsgs((list) =>
            list.map((m) => {
              if (m.id !== r.parent) return m;
              let thread = m.thread ?? [];
              if (r.deleted) thread = thread.filter((x) => x.id !== r.deleted);
              else if (r.msg) {
                const msg = r.msg;
                if (thread.some((x) => x.id === msg.id))
                  thread = thread.map((x) => (x.id === msg.id ? msg : x));
                else {
                  // ours came back: it replaces the one drawn while sending
                  const flat = (f: Msg['fragments']) =>
                    // spaces aside: a picture before the text reads with or without one
                fragmentsText(f).replace(/\s+/g, '');
                  const i = thread.findIndex(
                    (x) =>
                      (x.pending || x.failed) &&
                      x.author === msg.author &&
                      flat(x.fragments) === flat(msg.fragments)
                  );
                  thread = [...thread.filter((_, j) => j !== i), msg].sort(
                    (a, b) => a.sent - b.sent
                  );
                }
              }
              const count = Number(r.meta?.replyCount ?? r.meta?.['reply-count']);
              return {
                ...m,
                thread,
                replies: Number.isFinite(count) && count >= 0 ? count : thread.length,
              };
            })
          );
        return;
      }
      if (!isOpen) {
        // kept for when it's opened (cache.ts)
        if (ev.msg) {
          addCachedMsg(getOur(), path, ev.msg);
          if (ev.msg.author !== getOur()) prefetch(path);
        }
        else if (ev.deleted) dropCachedMsg(getOur(), path, ev.deleted);
        else markStale(path); // an edit or a reaction: ask again on opening
      }
      if (ev.msg) {
        const msg = ev.msg;
        setPreviews((p) => ({
          ...p,
          [path]:
            (msg.author === getOur() ? 'You: ' : '') +
            lineOf(msg),
        }));
        bump(path, msg.sent);
        if (isOpen) {
          setMsgs((list) => {
            if (list.some((m) => m.id === msg.id))
              return list.map((m) => (m.id === msg.id ? msg : m));
            // our own message came back: it replaces the one we drew while sending
            const flat = (f: Msg['fragments']) =>
              // spaces aside: a picture before the text reads with or without one
              fragmentsText(f).replace(/\s+/g, '');
            const text = flat(msg.fragments);
            const pending = list.findIndex(
              (m) =>
                (m.pending || m.failed) &&
                m.author === msg.author &&
                flat(m.fragments) === text
            );
            const rest =
              pending >= 0 ? list.filter((_, i) => i !== pending) : list;
            return [...rest, msg].sort((a, b) => a.sent - b.sent);
          });
          // (behind another app or a dark screen it isn't read yet: see resume)
          if (msg.author !== getOur() && openRef.current && seeing(path))
            markRead(openRef.current);
        }
      } else if (ev.deleted && isOpen) {
        setMsgs((list) => list.filter((m) => m.id !== ev.deleted));
      } else if (isOpen && openRef.current) {
        // a reaction or an edit: read the conversation again
        loadHistory(openRef.current.path).then((fresh) => {
          if (openRef.current?.path === path)
            setMsgs((list) => mergeNewest(list, fresh));
        });
      }
      // a conversation we didn't know
      if (!convosRef.current.some((c) => c.path === path)) {
        clearTimeout(newTimer);
        newTimer = setTimeout(refreshInbox, 500);
      }
    };
    let newTimer: any = null;
    let inviteTimer: any = null;
    let contactsTimer: any = null;
    const stops = [
      // a profile changed, or a nickname we gave someone in Tlon: read them again
      watch('contacts', '/v1/news', () => {
        clearTimeout(contactsTimer);
        contactsTimer = setTimeout(
          () =>
            loadContacts().then((c) => {
              if (!Object.keys(c).length) return;
              knowShips(Object.keys(c));
              setContacts(c);
            }),
          1500
        );
      }),
      watch('activity', '/v4', onActivity),
      watch('chat', '/v4', onEvent('chat')),
      watch('channels', '/v4', onEvent('channels')),
      watch('groups', '/v1/foreigns', () => {
        clearTimeout(inviteTimer);
        inviteTimer = setTimeout(refreshInvites, 500);
      }),
    ];
    // listening: now what came before that
    sync();
    return () => stops.forEach((s) => s());
  }, [screen === 'login' || screen === 'starting']);

  // ---------------------------------------------------------------

  /** what the cards in messages can do (RefCards) */
  const refWorld: RefWorld = {
    convos,
    contacts,
    openGroup: (flag) => {
      closeConvo();
      setMode('messages');
      openGroup(flag);
    },
    openConvo,
    joinGroup: async (flag) => {
      await joinGroup(flag);
      // its channels show up here once its host lets us in
      for (const ms of [3000, 8000, 20000])
        setTimeout(() => {
          if (!convosRef.current.some((c) => c.whom.kind === 'channel' && c.whom.group === flag))
            refreshInbox();
        }, ms);
    },
    askToJoin: async (flag) => {
      await askToJoin(flag);
    },
  };

  const needsSetup = !!notif && (!notif.allowed || !notif.unrestricted);

  const overlay = (
    <>
      {profile && (
        <div className="overlay">
          <Profile
            ship={profile}
            contacts={contacts}
            onBack={() => setProfile(null)}
            onSaved={(c) => setContacts((all) => ({ ...all, [profile]: c }))}
            onMessage={() => {
              const ship = profile;
              setProfile(null);
              if (openRef.current?.whom.kind === 'dm' && openRef.current.whom.ship === ship)
                return;
              const existing = convosRef.current.find(
                (c) => c.whom.kind === 'dm' && c.whom.ship === ship
              );
              openConvo(existing ?? dmConvo(ship));
            }}
            onCall={
              canCall
                ? () => {
                    const ship = profile;
                    setProfile(null);
                    startCall(ship);
                  }
                : undefined
            }
          />
        </div>
      )}
      {roomOpen && rooms.current && (
        <div className="overlay">
          <RoomView rooms={rooms} contacts={contacts} onBack={() => setRoomOpen(false)} />
        </div>
      )}
      {call ? <Call call={call} contacts={contacts} /> : null}
      {kinoNote && (
        <button
          className="kino-note"
          onClick={() => {
            openKino(kinoNote.go);
          }}
        >
          <b>{kinoNote.title}</b>
          <span>{kinoNote.body}</span>
        </button>
      )}
    </>
  );

  if (screen === 'starting') return <div className="login" />;
  if (screen === 'login') {
    return (
      <Login
        saved={saved}
        onLoggedIn={(ship) => {
          setSaved((s) => ({ ...s, ship }));
          start(ship);
        }}
      />
    );
  }
  if (share) {
    return (
      <>
        <SharePicker
          share={share}
          convos={convos}
          contacts={contacts}
          onCancel={() => setShare(null)}
          onPick={(c) => {
            setDraft({ path: c.path, items: share });
            setShare(null);
            openConvo(c);
          }}
        />
        {overlay}
      </>
    );
  }
  if (screen === 'rooms') {
    const groupTitles: Record<string, string> = {};
    for (const c of convos)
      if (c.whom.kind === 'channel') groupTitles[c.whom.group] = c.subtitle || c.whom.group;
    return (
      <>
        <RoomsList
          rooms={rooms}
          group={roomsGroup}
          groupTitle={roomsGroup ? groupTitles[roomsGroup] : undefined}
          groups={groupTitles}
          contacts={contacts}
          onBack={() => setScreen('inbox')}
          onOpenRoom={() => setRoomOpen(true)}
        />
        {overlay}
      </>
    );
  }
  if (screen === 'settings') {
    return (
      <>
        <Settings
          contacts={contacts}
          lost={lost}
          url={saved.url}
          onClose={() => setScreen('inbox')}
          onChanged={setNotif}
          onComplaint={() => setScreen('complaint')}
          onLoggedOut={() => {
            forget(getOur());
            setInvites([]);
            setGroup(null);
            setApp(null);
            setApps([]);
            setConvos([]);
            setPreviews({});
            setScreen('login');
          }}
        />
        {overlay}
      </>
    );
  }
  if (screen === 'complaint') {
    return (
      <>
        <Complaint onBack={() => setScreen('settings')} />
        {overlay}
      </>
    );
  }
  if (screen === 'new') {
    return (
      <>
        <NewChat
          contacts={contacts}
          onBack={() => setScreen('inbox')}
          onStart={async (ships, title) => {
            if (ships.length === 1) {
              const existing = convosRef.current.find(
                (c) => c.whom.kind === 'dm' && c.whom.ship === ships[0]
              );
              openConvo(existing ?? dmConvo(ships[0]));
              return;
            }
            const club = await createClub(ships, title);
            setConvos((list) => [club, ...list]);
            openConvo(club);
          }}
        />
        {overlay}
      </>
    );
  }
  if (screen === 'getkino') {
    return (
      <>
        <GetKino
          onBack={closeRealm}
          onReady={(found) => {
            refreshApps();
            openApp(kinoAt(found, kinoFor.current));
          }}
        />
        {overlay}
      </>
    );
  }
  if (screen === 'realm' && realmApp) {
    return (
      <>
        <Gate key={realmApp} id={realmApp} onBack={closeRealm} onOpenPermits={() => openApp(PERMITS)}>
          {realmApp === 'mail' ? (
            <Mail contacts={contacts} onExit={closeRealm} openThread={mailThread} />
          ) : realmApp === 'calendar' ? (
            <Calendar onExit={closeRealm} />
          ) : (
            <Forum contacts={contacts} onExit={closeRealm} />
          )}
        </Gate>
        {overlay}
      </>
    );
  }
  if (screen === 'app' && app) {
    return (
      <>
        <AppScreen
          app={app}
          onBack={closeApp}
          hidden={!!call && call.phase !== 'ended'}
        />
        {overlay}
      </>
    );
  }
  const top = (
    <TopBar
      mode={mode}
      onMode={changeMode}
      contacts={contacts}
      lost={lost}
      onSettings={() => setScreen('settings')}
      onProfile={() => setProfile(getOur())}
      onRooms={() => {
        setRoomsGroup(null);
        setScreen('rooms');
      }}
    />
  );
  if (screen === 'chat' && open && channelKind(open) !== 'chat') {
    return (
      <RefContext.Provider value={refWorld}>
        <Board
          key={open.path}
          convo={open}
          msgs={msgs}
          contacts={contacts}
          loading={loadingChat}
          members={members}
          canLoadOlder={canOlder}
          onLoadOlder={loadOlderMsgs}
          onBack={closeConvo}
          onChange={setMsgs}
        />
        {overlay}
      </RefContext.Provider>
    );
  }
  if (screen === 'chat' && open) {
    return (
      <RefContext.Provider value={refWorld}>
        <Chat
          key={open.path}
          convo={open}
          msgs={msgs}
          contacts={contacts}
          loading={loadingChat}
          unread={openUnread}
          members={members}
          canLoadOlder={canOlder}
          onLoadOlder={loadOlderMsgs}
          onProfile={setProfile}
          draft={draft?.path === open.path ? draft.items : null}
          onBack={closeConvo}
          onSent={(m) => setMsgs((list) => [...list, m])}
          onChange={setMsgs}
          onAccepted={() => {
            const c = { ...open, invited: false };
            setOpen(c);
            setConvos((list) => list.map((x) => (x.path === c.path ? c : x)));
          }}
          onCall={
            canCall && open.whom.kind === 'dm'
              ? () => startCall((open.whom as { ship: string }).ship)
              : undefined
          }
        />
        {overlay}
      </RefContext.Provider>
    );
  }
  if (mode === 'apps') {
    return (
      <>
        <Apps
          apps={apps}
          loading={loadingApps}
          onOpen={openApp}
          onOpenRealm={openRealm}
          onGetKino={() => openKino({})}
          phoneApps={phoneApps}
          top={top}
        />
        {overlay}
      </>
    );
  }
  return (
    <>
      <Inbox
        convos={convos}
        contacts={contacts}
        previews={previews}
        loading={loadingInbox}
        needsSetup={needsSetup}
        update={settled ? update : null}
        group={group}
        onOpen={openConvo}
        onOpenGroup={openGroup}
        onCloseGroup={() => setGroup(null)}
        onSettings={() => setScreen('settings')}
        onNewChat={() => setScreen('new')}
        top={
          <>
            {top}
            {rooms.current && !roomOpen && (
              <RoomBar rooms={rooms} onOpen={() => setRoomOpen(true)} />
            )}
          </>
        }
        onRooms={
          rooms.ready
            ? (flag) => {
                setRoomsGroup(flag);
                setScreen('rooms');
              }
            : undefined
        }
        roomsLive={Object.fromEntries(
          Object.entries(
            rooms.rooms.reduce<Record<string, number>>((a, r) => {
              if (r.group) a[r.group] = (a[r.group] ?? 0) + r.present.length;
              return a;
            }, {})
          )
        )}
        invites={invites}
        onJoin={async (flag) => {
          await joinGroup(flag);
          setInvites((l) => l.map((i) => (i.flag === flag ? { ...i, progress: 'join' } : i)));
          // joining takes the host a moment: look again until it's in
          for (const ms of [3000, 8000, 20000]) setTimeout(refreshInvites, ms);
        }}
        onDecline={async (flag) => {
          await declineInvite(flag);
          setInvites((l) => l.filter((i) => i.flag !== flag));
        }}
        onMarkGroupRead={async (flag) => {
          await markGroupRead(flag);
          setConvos((list) =>
            list.map((c) => (c.whom.kind === 'channel' && c.whom.group === flag ? { ...c, unread: 0 } : c))
          );
        }}
        onLeave={async (flag) => {
          await leaveGroup(flag);
          setGroup(null);
          setConvos((list) =>
            list.filter((c) => !(c.whom.kind === 'channel' && c.whom.group === flag))
          );
        }}
      />
      {overlay}
    </>
  );
}
