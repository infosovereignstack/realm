import type { GooseMischief } from 'os/services/ship/goose/goose.service';

import type { GooseDelivery, GooseSticky } from './goose.store';
import { gooseStore } from './goose.store';
import { GOOSE_HEIGHT, GOOSE_WIDTH, GoosePose } from './GooseSprite';

/** What React draws; position is written straight to the DOM each frame. */
export type GooseView = {
  visible: boolean;
  pose: GoosePose;
  facing: 1 | -1;
  carry: null | 'card' | 'sticky';
  bubble: string | null;
};

/** What the brain needs from Realm, supplied by the desktop. */
export type GooseHooks = {
  bounds: () => { width: number; height: number };
  /** The desktop's top-left corner in window coordinates. */
  origin: () => { left: number; top: number };
  shouldHide: () => boolean;
  playHonk: () => void;
  pickNote: () => Promise<Omit<GooseSticky, 'key' | 'x' | 'y'> | null>;
};

class Aborted extends Error {}

const WALK: Record<GooseMischief, number> = {
  calm: 55,
  playful: 85,
  chaotic: 120,
};
const RUN = 260;
const DOCK_HEIGHT = 56;

type Activity = 'wander' | 'idle' | 'honk' | 'chase' | 'sit' | 'dock' | 'sticky';

const WEIGHTS: Record<GooseMischief, Record<Activity, number>> = {
  calm: { wander: 3, idle: 6, honk: 0.3, chase: 0, sit: 1.2, dock: 0, sticky: 0 },
  playful: { wander: 3, idle: 3, honk: 1, chase: 0.6, sit: 1, dock: 0.8, sticky: 0.6 },
  chaotic: { wander: 3, idle: 1, honk: 2, chase: 1.6, sit: 0.8, dock: 1.6, sticky: 1.2 },
};

const rand = (a: number, b: number) => a + Math.random() * (b - a);

const pick = <T extends string>(weights: Record<T, number>): T => {
  const entries = Object.entries(weights) as [T, number][];
  let r = Math.random() * entries.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of entries) {
    r -= w;
    if (r <= 0) return k;
  }
  return entries[0][0];
};

/**
 * The goose's behaviour. Activities are async scripts built from
 * moveTo/sleep/honk; picking the goose up or clicking it aborts the
 * current one, and the loop picks the next.
 */
export class GooseBrain {
  x = -GOOSE_WIDTH;
  y = 300;
  view: GooseView = {
    visible: false,
    pose: 'stand',
    facing: 1,
    carry: null,
    bubble: null,
  };
  pointer: { x: number; y: number } | null = null;
  held = false;

  private el: HTMLElement | null = null;
  private target: { x: number; y: number; speed: number } | null = null;
  private arrive: (() => void) | null = null;
  private follow: (() => { x: number; y: number } | null) | null = null;
  private rejecters = new Set<(e: Error) => void>();
  private clicked = false;
  private shooUntil = 0;
  private dead = false;
  private frame = 0;
  private last = 0;
  private bubbleTimer: any = null;

  constructor(
    private hooks: GooseHooks,
    private render: (view: GooseView) => void
  ) {}

  attach(el: HTMLElement | null) {
    this.el = el;
    this.paint();
  }

  start() {
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
    this.loop();
  }

  stop() {
    this.dead = true;
    cancelAnimationFrame(this.frame);
    this.interrupt();
  }

  // --------------------------------------------------------------
  // drawing

  private set(patch: Partial<GooseView>) {
    this.view = { ...this.view, ...patch };
    this.render(this.view);
  }

  private paint() {
    if (!this.el) return;
    this.el.style.transform = `translate(${Math.round(
      this.x - GOOSE_WIDTH / 2
    )}px, ${Math.round(this.y - GOOSE_HEIGHT)}px)`;
  }

