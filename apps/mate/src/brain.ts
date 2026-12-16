// How a companion behaves on the desktop. It works in physical screen pixels:
// `pos` is the anchor (the feet when standing, the seat when sitting, the
// grip while held), and the window is placed around it every frame.

import { restingMotion, type Body, type Gesture, type Motion, type Mood, type Point } from "./types";
import type { CompanionSettings, Desktop, Ledge, Screen, Surfaces } from "./desktop";
import type { Effects } from "./fx";

/** The part of a window's top edge she can use (visible, on a screen, not at its very top). */
interface Spot {
  window: number;
  left: number;
  right: number;
  top: number;
  /** The top of the work area of the screen it is on. */
  roof: number;
}

type Support =
  | { kind: "floor"; screen: number; left: number; right: number; top: number }
  | {
      kind: "ledge";
      window: number;
      left: number;
      right: number;
      top: number;
      /** The window's top edge as last reported, to tell a move from a resize. */
      edgeLeft: number;
      edgeRight: number;
      /**
       * Whether that edge came from the window itself (a `ledge` event) or is
       * only the uncovered piece the surfaces listed; then which of the
       * piece's ends were cut (by a window in front or a screen's edge).
       */
      edgeKnown: boolean;
      cutLeft: boolean;
      cutRight: boolean;
    };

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

type TuckReason = "maximized" | "asked";

type Step =
  | { kind: "walk"; x: number; fast?: boolean }
  | { kind: "jump"; to: Point; ledge: Ledge | null }
  | { kind: "tuck"; side: -1 | 1; reason: TuckReason }
  | { kind: "sit" };

