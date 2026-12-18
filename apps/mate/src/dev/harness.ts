// Development page: companions on a fake 1600×900 desktop, driven by a script
// and stepped in fixed time, so a preview can be recorded frame by frame.
// Query: models=cutegirl,plu,kuro  seed=7
// scene=preview059 plays the 0.1.59 showcase instead (see the end of this file's set-up);
// scene=preview060 the 0.1.60 one (games together, dances, chat, remarks, typing);
// scene=preview061 the 0.1.61 one (living together: chats, a hug, a cheek kiss, petting Kuro,
// the menu's partner pick and dance, games of their own, remarks, typing, a wave);
// scene=preview062 the 0.1.62 one (personalities, one changed live in Settings; eating
// together from the menu: a dessert for two, a café with Kuro).
// The companions hear of each other as in the app: statuses and messages are relayed.

import { Brain, type LifeLike } from "../brain";
import { Effects } from "../fx";
import { Life, type LifeInput, type LifeIntent } from "../life";
import { loadVrm, VrmBody } from "../vrm/body";
import {
  DEFAULT_SETTINGS,
  type CompanionSettings,
  type Command,
  type Context,
  type Desktop,
  type DesktopEvents,
  type Ledge,
  type Peer,
  type PeerStatus,
  type Rect,
  type Screen,
  type SocialMessage,
  type Surfaces,
} from "../desktop";
import type { Remark } from "../chatter";
import { MealPainter } from "../mealdraw";
import { PERSONALITIES, type Personality } from "../personality";
import { buildPlan, type GameKind, type Plan } from "../social";
import { DANCES, PAIR_GAMES, type Body, type Dance, type Game, type Point } from "../types";

const q = new URLSearchParams(location.search);
const preview = q.get("scene") === "preview059";
const preview060 = q.get("scene") === "preview060";
const preview061 = q.get("scene") === "preview061";
const preview062 = q.get("scene") === "preview062";
/**
 * native=1: the desktop drawn 1:1 (record at 1765x993 and scale the video
 * down after): every companion window then lands on whole pixels, as on a real
 * screen, so the meal table's two halves meet without a scaled seam.
 */
const NATIVE = q.get("native") === "1";
/** The wall clock the brains see: simulated, so a recording plays the same every time. */
const EPOCH = Date.UTC(2026, 11, 16, 16, 41);
const NAMES: Record<string, string> = { cutegirl: "Lizzy", chloe: "Chloe", plu: "Ashley", kuro: "Kuro" };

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
// ------------------------------------------------------------------ scene=preview060 set-up
// About 66 s on one monitor: pat-a-cake, rock-paper-scissors (a tie, then a win),
// a dance together, Kuro's chat, remarks to the user, and the typing demo. The brains
// play the games themselves; the script only says who asks whom, and when.

/** Where each one starts (share of the monitor's width) and how she is set up. */
const CAST060: Record<string, { across: number; settings: Partial<CompanionSettings> }> = {
  cutegirl: { across: 0.38, settings: { activity: 0.2, travel: 0, hop: false, play: false } },
  chloe: { across: 0.56, settings: { activity: 0.2, travel: 0, hop: false, play: false } },
  kuro: { across: 0.86, settings: { activity: 0.2, travel: 0, hop: false, play: false } },
};
/** What the remarks talk about: a sunny afternoon, an editor in front. */
const CONTEXT060: Context = {
  app: "code",
  weather: { temperature: 21, unit: "C", condition: "clear", day: true, high: 24, low: 14 },
  battery: null,
};

// ------------------------------------------------------------------ scene=preview061 set-up
// About 64 s on one monitor, driven only as the app drives them (menu commands,
// the desktop's events, settings): they live together at "How often they play"
// and "How chatty" 100 %, so games and chats of their own happen too.

/** Where each one starts (share of the monitor's width) and how she is set up. */
const SET061: Partial<CompanionSettings> = { activity: 0.2, travel: 0, hop: false, play: false, napMinutes: 0, playAmount: 1, chattiness: 1, talk: true, social: true };
const CAST061: Record<string, { across: number; settings: Partial<CompanionSettings> }> = {
  cutegirl: { across: 0.36, settings: SET061 },
  chloe: { across: 0.54, settings: SET061 },
  kuro: { across: 0.82, settings: SET061 },
};

// ------------------------------------------------------------------ scene=preview062 set-up
// About 70 s on one monitor, driven only as the app drives them (settings, menu
// commands, the pointer): each woman's personality, one changed live in
// Settings, then a dessert for two and a café with Kuro, both from the menu.

/** Each woman's personality at the start, by character id (Settings changes Ashley's). */
const PERSONALITIES062: Record<string, Personality> = { cutegirl: "spunky", chloe: "tsundere", plu: "shy" };
const SET062: Partial<CompanionSettings> = {
  activity: 0.25,
  travel: 0,
  hop: false,
  play: false,
  napMinutes: 0,
  playAmount: 0,
  talk: true,
  social: true,
  personalities: PERSONALITIES062,
};
/** Where each one starts (share of the monitor's width): two pairs, each with room for a table. */
const ACROSS062: Record<string, number> = { cutegirl: 0.22, chloe: 0.39, plu: 0.63, kuro: 0.83 };

/** A life that never asks for anything (preview060, as 0.1.60 was). */
const NO_LIFE: LifeLike = { next: () => null, did() {}, saw() {} };

/** scene=preview061: what each one starts herself, and when (scene seconds), by her index. */
const queue061 = new Map<number, { at: number; intent: NonNullable<LifeIntent> }[]>();

/**
 * Her real Life, heard and asked every second as in the app, but only its
 * reactions come through: the games, chats and visits she starts herself come
 * from `queue061` at the scene's moments (the brain carries them out the same
 * way), so they don't land on the user's beats.
 */
class SceneLife implements LifeLike {
  private readonly real: Life;
  constructor(
    private readonly index: number,
    kind: "vrm" | "cat",
  ) {
    let s = 1 + ((seed * 7919 + index * 104729 + 4241) % 2147483000);
    this.real = new Life(index, kind, () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    });
  }
  next(input: LifeInput): LifeIntent {
    const q = queue061.get(this.index);
    const due = q?.length && simMs / 1000 >= q[0].at ? q[0].intent : null;
    const partner = due && due.kind !== "react" ? input.peers.find((p) => p.index === due.with) : null;
    if (due && input.self.free && partner?.free) return q!.shift()!.intent;
    const r = this.real.next(input);
    return r?.kind === "react" ? r : null;
  }
  did(kind: Parameters<LifeLike["did"]>[0], now: number, partner?: number, game?: GameKind): void {
    this.real.did(kind, now, partner, game);
  }
  saw(event: Parameters<LifeLike["saw"]>[0], about: number, now: number): void {
    this.real.saw(event, about, now);
  }
}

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
  const settings: CompanionSettings = { ...DEFAULT_SETTINGS, activity: cast?.activity ?? 0.5, travel: 0, social: false };
  const brain = new Brain(body, desktop, fx, settings, index, brainOptions(index, name));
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
if (preview060) stage060();
if (preview061) stage061();
if (preview062) stage062();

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

