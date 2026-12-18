// A fake desktop for driving the behavior engine headless: screens, windows
// with ledges, a body with fixed geometry and effects that only count. Time
// moves in fixed 30 Hz ticks; `surfaces()` is async, so pending calls are let
// through between ticks like the real bridge.

import { Brain, type ChatterLike, type LifeLike } from "../../src/brain";
import type { LifeInput, LifeIntent } from "../../src/life";
import type { LifeEvent } from "../../src/chatter";
import type { Effects } from "../../src/fx";
import {
  DEFAULT_SETTINGS,
  type CompanionSettings,
  type Context,
  type Desktop,
  type DesktopEvents,
  type Ledge,
  type Peer,
  type PeerStatus,
  type Rect,
  type SavedPlace,
  type Screen,
  type SocialMessage,
  type Surfaces,
  type Typing,
} from "../../src/desktop";
import type { ChatterInput, Remark } from "../../src/chatter";
import { gameLine, chatScript, reactLine } from "../../src/chatter";
import * as social from "../../src/social";
import { heldItem } from "../../src/mealdraw";
import { DANCES, DANCE_BPM, DANCE_PHRASE_BEATS, RPS_REVEAL, type Body, type Frame, type Motion, type Point } from "../../src/types";

export { Brain, DEFAULT_SETTINGS, social, gameLine, chatScript, reactLine, heldItem, DANCES, DANCE_BPM, DANCE_PHRASE_BEATS, RPS_REVEAL };

// ------------------------------------------------------------------ random

