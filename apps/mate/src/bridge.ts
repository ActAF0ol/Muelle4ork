// The companion window's link to the mate process (apps/mate/src-tauri):
// commands go out with `invoke`, events come in on this window only.

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { Alarm, CompanionSettings, Desktop, DesktopEvents, Ledge, MateInit, SavedPlace, Surfaces } from "./desktop";
import type { Point } from "./types";

type EventName = keyof DesktopEvents;
type Command = Parameters<DesktopEvents["command"]>[0];

/** What each event carries over the wire (`mate://<name>`). */
interface Payloads {
  cursor: { x: number; y: number; buttons: number };
  idle: number;
  ledge: Ledge | null;
  fullscreen: boolean;
  maximized: boolean;
  alarm: Alarm;
  settings: CompanionSettings;
  command: Command;
}

const EVENTS: readonly EventName[] = ["cursor", "idle", "ledge", "fullscreen", "maximized", "alarm", "settings", "command"];
/** States: a handler added late gets the latest one at once. */
const STATES: ReadonlySet<EventName> = new Set<EventName>(["cursor", "idle", "fullscreen", "maximized", "settings"]);
/** Moments: kept until the first handler for them is added. */
const MOMENTS: ReadonlySet<EventName> = new Set<EventName>(["alarm", "command"]);

type Handlers = { [K in EventName]: DesktopEvents[K][] };

function call<K extends EventName>(name: K, handler: DesktopEvents[K], payload: Payloads[K]): void {
  if (name === "cursor") {
    const p = payload as Payloads["cursor"];
    (handler as DesktopEvents["cursor"])({ x: p.x, y: p.y }, p.buttons);
  } else {
    (handler as (value: Payloads[K]) => void)(payload);
  }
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
  };
  const latest = new Map<EventName, unknown>();
  const waiting = new Map<EventName, unknown[]>();

  function deliver<K extends EventName>(name: K, payload: Payloads[K]): void {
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
  const init = await invoke<MateInit>("init");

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