/** Messages sent this frame, delivered after every companion has thought (as the mate process relays them). */
const outbox: { from: number; to: number; message: SocialMessage }[] = [];
/** scene=preview061: her menu opens (the harness draws it). */
let onMenu: ((desktop: FakeDesktop, at: Point) => void) | null = null;
let raiseCount = 0;
let statusNews = false;

class FakeDesktop implements Desktop {
  readonly container = document.createElement("div");
  private readonly handlers: Handlers = {};
  following: number | null = null;
  index = 0;
  kind: "vrm" | "cat" = "vrm";
  name = "";
  lastStatus: PeerStatus | null = null;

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
  menu(at: Point): void {
    onMenu?.(this, at);
  }
  save(): void {}
  status(status: PeerStatus): void {
    this.lastStatus = { ...status };
    statusNews = true;
  }
  social(to: number, message: SocialMessage): void {
    outbox.push({ from: this.index, to, message });
  }
  /** Who is drawn in front: the last to ask (the harness stacks its stages by this). */
  raised = 0;
  raise(): void {
    this.raised = ++raiseCount;
  }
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
  /** Holds her body, moved by the brain's stage offset (as main.ts does). */
  look?: HTMLElement;
  stageAt?: Point;
  /** A meal's table and what she holds (as main.ts draws them). */
  meals?: MealPainter;
  /** Her settings as the Dock last sent them (preview062 changes them live). */
  settings?: CompanionSettings;
}

const companions: Companion[] = [];

/** After everyone thought: messages delivered (in JSON, as the mate process does), and statuses told round. */
function relay(): void {
  const box = outbox.splice(0);
  for (const { from, to, message } of box) {
    const target = companions[to];
    const json = JSON.stringify(message);
    if (!target || target.brain.hidden || json.length > 4096) continue;
    target.desktop.emit("social", from, JSON.parse(json));
  }
  if (!statusNews) return;
  statusNews = false;
  for (const c of companions) {
    const peers: Peer[] = [];
    for (const o of companions) {
      const st = o.desktop.lastStatus;
      if (o === c || !st || o.brain.hidden) continue;
      // preview062: her character id too (the 0.1.62 mate process sends it), for her personality.
      peers.push({ ...st, index: o.desktop.index, kind: o.desktop.kind, name: o.desktop.name, ...(preview062 && o.name ? { id: o.name } : {}) });
    }
    c.desktop.emit("peers", peers);
  }
}

/** Her body moved within her window while it grows for a bubble (as main.ts does). */
function stage(c: Companion): void {
  const at = c.brain.stage;
  const was = (c.stageAt ??= { x: 0, y: 0 });
  if (!c.look || (at.x === was.x && at.y === was.y)) return;
  was.x = at.x;
  was.y = at.y;
  c.look.style.transform = at.x || at.y ? `translate(${at.x}px, ${at.y}px)` : "";
}

/** A new desktop for the companion at `index`, named for the relay. */
function desktopFor(index: number, name: string, body: Body): FakeDesktop {
  const d = new FakeDesktop();
  d.index = index;
  d.kind = body.kind === "cat" ? "cat" : "vrm";
  d.name = NAMES[name] ?? name;
  return d;
}

/** The options every brain gets here: her name, the simulated clock, her own random stream (preview062: her id, for her personality). */
function brainOptions(index: number, name: string): { name: string; clock: () => number; seed: number; id?: string } {
  const options = { name: NAMES[name] ?? name, clock: () => EPOCH + simMs, seed: 1 + ((seed * 7919 + index * 104729) % 2147483000) };
  return preview062 ? { ...options, id: name } : options;
}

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

const winA = preview
  ? addWindow(1, 90, 390, 620, 410, "Browser — muelle.app")
  : preview060 || preview061 || preview062
    ? addWindow(1, 40, 110, 440, 320, "Browser — muelle.app")
    : addWindow(1, 150, 330, 700, 470, "Browser — muelle.app");
if (preview060 || preview061 || preview062) addWindow(2, 920, 90, 320, 240, "Notes", true);
else if (preview) {
  addWindow(2, 1000, 560, 400, 240, "Notes", true);
  addWindow(4, 2250, 440, 480, 360, "Music");
} else addWindow(2, 980, 470, 460, 330, "Notes", true);

