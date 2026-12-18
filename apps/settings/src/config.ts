import { Channel, invoke } from "@tauri-apps/api/core";

export type Language =
  | "auto"
  | "es"
  | "en"
  | "fr"
  | "zh"
  | "hi"
  | "ar"
  | "bn"
  | "pt"
  | "ru"
  | "ko";
export type IslandStyle = "notch" | "bubble";
export type GenieSpeed = "normal" | "fast" | "faster";
/** Which apps open their window previews while hovered. */
export type WindowPreviews = "always" | "multiple" | "never";
/** A card at the Dock's end, after the apps. */
export type DockWidget = "weather" | "clock";
export type MascotCharacter =
  | "crab"
  | "cat"
  | "fox"
  | "capybara"
  | "mochi"
  | "girl"
  | "santa";
export type DockPosition = "left" | "bottom" | "right";
export type DockApps = "all" | "display";
export type DockDensity = "compact" | "normal" | "spacious";
export type DockAutoHideSpeed = "smooth" | "normal" | "fast";
/** View of the existing two settings; saved atomically as a mutually exclusive pair. */
export type DockHidingMode = "visible" | "automatic" | "intelligent";
/** `auto` follows Windows' light or dark mode. */
export type Appearance =
  | "auto"
  | "light"
  | "dark"
  | "frosted"
  | "clear"
  | "liquidGlass";
export interface WeatherLocation {
  latitudeE2: number;
  longitudeE2: number;
  updatedAt: number;
}
export interface LocatedWeather extends WeatherLocation {
  city?: WeatherCity | null;
}
export type WeatherLocationMode = "auto" | "city";
export type WeatherTemperatureUnit = "celsius" | "fahrenheit";
export interface WeatherCity { label: string; latitudeE2: number; longitudeE2: number; timezone?: string | null }

export type SearchMonitor = "mouse" | "active" | "primary";
export type SearchEngine = "google" | "bing" | "duckduckgo" | "brave" | "ecosia" | "startpage" | "custom";
export type SearchTheme = "dock" | "windows" | "light" | "dark";
export interface SearchKeyword {
  word: string;
  url: string;
}

/** Mirrors `muelle_config::SearchConfig`. */
export interface SearchConfig {
  enabled: boolean;
  hotkey: string;
  monitor: SearchMonitor;
  keepQuery: boolean;
  theme: SearchTheme;
  glass: boolean;
  opacity: number;
  corners: number;
  closeOnBlur: boolean;
  width: number;
  position: number;
  maxRows: number;
  compact: boolean;
  headers: boolean;
  showApps: boolean;
  showSystemSettings: boolean;
  showFolders: boolean;
  showFiles: boolean;
  showContents: boolean;
  showDefinitions: boolean;
  showCalculator: boolean;
  showAddresses: boolean;
  showWebSearch: boolean;
  contentResults: number;
  learn: boolean;
  standardFolders: Record<"desktop" | "documents" | "downloads" | "pictures" | "music" | "videos", boolean>;
  folders: string[];
  excludedFolders: string[];
  hiddenFiles: boolean;
  refreshMinutes: number;
  engine: SearchEngine;
  customSearch: string;
  keywordsEnabled: boolean;
  keywords: SearchKeyword[];
}

/** The ranges `muelle_config` keeps these settings within. */
export const SEARCH_LIMITS = {
  width: { min: 520, max: 960 },
  opacity: { min: 30, max: 95 },
  corners: { min: 0, max: 28 },
  position: { min: 0, max: 40 },
  maxRows: { min: 4, max: 12 },
  contentResults: { min: 1, max: 6 },
} as const;

