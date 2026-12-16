// How a companion behaves on the desktop. It works in physical screen pixels:
// `pos` is the anchor (the feet when standing, the seat when sitting, the
// grip while held), and the window is placed around it every frame.

import { restingMotion, type Body, type Gesture, type Motion, type Mood, type Point } from "./types";
import type { CompanionSettings, Desktop, Ledge, Screen, Surfaces } from "./desktop";
import type { Effects } from "./fx";

type Support =
  | { kind: "floor"; screen: number; left: number; right: number; top: number }
  | { kind: "ledge"; window: number; left: number; right: number; top: number };

type Mode =
  | "idle" // standing on a support, thinking about what to do next
  | "walk"
  | "sit" // on a ledge, legs over the side
  | "rest" // on the floor, knees up
  | "crouch" // about to jump
  | "air"
  | "land"
  | "held"
  | "nap"
  | "tucked"
  | "hidden";

type Step =
  | { kind: "walk"; x: number; fast?: boolean }
  | { kind: "jump"; to: Point; ledge: Ledge | null }
  | { kind: "tuck"; side: -1 | 1 }
  | { kind: "sit" };

interface Sample {
  t: number;
  x: number;
  y: number;
}

/** Shares of the character's height. */
const WINDOW_WIDTH = 0.95;
const WINDOW_HEIGHT = 2.15;
const ANCHOR_X = 0.55; // of the window width
const ANCHOR_Y = 1.3; // of the character height
const GRAVITY = 6.5; // character heights per second squared
const WALK_SPEED = 0.72;
const STRIDE = 0.95; // distance per walk cycle

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const pick = <T,>(items: [T, number][]): T => {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [item, w] of items) {
    r -= w;
    if (r <= 0) return item;
  }
  return items[items.length - 1][0];
};

export class Brain {
  private settings: CompanionSettings;
  private surfaces: Surfaces = { screens: [], ledges: [] };
  private surfacesAt = -10;
  private refreshing = false;

  private pos: Point = { x: 0, y: 0 };
  private vel: Point = { x: 0, y: 0 };
  private support: Support | null = null;
  private mode: Mode = "idle";
  private modeTime = 0;
  private time = 0;
  private ideaIn = 2;
  private plan: Step[] = [];
  private walkTo = 0;
  private walkFast = false;
  private jumpTarget: { to: Point; ledge: Ledge | null } | null = null;
  private tuckSide: -1 | 1 = 1;
  private beforeHidden: Mode = "idle";
  private maximized = false;

  /** Character height and window layout, physical pixels. */
  private H = 300;
  private scale = 1;
  private win = { x: 0, y: 0, w: 0, h: 0 };
  private placed = { x: NaN, y: NaN };

  private readonly motion: Motion = restingMotion();
  private facing = 0;
  private walkPhase = 0;
  private crouch = 0;
  private swing = 0;
  private swingVel = 0;
  private gestureName: Gesture = "none";
  private gestureAt = 0;
  private gestureUntil = 0;
  private moodName: Mood = "neutral";
  private moodUntil = 0;

  // Pointer.
  private cursor: Point = { x: -1e6, y: -1e6 };
  private cursorVel: Point = { x: 0, y: 0 };
  private samples: Sample[] = [];
  private cursorMovedAt = -100;
  private lastNearAt = -1000;
  private excitement = 0;
  private chaseTime = 0;
  private chaseCooldown = 0;
  private reachCooldown = 0;
  private hopCooldown = 0;
  private grabOffset: Point = { x: 0, y: 0 };
  private pressed: { at: Point; time: number } | null = null;
  private clicks: number[] = [];
  private lastClickAt = -10;
  private rub = 0;
  private rubDir = 0;
  private rubTurns = 0;
  private lastRubAt = -10;
  private patUntil = -10;
  private heartIn = 0;
  private zIn = 0;
  private idleSeconds = 0;
  private bubbleUntil = -10;
  private bubbleText: [string, string | null] | null = null;
  private lastSave = -100;

  constructor(
    private readonly body: Body,
    private readonly desktop: Desktop,
    private readonly fx: Effects,
    settings: CompanionSettings,
    private readonly index: number,
  ) {
    this.settings = settings;
    desktop.on("cursor", (p, buttons) => this.onCursor(p, buttons));
    desktop.on("idle", (s) => this.onIdle(s));
    desktop.on("ledge", (l) => this.onLedge(l));
    desktop.on("fullscreen", (c) => this.onFullscreen(c));
    desktop.on("maximized", (c) => this.onMaximized(c));
    desktop.on("alarm", (a) => this.onAlarm(a.label));
    desktop.on("settings", (s) => {
      this.settings = s;
      this.relayout();
    });
    desktop.on("command", (c) => this.onCommand(c));
  }

  // ---------------------------------------------------------------- set-up

  async start(saved: { screen: number; across: number } | null): Promise<void> {
    await this.refresh(true);
    const screens = this.surfaces.screens;
    const s = screens[saved && saved.screen < screens.length ? saved.screen : 0] ?? fallbackScreen();
    const across = saved ? saved.across : 0.62 + 0.12 * this.index;
    this.relayout(s);
    const floor = this.floorOf(screens.indexOf(s));
    this.pos = { x: clamp(s.work.left + across * (s.work.right - s.work.left), floor.left, floor.right), y: s.work.top };
    // Drop in from the top of the screen.
    this.setSupport(null);
    this.enter("air");
    this.vel = { x: 0, y: 0 };
    this.mood("surprised", 0.6);
  }

