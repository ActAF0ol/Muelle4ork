// Development page: companions on a fake 1600×900 desktop, driven by a script
// and stepped in fixed time, so a preview can be recorded frame by frame.
// Query: models=cutegirl,plu,kuro  seed=7
// scene=preview059 plays the 0.1.59 showcase instead (see the end of this file's set-up).

import { Brain } from "../brain";
import { Effects } from "../fx";
import { loadVrm, VrmBody } from "../vrm/body";
import {
  DEFAULT_SETTINGS,
  type CompanionSettings,
  type Desktop,
  type DesktopEvents,
  type Ledge,
  type Screen,
  type Surfaces,
} from "../desktop";
import type { Body, Point } from "../types";

const q = new URLSearchParams(location.search);
const preview = q.get("scene") === "preview059";

// Repeatable "random" choices.
let seed = Number(q.get("seed") ?? 7) || 7;
Math.random = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

// scene=preview059: a random stream for each companion's brain and one for its
// body, so the showcase plays out the same when the pose code changes (blinks
// draw from the body's stream). Stream 0 is shared (set-up, async refreshes).
// seeds=a,b,c,d overrides the brain streams, to tune the showcase.
const streams: number[] = [seed];
let stream = 0;
const brainSeeds = (q.get("seeds") ?? "").split(",").map(Number);
function streamSeed(ix: number): number {
  const own = ix % 2 === 1 ? brainSeeds[(ix - 1) / 2] : NaN;
  return Number.isFinite(own) && own > 0 ? own : 1 + ((seed * 48271 + ix * 7907) % 2147483645);
}
function inStream<T>(ix: number, fn: () => T): T {
  const was = stream;
  stream = ix;
  streams[ix] ??= streamSeed(ix);
  try {
    return fn();
  } finally {
    stream = was;
  }
}
if (preview) {
  Math.random = () => {
    const s = (streams[stream] * 16807) % 2147483647;
    streams[stream] = s;
    return (s - 1) / 2147483646;
  };
}

// Timers on simulated time, so effects last as long as they would live.
let simMs = 0;
let timers: { at: number; fn: () => void }[] = [];
(window as unknown as { setTimeout: unknown }).setTimeout = (fn: () => void, ms = 0) => {
  timers.push({ at: simMs + ms, fn });
  return 0;
};

const desk = document.getElementById("desk")!;
const cursorEl = document.getElementById("cursor")!;
const caption = document.getElementById("caption")!;

const SCREEN: Screen = {
  bounds: { left: 0, top: 0, right: 1600, bottom: 900 },
  work: { left: 0, top: 30, right: 1600, bottom: 900 },
  scale: 1,
};
/** scene=preview059: a second monitor to the right, floors level, so she can walk over. */
const SCREEN_B: Screen = {
  bounds: { left: 1600, top: 0, right: 2800, bottom: 900 },
  work: { left: 1600, top: 0, right: 2800, bottom: 900 },
  scale: 1,
};
// ------------------------------------------------------------------ scene=preview059 set-up
// The 0.1.59 showcase is framed like a product video: the desktop a little smaller,
// captions in a strip below it, and a camera that pulls back to show both monitors.

/** Where each character drops in (share of monitor A's width) and how lively she is. */
const PREVIEW_CAST: Record<string, { across: number; activity: number; clock: number }> = {
  cutegirl: { across: 0.55, activity: 0.35, clock: 30 },
  chloe: { across: 0.25, activity: 0.7, clock: 400 },
  plu: { across: 0.9, activity: 0.2, clock: 400 },
  kuro: { across: 0.74, activity: 0.6, clock: 400 },
};

/** The brain's own state, which the showcase reads and nudges (a dev page only). */
interface BrainInside {
  time: number;
  mode: string;
  plan: unknown[];
  ideaIn: number;
  pos: Point;
  support: { kind: string; window?: number; left: number; right: number } | null;
  hopCooldown: number;
  settings: CompanionSettings;
  gestureName: string;
  gestureUntil: number;
  ambient: boolean;
  inspecting: number;
  settled(): boolean;
  ambientGesture(name: string, seconds: number): void;
  planTravel(): boolean;
  phrase(text: string, prompted: boolean): boolean;
  inspect(l: Ledge): void;
  calm(): boolean;
  enter(mode: string): void;
  hopTarget(only?: number): { to: Point; ledge: Ledge | null; takeoff: number } | null;
}
function inside(c: Companion): BrainInside {
  return c.brain as unknown as BrainInside;
}

const pvLog: string[] = [];
function pvSay(what: string): void {
  pvLog.push(`${(simMs / 1000).toFixed(2)} ${what}`);
}

let panel: HTMLElement | null = null;