/** Repeatable Math.random, so a failing run can be replayed by its seed. */
export function seedRandom(seed: number): void {
  let s = seed % 2147483647 || 7;
  Math.random = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

// ------------------------------------------------------------------ globals

const g = globalThis as unknown as { window?: unknown; devicePixelRatio?: number };
g.window ??= { screen: { width: 1920, height: 1080 } };
g.devicePixelRatio ??= 1;

// ------------------------------------------------------------------ body

export class FakeBody implements Body {
  constructor(readonly kind: "vrm" | "cat" = "cat") {}
  readonly grip = 0.72;
  readonly seat = 0.05;
  readonly element = {} as HTMLElement;
  frame: Frame = { width: 100, height: 200, character: 100, anchor: { x: 55, y: 130 } };
  ratio = 1;
  layouts = 0;
  carried = { x: 0, y: 0 };
  motion: Motion | null = null;
  updates = 0;
  private readonly headPoint = { x: 0, y: 0, r: 0 };

  layout(frame: Frame, pixelRatio: number): void {
    this.frame = { ...frame, anchor: { ...frame.anchor } };
    this.ratio = pixelRatio;
    this.layouts += 1;
  }
  carry(dx: number, dy: number): void {
    this.carried.x += dx;
    this.carried.y += dy;
  }
  update(_dt: number, motion: Motion): void {
    this.motion = { ...motion, look: motion.look && { ...motion.look } };
    this.updates += 1;
  }
  /** Top and bottom of the drawn character in window CSS pixels, by pose. */
  extent(): { top: number; bottom: number } {
    const { anchor, character: c } = this.frame;
    switch (this.motion?.base) {
      case "dangle":
        return { top: anchor.y - (1 - this.grip) * c, bottom: anchor.y + this.grip * c };
      case "sit":
        return { top: anchor.y - 0.55 * c, bottom: anchor.y + 0.4 * c };
      case "floorSit":
        return { top: anchor.y - 0.62 * c, bottom: anchor.y };
      default:
        return { top: anchor.y - c, bottom: anchor.y };
    }
  }
  hit(p: Point): boolean {
    const { top, bottom } = this.extent();
    const cx = this.frame.anchor.x;
    const cy = (top + bottom) / 2;
    const rx = this.frame.character * 0.2;
    const ry = (bottom - top) / 2;
    return ((p.x - cx) / rx) ** 2 + ((p.y - cy) / ry) ** 2 <= 1;
  }
  head(): { x: number; y: number; r: number } {
    const r = this.frame.character * 0.09;
    this.headPoint.x = this.frame.anchor.x;
    this.headPoint.y = this.extent().top + r;
    this.headPoint.r = r;
    return this.headPoint;
  }
  dispose(): void {}
}

// ------------------------------------------------------------------ effects

export type BubbleStyle = "plain" | "cute" | "chat";

export class FakeFx {
  hearts = 0;
  zs = 0;
  bangs = 0;
  wonders = 0;
  notes = 0;
  bubbles = 0;
  bubble_: { text: string; detail: string | null; cute: boolean; style: BubbleStyle } | null = null;
  /** Every little phrase she said (cute bubbles), in order. */
  phrases: string[] = [];
  /** Every bubble shown, in order, with its style and when (the brain's clock is read by the world). */
  lines: { text: string; detail: string | null; style: BubbleStyle; at: number }[] = [];
  /** Where the bubble points, window CSS pixels. */
  at: Point = { x: 0, y: 0 };
  /** Read by `lines` for the time a bubble showed. */
  clock: () => number = () => 0;
  scale = 0;
  setScale(character: number): void {
    this.scale = character;
  }
  heart(): void {
    this.hearts += 1;
  }
  z(): void {
    this.zs += 1;
  }
  bang(): void {
    this.bangs += 1;
  }
  wonder(): void {
    this.wonders += 1;
  }
  note(): void {
    this.notes += 1;
  }
  bubble(text: string | null, detail: string | null, at?: Point, cute: boolean | "chat" = false): void {
    if (text === null) {
      this.bubble_ = null;
      return;
    }
    if (!this.bubble_) this.bubbles += 1;
    const style: BubbleStyle = cute === "chat" ? "chat" : cute ? "cute" : "plain";
    if (style === "cute") this.phrases.push(text);
    this.lines.push({ text, detail, style, at: this.clock() });
    this.bubble_ = { text, detail, cute: cute === true, style };
    if (at) this.at = { ...at };
  }
  /** A rough size: about 7.5 CSS pixels a character, wrapping at 260 (like the real bubble's two or three lines). */
  bubbleSize(): { width: number; height: number } | null {
    const b = this.bubble_;
    if (!b) return null;
    const chars = Math.max(b.text.length, (b.detail ?? "").length * 0.8);
    const lines = Math.min(3, Math.ceil((chars * 7.5) / 260));
    return { width: Math.min(260, chars * 7.5) + 24, height: lines * 19 + (b.detail ? 15 : 0) + 16 };
  }
  /** The sides the bubble keeps within (her screen's, window CSS pixels), as last given. */
  within: { left: number; right: number } | null = null;
  moveBubble(at?: Point, within?: { left: number; right: number }): void {
    if (at) this.at = { ...at };
    this.within = within ? { ...within } : null;
  }
}

/** A stand-in for her chatter: records what it is asked and says what a test queues. */
export class FakeChatter implements ChatterLike {
  inputs: ChatterInput[] = [];
  asked: ChatterInput[] = [];
  spokeAt: number[] = [];
  /** Said at the next `next()` call that may speak (canSpeak), then cleared. */
  queued: Remark | null = null;
  /** Said at once whatever the input (ignores canSpeak), then cleared. */
  forced: Remark | null = null;
  reply: Remark = { text: "Did you know? Otters hold hands while they sleep.", detail: null, seconds: 5, gesture: "talk", mood: "happy", topic: "fact" };
  next(input: ChatterInput): Remark | null {
    this.inputs.push({ ...input, settings: { ...input.settings }, wall: new Date(input.wall) });
    if (this.inputs.length > 4000) this.inputs.splice(0, 2000);
    if (this.forced) {
      const r = this.forced;
      this.forced = null;
      return r;
    }
    if (this.queued && input.canSpeak && !input.typing) {
      const r = this.queued;
      this.queued = null;
      return r;
    }
    return null;
  }
  now(input: ChatterInput): Remark {
    this.asked.push({ ...input });
    return this.reply;
  }
  spoke(now: number): void {
    this.spokeAt.push(now);
  }
  get last(): ChatterInput | undefined {
    return this.inputs[this.inputs.length - 1];
  }
}

/** A stand-in for her Life: records what the brain tells it and asks for what a test queues. */
export class FakeLife implements LifeLike {
  inputs: LifeInput[] = [];
  dids: { kind: string; now: number; partner?: number; game?: string }[] = [];
  saws: { event: LifeEvent; about: number; now: number }[] = [];
  /** Asked for at the next `next()` call, then cleared. */
  queued: LifeIntent = null;
  next(input: LifeInput): LifeIntent {
    this.inputs.push({ ...input, self: { ...input.self }, peers: input.peers.map((p) => ({ ...p })) });
    if (this.inputs.length > 4000) this.inputs.splice(0, 2000);
    const q = this.queued;
    this.queued = null;
    return q;
  }
  did(kind: "game" | "chat" | "visit" | "react", now: number, partner?: number, game?: string): void {
    this.dids.push({ kind, now, partner, game });
  }
  saw(event: LifeEvent, about: number, now: number): void {
    this.saws.push({ event, about, now });
  }
  get last(): LifeInput | undefined {
    return this.inputs[this.inputs.length - 1];
  }
}

/** Never says anything on its own: the default in the tests that are not about talking. */
export class QuietChatter implements ChatterLike {
  next(): Remark | null {
    return null;
  }
  now(): Remark {
    return { text: "…", detail: null, seconds: 3, gesture: "none", mood: "neutral", topic: "fact" };
  }
  spoke(): void {}
}

// ------------------------------------------------------------------ desktop

export interface FakeWindow {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  minimized?: boolean;
}

type Handlers = { [K in keyof DesktopEvents]?: DesktopEvents[K][] };

export class FakeDesktop implements Desktop {
  screens: Screen[];
  /** Front first. */
  windows: FakeWindow[];
  private readonly handlers: Handlers = {};
  following: number | null = null;
  followAt = 0;
  follows: (number | null)[] = [];
  places: [number, number, number, number][] = [];
  shows: boolean[] = [];
  saves: SavedPlace[] = [];
  menus: Point[] = [];
  catching = false;
  surfaceCalls = 0;
  pending = 0;
  /** When set, surfaces() fails (the bridge can drop a call). */
  failSurfaces = false;
  /** Like the bridge: the latest state events, handed to a handler as soon as it is added. */
  latest: Partial<{ [K in keyof DesktopEvents]: Parameters<DesktopEvents[K]> }> = {};

  constructor(screens: Screen[], windows: FakeWindow[] = []) {
    this.screens = screens;
    this.windows = windows;
  }

  /** The visible pieces of each window's top edge, like the mate process reports them. */
  ledges(): Ledge[] {
    const out: Ledge[] = [];
    const shown = this.windows.filter((w) => !w.minimized);
    shown.forEach((win, i) => {
      let pieces: [number, number][] = [[win.x, win.x + win.w]];
      for (const above of shown.slice(0, i)) {
        if (above.y > win.y || above.y + above.h <= win.y) continue;
        const a = above.x;
        const b = above.x + above.w;
        pieces = pieces.flatMap(([l, r]): [number, number][] =>
          b <= l || a >= r
            ? [[l, r]]
            : ([
                [l, Math.min(r, a)],
                [Math.max(l, b), r],
              ] as [number, number][]).filter(([x, y]) => y - x > 0),
        );
      }
      for (const [left, right] of pieces) if (right - left >= 40) out.push({ window: win.id, left, right, top: win.y });
    });
    return out;
  }

  /** A window's whole top edge, as the mate process reports a followed window (null when gone). */
  edge(id: number): Ledge | null {
    const w = this.windows.find((x) => x.id === id);
    if (!w || w.minimized || w.w < 80) return null;
    return { window: id, left: w.x, right: w.x + w.w, top: w.y };
  }

  surfaces(): Promise<Surfaces> {
    this.surfaceCalls += 1;
    this.pending += 1;
    const snapshot: Surfaces = {
      screens: this.screens.map((s) => ({ bounds: { ...s.bounds }, work: { ...s.work }, scale: s.scale })),
      ledges: this.ledges(),
    };
    const fail = this.failSurfaces;
    return Promise.resolve().then(() => {
      this.pending -= 1;
      if (fail) throw new Error("bridge dropped the call");
      return snapshot;
    });
  }
  place(x: number, y: number, width: number, height: number): void {
    this.places.push([x, y, width, height]);
  }
  show(visible: boolean): void {
    this.shows.push(visible);
  }
  catchPointer(on: boolean): void {
    this.catching = on;
  }
  follow(window: number | null, at: number): void {
    this.following = window;
    this.followAt = at;
    this.follows.push(window);
    // Like the mate process, the first look reports only news: a window that is
    // already gone (closed or minimized since the last surfaces) or whose top
    // is not where the companion thinks.
    if (window !== null) {
      queueMicrotask(() => {
        if (this.following !== window) return;
        const edge = this.edge(window);
        if (!edge || edge.top !== at) this.emit("ledge", edge);
      });
    }
  }
  menu(at: Point): void {
    this.menus.push(at);
  }
  save(place: SavedPlace): void {
    this.saves.push(place);
  }
  /** Every status sent, with the brain time it was sent at (`clock` reads it). */
  statuses: (PeerStatus & { t: number })[] = [];
  /** Messages sent, waiting for the group to deliver them. */
  outbox: { to: number; message: SocialMessage }[] = [];
  /** Every message sent, in order. */
  sentMessages: { to: number; message: SocialMessage }[] = [];
  clock: () => number = () => 0;
  status(status: PeerStatus): void {
    this.statuses.push({ ...status, t: this.clock() });
    if (this.statuses.length > 20000) this.statuses.splice(0, 10000);
  }
  social(to: number, message: SocialMessage): void {
    this.outbox.push({ to, message });
    this.sentMessages.push({ to, message });
  }
  /** When she last asked to be drawn in front (clock seconds), -1 never. */
  raisedAt = -1;
  raise(): void {
    this.raisedAt = this.clock();
  }
  get lastStatus(): (PeerStatus & { t: number }) | undefined {
    return this.statuses[this.statuses.length - 1];
  }
  on<K extends keyof DesktopEvents>(event: K, handler: DesktopEvents[K]): void {
    ((this.handlers[event] ??= []) as DesktopEvents[K][]).push(handler);
    const state = this.latest[event];
    if (state) (handler as (...a: Parameters<DesktopEvents[K]>) => void)(...(state as Parameters<DesktopEvents[K]>));
  }
  emit<K extends keyof DesktopEvents>(event: K, ...args: Parameters<DesktopEvents[K]>): void {
    for (const h of this.handlers[event] ?? []) (h as (...a: Parameters<DesktopEvents[K]>) => void)(...args);
  }
  get lastPlace(): [number, number, number, number] | undefined {
    return this.places[this.places.length - 1];
  }
}

// ------------------------------------------------------------------ screens

export function screen(left: number, top: number, width: number, height: number, scale = 1, work?: Partial<Rect>): Screen {
  const bounds = { left, top, right: left + width, bottom: top + height };
  // Muelle's menu bar on top and the Dock's reserved space at the bottom, in physical pixels.
  const w = { left, top: top + Math.round(28 * scale), right: left + width, bottom: top + height - Math.round(48 * scale), ...work };
  return { bounds, work: w, scale };
}

// ------------------------------------------------------------------ world

/** Internal state the tests peek at (TypeScript privates are plain properties at run time). */
interface BrainInside {
  pos: Point;
  vel: Point;
  mode: string;
  support: { kind: "floor" | "ledge"; left: number; right: number; top: number; window?: number; screen?: number } | null;
  H: number;
  scale: number;
  plan: unknown[];
  sampleCount: number;
  cursorVel: Point;
  walkFast: boolean;
  clicks: unknown[];
  surfaces: Surfaces;
  swing: number;
  excitement: number;
  chaseTime: number;
  chaseCooldown: number;
  time: number;
  /** The window she is on her way to look at, or -1. */
  inspecting: number;
  ideaIn: number;
  tuckReason: string;
  /** 0.1.60: games, dances, typing. */
  social: { session: (social.Session & { meet: social.Meet }) | null };
  danceName: string | null;
  danceWith: number;
  watchFrom: number;
  peers: Peer[];
  typingOn: boolean;
  /** 0.1.61: life together. */
  visitWith: number;
  visitThere: boolean;
  visitUntil: number;
  pendingPlay: number;
  turnUntil: number;
  lookPeer: boolean;
  available(): boolean;
  bubbleKind: string | null;
  pad: { l: number; t: number; r: number };
  faceTarget: number;
}

export interface WorldOptions {
  screens: Screen[];
  windows?: FakeWindow[];
  settings?: Partial<CompanionSettings>;
  index?: number;
  seed?: number;
  /** The body's kind (her phrases differ): a cat unless asked. */
  kind?: "vrm" | "cat";
  /** State events the bridge already holds when the brain starts listening. */
  replay?: Partial<{ [K in keyof DesktopEvents]: Parameters<DesktopEvents[K]> }>;
  /** Her name (her chats). */
  name?: string;
  /** Her chatter: a quiet one unless a test brings its own, or "real" for the app's. */
  chatter?: ChatterLike | "real";
  /** The wall clock in ms; a world keeps its own (moving with its frames) unless given one. */
  clock?: () => number;
  /** Seeds the brain's own random stream (0.1.60 behaviors). */
  brainSeed?: number;
  /** Her life with the others: the app's unless a test brings its own (0.1.61). */
  life?: LifeLike;
  /** Her `companion_id`, for her personality in `settings.personalities` (0.1.62); none: sweet. */
  id?: string;
}

/** Where the wall clock starts in the tests (any fixed time will do). */
export const EPOCH = 1_765_000_000_000;

const DT = 1 / 30;

export class World {
  readonly desktop: FakeDesktop;
  readonly body: FakeBody;
  readonly fx = new FakeFx();
  readonly brain: Brain;
  readonly settings: CompanionSettings;
  cursorAt: Point = { x: -5000, y: -5000 };
  buttons = 0;
  /** Problems seen by `check()` on any tick. */
  problems: string[] = [];
  ticks = 0;

  /** The wall clock (ms) when the world keeps its own. */
  clockMs = EPOCH;
  private readonly ownClock: boolean;
  readonly index: number;
  readonly kind: "vrm" | "cat";
  readonly name: string;
  /** Her `companion_id`, told to the others in `peers` (0.1.62). */
  readonly id: string | undefined;

  constructor(opts: WorldOptions) {
    seedRandom(opts.seed ?? 7);
    this.body = new FakeBody(opts.kind);
    this.kind = this.body.kind;
    this.index = opts.index ?? 0;
    this.name = opts.name ?? (this.kind === "cat" ? "Kuro" : `Mate${this.index}`);
    this.id = opts.id;
    this.desktop = new FakeDesktop(opts.screens, opts.windows ?? []);
    this.desktop.latest = { ...opts.replay };
    this.settings = { ...DEFAULT_SETTINGS, ...opts.settings };
    this.ownClock = !opts.clock;
    const clock = opts.clock ?? (() => this.clockMs);
    const chatter = opts.chatter === "real" ? undefined : (opts.chatter ?? new QuietChatter());
    this.brain = new Brain(this.body, this.desktop, this.fx as unknown as Effects, { ...this.settings }, this.index, {
      name: this.name,
      clock,
      chatter,
      seed: opts.brainSeed ?? 1000 + 17 * this.index + (opts.seed ?? 7),
      life: opts.life,
      id: opts.id,
    });
    this.desktop.clock = () => this.in.time;
    this.fx.clock = () => this.in.time;
    this.seenScreens = this.desktop.screens;
    this.goodScreens();
  }

  get in(): BrainInside {
    return this.brain as unknown as BrainInside;
  }
  get pos(): Point {
    return this.in.pos;
  }
  get mode(): string {
    return this.in.mode;
  }
  get H(): number {
    return this.in.H;
  }
  get motion(): Motion {
    if (!this.body.motion) throw new Error("no frame drawn yet");
    return this.body.motion;
  }
  get support(): BrainInside["support"] {
    return this.in.support;
  }

  async start(saved: SavedPlace | null = null): Promise<void> {
    await this.brain.start(saved);
  }

  async flush(): Promise<void> {
    // Let a pending surfaces() call resolve (a few microtask turns).
    for (let i = 0; i < 6 && this.desktop.pending > 0; i++) await Promise.resolve();
    if (this.desktop.pending > 0) await new Promise((r) => setTimeout(r, 0));
  }

  /** One 30 Hz frame. */
  async tick(dt = DT): Promise<void> {
    if (this.ownClock) this.clockMs += dt * 1000;
    this.brain.tick(dt);
    this.ticks += 1;
    this.check();
    await this.flush();
  }

  /** The user starts, moves or stops typing (the mate process's `typing` event). */
  typing(zone: Rect | null, active = zone !== null): void {
    const t: Typing = { active, zone: zone && { ...zone } };
    this.desktop.emit("typing", t);
  }

  /** The app in front, the weather or the battery changed. */
  context(c: Context): void {
    this.desktop.emit("context", c);
  }

  /** Her body's box on screen (page coordinates of the body count from here). */
  get box(): { x: number; y: number; w: number; h: number } {
    return this.brain.window;
  }

  /** Runs for a while; `each` runs before every frame with the elapsed seconds. */
  async run(seconds: number, each?: (t: number) => void | boolean, dt = DT): Promise<number> {
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) {
      if (each && each(i * dt) === true) return i * dt;
      await this.tick(dt);
    }
    return n * dt;
  }

  /** Runs until a condition holds (checked after each frame), or fails after `limit` seconds. */
  async until(cond: () => boolean, limit: number, what = "condition", each?: (t: number) => void): Promise<number> {
    const n = Math.round(limit / DT);
    for (let i = 0; i < n; i++) {
      each?.(i * DT);
      await this.tick();
      if (cond()) return (i + 1) * DT;
    }
    throw new Error(`timed out after ${limit}s waiting for ${what} (mode ${this.mode}, pos ${fmt(this.pos)})`);
  }

  async settle(limit = 6): Promise<void> {
    await this.until(() => this.support !== null && ["idle", "walk", "sit", "rest"].includes(this.mode), limit, "standing");
  }

  /** Lets her stand still (sitting or resting) so nothing she decides moves her for a while. */
  async calmDown(): Promise<void> {
    await this.settle(10);
    this.brain.suggest("sit");
    await this.run(0.5);
  }

  /**
   * Picks her up by the chest, carries her so her feet end `below` character
   * heights under `top` at `x` (negative: above it), holds still and lets go.
   */
  async carryTo(x: number, top: number, below: number, opts: { release?: "up" | "feed"; hold?: number } = {}): Promise<void> {
    const c = this.chest();
    this.cursor(c.x, c.y, 0);
    await this.tick();
    this.down(c.x, c.y);
    await this.tick();
    // A few steps to get her into the air and over the place.
    const from = { ...this.cursorAt };
    for (let i = 1; i <= 12; i++) {
      const u = i / 12;
      this.cursor(from.x + (x - from.x) * u, from.y + (top - this.H * 1.2 - from.y) * u, 1);
      await this.tick();
    }
    if (this.mode !== "held") throw new Error(`not held but ${this.mode}`);
    // Settle the grip under the pointer, then line the feet up exactly.
    await this.run(0.8);
    for (let k = 0; k < 3; k++) {
      const feet = this.pos.y + this.H * this.body.grip;
      this.cursor(this.cursorAt.x + (x - this.pos.x), this.cursorAt.y + (top + below * this.H - feet), 1);
      await this.run(opts.hold ?? 0.8);
    }
    if (opts.release === "feed") this.cursor(this.cursorAt.x, this.cursorAt.y, 0);
    else this.up();
  }

  /** Presses on her chest and pulls a little: she is held. */
  async grab(): Promise<void> {
    const c = this.chest();
    this.cursor(c.x, c.y, 0);
    await this.tick();
    this.down(c.x, c.y);
    await this.tick();
    this.cursor(c.x, c.y - 20, 1);
    await this.tick();
    if (this.mode !== "held") throw new Error(`grab: ${this.mode}`);
  }

  /** Drags the held character to a screen point over `seconds`, straight. */
  async drag(x: number, y: number, seconds = 0.6): Promise<void> {
    const from = { ...this.cursorAt };
    const n = Math.max(1, Math.round(seconds * 30));
    for (let i = 1; i <= n; i++) {
      this.cursor(from.x + ((x - from.x) * i) / n, from.y + ((y - from.y) * i) / n, 1);
      await this.tick();
    }
  }

  /** Swings the held character at a speed (pixels per second) for a moment and lets go. */
  async fling(vx: number, vy: number, seconds = 0.2): Promise<void> {
    const n = Math.round(seconds * 30);
    for (let i = 0; i < n; i++) {
      this.cursor(this.cursorAt.x + vx / 30, this.cursorAt.y + vy / 30, 1);
      await this.tick();
    }
    this.up();
  }

  // ---------------------------------------------------------------- input

  cursor(x: number, y: number, buttons = this.buttons): void {
    // Like the real pointer, it cannot leave the screens: off them, it stops
    // at the edge of the screen it was on (or the nearest one).
    const screens = this.goodScreens();
    const holds = (s: Screen, px: number, py: number) => px >= s.bounds.left && px < s.bounds.right && py >= s.bounds.top && py < s.bounds.bottom;
    if (screens.length && !screens.some((s) => holds(s, x, y))) {
      let best = { x, y, d: Infinity };
      const was = screens.find((s) => holds(s, this.cursorAt.x, this.cursorAt.y));
      for (const s of was ? [was] : screens) {
        const cx = Math.min(Math.max(x, s.bounds.left), s.bounds.right - 1);
        const cy = Math.min(Math.max(y, s.bounds.top), s.bounds.bottom - 1);
        const d = Math.hypot(cx - x, cy - y);
        if (d < best.d) best = { x: cx, y: cy, d };
      }
      x = best.x;
      y = best.y;
    }
    if (x === this.cursorAt.x && y === this.cursorAt.y && buttons === this.buttons) return;
    this.cursorAt = { x, y };
    this.buttons = buttons;
    this.desktop.emit("cursor", { x, y }, buttons);
  }
  down(x = this.cursorAt.x, y = this.cursorAt.y): void {
    this.cursor(x, y, 1);
    this.brain.pointerDown({ x, y }, 0);
  }
  up(x = this.cursorAt.x, y = this.cursorAt.y): void {
    this.cursor(x, y, 0);
    this.brain.pointerUp({ x, y });
  }
  /** Head center and radius in screen pixels, from the last frame. */
  head(): { x: number; y: number; r: number } {
    const h = this.body.head();
    const w = this.box;
    const k = this.in.scale;
    return { x: w.x + h.x * k, y: w.y + h.y * k, r: h.r * k };
  }
  /** A point on her chest, in screen pixels. */
  chest(): Point {
    const h = this.head();
    return { x: h.x, y: h.y + h.r * 2.6 };
  }
  async click(at: Point = this.chest()): Promise<void> {
    this.down(at.x, at.y);
    await this.tick();
    await this.tick();
    this.up(at.x, at.y);
  }

  // ---------------------------------------------------------------- windows

  window(id: number): FakeWindow {
    const w = this.desktop.windows.find((x) => x.id === id);
    if (!w) throw new Error(`no window ${id}`);
    return w;
  }
  /** Reports the followed window's whole top edge, like the mate process does when it changes. */
  reportLedge(): void {
    const id = this.desktop.following;
    if (id === null) return;
    this.desktop.emit("ledge", this.desktop.edge(id));
  }
  /** Reports only the visible piece under her instead (a bridge could do that too). */
  reportPiece(): void {
    const id = this.desktop.following;
    if (id === null) return;
    const pieces = this.desktop.ledges().filter((l) => l.window === id);
    const x = this.pos.x;
    pieces.sort((a, b) => dist(a, x) - dist(b, x));
    this.desktop.emit("ledge", pieces[0] ? { ...pieces[0] } : null);
  }
  moveWindow(id: number, dx: number, dy: number): void {
    const w = this.window(id);
    w.x += dx;
    w.y += dy;
    this.reportLedge();
  }
  resizeWindow(id: number, left: number, right: number): void {
    const w = this.window(id);
    w.x = left;
    w.w = right - left;
    this.reportLedge();
  }
  closeWindow(id: number): void {
    this.desktop.windows = this.desktop.windows.filter((w) => w.id !== id);
    if (this.desktop.following === id) this.desktop.emit("ledge", null);
  }

  // ---------------------------------------------------------------- checks

  /** The virtual desktop's outer box. */
  virtual(): Rect {
    const s = this.goodScreens();
    return {
      left: Math.min(...s.map((x) => x.bounds.left)),
      top: Math.min(...s.map((x) => x.bounds.top)),
      right: Math.max(...s.map((x) => x.bounds.right)),
      bottom: Math.max(...s.map((x) => x.bounds.bottom)),
    };
  }
  /** The screens the bridge reports, or the last sane list while it reports nonsense. */
  goodScreens(): Screen[] {
    const s = this.desktop.screens.filter((x) => x.work.bottom > x.work.top && x.work.right > x.work.left);
    if (s.length) this.lastGood = s;
    return this.lastGood;
  }
  private lastGood: Screen[] = [];
  /** The screen whose bounds hold a point, if any. */
  screenOf(p: Point): Screen | undefined {
    return this.goodScreens().find((s) => p.x >= s.bounds.left && p.x <= s.bounds.right && p.y >= s.bounds.top - 2 && p.y <= s.bounds.bottom + 2);
  }

  private seenScreens: Screen[] | null = null;
  private screensChangedAt = -100;

  check(): void {
    const i = this.in;
    // The brain learns of new screens at its next surfaces() call, a few seconds at most.
    if (this.desktop.screens !== this.seenScreens) {
      this.seenScreens = this.desktop.screens;
      this.screensChangedAt = i.time;
    }
    const settling = i.time - this.screensChangedAt < 3.5;
    const bad = (what: string) => {
      if (this.problems.length < 20) this.problems.push(`t=${i.time.toFixed(2)} ${what}`);
    };
    const nums: [string, number][] = [
      ["pos.x", i.pos.x],
      ["pos.y", i.pos.y],
      ["vel.x", i.vel.x],
      ["vel.y", i.vel.y],
      ["H", i.H],
      ["swing", i.swing],
    ];
    const m = this.body.motion;
    if (m) {
      nums.push(["walkPhase", m.walkPhase], ["airLift", m.airLift], ["crouch", m.crouch], ["swing", m.swing], ["facing", m.facing]);
      nums.push(["gestureTime", m.gestureTime], ["time", m.time]);
      if (m.look) nums.push(["look.x", m.look.x], ["look.y", m.look.y]);
      if (Math.abs(m.swing) > 1.2) bad(`swing out of range ${m.swing}`);
      if (m.crouch < 0 || m.crouch > 1) bad(`crouch out of range ${m.crouch}`);
      if (m.airLift < -1 || m.airLift > 1) bad(`airLift out of range ${m.airLift}`);
    }
    for (const [name, v] of nums) if (!Number.isFinite(v)) bad(`${name} is ${v}`);
    const p = this.desktop.lastPlace;
    if (p) {
      for (const v of p) if (!Number.isInteger(v)) bad(`place(${p.join(", ")}) not whole`);
      if (p[2] <= 0 || p[3] <= 0) bad(`place size ${p[2]}×${p[3]}`);
    }
    if (this.mode !== "hidden" && !settling) {
      const v = this.virtual();
      const slack = i.H * 0.25;
      // The anchor (feet, seat or grip) stays on the virtual desktop; while held it follows the pointer.
      if (this.mode !== "held") {
        if (i.pos.x < v.left - 1 || i.pos.x > v.right + 1) bad(`x ${i.pos.x.toFixed(1)} off the desktop`);
        if (i.pos.y > v.bottom + 1 || i.pos.y < v.top - slack * 4) bad(`y ${i.pos.y.toFixed(1)} off the desktop`);
      }
      if (i.support && this.mode !== "held" && !this.screenOf(i.pos)) bad(`standing off every screen at ${fmt(i.pos)}`);
      if (this.mode === "air") {
        // Flying, she stays over a screen (or above one, in a high throw); never in a gap between them.
        const over = this.goodScreens().some(
          (s) => i.pos.x >= s.bounds.left - 1 && i.pos.x <= s.bounds.right + 1 && i.pos.y <= s.bounds.bottom + 1,
        );
        if (!over) bad(`flying off the screens at ${fmt(i.pos)}`);
      }
    }
    if (i.sampleCount > 64) bad(`${i.sampleCount} pointer samples kept`);
    if (i.clicks.length > 12) bad(`${i.clicks.length} clicks kept`);
    if (i.plan.length > 6) bad(`plan of ${i.plan.length} steps`);
  }
  assertClean(): void {
    if (this.problems.length) throw new Error(`invariants broken:\n  ${this.problems.join("\n  ")}`);
  }
}