const names = (q.get("models") ?? (preview062 ? "cutegirl,chloe,plu,kuro" : preview060 || preview061 ? "cutegirl,chloe,kuro" : "cutegirl")).split(",").filter(Boolean);
const startSeed = seed;
for (const [index, name] of names.entries()) {
  const body = await makeBody(name);
  const desktop = desktopFor(index, name, body);
  const fx = new Effects();
  if (preview) {
    previewCompanion(index, name, body, desktop, fx);
    continue;
  }
  const look = document.createElement("div");
  look.append(body.element);
  // The meal layer's canvas goes in here, in front of her body (as main.ts does).
  look.style.position = "relative";
  desktop.container.append(look, fx.element);
  const settings: CompanionSettings = preview060
    ? { ...DEFAULT_SETTINGS, ...CAST060[name]?.settings }
    : preview061
      ? { ...DEFAULT_SETTINGS, ...(CAST061[name]?.settings ?? SET061) }
      : preview062
        ? { ...DEFAULT_SETTINGS, ...SET062 }
        : { ...DEFAULT_SETTINGS };
  if (preview060 || preview061 || preview062) {
    // What she says, for the dry-run log.
    const bubble = fx.bubble.bind(fx);
    fx.bubble = (text, detail, at, style) => {
      if (text) pvSay(`${name} says "${text}"`);
      bubble(text, detail, at, style);
    };
  }
  // preview060 is the 0.1.60 showcase: no life of their own (it came in 0.1.61).
  // preview061: their own life, but what they start themselves comes when the scene says
  // (preview062 asks it for nothing: only its reactions come through).
  const life: LifeLike | undefined = preview060 ? NO_LIFE : preview061 || preview062 ? new SceneLife(index, desktop.kind) : undefined;
  const brain = new Brain(body, desktop, fx, settings, index, { ...brainOptions(index, name), life });
  companions.push({ brain, body, desktop, name, look, meals: new MealPainter(look, body, brain), settings });
  body.element.style.filter = "drop-shadow(-16px 6px 7px rgb(0 0 0 / .3))";
}
void startSeed;
const across = [0.66, 0.3, 0.86, 0.48];
if (preview) {
  // One after another, each in its own random stream.
  for (const [i, c] of companions.entries()) {
    stream = 1 + 2 * i;
    streams[stream] ??= streamSeed(stream);
    await c.brain.start({ screen: 0, across: PREVIEW_CAST[c.name ?? ""]?.across ?? across[i] ?? 0.5 });
    stream = 0;
  }
} else if (preview060) {
  for (const c of companions) await c.brain.start({ screen: 0, across: CAST060[c.name ?? ""]?.across ?? 0.5 });
} else if (preview061) {
  for (const [i, c] of companions.entries()) await c.brain.start({ screen: 0, across: CAST061[c.name ?? ""]?.across ?? across[i] ?? 0.5 });
} else if (preview062) {
  for (const [i, c] of companions.entries()) await c.brain.start({ screen: 0, across: ACROSS062[c.name ?? ""] ?? across[i] ?? 0.5 });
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
const FRAMED = NATIVE ? { s: 1, tx: 83, ty: 11 } : { s: 0.9067, tx: 75, ty: 10 };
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

// ------------------------------------------------------------------ scene=preview060 script

/** The brain's own state and helpers the 0.1.60 showcase uses (a dev page only). */
interface Inside060 {
  mode: string;
  plan: unknown[];
  enter(mode: string): void;
  pos: Point;
  H: number;
  ideaIn: number;
  gameNextAt: number;
  greetNextAt: number;
  danceNextAt: number;
  social: { session: { phase: string } | null };
  chatter: { factRemark(): Remark; weatherRemark(input: unknown): Remark };
  chatterFacts(): unknown;
  remark(r: Remark, asked: boolean): void;
  available(): boolean;
  peer(index: number): Peer | null;
  inviteTo(p: Peer, game: GameKind, forced: boolean): boolean;
  makePlan(game: GameKind, partner: number): Plan | null;
}
const in060 = (c: Companion) => c.brain as unknown as Inside060;
const cast = (name: string) => companions.find((c) => c.name === name) ?? companions[0];

function stage060(version = "0.1.60"): void {
  const style = document.createElement("style");
  style.textContent = `
    html, body { background: radial-gradient(90% 120% at 50% 0%, #1b2246 0%, #0b0e1f 70%); }
    #desk { transform-origin: 0 0; transform: ${NATIVE ? "translate(83px, 11px)" : "translate(75px, 10px) scale(0.9067)"}; border-radius: 14px;
      box-shadow: 0 20px 60px rgb(0 0 0 / .55), 0 0 0 1px rgb(255 255 255 / .08); }
    #caption { position: absolute; left: 50%; bottom: 16px; top: auto; font: 600 21px "Segoe UI", system-ui, sans-serif; padding: 9px 22px; border-radius: 20px;
      background: rgb(255 255 255 / .1); box-shadow: inset 0 0 0 1px rgb(255 255 255 / .16); white-space: nowrap; }
    .pv-tag { position: absolute; left: 75px; bottom: 25px; color: rgb(255 255 255 / .55); font: 600 14px "Segoe UI", system-ui, sans-serif; letter-spacing: .3px; }
    .pv-tag b { color: #fff; }
    .win .content .typed { font: 15px/1.6 "Segoe UI", system-ui, sans-serif; color: #2b3048; white-space: pre-wrap; }
    .win .content .caret { display: inline-block; width: 2px; height: 18px; margin-left: 1px; vertical-align: -3px; background: #3a6cf0;
      animation: pv-blink 1s steps(1) infinite; }
    @keyframes pv-blink { 50% { opacity: 0; } }
  `;
  document.head.append(style);
  document.body.append(caption);
  const tag = document.createElement("div");
  tag.className = "pv-tag";
  tag.innerHTML = `<b>Muelle ${version}</b> · desktop companions`;
  document.body.append(tag);
}

/**
 * Nothing of their own that would get in the scene's way: no games, dances or
 * greetings unasked. (Games, chats, visits and reactions of their own come from
 * Life since 0.1.61; this scene's brains have none, see NO_LIFE.)
 */
function hush060(): void {
  for (const c of companions) {
    const b = in060(c);
    b.gameNextAt = b.greetNextAt = b.danceNextAt = 1e9;
  }
}

/** Which of the chats Kuro has (the seed of its stream). */
const CHAT060 = Number(q.get("chat") ?? 2) || 2;
function seeded(start: number): () => number {
  let s = start;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** A repeatable stream for the scene's plans. */
function fixed(values: number[], then = 0.2): () => number {
  let i = 0;
  return () => (i < values.length ? values[i++] : then);
}

/**
 * `from` asks `to` to play `game` with the plan the scene picks (the brains
 * play it out themselves). False while either is busy, to try again.
 */
function invite060(from: string, to: string, game: GameKind, rand: () => number, dance?: Dance): boolean {
  const a = cast(from);
  const b = cast(to);
  const ia = in060(a);
  const ib = in060(b);
  const p = ia.peer(b.desktop.index);
  if (!p?.free || !ia.available() || !ib.available() || ia.social.session || ib.social.session) return false;
  const me = { kind: a.desktop.kind, name: a.desktop.name };
  const them = { kind: b.desktop.kind, name: b.desktop.name };
  const plan = buildPlan(game, me, them, CONTEXT060, rand, dance);
  ia.makePlan = () => {
    delete (ia as Partial<Inside060>).makePlan;
    return plan;
  };
  hush060();
  if (ia.inviteTo(p, game, false)) return true;
  delete (ia as Partial<Inside060>).makePlan;
  return false;
}

const ended060 = (...who: string[]) => who.every((n) => !in060(cast(n)).social.session);

/** Tries `fn` every frame until it works (or `patience` seconds pass). */
function attempt(fn: () => boolean, patience = 6): Task {
  return { update: (_dt, t) => fn() || t >= patience };
}
const waitFor = (cond: () => boolean, patience: number): Task => ({ update: (_dt, t) => cond() || t >= patience });

/** A remark to the user, of the kind the scene wants. */
function remark060(name: string, topic: "fact" | "weather"): void {
  const b = in060(cast(name));
  const r = topic === "fact" ? b.chatter.factRemark() : b.chatter.weatherRemark(b.chatterFacts());
  b.remark(r, true);
  pvSay(`${name} remarks: ${r.text}`);
}

// The typing demo: a notes window opens at the bottom where she stands, and the user types.
const DIARY = "Dear diary~ today my desktop friends played pat-a-cake, rock-paper-scissors and danced together. ";
/** What the user types (scene=preview061 writes its own). */
let diaryText = DIARY;
let editor: FakeWindow | null = null;
let typedEl: HTMLElement | null = null;
let caretEl: HTMLElement | null = null;
let typing060 = false;
let typed = 0;
let zoneIn = 0;
const zone060: Rect = { left: 0, top: 0, right: 0, bottom: 0 };

/** She strolls a little away from the others first, so the typing is about her alone. */
function stroll(name: string, x: number): void {
  const b = in060(cast(name));
  if (b.mode !== "idle" && b.mode !== "sit" && b.mode !== "rest") return;
  b.enter("idle");
  b.plan = [{ kind: "walk", x }];
  b.ideaIn = 0;
}

function openEditor(near: string): void {
  // A small notes window at the bottom, starting just left of her: the text grows past her, and she steps out to the left.
  const b = in060(cast(near));
  b.ideaIn = 30;
  openEditorAt(b.pos.x - 70);
}

function openEditorAt(left: number): void {
  const x = Math.round(Math.min(Math.max(left, 30), 1600 - 330));
  editor = openWindow(5, x, 600, 300, 300, "Notes — diary.txt");
  const content = editor.el.querySelector<HTMLElement>(".content")!;
  content.innerHTML = '<span class="typed"></span><i class="caret"></i>';
  typedEl = content.querySelector<HTMLElement>(".typed");
  caretEl = content.querySelector<HTMLElement>(".caret");
  pvSay("notes open");
}

/** Typing starts or stops for everyone (the mate process's `typing` event). */
function typing(on: boolean): void {
  typing060 = on;
  zoneIn = 0;
  if (!on) for (const c of companions) c.desktop.emit("typing", { active: false, zone: null });
  pvSay(on ? "typing" : "typing stops");
}

/** Each frame: the text grows, and the zone (the caret's band, as the mate process finds it) goes out 4 times a second. */
function frame060(dt: number): void {
  if (!typing060 || !editor || !typedEl || !caretEl) return;
  const n = Math.min(diaryText.length, Math.floor((typed += dt * 9)));
  if (typedEl.textContent?.length !== n) typedEl.textContent = diaryText.slice(0, n);
  zoneIn -= dt;
  if (zoneIn > 0) return;
  zoneIn = 0.25;
  const cx = editor.x + caretEl.offsetLeft;
  const cy = editor.y + caretEl.offsetTop;
  zone060.left = Math.max(editor.x, Math.round(cx - 640));
  zone060.top = Math.max(editor.y, Math.round(cy - 160));
  zone060.right = Math.min(editor.x + editor.w, Math.round(cx + 2 + 240));
  zone060.bottom = Math.min(editor.y + editor.h, Math.round(cy + 18 + 100));
  for (const c of companions) c.desktop.emit("typing", { active: true, zone: { ...zone060 } });
}

function script060(): Task[] {
  for (const c of companions) c.desktop.emit("context", { ...CONTEXT060 });
  hush060();
  return [
    jump({ x: 1700, y: 640 }),
    wait(0.6),
    say("New in 0.1.60: companions play together"),
    attempt(() => invite060("cutegirl", "chloe", "pattyCake", fixed([0.2]))),
    waitFor(() => ended060("cutegirl", "chloe"), 25),
    wait(0.4),
    say("Rock, paper, scissors: a tie\u2026 then a winner"),
    // Rock and rock, then paper beats rock.
    attempt(() => invite060("chloe", "cutegirl", "rps", fixed([0.1, 0.1, 0.5, 0.1]))),
    waitFor(() => ended060("cutegirl", "chloe"), 25),
    wait(0.4),
    say("Dancing together, in step (six dances, also from the menu)"),
    attempt(() => invite060("cutegirl", "chloe", "dance", fixed([0.2]), "danceIdol")),
    waitFor(() => ended060("cutegirl", "chloe"), 25),
    wait(0.4),
    say("Kuro joins in for a chat"),
    attempt(() => invite060("kuro", "chloe", "chat", seeded(CHAT060))),
    waitFor(() => ended060("kuro", "chloe"), 25),
    wait(0.3),
    say("They talk to you too: fun facts, the weather"),
    run(() => remark060("cutegirl", "fact")),
    wait(2.0),
    run(() => remark060("chloe", "weather")),
    wait(4.8),
    run(() => stroll("cutegirl", Math.max(300, Math.min(in060(cast("cutegirl")).pos.x, in060(cast("chloe")).pos.x - 460)))),
    waitFor(() => in060(cast("cutegirl")).mode === "walk", 1),
    waitFor(() => in060(cast("cutegirl")).mode !== "walk", 4),
    say("Typing? They step out of your way"),
    run(() => openEditor("cutegirl")),
    wait(1.2),
    run(() => typing(true)),
    // The text grows toward her; she steps out of its way.
    waitFor(() => in060(cast("cutegirl")).mode === "walk", 6),
    waitFor(() => {
      const b = in060(cast("cutegirl"));
      const z = zone060;
      return b.mode !== "walk" && (b.pos.x + b.H * 0.3 < z.left || b.pos.x - b.H * 0.3 > z.right);
    }, 6),
    wait(2.2),
    run(() => typing(false)),
    say(""),
    wait(0.4),
  ];
}

// ------------------------------------------------------------------ scene=preview061 script
// Beats near 5, 15, 27, 37, 47 and 58 s: the opening chat, a hug picked from the
// menu, a cheek kiss, petting Kuro, a dance from the menu mid-walk, the typing
// demo; games and chats of their own fill the gaps, and they wave at the end.
// Only what the app can do: menu commands, the desktop's events (pointer,
// idle, typing, context), and the brain's public suggest() and busy.


/** Called before the rest of the file runs (as stage060 is): everything it needs is inside. */
function stage061(version = "0.1.61"): void {
  stage060(version);
  const style = document.createElement("style");
  // The right-click menu, drawn like the app's (Windows 11).
  style.textContent = `
    .pv-menu { position: absolute; z-index: 12; min-width: 200px; padding: 4px; border-radius: 8px; background: rgb(249 249 251 / .97);
      box-shadow: 0 8px 26px rgb(0 0 0 / .3), 0 0 0 1px rgb(0 0 0 / .1); font: 13px "Segoe UI", system-ui, sans-serif; color: #1b1b1f; }
    .pv-menu .it { position: relative; height: 30px; line-height: 30px; padding: 0 34px 0 14px; border-radius: 5px; white-space: nowrap; }
    .pv-menu .it.sub::after { content: "\u203a"; position: absolute; right: 12px; top: -1px; font-size: 17px; color: #555; }
    .pv-menu .it.hot { background: rgb(0 0 0 / .07); }
    .pv-menu .it.pick { background: rgb(0 95 184 / .18); }
    .pv-menu .sep { height: 1px; margin: 4px 10px; background: rgb(0 0 0 / .1); }
  `;
  document.head.append(style);
}

/** One line of the right-click menu (as menu.rs builds it); `sub` opens a submenu. */
interface MenuLine {
  label: string;
  sub?: MenuLine[];
  sep?: boolean;
}

const GAME_LABEL: Record<Game, string> = {
  pattyCake: "Pat-a-cake",
  rps: "Rock, paper, scissors",
  dance: "Dance together",
  highFive: "High five",
  hug: "Hug",
  kiss: "Kiss on the cheek",
  pet: "Pet her",
  chat: "Chat",
};
const DANCE_LABEL: Record<Dance, string> = {
  danceStep: "Two-step",
  danceSpin: "Twirl",
  danceWave: "Wave",
  danceHop: "Bunny hop",
  danceIdol: "Idol pop",
  danceRobot: "Robot",
};

/** Her menu: the same entries and order as the app's (src-tauri/src/menu.rs). */
function menuOf(c: Companion): MenuLine[] {
  const sep = { label: "", sep: true };
  const together = companions
    .filter((o) => o !== c)
    .map((o): MenuLine => {
      const pair = c.desktop.kind === "vrm" && o.desktop.kind === "vrm" ? "vv" : "vc";
      const games = PAIR_GAMES[pair].map((g) => ({ label: g === "pet" && c.desktop.kind === "cat" ? "Ask for pets" : GAME_LABEL[g] }));
      return { label: o.desktop.name, sub: [{ label: "Surprise me" }, sep, ...games] };
    });
  // 0.1.62: one submenu per meal, "Just me" for a woman, then whom she can eat with (Kuro: the women only).
  const company = companions.filter((o) => o !== c && (c.desktop.kind === "vrm" || o.desktop.kind === "vrm")).map((o) => ({ label: o.desktop.name }));
  const meal = (label: string): MenuLine => ({
    label,
    sub: c.desktop.kind === "vrm" ? [{ label: "Just me" }, ...(company.length ? [sep] : []), ...company] : company,
  });
  const eat: MenuLine[] = preview062 ? [{ label: "Eat together", sub: [meal("Café"), meal("Meal"), meal("Dessert"), sep, { label: "Surprise me" }] }] : [];
  return [
    { label: "Tell me the time" },
    { label: "Tell me something" },
    { label: "Dance", sub: [{ label: "Surprise me" }, sep, ...DANCES.map((d) => ({ label: DANCE_LABEL[d] }))] },
    { label: "Play together", sub: together },
    ...eat,
    sep,
    { label: "Take a nap" },
    { label: "Wake up" },
    { label: "Tuck away" },
    { label: "Come back" },
    sep,
    { label: "Companion settings\u2026" },
    { label: "Put companions away" },
  ];
}

/** The open menu's panels, outermost first. */
const panels: { el: HTMLElement; lines: MenuLine[]; items: HTMLElement[] }[] = [];

function openPanel(lines: MenuLine[], x: number, y: number, leftOf?: number): void {
  const el = document.createElement("div");
  el.className = "pv-menu";
  const items: HTMLElement[] = [];
  for (const line of lines) {
    const it = document.createElement("div");
    it.className = line.sep ? "sep" : `it${line.sub ? " sub" : ""}`;
    it.textContent = line.sep ? "" : line.label;
    el.append(it);
    items.push(it);
  }
  desk.append(el);
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  // Off the right edge it opens to the left (of the cursor, or of its parent panel).
  const left = x + w > 1596 ? (leftOf ?? x) - w : x;
  Object.assign(el.style, { left: `${Math.max(4, left)}px`, top: `${Math.max(34, Math.min(y, 896 - h))}px` });
  el.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: 120, easing: "ease-out" });
  panels.push({ el, lines, items });
}

