// What a companion knows about the desktop, and how it moves its window.
// All coordinates are physical screen pixels.

import type { Point } from "./types";

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Screen {
  bounds: Rect;
  /** The screen minus the menu bar and a Dock that keeps its space. */
  work: Rect;
  /** Physical pixels per CSS pixel. */
  scale: number;
}

/** The visible part of a window's top edge, where a companion can stand or sit. */
export interface Ledge {
  window: number;
  left: number;
  right: number;
  top: number;
}

export interface Surfaces {
  screens: Screen[];
  ledges: Ledge[];
}

export interface CompanionSettings {
  /** Character height as a share of the screen's working height. */
  size: number;
  hop: boolean;
  play: boolean;
  /** Minutes without input before napping; 0 never naps. */
  napMinutes: number;
  /** Tuck away at a screen edge while a window is maximized (off by default from 0.1.59). */
  tuckWhenMaximized: boolean;
  frameRate: 30 | 60;
  /** Draw the characters see-through so what is behind them shows. */
  seeThrough: boolean;
  /** How solid they are while `seeThrough` is on: 0.2 (faint) … 0.9 (nearly solid). */
  opacity: number;
  /** How lively she is: 0 lazy (mostly lounging, rarely moves) … 1 wild (always on the go). */
  activity: number;
  /** How often she wanders to another monitor: 0 stays on her own … 1 roams them all. */
  travel: number;
}

export const DEFAULT_SETTINGS: CompanionSettings = {
  size: 0.36,
  hop: true,
  play: true,
  napMinutes: 5,
  tuckWhenMaximized: false,
  frameRate: 30,
  seeThrough: false,
  opacity: 0.6,
  activity: 0.5,
  travel: 0.3,
};

export interface Alarm {
  label: string;
}

export interface SavedPlace {
  /** Index of the screen and the share of its width, so a resolution change keeps her near. */
  screen: number;
  across: number;
}

export interface DesktopEvents {
  /** The pointer moved (screen pixels); `buttons` bit 0 is the left button held. */
  cursor: (at: Point, buttons: number) => void;
  /** Seconds since the last keyboard or mouse input, about once a second. */
  idle: (seconds: number) => void;
  /** The followed window's ledge moved or went away (null). */
  ledge: (ledge: Ledge | null) => void;
  /** A full-screen app covers this companion's screen, or stopped covering it. */
  fullscreen: (covered: boolean) => void;
  /** A maximized window covers this companion's screen, or stopped covering it. */
  maximized: (covered: boolean) => void;
  /** An alarm went off. */
  alarm: (alarm: Alarm) => void;
  settings: (settings: CompanionSettings) => void;
  /** A menu choice for this companion. */
  command: (name: "tuck" | "return" | "nap" | "wake" | "time") => void;
}

/** One character to show, as the mate process chose it for this window. */
export interface CharacterInfo {
  /** `companion_id`: a built-in name or `user-…`. */
  id: string;
  /** "vrm" loads a model file; "cat" is Kuro, drawn in code. */
  kind: "vrm" | "cat";
  name: string;
}

export interface MateInit {
  /** This window's place among the companions out (0 …), to spread them out. */
  index: number;
  character: CharacterInfo;
  settings: CompanionSettings;
  place: SavedPlace | null;
}

export interface Desktop {
  surfaces(): Promise<Surfaces>;
  /** Places this companion's window (screen pixels, whole numbers). */
  place(x: number, y: number, width: number, height: number): void;
  /** Hides or shows the window without forgetting where it was. */
  show(visible: boolean): void;
  /** true catches the pointer (over the character), false lets clicks through. */
  catchPointer(on: boolean): void;
  /** Reports moves of one window's ledge through the `ledge` event; null stops. */
  follow(window: number | null, at: number): void;
  /** Opens this companion's menu at a screen point. */
  menu(at: Point): void;
  save(place: SavedPlace): void;
  on<K extends keyof DesktopEvents>(event: K, handler: DesktopEvents[K]): void;
}