function previewStage(): void {
  const style = document.createElement("style");
  style.textContent = `
    html, body { background: radial-gradient(90% 120% at 50% 0%, #1b2246 0%, #0b0e1f 70%); }
    #desk { width: 2800px; transform-origin: 0 0; border-radius: 14px; box-shadow: 0 20px 60px rgb(0 0 0 / .55), 0 0 0 1px rgb(255 255 255 / .08);
      background-size: 1600px 900px; background-repeat: no-repeat; background-color: #141b3d; }
    #desk::before { right: 1200px; }
    .menubar { right: 1200px; }
    .monitor-b { position: absolute; left: 1600px; top: 0; width: 1200px; height: 900px;
      background: radial-gradient(110% 90% at 80% 10%, #6a5bd6 0%, #43379c 40%, #231d5c 78%, #17133d 100%); }
    .monitor-b::after { content: ""; position: absolute; inset: 0; background: radial-gradient(50% 45% at 25% 80%, rgb(255 170 120 / .3), transparent 70%); }
    .bezel { position: absolute; left: 1596px; top: 0; width: 8px; height: 900px; background: #0a0c18; z-index: 4; }
    #caption { position: absolute; left: 50%; bottom: 16px; top: auto; font: 600 21px "Segoe UI", system-ui, sans-serif; padding: 9px 22px; border-radius: 20px;
      background: rgb(255 255 255 / .1); box-shadow: inset 0 0 0 1px rgb(255 255 255 / .16); white-space: nowrap; }
    .pv-tag { position: absolute; left: 75px; bottom: 25px; color: rgb(255 255 255 / .55); font: 600 14px "Segoe UI", system-ui, sans-serif; letter-spacing: .3px; }
    .pv-tag b { color: #fff; }
    #pv-panel { position: absolute; left: 1130px; top: 60px; width: 400px; height: 150px; z-index: 6; border-radius: 12px; opacity: 0;
      background: rgb(30 33 52 / .92); color: #e9ebf5; font: 14px "Segoe UI", system-ui, sans-serif; box-shadow: 0 18px 50px rgb(0 0 0 / .45), 0 0 0 1px rgb(255 255 255 / .1); }
    #pv-panel .t { position: absolute; left: 20px; top: 14px; font-weight: 700; font-size: 15px; }
    #pv-panel .r1, #pv-panel .r2 { position: absolute; left: 20px; right: 20px; height: 36px; display: flex; align-items: center; }
    #pv-panel .r1 { top: 48px; } #pv-panel .r2 { top: 96px; }
    #pv-panel .tog { position: absolute; right: 0; width: 44px; height: 24px; border-radius: 12px; background: #4a4f68; }
    #pv-panel .tog i { position: absolute; left: 3px; top: 3px; width: 18px; height: 18px; border-radius: 9px; background: #fff; }
    #pv-panel .track { position: absolute; left: 110px; width: 180px; height: 6px; border-radius: 3px; background: #4a4f68; }
    #pv-panel .fill { position: absolute; left: 0; top: 0; height: 6px; border-radius: 3px; background: #ff7fb0; }
    #pv-panel .thumb { position: absolute; top: -6px; width: 18px; height: 18px; margin-left: -9px; border-radius: 9px; background: #fff; box-shadow: 0 1px 4px rgb(0 0 0 / .4); }
    #pv-panel .val { position: absolute; right: 0; font-weight: 600; }
  `;
  document.head.append(style);
  const b = document.createElement("div");
  b.className = "monitor-b";
  const bezel = document.createElement("div");
  bezel.className = "bezel";
  desk.prepend(b);
  desk.append(bezel);
  document.body.append(caption);
  const tag = document.createElement("div");
  tag.className = "pv-tag";
  tag.innerHTML = "<b>Muelle 0.1.59</b> · desktop companions";
  document.body.append(tag);
  panel = document.createElement("div");
  panel.id = "pv-panel";
  panel.innerHTML = `<div class="t">Companions</div>
    <div class="r1">See-through<div class="tog"><i></i></div></div>
    <div class="r2">Opacity<div class="track"><div class="fill"></div><div class="thumb"></div></div><span class="val"></span></div>`;
  desk.append(panel);
}