/** Mirrors `muelle_config::MenuBarIcon`. */
export type MenuBarIcon = "ring" | "windows" | "custom";
/** Mirrors `muelle_config::MenuBarAccentColor`. */
export type MenuBarAccentColor = "rainbow" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink";
/** Mirrors `muelle_config::MenuBarAccentAnimation`. */
export type MenuBarAccentAnimation = "sweep" | "aura" | "still";
/** Mirrors `muelle_config::MenuBarAccentSpeed`. */
export type MenuBarAccentSpeed = "slow" | "normal" | "fast";
/** `muelle_config::MENU_BAR_ACCENT_BRIGHTNESS_RANGE`, in percent. */
export const MENU_BAR_ACCENT_BRIGHTNESS = { min: 10, max: 100 } as const;
/** `muelle_config::MenuBarAccentColor::rgb`, in rainbow order. */
export const MENU_BAR_ACCENT_RGB: Readonly<Record<Exclude<MenuBarAccentColor, "rainbow">, readonly [number, number, number]>> = {
  red: [255, 59, 48],
  orange: [255, 149, 0],
  yellow: [255, 214, 10],
  green: [48, 209, 88],
  teal: [64, 200, 224],
  blue: [10, 132, 255],
  purple: [191, 90, 242],
  pink: [255, 55, 95],
};
/** `muelle_config::MenuBarAccentSpeed::sweep_seconds` and `breath_seconds`. */
export const MENU_BAR_ACCENT_SECONDS: Readonly<Record<MenuBarAccentSpeed, { sweep: number; breath: number }>> = {
  slow: { sweep: 18, breath: 8 },
  normal: { sweep: 10, breath: 5 },
  fast: { sweep: 5, breath: 3 },
};
/** Mirrors `muelle_config::DockEffect`. */
export type DockEffect = "off" | "ripples" | "wake" | "glow" | "shimmer" | "aurora";
/** Mirrors `muelle_config::DockEffectColor`: white, the glow's colors or the rainbow. */
export type DockEffectColor = "white" | MenuBarAccentColor;
/** `muelle_config::DOCK_EFFECT_STRENGTH_RANGE`, in percent. */
export const DOCK_EFFECT_STRENGTH = { min: 10, max: 100 } as const;
/** `muelle_config::DOCK_TRANSPARENCY_RANGE` and `DOCK_TRANSPARENCY_THEME`, in
 * percent: at `theme` the glass is the theme's own. */
export const DOCK_TRANSPARENCY = { min: 0, max: 100, theme: 50 } as const;
/** Why a picture was refused: `muelle_shell::menu_icon::Problem` codes. */
export type IconProblem = "format" | "size" | "square" | "dimensions" | "save";

