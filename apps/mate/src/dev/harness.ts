// Development page: companions on a fake 1600×900 desktop, driven by a script
// and stepped in fixed time, so a preview can be recorded frame by frame.
// Query: models=cutegirl,plu,kuro  seed=7

import { Brain } from "../brain";
import { Effects } from "../fx";
import { loadVrm, VrmBody } from "../vrm/body";
import { DEFAULT_SETTINGS, type Desktop, type DesktopEvents, type Ledge, type Screen, type Surfaces } from "../desktop";
import type { Body, Point } from "../types";

const q = new URLSearchParams(location.search);

// Repeatable "random" choices.
let seed = Number(q.get("seed") ?? 7) || 7;
Math.random = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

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
    return { screens: [SCREEN], ledges: ledges() };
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

const winA = addWindow(1, 150, 330, 700, 470, "Browser — muelle.app");
addWindow(2, 980, 470, 460, 330, "Notes", true);

const names = (q.get("models") ?? "cutegirl").split(",").filter(Boolean);
for (const [index, name] of names.entries()) {
  const body = await makeBody(name);
  const desktop = new FakeDesktop();
  const fx = new Effects();
  desktop.container.append(body.element, fx.element);
  const brain = new Brain(body, desktop, fx, { ...DEFAULT_SETTINGS }, index);
  companions.push({ brain, body, desktop });
  if (body.element instanceof HTMLCanvasElement) body.element.style.filter = "drop-shadow(-16px 6px 7px rgb(0 0 0 / .3))";
}
const across = [0.66, 0.3, 0.86, 0.48];
await Promise.all(companions.map((c, i) => c.brain.start({ screen: 0, across: across[i] ?? 0.5 })));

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

function rub(seconds: number): Task {
  let base: Point = { x: 0, y: 0 };
  return {
    begin: () => {
      const h = headOf();
      base = { x: h.x, y: h.y - h.r * 0.55 };
    },
    update: (_dt, t) => {
      const h = headOf();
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

const script: Task[] = [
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

Object.assign(window, { step, ready: true });
