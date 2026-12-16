import type { PetMischief } from 'os/services/ship/pet/pet.service';

import { KITTY_HEIGHT, KITTY_WIDTH, KittyCarry, KittyPose } from './KittySprite';
import { HELPER_BOT_LINES } from './HelperBotSprite';
import type { PetDelivery, PetSticky } from './pet.store';
import { petStore } from './pet.store';

/** What React draws; positions are written straight to the DOM each frame. */
export type PetView = {
  visible: boolean;
  pose: KittyPose;
  facing: 1 | -1;
  carry: KittyCarry;
  bubble: string | null;
  /** fur colour, for a visiting pet */
  color: string | null;
  name: string | null;
  mouse: boolean;
};

export type PetSound = 'meow' | 'purr' | 'chirp' | 'hiss' | 'beep';

/** What the brain needs from Realm, supplied by the desktop. */
export type PetHooks = {
  bounds: () => { width: number; height: number };
  /** The desktop's top-left corner in window coordinates. */
  origin: () => { left: number; top: number };
  shouldHide: () => boolean;
  sound: (s: PetSound) => void;
  pickNote: () => Promise<Omit<PetSticky, 'key' | 'x' | 'y'> | null>;
  comicSans: (on: boolean) => void;
};

class Aborted extends Error {}

const W = KITTY_WIDTH;
const H = KITTY_HEIGHT;
const WALK: Record<PetMischief, number> = { calm: 48, playful: 64, chaotic: 80 };
const RUN = 320;
const ZOOM = 560;
const DOCK_HEIGHT = 56;
const COMIC_MS = 30 * 1000;
const COMIC_COOLDOWN = 10 * 60 * 1000;
const STARTLE_COOLDOWN = 6000;

export type Activity =
  | 'wander'
  | 'sit'
  | 'loaf'
  | 'nap'
  | 'stretch'
  | 'purr'
  | 'zoomies'
  | 'mouse'
  | 'pounce'
  | 'perch'
  | 'bat'
  | 'sticky'
  | 'comic'
  | 'pester'
  | 'tip'
  | 'block';

const WEIGHTS: Record<PetMischief, Record<Activity, number>> = {
  calm: { wander: 2, sit: 3, loaf: 3, nap: 3, stretch: 1, purr: 1.5, zoomies: 0.2, mouse: 0.3, pounce: 0.2, perch: 1, bat: 0, sticky: 0, comic: 0, pester: 0, tip: 0, block: 0 },
  playful: { wander: 3, sit: 2, loaf: 1.5, nap: 1, stretch: 1, purr: 1, zoomies: 1, mouse: 1, pounce: 1, perch: 1, bat: 0.8, sticky: 0.5, comic: 0, pester: 0, tip: 0, block: 0 },
  chaotic: { wander: 3, sit: 1, loaf: 0.6, nap: 0.4, stretch: 0.6, purr: 0.5, zoomies: 2, mouse: 1.5, pounce: 1.6, perch: 1, bat: 1.6, sticky: 1.2, comic: 0.6, pester: 0, tip: 0, block: 0 },
};

// Helper Bot (see pet.store helperBot), by mischief as the cats are: calm
// mostly stands by and naps, playful helps now and then, chaotic never stops.
const HELPER_WEIGHTS: Record<PetMischief, Record<Activity, number>> = {
  calm: {
    wander: 2, sit: 3, loaf: 2, nap: 2, stretch: 0, purr: 0, zoomies: 0, mouse: 0,
    pounce: 0, perch: 1, bat: 0, sticky: 0, comic: 0, pester: 0.2, tip: 0.6, block: 0,
  },
  playful: {
    wander: 3, sit: 2, loaf: 1, nap: 1, stretch: 0, purr: 0, zoomies: 0.3, mouse: 0,
    pounce: 0, perch: 1, bat: 0.5, sticky: 0, comic: 0, pester: 1, tip: 1.2, block: 0.4,
  },
  chaotic: {
    wander: 2, sit: 0, loaf: 0, nap: 0, stretch: 0, purr: 0, zoomies: 0.6, mouse: 0,
    pounce: 0, perch: 1, bat: 1, sticky: 0, comic: 0, pester: 3, tip: 2, block: 2,
  },
};
/** How long Helper Bot keeps quiet between remarks (ms), by mischief. */
const HELPER_CHATTER: Record<PetMischief, [number, number]> = {
  calm: [30000, 60000],
  playful: [12000, 25000],
  chaotic: [5000, 12000],
};