/** Mirrors `muelle_config::Config`. */
export interface Config {
  version: number;
  pinned: string[];
  recent: string[];
  autoHide: boolean;
  smartHide: boolean;
  iconSize: number;
  magnification: boolean;
  magnifiedSize: number;
  dockPosition: DockPosition;
  dockMonitor: string | null;
  /** Show simultaneous Docks on every connected display at the same time. */
  dockAllDisplays?: boolean;
  dockApps?: DockApps;
  dockEdgeGap: number;
  /** Space between the dock and maximized windows; 0 lets them touch. */
  dockWindowGap?: number;
  dockDensity: DockDensity;
  dockAutoHideSpeed: DockAutoHideSpeed;
  showStart: boolean;
  showTrash: boolean;
  showDownloads: boolean;
  pinExplorer: boolean;
  genie: boolean;
  genieSpeed: GenieSpeed;
  showMinimized: boolean;
  showOtherWorkspaces: boolean;
  windowPreviews: WindowPreviews;
  clickShowsWindows: boolean;
  jumpLists: boolean;
  menuBar: boolean;
  menuBarAutoHide: boolean;
  menuBarSmartHide?: boolean;
  aiUsage: boolean;
  menuBarMusic: boolean;
  /** Recent default-output levels beside the track title; opt-in, without PCM capture. */
  menuBarMusicVisualizer?: boolean;
  menuBarIslandStyle: IslandStyle;
  /** Expand the music or AI usage island automatically on pointer hover. */
  menuBarIslandHoverExpand?: boolean;
  /** A bell at the right end of the menu bar that opens the notification center. */
  menuBarNotifications: boolean;
  /** What the clock opens (an app, shortcut or URI); null for the notification center. */
  menuBarClockTarget: string | null;
  accessoryBattery: boolean;
  weather?: boolean;
  /** The time and date in the Dock, beside the weather (issue #159). */
  dockClock?: boolean;
  /** The cards' order, as dragged in the Dock. */
  dockWidgetOrder?: string[];
  /** A camera from a UniFi Protect console in the Dock. */
  dockCamera?: boolean;
  /** How the Dock reaches the console: on this network, or through ui.com. */
  cameraRoute?: CameraRoute;
  /** The console's address, `host` or `host:port`. */
  cameraConsole?: string | null;
  /** The SHA-256 of the console's certificate, trusted when it was connected. */
  cameraCertificate?: string | null;
  /** The console's id at ui.com and its name, for the cloud route. */
  cameraHost?: string | null;
  cameraHostName?: string | null;
  cameraId?: string | null;
  cameraName?: string | null;
  /** Seconds between snapshots (`CAMERA_REFRESH`). */
  cameraRefreshSeconds?: number;
  cameraWindowOnTop?: boolean;
  weatherTemperatureUnit?: WeatherTemperatureUnit;
  weatherLocation?: WeatherLocation | null;
  weatherAutoCity?: WeatherCity | null;
  weatherLocationMode?: WeatherLocationMode;
  weatherCity?: WeatherCity | null;
  menuBarSystemMonitor?: boolean;
  /** The menu bar on every display, not only the primary one. */
  menuBarAllDisplays?: boolean;
  /** As on macOS, the bar of a display not in use dims. */
  menuBarDimInactive?: boolean;
  /** Each notification icon's current picture, relayed from what apps send. */
  menuBarLiveTrayIcons?: boolean;
  showIndicators: boolean;
  showRecents: boolean;
  /** A divider between pinned apps and running apps that are not pinned. */
  separatePinned?: boolean;
  bounceOnOpen: boolean;
  mascot: boolean;
  mascotCharacter?: MascotCharacter;
  mascotAlwaysVisible?: boolean;
  mascotBreakReminder?: boolean;
  checkUpdates: boolean;
  autoUpdate: boolean;
  language: Language;
  appearance: Appearance;
  /** The menu bar's own theme; null (or missing) gives it the dock's. */
  menuBarAppearance: Appearance | null;
  /** The folder shown at the right of the dock, whose contents open as a menu. */
  shortcutsFolder: string | null;
  search: SearchConfig;
  menuBarCircle?: boolean;
  menuBarCircleMenu?: boolean;
  menuBarIcon?: MenuBarIcon;
  menuBarIconFile?: string | null;
  menuBarIconAnimation?: boolean;
  /** A soft glow of color across the menu bar, over its glass. */
  menuBarAccent?: boolean;
  menuBarAccentColor?: MenuBarAccentColor;
  menuBarAccentAnimation?: MenuBarAccentAnimation;
  menuBarAccentSpeed?: MenuBarAccentSpeed;
  /** In percent, within `MENU_BAR_ACCENT_BRIGHTNESS`. */
  menuBarAccentBrightness?: number;
  /** In percent, within `DOCK_TRANSPARENCY`. */
  dockTransparency?: number;
  /** Light in the Dock's glass as the pointer moves over it. */
  dockEffect?: DockEffect;
  dockEffectColor?: DockEffectColor;
  /** In percent, within `DOCK_EFFECT_STRENGTH`. */
  dockEffectStrength?: number;
  /** Desktop companions: characters on the desktop (`muelle-mate.exe`). */
  companions?: boolean;
  /** The characters out, by id, at most `COMPANIONS.atOnce`; may be empty
   * (Desktop companions on, nobody out). */
  companionCharacters?: string[];
  /** Height in percent of the screen's working height, within `COMPANIONS.size`. */
  companionSize?: number;
  companionHop?: boolean;
  companionPlay?: boolean;
  /** Minutes without input before they nap; 0 never. */
  companionNapMinutes?: number;
  /** Tuck away while a maximized window covers the screen; off by default.
   * Replaced `companionTuckWhenMaximized`, whose saved value is ignored. */
  companionTuckForMaximized?: boolean;
  /** Draw them see-through, at `companionOpacity`. */
  companionSeeThrough?: boolean;
  /** How solid they are while see-through, in percent, within `COMPANIONS.opacity`. */
  companionOpacity?: number;
  /** How lively they are, in percent: 0 lazy … 100 wild. */
  companionActivity?: number;
  /** How often they wander to another monitor, in percent: 0 stays put … 100 roams. */
  companionTravel?: number;
  /** 60 fps instead of 30. */
  companionSmooth?: boolean;
  /** They talk to the user now and then: facts, the weather, the time, a
   * cheer. On by default. */
  companionTalk?: boolean;
  /** How often they talk while `companionTalk` is on, in percent, within
   * `COMPANIONS.chattiness`: 0 now and then … 100 chatty. */
  companionChattiness?: number;
  /** While `companionTalk` is on, they may comment on the kind of app in
   * front, told from its program name only. On by default. */
  companionAppAware?: boolean;
  /** Companions out together play, dance and chat with each other. On by default. */
  companionSocial?: boolean;
  /** How often they play together while `companionSocial` is on, in percent,
   * within `COMPANIONS.playAmount`: 0 once in a while … 100 all the time. */
  companionPlayAmount?: number;
  /** They keep clear of where the user is typing; keys are never read. On by default. */
  companionAvoidTyping?: boolean;
  companionAlarms?: CompanionAlarm[];
  /** Each woman's personality by character id (`PERSONALITIES`); empty until
   * the user picks, which gives each her default (`personalityOf`). Never
   * holds a cat. A value from a later version may show up: it counts as unset. */
  companionPersonalities?: Record<string, string>;
  /** Each character's own settings by id (0.1.63): a field set overrides,
   * for her alone, the global it names (`CHARACTER_GLOBALS`); one unset
   * follows it. Settings and a companion's own menu ("Play with the
   * pointer") both write it. */
  companionCharacterSettings?: Record<string, CompanionCharacterSettings>;
}