function dist(l: Ledge, x: number): number {
  return x < l.left ? l.left - x : x > l.right ? x - l.right : 0;
}

export function fmt(p: Point): string {
  return `(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`;
}

// ------------------------------------------------------------------ group

export interface MemberOptions {
  kind?: "vrm" | "cat";
  name?: string;
  settings?: Partial<CompanionSettings>;
  saved?: SavedPlace | null;
  chatter?: ChatterLike | "real";
  life?: LifeLike;
  /** Her `companion_id` (0.1.62, personalities). */
  id?: string;
}

export interface GroupOptions {
  screens: Screen[];
  windows?: FakeWindow[];
  members: MemberOptions[];
  seed?: number;
  /** Settings every member shares (members may add their own). */
  settings?: Partial<CompanionSettings>;
}

/**
 * Two or three companions on one desktop that see each other, like the
 * mate process makes it: each status goes to the others as `peers` (with
 * index, kind and name), messages are relayed (as JSON, at most 4 KiB),
 * and one wall clock moves with the frames.
 */
const utf8 = new TextEncoder();

export class Group {
  readonly worlds: World[];
  clockMs = EPOCH;
  /** Messages that broke the relay's rules. */
  problems: string[] = [];
  /** Every message relayed: from, to, the message. */
  relayed: { from: number; to: number; message: SocialMessage; t: number }[] = [];
  /** Members the relay no longer hears from or tells about (a window closed). */
  gone = new Set<number>();