function closeMenu(): void {
  for (const p of panels.splice(0)) p.el.remove();
}

/** Where a line of the innermost panel is, in desk pixels (a little left of its middle). */
function linePoint(label: string): Point {
  const p = panels.at(-1);
  if (!p) return { ...cur };
  const i = p.lines.findIndex((l) => l.label === label);
  const it = p.items[Math.max(0, i)];
  return { x: p.el.offsetLeft + it.offsetLeft + Math.min(90, it.offsetWidth * 0.4), y: p.el.offsetTop + it.offsetTop + it.offsetHeight / 2 };
}

/** Highlights a line of the innermost panel and opens its submenu, if it has one. */
function hover(label: string, pick = false): void {
  const p = panels.at(-1);
  if (!p) return;
  const i = p.lines.findIndex((l) => l.label === label);
  p.items.forEach((it, k) => it.classList.toggle(pick ? "pick" : "hot", k === i));
  const sub = p.lines[i]?.sub;
  if (!sub || pick) return;
  const it = p.items[i];
  openPanel(sub, p.el.offsetLeft + p.el.offsetWidth - 3, p.el.offsetTop + it.offsetTop - 4, p.el.offsetLeft + 3);
}

onMenu = (desktop, at) => {
  if (!preview061 && !preview062) return;
  closeMenu();
  const c = companions.find((o) => o.desktop === desktop);
  if (c) openPanel(menuOf(c), at.x + 2, at.y + 2);
  pvSay(`menu ${c?.name}`);
};