/** One character's own settings (`muelle_config::CompanionCharacterSettings`):
 * each the same type and range as the global it overrides. */
export interface CompanionCharacterSettings {
  size?: number;
  seeThrough?: boolean;
  opacity?: number;
  activity?: number;
  travel?: number;
  hop?: boolean;
  play?: boolean;
  napMinutes?: number;
  talk?: boolean;
  chattiness?: number;
  social?: boolean;
  playAmount?: number;
}
export type CharacterSetting = keyof CompanionCharacterSettings;
/** A character's settings as she lives them: her own, else the globals. */
export type CharacterSettings = Required<CompanionCharacterSettings>;

/** The global each of a character's own settings overrides. */
export const CHARACTER_GLOBALS = {
  size: "companionSize",
  seeThrough: "companionSeeThrough",
  opacity: "companionOpacity",
  activity: "companionActivity",
  travel: "companionTravel",
  hop: "companionHop",
  play: "companionPlay",
  napMinutes: "companionNapMinutes",
  talk: "companionTalk",
  chattiness: "companionChattiness",
  social: "companionSocial",
  playAmount: "companionPlayAmount",
} as const satisfies Record<CharacterSetting, keyof Config>;
export const CHARACTER_SETTINGS = Object.keys(CHARACTER_GLOBALS) as CharacterSetting[];

/** Mirrors `muelle_config::CompanionAlarm`. */
export interface CompanionAlarm {
  /** `HH:MM` on a 24-hour clock. */
  time: string;
  label: string;
  /** Bit 0 is Monday … bit 6 Sunday. */
  days: number;
  enabled: boolean;
}

/** The limits and defaults `muelle_config::companions` keeps. */
export const COMPANIONS = {
  atOnce: 4,
  alarms: 20,
  label: 40,
  size: { min: 15, max: 60, default: 36 },
  nap: { default: 5, choices: [0, 1, 2, 5, 10, 15, 30, 60] },
  opacity: { min: 20, max: 90, default: 60 },
  activity: { min: 0, max: 100, default: 50 },
  travel: { min: 0, max: 100, default: 30 },
  chattiness: { min: 0, max: 100, default: 35 },
  playAmount: { min: 0, max: 100, default: 50 },
  /** `companionTalk`, `companionAppAware`, `companionSocial` and
   * `companionAvoidTyping` until changed. */
  talk: true,
  appAware: true,
  social: true,
  avoidTyping: true,
  everyDay: 0x7f,
  default: "cutegirl",
} as const;

/** The range of each number a character can have of her own, as
 * `muelle_config` brings them into it. */
const CHARACTER_RANGES = {
  size: COMPANIONS.size,
  opacity: COMPANIONS.opacity,
  activity: COMPANIONS.activity,
  travel: COMPANIONS.travel,
  napMinutes: { min: 0, max: 60 },
  chattiness: COMPANIONS.chattiness,
  playAmount: COMPANIONS.playAmount,
} as const;
type NumberSetting = keyof typeof CHARACTER_RANGES;
const isNumberSetting = (key: CharacterSetting): key is NumberSetting => Object.hasOwn(CHARACTER_RANGES, key);