  /** The kinds of the game messages relayed (invite, accept, ready, go…), without moments, visits and dance or play news. */
  get protocol(): string[] {
    const out: string[] = [];
    for (const r of this.relayed) {
      const k = r.message.kind;
      if (k !== "moment" && k !== "visiting" && k !== "dancing" && k !== "playing") out.push(k);
    }
    return out;
  }
  private statusSeen: number[] = [];

  constructor(opts: GroupOptions) {
    const windows = opts.windows ?? [];
    this.worlds = opts.members.map(
      (m, index) =>
        new World({
          screens: opts.screens,
          windows,
          index,
          seed: (opts.seed ?? 7) + index,
          kind: m.kind ?? "vrm",
          name: m.name,
          chatter: m.chatter,
          life: m.life,
          id: m.id,
          settings: { ...opts.settings, ...m.settings },
          clock: () => this.clockMs,
        }),
    );
    seedRandom(opts.seed ?? 7);
    this.statusSeen = this.worlds.map(() => 0);
  }

  get a(): World {
    return this.worlds[0];
  }
  get b(): World {
    return this.worlds[1];
  }
  get c(): World {
    return this.worlds[2];
  }

  async start(places: (SavedPlace | null)[] = []): Promise<void> {
    for (const [i, w] of this.worlds.entries()) await w.start(places[i] ?? null);
  }