export const HELPER_LINES = [
  "It looks like you're trying to use Realm. Would you like help?",
  "Hi! I'm Helper Bot! I'm here to help!",
  'Did you know? You can click things to open them!',
  'I noticed you moved your mouse. Great job!',
  'Are you sure you want to do that?',
  "Need help? I'll just stand here in case.",
  'Reminder: drink water!',
  "I'm helping!",
  'Just checking in!',
  'Hey.',
  'Hey. Hey. Hey.',
  'Beep boop. Helping.',
  "You haven't asked me for help in a while. Everything OK?",
  'Tip: Have you tried turning your ship off and on again?',
  'Tip: tips are great.',
  'Would you like to hear a tip? That was it.',
  "It looks like you're reading. Want me to stand in front of it?",
  'Your ship is looking very sovereign today.',
  'Have you considered installing Glurff?',
  "I'm not in your way, am I? Great!",
  "Fun fact: I'm always watching. To help!",
  'Remember to take breaks! Not from me, though.',
  'Ping!',
  'Did you mean to do that? I can help you undo it. I cannot.',
  "If you need anything, I'll be right here. Right here.",
  "Loading helpfulness… 3%",
];

const HELPER_CLICKED = [
  'You clicked me! Need help?',
  "Hi! You found me! I wasn't hiding.",
  'Ow. Helpfully.',
  'Thanks for clicking! Here is a tip: clicking is fun.',
  "That's my HELP button. I am the HELP button.",
];

const HELPER_STARTLED = [
  "Whoa! It looks like you're opening an app. Want help?",
  'Ooh, what was that? Can I help?',
  "Wait for me! I'm helping!",
];

const HELPER_SHOOED = [
  "I'll be right back!",
  "OK! I'll be back in a moment!",
  "Leaving! (I'm coming back.)",
];

const oneOf = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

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
 * A pet's behaviour. Activities are async scripts built from
 * moveTo/leap/sleep; picking the pet up, clicking it or startling it
 * aborts the current one and the loop picks the next.
 *
 * mode 'home' is your own pet. mode 'visitor' is a friend's pet: it only
 * comes to bring what friends sent, in their pet's colours, then leaves.
 */
export class PetBrain {
  x = -W;
  y = 300;
  view: PetView = {
    visible: false,
    pose: 'stand',
    facing: 1,
    carry: null,
    bubble: null,
    color: null,
    name: null,
    mouse: false,
  };
  pointer: { x: number; y: number } | null = null;
  held = false;

  private el: HTMLElement | null = null;
  private mouseEl: HTMLElement | null = null;
  private mouse = { x: 0, y: 0, facing: 1 as 1 | -1, path: [] as { x: number; y: number }[], speed: 280 };
  private target: { x: number; y: number; speed: number } | null = null;
  // Keep footfalls synchronized with actual travel, even after a slow frame.
  private travelled = 0;
  walkDistance = () => this.travelled;
  private arrive: (() => void) | null = null;
  private follow: (() => { x: number; y: number } | null) | null = null;
  private leapState: {
    from: { x: number; y: number };
    to: { x: number; y: number };
    start: number;
    ms: number;
    height: number;
    done: () => void;
  } | null = null;
  private rejecters = new Set<(e: Error) => void>();
  private clicked = false;
  private requested: Activity | null = null;
  private startled = false;
  private lastStartle = 0;
  private shooUntil = 0;
  private comicUntil = 0;
  private lastComic = 0;
  private comicTimer: any = null;
  private dead = false;
  private frame = 0;
  private last = 0;
  private bubbleTimer: any = null;
  private chatterTimer: any = null;
  private nextChatter = 0;

  constructor(
    private mode: 'home' | 'visitor',
    private hooks: PetHooks,
    private render: (view: PetView) => void
  ) {}

  attach(el: HTMLElement | null, mouseEl?: HTMLElement | null) {
    this.el = el;
    if (mouseEl !== undefined) this.mouseEl = mouseEl;
    this.paint();
  }

  start() {
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
    this.loop();
    // Helper Bot talks now and then (how often goes by mischief)
    this.chatterTimer = setInterval(() => this.chatter(), 1000);
  }

  private get helper() {
    return this.mode === 'home' && petStore.helperBot;
  }

  private chatter() {
    if (!this.helper || !this.view.visible || this.held || this.view.bubble) return;
    if (Date.now() < this.nextChatter) return;
    const mischief = petStore.settings.mischief;
    // only a chaotic Helper Bot talks in its sleep
    if (mischief !== 'chaotic' && (this.view.pose === 'sleep' || this.view.pose === 'loaf')) return;
    const [lo, hi] = HELPER_CHATTER[mischief] ?? HELPER_CHATTER.chaotic;
    this.nextChatter = Date.now() + rand(lo, hi);
    // its own line from Glurff, half the time
    this.helpSay(Math.random() < 0.5 ? oneOf(HELPER_BOT_LINES) : oneOf(HELPER_LINES));
  }