/** Everyone's settings: the globals, each with its default until changed. */
export function globalCharacterSettings(config: Partial<Config>): CharacterSettings {
  return {
    size: config.companionSize ?? COMPANIONS.size.default,
    seeThrough: config.companionSeeThrough ?? false,
    opacity: config.companionOpacity ?? COMPANIONS.opacity.default,
    activity: config.companionActivity ?? COMPANIONS.activity.default,
    travel: config.companionTravel ?? COMPANIONS.travel.default,
    hop: config.companionHop ?? true,
    play: config.companionPlay ?? true,
    napMinutes: config.companionNapMinutes ?? COMPANIONS.nap.default,
    talk: config.companionTalk ?? COMPANIONS.talk,
    chattiness: config.companionChattiness ?? COMPANIONS.chattiness.default,
    social: config.companionSocial ?? COMPANIONS.social,
    playAmount: config.companionPlayAmount ?? COMPANIONS.playAmount.default,
  };
}

/** Character `id`'s own settings, read as `muelle_config` reads them: a
 * field of the wrong type counts as unset, a number is rounded into its
 * range. */
export function ownCharacterSettings(config: Partial<Config>, id: string): CompanionCharacterSettings {
  const saved = config.companionCharacterSettings;
  const entry: unknown = saved && typeof saved === "object" && Object.hasOwn(saved, id) ? saved[id] : undefined;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return {};
  const own: Record<string, number | boolean> = {};
  for (const key of CHARACTER_SETTINGS) {
    const value: unknown = Object.hasOwn(entry, key) ? (entry as Record<string, unknown>)[key] : undefined;
    if (isNumberSetting(key)) {
      if (typeof value === "number" && Number.isFinite(value)) {
        const { min, max } = CHARACTER_RANGES[key];
        own[key] = Math.min(max, Math.max(min, Math.round(value)));
      }
    } else if (typeof value === "boolean") {
      own[key] = value;
    }
  }
  return own as CompanionCharacterSettings;
}

/** Character `id`'s settings as she lives them: hers, else everyone's. */
export function characterSettings(config: Partial<Config>, id: string): CharacterSettings {
  return { ...globalCharacterSettings(config), ...ownCharacterSettings(config, id) };
}

/** The whole map with `id`'s `key` set to `value` (a save replaces the map,
 * so everyone else's own settings go along). */
export function setCharacterSetting<K extends CharacterSetting>(
  saved: Readonly<Record<string, CompanionCharacterSettings>> | undefined,
  id: string,
  key: K,
  value: CharacterSettings[K],
): Record<string, CompanionCharacterSettings> {
  const hers = saved && Object.hasOwn(saved, id) && saved[id] && typeof saved[id] === "object" ? saved[id] : {};
  return { ...saved, [id]: { ...hers, [key]: value } };
}

/** The whole map without `id`'s own settings: she follows everyone's again. */
export function resetCharacterSettings(
  saved: Readonly<Record<string, CompanionCharacterSettings>> | undefined,
  id: string,
): Record<string, CompanionCharacterSettings> {
  return Object.fromEntries(Object.entries(saved ?? {}).filter(([other]) => other !== id));
}

/** Makes `id`'s settings everyone's: her values become the globals, and no
 * one keeps settings of her own. */
export function settingsForEveryone(config: Partial<Config>, id: string): Partial<Config> {
  const hers = characterSettings(config, id);
  const patch: Partial<Record<keyof Config, unknown>> = { companionCharacterSettings: {} };
  for (const key of CHARACTER_SETTINGS) patch[CHARACTER_GLOBALS[key]] = hers[key];
  return patch as Partial<Config>;
}

/**
 * The characters' own settings once the changes Settings made from `base`
 * to `local` are applied, field by field, onto `fresh`: what someone else
 * changed meanwhile (a companion's menu) stays, unless Settings changed the
 * same field.
 */