/**
 * The user right-clicks her, follows `path` through the menu and picks its
 * last line: the app then sends her `command`. `meanwhile` runs just before
 * the pick (the menu is open, the companion carries on).
 */
function fromMenu(name: string, path: string[], command: Command, aim: () => Point = () => chestOf(cast(name)), meanwhile: Task[] = []): Task[] {
  const c = cast(name);
  const tasks: Task[] = [
    moveTo(aim, 0.7, true),
    run(() => c.brain.pointerDown({ ...cur }, 2)),
    wait(0.35),
  ];
  path.forEach((label, i) => {
    const last = i === path.length - 1;
    if (last) tasks.push(...meanwhile);
    tasks.push(moveTo(() => linePoint(label), i ? 0.4 : 0.5), run(() => hover(label, last)), wait(last ? 0.22 : 0.32));
  });
  tasks.push(
    run(() => {
      closeMenu();
      c.desktop.emit("command", command);
      pvSay(`${name} command ${command}`);
    }),
  );
  return tasks;
}

/** Asks her to walk off (the brain's public suggest) until she does, for up to `patience` seconds. */
function walkOff(name: string, patience: number): Task {
  let again = 0;
  return {
    update: (_dt, t) => {
      const b = cast(name).brain;
      if (b.busy) return true;
      // A little gesture of hers may still be finishing: ask again shortly.
      if (t >= again) {
        b.suggest("walk");
        again = t + 0.3;
      }
      return t >= patience;
    },
  };
}

/** What her status last told the others: free to play. */
const free061 = (name: string) => cast(name).desktop.lastStatus?.free === true;
/** A menu command straight to her, once she (and her partner) are free, or after `patience` anyway. */
function command061(name: string, command: Command, partner?: string, patience = 1.5): Task[] {
  return [
    waitFor(() => free061(name) && (!partner || free061(partner)), patience),
    run(() => {
      cast(name).desktop.emit("command", command);
      pvSay(`${name} command ${command}`);
    }),
  ];
}
const indexOf061 = (name: string) => cast(name).desktop.index;

/** "Tell me something" for whoever of these is free first, within 2.5 s (none: nothing). */
function remark061(...who: string[]): Task {
  return {
    update: (_dt, t) => {
      const name = who.find(free061);
      if (!name) return t >= 2.5;
      cast(name).desktop.emit("command", "chat");
      pvSay(`${name} command chat`);
      return true;
    },
  };
}

// The user's input as the mate process reports it: idle seconds about once a second.
let inputMs = 0;
let idleIn = 0;
let away061 = false;
const lastCur = { x: NaN, y: NaN };
function frame061(dt: number): void {
  if (cur.x !== lastCur.x || cur.y !== lastCur.y || typing060) {
    lastCur.x = cur.x;
    lastCur.y = cur.y;
    inputMs = simMs;
  }
  idleIn -= dt;
  if (idleIn > 0 || away061) return;
  idleIn = 1;
  const seconds = Math.max(0, (simMs - inputMs) / 1000);
  for (const c of companions) c.desktop.emit("idle", seconds);
}

/** Away for a while, then back: each one greets the user as soon as she is free. */
function comeBack061(): Task[] {
  const greeted = new Set<Companion>();
  return [
    run(() => {
      away061 = true;
      for (const c of companions) c.desktop.emit("idle", 600);
    }),
    wait(0.1),
    {
      update: (_dt, t) => {
        for (const c of companions) {
          if (greeted.has(c) || (c.desktop.lastStatus?.free !== true && t < 2.4)) continue;
          greeted.add(c);
          c.desktop.emit("idle", 0.2);
        }
        if (greeted.size < companions.length) return false;
        away061 = false;
        inputMs = simMs;
        return true;
      },
    },
  ];
}