  private screenAt(x: number, y?: number): number {
    const screens = this.surfaces.screens;
    let best = 0;
    let bestD = Infinity;
    screens.forEach((s, i) => {
      const dx = x < s.bounds.left ? s.bounds.left - x : x > s.bounds.right ? x - s.bounds.right : 0;
      const dy = y === undefined ? 0 : y < s.bounds.top ? s.bounds.top - y : y > s.bounds.bottom ? y - s.bounds.bottom : 0;
      const d = dx + dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  private relayout(screen?: Screen): void {
    const s = screen ?? this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)] ?? fallbackScreen();
    this.scale = s.scale;
    this.H = Math.round((s.work.bottom - s.work.top) * clamp(this.settings.size, 0.12, 0.85));
    this.win.w = Math.round(this.H * WINDOW_WIDTH);
    this.win.h = Math.round(this.H * WINDOW_HEIGHT);
    const k = 1 / this.scale;
    this.body.layout(
      {
        width: this.win.w * k,
        height: this.win.h * k,
        character: this.H * k,
        anchor: { x: this.win.w * ANCHOR_X * k, y: this.H * ANCHOR_Y * k },
      },
      this.scale,
    );
    this.fx.setScale(this.H * k);
    this.placed = { x: NaN, y: NaN };
  }

  private async refresh(force = false): Promise<void> {
    if (this.refreshing || (!force && this.time - this.surfacesAt < 1.5)) return;
    this.refreshing = true;
    try {
      this.surfaces = await this.desktop.surfaces();
      this.surfacesAt = this.time;
    } catch {
      // Keep the last surfaces.
    } finally {
      this.refreshing = false;
    }
  }

  private floorOf(screen: number): Support & { kind: "floor" } {
    const s = this.surfaces.screens[screen] ?? fallbackScreen();
    const margin = this.H * 0.22;
    return { kind: "floor", screen, left: s.work.left + margin, right: s.work.right - margin, top: s.work.bottom };
  }

  private ledgeSupport(l: Ledge): Support & { kind: "ledge" } {
    const margin = this.H * 0.12;
    return { kind: "ledge", window: l.window, left: l.left + margin, right: l.right - margin, top: l.top };
  }

  private setSupport(s: Support | null): void {
    const was = this.support;
    this.support = s;
    if (s?.kind === "ledge") {
      if (was?.kind !== "ledge" || was.window !== s.window) this.desktop.follow(s.window, s.top);
    } else if (was?.kind === "ledge") {
      this.desktop.follow(null, 0);
    }
  }

  private enter(mode: Mode): void {
    this.mode = mode;
    this.modeTime = 0;
  }

  private gesture(name: Gesture, seconds: number): void {
    if (this.gestureName !== name) this.gestureAt = this.time;
    this.gestureName = name;
    this.gestureUntil = this.time + seconds;
  }

  private mood(name: Mood, seconds: number): void {
    this.moodName = name;
    this.moodUntil = this.time + seconds;
  }

  // ---------------------------------------------------------------- events

  private onCursor(p: Point, buttons = -1): void {
    const now = this.time;
    if (buttons >= 0 && !(buttons & 1)) {
      // The button came up somewhere the window did not see it (it can move
      // out from under a fast drag): end the drag or the press here.
      if (this.mode === "held" && this.modeTime > 0.1) {
        this.pressed = null;
        this.cursor = p;
        this.drop();
        return;
      }
      if (this.pressed && now - this.pressed.time > 0.4) this.pressed = null;
    }
    this.samples.push({ t: now, x: p.x, y: p.y });
    while (this.samples.length > 2 && now - this.samples[0].t > 0.12) this.samples.shift();
    if (p.x !== this.cursor.x || p.y !== this.cursor.y) this.cursorMovedAt = now;
    this.cursor = p;
    if (this.pressed && this.mode !== "held") {
      const d = Math.hypot(p.x - this.pressed.at.x, p.y - this.pressed.at.y);
      if (d > 6 * this.scale) this.pickUp();
    }
  }

  private onIdle(seconds: number): void {
    this.idleSeconds = seconds;
    const napAfter = this.settings.napMinutes * 60;
    if (napAfter > 0 && seconds >= napAfter && this.calm()) this.napNow();
    if (seconds < 2 && this.mode === "nap") this.wake();
  }

  private onLedge(l: Ledge | null): void {
    if (this.support?.kind !== "ledge") return;
    if (!l) {
      // The window closed, minimized or was covered: fall.
      this.setSupport(null);
      if (this.mode !== "held") {
        this.enter("air");
        this.vel = { x: 0, y: 0 };
        this.mood("surprised", 0.8);
      }
      return;
    }
    const dx = l.left + this.H * 0.12 - this.support.left;
    const s = this.ledgeSupport(l);
    this.support = s;
    if (this.mode !== "held" && this.mode !== "air" && this.mode !== "crouch") {
      this.pos.x = clamp(this.pos.x + dx, s.left, s.right);
      this.pos.y = s.top;
    }
  }

  private onFullscreen(covered: boolean): void {
    if (covered && this.mode !== "hidden") {
      this.beforeHidden = this.mode === "held" ? "idle" : this.mode;
      this.enter("hidden");
      this.desktop.show(false);
    } else if (!covered && this.mode === "hidden") {
      this.desktop.show(true);
      this.enter(this.beforeHidden === "air" ? "air" : this.beforeHidden);
      this.placed = { x: NaN, y: NaN };
    }
  }

  private onMaximized(covered: boolean): void {
    this.maximized = covered;
    if (!this.settings.tuckWhenMaximized) return;
    if (covered && this.mode !== "tucked" && this.mode !== "hidden") this.tuckAway();
    else if (!covered && this.mode === "tucked") this.comeBack();
  }

  private onCommand(name: "tuck" | "return" | "nap" | "wake" | "time"): void {
    if (name === "tuck") this.tuckAway();
    else if (name === "return") this.comeBack();
    else if (name === "nap") this.napNow();
    else if (name === "wake") this.wake();
    else this.tellTime();
  }

  private onAlarm(label: string): void {
    if (this.mode === "hidden") return;
    if (this.mode === "tucked") this.comeBack();
    if (this.mode === "nap") this.wake();
    const time = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const short = label.length > 28 ? `${label.slice(0, 27)}…` : label;
    this.say(`⏰ ${time}`, short || null, 60);
    this.gesture("wave", 2.2);
    this.mood("happy", 3);
  }

  // ------------------------------------------------------------- pointer

  /** Whether a screen point is on the character. */
  hits(p: Point): boolean {
    if (this.mode === "hidden") return false;
    const x = (p.x - this.win.x) / this.scale;
    const y = (p.y - this.win.y) / this.scale;
    if (x < 0 || y < 0 || x > this.win.w / this.scale || y > this.win.h / this.scale) return false;
    return this.body.hit({ x, y });
  }

  /** The window's place on screen, for the pointer test. */
  get window(): { x: number; y: number; w: number; h: number } {
    return this.win;
  }

  /** Whether the pointer should stay caught (held, or over the character). */
  get holding(): boolean {
    return this.mode === "held" || this.pressed !== null;
  }

  pointerDown(screen: Point, button: number): void {
    if (button === 2) {
      this.desktop.menu(screen);
      return;
    }
    if (button !== 0) return;
    this.pressed = { at: screen, time: this.time };
    this.onCursor(screen);
  }

  pointerUp(screen: Point): void {
    this.onCursor(screen);
    const pressed = this.pressed;
    this.pressed = null;
    if (this.mode === "held") {
      this.drop();
      return;
    }
    if (pressed && this.time - pressed.time < 0.45) this.click();
  }

  private click(): void {
    if (this.bubbleUntil > this.time) {
      this.say(null, null, 0);
      return;
    }
    const now = this.time;
    if (now - this.lastClickAt < 0.35) {
      // A double click tells the time.
      this.clicks.pop();
      this.tellTime();
      this.lastClickAt = -10;
      return;
    }
    this.lastClickAt = now;
    this.clicks = this.clicks.filter((t) => now - t < 3);
    this.clicks.push(now);
    if (this.mode === "nap") {
      this.wake();
      return;
    }
    if (this.mode === "tucked") {
      this.comeBack();
      return;
    }
    const n = this.clicks.length;
    const head = this.headCss();
    if (n <= 2) {
      this.mood("surprised", 0.7);
      this.fx.bang({ x: head.x + head.r * 0.9, y: head.y - head.r * 1.4 });
      if (this.support && (this.mode === "idle" || this.mode === "walk")) {
        // A little startled hop.
        this.vel = { x: 0, y: -1.5 * this.H };
        this.setSupport(null);
        this.enter("air");
      }
    } else if (n <= 4) {
      this.mood("angry", 2.2);
      this.gesture("none", 0);
      this.facing = this.cursor.x > this.pos.x ? -0.5 : 0.5;
    } else {
      this.mood("angry", 3);
      this.gesture("shy", 2.6);
      this.clicks = [];
      // Then walk away from the pointer.
      if (this.support) {
        const away = this.pos.x + (this.cursor.x > this.pos.x ? -1 : 1) * this.H * 1.4;
        this.plan = [{ kind: "walk", x: clamp(away, this.support.left, this.support.right) }];
        this.ideaIn = 2.6;
      }
    }
  }

  private pickUp(): void {
    if (this.mode === "hidden" || this.mode === "held") return;
    if (this.mode === "nap") this.mood("surprised", 1);
    // The anchor moves from the feet (or seat) up to the grip, where she hangs.
    const lift = this.H * this.body.grip - (this.isSeated() ? this.H * this.body.seat : 0);
    this.pos = { x: this.pos.x, y: this.pos.y - lift };
    this.grabOffset = { x: this.cursor.x - this.pos.x, y: this.cursor.y - this.pos.y };
    this.setSupport(null);
    this.plan = [];
    this.swing = 0;
    this.swingVel = 0;
    this.enter("held");
    this.gesture("none", 0);
    this.mood("surprised", 0.7);
  }

  private drop(): void {
    // Throw with the pointer's recent speed.
    const s = this.samples;
    let vx = 0;
    let vy = 0;
    if (s.length >= 2) {
      const a = s[0];
      const b = s[s.length - 1];
      const dt = Math.max(0.016, b.t - a.t);
      vx = (b.x - a.x) / dt;
      vy = (b.y - a.y) / dt;
    }
    const limit = this.H * 4;
    this.vel = { x: clamp(vx, -limit, limit), y: clamp(vy, -limit, limit) };
    this.pos = { x: this.pos.x, y: this.pos.y + this.H * this.body.grip };
    this.enter("air");
    void this.refresh(true);
  }

  // ------------------------------------------------------------- actions

  private calm(): boolean {
    return this.mode === "idle" || this.mode === "sit" || this.mode === "rest" || this.mode === "walk";
  }

  private isSeated(): boolean {
    return this.mode === "sit" || this.mode === "rest" || (this.mode === "nap" && this.support !== null);
  }

  private napNow(): void {
    if (!this.support || this.mode === "hidden" || this.mode === "held") return;
    this.plan = [];
    this.enter("nap");
    this.gesture("none", 0);
  }

  private wake(): void {
    if (this.mode !== "nap") return;
    this.enter(this.support?.kind === "ledge" ? "sit" : "idle");
    this.ideaIn = 3;
    this.mood("surprised", 0.5);
    this.gesture("stretch", 2.3);
  }

  private tellTime(): void {
    const now = new Date();
    const time = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const day = now.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
    this.say(time, day, 5);
    this.gesture("talk", 2.5);
    this.mood("happy", 2.5);
  }

  private say(text: string | null, detail: string | null, seconds: number): void {
    this.bubbleText = text === null ? null : [text, detail];
    this.bubbleUntil = text === null ? -10 : this.time + seconds;
    const head = this.headCss();
    this.fx.bubble(text, detail, { x: head.x, y: head.y - head.r * 1.5 });
  }

  private tuckAway(): void {
    if (this.mode === "hidden" || this.mode === "held") return;
    const screen = this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)] ?? fallbackScreen();
    const mid = (screen.work.left + screen.work.right) / 2;
    const side: -1 | 1 = this.pos.x < mid ? -1 : 1;
    const floor = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
    this.plan = [];
    if (this.support?.kind === "ledge") {
      // Hop down first.
      const x = clamp(this.pos.x + side * this.H * 0.6, floor.left, floor.right);
      this.plan.push({ kind: "jump", to: { x, y: floor.top }, ledge: null });
    }
    this.plan.push({ kind: "walk", x: side < 0 ? floor.left : floor.right, fast: true }, { kind: "tuck", side });
    if (this.mode === "nap" || this.mode === "sit" || this.mode === "rest") this.enter("idle");
    this.ideaIn = 0;
  }

  private comeBack(): void {
    if (this.mode !== "tucked") return;
    const floor = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
    this.enter("idle");
    this.setSupport(floor);
    this.plan = [{ kind: "walk", x: clamp(this.pos.x - this.tuckSide * this.H * 1.5, floor.left, floor.right) }];
    this.gesture("wave", 1.6);
    this.ideaIn = 0;
  }

  /** Chooses what to do next when nothing else is going on. */
  private think(): void {
    const s = this.support;
    if (!s) return;
    if (this.maximized && this.settings.tuckWhenMaximized) {
      this.tuckAway();
      return;
    }
    this.ideaIn = 4 + Math.random() * 8;
    const room = s.right - s.left;
    const hop = this.settings.hop && this.hopCooldown <= 0 ? this.hopTarget() : null;
    const choice = pick<string>(
      s.kind === "ledge"
        ? [["sit", 4], ["walk", room > this.H ? 2.5 : 0], ["hop", hop ? 2 : 0], ["stay", 1.5], ["stretch", 0.4]]
        : [["walk", 4], ["hop", hop ? 2.4 : 0], ["rest", this.idleSeconds > 60 ? 3 : 0.9], ["stay", 1.4], ["wave", 0.4], ["stretch", 0.4]],
    );
    if (choice === "sit") {
      this.enter("sit");
      this.ideaIn = 18 + Math.random() * 40;
    } else if (choice === "rest") {
      this.enter("rest");
      this.ideaIn = 10 + Math.random() * 18;
    } else if (choice === "walk") {
      const span = Math.min(room, this.H * 3);
      let x = this.pos.x + (Math.random() < 0.5 ? -1 : 1) * (this.H * 0.6 + Math.random() * span * 0.6);
      if (x < s.left || x > s.right) x = this.pos.x - (x - this.pos.x);
      this.plan = [{ kind: "walk", x: clamp(x, s.left, s.right) }];
    } else if (choice === "hop" && hop) {
      this.plan = [{ kind: "walk", x: clamp(hop.takeoff, s.left, s.right) }, { kind: "jump", to: hop.to, ledge: hop.ledge }];
      this.hopCooldown = 20;
    } else if (choice === "wave") {
      this.gesture("wave", 1.8);
    } else if (choice === "stretch") {
      this.gesture("stretch", 2.3);
    }
  }

  /** A ledge (or the floor) within jumping reach, and where to jump from. */
  private hopTarget(): { to: Point; ledge: Ledge | null; takeoff: number } | null {
    const s = this.support;
    if (!s) return null;
    const H = this.H;
    const options: { to: Point; ledge: Ledge | null; takeoff: number; score: number }[] = [];
    for (const l of this.surfaces.ledges) {
      if (s.kind === "ledge" && l.window === s.window) continue;
      const t = this.ledgeSupport(l);
      if (t.right - t.left < H * 0.3) continue;
      const rise = s.top - t.top; // positive: higher than here
      if (rise > H * 1.6 || rise < -H * 4) continue;
      const x = clamp(this.pos.x, t.left, t.right);
      const takeoff = clamp(x, s.left, s.right);
      const gap = Math.abs(x - takeoff);
      if (gap > H * 2.6) continue;
      options.push({ to: { x: x + Math.sign(x - takeoff || 1) * H * 0.25, y: t.top }, ledge: l, takeoff, score: Math.random() + (rise > 0 ? 0.3 : 0) });
    }
    if (s.kind === "ledge") {
      // Down to the floor.
      const floor = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
      const edge = Math.random() < 0.5 ? s.left : s.right;
      const x = clamp(edge + Math.sign(edge - this.pos.x || 1) * H * 0.7, floor.left, floor.right);
      options.push({ to: { x, y: floor.top }, ledge: null, takeoff: edge, score: Math.random() * 0.8 });
    }
    if (!options.length) return null;
    options.sort((a, b) => b.score - a.score);
    const best = options[0];
    if (best.ledge) best.to.x = clamp(best.to.x, this.ledgeSupport(best.ledge).left, this.ledgeSupport(best.ledge).right);
    return best;
  }

  private nextStep(): boolean {
    const step = this.plan.shift();
    if (!step) return false;
    if (step.kind === "walk") {
      this.walkTo = step.x;
      this.walkFast = step.fast ?? false;
      this.enter("walk");
    } else if (step.kind === "jump") {
      this.jumpTarget = { to: step.to, ledge: step.ledge };
      this.enter("crouch");
    } else if (step.kind === "tuck") {
      this.tuckSide = step.side;
      const screen = this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)] ?? fallbackScreen();
      this.pos.x = step.side < 0 ? screen.work.left + this.H * 0.1 : screen.work.right - this.H * 0.1;
      this.pos.y = screen.work.bottom;
      this.enter("tucked");
    } else if (step.kind === "sit") {
      this.enter(this.support?.kind === "ledge" ? "sit" : "rest");
    }
    return true;
  }

  private launch(): void {
    const target = this.jumpTarget;
    if (!target) {
      this.enter("idle");
      return;
    }
    const g = GRAVITY * this.H;
    const apex = Math.min(this.pos.y, target.to.y) - this.H * 0.38;
    const up = Math.sqrt(2 * g * Math.max(1, this.pos.y - apex));
    const t1 = up / g;
    const t2 = Math.sqrt((2 * Math.max(1, target.to.y - apex)) / g);
    this.vel = { x: (target.to.x - this.pos.x) / (t1 + t2), y: -up };
    this.setSupport(null);
    this.enter("air");
  }

  // ------------------------------------------------------------- physics

  private stepAir(dt: number): void {
    const g = GRAVITY * this.H;
    const before = this.pos.y;
    this.vel.y += g * dt;
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    // Screen sides bounce.
    const screens = this.surfaces.screens;
    if (screens.length) {
      const left = Math.min(...screens.map((s) => s.bounds.left)) + this.H * 0.2;
      const right = Math.max(...screens.map((s) => s.bounds.right)) - this.H * 0.2;
      if (this.pos.x < left || this.pos.x > right) {
        this.pos.x = clamp(this.pos.x, left, right);
        this.vel.x *= -0.35;
      }
    }
    if (this.vel.y <= 0) return;
    // Landing: the highest support crossed this frame under her.
    let land: Support | null = null;
    for (const l of this.surfaces.ledges) {
      const s = this.ledgeSupport(l);
      if (this.pos.x < s.left - this.H * 0.1 || this.pos.x > s.right + this.H * 0.1) continue;
      if (s.top >= before - 1 && s.top <= this.pos.y && (!land || s.top < land.top)) land = s;
    }
    const floor = this.floorOf(this.screenAt(this.pos.x, before));
    if (!land && this.pos.y >= floor.top) land = floor;
    if (land) {
      const impact = this.vel.y / this.H;
      this.pos.y = land.top;
      this.pos.x = clamp(this.pos.x, land.left, land.right);
      this.vel = { x: 0, y: 0 };
      this.setSupport(land);
      this.crouch = clamp(impact / 4, 0.15, 0.85);
      if (impact > 3.2) this.mood("surprised", 0.8);
      this.enter("land");
      this.jumpTarget = null;
      this.relayoutIfScreenChanged();
    }
  }

  private relayoutIfScreenChanged(): void {
    const s = this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)];
    if (!s) return;
    const H = Math.round((s.work.bottom - s.work.top) * clamp(this.settings.size, 0.12, 0.85));
    if (H !== this.H || s.scale !== this.scale) this.relayout(s);
  }

  private stepHeld(dt: number): void {
    const H = this.H;
    // The grip eases under the pointer.
    const k = Math.exp(-7 * dt);
    this.grabOffset.x *= k;
    this.grabOffset.y = this.grabOffset.y * k + -0.03 * H * (1 - k);
    const x = this.cursor.x - this.grabOffset.x;
    const y = this.cursor.y - this.grabOffset.y;
    const ax = (x - this.pos.x) / dt - this.vel.x;
    this.vel = { x: (x - this.pos.x) / Math.max(dt, 1e-3), y: (y - this.pos.y) / Math.max(dt, 1e-3) };
    this.pos = { x, y };
    // A pendulum from the grip: feet trail the pointer's acceleration.
    const L = 0.55 * H;
    const g = GRAVITY * H;
    const acc = clamp(ax / Math.max(dt, 1e-3), -60 * H, 60 * H);
    this.swingVel += (-(g / L) * Math.sin(this.swing) - 3.2 * this.swingVel - (acc / L) * Math.cos(this.swing) * 0.02) * dt;
    this.swing = clamp(this.swing + this.swingVel * dt, -1.1, 1.1);
    const shaking = Math.abs(this.swingVel) > 5;
    if (this.modeTime > 0.7 && this.moodUntil < this.time) this.mood(shaking ? "sad" : "relaxed", 0.4);
  }

  // ------------------------------------------------------------- frame

  tick(dt: number): void {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    this.modeTime += dt;
    this.hopCooldown -= dt;
    this.reachCooldown -= dt;
    this.chaseCooldown -= dt;
    if (this.mode === "hidden") return;
    if (this.mode === "air" || this.time - this.surfacesAt > 2.5) void this.refresh();
    this.trackPointer(dt);
    this.step(dt);
    this.interact(dt);
    this.compose(dt);
    this.body.update(dt, this.motion);
    this.placeWindow();
    if (this.bubbleText) {
      const head = this.headCss();
      this.fx.moveBubble({ x: head.x, y: head.y - head.r * 1.5 });
      if (this.time > this.bubbleUntil) this.say(null, null, 0);
    }
    if (this.support && this.time - this.lastSave > 15) this.save();
  }

  private save(): void {
    this.lastSave = this.time;
    const i = this.screenAt(this.pos.x, this.pos.y);
    const s = this.surfaces.screens[i];
    if (!s) return;
    this.desktop.save({ screen: i, across: clamp((this.pos.x - s.work.left) / (s.work.right - s.work.left), 0, 1) });
  }

  private step(dt: number): void {
    const H = this.H;
    switch (this.mode) {
      case "idle":
        this.ideaIn -= dt;
        if (this.ideaIn <= 0 && !this.nextStep()) this.think();
        break;
      case "walk": {
        const s = this.support;
        if (!s) {
          this.enter("air");
          break;
        }
        const target = clamp(this.walkTo, s.left, s.right);
        const dx = target - this.pos.x;
        const speed = (this.walkFast ? 1.25 : WALK_SPEED) * H;
        const stepX = Math.sign(dx) * Math.min(Math.abs(dx), speed * dt);
        this.pos.x += stepX;
        this.walkPhase += (Math.abs(stepX) / (STRIDE * H)) * Math.PI * 2;
        this.facing += (Math.sign(dx) * 1.15 - this.facing) * (1 - Math.exp(-8 * dt));
        if (Math.abs(dx) < 1) {
          this.enter("idle");
          this.ideaIn = this.plan.length ? 0.15 : 2 + Math.random() * 5;
        }
        break;
      }
      case "sit":
      case "rest":
        this.ideaIn -= dt;
        if (this.ideaIn <= 0) {
          this.enter("idle");
          this.ideaIn = 1.5;
        }
        break;
      case "crouch":
        this.crouch = Math.min(0.75, this.crouch + dt * 4);
        if (this.jumpTarget) this.facing += (Math.sign(this.jumpTarget.to.x - this.pos.x) * 0.9 - this.facing) * (1 - Math.exp(-8 * dt));
        if (this.modeTime > 0.24) this.launch();
        break;
      case "air":
        this.stepAir(dt);
        if (Math.abs(this.vel.x) > H * 0.2) this.facing += (Math.sign(this.vel.x) * 0.8 - this.facing) * (1 - Math.exp(-5 * dt));
        break;
      case "land":
        if (this.modeTime > 0.38) {
          this.enter("idle");
          this.ideaIn = this.plan.length ? 0.2 : 1.5 + Math.random() * 3;
        }
        break;
      case "held":
        this.stepHeld(dt);
        break;
      case "nap":
      case "tucked":
        break;
      default:
        break;
    }
    if (this.mode !== "crouch" && this.mode !== "land") this.crouch = Math.max(0, this.crouch - dt * 2.6);
    if (this.mode !== "held") {
      this.swingVel += (-30 * this.swing - 5 * this.swingVel) * dt;
      this.swing += this.swingVel * dt;
    }
    if (this.mode === "idle" || this.mode === "sit" || this.mode === "rest" || this.mode === "nap" || this.mode === "land") {
      // Settle back to facing the viewer.
      this.facing += (0 - this.facing) * (1 - Math.exp(-2.5 * dt));
    }
  }

  private trackPointer(dt: number): void {
    const s = this.samples;
    if (s.length >= 2) {
      const a = s[0];
      const b = s[s.length - 1];
      const span = Math.max(0.016, b.t - a.t);
      this.cursorVel = { x: (b.x - a.x) / span, y: (b.y - a.y) / span };
    }
    if (this.time - this.cursorMovedAt > 0.15) {
      this.cursorVel.x *= Math.exp(-10 * dt);
      this.cursorVel.y *= Math.exp(-10 * dt);
    }
  }

  private headCss(): { x: number; y: number; r: number } {
    return this.body.head();
  }

  private headScreen(): { x: number; y: number; r: number } {
    const h = this.body.head();
    return { x: this.win.x + h.x * this.scale, y: this.win.y + h.y * this.scale, r: h.r * this.scale };
  }

  private interact(dt: number): void {
    const H = this.H;
    const c = this.cursor;
    const head = this.headScreen();
    const dx = c.x - this.pos.x;
    const nearBody = Math.abs(dx) < H * 2.2 && c.y > head.y - H * 0.8 && c.y < this.pos.y + H * 0.4;
    if (nearBody) {
      if (this.time - this.lastNearAt > 90 && this.calm() && this.gestureName === "none") this.gesture("wave", 1.8);
      this.lastNearAt = this.time;
    }

    // Head pats: rubbing back and forth over the head.
    const overHead = Math.hypot(c.x - head.x, c.y - head.y) < head.r * 1.5;
    const moving = this.time - this.cursorMovedAt < 0.05;
    if (overHead && moving && this.mode !== "held" && this.mode !== "air") {
      const step = this.cursorVel.x * dt;
      this.rub += Math.abs(step) + Math.abs(this.cursorVel.y * dt) * 0.5;
      const dir = Math.sign(this.cursorVel.x);
      if (dir !== 0 && dir !== this.rubDir && Math.abs(this.cursorVel.x) > H * 0.2) {
        this.rubTurns += 1;
        this.rubDir = dir;
      }
      this.lastRubAt = this.time;
    }
    if (this.time - this.lastRubAt > 0.6) {
      this.rub *= Math.exp(-3 * dt);
      this.rubTurns = Math.max(0, this.rubTurns - dt * 2);
    }
    if (this.rub > H * 0.45 && this.rubTurns >= 2 && this.time - this.lastRubAt < 0.3) {
      if (this.patUntil < this.time) this.chaseTime = 0;
      this.patUntil = this.time + 1.1;
    }
    const patting = this.patUntil > this.time;
    if (patting) {
      this.gesture("pat", 0.4);
      this.mood("happy", 1.6);
      this.heartIn -= dt;
      if (this.heartIn <= 0) {
        const h = this.headCss();
        this.fx.heart({ x: h.x, y: h.y - h.r * 1.2 });
        this.heartIn = 0.32;
      }
    }

    // Playing: a fast pointer near her makes her chase it along her support.
    const speed = Math.hypot(this.cursorVel.x, this.cursorVel.y);
    const seated = this.mode === "sit" || this.mode === "rest";
    const canPlay =
      this.settings.play && this.support && (this.mode === "idle" || this.mode === "walk" || seated) && !patting;
    if (canPlay && nearBody && speed > H * 1.4) this.excitement = Math.min(1.5, this.excitement + (speed / (H * 3)) * dt * 2);
    else this.excitement = Math.max(0, this.excitement - dt * 0.35);
    if (canPlay && seated && this.excitement > 0.45 && this.chaseCooldown <= 0) {
      // Something to play with: get up first.
      this.enter("idle");
      this.ideaIn = 3;
      this.mood("happy", 1);
    }
    if (canPlay && this.chaseCooldown <= 0 && this.excitement > 0.6 && this.support) {
      const s = this.support;
      this.plan = [];
      this.walkTo = clamp(c.x, s.left, s.right);
      this.walkFast = true;
      if (this.mode !== "walk" && Math.abs(this.walkTo - this.pos.x) > H * 0.25) this.enter("walk");
      this.chaseTime += dt;
      if (Math.abs(dx) < H * 0.5) this.gesture("reach", 0.5);
      // Jump at a pointer just above her head.
      if (Math.abs(dx) < H * 0.45 && c.y < head.y - head.r && c.y > head.y - H * 0.9 && this.mode !== "walk" && this.hopCooldown < 18) {
        this.vel = { x: dx * 1.5, y: -2.5 * H };
        this.setSupport(null);
        this.enter("air");
        this.hopCooldown = 19;
      }
      if (this.chaseTime > 7) {
        // Tired: sit down for a while.
        this.excitement = 0;
        this.chaseTime = 0;
        this.chaseCooldown = 25;
        this.plan = [];
        this.enter(s.kind === "ledge" ? "sit" : "rest");
        this.ideaIn = 8 + Math.random() * 6;
        this.mood("happy", 2);
      }
    } else if (this.excitement < 0.2) {
      this.chaseTime = Math.max(0, this.chaseTime - dt);
    }

    // Curious: a still pointer within reach gets reached for.
    const still = speed < H * 0.15 && this.time - this.cursorMovedAt > 0.6;
    const reachable = Math.abs(dx) < H * 0.9 && c.y > head.y && c.y < this.pos.y - H * 0.2;
    if (still && reachable && !overHead && this.reachCooldown <= 0 && this.gestureName === "none" && (this.mode === "idle" || this.mode === "sit")) {
      if (!this.hits(c)) {
        this.gesture("reach", 1.8);
        this.reachCooldown = 9;
      }
    }

    // Napping: Zs drifting up.
    if (this.mode === "nap") {
      this.zIn -= dt;
      if (this.zIn <= 0) {
        const h = this.headCss();
        this.fx.z({ x: h.x + h.r * 0.6, y: h.y - h.r });
        this.zIn = 1.4;
      }
    }
  }

  private compose(dt: number): void {
    const m = this.motion;
    m.time = this.time;
    const seated = this.support?.kind === "ledge" ? "sit" : "floorSit";
    switch (this.mode) {
      case "walk":
        m.base = "walk";
        break;
      case "sit":
        m.base = "sit";
        break;
      case "rest":
        m.base = "floorSit";
        break;
      case "nap":
        m.base = seated;
        break;
      case "air":
        m.base = "air";
        break;
      case "held":
        m.base = "dangle";
        break;
      case "tucked":
        m.base = "peek";
        break;
      default:
        m.base = "stand";
        break;
    }
    m.walkPhase = this.walkPhase;
    m.airLift = clamp(this.vel.y / (2.2 * this.H), -1, 1);
    m.crouch = this.crouch;
    m.swing = this.swing;
    m.facing = this.mode === "tucked" ? -this.tuckSide * 0.7 : this.facing;
    if (this.time > this.gestureUntil) this.gestureName = "none";
    m.gesture = this.gestureName;
    m.gestureTime = this.time - this.gestureAt;
    if (this.time > this.moodUntil) this.moodName = this.mode === "nap" ? "sleepy" : "neutral";
    m.mood = this.moodName;
    m.eyesClosed = this.mode === "nap" && this.moodName !== "surprised";
    // Look at the pointer when it is near, otherwise ahead.
    const c = this.cursor;
    const near = Math.abs(c.x - this.pos.x) < this.H * 3.2 && Math.abs(c.y - this.pos.y) < this.H * 2.6;
    m.look =
      near && this.mode !== "nap"
        ? { x: (c.x - this.win.x) / this.scale, y: (c.y - this.win.y) / this.scale }
        : null;
    void dt;
  }

  private placeWindow(): void {
    const x = Math.round(this.pos.x - this.win.w * ANCHOR_X);
    const y = Math.round(this.pos.y - this.H * ANCHOR_Y);
    if (x === this.placed.x && y === this.placed.y) return;
    if (!Number.isNaN(this.placed.x)) this.body.carry((x - this.placed.x) / this.scale, (y - this.placed.y) / this.scale);
    this.placed = { x, y };
    this.win.x = x;
    this.win.y = y;
    this.desktop.place(x, y, this.win.w, this.win.h);
  }

  /** Starts an action now, if she is free to (the menu and the harness use it). */
  suggest(action: "sit" | "rest" | "walk" | "hop" | "stand"): void {
    const s = this.support;
    if (!s || !this.calm()) return;
    this.plan = [];
    if (action === "stand") {
      this.enter("idle");
      this.ideaIn = 4;
    } else if (action === "sit") {
      this.enter(s.kind === "ledge" ? "sit" : "rest");
      this.ideaIn = 30;
    } else if (action === "rest") {
      this.enter("rest");
      this.ideaIn = 20;
    } else if (action === "walk") {
      const x = this.pos.x + (this.pos.x - s.left > s.right - this.pos.x ? -1 : 1) * this.H * 1.2;
      this.plan = [{ kind: "walk", x: clamp(x, s.left, s.right) }];
      this.enter("idle");
      this.ideaIn = 0;
    } else {
      const hop = this.hopTarget();
      if (!hop) return;
      this.plan = [{ kind: "walk", x: clamp(hop.takeoff, s.left, s.right) }, { kind: "jump", to: hop.to, ledge: hop.ledge }];
      this.enter("idle");
      this.ideaIn = 0;
      this.hopCooldown = 20;
    }
  }

  /** Whether anything moves enough to need the full frame rate. */
  get busy(): boolean {
    return this.mode !== "idle" && this.mode !== "sit" && this.mode !== "rest" && this.mode !== "nap" && this.mode !== "tucked";
  }

  get hidden(): boolean {
    return this.mode === "hidden";
  }
}

function fallbackScreen(): Screen {
  const w = window.screen.width * devicePixelRatio;
  const h = window.screen.height * devicePixelRatio;
  return { bounds: { left: 0, top: 0, right: w, bottom: h }, work: { left: 0, top: 0, right: w, bottom: h }, scale: devicePixelRatio };
}