export function rebaseCharacterSettings(
  base: Readonly<Record<string, CompanionCharacterSettings>> | undefined,
  local: Readonly<Record<string, CompanionCharacterSettings>> | undefined,
  fresh: Readonly<Record<string, CompanionCharacterSettings>> | undefined,
): Record<string, CompanionCharacterSettings> {
  const entry = (map: typeof base, id: string): Record<string, unknown> =>
    map && Object.hasOwn(map, id) && map[id] && typeof map[id] === "object" ? map[id] as Record<string, unknown> : {};
  const result: Record<string, CompanionCharacterSettings> = { ...fresh };
  for (const id of new Set([...Object.keys(base ?? {}), ...Object.keys(local ?? {})])) {
    const before = entry(base, id);
    const after = entry(local, id);
    for (const key of CHARACTER_SETTINGS) {
      if (before[key] === after[key]) continue;
      const own: Record<string, unknown> = { ...entry(result, id) };
      if (after[key] === undefined) delete own[key];
      else own[key] = after[key];
      if (Object.keys(own).length > 0) result[id] = own as CompanionCharacterSettings;
      else delete result[id];
    }
  }
  return result;
}

/** How a woman companion acts and talks, in the order Settings offers them
 * (`apps/mate/src/personality.ts`, `muelle_config`'s personalities). Cats
 * have none: Kuro is always a sweet, playful cat. */
export const PERSONALITIES = ["sweet", "spunky", "flirty", "tough", "tsundere", "yandere", "shy", "annoying"] as const;
export type Personality = (typeof PERSONALITIES)[number];
/** Anyone without a choice saved, and every character the user adds. */
export const DEFAULT_PERSONALITY: Personality = "sweet";
/** The built-in women's own until the user picks another. */
export const BUILT_IN_PERSONALITY: Readonly<Record<string, Personality>> = {
  cutegirl: "spunky", // Lizzy
  chloe: "tsundere",
  plu: "sweet", // Ashley
};

export function isPersonality(value: unknown): value is Personality {
  return typeof value === "string" && (PERSONALITIES as readonly string[]).includes(value);
}

/** The personality a saved value names, whatever its case and the spaces
 * around it, as `muelle_config::parse_companion_personality` reads it. */
export function parsePersonality(value: unknown): Personality | undefined {
  const name = typeof value === "string" ? value.trim().toLowerCase() : undefined;
  return isPersonality(name) ? name : undefined;
}

/** A character's personality: the one saved for her, else her built-in
 * default, else sweet. A value this version doesn't know counts as unsaved. */
export function personalityOf(saved: Readonly<Record<string, string>> | undefined, id: string): Personality {
  const chosen = parsePersonality(saved && Object.hasOwn(saved, id) ? saved[id] : undefined);
  if (chosen) return chosen;
  return Object.hasOwn(BUILT_IN_PERSONALITY, id) ? BUILT_IN_PERSONALITY[id] : DEFAULT_PERSONALITY;
}

/** A character Settings can put out (`companions::CompanionEntry`). */
export interface CompanionEntry {
  id: string;
  name: string;
  author: string;
  /** The credit line a built-in character's author asked for. */
  credit: string | null;
  license: string;
  /** Whether its author allows sharing it; null if the file does not say. */
  redistribution: boolean | null;
  builtIn: boolean;
  kind: "vrm" | "cat";
  /** A small picture as a data URL. */
  thumbnail: string | null;
  /** The model file is not installed or cannot be read; for a built-in
   * character, also when the companion program is not installed. */
  missing: boolean;
}
/** Why a model was refused (`companions::Problem` codes). */
export type CompanionProblem = "format" | "size" | "save";
/** Whether `muelle-mate.exe` is installed beside Settings; the installer can
 * leave the companions out. Development builds always answer yes. */
export const companionsInstalled = () => invoke<boolean>("companions_installed");
export const listCompanions = () => invoke<CompanionEntry[]>("companions_list");
/** Asks for a .vrm file and keeps a copy; null if the user cancels. Fails
 * with a `CompanionProblem` code. `models` names the dialog's file type. */
export const addCompanion = (models: string) =>
  invoke<CompanionEntry | null>("companions_add", { models });
/** Deletes a character the user added (`user-` ids only). */
export const removeCompanion = (id: string) => invoke<void>("companions_remove", { id });

export const ICON_SIZE = { min: 24, max: 96 } as const;
export const DOCK_EDGE_GAP = { min: 0, max: 32 } as const;
export const DOCK_WINDOW_GAP = { min: 0, max: 32 } as const;
export const MAX_MAGNIFIED_SIZE = 160;