function script061(): Task[] {
  for (const c of companions) c.desktop.emit("context", { ...CONTEXT060 });
  diaryText = "Note to self: Chloe and Lizzy hug a lot, Kuro gets all the pets, and nobody does the dishes. ";
  const girl = "cutegirl";
  const chloe = "chloe";
  const kuro = "kuro";
  // What they start themselves: the opening chat, and a game after the kiss.
  queue061.set(indexOf061(girl), [
    { at: 0.8, intent: { kind: "chat", with: indexOf061(chloe) } },
    { at: 28.3, intent: { kind: "game", game: "rps", with: indexOf061(chloe) } },
  ]);
  return [
    jump({ x: 1500, y: 700 }),
    wait(0.4),
    say("New in 0.1.61: they live together, like housemates"),
    // ~5 s: the two women chat on their own (her Life asks; the brain carries it out).
    until(10.1),
    // ~15 s: Play together ▸ Chloe ▸ Hug.
    say("Play together \u25b8 pick who, and what"),
    ...fromMenu(girl, ["Play together", cast(chloe).desktop.name, "Hug"], `play:${indexOf061(chloe)}:hug`),
    moveTo(() => ({ x: 1480, y: 760 }), 0.9),
    until(20.2),
    say("At 100 % chatty, they talk to you a lot"),
    remark061(kuro, girl),
    until(24.8),
    // ~27 s: a peck on the cheek.
    say("A friendly peck on the cheek"),
    ...command061(chloe, `play:${indexOf061(girl)}:kiss`, girl),
    // ~30 s: a game of their own (her Life asks for rock-paper-scissors).
    until(28.3),
    waitFor(() => free061(girl) && free061(chloe), 2.5),
    waitFor(() => !free061(girl) && !free061(chloe), 2.5),
    say("At 100 % they play together on their own"),
    until(33.0),
    // ~37 s: Chloe kneels to pet Kuro, who purrs; Lizzy tells the user something.
    say("Kuro gets her pets, and purrs"),
    ...command061(chloe, `play:${indexOf061(kuro)}:pet`, kuro, 2.5),
    until(34.6),
    remark061(girl),
    until(40.4),
    run(() => cast(girl).brain.suggest("stand")),
    until(41.2),
    // ~47 s: Dance ▸ Idol pop, picked while she walks off: she dances at once.
    say("Dance from the menu, even mid-step"),
    ...fromMenu(
      girl,
      ["Dance", DANCE_LABEL.danceIdol],
      "dance:danceIdol",
      () => {
        const ch = chestOf(cast(girl));
        return { x: ch.x + 10, y: ch.y };
      },
      [walkOff(girl, 3), wait(0.25)],
    ),
    moveTo(() => ({ x: 1480, y: 760 }), 1),
    until(49.6),
    say("The others clap along, or join in"),
    until(55.4),
    // ~58 s: typing where Chloe and Kuro are (not over the dance, which a menu dance finishes): they keep clear.
    say("Typing? They keep clear of it"),
    run(() => {
      const x = (name: string) => cast(name).desktop.lastStatus?.x ?? 1000;
      openEditorAt(Math.max(x(girl) + 130, Math.min(x(chloe), x(kuro)) - 50));
    }),
    wait(0.8),
    run(() => typing(true)),
    until(60.6),
    run(() => typing(false)),
    // ~61 s: back from a moment away, a wave.
    say("\u2026and always happy to see you"),
    ...comeBack061(),
    moveTo(() => ({ x: 1380, y: 600 }), 1.2),
    until(63.6),
    say(""),
    wait(0.4),
  ];
}

// ------------------------------------------------------------------ scene=preview062 script
// About 72 s. 0–4 s: each one's personality in her idles (Lizzy spunky: a flex,
// a wink; Chloe tsundere: arms crossed, a pout; Ashley shy: fidgeting, a hair
// twirl; Kuro's cat habits: a slow blink, grooming). ~4.5 s: Settings ▸
// Personalities, Ashley Shy → Yandere, and she stares at the pointer. ~10 s:
// Eat together ▸ Dessert ▸ Chloe from Lizzy's menu: the invite, itadakimasu,
// eating, cheers, "say aaah~", gochisousama, the table fading. ~18 s: Kuro's
// menu, Eat together ▸ Café ▸ Ashley: Kuro laps her milk, nibbles her fish treat
// and gets one from Ashley's hand. Only what the app does (settings, menu
// commands, the pointer); each meal plan's dice are loaded so its beats keep
// their places (seed 59: the dessert ~47 s, the café ~47 s). Captions follow
// what happens.

/** Called before the rest of the file runs (as stage061 is): everything it needs is inside. */
function stage062(): void {
  stage061("0.1.62");
  const style = document.createElement("style");
  // Settings ▸ Companions ▸ Personalities, drawn like the app's (Windows 11, light).
  style.textContent = `
    .pv-set { position: absolute; left: 1050px; top: 44px; width: 530px; z-index: 9; box-sizing: border-box; padding: 14px 16px 12px; border-radius: 10px;
      background: rgb(243 243 246 / .98); color: #1b1b1f; font: 13px "Segoe UI", system-ui, sans-serif; opacity: 0; visibility: hidden;
      box-shadow: 0 18px 50px rgb(0 0 0 / .4), 0 0 0 1px rgb(0 0 0 / .08); }
    .pv-set .h { font-weight: 600; font-size: 15px; }
    .pv-set .hh { margin: 3px 0 8px; color: #5c5f6b; font-size: 12px; }
    .pv-set .row { position: relative; height: 58px; margin-top: 6px; border-radius: 6px; background: #fff; box-shadow: 0 0 0 1px rgb(0 0 0 / .06); }
    .pv-set .av { position: absolute; left: 11px; top: 13px; width: 32px; height: 32px; border-radius: 16px; color: #fff; font-weight: 700; text-align: center; line-height: 32px; }
    .pv-set .nm { position: absolute; left: 56px; top: 8px; font-weight: 600; }
    .pv-set .ht { position: absolute; left: 56px; top: 26px; right: 150px; color: #5c5f6b; font-size: 11.5px; line-height: 14px; max-height: 28px; overflow: hidden; }
    .pv-set .sel { position: absolute; right: 12px; top: 14px; width: 122px; height: 30px; line-height: 30px; padding-left: 11px; box-sizing: border-box; border-radius: 5px;
      background: #fbfbfd; box-shadow: inset 0 0 0 1px rgb(0 0 0 / .13), inset 0 -1px rgb(0 0 0 / .22); }
    .pv-set .sel::after { content: "\\2304"; position: absolute; right: 11px; top: -5px; color: #555; font-size: 15px; }
    .pv-set .sel.down { background: #eceef4; }
    .pv-set .list { position: absolute; right: 12px; top: 48px; width: 138px; padding: 4px; border-radius: 8px; background: #fbfbfd; z-index: 2; display: none;
      box-shadow: 0 10px 30px rgb(0 0 0 / .28), 0 0 0 1px rgb(0 0 0 / .1); }
    .pv-set .list.on { display: block; }
    .pv-set .opt { position: relative; height: 28px; line-height: 28px; padding-left: 14px; border-radius: 4px; }
    .pv-set .opt.cur::before { content: ""; position: absolute; left: 4px; top: 8px; width: 3px; height: 12px; border-radius: 2px; background: #005fb8; }
    .pv-set .opt.hot { background: rgb(0 0 0 / .06); }
  `;
  document.head.append(style);
}