function previewCompanion(index: number, name: string, body: Body, desktop: FakeDesktop, fx: Effects): void {
  // As main.ts does: see-through fades the character and her shadow together; hearts and bubbles stay solid.
  const look = document.createElement("div");
  look.append(body.element);
  look.style.transition = "opacity .2s ease";
  desktop.container.append(look, fx.element);
  const cast = PREVIEW_CAST[name];
  const settings: CompanionSettings = { ...DEFAULT_SETTINGS, activity: cast?.activity ?? 0.5, travel: 0 };
  const brain = new Brain(body, desktop, fx, settings, index);
  const c: Companion = { brain, body, desktop, name, look };
  companions.push(c);
  body.element.style.filter = "drop-shadow(-16px 6px 7px rgb(0 0 0 / .3))";
  // Her clock starts later in the day, so phrases are not all held back as on a fresh
  // start; the star's starts early, so her first one is the pat's.
  inside(c).time = cast?.clock ?? 400;
  // Blinks and the like draw from the body's own stream.
  const update = body.update.bind(body);
  body.update = (dt, motion) => inStream(2 + 2 * index, () => update(dt, motion));
  // What she shows, for the dry-run log.
  const bubble = fx.bubble.bind(fx);
  fx.bubble = (text, detail, at, cute) => {
    if (text) pvSay(`${name} says "${text}"`);
    bubble(text, detail, at, cute);
  };
  const wonder = fx.wonder.bind(fx);
  fx.wonder = (at) => {
    pvSay(`${name} ?`);
    wonder(at);
  };
  const bang = fx.bang.bind(fx);
  fx.bang = (at) => {
    pvSay(`${name} !`);
    bang(at);
  };
}

if (preview) previewStage();

interface FakeWindow {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  el: HTMLElement;
}

const windows: FakeWindow[] = []; // front first

function addWindow(id: number, x: number, y: number, w: number, h: number, title: string, dark = false): FakeWindow {
  const el = document.createElement("div");
  el.className = `win${dark ? " dark" : ""}`;
  el.innerHTML = `<div class="bar">${title}<span class="dots">—&nbsp;&nbsp;▢&nbsp;&nbsp;✕</span></div><div class="content">
    <div class="line" style="width:62%"></div><div class="line" style="width:88%"></div><div class="line" style="width:74%"></div>
    <div class="line" style="width:81%"></div><div class="line" style="width:55%"></div></div>`;
  desk.append(el);
  const win = { id, x, y, w, h, el };
  windows.push(win);
  layoutWindow(win);
  return win;
}

function layoutWindow(win: FakeWindow): void {
  Object.assign(win.el.style, { left: `${win.x}px`, top: `${win.y}px`, width: `${win.w}px`, height: `${win.h}px` });
  win.el.style.zIndex = String(4 - windows.indexOf(win));
}

function ledges(): Ledge[] {
  const out: Ledge[] = [];
  windows.forEach((win, i) => {
    let pieces: [number, number][] = [[win.x, win.x + win.w]];
    for (const above of windows.slice(0, i)) {
      if (above.y > win.y || above.y + above.h <= win.y) continue;
      const a = above.x;
      const b = above.x + above.w;
      pieces = pieces.flatMap(([l, r]): [number, number][] =>
        b <= l || a >= r ? [[l, r]] : ([[l, Math.min(r, a)], [Math.max(l, b), r]] as [number, number][]).filter(([x, y]) => y - x > 0),
      );
    }
    for (const [left, right] of pieces) if (right - left >= 80) out.push({ window: win.id, left, right, top: win.y });
  });
  return out;
}

type Handlers = { [K in keyof DesktopEvents]?: DesktopEvents[K][] };

class FakeDesktop implements Desktop {
  readonly container = document.createElement("div");
  private readonly handlers: Handlers = {};
  following: number | null = null;

  constructor() {
    this.container.className = "companion";
    desk.append(this.container);
  }

  async surfaces(): Promise<Surfaces> {
    return { screens: preview ? [SCREEN, SCREEN_B] : [SCREEN], ledges: ledges() };
  }
  place(x: number, y: number, width: number, height: number): void {
    Object.assign(this.container.style, { transform: `translate(${x}px, ${y}px)`, width: `${width}px`, height: `${height}px` });
  }
  show(visible: boolean): void {
    this.container.style.display = visible ? "" : "none";
  }
  catchPointer(): void {}
  follow(window: number | null): void {
    this.following = window;
  }
  menu(): void {}
  save(): void {}
  status(): void {}
  social(): void {}
  on<K extends keyof DesktopEvents>(event: K, handler: DesktopEvents[K]): void {
    ((this.handlers[event] ??= []) as DesktopEvents[K][]).push(handler);
  }
  emit<K extends keyof DesktopEvents>(event: K, ...args: Parameters<DesktopEvents[K]>): void {
    for (const h of this.handlers[event] ?? []) (h as (...a: Parameters<DesktopEvents[K]>) => void)(...args);
  }
}

interface Companion {
  brain: Brain;
  body: Body;
  desktop: FakeDesktop;
  /** scene=preview059 only. */
  name?: string;
  look?: HTMLElement;
}

const companions: Companion[] = [];

// Kuro is bundled when her body exists.
const catModules = import.meta.glob("../cat/body.ts");

async function makeBody(name: string): Promise<Body> {
  if (name === "kuro") {
    const load = catModules["../cat/body.ts"];
    if (!load) throw new Error("Kuro's body is not there yet");
    const mod = (await load()) as { CatBody: new () => Body };
    return new mod.CatBody();
  }
  return new VrmBody(await loadVrm(`/dev-models/${name}.vrm`));
}

