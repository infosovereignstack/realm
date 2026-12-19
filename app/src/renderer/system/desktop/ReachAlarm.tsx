/**
 * "Unable to reach ship": a notification, or an alarm, once Realm has been
 * out of touch with the ship for as long as the user chose, as Realm on
 * the phone does. The alarm rings until the notification is clicked or
 * Realm reconnects. The choice is this computer's (localStorage).
 */
import { useEffect, useRef, useState } from 'react';
import { makeAutoObservable } from 'mobx';
import { observer } from 'mobx-react';

import { useAppState } from 'renderer/stores/app.store';
import { ChatIPC } from 'renderer/stores/ipc';

const KEY = 'realm.reach';
export const REACH_AFTER = [1, 5, 15, 30, 60, 120, 240];

export const reachLabel = (m: number) =>
  m < 60
    ? `${m} minute${m === 1 ? '' : 's'}`
    : `${m / 60} hour${m === 60 ? '' : 's'}`;

class ReachSettings {
  on = true;
  minutes = 30;
  alarm = false;
  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      if (typeof saved.on === 'boolean') this.on = saved.on;
      if (typeof saved.minutes === 'number' && saved.minutes > 0)
        this.minutes = saved.minutes;
      if (typeof saved.alarm === 'boolean') this.alarm = saved.alarm;
    } catch {
      // the defaults
    }
    makeAutoObservable(this);
  }
  set(p: Partial<Pick<ReachSettings, 'on' | 'minutes' | 'alarm'>>) {
    Object.assign(this, p);
    localStorage.setItem(
      KEY,
      JSON.stringify({ on: this.on, minutes: this.minutes, alarm: this.alarm })
    );
  }
}

export const reachSettings = new ReachSettings();

const REACHABLE = new Set(['connected', 'initialized', 'refreshed']);
const PROBE_EVERY_MS = 30_000;
const PROBE_WAIT_MS = 15_000;

/**
 * A ship that hangs keeps its connection open and says nothing, so the
 * connection's status stays "connected". Ask it something small now and
 * then: two answers missed in a row means it isn't answering.
 */
function useShipAnswers(active: boolean) {
  const [answers, setAnswers] = useState(true);
  useEffect(() => {
    if (!active) {
      setAnswers(true);
      return;
    }
    let missed = 0;
    let live = true;
    const probe = async () => {
      const ok = await Promise.race([
        Promise.resolve(ChatIPC.getUnreads()).then(
          (r) => r !== null,
          () => false
        ),
        new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(false), PROBE_WAIT_MS)
        ),
      ]);
      if (!live) return;
      missed = ok ? 0 : missed + 1;
      setAnswers(missed < 2);
    };
    const iv = setInterval(probe, PROBE_EVERY_MS);
    return () => {
      live = false;
      clearInterval(iv);
    };
  }, [active]);
  return answers;
}

const ReachAlarmPresenter = () => {
  const { connectionStatus, loggedInAccount } = useAppState();
  const { on, minutes, alarm } = reachSettings;
  const connected = REACHABLE.has(connectionStatus);
  const answers = useShipAnswers(on && connected && !!loggedInAccount);
  const reachable = connected && answers;
  const since = useRef<number>(0);
  const shown = useRef<{ n?: Notification; a?: HTMLAudioElement } | null>(null);

  const stop = () => {
    shown.current?.a?.pause();
    shown.current?.n?.close();
    shown.current = null;
  };

  useEffect(() => {
    if (reachable || !loggedInAccount) {
      since.current = 0;
      stop();
      return;
    }
    if (!since.current) since.current = Date.now();
    if (!on || shown.current) return;
    const wait = Math.max(0, since.current + minutes * 60_000 - Date.now());
    const timer = setTimeout(() => {
      if (shown.current) return;
      const ship = loggedInAccount.serverId;
      const n = new Notification(`Unable to reach ${ship}`, {
        body: `Realm hasn’t been able to reach ${ship} for ${reachLabel(
          minutes
        )}. It keeps trying.`,
        requireInteraction: alarm,
        silent: alarm,
      });
      let a: HTMLAudioElement | undefined;
      if (alarm) {
        a = new Audio('sounds/voice-ring.wav');
        a.loop = true;
        a.play().catch(() => undefined);
      }
      n.onclick = () => {
        a?.pause();
        window.focus();
      };
      n.onclose = () => a?.pause();
      shown.current = { n, a };
    }, wait);
    return () => clearTimeout(timer);
  }, [reachable, loggedInAccount?.serverId, on, minutes, alarm]);

  useEffect(() => stop, []);
  return null;
};

export const ReachAlarm = observer(ReachAlarmPresenter);
