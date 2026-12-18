// The companion window's link to the mate process (apps/mate/src-tauri):
// commands go out with `invoke`, events come in on this window only.

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { DEFAULT_SETTINGS } from "./desktop";
import { personalitiesFrom } from "./personality";
import type {
  Alarm,
  Command,
  CompanionSettings,
  Context,
  Desktop,
  DesktopEvents,
  Ledge,
  MateInit,
  Peer,
  PeerStatus,
  SavedPlace,
  SocialMessage,
  Surfaces,
  Typing,
} from "./desktop";
import type { Point } from "./types";

type EventName = keyof DesktopEvents;

/** What each event carries over the wire (`mate://<name>`). */
interface Payloads {
  cursor: { x: number; y: number; buttons: number };
  idle: number;
  ledge: Ledge | null;
  fullscreen: boolean;
  maximized: boolean;
  alarm: Alarm;
  /** Read through `settingsFrom`: an older process may leave fields out. */
  settings: Partial<CompanionSettings>;
  command: Command;
  peers: Peer[];
  social: { from: number; message: SocialMessage };
  typing: Typing;
  context: Context;
}

const EVENTS: readonly EventName[] = [
  "cursor",
  "idle",
  "ledge",
  "fullscreen",
  "maximized",
  "alarm",
  "settings",
  "command",
  "peers",
  "social",
  "typing",
  "context",
];
/** States: a handler added late gets the latest one at once. */
const STATES: ReadonlySet<EventName> = new Set<EventName>([
  "cursor",
  "idle",
  "fullscreen",
  "maximized",
  "settings",
  "peers",
  "typing",
  "context",
]);
/** Moments: kept until the first handler for them is added. */
const MOMENTS: ReadonlySet<EventName> = new Set<EventName>(["alarm", "command", "social"]);

type Handlers = { [K in EventName]: DesktopEvents[K][] };

function call<K extends EventName>(name: K, handler: DesktopEvents[K], payload: Payloads[K]): void {
  if (name === "cursor") {
    const p = payload as Payloads["cursor"];
    (handler as DesktopEvents["cursor"])({ x: p.x, y: p.y }, p.buttons);
  } else if (name === "social") {
    const p = payload as Payloads["social"];
    (handler as DesktopEvents["social"])(p.from, p.message);
  } else {
    (handler as (value: Payloads[K]) => void)(payload);
  }
}

/** A number from the process, kept within `[min, max]`; anything else is `fallback`. */
function within(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** The settings as the process sent them (`settings::CompanionSettings`),
 * with `DEFAULT_SETTINGS` for any field missing or out of shape. */
export function settingsFrom(sent: Partial<CompanionSettings> | null | undefined): CompanionSettings {
  const s = sent ?? {};
  const d = DEFAULT_SETTINGS;
  return {
    size: within(s.size, d.size, 0.15, 0.6),
    hop: flag(s.hop, d.hop),
    play: flag(s.play, d.play),
    napMinutes: within(s.napMinutes, d.napMinutes, 0, 60),
    tuckWhenMaximized: flag(s.tuckWhenMaximized, d.tuckWhenMaximized),
    frameRate: s.frameRate === 60 || s.frameRate === 30 ? s.frameRate : d.frameRate,
    seeThrough: flag(s.seeThrough, d.seeThrough),
    opacity: within(s.opacity, d.opacity, 0.2, 0.9),
    activity: within(s.activity, d.activity, 0, 1),
    travel: within(s.travel, d.travel, 0, 1),
    talk: flag(s.talk, d.talk),
    chattiness: within(s.chattiness, d.chattiness, 0, 1),
    appAware: flag(s.appAware, d.appAware),
    social: flag(s.social, d.social),
    playAmount: within(s.playAmount, d.playAmount, 0, 1),
    avoidTyping: flag(s.avoidTyping, d.avoidTyping),
    personalities: personalitiesFrom(s.personalities),
  };
}

/** A fire-and-forget command: the window never waits on placement. */
function send(command: string, args: Record<string, unknown>): void {
  invoke(command, args).catch(() => {
    // The process is going away, or the window is closing.
  });
}

export async function connect(): Promise<{
  desktop: Desktop;
  init: MateInit;
  loadCharacter(): Promise<ArrayBuffer | null>;
}> {
  const handlers: Handlers = {
    cursor: [],
    idle: [],
    ledge: [],
    fullscreen: [],
    maximized: [],
    alarm: [],
    settings: [],
    command: [],
    peers: [],
    social: [],
    typing: [],
    context: [],
  };
  const latest = new Map<EventName, unknown>();
  const waiting = new Map<EventName, unknown[]>();

  function deliver<K extends EventName>(name: K, sent: Payloads[K]): void {
    const payload = (name === "settings" ? settingsFrom(sent as Payloads["settings"]) : sent) as Payloads[K];
    const list = handlers[name] as DesktopEvents[K][];
    if (STATES.has(name)) latest.set(name, payload);
    if (list.length === 0) {
      if (MOMENTS.has(name)) waiting.set(name, [...(waiting.get(name) ?? []), payload].slice(-8));
      return;
    }
    for (const handler of list) call(name, handler, payload);
  }

  // Listening before `init`: the process sends the current state once a
  // window has called it, and nothing may be lost in between.
  const me = getCurrentWebviewWindow();
  await Promise.all(EVENTS.map((name) => me.listen<Payloads[typeof name]>(`mate://${name}`, (e) => deliver(name, e.payload))));
  const sent = await invoke<Omit<MateInit, "settings"> & { settings?: Partial<CompanionSettings> }>("init");
  const init: MateInit = { ...sent, settings: settingsFrom(sent.settings) };

  const desktop: Desktop = {
    surfaces: () => invoke<Surfaces>("surfaces"),
    place(x, y, width, height) {
      send("place", { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
    },
    show(visible) {
      send("show", { visible });
    },
    catchPointer(on) {
      send("catch_pointer", { on });
    },
    follow(window, at) {
      send("follow", { window, at: Math.round(at) });
    },
    menu(at: Point) {
      send("menu", { x: Math.round(at.x), y: Math.round(at.y) });
    },
    save(place: SavedPlace) {
      send("save", { place });
    },
    status(status: PeerStatus) {
      send("status", { status });
    },
    raise() {
      send("raise", {});
    },
    social(to: number, message: SocialMessage) {
      send("social", { to, message });
    },
    on(name, handler) {
      (handlers[name] as (typeof handler)[]).push(handler);
      if (STATES.has(name) && latest.has(name)) {
        call(name, handler, latest.get(name) as Payloads[typeof name]);
      }
      const kept = waiting.get(name);
      if (kept) {
        waiting.delete(name);
        for (const payload of kept) call(name, handler, payload as Payloads[typeof name]);
      }
    },
  };

  async function loadCharacter(): Promise<ArrayBuffer | null> {
    if (init.character.kind === "cat") return null;
    const data = await invoke<ArrayBuffer>("character");
    return data.byteLength > 0 ? data : null;
  }

  return { desktop, init, loadCharacter };
}