const winA = preview ? addWindow(1, 90, 390, 620, 410, "Browser — muelle.app") : addWindow(1, 150, 330, 700, 470, "Browser — muelle.app");
if (preview) {
  addWindow(2, 1000, 560, 400, 240, "Notes", true);
  addWindow(4, 2250, 440, 480, 360, "Music");
} else addWindow(2, 980, 470, 460, 330, "Notes", true);

const names = (q.get("models") ?? "cutegirl").split(",").filter(Boolean);
for (const [index, name] of names.entries()) {
  const body = await makeBody(name);
  const desktop = new FakeDesktop();
  const fx = new Effects();
  if (preview) {
    previewCompanion(index, name, body, desktop, fx);
    continue;
  }
  desktop.container.append(body.element, fx.element);
  const brain = new Brain(body, desktop, fx, { ...DEFAULT_SETTINGS }, index);
  companions.push({ brain, body, desktop });
  body.element.style.filter = "drop-shadow(-16px 6px 7px rgb(0 0 0 / .3))";
}
const across = [0.66, 0.3, 0.86, 0.48];
if (preview) {
  // One after another, each in its own random stream.
  for (const [i, c] of companions.entries()) {
    stream = 1 + 2 * i;
    streams[stream] ??= streamSeed(stream);
    await c.brain.start({ screen: 0, across: PREVIEW_CAST[c.name ?? ""]?.across ?? across[i] ?? 0.5 });
    stream = 0;
  }
} else await Promise.all(companions.map((c, i) => c.brain.start({ screen: 0, across: across[i] ?? 0.5 })));

// ------------------------------------------------------------------ script

const cur: Point = { x: 1700, y: 640 };
let buttons = 0;
let lastSent = { x: NaN, y: NaN, b: -1 };

const main = companions[0];
const H = () => main.brain.window.h / 2.15;
const headOf = (c: Companion = main) => {
  const h = c.body.head();
  return { x: c.brain.window.x + h.x, y: c.brain.window.y + h.y, r: h.r };
};
const chestOf = (c: Companion = main) => {
  const h = headOf(c);
  return { x: h.x, y: h.y + h.r * 2.3 };
};

interface Task {
  begin?: () => void;
  /** Returns true when finished. */
  update: (dt: number, t: number) => boolean;
}

const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);

function moveTo(target: () => Point, seconds: number, track = false): Task {
  let from: Point = { x: 0, y: 0 };
  let to: Point = { x: 0, y: 0 };
  return {
    begin: () => {
      from = { ...cur };
      to = target();
    },
    update: (_dt, t) => {
      if (track) to = target();
      const u = ease(Math.min(1, t / seconds));
      cur.x = from.x + (to.x - from.x) * u;
      cur.y = from.y + (to.y - from.y) * u - Math.sin(u * Math.PI) * 24;
      return t >= seconds;
    },
  };
}

const wait = (seconds: number): Task => ({ update: (_dt, t) => t >= seconds });
const run = (fn: () => void): Task => ({ begin: fn, update: () => true });

function rub(seconds: number, who: Companion = main): Task {
  let base: Point = { x: 0, y: 0 };
  return {
    begin: () => {
      const h = headOf(who);
      base = { x: h.x, y: h.y - h.r * 0.55 };
    },
    update: (_dt, t) => {
      const h = headOf(who);
      base.x += (h.x - base.x) * 0.2;
      cur.x = base.x + Math.sin(t * Math.PI * 2 * 2.4) * h.r * 0.85;
      cur.y = base.y + Math.cos(t * Math.PI * 2 * 4.8) * h.r * 0.12;
      return t >= seconds;
    },
  };
}

function wiggle(seconds: number): Task {
  let cx = 0;
  return {
    begin: () => (cx = chestOf().x),
    update: (_dt, t) => {
      const c = chestOf();
      cx += (c.x - cx) * 0.03;
      cur.x = cx + Math.sin(t * 5.5) * H() * 0.9 + Math.sin(t * 13) * H() * 0.12;
      cur.y = c.y + H() * 0.1 + Math.sin(t * 9) * H() * 0.08;
      return t >= seconds;
    },
  };
}

function press(): Task {
  return { begin: () => { buttons = 1; sendCursor(); main.brain.pointerDown({ ...cur }, 0); }, update: () => true };
}
function release(): Task {
  return { begin: () => { buttons = 0; sendCursor(); main.brain.pointerUp({ ...cur }); }, update: () => true };
}
function click(): Task[] {
  return [press(), wait(0.08), release()];
}