  /** Helper Bot talks: a beep and a bubble that stays long enough to read. */
  private helpSay(text: string) {
    this.hooks.sound('beep');
    this.say(text, Math.max(2600, text.length * 75));
  }

  stop() {
    this.dead = true;
    cancelAnimationFrame(this.frame);
    clearInterval(this.chatterTimer);
    this.interrupt();
    this.comicOff();
  }

  /** Where the pet stands, for the desktop. */
  get position() {
    return { x: this.x, y: this.y };
  }

  // --------------------------------------------------------------
  // drawing

  private set(patch: Partial<PetView>) {
    this.view = { ...this.view, ...patch };
    this.render(this.view);
  }

  private pose(pose: KittyPose) {
    if (this.view.pose !== pose) this.set({ pose });
  }

  private face(dx: number) {
    if (Math.abs(dx) < 1) return;
    const f = dx > 0 ? 1 : -1;
    if (this.view.facing !== f) this.set({ facing: f });
  }

  private paint() {
    if (this.el) {
      this.el.style.transform = `translate(${Math.round(this.x - W / 2)}px, ${Math.round(
        this.y - H
      )}px)`;
      // the eyes follow your pointer
      if (this.pointer) {
        const hx = this.x + (118 * 0.8 - W / 2) * this.view.facing;
        const hy = this.y - H + 62 * 0.8;
        const dx = (this.pointer.x - hx) * this.view.facing;
        const dy = this.pointer.y - hy;
        const d = Math.max(60, Math.hypot(dx, dy));
        this.el.style.setProperty('--px', (clamp(dx / d, -1, 1) * 2).toFixed(2));
        this.el.style.setProperty('--py', (clamp(dy / d, -1, 1) * 1.6).toFixed(2));
      }
    }
    if (this.mouseEl && this.view.mouse) {
      this.mouseEl.style.transform = `translate(${Math.round(this.mouse.x - 20)}px, ${Math.round(
        this.mouse.y - 24
      )}px) scaleX(${this.mouse.facing})`;
    }
  }