  private tick = (now: number) => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.held) {
      if (this.follow) {
        const p = this.follow();
        if (p) {
          this.x = p.x;
          this.y = p.y;
        } else {
          this.follow = null;
          this.interrupt();
        }
      } else if (this.target) {
        const dx = this.target.x - this.x;
        const dy = this.target.y - this.y;
        const dist = Math.hypot(dx, dy);
        const step = this.target.speed * dt;
        if (Math.abs(dx) > 1 && this.view.facing !== (dx > 0 ? 1 : -1)) {
          this.set({ facing: dx > 0 ? 1 : -1 });
        }
        if (dist <= step) {
          this.x = this.target.x;
          this.y = this.target.y;
          this.target = null;
          const done = this.arrive;
          this.arrive = null;
          done?.();
        } else {
          this.x += (dx / dist) * step;
          this.y += (dy / dist) * step;
        }
      }
    }
    this.paint();
    if (!this.dead) this.frame = requestAnimationFrame(this.tick);
  };

  // --------------------------------------------------------------
  // primitives: each rejects with Aborted when interrupted

  private guard<T>(run: (resolve: (v: T) => void) => () => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let cleanup = () => {};
      const rejecter = (e: Error) => {
        cleanup();
        reject(e);
      };
      this.rejecters.add(rejecter);
      cleanup = run((v: T) => {
        this.rejecters.delete(rejecter);
        resolve(v);
      });
    });
  }

  interrupt() {
    this.target = null;
    this.arrive = null;
    this.follow = null;
    const pending = [...this.rejecters];
    this.rejecters.clear();
    pending.forEach((r) => r(new Aborted()));
  }

  private sleep(ms: number) {
    return this.guard<void>((resolve) => {
      const t = setTimeout(() => resolve(), ms);
      return () => clearTimeout(t);
    });
  }

  private moveTo(x: number, y: number, speed?: number) {
    const s = speed ?? WALK[gooseStore.settings.mischief];
    this.set({ pose: s > 150 ? 'run' : 'walk' });
    return this.guard<void>((resolve) => {
      this.target = { x, y, speed: s };
      this.arrive = () => {
        this.set({ pose: 'stand' });
        resolve();
      };
      return () => {
        this.target = null;
        this.arrive = null;
      };
    });
  }

  say(text: string, ms = 2500) {
    clearTimeout(this.bubbleTimer);
    this.set({ bubble: text });
    this.bubbleTimer = setTimeout(() => this.set({ bubble: null }), ms);
  }

  private async honk(text = 'Honk!') {
    this.set({ pose: 'honk' });
    this.hooks.playHonk();
    this.say(text, Math.max(1400, text.length * 70));
    await this.sleep(650);
    this.set({ pose: 'stand' });
  }

  // --------------------------------------------------------------
  // geography

  private band() {
    const { width, height } = this.hooks.bounds();
    return {
      width,
      height,
      top: GOOSE_HEIGHT + 30,
      bottom: Math.max(GOOSE_HEIGHT + 40, height - DOCK_HEIGHT - 12),
    };
  }

  private randomSpot() {
    const b = this.band();
    return {
      x: rand(GOOSE_WIDTH, Math.max(GOOSE_WIDTH + 1, b.width - GOOSE_WIDTH)),
      y: rand(b.top, b.bottom),
    };
  }

  private offscreenX(side: 'left' | 'right') {
    const { width } = this.hooks.bounds();
    return side === 'left' ? -GOOSE_WIDTH : width + GOOSE_WIDTH;
  }

  private nearestSide(): 'left' | 'right' {
    return this.x < this.hooks.bounds().width / 2 ? 'left' : 'right';
  }

  private async enter(side?: 'left' | 'right', to?: { x: number; y: number }) {
    const s = side ?? (Math.random() < 0.5 ? 'left' : 'right');
    const spot = to ?? this.randomSpot();
    this.x = this.offscreenX(s);
    this.y = spot.y;
    this.set({ visible: true, facing: s === 'left' ? 1 : -1 });
    await this.moveTo(spot.x, spot.y);
  }

  private async leave(speed?: number) {
    const side = this.nearestSide();
    await this.moveTo(this.offscreenX(side), this.y, speed);
    this.set({ visible: false, bubble: null });
    return side;
  }

  // --------------------------------------------------------------
  // the loop

  private async loop() {
    while (!this.dead) {
      try {
        await this.step();
      } catch (e) {
        if (!(e instanceof Aborted)) console.error('goose:', e);
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }

  private hidden() {
    return (
      !gooseStore.active || Date.now() < this.shooUntil || this.hooks.shouldHide()
    );
  }

  private async step() {
    if (this.held) {
      await this.sleep(200);
      return;
    }
    if (this.hidden()) {
      if (this.view.visible) await this.leave();
      await this.sleep(1500);
      return;
    }
    if (!this.view.visible) await this.enter();
    if (this.clicked) {
      this.clicked = false;
      await this.honk();
      return;
    }
    const delivery = gooseStore.takeNext();
    if (delivery) {
      await this.deliver(delivery);
      return;
    }
    await this.activity(pick(WEIGHTS[gooseStore.settings.mischief]));
  }

  private async deliver(d: GooseDelivery) {
    if (d.kind === 'room') {
      await this.honk(d.title);
      await this.sleep(1200);
      return;
    }
    let dropped = false;
    try {
      const side = await this.leave(RUN);
      this.set({ carry: 'card' });
      const { width, height } = this.hooks.bounds();
      const spot = {
        x: rand(width * 0.3, width * 0.7),
        y: rand(height * 0.4, height * 0.62),
      };
      await this.enter(side, spot);
      const cardX = Math.max(8, Math.min(width - 268, this.x - 130));
      const cardY = Math.max(8, this.y - GOOSE_HEIGHT - 150);
      gooseStore.dropCard(d, cardX, cardY);
      dropped = true;
      this.set({ carry: null });
      await this.honk(d.kind === 'call' ? 'Honk! A call!' : 'Honk!');
      await this.sleep(1500);
    } finally {
      if (!dropped) {
        this.set({ carry: null });
        gooseStore.queue.unshift(d);
      }
    }
  }

  private async activity(kind: Activity) {
    switch (kind) {
      case 'wander': {
        const p = this.randomSpot();
        await this.moveTo(p.x, p.y);
        return;
      }
      case 'idle': {
        this.set({ pose: 'stand' });
        const until = Date.now() + rand(1500, 5000);
        while (Date.now() < until) {
          if (Math.random() < 0.4) {
            this.set({ pose: 'peck' });
            await this.sleep(500);
            this.set({ pose: 'stand' });
          }
          await this.sleep(rand(500, 1300));
        }
        return;
      }
      case 'honk':
        await this.honk();
        return;
      case 'chase':
        return this.chase();
      case 'sit':
        return this.sitOnWindow();
      case 'dock':
        return this.nudgeDock();
      case 'sticky':
        return this.bringSticky();
    }
  }

  private async chase() {
    if (!this.pointer) return;
    const until = Date.now() + rand(3000, 6500);
    while (Date.now() < until && this.pointer) {
      const b = this.band();
      const tx = Math.max(20, Math.min(b.width - 20, this.pointer.x - 40 * this.view.facing));
      const ty = Math.max(b.top, Math.min(b.bottom, this.pointer.y + 60));
      this.set({ pose: 'run' });
      this.target = { x: tx, y: ty, speed: RUN * 0.8 };
      await this.sleep(300);
    }
    this.target = null;
    await this.honk();
  }

  /** Perch on an app window's title bar until shooed. */
  private async sitOnWindow() {
    const wins = Array.from(
      document.querySelectorAll<HTMLElement>('[id^="app-window-"]')
    ).filter((w) => {
      const r = w.getBoundingClientRect();
      return r.width > 200 && r.top > GOOSE_HEIGHT + 10;
    });
    if (!wins.length) return;
    const win = wins[Math.floor(Math.random() * wins.length)];
    const id = win.id;
    const r = win.getBoundingClientRect();
    const offset = rand(50, Math.max(51, r.width - 50));
    const perch = () => {
      const el = document.getElementById(id);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width < 100) return null;
      const o = this.hooks.origin();
      return {
        x: rect.left - o.left + Math.min(offset, rect.width - 40),
        y: rect.top - o.top + 8,
      };
    };
    const start = perch();
    if (!start) return;
    await this.moveTo(start.x, start.y);
    this.set({ pose: 'sit' });
    this.follow = perch;
    try {
      await this.sleep(rand(15000, 40000));
    } finally {
      this.follow = null;
    }
    this.set({ pose: 'stand' });
    const p = this.randomSpot();
    await this.moveTo(p.x, p.y);
  }

  /** Peck at an icon in the dock. */
  private async nudgeDock() {
    const tiles = Array.from(
      document.querySelectorAll<HTMLElement>('[id^="pinned-"], [id^="unpinned-"]')
    ).filter((t) => {
      const r = t.getBoundingClientRect();
      const o = this.hooks.origin();
      return r.width > 0 && r.top - o.top > this.hooks.bounds().height - 120;
    });
    if (!tiles.length) return;
    const tile = tiles[Math.floor(Math.random() * tiles.length)];
    const o = this.hooks.origin();
    const c = tile.getBoundingClientRect();
    const r = { left: c.left - o.left, top: c.top - o.top, width: c.width };
    const fromLeft = this.x < r.left + r.width / 2;
    const facing = fromLeft ? 1 : -1;
    const standX = r.left + r.width / 2 - 52 * facing;
    await this.moveTo(standX, r.top - 6);
    this.set({ facing, pose: 'peck' });
    tile.classList.remove('goose-nudged');
    void tile.offsetWidth;
    tile.classList.add('goose-nudged');
    await this.sleep(600);
    this.set({ pose: 'stand' });
    await this.sleep(300);
    this.set({ pose: 'peck' });
    await this.sleep(500);
    tile.classList.remove('goose-nudged');
    this.set({ pose: 'stand' });
    if (Math.random() < 0.5) await this.honk();
    const p = this.randomSpot();
    await this.moveTo(p.x, p.y);
  }

  /** Fetch one of your notes from offscreen and leave it on the desktop. */
  private async bringSticky() {
    const note = await this.hooks.pickNote();
    if (!note) return;
    const side = await this.leave(RUN);
    this.set({ carry: 'sticky' });
    try {
      await this.enter(side);
      const { width } = this.hooks.bounds();
      gooseStore.addSticky({
        ...note,
        key: `sticky-${Date.now()}`,
        x: Math.max(8, Math.min(width - 200, this.x + 30 * this.view.facing - 90)),
        y: Math.max(8, this.y - GOOSE_HEIGHT - 40),
      });
    } finally {
      this.set({ carry: null });
    }
    await this.sleep(400);
    await this.honk();
  }

  // --------------------------------------------------------------
  // the person

  onClick() {
    if (this.view.pose === 'sit') {
      // shooed off the window
      this.interrupt();
      return;
    }
    this.clicked = true;
    this.interrupt();
  }

  shoo() {
    this.shooUntil = Date.now() + 30 * 1000;
    this.interrupt();
    this.say('Honk!!', 1200);
  }

  pickUp() {
    this.held = true;
    this.interrupt();
    this.set({ pose: 'held', carry: null, bubble: null });
  }

  dragTo(x: number, y: number) {
    this.x = x;
    this.y = y + 70;
  }

  drop() {
    this.held = false;
    const b = this.band();
    this.y = Math.max(b.top, Math.min(b.bottom, this.y));
    this.set({ pose: 'stand' });
  }

  honkNow() {
    this.clicked = true;
    this.interrupt();
  }
}