/** Each personality's name and hint, as Settings shows them (apps/settings, en.json). */
const PERSONALITY_TEXT062: Record<Personality, readonly [string, string]> = {
  sweet: ["Sweet", "Kawaii and affectionate: hearts, little waves and cheerful smiles."],
  spunky: ["Spunky", "Bubbly and bursting with energy. Cheers, bounces and loves to win."],
  flirty: ["Flirty", "A playful charmer: winks, blown kisses and sweet compliments."],
  tough: ["Tough", "Cool and confident, with pep talks and a secret soft spot."],
  tsundere: ["Tsundere", "Prickly outside, caring inside. Not that she\u2019d ever admit it!"],
  yandere: ["Yandere", "Sweetly devoted to you, with jealous pouts when you pet the others."],
  shy: ["Shy", "Quiet and easily flustered. She warms up when you\u2019re gentle."],
  annoying: ["Annoying", "A silly little pest who always wants your attention."],
};
const AVATAR062: Record<string, string> = { cutegirl: "#ff7fb0", chloe: "#9a7bff", plu: "#4fbfa5", kuro: "#3a3a48" };

interface Row062 {
  sel: HTMLElement;
  hint: HTMLElement;
  list: HTMLElement;
  opts: HTMLElement[];
}
/** The Settings panel: its rows by character id, how far it has faded in, whose list is open. */
const set062 = { el: null as HTMLElement | null, rows: new Map<string, Row062>(), shown: 0, to: 0, open: "" };
/** Each woman's personality as Settings has it now. */
let personalities062: Record<string, Personality> = { ...PERSONALITIES062 };

function buildSettings062(): void {
  const el = document.createElement("div");
  el.className = "pv-set";
  el.innerHTML = `<div class="h">Personalities</div><div class="hh">Choose how each one acts and what she says. Kuro is always a cat.</div>`;
  for (const c of companions) {
    const id = c.name ?? "";
    const cat = c.desktop.kind === "cat";
    const p = personalityNow062(id);
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = `<div class="av" style="background:${AVATAR062[id] ?? "#888"}">${c.desktop.name.slice(0, 1)}</div><div class="nm">${c.desktop.name}</div>
      <div class="ht">${cat ? "A sweet, playful cat. Kuro is always just Kuro." : PERSONALITY_TEXT062[p][1]}</div>`;
    el.append(row);
    if (cat) continue;
    const sel = document.createElement("div");
    sel.className = "sel";
    sel.textContent = PERSONALITY_TEXT062[p][0];
    const list = document.createElement("div");
    list.className = "list";
    const opts = PERSONALITIES.map((k) => {
      const o = document.createElement("div");
      o.className = `opt${k === p ? " cur" : ""}`;
      o.textContent = PERSONALITY_TEXT062[k][0];
      list.append(o);
      return o;
    });
    row.append(sel, list);
    set062.rows.set(id, { sel, hint: row.querySelector<HTMLElement>(".ht")!, list, opts });
  }
  desk.append(el);
  set062.el = el;
}
const personalityNow062 = (id: string): Personality => personalities062[id] ?? "sweet";

/** Where an element of the panel is, in desk pixels: its middle, or `dx` in from its left. */
function inPanel(e: HTMLElement, dx?: number): Point {
  let x = 0;
  let y = 0;
  for (let n: HTMLElement | null = e; n && n !== desk; n = n.offsetParent as HTMLElement | null) {
    x += n.offsetLeft;
    y += n.offsetTop;
  }
  return { x: x + (dx ?? e.offsetWidth / 2), y: y + e.offsetHeight / 2 };
}
const selPoint = (id: string): Point => {
  const r = set062.rows.get(id);
  return r ? inPanel(r.sel, 44) : { ...cur };
};
const optPoint = (id: string, p: Personality): Point => {
  const r = set062.rows.get(id);
  return r ? inPanel(r.opts[PERSONALITIES.indexOf(p)], 48) : { ...cur };
};

function openList062(id: string): void {
  const r = set062.rows.get(id);
  if (!r) return;
  set062.open = id;
  r.list.classList.add("on");
  r.sel.classList.add("down");
}

/** A new personality picked: Settings saves it, and the Dock sends every companion the new settings. */
function choose062(id: string, p: Personality): void {
  const r = set062.rows.get(id);
  if (r) {
    r.list.classList.remove("on");
    r.sel.classList.remove("down");
    r.sel.textContent = PERSONALITY_TEXT062[p][0];
    r.hint.textContent = PERSONALITY_TEXT062[p][1];
    r.opts.forEach((o, i) => o.classList.toggle("cur", PERSONALITIES[i] === p));
  }
  set062.open = "";
  personalities062 = { ...personalities062, [id]: p };
  for (const c of companions) {
    if (!c.settings) continue;
    c.settings = { ...c.settings, personalities: { ...personalities062 } };
    c.desktop.emit("settings", c.settings);
  }
  pvSay(`settings: ${id} is ${p}`);
}

/** Captions waiting their turn: each stays up long enough to read. */
const caps062: string[] = [];
let capAt062 = -1e9;
const CAP_HOLD062 = 2.4;
const cap062 = (text: string): void => void caps062.push(text);
const capAt = (at: number, text: string): void => cue(at, () => cap062(text));
/** A caption once `cond` holds (looked for from `from` s on, for up to `patience` s). */
function capWhen(from: number, cond: () => boolean, text: string, patience = 66): void {
  cue(
    from,
    () => {
      if (!cond()) return false;
      cap062(text);
    },
    patience,
  );
}

/** Who has sat down to a meal (the end waits for both tables to clear). */
const ate062 = new Set<string>();
const mealOf = (id: string) => byName(id)?.brain.meal ?? null;
/** Seconds into her meal, -1 without one. */
const mealSecs = (id: string): number => {
  const m = mealOf(id);
  return m ? (EPOCH + simMs - m.table.start) / 1000 : -1;
};
const mealDoing = (id: string, gesture: string): boolean => mealOf(id)?.gesture === gesture;
/** Her table is about to fade (the "thanks" step starts as it goes). */
const mealEnding = (id: string): boolean => {
  const m = mealOf(id);
  return !!m && mealSecs(id) >= m.table.seconds - 0.6;
};
const mealOver = (id: string): boolean => ate062.has(id) && !mealOf(id);

/** These values first, then a seeded stream (as the offline plan preview draws them). */
function loaded(first: number[], start: number): () => number {
  const rest = seeded(start);
  let i = 0;
  return () => (i < first.length ? first[i++] : rest());
}

/**
 * Her next meal plan is drawn with these dice (the real makePlan, through the
 * real invite; only its random stream is the scene's), so the beats land
 * where the captions expect them.
 */
function loadDice(id: string, dice: () => number): void {
  const b = cast(id).brain as unknown as { makePlan(game: GameKind, partner: number): Plan | null; rand: () => number };
  const real = b.makePlan;
  b.makePlan = (game, partner) => {
    if (game !== "meal") return real.call(b, game, partner);
    delete (b as Partial<typeof b>).makePlan;
    const was = b.rand;
    b.rand = dice;
    try {
      return real.call(b, game, partner);
    } finally {
      b.rand = was;
    }
  };
}

/** Each frame before the brains think: the cues, the captions, the Settings panel. */
function frame062(dt: number): void {
  const t = sceneTime();
  for (const k of cues) {
    if (k.done || t < k.at) continue;
    if (k.fn() !== false || t >= k.until) k.done = true;
  }
  for (const c of companions) if (c.name && c.brain.meal) ate062.add(c.name);
  if (caps062.length && t - capAt062 >= CAP_HOLD062) {
    const text = caps062.shift()!;
    caption.textContent = text;
    caption.style.opacity = text ? "1" : "0";
    capAt062 = text ? t : -1e9;
    pvSay(`caption "${text}"`);
  }
  const el = set062.el;
  if (!el) return;
  set062.shown += Math.sign(set062.to - set062.shown) * Math.min(Math.abs(set062.to - set062.shown), dt * 4);
  el.style.opacity = set062.shown.toFixed(3);
  el.style.transform = `translateY(${((1 - set062.shown) * -10).toFixed(1)}px)`;
  el.style.visibility = set062.shown > 0 ? "visible" : "hidden";
}

