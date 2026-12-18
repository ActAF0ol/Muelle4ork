// What a companion knows about the desktop, and how it moves its window.
// All coordinates are physical screen pixels.

import type { Dance, Game, Meal, Point } from "./types";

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
  /** She talks to the user now and then: facts, the weather, the time, what they are up to (0.1.60). */
  talk: boolean;
  /** How often she talks while `talk` is on: 0 now and then (~20 min) … 1 chatty (almost non-stop, from 0.1.61). */
  chattiness: number;
  /** She may comment on the kind of app in front (from its program name only; nothing leaves the PC). */
  appAware: boolean;
  /** Companions out together play, dance and chat with each other. */
  social: boolean;
  /** How often they play together while `social` is on: 0 once in a while … 1 all the time (0.1.61). */
  playAmount: number;
  /** She keeps clear of where the user is typing, and walks away if she is in the way. */
  avoidTyping: boolean;
  /**
   * Each character's personality by `companion_id` (0.1.62), for the
   * characters out, defaults already applied; see personality.ts
   * (`personalityOf`). Optional: an older Dock sends none.
   */
  personalities?: Readonly<Record<string, string>>;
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
  talk: true,
  chattiness: 0.35,
  appAware: true,
  social: true,
  playAmount: 0.5,
  avoidTyping: true,
};

/** A menu command for one companion. */
/**
 * A menu choice. "play" plays with anyone free; `play:<index>` with that
 * companion (her init index), any game they can; `play:<index>:<game>` that
 * game (one of PAIR_GAMES for the pair). The partner may be on another
 * monitor: one of them goes over.
 */
export type Command =
  | "tuck"
  | "return"
  | "nap"
  | "wake"
  | "time"
  | "chat"
  | "play"
  | `play:${number}`
  | `play:${number}:${Game}`
  | "dance"
  | `dance:${Dance}`
  // Meals (0.1.62), from "Eat together ▸": "meal" a surprise meal and
  // "meal:<meal>" the one picked, each with whoever is free nearby (else
  // alone); "meal:<meal>:<index>" with the companion at that window index,
  // or alone when the index is her own ("Just me").
  | "meal"
  | `meal:${Meal}`
  | `meal:${Meal}:${number}`;

/** What a companion tells the others about herself through `Desktop.status`. */
export interface PeerStatus {
  /** Her feet, screen pixels. */
  x: number;
  y: number;
  /** Her height on screen (soles to the top of the head), screen pixels. */
  height: number;
  /** The index of the screen she is on (in `Surfaces.screens`). */
  screen: number;
  /** What she stands on: the floor of her screen, a window's top edge, or nothing (air, held, tucked, hidden). */
  on: "floor" | "ledge" | "none";
  /** The window whose top edge she stands on when `on` is "ledge", else 0. */
  window: number;
  /** Free to be asked to play: awake, on screen, on her feet, not held, not busy with anyone or anything. */
  free: boolean;
  /** Body turn, as `Motion.facing`. */
  facing: number;
}

/** Another companion out, as the mate process relays her status. */
export interface Peer extends PeerStatus {
  /** Her window's index (`MateInit.index`): the address for `Desktop.social`. */
  index: number;
  kind: "vrm" | "cat";
  name: string;
  /** Her character id (`MateInit.id`, e.g. "cutegirl"), for her personality (0.1.62); missing from an older mate process. */
  id?: string;
}

/**
 * A message between two companions. The mate process only relays it (an
 * object with string `kind` and `id`, at most 4 KiB as JSON); the brain owns
 * what the kinds mean (see social.ts).
 */
export interface SocialMessage {
  kind: string;
  id: string;
  [field: string]: unknown;
}

/** Keyboard activity, inferred without reading a single key. */
export interface Typing {
  /** Typing now: input without the pointer moving within the last ~4 s. */
  active: boolean;
  /**
   * Where the typing happens, screen pixels: a band around the text caret
   * when the app shows one (clamped to its window), else the focused
   * window's frame; null when unknown or when `active` is false.
   */
  zone: Rect | null;
}

/** The kind of app in front, from its program's name only (never titles or contents). */
export type AppKind =
  | "code"
  | "terminal"
  | "browser"
  | "writing"
  | "spreadsheet"
  | "slides"
  | "email"
  | "chat"
  | "meeting"
  | "music"
  | "video"
  | "design"
  | "game"
  | "files"
  | "notes";

/** The weather as the Dock last fetched it (the companions never go online). */
export interface Weather {
  temperature: number;
  unit: "C" | "F";
  condition: "clear" | "partly" | "cloudy" | "fog" | "drizzle" | "rain" | "snow" | "storm";
  /** Daytime at the place. */
  day: boolean;
  /** Today's high and low in `unit`, when known. */
  high: number | null;
  low: number | null;
}

/** What she may talk about, sent on change. */
export interface Context {
  /** The app in front; null for other apps, when unknown or while `appAware` is off. */
  app: AppKind | null;
  /** null while the Dock's weather is off, or its last update is over 3 hours old. */
  weather: Weather | null;
  /** null on PCs without a battery. */
  battery: { percent: number; charging: boolean } | null;
}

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
  command: (name: Command) => void;
  /** The other companions out (not this one), on any change of theirs; [] when she is alone. */
  peers: (peers: Peer[]) => void;
  /** A message from the companion whose index is `from`. */
  social: (from: number, message: SocialMessage) => void;
  /** Typing started, stopped or moved (only while `avoidTyping` is on; otherwise never active). */
  typing: (typing: Typing) => void;
  /** The app in front, the weather or the battery changed. */
  context: (context: Context) => void;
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
  /** Tells the other companions where she is and whether she is free (on change, at most ~4 a second). */
  status(status: PeerStatus): void;
  /**
   * Puts her window in front of the other companions' (still behind the
   * user's windows' rules as before; never takes the focus). For a hug, a
   * kiss or petting the cat: whoever must be drawn in front asks (0.1.61).
   */
  raise(): void;
  /** Sends a message to the companion whose index is `to`. */
  social(to: number, message: SocialMessage): void;
  on<K extends keyof DesktopEvents>(event: K, handler: DesktopEvents[K]): void;
}