  /** One frame for everyone: the clock moves, each brain thinks, then statuses and messages go round. */
  async tick(dt = DT): Promise<void> {
    this.clockMs += dt * 1000;
    for (const w of this.worlds) {
      if (this.gone.has(w.index)) continue;
      w.brain.tick(dt);
      w.ticks += 1;
      w.check();
    }
    for (const w of this.worlds) await w.flush();
    this.relay();
  }

  /** Delivers the messages sent this frame and tells everyone of new statuses. */
  relay(): void {
    for (const w of this.worlds) {
      const box = w.desktop.outbox;
      w.desktop.outbox = [];
      if (this.gone.has(w.index)) continue;
      for (const { to, message } of box) {
        const json = JSON.stringify(message);
        // The mate process counts UTF-8 bytes.
        if (utf8.encode(json).length > 4096 || typeof message.kind !== "string" || typeof message.id !== "string" || message.id.length > 64) {
          this.problems.push(`unrelayable ${message.kind} (${json.length} bytes)`);
          continue;
        }
        this.relayed.push({ from: w.index, to, message: JSON.parse(json), t: w.in.time });
        const target = this.worlds[to];
        if (!target || this.gone.has(to)) continue;
        target.desktop.emit("social", w.index, JSON.parse(json));
      }
    }
    let changed = false;
    for (const [i, w] of this.worlds.entries()) {
      if (w.desktop.statuses.length !== this.statusSeen[i]) {
        this.statusSeen[i] = w.desktop.statuses.length;
        changed = true;
      }
    }
    if (changed) this.tellPeers();
  }

