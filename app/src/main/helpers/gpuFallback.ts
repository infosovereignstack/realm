import { app } from 'electron';
import log from 'electron-log';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

import { isLinux } from './env';

// Some Linux graphics drivers crash Chromium's GPU process again and again,
// and Chromium then gives up ("GPU process isn't usable") before Realm shows
// a window. Realm falls back on its own, one step at a time, and remembers
// the step for this computer:
//   0  hardware acceleration (normal)
//   1  no hardware acceleration (like --disable-gpu)
//   2  no hardware acceleration, under X11 (like --ozone-platform=x11)
// A step that fails while Realm starts moves to the next one: right away when
// Realm sees the GPU process die, or at the next launch when Chromium quit
// first. After step 2 it starts over at 0, and step 2 is skipped where there
// is no X11 display. After an Electron update Realm tries step 0 again.
// REALM_GPU=reset forgets the step.

type State = {
  stage: number;
  electron: string;
  // the stage of a launch that hasn't finished starting yet
  pending?: number;
};

const MAX_STAGE = 2;
const STARTED_AFTER_MS = 10_000; // a window has shown for this long

const statePath = () => path.join(app.getPath('userData'), 'gpu-fallback.json');

const read = (): State => {
  try {
    const s = JSON.parse(fs.readFileSync(statePath(), 'utf8'));
    if (typeof s.stage === 'number') return s;
  } catch {
    // none yet
  }
  return { stage: 0, electron: process.versions.electron };
};

const write = (s: State) => {
  try {
    fs.mkdirSync(path.dirname(statePath()), { recursive: true });
    fs.writeFileSync(statePath(), JSON.stringify(s));
  } catch (e) {
    log.warn('gpu fallback: could not save', e);
  }
};

// Starts Realm again and quits this one. Not app.relaunch: its helper runs
// from this Realm's own files, which in an AppImage live in a mount that goes
// away when this process exits, so it never starts the new Realm. The
// AppImage itself is started instead, without the variables that point at
// this run's mount.
const relaunch = (extraArgs: string[] = []) => {
  const env = { ...process.env };
  for (const key of ['APPDIR', 'ARGV0', 'OWD']) delete env[key];
  try {
    app.releaseSingleInstanceLock();
  } catch {
    // not held yet
  }
  spawn(
    process.env.APPIMAGE || process.execPath,
    [...process.argv.slice(1), ...extraArgs],
    { detached: true, stdio: 'ignore', env }
  ).unref();
  app.exit(0);
};

// The step after one that failed. After the last step it starts over, so a
// launch never keeps failing the same way. X11 only where there is a display.
const nextStage = (failed: number) => {
  const next = (failed + 1) % (MAX_STAGE + 1);
  return next === 2 && !process.env.DISPLAY ? 0 : next;
};

/** Call first thing, before the app is ready. Returns false when Realm is restarting itself. */
const start = (): boolean => {
  if (!isLinux) return true;

  let state = read();
  if (
    process.env.REALM_GPU === 'reset' ||
    state.electron !== process.versions.electron
  ) {
    state = { stage: 0, electron: process.versions.electron };
  }
  if (state.pending !== undefined && state.pending >= state.stage) {
    state.stage = nextStage(state.pending);
    log.warn(
      `gpu fallback: the last launch didn't start; now step ${state.stage}`
    );
  }

  if (
    state.stage >= 2 &&
    app.commandLine.getSwitchValue('ozone-platform') !== 'x11'
  ) {
    // The Realm started under X11 marks its own launch.
    delete state.pending;
    write(state);
    log.warn('gpu fallback: restarting under X11');
    relaunch(['--ozone-platform=x11']);
    return false;
  }
  state.pending = state.stage;
  write(state);
  if (state.stage >= 1) {
    log.warn(`gpu fallback: step ${state.stage}, hardware acceleration off`);
    app.disableHardwareAcceleration();
  }

  let started = false;
  const finishStarting = () => {
    if (started) return;
    started = true;
    const s = read();
    delete s.pending;
    write(s);
  };

  // Started: a window has been on screen for a while.
  app.on('browser-window-created', (_e, window) => {
    window.once('ready-to-show', () => {
      setTimeout(finishStarting, STARTED_AFTER_MS);
    });
  });
  // Quitting before then isn't a failure either.
  app.on('will-quit', finishStarting);

  app.on('child-process-gone', (_e, details) => {
    if (started || details.type !== 'GPU' || details.reason === 'clean-exit')
      return;
    const next = nextStage(state.stage);
    started = true; // nothing more to record for this launch
    write({ stage: next, electron: process.versions.electron });
    // Restart only to go further; starting over waits for the next launch,
    // so Realm never keeps restarting itself.
    if (next <= state.stage) return;
    log.warn(
      `gpu fallback: GPU process ${details.reason} while starting; restarting at step ${next}`
    );
    relaunch();
  });

  return true;
};

export const GpuFallback = { start };