/** Seconds between camera snapshots: the choices offered, inside the
 * range the Dock accepts (`CAMERA_REFRESH_RANGE`). */
export const CAMERA_REFRESH = { min: 5, max: 600, choices: [10, 15, 30, 60, 120, 300, 600] } as const;

/** "local": straight to the console's address. "cloud": through ui.com's
 * cloud connector, from anywhere (`muelle_config::CameraRoute`). */
export type CameraRoute = "local" | "cloud";

/** A camera on the console, as Settings lists it. */
export interface CameraChoice { id: string; name: string; online: boolean }
/** What connecting to a console found. */
export interface CameraConnection {
  console: string;
  certificate: string;
  fingerprint: string;
  version: string;
  cameras: CameraChoice[];
}
/** How a camera command fails: a short code ("offline", "unauthorized",
 * "certificate" and so on), and when the console or ui.com refused, the
 * status it answered with and its own short reason. Older answers, and the
 * tests, give the code alone, as a string. */
export interface CameraFailure { code: string; status: number | null; said: string | null }
/** Whether the console's API key is saved; the key never comes back here. */
export const cameraKeySaved = () => invoke<boolean>("camera_key_saved");
/** Connects with `key`, or with the saved key when `key` is null. Fails
 * with a short code: "offline", "unauthorized", "certificate" and so on. */
export const connectCamera = (address: string, key: string | null) =>
  invoke<CameraConnection>("camera_connect", { console: address, key });
/** The cameras on a connected console, which must still show `certificate`. */
export const listCameras = (address: string, certificate: string) =>
  invoke<CameraChoice[]>("camera_list", { console: address, certificate });
export const forgetCamera = () => invoke<void>("camera_forget");

/** A console a ui.com key reaches. `protect` is null when ui.com doesn't say. */
export interface ConsoleChoice { id: string; name: string; protect: boolean | null }
/** What a console reached through ui.com has. */
export interface CloudCameras { version: string; cameras: CameraChoice[] }
/** Whether a ui.com key is saved; the key never comes back here. */
export const cameraCloudKeySaved = () => invoke<boolean>("camera_cloud_key_saved");
/** The consoles `key` reaches, or the saved key's when `key` is null. Fails
 * with a short code, as `connectCamera` does. */
export const connectCloud = (key: string | null) =>
  invoke<ConsoleChoice[]>("camera_cloud_connect", { key });
/** Protect's version and the cameras on a console, through ui.com. */
export const listCloudCameras = (host: string) =>
  invoke<CloudCameras>("camera_cloud_list", { host });
export const forgetCloud = () => invoke<void>("camera_cloud_forget");

export const loadConfig = () => invoke<Config>("get_config");
/** A `.catch` handler for failures the window recovers from on its own:
 * nothing is shown, but the error is written to muelle.log. */
export const logError = (context: string) => (error: unknown) => {
  void invoke<void>("log_frontend_error", { context, message: String(error) }).catch(() => { });
};
export const takeSettingsTarget = () =>
  invoke<"weather" | "camera" | null>("settings_target");
export const defaultConfig = () => invoke<Config>("default_config");
export const saveConfig = (patch: Partial<Config>, previewMascot = false) =>
  invoke<Config>("set_config", { patch, previewMascot });
export const getAutostart = () => invoke<boolean>("get_autostart");
/** Current Windows values for display only; never merge these into Config. */
export interface WindowsPreferences {
  animations: boolean;
  displays: {
    id: string;
    name: string;
    width: number;
    height: number;
    primary: boolean;
  }[];
}

let windowsPreferencesRequest: Promise<WindowsPreferences> | undefined;
/** Coalesce overlapping focus/StrictMode reads, but reread after returning from Windows Settings. */
export const loadWindowsPreferences = () =>
  windowsPreferencesRequest ??= invoke<WindowsPreferences>(
    "windows_preferences",
  )
    .finally(() => {
      windowsPreferencesRequest = undefined;
    });
export const openAnimationSettings = () =>
  invoke<void>("open_animation_settings");
export const setAutostart = (enabled: boolean) =>
  invoke<void>("set_autostart", { enabled });