/** After the pointer moved this frame: the open list's line under it is highlighted. */
function hover062(): void {
  const r = set062.open ? set062.rows.get(set062.open) : null;
  for (const o of r?.opts ?? []) {
    const at = inPanel(o, 0);
    const top = at.y - o.offsetHeight / 2;
    o.classList.toggle("hot", cur.x >= at.x && cur.x <= at.x + o.offsetWidth && cur.y >= top && cur.y < top + o.offsetHeight);
  }
}

function script062(): Task[] {
  for (const c of companions) c.desktop.emit("context", { ...CONTEXT060 });
  buildSettings062();
  const girl = "cutegirl";
  const chloe = "chloe";
  const ashley = "plu";
  const kuro = "kuro";
  const modes = ["idle", "sit", "rest"];
  // ---- 0–4 s: personality idles, and Kuro's cat habits.
  capAt(0.3, "New in 0.1.62: each one has her own personality");
  // (They land at about 1.3 s.)
  idleCue(1.4, girl, "flex", 2.0, modes);
  idleCue(1.75, chloe, "armsCrossed", 2.4, modes);
  idleCue(2.1, ashley, "fidget", 2.2, modes);
  idleCue(2.45, kuro, "slowBlink", 2.2, modes);
  capAt(2.7, "Lizzy is spunky, Chloe tsundere, Ashley shy");
  idleCue(3.6, girl, "wink", 1.6, modes);
  idleCue(4.3, chloe, "pout", 2.2, modes);
  idleCue(4.4, ashley, "hairTwirl", 2.4, modes);
  idleCue(4.8, kuro, "groom", 3.0, modes);
  // ---- ~4.5 s: Settings ▸ Personalities, Ashley Shy → Yandere (the cues below follow the change).
  capAt(4.4, "Pick each one\u2019s personality in Settings");
  idleCue(8.0, ashley, "stare", 3.2, modes);
  // ---- the meals: captions as they happen.
  capWhen(10, () => mealSecs(girl) >= 2.2, "Dessert for two: \u201cItadakimasu!\u201d");
  capWhen(10, () => mealDoing(girl, "cheers") || mealDoing(chloe, "cheers"), "Cheers! \u266a");
  capWhen(12, () => mealDoing(kuro, "lap"), "Kuro laps her milk\u2026");
  capWhen(12, () => mealDoing(kuro, "nibble"), "\u2026and nibbles her little fish treat");
  let aaah = false;
  capWhen(10, () => (aaah = mealDoing(girl, "feedBite") || mealDoing(chloe, "feedBite")), "\u201cSay aaah~\u201d");
  capWhen(10, () => aaah && mealDoing(chloe, "pout"), "Tsundere Chloe loved it. Not that she\u2019d ever admit it!");
  capWhen(12, () => mealDoing(ashley, "feedBite"), "A treat for Kuro, from Ashley\u2019s hand");
  capWhen(10, () => mealEnding(girl), "\u201cGochisousama!\u201d \u2026and the table clears away");
  capWhen(12, () => mealEnding(kuro), "Caf\u00e9, a meal or dessert: alone or together");

  return [
    jump({ x: 1500, y: 780 }),
    until(4.4),
    run(() => (set062.to = 1)),
    wait(0.3),
    moveTo(() => selPoint(ashley), 0.8),
    button(true),
    wait(0.1),
    button(false, () => openList062(ashley)),
    wait(0.3),
    moveTo(() => optPoint(ashley, "yandere"), 0.65),
    wait(0.2),
    button(true),
    wait(0.1),
    button(false, () => {
      choose062(ashley, "yandere");
      cap062("Yandere Ashley only has eyes for you\u2026");
      // She stays on her feet for the pointer (no new idea of her own until the stare).
      const b = inside(cast(ashley));
      if (b.mode === "idle") b.ideaIn = Math.max(b.ideaIn, 4.5);
    }),
    wait(0.6),
    run(() => (set062.to = 0)),
    // ~8 s: the pointer by her; a yandere watches it.
    moveTo(() => {
      const ch = chestOf(cast(ashley));
      return { x: ch.x - H() * 0.55, y: ch.y - H() * 0.05 };
    }, 0.9),
    moveTo(() => ({ x: cur.x - 60, y: cur.y + 26 }), 0.9),
    wait(0.6),
    // ~10 s: Lizzy's menu, Eat together ▸ Dessert ▸ Chloe.
    run(() => {
      cap062("New: Eat together \u25b8 caf\u00e9, a meal or dessert");
      loadDice(girl, loaded([0.04], 59));
    }),
    ...fromMenu(girl, ["Eat together", "Dessert", cast(chloe).desktop.name], `meal:dessert:${indexOf061(chloe)}`),
    moveTo(() => ({ x: 1180, y: 330 }), 0.9),
    // ~18 s, once they have begun: Kuro's menu, Eat together ▸ Café ▸ Ashley.
    until(18.4),
    waitFor(() => free061(kuro) && free061(ashley), 3),
    run(() => {
      cap062("Kuro asks Ashley out to the caf\u00e9");
      loadDice(kuro, loaded([0.02], 59));
    }),
    ...fromMenu(kuro, ["Eat together", "Caf\u00e9", cast(ashley).desktop.name], `meal:cafe:${indexOf061(ashley)}`, () => {
      const h = headOf(cast(kuro));
      return { x: h.x, y: h.y + h.r * 0.6 };
    }),
    // Out of the way while they eat.
    moveTo(() => ({ x: 1540, y: 130 }), 1.4),
    waitFor(() => (mealOver(girl) && mealOver(kuro)) || sceneTime() >= 74, 80),
    wait(1.0),
    run(() => cap062("")),
    waitFor(() => !caps062.length, 3),
    wait(0.4),
  ];
}

const script: Task[] = preview ? previewScript() : preview060 ? script060() : preview061 ? script061() : preview062 ? script062() : [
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
  if (preview060 || preview061) frame060(dt);
  if (preview061 || preview062) frame061(dt);
  if (preview062) frame062(dt);
  stepScript(dt);
  if (preview062) hover062();
  sendCursor();
  for (const c of companions) {
    c.brain.tick(dt);
    stage(c);
    c.meals?.frame(EPOCH + simMs, 1);
  }
  relay();
  if (preview060 || preview061 || preview062) previewWatch();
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
    stage(c);
    // The refresh she may have started finishes in a microtask or two.
    for (let k = 0; k < 8; k++) await Promise.resolve();
    stream = 0;
  }
  relay();
  previewWatch();
  for (const a of document.getAnimations()) {
    a.pause();
    a.currentTime = (Number(a.currentTime) || 0) + dt * 1000;
  }
  cursorEl.style.transform = `translate(${cur.x - 2}px, ${cur.y - 2}px)`;
  return done;
}

Object.assign(window, { step: preview ? stepPreview : step, ready: true });