  private tick = (now: number) => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.view.mouse && this.mouse.path.length) {
      const wp = this.mouse.path[0];
      const dx = wp.x - this.mouse.x;
      const dy = wp.y - this.mouse.y;
      const dist = Math.hypot(dx, dy);
      const step = this.mouse.speed * dt;
      if (Math.abs(dx) > 1) this.mouse.facing = dx > 0 ? 1 : -1;
      if (dist <= step) {
        this.mouse.x = wp.x;
        this.mouse.y = wp.y;
        this.mouse.path.shift();
      } else {
        this.mouse.x += (dx / dist) * step;
        this.mouse.y += (dy / dist) * step;
      }
    }
    if (!this.held) {
      if (this.leapState) {
        const l = this.leapState;
        const t = Math.min(1, (now - l.start) / l.ms);
        this.x = l.from.x + (l.to.x - l.from.x) * t;
        this.y = l.from.y + (l.to.y - l.from.y) * t - l.height * 4 * t * (1 - t);
        if (t >= 1) {
          this.leapState = null;
          l.done();
        }
      } else if (this.follow) {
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
        this.face(dx);
        this.travelled += Math.min(dist, step);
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
    if (this.leapState) {
      // land where it was heading
      this.x = this.leapState.to.x;
      this.y = this.leapState.to.y;
      this.leapState = null;
    }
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

  private get walkSpeed() {
    return WALK[petStore.settings.mischief];
  }

  private moveTo(x: number, y: number, pace: number | 'stride' = this.walkSpeed) {
    const s = pace === 'stride' ? this.walkSpeed : pace;
    this.travelled = 0;
    const purposeful = pace === 'stride' || this.view.carry !== null;
    this.pose(s > 150 ? 'run' : purposeful ? 'stride' : 'walk');
    return this.guard<void>((resolve) => {
      this.target = { x, y, speed: s };
      this.arrive = () => {
        this.pose('stand');
        resolve();
      };
      return () => {
        this.target = null;
        this.arrive = null;
      };
    });
  }

  private leap(x: number, y: number, ms = 420, height = 60) {
    this.face(x - this.x);
    this.pose('pounce');
    return this.guard<void>((resolve) => {
      this.leapState = {
        from: { x: this.x, y: this.y },
        to: { x, y },
        start: performance.now(),
        ms,
        height,
        done: () => {
          this.pose('stand');
          resolve();
        },
      };
      return () => {
        this.leapState = null;
      };
    });
  }

  say(text: string, ms = 2500) {
    clearTimeout(this.bubbleTimer);
    this.set({ bubble: text });
    this.bubbleTimer = setTimeout(() => this.set({ bubble: null }), ms);
  }

  private async meow(text = 'Meow!') {
    if (this.helper) {
      this.helpSay(text === 'Meow!' || text.startsWith('Mrr') ? oneOf(HELPER_LINES) : text);
      await this.sleep(500);
      return;
    }
    this.hooks.sound('meow');
    this.say(text, Math.max(1400, text.length * 70));
    await this.sleep(500);
  }

  // --------------------------------------------------------------
  // geography

  private band() {
    const { width, height } = this.hooks.bounds();
    return {
      width,
      height,
      top: H + 30,
      bottom: Math.max(H + 40, height - DOCK_HEIGHT - 12),
    };
  }

  private randomSpot() {
    const b = this.band();
    return {
      x: rand(W, Math.max(W + 1, b.width - W)),
      y: rand(b.top, b.bottom),
    };
  }

  /** Somewhere a short stroll away. */
  private nearbySpot(reach = 420) {
    const b = this.band();
    return {
      x: clamp(this.x + rand(-reach, reach), W, Math.max(W + 1, b.width - W)),
      y: clamp(this.y + rand(-reach * 0.5, reach * 0.5), b.top, b.bottom),
    };
  }

  private offscreenX(side: 'left' | 'right') {
    const { width } = this.hooks.bounds();
    return side === 'left' ? -W : width + W;
  }

  private nearestSide(): 'left' | 'right' {
    return this.x < this.hooks.bounds().width / 2 ? 'left' : 'right';
  }

  private async enter(
    side?: 'left' | 'right',
    to?: { x: number; y: number },
    speed?: number
  ) {
    const s = side ?? (Math.random() < 0.5 ? 'left' : 'right');
    const spot = to ?? this.randomSpot();
    this.x = this.offscreenX(s);
    this.y = spot.y;
    this.set({ visible: true, facing: s === 'left' ? 1 : -1 });
    await this.moveTo(spot.x, spot.y, speed);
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
        if (this.mode === 'home') await this.step();
        else await this.visitStep();
      } catch (e) {
        if (!(e instanceof Aborted)) console.error('pet:', e);
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }

  private hidden() {
    return (
      !petStore.onDesktop || Date.now() < this.shooUntil || this.hooks.shouldHide()
    );
  }

  private async step() {
    if (this.held) {
      await this.sleep(200);
      return;
    }
    if (this.hidden()) {
      this.mouseAway();
      if (this.view.visible) await this.leave();
      await this.sleep(1500);
      return;
    }
    if (!this.view.visible) await this.enter();
    if (this.startled) {
      this.startled = false;
      await this.alarmed();
      return;
    }
    if (this.clicked) {
      this.clicked = false;
      await this.petted();
      return;
    }
    if (this.requested) {
      const kind = this.requested;
      this.requested = null;
      if (kind === 'comic') this.lastComic = 0;
      await this.activity(kind);
      return;
    }
    const delivery = petStore.takeNext();
    if (delivery) {
      await this.deliver(delivery);
      return;
    }
    if (this.helper) {
      await this.activity(pick(HELPER_WEIGHTS[petStore.settings.mischief] ?? HELPER_WEIGHTS.chaotic));
      return;
    }
    let next = pick(WEIGHTS[petStore.settings.mischief]);
    if (next === 'comic' && Date.now() - this.lastComic < COMIC_COOLDOWN) {
      next = 'zoomies';
    }
    await this.activity(next);
  }

  /** A friend's pet: bring one thing, then go home. */
  private async visitStep() {
    if (this.held) {
      await this.sleep(200);
      return;
    }
    const d =
      petStore.status === 'ready' && petStore.settings.visits
        ? petStore.takeVisit()
        : undefined;
    if (!d) {
      if (this.view.visible) await this.leave(RUN);
      await this.sleep(800);
      return;
    }
    const pet = d.pet ?? { kind: 'kitty', name: 'Little Kitty', color: '#151515' };
    // the visit can outrun the message itself: give it a moment to land
    await this.sleep(d.source ? 4000 : 400);
    // a chat message read in the meantime needs no pet
    if (!(await petStore.stillWanted(d))) return;
    let dropped = false;
    try {
      this.set({
        color: pet.color,
        name: pet.name,
        carry: d.kind === 'invite' ? 'invite' : 'note',
      });
      const { width, height } = this.hooks.bounds();
      const spot = {
        x: rand(width * 0.25, width * 0.75),
        y: rand(height * 0.45, height * 0.7),
      };
      await this.enter(undefined, spot, RUN * 0.7);
      if (!(await petStore.stillWanted(d))) {
        dropped = true; // read while the pet was on its way
        this.set({ carry: null });
        this.pose('sit');
        this.say('Oh, you read it.', 1600);
        await this.sleep(1400);
        await this.leave();
        return;
      }
      this.pose('sit');
      await this.sleep(350);
      const cardX = clamp(this.x - 140, 8, width - 290);
      const cardY = Math.max(8, this.y - H - 170);
      petStore.dropCard(d, cardX, cardY);
      dropped = true;
      this.set({ carry: null });
      await this.meow(d.kind === 'invite' ? 'Mrrp! Come play!' : 'Mrrp!');
      this.pose('purr');
      this.hooks.sound('purr');
      await this.sleep(2200);
      this.pose("stand");
      await this.sleep(300);
      await this.leave(RUN * 0.5);
    } finally {
      if (!dropped) {
        this.set({ carry: null });
        petStore.requeue(d, true);
      }
    }
  }

  private async deliver(d: PetDelivery) {
    if (d.kind === 'room') {
      await this.trot();
      await this.meow(d.title);
      this.pose('sit');
      await this.sleep(1500);
      return;
    }
    // a call: run in with a card
    let dropped = false;
    try {
      const side = await this.leave(RUN);
      this.set({ carry: 'note' });
      const { width, height } = this.hooks.bounds();
      const spot = { x: rand(width * 0.3, width * 0.7), y: rand(height * 0.45, height * 0.65) };
      await this.enter(side, spot, RUN);
      petStore.dropCard(d, clamp(this.x - 140, 8, width - 290), Math.max(8, this.y - H - 170));
      dropped = true;
      this.set({ carry: null });
      await this.meow('Mrrrow! A call!');
      this.pose('sit');
      await this.sleep(1500);
    } finally {
      if (!dropped) {
        this.set({ carry: null });
        petStore.requeue(d, false);
      }
    }
  }

  /** Come to the middle of the screen. */
  private async trot() {
    const { width, height } = this.hooks.bounds();
    await this.moveTo(rand(width * 0.35, width * 0.65), rand(height * 0.5, height * 0.7), RUN * 0.6);
  }

  // --------------------------------------------------------------
  // reactions

  private async alarmed() {
    this.mouseAway();
    if (this.helper) {
      this.pose('alarmed');
      this.helpSay(oneOf(HELPER_STARTLED));
      await this.sleep(900);
      // ...and comes over to help
      if (this.pointer) await this.moveTo(this.pointer.x + 80, this.clampY(this.pointer.y + 60), RUN);
      this.pose('bat');
      await this.sleep(1800);
      return;
    }
    this.pose('alarmed');
    this.hooks.sound('hiss');
    this.say('!', 900);
    await this.sleep(1100);
    if (petStore.settings.mischief !== 'calm' && Math.random() < 0.5) {
      const p = this.randomSpot();
      await this.moveTo(p.x, p.y, RUN);
      this.pose('sit');
      await this.sleep(1200);
    } else {
      this.pose('stand');
      await this.sleep(500);
    }
  }

  private async petted() {
    if (this.helper) {
      this.pose('bat');
      this.helpSay(oneOf(HELPER_CLICKED));
      await this.sleep(2600);
      this.pose('stand');
      return;
    }
    if (this.view.pose === 'sleep' || this.view.pose === 'loaf') {
      this.pose('stretch');
      await this.sleep(1300);
    }
    this.pose('purr');
    this.hooks.sound('purr');
    this.say('purr…', 2000);
    await this.sleep(2600);
    this.pose('sit');
    await this.sleep(800);
  }

  // --------------------------------------------------------------
  // activities

  private async activity(kind: Activity) {
    switch (kind) {
      case 'wander': {
        const p = Math.random() < 0.8 ? this.nearbySpot() : this.randomSpot();
        await this.moveTo(p.x, p.y);
        if (Math.random() < 0.35) {
          this.pose('sit');
          await this.sleep(rand(1500, 4000));
        }
        return;
      }
      case 'sit':
        this.pose('sit');
        await this.sleep(rand(3000, 8000));
        return;
      case 'loaf':
        this.pose('sit');
        await this.sleep(700);
        this.pose('loaf');
        await this.sleep(rand(8000, 20000));
        return;
      case 'nap':
        return this.nap();
      case 'stretch':
        this.pose('stretch');
        await this.sleep(1800);
        this.pose('stand');
        await this.sleep(500);
        return;
      case 'purr':
        this.pose('sit');
        await this.sleep(800);
        this.pose('purr');
        this.hooks.sound('purr');
        await this.sleep(3200);
        this.pose('sit');
        await this.sleep(1000);
        return;
      case 'zoomies':
        return this.zoomies();
      case 'mouse':
        return this.chaseMouse();
      case 'pounce':
        return this.pounce();
      case 'perch':
        return this.perch();
      case 'bat':
        return this.batDock();
      case 'sticky':
        return this.bringSticky();
      case 'comic':
        return this.comicSans();
      case 'pester':
        return this.pester();
      case 'tip':
        return this.tip();
      case 'block':
        return this.block();
    }
  }

  private clampY(y: number) {
    const b = this.band();
    return clamp(y, b.top, b.bottom);
  }

  /** Helper Bot: follow the pointer around, offering help. */
  private async pester() {
    const b = this.band();
    const until = Date.now() + rand(8000, 16000);
    while (Date.now() < until) {
      const p = this.pointer;
      if (!p) return;
      const side = this.x < p.x ? -1 : 1;
      const x = clamp(p.x + side * 90, W / 2, b.width - W / 2);
      const y = this.clampY(p.y + 70);
      if (Math.hypot(x - this.x, y - this.y) > 40) {
        this.pose(Math.hypot(x - this.x, y - this.y) > 300 ? 'run' : 'walk');
        this.target = { x, y, speed: Math.hypot(x - this.x, y - this.y) > 300 ? RUN : 140 };
        this.face(x - this.x);
      } else {
        this.target = null;
        this.face(p.x - this.x);
        this.pose('stand');
      }
      await this.sleep(150);
    }
    this.target = null;
    this.pose('bat');
    this.helpSay(oneOf(["OK, I'll let you work. For now.", 'Need anything else?', 'Glad I could help!']));
    await this.sleep(2000);
  }

  /** Helper Bot: march to the middle, wave, share a tip. */
  private async tip() {
    await this.trot();
    this.pose('bat');
    this.helpSay(oneOf(HELPER_LINES));
    await this.sleep(3500);
    this.pose('stand');
    await this.sleep(rand(1500, 3000));
  }

  /** Helper Bot: stand right in the middle of whatever you're looking at. */
  private async block() {
    const o = this.hooks.origin();
    const wins = Array.from(
      document.querySelectorAll<HTMLElement>('[id^="app-window-"]')
    ).filter((w) => w.getBoundingClientRect().width > 200);
    if (!wins.length) return this.tip();
    // the window on top is the one being used
    const win = wins.reduce((a, w) =>
      Number(getComputedStyle(w).zIndex || 0) >= Number(getComputedStyle(a).zIndex || 0) ? w : a
    );
    const r = win.getBoundingClientRect();
    const x = r.left - o.left + r.width / 2 + rand(-60, 60);
    const y = this.clampY(r.top - o.top + r.height / 2 + H / 2);
    // hurries over, so it's there before you've started
    await this.moveTo(x, y, 140);
    this.face(this.pointer ? this.pointer.x - this.x : 1);
    this.helpSay(oneOf([
      "I'm not in your way, am I? Great!",
      "It looks like you're working. I'll watch!",
      "Don't mind me!",
      'What are we looking at?',
    ]));
    this.pose('stand');
    await this.sleep(rand(6000, 12000));
  }

  private async nap(ms?: number) {
    this.pose('sit');
    await this.sleep(800);
    this.pose('loaf');
    await this.sleep(1600);
    this.pose('sleep');
    const calm = petStore.settings.mischief === 'calm';
    await this.sleep(ms ?? rand(calm ? 30000 : 18000, calm ? 75000 : 45000));
    this.pose('stretch');
    await this.sleep(1600);
    this.pose('stand');
    await this.sleep(400);
  }

  private async zoomies() {
    this.say('!!', 700);
    const dashes = Math.round(rand(4, 7));
    for (let i = 0; i < dashes; i++) {
      const p = this.randomSpot();
      await this.moveTo(p.x, p.y, ZOOM);
      // skid, then off again
      this.pose('crouch');
      await this.sleep(rand(120, 260));
      if (Math.random() < 0.3) {
        await this.leap(clamp(this.x + rand(-90, 90), W, this.band().width - W), this.y, 360, 50);
      }
    }
    this.pose('sit');
    await this.sleep(1600);
  }

  private mouseAway() {
    if (this.view.mouse) {
      this.mouse.path = [];
      this.set({ mouse: false });
    }
  }

  /** A toy mouse scurries across the screen; the kitty gives chase. */
  private async chaseMouse() {
    const b = this.band();
    const fromLeft = Math.random() < 0.5;
    const y = rand(b.top + 40, b.bottom);
    const startX = fromLeft ? -30 : b.width + 30;
    const endX = fromLeft ? b.width + 40 : -40;
    const path: { x: number; y: number }[] = [];
    const legs = 4;
    for (let i = 1; i <= legs; i++) {
      const t = i / legs;
      path.push({
        x: startX + (endX - startX) * t,
        y: i === legs ? y : clamp(y + rand(-70, 70), b.top, b.bottom),
      });
    }
    this.mouse = { x: startX, y, facing: fromLeft ? 1 : -1, path, speed: rand(250, 300) };
    this.set({ mouse: true });
    try {
      // spot it
      await this.sleep(600);
      this.face(this.mouse.x - this.x);
      this.pose('crouch');
      await this.sleep(700);
      const until = Date.now() + 9000;
      while (this.mouse.path.length && Date.now() < until) {
        const dx = this.mouse.x - this.x;
        const dy = this.mouse.y - this.y;
        if (Math.hypot(dx, dy) < 26) {
          // caught it
          this.target = null;
          this.set({ mouse: false });
          this.pose('sit');
          this.say(Math.random() < 0.5 ? 'Got it!' : 'Mrrp!', 1800);
          this.hooks.sound('chirp');
          await this.sleep(2000);
          return;
        }
        if (Math.hypot(dx, dy) < 120 && Math.random() < 0.25) {
          await this.leap(this.mouse.x, clamp(this.mouse.y, b.top, b.bottom), 320, 40);
          continue;
        }
        this.pose('run');
        this.target = {
          x: clamp(this.mouse.x, -W, b.width + W),
          y: clamp(this.mouse.y, b.top, b.bottom),
          speed: RUN,
        };
        await this.sleep(120);
      }
      // it got away
      this.target = null;
      this.x = clamp(this.x, W / 2, b.width - W / 2);
      this.pose('sit');
      this.say('…', 1500);
      await this.sleep(1800);
    } finally {
      this.target = null;
      this.mouseAway();
    }
  }

  /** Stalk your pointer, wiggle, pounce. */
  private async pounce() {
    if (!this.pointer) return;
    const b = this.band();
    const at = () => ({
      x: clamp(this.pointer?.x ?? this.x, W / 2, b.width - W / 2),
      y: clamp((this.pointer?.y ?? this.y) + 30, b.top, b.bottom),
    });
    const p = at();
    const side = this.x < p.x ? -1 : 1;
    await this.moveTo(clamp(p.x + side * 150, W / 2, b.width - W / 2), p.y, 'stride');
    this.face(p.x - this.x);
    this.pose('crouch');
    await this.sleep(rand(900, 1600));
    const q = at();
    await this.leap(q.x, q.y, 380, 70);
    this.pose('bat');
    if (Math.random() < 0.4) this.say('Got you!', 1400);
    await this.sleep(700);
  }

  /** Loaf on an app window's title bar until shooed. */
  private async perch() {
    const wins = Array.from(
      document.querySelectorAll<HTMLElement>('[id^="app-window-"]')
    ).filter((w) => {
      const r = w.getBoundingClientRect();
      return r.width > 200 && r.top > H + 10;
    });
    if (!wins.length) return;
    const win = wins[Math.floor(Math.random() * wins.length)];
    const id = win.id;
    const r = win.getBoundingClientRect();
    const offset = rand(60, Math.max(61, r.width - 60));
    const perch = () => {
      const el = document.getElementById(id);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width < 100) return null;
      const o = this.hooks.origin();
      return {
        x: rect.left - o.left + Math.min(offset, rect.width - 50),
        y: rect.top - o.top + 6,
      };
    };
    const start = perch();
    if (!start) return;
    // walk up close, then jump up
    await this.moveTo(start.x - 70 * Math.sign(start.x - this.x || 1), clamp(start.y + 90, this.band().top, this.band().bottom), 'stride');
    this.pose('crouch');
    await this.sleep(450);
    const top = perch();
    if (!top) return;
    await this.leap(top.x, top.y, 460, 50);
    this.pose('sit');
    await this.sleep(900);
    this.pose('loaf');
    this.follow = perch;
    try {
      const long = rand(15000, 40000);
      await this.sleep(long * 0.5);
      this.pose(Math.random() < 0.5 ? 'sleep' : 'loaf');
      await this.sleep(long * 0.5);
    } finally {
      this.follow = null;
    }
    this.pose('stretch');
    await this.sleep(1200);
    const p = this.randomSpot();
    await this.leap(clamp(this.x + 80 * this.view.facing, W, this.band().width - W), clamp(this.y + 120, this.band().top, this.band().bottom), 420, 30);
    await this.moveTo(p.x, p.y);
  }

  /** Bat at an icon in the dock. */
  private async batDock() {
    const o = this.hooks.origin();
    const tiles = Array.from(
      document.querySelectorAll<HTMLElement>('[id^="pinned-"], [id^="unpinned-"]')
    ).filter((t) => {
      const r = t.getBoundingClientRect();
      return r.width > 0 && r.top - o.top > this.hooks.bounds().height - 120;
    });
    if (!tiles.length) return;
    const tile = tiles[Math.floor(Math.random() * tiles.length)];
    const c = tile.getBoundingClientRect();
    const r = { left: c.left - o.left, top: c.top - o.top, width: c.width };
    const fromLeft = this.x < r.left + r.width / 2;
    const facing = fromLeft ? 1 : -1;
    await this.moveTo(r.left + r.width / 2 - 46 * facing, r.top - 2, 'stride');
    this.set({ facing });
    this.pose('sit');
    await this.sleep(500);
    for (let i = 0; i < 2; i++) {
      this.pose('bat');
      tile.classList.remove('pet-batted');
      void tile.offsetWidth;
      tile.classList.add('pet-batted');
      await this.sleep(700);
      this.pose('sit');
      await this.sleep(rand(400, 900));
    }
    tile.classList.remove('pet-batted');
    const p = this.nearbySpot(300);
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
      petStore.addSticky({
        ...note,
        key: `sticky-${Date.now()}`,
        x: clamp(this.x + 30 * this.view.facing - 90, 8, width - 200),
        y: Math.max(8, this.y - H - 60),
      });
    } finally {
      this.set({ carry: null });
    }
    this.pose('sit');
    await this.sleep(400);
    await this.meow('Mrrp!');
  }

  /** Chaotic only. */
  private async comicSans() {
    this.lastComic = Date.now();
    await this.trot();
    this.pose('sit');
    this.comicUntil = Date.now() + COMIC_MS;
    this.hooks.comicSans(true);
    clearTimeout(this.comicTimer);
    this.comicTimer = setTimeout(() => this.comicOff(), COMIC_MS);
    this.hooks.sound('chirp');
    this.say('Comic Sans is my favorite font.', 4500);
    await this.sleep(4500);
    this.pose('purr');
    await this.sleep(2500);
  }

  private comicOff() {
    clearTimeout(this.comicTimer);
    if (this.comicUntil) {
      this.comicUntil = 0;
      this.hooks.comicSans(false);
    }
  }

  // --------------------------------------------------------------
  // the person

  onClick() {
    if (this.comicUntil) {
      this.comicOff();
      this.say('Fine.', 1200);
    }
    if (this.mode === 'visitor') {
      this.say('purr…', 1200);
      this.hooks.sound('purr');
      return;
    }
    if (this.follow) {
      // shooed off the window
      this.interrupt();
      return;
    }
    this.clicked = true;
    this.interrupt();
  }

  /** Something sudden happened near the pet. */
  startle() {
    if (this.mode !== 'home' || this.held || !this.view.visible) return;
    if (Date.now() - this.lastStartle < STARTLE_COOLDOWN) return;
    if (this.follow || this.leapState) return;
    this.lastStartle = Date.now();
    this.startled = true;
    this.interrupt();
  }

  /** Is (x, y) within reach of the pet? */
  near(x: number, y: number, r = 110) {
    return (
      this.view.visible && Math.hypot(x - this.x, y - (this.y - H / 2)) < r
    );
  }

  shoo() {
    if (this.mode === 'visitor') return;
    if (this.helper) {
      // it doesn't stay gone for long
      this.shooUntil = Date.now() + 8 * 1000;
      this.interrupt();
      this.pose('alarmed');
      this.helpSay(oneOf(HELPER_SHOOED));
      return;
    }
    this.shooUntil = Date.now() + 30 * 1000;
    this.interrupt();
    this.pose('alarmed');
    this.hooks.sound('hiss');
    this.say('Hss!', 1000);
  }

  pickUp() {
    this.held = true;
    this.interrupt();
    this.set({ pose: 'held', bubble: null });
    if (this.helper) {
      this.helpSay(oneOf(['Wheee!', 'Where are we going? I can help!', 'Put me down! Actually, keep going.']));
      return;
    }
    this.hooks.sound('meow');
  }

  dragTo(x: number, y: number) {
    this.x = x;
    this.y = y + 64;
  }

  drop() {
    this.held = false;
    const b = this.band();
    const y = clamp(this.y, b.top, b.bottom);
    if (y > this.y + 20) {
      // let go in the air: it lands on its feet
      this.leapState = {
        from: { x: this.x, y: this.y },
        to: { x: this.x, y },
        start: performance.now(),
        ms: 260,
        height: -4,
        done: () => this.pose('stand'),
      };
      this.pose('pounce');
    } else {
      this.y = y;
      this.pose('stand');
    }
  }

  /** Do this next (for testing: window.__realmPet.perform('zoomies')). */
  perform(kind: Activity) {
    if (this.mode !== 'home') return;
    this.requested = kind;
    this.interrupt();
  }

  /** "Call your pet" from the Realm Pet window. */
  come() {
    if (this.mode !== 'home') return;
    this.shooUntil = 0;
    this.clicked = true;
    this.interrupt();
  }
}