/** Shares of the character's height. */
const WINDOW_WIDTH = 0.95;
const WINDOW_HEIGHT = 2.15;
const ANCHOR_X = 0.55; // of the window width
const ANCHOR_Y = 1.3; // of the character height
const GRAVITY = 6.5; // character heights per second squared
const WALK_SPEED = 0.72;
const STRIDE = 0.65; // distance per walk cycle, in heights (anime legs reach about this far)
/** A drop with the feet this far inside a window's top still puts her on it. */
const DROP_REACH = 0.3;
/** Falling, a ledge passed by this much in one frame still catches her. */
const LAND_TOLERANCE = 0.06;
/** Below this release speed (heights per second) a drop onto a window sits her on its edge. */
const GENTLE_DROP = 1.2;
/** How strongly the pointer's acceleration swings a held character. */
const SWING_GAIN = 0.3;
/** Pointer samples kept (a ring), enough for the 0.12 s speed window at any feed rate. */
const SAMPLES = 24;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const finite = (...values: number[]) => values.every(Number.isFinite);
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
  /** The usable ledges, rebuilt when the surfaces or her size change. */
  private spots: Spot[] = [];
  private surfacesAt = -10;
  private refreshing = false;
  private refreshStarted = -10;
  private refreshSeq = 0;
  /** When the followed window last reported its edge, and what it said. */
  private liveLedge: { ledge: Ledge; at: number } | null = null;

  private pos: Point = { x: 0, y: 0 };
  private vel: Point = { x: 0, y: 0 };
  private support: Support | null = null;
  private mode: Mode = "idle";
  private modeTime = 0;
  private time = 0;
  private lastDt = 1 / 30;
  private started = false;
  private ideaIn = 2;
  private plan: Step[] = [];
  private walkTo = 0;
  private walkFast = false;
  private jumpTarget: { to: Point; ledge: Ledge | null } | null = null;
  private tuckSide: -1 | 1 = 1;
  private tuckReason: TuckReason = "asked";
  private beforeHidden: Mode = "idle";
  private maximized = false;
  /** A gentle drop by the pointer: sit on the window she lands on. */
  private placedByHand = false;
  private sitAfterLanding = false;

  /** Character height and window layout, physical pixels. */
  private H = 300;
  private scale = 1;
  private layoutScreen = -1;
  private win = { x: 0, y: 0, w: 0, h: 0 };
  private placed = { x: NaN, y: NaN };

  private readonly motion: Motion = restingMotion();
  private readonly lookAt: Point = { x: 0, y: 0 };
  /** Held still over a window: the spot she would land on (she eyes it). */
  private readonly hoverAt: Point = { x: 0, y: 0 };
  private hovering = false;
  private readonly headAt = { x: 0, y: 0, r: 0 };
  private facing = 0;
  private walkPhase = 0;
  private crouch = 0;
  private swing = 0;
  private swingVel = 0;
  private gripVel = 0;
  private gestureName: Gesture = "none";
  private gestureAt = 0;
  private gestureUntil = 0;
  private moodName: Mood = "neutral";
  private moodUntil = 0;

  // Pointer.
  private readonly cursor: Point = { x: -1e6, y: -1e6 };
  private readonly cursorVel: Point = { x: 0, y: 0 };
  private readonly sampleT = new Float64Array(SAMPLES);
  private readonly sampleX = new Float64Array(SAMPLES);
  private readonly sampleY = new Float64Array(SAMPLES);
  private sampleHead = 0;
  private sampleCount = 0;
  private samplesNew = false;
  private cursorMovedAt = -100;
  /** Wiggling: the last horizontal and vertical directions and when one turned. */
  private wiggleX = 0;
  private wiggleY = 0;
  private turnedAt = -100;
  private lastNearAt = -1000;
  private excitement = 0;
  private chaseTime = 0;
  private chaseCooldown = 0;
  private reachCooldown = 0;
  private hopCooldown = 0;
  private readonly grabOffset: Point = { x: 0, y: 0 };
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
  private napAt = -10;
  private noNapUntil = 0;
  private bubbleUntil = -10;
  private bubbleText: [string, string | null] | null = null;
  /** An alarm that went off while she was hidden, shown when she is back. */
  private pendingAlarm: { label: string; at: number } | null = null;
  private lastSave = -100;
  private saved: { screen: number; across: number } | null = null;

  constructor(
    private readonly body: Body,
    private readonly desktop: Desktop,
    private readonly fx: Effects,
    settings: CompanionSettings,
    private readonly index: number,
  ) {
    this.settings = settings;
    // The bridge replays the latest state events as soon as a handler is
    // added, so these may run right here, before start().
    desktop.on("cursor", (p, buttons) => this.onCursor(p, buttons));
    desktop.on("idle", (s) => this.onIdle(s));
    desktop.on("ledge", (l) => this.onLedge(l));
    desktop.on("fullscreen", (c) => this.onFullscreen(c));
    desktop.on("maximized", (c) => this.onMaximized(c));
    desktop.on("alarm", (a) => this.onAlarm(a.label));
    desktop.on("settings", (s) => this.onSettings(s));
    desktop.on("command", (c) => this.onCommand(c));
  }

  // ---------------------------------------------------------------- set-up

  async start(saved: { screen: number; across: number } | null): Promise<void> {
    await this.refresh(true);
    const screens = this.surfaces.screens;
    const index = saved && Number.isInteger(saved.screen) && saved.screen >= 0 && saved.screen < screens.length ? saved.screen : 0;
    const s = screens[index] ?? fallbackScreen();
    const across = clamp(saved && Number.isFinite(saved.across) ? saved.across : 0.62 + 0.12 * this.index, 0, 1);
    this.relayout(s);
    const floor = this.floorOf(screens.indexOf(s));
    this.pos.x = clamp(s.work.left + across * (s.work.right - s.work.left), floor.left, floor.right);
    this.pos.y = s.work.top;
    // Drop in from the top of the screen.
    this.setSupport(null);
    this.plan = [];
    this.vel.x = 0;
    this.vel.y = 0;
    this.saved = { screen: index, across };
    this.started = true;
    if (this.mode === "hidden") {
      // A full-screen app was already up: drop in once it is gone.
      this.beforeHidden = "air";
      return;
    }
    this.enter("air");
    this.mood("surprised", 0.6);
  }

  /** Index of the nearest screen to a point. */
  private screenAt(x: number, y?: number): number {
    const screens = this.surfaces.screens;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < screens.length; i++) {
      const s = screens[i];
      const dx = x < s.bounds.left ? s.bounds.left - x : x > s.bounds.right ? x - s.bounds.right : 0;
      const dy = y === undefined ? 0 : y < s.bounds.top ? s.bounds.top - y : y > s.bounds.bottom ? y - s.bounds.bottom : 0;
      const d = dx + dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** Index of the screen holding a point, or -1. */
  private screenHolding(x: number, y: number): number {
    const screens = this.surfaces.screens;
    for (let i = 0; i < screens.length; i++) {
      const b = screens[i].bounds;
      if (x >= b.left && x < b.right && y >= b.top && y <= b.bottom) return i;
    }
    return -1;
  }

  /** Like `screenHolding`, but a point above a screen (a high throw) counts as on it. */
  private screenUnder(x: number, y: number): number {
    const held = this.screenHolding(x, y);
    if (held >= 0) return held;
    const screens = this.surfaces.screens;
    for (let i = 0; i < screens.length; i++) {
      const b = screens[i].bounds;
      if (x >= b.left && x < b.right && y < b.top && y >= b.top - this.H * 2) return i;
    }
    return -1;
  }

  /** The screen holding a point, else the one above or below it in its column, else the nearest. */
  private columnScreen(x: number, y: number): number {
    const held = this.screenUnder(x, y);
    if (held >= 0) return held;
    const screens = this.surfaces.screens;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < screens.length; i++) {
      const b = screens[i].bounds;
      if (x < b.left || x >= b.right) continue;
      const d = y < b.top ? b.top - y : y - b.bottom;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best >= 0 ? best : this.screenAt(x, y);
  }

  private sizeOn(s: Screen): number {
    return Math.max(40, Math.round((s.work.bottom - s.work.top) * clamp(this.settings.size, 0.12, 0.85)));
  }

  private relayout(screen?: Screen): void {
    const index = screen ? this.surfaces.screens.indexOf(screen) : this.windowScreen();
    const s = screen ?? this.surfaces.screens[index] ?? fallbackScreen();
    this.layoutScreen = index;
    this.scale = s.scale;
    this.H = this.sizeOn(s);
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
    this.placed.x = NaN;
    this.placed.y = NaN;
    // Margins and usable ledges depend on her size.
    this.rebuildSpots();
    this.refitSupport();
  }

  /**
   * The screen the window is mostly on, which is the one Windows takes the
   * window's scale from: the window's middle, a little above the anchor.
   */
  private windowScreen(): number {
    const x = this.pos.x + this.win.w * (0.5 - ANCHOR_X);
    const y = this.pos.y + this.H * (WINDOW_HEIGHT / 2 - ANCHOR_Y);
    const held = this.screenHolding(x, y);
    return held >= 0 ? held : this.screenAt(x, y);
  }

  /** Relayouts when her window moved onto a screen with another size or scale. */
  private relayoutIfScreenChanged(): void {
    const screens = this.surfaces.screens;
    if (screens.length < 2) {
      if (screens.length === 1 && (this.sizeOn(screens[0]) !== this.H || screens[0].scale !== this.scale)) this.relayout(screens[0]);
      return;
    }
    const i = this.windowScreen();
    if (i === this.layoutScreen) return;
    // A little hysteresis, so a window on the seam does not flip back and forth.
    const old = screens[this.layoutScreen];
    if (old) {
      const x = this.pos.x + this.win.w * (0.5 - ANCHOR_X);
      const y = this.pos.y + this.H * (WINDOW_HEIGHT / 2 - ANCHOR_Y);
      const m = this.H * 0.08;
      const b = old.bounds;
      if (x > b.left - m && x < b.right + m && y > b.top - m && y < b.bottom + m) return;
    }
    const s = screens[i];
    if (this.sizeOn(s) !== this.H || s.scale !== this.scale) this.relayout(s);
    else this.layoutScreen = i;
  }

  private async refresh(force = false): Promise<void> {
    // A call the bridge never answers must not stop all later ones.
    if (this.refreshing && this.time - this.refreshStarted < 5) return;
    if (!force && this.time - this.surfacesAt < (this.mode === "air" || this.mode === "crouch" ? 0.3 : 1.5)) return;
    this.refreshing = true;
    this.refreshStarted = this.time;
    const seq = ++this.refreshSeq;
    const askedAt = this.time;
    try {
      const fresh = await this.desktop.surfaces();
      if (seq !== this.refreshSeq) return;
      this.apply(fresh, askedAt);
      this.surfacesAt = this.time;
    } catch {
      // Keep the last surfaces; try again later.
      this.surfacesAt = this.time;
    } finally {
      if (seq === this.refreshSeq) this.refreshing = false;
    }
  }

  /** Takes new surfaces, keeping the last screens if the new ones make no sense. */
  private apply(fresh: Surfaces, askedAt: number): void {
    const screens = (fresh?.screens ?? []).filter(
      (s) =>
        s &&
        finite(s.bounds.left, s.bounds.top, s.bounds.right, s.bounds.bottom, s.work.left, s.work.top, s.work.right, s.work.bottom) &&
        s.work.right - s.work.left >= 64 &&
        s.work.bottom - s.work.top >= 64,
    );
    for (const s of screens) if (!(s.scale > 0 && s.scale < 16)) s.scale = 1;
    const ledges = (fresh?.ledges ?? []).filter((l) => l && finite(l.left, l.right, l.top) && l.right > l.left);
    // The followed window told us where it is since this was asked: that wins.
    const live = this.liveLedge;
    if (live && live.at > askedAt && this.support?.kind === "ledge" && live.ledge.window === this.support.window) {
      for (let i = ledges.length - 1; i >= 0; i--) if (ledges[i].window === live.ledge.window) ledges.splice(i, 1);
      ledges.push({ ...live.ledge });
    }
    const changed = screens.length > 0 && !sameScreens(screens, this.surfaces.screens);
    this.surfaces = { screens: screens.length ? screens : this.surfaces.screens, ledges };
    if (changed && this.started) this.screensChanged();
    else this.rebuildSpots();
    // The uncovered stretch of the window she is on, as it is now.
    const s = this.support;
    if (s?.kind === "ledge" && this.mode !== "held") {
      for (const p of this.spots) {
        if (p.window !== s.window || Math.abs(p.top - s.top) > 1 || this.pos.x < p.left || this.pos.x > p.right) continue;
        const t = this.ledgeSupport(p);
        const margin = this.H * 0.12;
        const left = s.edgeKnown ? Math.max(t.left, s.edgeLeft + margin) : t.left;
        const right = s.edgeKnown ? Math.min(t.right, s.edgeRight - margin) : t.right;
        if (left <= right) {
          s.left = left;
          s.right = right;
        }
        break;
      }
    }
  }

  /** The usable pieces of the ledges: on a screen, below its top, above its floor, wide enough. */
  private rebuildSpots(): void {
    this.spots = [];
    for (const l of this.surfaces.ledges) this.addSpots(l);
  }

  private addSpots(l: Ledge): void {
    for (const s of this.surfaces.screens) {
      const b = s.bounds;
      if (l.top < b.top || l.top >= b.bottom) continue;
      const left = Math.max(l.left, b.left);
      const right = Math.min(l.right, b.right);
      // Her head would be off the screen, or she would stand in the taskbar.
      if (right - left < this.H * 0.3 || l.top < s.work.top + this.H * 0.35 || l.top > s.work.bottom - this.H * 0.1) continue;
      this.spots.push({ window: l.window, left, right, top: l.top, roof: s.work.top });
    }
  }

  /** The screens changed (a monitor came or went, a resolution, a taskbar): find her footing again. */
  private screensChanged(): void {
    this.relayoutIfScreenChanged();
    this.rebuildSpots();
    const s = this.support;
    const onAScreen = this.screenUnder(this.pos.x, this.pos.y - 1) >= 0;
    if (!onAScreen && this.mode !== "held") {
      // Her screen went away: drop in again on the nearest one, at the same share of its width.
      const i = this.screenAt(this.pos.x, this.pos.y);
      const screen = this.surfaces.screens[i];
      const floor = this.floorOf(i);
      this.setSupport(null);
      this.plan = [];
      const across = this.saved?.across ?? 0.5;
      this.pos.x = clamp(screen.work.left + across * (screen.work.right - screen.work.left), floor.left, floor.right);
      this.pos.y = screen.work.top;
      this.vel.x = 0;
      this.vel.y = 0;
      this.relayout(screen);
      this.fall();
      return;
    }
    if (s?.kind === "floor") {
      const i = this.screenAt(this.pos.x, this.pos.y);
      const floor = this.floorOf(i);
      if (floor.top < this.pos.y - 1 || Math.abs(floor.top - this.pos.y) < this.H * 0.1 || this.mode === "tucked") {
        // Higher (the Dock grew) or about the same: step onto it.
        this.pos.y = floor.top;
        this.setSupport(floor);
        if (this.mode === "tucked") this.pos.x = this.tuckX(i);
        else this.pos.x = clamp(this.pos.x, floor.left, floor.right);
      } else if (floor.top > this.pos.y) {
        // Lower (a taskbar hid): the floor dropped away.
        this.setSupport(null);
        this.fall();
      }
    }
  }

  private floorOf(screen: number): Support & { kind: "floor" } {
    const s = this.surfaces.screens[screen] ?? fallbackScreen();
    const margin = this.H * 0.22;
    let left = s.work.left + margin;
    let right = s.work.right - margin;
    if (left > right) left = right = (s.work.left + s.work.right) / 2;
    return { kind: "floor", screen: Math.max(0, screen), left, right, top: s.work.bottom };
  }

  private ledgeSupport(l: Spot, edge?: { left: number; right: number }): Support & { kind: "ledge" } {
    const margin = this.H * 0.12;
    let left = l.left + margin;
    let right = l.right - margin;
    if (left > right) left = right = (l.left + l.right) / 2;
    return {
      kind: "ledge",
      window: l.window,
      left,
      right,
      top: l.top,
      edgeLeft: edge ? edge.left : l.left,
      edgeRight: edge ? edge.right : l.right,
      edgeKnown: edge !== undefined,
      cutLeft: false,
      cutRight: false,
    };
  }

  /** Whether an end of a surfaces piece is where something cut it, not the window's own corner. */
  private cutAt(piece: Spot, x: number, side: -1 | 1): boolean {
    const near = (a: number) => Math.abs(a - x) <= 2;
    for (const s of this.surfaces.screens) {
      if (near(s.work.left) || near(s.work.right) || near(s.bounds.left) || near(s.bounds.right)) return true;
    }
    for (const o of this.surfaces.ledges) {
      if (o.window === piece.window) {
        // Another piece of the same window on that side: something in front splits it.
        if (Math.abs(o.top - piece.top) <= 1 && (side < 0 ? o.right <= x + 2 && o.left < x - 2 : o.left >= x - 2 && o.right > x + 2)) return true;
      } else if (o.top <= piece.top && near(side < 0 ? o.right : o.left)) {
        // A window in front (its top no lower) whose side is right there.
        return true;
      }
    }
    return false;
  }

  /** After a size change the margins differ: recompute her support and stay inside it. */
  private refitSupport(): void {
    const s = this.support;
    if (!s) return;
    if (s.kind === "floor") {
      const f = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
      if (f.top === s.top) this.support = f;
    } else {
      const spot = this.spotOf(s.window, this.pos.x, s.top);
      if (spot) {
        const next = this.ledgeSupport(spot, { left: s.edgeLeft, right: s.edgeRight });
        next.edgeKnown = s.edgeKnown;
        next.cutLeft = s.cutLeft;
        next.cutRight = s.cutRight;
        this.support = next;
      }
    }
    const n = this.support!;
    if (this.mode !== "held" && this.mode !== "air" && this.mode !== "tucked") this.pos.x = clamp(this.pos.x, n.left, n.right);
  }

  /** The usable piece of a window's ledge nearest to x (at a given top, if known). */
  private spotOf(window: number, x: number, top?: number): Spot | null {
    let best: Spot | null = null;
    let bestD = Infinity;
    for (const s of this.spots) {
      if (s.window !== window || (top !== undefined && Math.abs(s.top - top) > 1)) continue;
      const d = x < s.left ? s.left - x : x > s.right ? x - s.right : 0;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  private setSupport(s: Support | null): void {
    const was = this.support;
    this.support = s;
    if (s?.kind === "ledge") {
      if (was?.kind !== "ledge" || was.window !== s.window) this.desktop.follow(s.window, s.top);
    } else if (was?.kind === "ledge") {
      this.desktop.follow(null, 0);
      this.liveLedge = null;
    }
  }

  private enter(mode: Mode): void {
    this.mode = mode;
    this.modeTime = 0;
  }

  /** Lost her footing: fall from where she is. */
  private fall(): void {
    if (this.mode === "hidden") {
      this.beforeHidden = "air";
      return;
    }
    if (this.mode === "held") return;
    this.vel.x = 0;
    this.vel.y = Math.max(0, this.vel.y);
    this.enter("air");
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
    if (!finite(p.x, p.y)) return;
    const now = this.time;
    if (buttons >= 0 && !(buttons & 1)) {
      // The button came up somewhere the window did not see it (it can move
      // out from under a fast drag): end the drag or the press here.
      if (this.mode === "held" && this.modeTime > 0.1) {
        this.pressed = null;
        this.cursor.x = p.x;
        this.cursor.y = p.y;
        this.addSample(now, p.x, p.y);
        this.drop();
        return;
      }
      if (this.pressed && now - this.pressed.time > 0.4) this.pressed = null;
    }
    this.addSample(now, p.x, p.y);
    if (p.x !== this.cursor.x || p.y !== this.cursor.y) this.cursorMovedAt = now;
    this.cursor.x = p.x;
    this.cursor.y = p.y;
    if (this.pressed && this.mode !== "held") {
      const d = Math.hypot(p.x - this.pressed.at.x, p.y - this.pressed.at.y);
      if (d > 6 * this.scale) this.pickUp();
    }
  }

  private addSample(t: number, x: number, y: number): void {
    const i = this.sampleHead;
    this.sampleT[i] = t;
    this.sampleX[i] = x;
    this.sampleY[i] = y;
    this.sampleHead = (i + 1) % SAMPLES;
    this.sampleCount = Math.min(SAMPLES, this.sampleCount + 1);
    this.samplesNew = true;
  }

  /** The pointer's speed over about the last 0.12 s (zero if it was still). */
  private pointerVelocity(out: Point): void {
    const n = this.sampleCount;
    out.x = 0;
    out.y = 0;
    if (n < 2) return;
    const newest = (this.sampleHead - 1 + SAMPLES) % SAMPLES;
    const t = this.sampleT[newest];
    let oldest = newest;
    for (let k = 1; k < n; k++) {
      oldest = (newest - k + SAMPLES) % SAMPLES;
      if (t - this.sampleT[oldest] > 0.12) break;
    }
    // Several reports can arrive within one frame (same time stamp).
    const span = Math.max(t - this.sampleT[oldest], this.lastDt);
    out.x = (this.sampleX[newest] - this.sampleX[oldest]) / span;
    out.y = (this.sampleY[newest] - this.sampleY[oldest]) / span;
  }

  private onIdle(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    this.idleSeconds = seconds;
    if (this.mode === "hidden") return;
    // Input after she fell asleep wakes her; the click that chose "nap" in
    // the menu came before it and does not.
    if (this.mode === "nap" && seconds < 2 && this.time - seconds > this.napAt + 0.5) {
      this.wake();
      return;
    }
    const napAfter = this.settings.napMinutes * 60;
    if (napAfter > 0 && seconds >= napAfter && this.calm() && this.time >= this.noNapUntil && this.bubbleUntil < this.time) this.napNow();
  }

  private onLedge(l: Ledge | null): void {
    const s = this.support;
    if (s?.kind !== "ledge") return;
    if (l && (!finite(l.left, l.right, l.top) || l.window !== s.window)) return;
    if (l) this.liveLedge = { ledge: { ...l }, at: this.time };
    // Keep the landing spots in step with the followed window.
    for (let i = this.surfaces.ledges.length - 1; i >= 0; i--) if (this.surfaces.ledges[i].window === s.window) this.surfaces.ledges.splice(i, 1);
    for (let i = this.spots.length - 1; i >= 0; i--) if (this.spots[i].window === s.window) this.spots.splice(i, 1);
    if (l) {
      this.surfaces.ledges.push({ ...l });
      this.addSpots(l);
    }
    // A move shifts both edges alike; a resize moves one.
    const dl = l ? l.left - s.edgeLeft : 0;
    const dr = l ? l.right - s.edgeRight : 0;
    let dx = Math.abs(dl - dr) <= 2 ? (dl + dr) / 2 : 0;
    if (l && !s.edgeKnown && Math.abs(dl - dr) > 2) {
      // The first report after landing on a partly covered piece: the
      // piece's uncut end is the window's own, and moved as much as it did.
      if (s.cutLeft && !s.cutRight) dx = dr;
      else if (s.cutRight && !s.cutLeft) dx = dl;
      else dx = clamp(0, Math.min(dl, dr), Math.max(dl, dr));
    }
    const spot = l && this.spotOf(s.window, this.pos.x + dx, l.top);
    if (!l || !spot) {
      // The window closed, minimized, was covered, or went where she cannot stand: fall.
      this.setSupport(null);
      this.plan = [];
      if (this.mode !== "held" && this.mode !== "hidden") this.mood("surprised", 0.8);
      this.fall();
      return;
    }
    // Her stretch of the edge moves with the window, inside its new edge.
    const next = this.ledgeSupport(spot, l);
    const left = Math.max(next.left, s.left + dx);
    const right = Math.min(next.right, s.right + dx);
    if (left <= right) {
      next.left = left;
      next.right = right;
    }
    this.support = next;
    if (this.mode === "held" || this.mode === "air" || this.mode === "crouch") return;
    this.pos.x = clamp(this.pos.x + dx, next.left, next.right);
    this.pos.y = next.top;
    this.walkTo += dx;
    for (const step of this.plan) if (step.kind === "walk") step.x += dx;
  }

  private onFullscreen(covered: boolean): void {
    if (covered && this.mode !== "hidden") {
      this.pressed = null;
      if (this.mode === "held") {
        // Let go of her: she will be standing (falling) when shown again.
        this.pos.y += this.H * this.body.grip;
        this.vel.x = 0;
        this.vel.y = 0;
        this.beforeHidden = "air";
      } else this.beforeHidden = this.mode;
      this.enter("hidden");
      this.desktop.show(false);
    } else if (!covered && this.mode === "hidden") {
      this.desktop.show(true);
      let mode = this.beforeHidden;
      const footed = mode !== "air" && mode !== "crouch" && mode !== "held";
      if (footed && !this.support) mode = "air";
      this.enter(mode);
      this.placed.x = NaN;
      this.placed.y = NaN;
      if (mode === "air") this.vel.x = 0;
      // Things that changed while she was away.
      if (mode === "tucked" && this.tuckReason === "maximized" && (!this.maximized || !this.settings.tuckWhenMaximized)) this.comeBack();
      else if (mode !== "tucked" && this.maximized && this.settings.tuckWhenMaximized) this.tuckAway("maximized");
      const alarm = this.pendingAlarm;
      this.pendingAlarm = null;
      if (alarm && this.time - alarm.at < 600) this.onAlarm(alarm.label);
    }
  }

  private onMaximized(covered: boolean): void {
    this.maximized = covered;
    if (!this.settings.tuckWhenMaximized || this.mode === "hidden") return;
    if (covered && this.mode !== "tucked") this.tuckAway("maximized");
    else if (!covered && this.mode === "tucked" && this.tuckReason === "maximized") this.comeBack();
  }

  private onSettings(s: CompanionSettings): void {
    const before = this.settings;
    this.settings = s;
    if (s.size !== before.size || !this.started) this.relayout();
    if (!s.tuckWhenMaximized && this.mode === "tucked" && this.tuckReason === "maximized") this.comeBack();
    else if (s.tuckWhenMaximized && !before.tuckWhenMaximized && this.maximized && this.mode !== "hidden") this.tuckAway("maximized");
  }

  private onCommand(name: "tuck" | "return" | "nap" | "wake" | "time"): void {
    if (this.mode === "hidden") return;
    if (name === "tuck") this.tuckAway("asked");
    else if (name === "return") this.comeBack();
    else if (name === "nap") this.napNow();
    else if (name === "wake") this.wake();
    else this.tellTime();
  }

  private onAlarm(label: string): void {
    if (this.mode === "hidden") {
      this.pendingAlarm = { label: String(label ?? ""), at: this.time };
      return;
    }
    if (this.mode === "tucked") this.comeBack();
    if (this.mode === "nap") this.wake();
    const time = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const text = String(label ?? "");
    const short = text.length > 28 ? `${text.slice(0, 27)}…` : text;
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
    if (this.mode === "hidden") return;
    if (button === 2) {
      this.desktop.menu(screen);
      return;
    }
    if (button !== 0) return;
    this.pressed = { at: { x: screen.x, y: screen.y }, time: this.time };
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
        this.vel.x = 0;
        this.vel.y = -1.5 * this.H;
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
        if (this.mode === "walk") this.enter("idle");
        this.ideaIn = 2.6;
      }
    }
  }

  private pickUp(): void {
    if (this.mode === "hidden" || this.mode === "held") return;
    if (this.mode === "nap") this.mood("surprised", 1);
    // The anchor moves from the feet (or seat) up to the grip, where she hangs.
    const lift = this.H * this.body.grip - (this.isSeated() ? this.H * this.body.seat : 0);
    this.pos.y -= lift;
    this.grabOffset.x = this.cursor.x - this.pos.x;
    this.grabOffset.y = this.cursor.y - this.pos.y;
    this.setSupport(null);
    this.plan = [];
    this.jumpTarget = null;
    this.swing = 0;
    this.swingVel = 0;
    this.gripVel = 0;
    this.vel.x = 0;
    this.vel.y = 0;
    this.sitAfterLanding = false;
    this.enter("held");
    this.gesture("none", 0);
    this.mood("surprised", 0.7);
  }

  private drop(): void {
    // Throw with the pointer's recent speed.
    this.pointerVelocity(this.vel);
    const limit = this.H * 4;
    this.vel.x = clamp(this.vel.x, -limit, limit);
    this.vel.y = clamp(this.vel.y, -limit, limit);
    this.pos.y += this.H * this.body.grip;
    // Carried low, her feet can hang into the taskbar or below the screen:
    // she lets go standing on the floor, not under it.
    if (this.surfaces.screens.length) {
      const top = this.floorTop(this.columnScreen(this.pos.x, this.pos.y - 1));
      if (this.pos.y > top) this.pos.y = top;
    }
    const speed = Math.hypot(this.vel.x, this.vel.y);
    this.placedByHand = speed < GENTLE_DROP * this.H;
    this.enter("air");
    void this.refresh(true);
    // Put down onto a window: people aim at the window, not at its exact top
    // line, so feet a little inside it still mean "on it".
    if (speed < 2 * this.H && this.vel.y > -0.6 * this.H) {
      let best: Spot | null = null;
      for (const s of this.spots) {
        const t = this.ledgeSupport(s);
        if (this.pos.x < t.left - this.H * 0.1 || this.pos.x > t.right + this.H * 0.1) continue;
        if (s.top > this.pos.y + 1 || s.top < this.pos.y - this.H * DROP_REACH) continue;
        if (!best || s.top < best.top) best = s;
      }
      if (best) {
        this.pos.y = best.top;
        this.land(this.ledgeSupport(best), Math.max(0, this.vel.y));
      }
    }
  }

  // ------------------------------------------------------------- actions

  private calm(): boolean {
    return this.mode === "idle" || this.mode === "sit" || this.mode === "rest" || this.mode === "walk";
  }

  private isSeated(): boolean {
    return this.mode === "sit" || this.mode === "rest" || (this.mode === "nap" && this.support !== null);
  }

  private napNow(): void {
    if (!this.support || this.mode === "hidden" || this.mode === "held" || this.mode === "air") return;
    this.plan = [];
    this.enter("nap");
    this.napAt = this.time;
    this.gesture("none", 0);
  }

  private wake(): void {
    if (this.mode !== "nap") return;
    this.enter(this.support?.kind === "ledge" ? "sit" : "idle");
    this.ideaIn = 3;
    this.noNapUntil = this.time + 30;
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

  /** Where she peeks from at a screen's edge. */
  private tuckX(screen: number): number {
    const s = this.surfaces.screens[screen] ?? fallbackScreen();
    return this.tuckSide < 0 ? s.work.left + this.H * 0.1 : s.work.right - this.H * 0.1;
  }

  private tuckAway(reason: TuckReason): void {
    if (this.mode === "hidden" || this.mode === "held") return;
    if (this.mode === "tucked") {
      // Asked while already tucked for a maximized window: stay, for the stronger reason.
      if (reason === "asked") this.tuckReason = reason;
      return;
    }
    const i = this.screenAt(this.pos.x, this.pos.y);
    const screen = this.surfaces.screens[i] ?? fallbackScreen();
    const mid = (screen.work.left + screen.work.right) / 2;
    const side: -1 | 1 = this.pos.x < mid ? -1 : 1;
    const floor = this.floorOf(i);
    this.plan = [];
    if (this.support?.kind === "ledge") {
      // Hop down first.
      const x = clamp(this.pos.x + side * this.H * 0.6, floor.left, floor.right);
      this.plan.push({ kind: "jump", to: { x, y: floor.top }, ledge: null });
    }
    this.plan.push({ kind: "walk", x: side < 0 ? floor.left : floor.right, fast: true }, { kind: "tuck", side, reason });
    if (this.mode === "nap" || this.mode === "sit" || this.mode === "rest" || this.mode === "walk") this.enter("idle");
    this.ideaIn = 0;
  }

  private comeBack(): void {
    if (this.mode !== "tucked") return;
    const floor = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
    this.enter("idle");
    this.setSupport(floor);
    this.pos.y = floor.top;
    this.plan = [{ kind: "walk", x: clamp(this.pos.x - this.tuckSide * this.H * 1.5, floor.left, floor.right) }];
    this.gesture("wave", 1.6);
    this.ideaIn = 0;
  }

  /** Chooses what to do next when nothing else is going on. */
  private think(): void {
    const s = this.support;
    if (!s) return;
    if (this.maximized && this.settings.tuckWhenMaximized) {
      this.tuckAway("maximized");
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
    let best: { to: Point; ledge: Ledge | null; takeoff: number } | null = null;
    let bestScore = -1;
    for (const l of this.spots) {
      if (s.kind === "ledge" && l.window === s.window) continue;
      // Of her own accord, only where all of her stays on screen.
      if (l.top < l.roof + H * 0.9) continue;
      const t = this.ledgeSupport(l);
      if (t.right - t.left < H * 0.3) continue;
      const rise = s.top - t.top; // positive: higher than here
      if (rise > H * 1.6 || rise < -H * 4 || Math.abs(rise) < H * 0.05) continue;
      const x = clamp(this.pos.x, t.left, t.right);
      const takeoff = clamp(x, s.left, s.right);
      const gap = Math.abs(x - takeoff);
      if (gap > H * 2.6) continue;
      const score = Math.random() + (rise > 0 ? 0.3 : 0);
      if (score > bestScore) {
        bestScore = score;
        const to = clamp(x + Math.sign(x - takeoff || 1) * H * 0.25, t.left, t.right);
        best = { to: { x: to, y: t.top }, ledge: { window: l.window, left: l.left, right: l.right, top: l.top }, takeoff };
      }
    }
    if (s.kind === "ledge") {
      // Down to the floor.
      const floor = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
      const edge = Math.random() < 0.5 ? s.left : s.right;
      const x = clamp(edge + Math.sign(edge - this.pos.x || 1) * H * 0.7, floor.left, floor.right);
      const score = Math.random() * 0.8;
      if (score > bestScore) best = { to: { x, y: floor.top }, ledge: null, takeoff: edge };
    }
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
      // Look again just before jumping: the target may have moved or gone.
      void this.refresh(true);
    } else if (step.kind === "tuck") {
      this.tuckSide = step.side;
      this.tuckReason = step.reason;
      const i = this.screenAt(this.pos.x, this.pos.y);
      const screen = this.surfaces.screens[i] ?? fallbackScreen();
      this.pos.x = this.tuckX(i);
      this.pos.y = screen.work.bottom;
      this.setSupport(this.floorOf(i));
      this.enter("tucked");
    } else if (step.kind === "sit") {
      this.enter(this.support?.kind === "ledge" ? "sit" : "rest");
    }
    return true;
  }

  /** Where a planned jump lands now, from fresh surfaces; null if it can no longer be made. */
  private jumpGoal(target: { to: Point; ledge: Ledge | null }): Point | null {
    const H = this.H;
    let to: Point;
    if (target.ledge) {
      const spot = this.spotOf(target.ledge.window, target.to.x);
      if (!spot) return null;
      const t = this.ledgeSupport(spot);
      // A window that moved keeps her landing point on it.
      const dx = spot.left - target.ledge.left === spot.right - target.ledge.right ? spot.left - target.ledge.left : 0;
      to = { x: clamp(target.to.x + dx, t.left, t.right), y: spot.top };
    } else {
      const floor = this.floorOf(this.screenAt(target.to.x, this.pos.y));
      to = { x: clamp(target.to.x, floor.left, floor.right), y: floor.top };
    }
    const rise = this.pos.y - to.y;
    if (rise > H * 1.8 || Math.abs(to.x - this.pos.x) > H * 3.2) return null;
    return to;
  }

  private launch(): void {
    const target = this.jumpTarget;
    const to = target && this.jumpGoal(target);
    if (!to) {
      // Nothing to jump to any more: shrug it off.
      this.jumpTarget = null;
      this.plan = [];
      this.enter("idle");
      this.ideaIn = 1 + Math.random() * 2;
      this.mood("surprised", 0.6);
      return;
    }
    target!.to = to;
    const g = GRAVITY * this.H;
    const apex = Math.min(this.pos.y, to.y) - this.H * 0.38;
    const up = Math.sqrt(2 * g * Math.max(1, this.pos.y - apex));
    const t1 = up / g;
    const t2 = Math.sqrt((2 * Math.max(1, to.y - apex)) / g);
    this.vel.x = (to.x - this.pos.x) / (t1 + t2);
    this.vel.y = -up;
    this.setSupport(null);
    this.enter("air");
  }

  // ------------------------------------------------------------- physics

  private stepAir(dt: number): void {
    const H = this.H;
    const g = GRAVITY * H;
    const beforeX = this.pos.x;
    const before = this.pos.y;
    this.vel.y += g * dt;
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    const screens = this.surfaces.screens;
    if (!screens.length) {
      // No screens known yet: just the fallback's floor.
      const floor = this.floorOf(-1);
      if (this.pos.y >= floor.top) this.land(floor, this.vel.y);
      return;
    }
    // Walls: the outer sides of the screens, and the gaps beside a screen
    // that sits higher or lower than its neighbor.
    const m = H * 0.2;
    let i = this.screenUnder(this.pos.x, this.pos.y);
    if (i < 0) {
      i = this.columnScreen(beforeX, before);
      const b = screens[i].bounds;
      this.pos.x = clamp(this.pos.x, b.left + m, b.right - m);
      this.vel.x *= -0.35;
    } else {
      const b = screens[i].bounds;
      const y = clamp(this.pos.y, b.top, b.bottom);
      if (this.pos.x < b.left + m && this.vel.x <= 0 && this.screenUnder(b.left - 1, y) < 0) {
        this.pos.x = b.left + m;
        this.vel.x *= -0.35;
      } else if (this.pos.x > b.right - m && this.vel.x >= 0 && this.screenUnder(b.right + 1, y) < 0) {
        this.pos.x = b.right - m;
        this.vel.x *= -0.35;
      }
    }
    const s = screens[i];
    // Ceiling: a high throw stops while her body is still mostly on screen
    // (a planned jump is aimed and needs no ceiling).
    if (!this.jumpTarget && this.vel.y < 0 && this.pos.y < s.bounds.top + H * 0.6 && this.screenHolding(this.pos.x, s.bounds.top - 1) < 0) {
      this.vel.y = 0;
    }
    if (this.vel.y <= 0) return;
    // Landing: the highest support crossed this frame under her.
    let land: Spot | null = null;
    const tolerance = H * LAND_TOLERANCE;
    const margin = H * 0.12;
    for (const l of this.spots) {
      if (l.top < before - tolerance || l.top > this.pos.y || (land && l.top >= land.top)) continue;
      const mid = (l.left + l.right) / 2;
      if (this.pos.x < Math.min(l.left + margin, mid) - H * 0.1 || this.pos.x > Math.max(l.right - margin, mid) + H * 0.1) continue;
      land = l;
    }
    if (land) {
      this.pos.y = land.top;
      this.land(this.ledgeSupport(land), this.vel.y);
      return;
    }
    // The floor of the screen she is over, or of the one she was over at the
    // start of the frame (a fast fall can pass a taskbar and the seam below it
    // in one frame).
    let floor = this.floorTop(i) <= this.pos.y ? i : -1;
    const was = this.screenUnder(beforeX, before);
    if (was >= 0 && was !== i) {
      const top = this.floorTop(was);
      if (top >= before - tolerance && top <= this.pos.y && (floor < 0 || top < this.floorTop(floor))) floor = was;
    }
    if (floor >= 0) {
      this.pos.y = this.floorTop(floor);
      this.land(this.floorOf(floor), this.vel.y);
    }
  }

  /** A screen's floor; none (Infinity) when it has no taskbar at its bottom and another screen lies below. */
  private floorTop(i: number): number {
    const s = this.surfaces.screens[i];
    if (s.work.bottom >= s.bounds.bottom - 1) {
      const below = this.screenHolding(this.pos.x, s.bounds.bottom + 1);
      if (below >= 0 && below !== i) return Infinity;
    }
    return s.work.bottom;
  }

  private land(on: Support, fallSpeed: number): void {
    const impact = fallSpeed / this.H;
    if (on.kind === "ledge" && !on.edgeKnown) {
      const piece: Spot = { window: on.window, left: on.edgeLeft, right: on.edgeRight, top: on.top, roof: 0 };
      on.cutLeft = this.cutAt(piece, on.edgeLeft, -1);
      on.cutRight = this.cutAt(piece, on.edgeRight, 1);
    }
    this.pos.x = clamp(this.pos.x, on.left, on.right);
    this.pos.y = on.top;
    this.vel.x = 0;
    this.vel.y = 0;
    this.setSupport(on);
    this.crouch = clamp(impact / 4, 0.15, 0.85);
    if (impact > 3.2) this.mood("surprised", 0.8);
    // Put gently on a window by hand: sit on its edge, legs over the side.
    this.sitAfterLanding = this.placedByHand && on.kind === "ledge";
    this.placedByHand = false;
    this.enter("land");
    this.jumpTarget = null;
    this.relayoutIfScreenChanged();
  }

  private stepHeld(dt: number): void {
    const H = this.H;
    // The grip eases under the pointer.
    const k = Math.exp(-7 * dt);
    this.grabOffset.x *= k;
    this.grabOffset.y = this.grabOffset.y * k + -0.03 * H * (1 - k);
    const x = this.cursor.x - this.grabOffset.x;
    const y = this.cursor.y - this.grabOffset.y;
    const vx = (x - this.pos.x) / dt;
    this.vel.x = vx;
    this.vel.y = (y - this.pos.y) / dt;
    this.pos.x = x;
    this.pos.y = y;
    // A pendulum from the grip: the feet trail the grip's acceleration. The
    // grip's speed is smoothed first, so uneven pointer reports (two in one
    // frame, none in the next) do not shake her.
    const smooth = 1 - Math.exp(-dt / 0.05);
    const gripVel = this.gripVel + (vx - this.gripVel) * smooth;
    const acc = clamp((gripVel - this.gripVel) / dt, -60 * H, 60 * H);
    this.gripVel = gripVel;
    const L = 0.55 * H;
    const g = GRAVITY * H;
    this.swingVel += (-(g / L) * Math.sin(this.swing) - 3.2 * this.swingVel - (acc / L) * Math.cos(this.swing) * SWING_GAIN) * dt;
    this.swing += this.swingVel * dt;
    if (Math.abs(this.swing) > 1.1) {
      this.swing = Math.sign(this.swing) * 1.1;
      this.swingVel *= -0.3;
    }
    const shaking = Math.abs(this.swingVel) > 5;
    if (this.modeTime > 0.7 && this.moodUntil < this.time) this.mood(shaking ? "sad" : "relaxed", 0.4);
    // Held still above a window's top (or with her feet just inside it): she
    // looks down at where she would land, so a drop there feels intended.
    this.hovering = false;
    if (this.time - this.cursorMovedAt > 0.3) {
      const feet = this.pos.y + H * this.body.grip;
      let best: Spot | null = null;
      for (const s of this.spots) {
        if (s.top < feet - H * DROP_REACH || s.top > feet + H * 0.8 || this.pos.x < s.left || this.pos.x > s.right) continue;
        if (!best || s.top < best.top) best = s;
      }
      if (best) {
        this.hoverAt.x = this.pos.x;
        this.hoverAt.y = best.top;
        this.hovering = true;
      }
    }
  }

  // ------------------------------------------------------------- frame

  tick(dt: number): void {
    // A zero or broken frame time would divide by zero below.
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    this.lastDt = dt;
    this.time += dt;
    this.modeTime += dt;
    this.hopCooldown -= dt;
    this.reachCooldown -= dt;
    this.chaseCooldown -= dt;
    if (this.mode === "hidden") return;
    if (this.mode === "air" || this.mode === "crouch" || this.time - this.surfacesAt > 2.5) void this.refresh();
    this.trackPointer(dt);
    this.step(dt);
    this.interact(dt);
    this.compose();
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
    const across = clamp((this.pos.x - s.work.left) / (s.work.right - s.work.left), 0, 1);
    // Only when she really moved: it is written to disk.
    if (this.saved && this.saved.screen === i && Math.abs(this.saved.across - across) < 0.01) return;
    this.saved = { screen: i, across };
    this.desktop.save({ screen: i, across });
  }

  private step(dt: number): void {
    const H = this.H;
    // Standing modes need something to stand on.
    if (!this.support && this.mode !== "air" && this.mode !== "held" && this.mode !== "hidden") this.fall();
    switch (this.mode) {
      case "idle":
        this.ideaIn -= dt;
        if (this.ideaIn <= 0 && !this.nextStep()) this.think();
        break;
      case "walk": {
        const s = this.support!;
        const target = clamp(this.walkTo, s.left, s.right);
        const dx = target - this.pos.x;
        const speed = (this.walkFast ? 1.25 : WALK_SPEED) * H;
        const stepX = Math.sign(dx) * Math.min(Math.abs(dx), speed * dt);
        this.pos.x += stepX;
        this.walkPhase = (this.walkPhase + (Math.abs(stepX) / (STRIDE * H)) * Math.PI * 2) % (Math.PI * 64);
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
          if (this.sitAfterLanding && this.support?.kind === "ledge" && !this.plan.length) {
            this.enter("sit");
            this.ideaIn = 18 + Math.random() * 40;
          } else {
            this.enter("idle");
            this.ideaIn = this.plan.length ? 0.2 : 1.5 + Math.random() * 3;
          }
          this.sitAfterLanding = false;
        }
        break;
      case "held":
        this.stepHeld(dt);
        break;
      default:
        break;
    }
    if (this.mode === "held" || this.mode === "air") this.relayoutIfScreenChanged();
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
    if (this.samplesNew) {
      this.samplesNew = false;
      this.pointerVelocity(this.cursorVel);
      // Turns in direction tell a wiggle (teasing) from a pointer going somewhere.
      const fast = this.H * 0.8;
      const dx = this.cursorVel.x > fast ? 1 : this.cursorVel.x < -fast ? -1 : 0;
      const dy = this.cursorVel.y > fast ? 1 : this.cursorVel.y < -fast ? -1 : 0;
      if (dx !== 0) {
        if (this.wiggleX !== 0 && dx !== this.wiggleX) this.turnedAt = this.time;
        this.wiggleX = dx;
      }
      if (dy !== 0) {
        if (this.wiggleY !== 0 && dy !== this.wiggleY) this.turnedAt = this.time;
        this.wiggleY = dy;
      }
    } else if (this.time - this.cursorMovedAt > 0.15) {
      // No reports: the pointer stopped.
      const k = Math.exp(-10 * dt);
      this.cursorVel.x *= k;
      this.cursorVel.y *= k;
    }
  }

  private headCss(): { x: number; y: number; r: number } {
    return this.body.head();
  }

  private headScreen(): { x: number; y: number; r: number } {
    const h = this.body.head();
    this.headAt.x = this.win.x + h.x * this.scale;
    this.headAt.y = this.win.y + h.y * this.scale;
    this.headAt.r = h.r * this.scale;
    return this.headAt;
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

    // Playing: a pointer wiggled fast near her makes her chase it along her support.
    const speed = Math.hypot(this.cursorVel.x, this.cursorVel.y);
    const seated = this.mode === "sit" || this.mode === "rest";
    const canPlay =
      this.settings.play && this.support && (this.mode === "idle" || this.mode === "walk" || seated) && !patting;
    const teasing = this.time - this.turnedAt < 1.2;
    if (canPlay && nearBody && teasing && speed > H * 1.4) this.excitement = Math.min(1.5, this.excitement + (speed / (H * 3)) * dt * 2);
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
        this.vel.x = dx * 1.5;
        this.vel.y = -2.5 * H;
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
      // The hit test can read a pixel back from the GPU: not every frame.
      if (!this.hits(c)) {
        this.gesture("reach", 1.8);
        this.reachCooldown = 9;
      } else this.reachCooldown = 1.5;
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

  private compose(): void {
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
    const c = this.mode === "held" && this.hovering ? this.hoverAt : this.cursor;
    const near = Math.abs(c.x - this.pos.x) < this.H * 3.2 && Math.abs(c.y - this.pos.y) < this.H * 2.6;
    if (near && this.mode !== "nap") {
      this.lookAt.x = (c.x - this.win.x) / this.scale;
      this.lookAt.y = (c.y - this.win.y) / this.scale;
      m.look = this.lookAt;
    } else m.look = null;
  }

  private placeWindow(): void {
    const x = Math.round(this.pos.x - this.win.w * ANCHOR_X);
    const y = Math.round(this.pos.y - this.H * ANCHOR_Y);
    if (x === this.placed.x && y === this.placed.y) return;
    if (!Number.isNaN(this.placed.x)) this.body.carry((x - this.placed.x) / this.scale, (y - this.placed.y) / this.scale);
    this.placed.x = x;
    this.placed.y = y;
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
    return this.mode !== "idle" && this.mode !== "sit" && this.mode !== "rest" && this.mode !== "nap" && this.mode !== "tucked" && this.mode !== "hidden";
  }

  get hidden(): boolean {
    return this.mode === "hidden";
  }
}

function sameScreens(a: Screen[], b: Screen[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const p = a[i];
    const q = b[i];
    if (
      p.scale !== q.scale ||
      p.bounds.left !== q.bounds.left ||
      p.bounds.top !== q.bounds.top ||
      p.bounds.right !== q.bounds.right ||
      p.bounds.bottom !== q.bounds.bottom ||
      p.work.left !== q.work.left ||
      p.work.top !== q.work.top ||
      p.work.right !== q.work.right ||
      p.work.bottom !== q.work.bottom
    )
      return false;
  }
  return true;
}

function fallbackScreen(): Screen {
  const ratio = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const w = (window.screen?.width || 1920) * ratio;
  const h = (window.screen?.height || 1080) * ratio;
  return { bounds: { left: 0, top: 0, right: w, bottom: h }, work: { left: 0, top: 0, right: w, bottom: h }, scale: ratio };
}