function moveWindow(win: FakeWindow, dx: number, dy: number, seconds: number): Task {
  let from = { x: 0, y: 0 };
  return {
    begin: () => (from = { x: win.x, y: win.y }),
    update: (_dt, t) => {
      const u = ease(Math.min(1, t / seconds));
      win.x = Math.round(from.x + dx * u);
      win.y = Math.round(from.y + dy * u);
      layoutWindow(win);
      for (const c of companions) {
        if (c.desktop.following === win.id) c.desktop.emit("ledge", { window: win.id, left: win.x, right: win.x + win.w, top: win.y });
      }
      return t >= seconds;
    },
  };
}

function say(text: string): Task {
  return run(() => {
    caption.textContent = text;
    caption.style.opacity = text ? "1" : "0";
  });
}

const idleAll = (seconds: number) => run(() => companions.forEach((c) => c.desktop.emit("idle", seconds)));

// ------------------------------------------------------------------ scene=preview059 script
// About 44 s: drop in, idle gestures on each base (standing, on a window's edge, on the
// floor), a pointer hello, a pat, a window that opens, a trip to the second monitor,
// see-through with the opacity slider, and a welcome back. Most of it is the brain's own
// doing; the cues below only pick the moment (and the idle gesture) for the camera.

const sceneTime = () => simMs / 1000;
const byName = (name: string) => companions.find((c) => c.name === name);
const star = () => byName("cutegirl") ?? main;
const streamOf = (c: Companion) => 1 + 2 * companions.indexOf(c);

interface Cue {
  at: number;
  until: number;
  /** Returns false to try again next frame (until `until`). */
  fn: () => boolean | void;
  done: boolean;
}
const cues: Cue[] = [];
function cue(at: number, fn: () => boolean | void, patience = 0): void {
  cues.push({ at, until: at + patience, fn, done: false });
}

function caption2(at: number, text: string): void {
  cue(at, () => {
    caption.textContent = text;
    caption.style.opacity = text ? "1" : "0";
  });
}

/** An idle gesture of hers at about this time, once she is settled on one of these bases. */
function idleCue(at: number, who: string, gesture: string, seconds: number, modes: string[]): void {
  cue(
    at,
    () => {
      const c = byName(who);
      if (!c) return true;
      const b = inside(c);
      if (!modes.includes(b.mode) || !b.settled() || !(b.ambient || b.gestureName === "none" || b.gestureUntil < b.time)) return false;
      inStream(streamOf(c), () => b.ambientGesture(gesture, seconds));
      b.ideaIn = Math.max(b.ideaIn, seconds + 0.8);
      pvSay(`${who} cue ${gesture}`);
      return true;
    },
    3,
  );
}

/** Sits her down where she is (a window's edge or the floor), for the opening. */
function sitCue(at: number, who: string): void {
  cue(
    at,
    () => {
      const c = byName(who);
      if (!c) return true;
      const b = inside(c);
      if (b.mode !== "idle" || !b.support || b.plan.length) return false;
      inStream(streamOf(c), () => c.brain.suggest("sit"));
      const now: string = inside(c).mode;
      return now === "sit" || now === "rest";
    },
    4,
  );
}