/** The folder the user picks, or null if they cancel. */
export const pickFolder = (current: string | null) =>
  invoke<string | null>("pick_folder", { current });
/** An app or shortcut for the clock to open, or null if the user cancels. */
export const pickClockTarget = (
  current: string | null,
  apps: string,
  all: string,
) => invoke<string | null>("pick_clock_target", { current, apps, all });
/** The kept copy of the picture chosen; null if the user cancels. */
export const pickMenuIcon = (current: string | null, images: string) =>
  invoke<string | null>("pick_menu_icon", { current, images });
export const menuIconPreview = (path: string) => invoke<string | null>("menu_icon_preview", { path });
export interface UpdateInfo {
  version: string;
  /** Release page with the notes, if the manifest has one. */
  notes: string | null;
}

/** Resolves to the newer version available, or null when up to date. */
export const checkUpdate = () => invoke<UpdateInfo | null>("check_update");
export const openReleaseNotes = (url: string) =>
  invoke<void>("open_release_notes", { url });
/** Fixed project URL, opened only when the user asks. */
export const openRepository = () => invoke<void>("open_repository");
export const locateWeather = (language: string) =>
  invoke<LocatedWeather>("locate_weather", { language });
export const searchWeatherCities = (query: string, language: string) =>
  invoke<WeatherCity[]>("search_weather_cities", { query, language });
export const cancelWeatherLocation = () =>
  invoke<void>("cancel_weather_location");
export const openWeatherLocationSettings = () =>
  invoke<void>("open_weather_location_settings");
export const openWeatherAttribution = () =>
  invoke<void>("open_weather_attribution");
let wallpaperRequest: Promise<string | null> | undefined;
/** Share overlapping reads, but let a later focus retry a missing/changed image. */
export const loadWallpaperPreview = () => {
  if (!wallpaperRequest) {
    const request = invoke<string | null>("wallpaper_preview").catch(() => null)
      .finally(() => {
        if (wallpaperRequest === request) wallpaperRequest = undefined;
      });
    wallpaperRequest = request;
  }
  return wallpaperRequest;
};
let wallpaperSelectionRequest: Promise<number | null> | undefined;
/** Share overlapping reads from StrictMode or quick section navigation. */
export const loadWallpaperSelection = () => {
  if (wallpaperSelectionRequest) return wallpaperSelectionRequest;
  const request = invoke<number | null>("wallpaper_selection").finally(() => {
    if (wallpaperSelectionRequest === request) {
      wallpaperSelectionRequest = undefined;
    }
  });
  wallpaperSelectionRequest = request;
  return request;
};
export const applyWallpaper = async (id: number) => {
  await invoke<void>("apply_wallpaper", { id });
  wallpaperRequest = undefined;
  wallpaperSelectionRequest = undefined;
};

export interface WallpaperSlideshow { enabled: boolean; intervalMinutes: number }
export interface WallpaperProgress { completed: number; total: number }
export const loadWallpaperSlideshow = () => invoke<WallpaperSlideshow>("wallpaper_slideshow");
export const setWallpaperSlideshow = async (enabled: boolean, intervalMinutes: number, onProgress?: (progress: WallpaperProgress) => void) => {
  const progress = new Channel<WallpaperProgress>();
  if (onProgress) progress.onmessage = onProgress;
  const state = await invoke<WallpaperSlideshow>("set_wallpaper_slideshow", { enabled, intervalMinutes, progress });
  wallpaperRequest = undefined;
  wallpaperSelectionRequest = undefined;
  return state;
};
export const installUpdate = () => invoke<void>("install_update");

export interface SearchStatus {
  running: boolean;
  /** The shortcut in effect; null if none could be claimed. */
  hotkey: string | null;
  /** Whether definitions have a dictionary to come from. */
  dictionary: boolean;
}
export const loadSearchStatus = () => invoke<SearchStatus>("search_status");
/** Releases the search shortcut while a new one is typed, then claims it again. */
export const suspendSearchHotkey = (suspend: boolean) => invoke<void>("suspend_search_hotkey", { suspend });
export const rebuildSearchIndex = () => invoke<void>("rebuild_search_index");
export const clearSearchHistory = () => invoke<void>("clear_search_history");
/** The section Settings was started to show, if any. */
export const initialSection = () => invoke<string | null>("initial_section");