  /** Sends each member the others' latest statuses (those that have said where they are, on screen). */
  tellPeers(): void {
    for (const w of this.worlds) {
      if (this.gone.has(w.index)) continue;
      const peers: Peer[] = [];
      for (const o of this.worlds) {
        if (o === w || this.gone.has(o.index)) continue;
        const st = o.desktop.lastStatus;
        if (!st || o.brain.hidden) continue;
        const { t: _t, ...status } = st;
        peers.push({ ...status, index: o.index, kind: o.kind, name: o.name, ...(o.id ? { id: o.id } : {}) });
      }
      w.desktop.emit("peers", peers);
    }
  }

  /** A member's window closes: the others stop hearing of her. */
  remove(index: number): void {
    this.gone.add(index);
    this.tellPeers();
  }

  async run(seconds: number, each?: (t: number) => void | boolean, dt = DT): Promise<number> {
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) {
      if (each && each(i * dt) === true) return i * dt;
      await this.tick(dt);
    }
    return n * dt;
  }

  async until(cond: () => boolean, limit: number, what = "condition", each?: (t: number) => void): Promise<number> {
    const n = Math.round(limit / DT);
    for (let i = 0; i < n; i++) {
      each?.(i * DT);
      await this.tick();
      if (cond()) return (i + 1) * DT;
    }
    const where = this.worlds.map((w) => `${w.name}: ${w.mode} ${fmt(w.pos)} ${w.in.social.session?.phase ?? "-"}`).join("; ");
    throw new Error(`timed out after ${limit}s waiting for ${what} (${where})`);
  }

  /** Everyone standing on her feet. */
  async settle(limit = 8): Promise<void> {
    await this.until(() => this.worlds.every((w) => w.support !== null && ["idle", "walk", "sit", "rest"].includes(w.mode)), limit, "everyone standing");
  }

  assertClean(): void {
    const all = [...this.problems, ...this.worlds.flatMap((w) => w.problems.map((p) => `${w.name}: ${p}`))];
    if (all.length) throw new Error(`invariants broken:\n  ${all.join("\n  ")}`);
  }
}