/** A window that opens in front of the others (the curiosity beat). */
function openWindow(id: number, x: number, y: number, w: number, h: number, title: string): FakeWindow {
  const win = addWindow(id, x, y, w, h, title);
  // In front of the others.
  windows.splice(windows.indexOf(win), 1);
  windows.unshift(win);
  for (const other of windows) layoutWindow(other);
  win.el.animate([{ opacity: 0, transform: "scale(.94)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: "ease-out" });
  return win;
}

// Camera: the desktop framed above the caption strip, or pulled back on both monitors.
const FRAMED = { s: 0.9067, tx: 75, ty: 10 };
const WIDE = { s: 1520 / 2800, tx: 40, ty: (830 - (900 * 1520) / 2800) / 2 };
let camFrom = FRAMED;
let camTo = FRAMED;
let camAt = 0;
let camFor = 1;
function camera(at: number, to: typeof FRAMED, seconds: number): void {
  cue(at, () => {
    camFrom = camTo;
    camTo = to;
    camAt = at;
    camFor = seconds;
  });
}

// The settings panel: see-through toggle, then the opacity slider.
const pv = { panel: 0, panelTo: 0, on: false, opacity: 0.6 };
const PANEL = { x: 1130, y: 60, track: 1130 + 20 + 110, trackW: 180 };
const togglePoint = (): Point => ({ x: PANEL.x + 400 - 20 - 22, y: PANEL.y + 48 + 18 });
const thumbPoint = (opacity: number): Point => ({ x: PANEL.track + ((opacity - 0.2) / 0.7) * PANEL.trackW, y: PANEL.y + 96 + 18 });

function slide(to: number, seconds: number): Task {
  let from = 0;
  return {
    begin: () => (from = pv.opacity),
    update: (_dt, t) => {
      pv.opacity = from + (to - from) * ease(Math.min(1, t / seconds));
      const p = thumbPoint(pv.opacity);
      cur.x = p.x;
      cur.y = p.y;
      return t >= seconds;
    },
  };
}
const until = (time: number): Task => ({ update: () => sceneTime() >= time });
const jump = (p: Point): Task => run(() => Object.assign(cur, p));
const button = (down: boolean, then?: () => void): Task =>
  run(() => {
    buttons = down ? 1 : 0;
    then?.();
  });

function previewScript(): Task[] {
  const H0 = () => star().brain.window.h / 2.15;
  // ---- cues on the clock
  caption2(0.3, "New in 0.1.59: cute, curious companions");
  sitCue(1.4, "chloe");
  sitCue(1.4, "kuro");
  sitCue(1.4, "plu");
  cue(1.4, () => {
    // The star stays put (idle gestures only) until her trip at the end.
    const b = inside(star());
    if (b.mode !== "idle") return false;
    b.ideaIn = 40;
  }, 4);
  idleCue(2.3, "cutegirl", "heart", 3, ["idle"]);
  idleCue(2.5, "chloe", "kick", 4.2, ["sit"]);
  idleCue(2.9, "plu", "hug", 3.4, ["rest"]);
  cue(4.6, () => {
    const c = byName("plu");
    if (c && inStream(streamOf(c), () => inside(c).phrase("Kawaii ne~", false))) pvSay("plu phrase cue");
  });
  caption2(4.5, "Little loving habits while you work");
  idleCue(5.6, "cutegirl", "peace", 2.4, ["idle"]);
  idleCue(6.6, "plu", "chin", 3.2, ["rest"]);
  idleCue(6.9, "chloe", "chin", 3.4, ["sit"]);
  idleCue(8.2, "cutegirl", "sway", 2.2, ["idle"]);
  idleCue(9.9, "plu", "sway", 3.2, ["rest"]);
  idleCue(10.4, "chloe", "sway", 3.0, ["sit"]);
  caption2(10.4, "Bring the pointer near: a happy hello");
  caption2(14.0, "Rub her head: hearts, and \u201cMeccha kawaii!\u201d");
  caption2(19.3, "Curious: a new window? She goes to see");
  cue(19.6, () => {
    openWindow(3, 200, 480, 340, 240, "Photos");
    pvSay("Photos opens");
  });
  cue(21.4, () => {
    // Nobody went over for a look (it is a coin toss): the one on the floor farthest away goes.
    if (companions.some((c) => inside(c).inspecting === 3 || inside(c).support?.window === 3)) return;
    const c = ["plu", "cutegirl", "kuro", "chloe"].map(byName).find((x) => x && inside(x).settled());
    if (!c) return;
    inStream(streamOf(c), () => inside(c).inspect({ window: 3, left: 200, right: 540, top: 480 }));
    pvSay(`${c.name} inspect cue`);
  });
  idleCue(23.0, "cutegirl", "search", 2.6, ["idle"]);
  idleCue(25.8, "cutegirl", "tilt", 2.2, ["idle"]);
  caption2(26.8, "Hops from window to window");
  cue(27.0, () => hopCue("chloe", 2));
  cue(27.9, () => hopCue("kuro", 1));
  caption2(29.7, "See-through: fade them with the opacity slider");
  cue(29.7, () => void (pv.panelTo = 1));
  cue(35.0, () => void (pv.panelTo = 0));
  caption2(35.3, "Back after a break? \u201cOkaeri~!\u201d");
  cue(35.1, () => companions.forEach((c) => inStream(streamOf(c), () => c.desktop.emit("idle", 120))));
  cue(35.4, () => companions.forEach((c) => inStream(streamOf(c), () => c.desktop.emit("idle", 0.5))));
  caption2(38.4, "\u2026and she visits your other monitor");
  camera(38.4, WIDE, 1.3);
  cue(
    38.6,
    () => {
      // Whoever is on the floor and calm, the star first.
      const c = ["cutegirl", "plu", "chloe", "kuro"]
        .map(byName)
        .find((x) => x && inside(x).support?.kind === "floor" && ["idle", "rest", "sit"].includes(inside(x).mode));
      if (!c) return false;
      const b = inside(c);
      return inStream(streamOf(c), () => {
        c.brain.suggest("stand");
        if (!b.planTravel()) return false;
        b.ideaIn = 0;
        pvSay(`${c.name} travels`);
        return true;
      });
    },
    3,
  );

  // ---- the pointer
  return [
    jump({ x: 3000, y: -200 }),
    until(10.6),
    jump({ x: 1640, y: 760 }),
    moveTo(() => ({ x: headOf(star()).x + H0() * 0.55, y: chestOf(star()).y }), 1.4),
    moveTo(() => ({ x: cur.x + 30, y: cur.y - 18 }), 1.0),
    until(14.1),
    moveTo(() => ({ x: headOf(star()).x, y: headOf(star()).y - headOf(star()).r * 0.55 }), 0.6, true),
    rub(4.8, star()),
    // Unhurried from here on: a fast pointer that turns back reads as teasing, and they chase it.
    moveTo(() => ({ x: cur.x - 60, y: 960 }), 1.2),
    until(29.6),
    jump({ x: 1720, y: 160 }),
    until(30.0),
    moveTo(togglePoint, 1.2),
    button(true),
    wait(0.1),
    button(false, () => (pv.on = true)),
    moveTo(() => thumbPoint(pv.opacity), 0.3),
    button(true),
    slide(0.35, 1.0),
    wait(0.5),
    slide(0.8, 0.7),
    button(false),
    wait(0.15),
    moveTo(togglePoint, 0.6),
    button(true),
    wait(0.1),
    button(false, () => (pv.on = false)),
    moveTo(() => ({ x: 1720, y: 140 }), 1.2),
    // Away for the welcome back (the idle reports bring it on) and out of the wide shot.
    until(37.6),
    jump({ x: 3000, y: -200 }),
    until(45.6),
  ];
}

/** A hop to that window if she can make it from where she is, else wherever she likes. */
function hopCue(who: string, to: number): void {
  const c = byName(who);
  if (!c) return;
  inStream(streamOf(c), () => {
    const b = inside(c);
    const s = b.support;
    const hop = s && b.calm() ? b.hopTarget(to) : null;
    if (!s || !hop) {
      c.brain.suggest("hop");
      return;
    }
    b.plan = [
      { kind: "walk", x: Math.min(s.right, Math.max(s.left, hop.takeoff)) },
      { kind: "jump", to: hop.to, ledge: hop.ledge },
    ];
    b.enter("idle");
    b.ideaIn = 0;
    b.hopCooldown = 20;
    pvSay(`${who} hops to window ${to}`);
  });
}

/** The cues, the camera and the panel, each frame before the brains think. */
function previewFrame(): void {
  const t = sceneTime();
  for (const k of cues) {
    if (k.done || t < k.at) continue;
    if (k.fn() !== false || t >= k.until) k.done = true;
  }
  const u = ease(Math.min(1, Math.max(0, (t - camAt) / camFor)));
  const s = camFrom.s + (camTo.s - camFrom.s) * u;
  const tx = camFrom.tx + (camTo.tx - camFrom.tx) * u;
  const ty = camFrom.ty + (camTo.ty - camFrom.ty) * u;
  desk.style.transform = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${s.toFixed(5)})`;
  // Framed on monitor A, the second monitor stays out of the picture.
  const shown = (camFrom === WIDE ? 1 : 0) + ((camTo === WIDE ? 1 : 0) - (camFrom === WIDE ? 1 : 0)) * u;
  desk.style.clipPath = `inset(0 ${(1200 * (1 - shown)).toFixed(1)}px 0 0 round 14px)`;
  if (panel) {
    pv.panel += Math.sign(pv.panelTo - pv.panel) * Math.min(Math.abs(pv.panelTo - pv.panel), 1 / 9);
    panel.style.opacity = pv.panel.toFixed(3);
    panel.style.transform = `translateY(${((1 - pv.panel) * -10).toFixed(1)}px)`;
    const tog = panel.querySelector<HTMLElement>(".tog")!;
    tog.style.background = pv.on ? "#ff7fb0" : "#4a4f68";
    tog.querySelector<HTMLElement>("i")!.style.left = pv.on ? "23px" : "3px";
    const row = panel.querySelector<HTMLElement>(".r2")!;
    row.style.opacity = pv.on ? "1" : "0.25";
    const share = (pv.opacity - 0.2) / 0.7;
    panel.querySelector<HTMLElement>(".fill")!.style.width = `${(share * 100).toFixed(1)}%`;
    panel.querySelector<HTMLElement>(".thumb")!.style.left = `${(share * 100).toFixed(1)}%`;
    panel.querySelector<HTMLElement>(".val")!.textContent = `${Math.round(pv.opacity * 100)}%`;
  }
  // As main.ts applies the setting.
  for (const c of companions) if (c.look) c.look.style.opacity = pv.on && pv.opacity < 1 ? pv.opacity.toFixed(3) : "";
}

const watched = new Map<Companion, string>();
/** Logs what each one does, for tuning the script with a dry run (window.previewLog). */
function previewWatch(): void {
  for (const c of companions) {
    const b = inside(c);
    const now = `${b.mode} ${b.gestureName}${b.inspecting >= 0 ? ` inspect:${b.inspecting}` : ""}`;
    if (watched.get(c) !== now) {
      watched.set(c, now);
      pvSay(`${c.name} ${now} @${Math.round(b.pos.x)},${Math.round(b.pos.y)}`);
    }
  }
}
Object.assign(window, { previewLog: pvLog });

const script: Task[] = preview ? previewScript() : [
  say("Your desktop companion drops in"),
  wait(1.6),
  moveTo(() => ({ x: headOf().x + H() * 0.75, y: headOf().y + H() * 0.2 }), 1.4),
  wait(1.1),
  say("Rub her head for a pat"),
  moveTo(() => ({ x: headOf().x, y: headOf().y - headOf().r * 0.55 }), 0.6, true),
  rub(2.9),
  say("Pick her up and put her on a window"),
  moveTo(() => chestOf(), 0.6, true),
  press(),
  moveTo(() => ({ x: cur.x - H() * 0.4, y: Math.max(80, cur.y - H() * 0.35) }), 0.7),
  // Her feet just above the window's top edge when let go.
  moveTo(() => ({ x: winA.x + winA.w * 0.62, y: winA.y - H() * (main.body.grip + 0.12) }), 1.3),
  wait(0.9),
  release(),
  wait(0.5),
  moveTo(() => ({ x: cur.x + H() * 0.9, y: cur.y - H() * 0.3 }), 0.8),
  run(() => main.brain.suggest("sit")),
  say("She sits on windows and rides along"),
  wait(0.8),
  moveWindow(winA, 250, -70, 1.8),
  wait(0.4),
  moveWindow(winA, -150, 40, 1.2),
  wait(0.6),
  say("Wave the pointer to play"),
  moveTo(() => ({ x: chestOf().x + H() * 0.5, y: chestOf().y }), 0.5),
  wiggle(4.2),
  say("Double-click and she tells you the time"),
  moveTo(() => chestOf(), 0.5, true),
  ...click(),
  wait(0.12),
  ...click(),
  wait(2.4),
  say("Poke her and she reacts"),
  ...click(),
  wait(0.9),
  ...click(),
  wait(1.4),
  say("She explores on her own"),
  moveTo(() => ({ x: 1560, y: 120 }), 1),
  run(() => main.brain.suggest("hop")),
  wait(4.4),
  say("She naps while you're away"),
  idleAll(400),
  wait(4.6),
  say("…and wakes up when you're back"),
  idleAll(0),
  moveTo(() => ({ x: headOf().x + H() * 0.7, y: headOf().y }), 1.2, true),
  wait(2.2),
  say(""),
  wait(0.5),
];

let taskIndex = 0;
let taskTime = 0;
let begun = false;
let done = false;

function sendCursor(): void {
  if (cur.x === lastSent.x && cur.y === lastSent.y && buttons === lastSent.b) return;
  lastSent = { x: cur.x, y: cur.y, b: buttons };
  for (const c of companions) c.desktop.emit("cursor", { x: cur.x, y: cur.y }, buttons);
}

function stepScript(dt: number): void {
  while (taskIndex < script.length) {
    const task = script[taskIndex];
    if (!begun) {
      task.begin?.();
      begun = true;
      taskTime = 0;
    }
    taskTime += dt;
    if (!task.update(dt, taskTime)) return;
    taskIndex += 1;
    begun = false;
    dt = 0;
  }
  done = true;
}

function step(dt: number): boolean {
  simMs += dt * 1000;
  const due = timers.filter((t) => t.at <= simMs);
  timers = timers.filter((t) => t.at > simMs);
  for (const t of due) t.fn();
  stepScript(dt);
  sendCursor();
  for (const c of companions) c.brain.tick(dt);
  for (const a of document.getAnimations()) {
    a.pause();
    a.currentTime = (Number(a.currentTime) || 0) + dt * 1000;
  }
  cursorEl.style.transform = `translate(${cur.x - 2}px, ${cur.y - 2}px)`;
  return done;
}

/** scene=preview059: each companion thinks in her own random stream, her surface refresh too. */
async function stepPreview(dt: number): Promise<boolean> {
  simMs += dt * 1000;
  const due = timers.filter((t) => t.at <= simMs);
  timers = timers.filter((t) => t.at > simMs);
  for (const t of due) t.fn();
  previewFrame();
  stepScript(dt);
  sendCursor();
  for (const [i, c] of companions.entries()) {
    stream = 1 + 2 * i;
    streams[stream] ??= streamSeed(stream);
    c.brain.tick(dt);
    // The refresh she may have started finishes in a microtask or two.
    for (let k = 0; k < 8; k++) await Promise.resolve();
    stream = 0;
  }
  previewWatch();
  for (const a of document.getAnimations()) {
    a.pause();
    a.currentTime = (Number(a.currentTime) || 0) + dt * 1000;
  }
  cursorEl.style.transform = `translate(${cur.x - 2}px, ${cur.y - 2}px)`;
  return done;
}

Object.assign(window, { step: preview ? stepPreview : step, ready: true });
