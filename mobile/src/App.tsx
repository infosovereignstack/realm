import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';

import { type NotificationState, Ship, watch } from './ship';
import {
  type Contact,
  type Convo,
  type Msg,
  eventFor,
  getOur,
  loadActivity,
  loadContacts,
  loadHistory,
  loadInbox,
  markRead,
  setOur,
} from './data';
import { fragmentsText } from './components';
import { Login } from './Login';
import { Inbox } from './Inbox';
import { Chat } from './Chat';
import { Settings } from './Settings';
import { Call } from './Call';
import { AppScreen, Apps, TopBar } from './Apps';
import { type ShipApp, loadApps } from './shipApps';
import type { Mode } from './ModeSwitch';
import {
  type CallState,
  adoptCall,
  initCalls,
  onCall,
  startCall,
} from './calls';

type Screen = 'starting' | 'login' | 'inbox' | 'chat' | 'settings' | 'app';

const MODE_KEY = 'realm-mode';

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
  const [loadingChat, setLoadingChat] = useState(false);
  const [notif, setNotif] = useState<NotificationState | null>(null);
  /** the group whose channels are listed (the desktop's group → channels → chat) */
  const [group, setGroup] = useState<string | null>(null);
  const [call, setCall] = useState<CallState | null>(null);
  const [canCall, setCanCall] = useState(false);
  const callRef = useRef(call);
  callRef.current = call;
  const pendingCall = useRef<{ id: string; answer: boolean } | null>(null);
  const [update, setUpdate] = useState<string | null>(null);
  /** the top bar's slider: messages or the ship's apps, as last left */
  const [mode, setMode] = useState<Mode>(() =>
    localStorage.getItem(MODE_KEY) === 'apps' ? 'apps' : 'messages'
  );
  const [apps, setApps] = useState<ShipApp[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [app, setApp] = useState<ShipApp | null>(null);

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
        const line = who + fragmentsText(last.fragments);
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

  const refreshInbox = useCallback(async () => {
    setLoadingInbox(true);
    try {
      const list = await loadInbox();
      setConvos(list);
      if (pendingOpen.current) {
        const c = list.find((x) => x.path === pendingOpen.current);
        pendingOpen.current = null;
        if (c) openConvo(c);
      }
      // a line of the newest message for the conversations near the top
      await loadPreviews(list.filter((c) => !c.invited).slice(0, 20));
    } finally {
      setLoadingInbox(false);
    }
  }, []);

  const start = useCallback(
    async (ship: string) => {
      setOur(ship);
      setScreen('inbox');
      Ship.notificationState()
        .then(setNotif)
        .catch(() => undefined);
      loadContacts().then(setContacts);
      if (localStorage.getItem(MODE_KEY) === 'apps') refreshApps();
      initCalls().then((ok) => {
        setCanCall(ok);
        const p = pendingCall.current;
        pendingCall.current = null;
        if (ok && p) adoptCall(p.id, p.answer);
      });
      await refreshInbox();
    },
    [refreshInbox]
  );

  const openConvo = useCallback(async (c: Convo) => {
    // a chat belongs to Messages: back from it goes there
    setMode('messages');
    localStorage.setItem(MODE_KEY, 'messages');
    // back from a channel goes to its group's channel list
    setGroup(c.whom.kind === 'channel' ? c.whom.group : null);
    setOpen(c);
    setMsgs([]);
    setScreen('chat');
    Ship.setOpenChat({ chat: c.path });
    setLoadingChat(true);
    try {
      setMsgs(await loadHistory(c.path));
    } finally {
      setLoadingChat(false);
    }
    // always: a notification can open a chat before the inbox has heard of its unreads
    markRead(c);
    setConvos((list) =>
      list.map((x) => (x.path === c.path ? { ...x, unread: 0 } : x))
    );
  }, []);

  const refreshApps = useCallback(async () => {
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
    localStorage.setItem(MODE_KEY, m);
    if (m === 'apps') refreshApps();
  }, []);

  const openApp = useCallback((a: ShipApp) => {
    setApp(a);
    setScreen('app');
  }, []);

  const closeApp = useCallback(() => {
    setApp(null);
    setScreen('inbox');
  }, []);

  const closeConvo = useCallback(() => {
    setOpen(null);
    setScreen('inbox');
    Ship.setOpenChat({ chat: null });
  }, []);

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
      // a newer Realm? (the service also looks every few hours)
      Ship.updateInfo({ check: true })
        .then((i) => setUpdate(i.latest))
        .catch(() => undefined);
    });
    Ship.addListener('update', (i) => setUpdate(i.latest));
    Ship.addListener('openUpdate', () => {
      if (screenRef.current !== 'login' && screenRef.current !== 'starting')
        setScreen('settings');
    });
    Ship.addListener('status', (e) => setStatus(e.status));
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
      else CapApp.minimizeApp();
    });
    CapApp.addListener('resume', () => {
      if (screenRef.current === 'login' || screenRef.current === 'starting')
        return;
      refreshInbox();
      const c = openRef.current;
      if (c) loadHistory(c.path).then(setMsgs);
    });
  }, []);

  useEffect(() => {
    if (screen === 'login' || screen === 'starting') return;
    let activityTimer: any = null;
    const refreshUnread = () => {
      clearTimeout(activityTimer);
      activityTimer = setTimeout(async () => {
        const act = await loadActivity();
        if (!act) return;
        setConvos((list) =>
          list
            .map((c) => {
              const sum = act[c.source];
              const unread =
                openRef.current?.path === c.path
                  ? 0
                  : sum
                  ? Number(sum.count ?? 0)
                  : c.unread;
              return {
                ...c,
                unread,
                recency: Math.max(c.recency, Number(sum?.recency ?? 0)),
              };
            })
            .sort(
              (a, b) =>
                Number(!!b.invited) - Number(!!a.invited) ||
                b.recency - a.recency
            )
        );
      }, 800);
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
      if (ev.msg) {
        const msg = ev.msg;
        setPreviews((p) => ({
          ...p,
          [path]:
            (msg.author === getOur() ? 'You: ' : '') +
            fragmentsText(msg.fragments),
        }));
        bump(path, msg.sent);
        if (isOpen) {
          setMsgs((list) => {
            if (list.some((m) => m.id === msg.id))
              return list.map((m) => (m.id === msg.id ? msg : m));
            // our own message came back: it replaces the one we drew while sending
            const text = fragmentsText(msg.fragments);
            const pending = list.findIndex(
              (m) =>
                m.pending &&
                m.author === msg.author &&
                fragmentsText(m.fragments) === text
            );
            const rest =
              pending >= 0 ? list.filter((_, i) => i !== pending) : list;
            return [...rest, msg].sort((a, b) => a.sent - b.sent);
          });
          if (msg.author !== getOur() && openRef.current)
            markRead(openRef.current);
        }
      } else if (ev.deleted && isOpen) {
        setMsgs((list) => list.filter((m) => m.id !== ev.deleted));
      } else if (isOpen && openRef.current) {
        // a reaction or an edit: read the conversation again
        loadHistory(openRef.current.path).then((list) => {
          if (openRef.current?.path === path) setMsgs(list);
        });
      }
      if (!convosRef.current.some((c) => c.path === path)) refreshInbox();
      else refreshUnread();
    };
    const stops = [
      watch('chat', '/v4', onEvent('chat')),
      watch('channels', '/v4', onEvent('channels')),
    ];
    return () => stops.forEach((s) => s());
  }, [screen === 'login' || screen === 'starting']);

  // ---------------------------------------------------------------

  const needsSetup = !!notif && (!notif.allowed || !notif.unrestricted);

  const overlay = call ? <Call call={call} contacts={contacts} /> : null;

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
  if (screen === 'settings') {
    return (
      <>
        <Settings
          contacts={contacts}
          status={status}
          url={saved.url}
          onClose={() => setScreen('inbox')}
          onChanged={setNotif}
          onLoggedOut={() => {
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
      status={status}
      onSettings={() => setScreen('settings')}
    />
  );
  if (screen === 'chat' && open) {
    return (
      <>
        <Chat
          convo={open}
          msgs={msgs}
          contacts={contacts}
          loading={loadingChat}
          onBack={closeConvo}
          onSent={(m) => setMsgs((list) => [...list, m])}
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
      </>
    );
  }
  if (mode === 'apps') {
    return (
      <>
        <Apps apps={apps} loading={loadingApps} onOpen={openApp} top={top} />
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
        update={update}
        group={group}
        onOpen={openConvo}
        onOpenGroup={openGroup}
        onCloseGroup={() => setGroup(null)}
        onSettings={() => setScreen('settings')}
        top={top}
      />
      {overlay}
    </>
  );
}
