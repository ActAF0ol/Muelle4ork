import type { CSSProperties, ReactNode } from "react";
import type { Appearance, DockDensity, DockEffect, DockEffectColor, DockPosition, DockWidget, GenieSpeed, IslandStyle, MenuBarAccentAnimation, MenuBarAccentColor, MenuBarAccentSpeed, WindowPreviews } from "./config";
import { MENU_BAR_ACCENT_RGB, MENU_BAR_ACCENT_SECONDS } from "./config";
export { MascotPreview } from "./MascotPreview";
import claudeLogo from "./assets/usage/claude.svg";
import codexLogo from "./assets/usage/codex.svg";
import downloadsIcon from "./assets/icons/downloads.webp";
import explorerIcon from "./assets/icons/file-explorer.webp";
import trashIcon from "./assets/icons/recycle-bin.webp";

const PATHS = {
  size: <><rect x="3" y="9" width="6" height="6" rx="1.5" /><rect x="13" y="5" width="9" height="14" rx="2" /></>,
  magnification: <><circle cx="10" cy="10" r="6" /><path d="m15 15 5 5M7 10h6m-3-3v6" /></>,
  hide: <><path d="M3 9V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4M8 12h8m-3-3 3 3-3 3" /></>,
  bounce: <><rect x="8" y="9" width="8" height="8" rx="2" /><path d="m9 5 3-3 3 3M12 2v5M6 21h12" /></>,
  mascot: <><path d="M6 13a6 6 0 0 0 12 0v-2H6zM8 11V7m8 4V7M4 9l-2-3m18 3 2-3M6 13H3m15 0h3M6 16l-3 3m15-3 3 3" /><circle cx="8" cy="6" r="1" /><circle cx="16" cy="6" r="1" /></>,
  indicators: <><rect x="3" y="4" width="7" height="10" rx="2" /><rect x="14" y="4" width="7" height="10" rx="2" /><circle cx="6.5" cy="19" r="1" fill="currentColor" /><circle cx="17.5" cy="19" r="1" fill="currentColor" /></>,
  recents: <><path d="M4 10a8 8 0 1 1 1 8M4 4v6h6m2-3v5l3 2" /></>,
  divider: <><rect x="2" y="8" width="7" height="8" rx="1.5" /><path d="M12 5v14" /><rect x="15" y="8" width="7" height="8" rx="1.5" /></>,
  jumpList: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 7h5M8 11h8M8 14.5h8M8 18h8" /></>,
  folder: <path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />,
  windows: <><rect x="3" y="3" width="13" height="11" rx="2" /><path d="M8 17v2a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2" /><path d="M6 7h7" /></>,
  genie: <><path d="M4 4h16v9c0 4-8 3-8 7M4 4v9c0 4 8 3 8 7M9 21h6M7 8h10" /></>,
  menu: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18m-5-3h2M6 6h1" /></>,
  music: <><path d="M9 17V5l12-2v12M9 9l12-2" /><ellipse cx="6" cy="18" rx="3" ry="2" /><ellipse cx="18" cy="16" rx="3" ry="2" /></>,
  ai: <><path d="m12 2 2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z" /></>,
  headphones: <><path d="M4 14v-3a8 8 0 0 1 16 0v3" /><rect x="3" y="12" width="4" height="8" rx="2" /><rect x="17" y="12" width="4" height="8" rx="2" /></>,
  start: <><path d="M12 3v9M6 5a9 9 0 1 0 12 0" /></>,
  language: <><circle cx="12" cy="12" r="10" /><ellipse cx="12" cy="12" rx="4" ry="10" /><path d="M2 12h20" /></>,
  updates: <><path d="M20 8a8 8 0 0 0-14-3L3 8m0-5v5h5m-4 8a8 8 0 0 0 14 3l3-3m-5 0h5v5" /></>,
  reset: <><path d="M3 10a9 9 0 1 1 1 8M3 4v6h6" /></>,
  star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z" />,
  external: <><path d="M14 3h7v7m0-7L10 14M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5" /></>,
} satisfies Record<string, ReactNode>;

export function SettingIcon({ name, size = 18 }: { name: keyof typeof PATHS; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill={name === "star" ? "#f5c344" : "none"} stroke={name === "star" ? "#d69b16" : "currentColor"} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[name]}</svg>;
}

const MINI_ICONS = <><i /><i /><i /><i /><i /></>;

const DENSITY_PREVIEW_SPACING = {
  compact: { gap: 3, padding: 2.25 },
  normal: { gap: 4.5, padding: 3.375 },
  spacious: { gap: 6, padding: 4.5 },
} satisfies Record<DockDensity, CSSProperties>;

/** A closer view for comparing spacing, independent of the desktop layout. */
export function DockDensityPreview({ density }: { density: DockDensity }) {
  return <span className="preview-density">
    <span className="preview-dock" data-density={density}
      style={DENSITY_PREVIEW_SPACING[density]}>{MINI_ICONS}</span>
  </span>;
}

/** Illustrations only: no window capture, network, timers or animation loop. */
export function DockPreview({ position, iconSize, wallpaper, density = "normal" }: { position: DockPosition; iconSize: number; wallpaper: string | null; density?: DockDensity }) {
  return <span className="preview-screen">
    {wallpaper ? <img className="preview-wallpaper" src={wallpaper} alt="" /> : null}
    <span className="preview-topbar"><i /><i /><i /></span>
    <span className="preview-window"><i /><i /><i /></span>
    <span className="preview-dock" data-position={position} data-density={density}
      style={{ "--mini-icon": `${6 + (iconSize - 32) / 16}px` } as CSSProperties}>{MINI_ICONS}</span>
  </span>;
}

type Theme = Exclude<Appearance, "auto">;

/** One theme's bar and dock over the wallpaper. Each layer carries its own
 * wallpaper: a clipped layer cannot blur what lies outside it. */
function ThemeLayer({ theme, wallpaper, half, dark }: { theme: Theme; wallpaper: string | null; half?: boolean; dark?: boolean }) {
  return <span className="theme-layer" data-theme={theme} data-half={half ? "" : undefined} data-dark={dark ? "" : undefined}>
    {wallpaper ? <img className="preview-wallpaper" src={wallpaper} alt="" /> : null}
    <span className="theme-bar"><i /><i /><i /><b /></span>
    <span className="theme-dock">{MINI_ICONS}</span>
  </span>;
}

/** CSS material previews. Adaptive choices show both Windows palettes. */
export function ThemePreview({ appearance, wallpaper }: { appearance: Appearance; wallpaper: string | null }) {
  return <span className="preview-screen preview-theme">
    {appearance === "auto"
      ? <><ThemeLayer theme="light" wallpaper={wallpaper} /><ThemeLayer theme="dark" wallpaper={wallpaper} half /></>
      : appearance === "frosted" || appearance === "liquidGlass"
      ? <><ThemeLayer theme={appearance} wallpaper={wallpaper} /><ThemeLayer theme={appearance} wallpaper={wallpaper} half dark /></>
      : <ThemeLayer theme={appearance} wallpaper={wallpaper} />}
  </span>;
}

/** A miniature menu bar: the app's name, status icons and the clock. */
function MiniBar({ className }: { className?: string }) {
  return <span className={className ? `mini-bar ${className}` : "mini-bar"}>
    <b className="mini-bar-app" />
    <span className="mini-bar-status"><i /><i /><i /><b /></span>
  </span>;
}

/** What plays, as the island shows it: cover, title and a waveform. */
function NowPlaying() {
  return <>
    <span className="preview-album"><svg viewBox="0 0 16 16"><path d="M6 11V4l6-1v7M6 6l6-1" /><ellipse cx="4" cy="12" rx="2" ry="1.5" /><ellipse cx="10" cy="11" rx="2" ry="1.5" /></svg></span>
    <span className="bar-song"><i /><i /></span>
    <span className="bar-wave"><i /><i /><i /><i /></span>
  </>;
}

/** The notch hangs from the bar's top edge, curving into it; the bubbles
 * sit inside the bar, one for the music and one for the AI limits. */
export function IslandPreview({ style, wallpaper }: { style: IslandStyle; wallpaper: string | null }) {
  return <span className="preview-screen preview-screen-island" data-style={style}>
    {wallpaper ? <img className="preview-wallpaper" src={wallpaper} alt="" /> : null}
    <MiniBar />
    {style === "notch"
      ? <span className="island-notch">
        <svg viewBox="0 0 140 26" preserveAspectRatio="none"><path d="M0 0h140c-7 0-9 3-9 8v8c0 6-4 10-10 10H19C13 26 9 22 9 16V8C9 3 7 0 0 0z" /></svg>
        <span className="island-content"><NowPlaying /></span>
      </span>
      : <span className="island-bubbles">
        <span className="island-bubble"><NowPlaying /></span>
        <span className="island-bubble"><img src={claudeLogo} alt="" /><b>40%</b></span>
      </span>}
    <span className="preview-window island-window"><i /><i /><i /></span>
  </span>;
}

/** The left end of the menu bar with one look of the icon. */
export function MenuIconPreview({ icon, picture }: { icon: "ring" | "windows" | "custom"; picture?: string | null }) {
  return <span className="preview-menu-icon">
    {icon === "custom" && picture ? <img src={picture} alt="" /> : (
      <svg viewBox="0 0 16 16" fill="currentColor">
        {icon === "ring" ? <circle cx="8" cy="8" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.6" /> : null}
        {icon === "windows" ? <path d="M2 2h5.5v5.5H2zM8.5 2H14v5.5H8.5zM2 8.5h5.5V14H2zM8.5 8.5H14V14H8.5z" /> : null}
        {icon === "custom" ? <path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /> : null}
      </svg>
    )}
    <i />
  </span>;
}

export function SpeedPreview({ speed }: { speed: GenieSpeed }) {
  return <svg className="preview-speed" viewBox="0 0 120 48" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <rect x="20" y="4" width="36" height="24" rx="4" opacity=".65" /><path d="M20 11h36" opacity=".35" />
    <path d="M63 16c17 0 7 23 23 23m-5-4 5 4-5 3" stroke="var(--accent)" />
    {speed !== "normal" ? <path d="M12 12H5m7 6H2m10 6H5" opacity=".4" /> : null}
    {speed === "faster" ? <path d="M8 6H3m5 24H3" opacity=".25" /> : null}
    <rect x="88" y="34" width="16" height="10" rx="2" fill="var(--accent)" stroke="none" />
  </svg>;
}

/* ---------------------------------------------------------------- Menu bar
 * Small pictures of what each option adds, drawn as the bar draws it: a dark
 * glass strip with white type. Static: no timers, data or system reads. */

/** A slice of the menu bar holding `children`. */
function BarStrip({ children }: { children: ReactNode }) {
  return <span className="bar-strip">{children}</span>;
}

const BAR_ICONS = {
  mouse: <><rect x="6" y="2.5" width="12" height="19" rx="6" /><path d="M12 2.5v6" /></>,
  headset: <><path d="M4 15v-3a8 8 0 0 1 16 0v3" /><rect x="3.5" y="13" width="3.5" height="6" rx="1.5" /><rect x="17" y="13" width="3.5" height="6" rx="1.5" /><path d="M18.8 19c0 2-2 3-5 3" /><circle cx="12.5" cy="22" r="1.4" /></>,
  bell: <><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  start: <><rect x="4" y="4" width="7" height="7" rx="1" /><rect x="13" y="4" width="7" height="7" rx="1" /><rect x="4" y="13" width="7" height="7" rx="1" /><rect x="13" y="13" width="7" height="7" rx="1" /></>,
} satisfies Record<string, ReactNode>;

function BarIcon({ name }: { name: keyof typeof BAR_ICONS }) {
  return <svg className="bar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{BAR_ICONS[name]}</svg>;
}

/** The island with a song playing. */
export function MusicTilePreview() {
  return <BarStrip>
    <span className="bar-pill">
      <span className="preview-album"><svg viewBox="0 0 16 16"><path d="M6 11V4l6-1v7M6 6l6-1" /><ellipse cx="4" cy="12" rx="2" ry="1.5" /><ellipse cx="10" cy="11" rx="2" ry="1.5" /></svg></span>
      <span className="bar-song"><i /><i /></span>
      <span className="bar-wave"><i /><i /><i /><i /></span>
    </span>
  </BarStrip>;
}

/** Two providers' limits with their own logos and rings, as the island shows them. */
export function UsageTilePreview() {
  const ring = (used: number, color: string) => <svg className="bar-ring" viewBox="0 0 20 20">
    <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeOpacity=".22" strokeWidth="2.6" />
    <circle cx="10" cy="10" r="7.5" fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round"
      strokeDasharray={`${(used / 100) * 47.1} 47.1`} transform="rotate(-90 10 10)" />
  </svg>;
  return <BarStrip>
    <span className="bar-item"><img className="bar-logo" src={claudeLogo} alt="" /><b>40%</b>{ring(40, "#d97757")}</span>
    <span className="bar-item"><img className="bar-logo" src={codexLogo} alt="" /><b>57%</b>{ring(57, "#7fb2ff")}</span>
  </BarStrip>;
}

/** A mouse and headphones with their charge, as in the bar. */
export function AccessoriesTilePreview() {
  return <BarStrip>
    <span className="bar-item"><BarIcon name="mouse" /><b>82%</b></span>
    <span className="bar-item"><BarIcon name="headset" /><b>64%</b></span>
  </BarStrip>;
}

/** CPU and memory over upload and download, as two tight columns. */
export function MonitorTilePreview() {
  return <BarStrip>
    <span className="bar-columns">
      <span><b>CPU</b> 39%</span><span><b>↑</b> 5 KB/s</span>
      <span><b>RAM</b> 83%</span><span><b>↓</b> 3 KB/s</span>
    </span>
  </BarStrip>;
}

/** The bell at the bar's end, after the clock. */
export function NotificationsTilePreview() {
  return <BarStrip>
    <span className="bar-item bar-clock"><b>10:56</b></span>
    <span className="bar-item bar-bell"><BarIcon name="bell" /><i /></span>
  </BarStrip>;
}

type Rgb = readonly [number, number, number];
const cssColor = ([r, g, b]: Rgb) => `rgb(${r} ${g} ${b})`;
const percent = (at: number) => `${(at * 100).toFixed(2)}%`;

/** The glow's colors: one, or the rainbow in order (`MenuBarAccent::glow`). */
function accentColors(color: MenuBarAccentColor): Rgb[] {
  return color === "rainbow" ? Object.values(MENU_BAR_ACCENT_RGB) : [MENU_BAR_ACCENT_RGB[color]];
}

/** The gradient of a sweep, two bar widths long, as `muelle_core::accent`
 * draws it: one soft band of a color over a faint tint in each width, or
 * the rainbow twice. Alphas are fractions of the glow's own opacity. */
function sweepStops(colors: Rgb[]): string {
  const [first] = colors;
  if (colors.length > 1) {
    const steps = colors.length * 2;
    return Array.from({ length: steps + 1 }, (_, index) => `${cssColor(colors[index % colors.length])} ${percent(index / steps)}`).join(", ");
  }
  const [r, g, b] = first;
  const base = 0.18;
  const stop = (alpha: number, at: number) => `rgb(${r} ${g} ${b} / ${alpha.toFixed(3)}) ${percent(at)}`;
  const stops = [stop(base, 0)];
  for (const center of [0.25, 0.75]) {
    for (let step = -4; step <= 4; step++) {
      const rise = 0.5 + 0.5 * Math.cos((Math.PI * step) / 4);
      stops.push(stop(base + (1 - base) * rise, center + (step / 4) * 0.09));
    }
    stops.push(stop(base, center + 0.25));
  }
  return stops.join(", ");
}

/** One color of the glow as a CSS background, or all of them around a
 * circle for the rainbow. */
export function accentSwatch(color: MenuBarAccentColor): string {
  const colors = accentColors(color);
  return colors.length > 1
    ? `conic-gradient(from 90deg, ${[...colors, colors[0]].map(cssColor).join(", ")})`
    : cssColor(colors[0]);
}

/** A slice of the bar with the glow over its glass, moving as the bar's will:
 * the same colors, strength and timing as `muelle_core::accent`, drawn by
 * CSS. It holds still while the system asks for less motion. */
export function AccentPreview({ color, animation, speed, brightness }: {
  color: MenuBarAccentColor; animation: MenuBarAccentAnimation; speed: MenuBarAccentSpeed; brightness: number;
}) {
  const colors = accentColors(color);
  const rainbow = colors.length > 1;
  const level = Math.min(1, Math.max(0, brightness / 100));
  // `SOLID_PEAK` and `RAINBOW_PEAK`: all of the rainbow at once shows less.
  const opacity = (rainbow && animation !== "aura" ? 0.45 : 0.6) * level;
  const seconds = MENU_BAR_ACCENT_SECONDS[speed];
  let fill: CSSProperties;
  if (animation === "sweep") {
    fill = { backgroundImage: `linear-gradient(90deg, ${sweepStops(colors)})`, animationDuration: `${seconds.sweep}s` };
  } else if (animation === "aura") {
    fill = rainbow
      ? { animationDuration: `${seconds.breath * colors.length}s` }
      : { backgroundColor: cssColor(colors[0]), animationDuration: `${seconds.breath}s` };
  } else {
    fill = rainbow
      ? { backgroundImage: `linear-gradient(90deg, ${colors.map((rgb, index) => `${cssColor(rgb)} ${percent(index / (colors.length - 1))}`).join(", ")})` }
      : { backgroundColor: cssColor(colors[0]), opacity: 0.8 };
  }
  return <span className="bar-strip accent-preview">
    <span className="accent-glow" style={{ opacity }}>
      <span className="accent-glow-fill" data-animation={animation} data-rainbow={rainbow ? "" : undefined} style={fill} />
    </span>
    <span className="bar-item accent-preview-app"><BarIcon name="start" /><i /></span>
    <span className="bar-item bar-clock"><b>10:56</b></span>
  </span>;
}

/* The Dock's glass and its effects, as `muelle_core::glass` draws them. */

/** `muelle_core::glass::clarity`: the tint's alpha and how much of the blur
 * and of the shadow show, for a theme tint of `alpha` at `transparency`
 * percent. At 50 it is the theme's own glass. */
export function glassClarity(alpha: number, transparency: number): { tint: number; backdrop: number; shadow: number } {
  const at = Math.min(100, Math.max(0, transparency)) / 100;
  const theme = 0.5;
  if (at <= theme) {
    const most = Math.max(alpha, 235);
    return { tint: Math.round(alpha + (most - alpha) * ((theme - at) / theme)), backdrop: 1, shadow: 1 };
  }
  const left = 1 - (at - theme) / (1 - theme);
  return { tint: Math.round(alpha * left), backdrop: left, shadow: left };
}

/** `muelle_config::DockEffectColor::colors`: one color, or the rainbow from
 * the Dock's start to its end. */
function effectColors(color: DockEffectColor): Rgb[] {
  return color === "white" ? [[255, 255, 255]] : accentColors(color);
}

/** `muelle_core::glass::color_at`. */
export function colorAt(colors: readonly Rgb[], along: number): Rgb {
  if (colors.length < 2 || !(along > 0)) return colors[0] ?? [0, 0, 0];
  if (along >= 1) return colors[colors.length - 1];
  const spot = along * (colors.length - 1);
  const index = Math.min(Math.floor(spot), colors.length - 2);
  const mix = spot - index;
  const [a, b] = [colors[index], colors[index + 1]];
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * mix)) as unknown as Rgb;
}

/** `muelle_core::glass::color_around`: the colors around a loop one Dock
 * length long, the last running back into the first. */
function colorAround(colors: readonly Rgb[], along: number): Rgb {
  if (colors.length < 2 || !Number.isFinite(along)) return colors[0] ?? [0, 0, 0];
  const spot = (((along % 1) + 1) % 1) * colors.length;
  const index = Math.min(Math.floor(spot), colors.length - 1);
  const mix = spot - index;
  const [a, b] = [colors[index], colors[(index + 1) % colors.length]];
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * mix)) as unknown as Rgb;
}

/** `muelle_core::glass::lighter`. */
function lighter(rgb: Rgb, amount: number): Rgb {
  return rgb.map((value) => Math.round(value + (255 - value) * amount)) as unknown as Rgb;
}

/** A gradient stop: where, its color and its opacity. */
type GlassStop = readonly [number, Rgb, number];
const BLACK: Rgb = [0, 0, 0];

/** The lights of `muelle_core::glass`, at a strength `level` from 0 to 1. */
const GLASS_LIGHTS = {
  ripple: (c: Rgb, level: number): GlassStop[] => {
    const peak = 0.85 * level;
    return [[0, c, 0], [0.56, c, 0], [0.72, c, peak * 0.3], [0.8, lighter(c, 0.55), peak],
      [0.87, c, peak * 0.28], [0.93, BLACK, peak * 0.2], [1, BLACK, 0]];
  },
  wake: (c: Rgb, level: number): GlassStop[] => {
    const peak = 0.7 * level;
    return [[0, lighter(c, 0.6), peak], [0.45, lighter(c, 0.2), peak * 0.8], [0.75, c, peak * 0.35], [1, c, 0]];
  },
  glow: (c: Rgb, level: number): GlassStop[] => {
    const peak = 0.7 * level;
    return [[0, lighter(c, 0.5), peak], [0.4, lighter(c, 0.15), peak * 0.75], [0.7, c, peak * 0.3], [1, c, 0]];
  },
  aurora: (c: Rgb, level: number): GlassStop[] => {
    const peak = 0.6 * level;
    return [[0, c, peak], [0.45, c, peak * 0.75], [0.75, c, peak * 0.3], [1, c, 0]];
  },
} as const;

function shimmerStops(colors: readonly Rgb[], level: number): GlassStop[] {
  const peak = 0.7 * level;
  const at = (along: number) => lighter(colorAt(colors, along), 0.35);
  return [[0, at(0), 0], [0.3, at(0.25), peak * 0.45], [0.5, at(0.5), peak], [0.7, at(0.75), peak * 0.45], [1, at(1), 0]];
}

const stopsCss = (stops: GlassStop[]) =>
  stops.map(([at, [r, g, b], alpha]) => `rgb(${r} ${g} ${b} / ${Math.min(1, Math.max(0, alpha)).toFixed(3)}) ${percent(at)}`).join(", ");
const radial = (stops: GlassStop[]) => `radial-gradient(circle closest-side, ${stopsCss(stops)})`;

/** One loop of the previews: the pointer crosses the Dock in its first three
 * quarters, from `POINTER_FROM` to `POINTER_TO` of its length, then leaves. */
const GLASS_LOOP = 4;
const POINTER_FROM = 0.06;
const POINTER_TO = 0.94;
/** When, in seconds into the loop, the pointer passes `along`. */
const passes = (along: number) => ((along - POINTER_FROM) / (POINTER_TO - POINTER_FROM)) * 0.75 * GLASS_LOOP;

/** A color dot for the effect's color: white light, a color or the rainbow. */
export function effectSwatch(color: DockEffectColor): string {
  return color === "white" ? "linear-gradient(135deg, #ffffff, #dfe6ee)" : accentSwatch(color);
}

/** How the aurora's colors move: the menu bar glow's animation and speed. */
export type GlassDrift = { animation: MenuBarAccentAnimation; speed: MenuBarAccentSpeed };
const STILL_DRIFT: GlassDrift = { animation: "still", speed: "normal" };
/** The aurora's clouds in the preview's short Dock (`aurora_homes`). */
const PREVIEW_CLOUDS = 4;
/** `muelle_core::glass`'s sweeping band of one color: its half width, in Dock
 * lengths, and where it starts and ends past the Dock's ends. */
const DRIFT_BAND = 0.35;

/** A Dock of glass over a bright desktop, at its transparency, with the pointer
 * crossing it and the effect it leaves: the same lights, colors and strength
 * as the Dock's, drawn by CSS. The aurora's colors move as the menu bar's
 * glow does (`drift`). Nothing moves while the system asks for less motion,
 * as on the Dock. */
export function GlassEffectPreview({ effect, color, strength, transparency, drift = STILL_DRIFT }: {
  effect: DockEffect; color: DockEffectColor; strength: number; transparency: number; drift?: GlassDrift;
}) {
  const colors = effectColors(color);
  const level = Math.min(1, Math.max(0, strength / 100));
  // The dark standard theme's tint (`Theme::new`): 28, 28, 30 at 82.
  const glass = glassClarity(82, transparency);
  const along = (at: number, index: number, size: string, stops: GlassStop[], className: string) =>
    <i key={index} className={className}
      style={{ left: percent(at), width: size, height: size, backgroundImage: radial(stops), animationDelay: `${passes(at).toFixed(2)}s` } as CSSProperties} />;
  let lights: ReactNode = null;
  if (effect === "ripples") {
    lights = [0.1, 0.3, 0.5, 0.7, 0.9].map((at, index) =>
      along(at, index, "var(--ripple)", GLASS_LIGHTS.ripple(colorAt(colors, at), level), "glass-ring"));
  } else if (effect === "wake") {
    // Close together, as the Dock leaves them: a streak, not dots.
    lights = Array.from({ length: 24 }, (_, index) => POINTER_FROM + (index * (POINTER_TO - POINTER_FROM)) / 23).map((at, index) =>
      along(at, index, "var(--wake)", GLASS_LIGHTS.wake(colorAt(colors, at), level), "glass-dot"));
  } else if (effect === "glow") {
    lights = <span className="glass-follow"><i className="glass-pool" data-rainbow={colors.length > 1 ? "" : undefined}
      style={{ backgroundImage: radial(GLASS_LIGHTS.glow(colorAt(colors, 0.5), level)) }} /></span>;
  } else if (effect === "shimmer") {
    lights = <span className="glass-sweep"><i className="glass-gleam"
      style={{ backgroundImage: `linear-gradient(90deg, ${stopsCss(shimmerStops(colors, level))})` }} /></span>;
  } else if (effect === "aurora") {
    const seconds = MENU_BAR_ACCENT_SECONDS[drift.speed];
    const rainbow = colors.length > 1;
    lights = Array.from({ length: PREVIEW_CLOUDS }, (_, index) => (index + 0.5) / PREVIEW_CLOUDS).map((at, index) => {
      // As on the Dock: the colors flow along it, or it breathes; held
      // still, each cloud has the color of where it rests.
      let tone: Rgb = colorAt(colors, at);
      let motion: string | undefined;
      if (drift.animation === "sweep" && rainbow) {
        tone = colorAround(colors, at);
        motion = `glass-aurora-hue ${seconds.sweep}s linear infinite`;
      } else if (drift.animation === "sweep") {
        // The band is brightest here when its middle passes.
        const peak = (at + DRIFT_BAND) / (1 + 2 * DRIFT_BAND);
        motion = `glass-aurora-band ${seconds.sweep}s linear ${((peak - 1.5) * seconds.sweep).toFixed(2)}s infinite`;
      } else if (drift.animation === "aura") {
        tone = colors[0];
        motion = `glass-aurora-breathe ${seconds.breath}s infinite` +
          (rainbow ? `, glass-aurora-hue ${seconds.breath * colors.length}s linear infinite reverse` : "");
      }
      return <i key={index} className="glass-cloud" data-drift={motion ? drift.animation : undefined} style={{
        left: percent(at),
        "--lean-from": `${Math.max(-29, (POINTER_FROM - at) * 45).toFixed(1)}px`,
        "--lean-to": `${Math.min(29, (POINTER_TO - at) * 45).toFixed(1)}px`,
      } as CSSProperties}><b style={{ backgroundImage: radial(GLASS_LIGHTS.aurora(tone, level)), animation: motion }} /></i>;
    });
  }
  return <span className="glass-preview" data-effect={effect} style={{ "--glass-shadow": glass.shadow.toFixed(3) } as CSSProperties}>
    <span className="glass-dock">
      <span className="glass-blur" style={{ opacity: Number(glass.backdrop.toFixed(3)) }} />
      <span className="glass-tint" style={{ backgroundColor: `rgb(28 28 30 / ${(glass.tint / 255).toFixed(3)})` }} />
      {lights ? <span className="glass-fx">{lights}</span> : null}
      <span className="glass-icons">{MINI_ICONS}</span>
    </span>
    {effect === "off" ? null : <span className="glass-follow glass-pointer-track">
      <svg className="glass-pointer" viewBox="0 0 12 16"><path d="M1 1v12l3.2-3 2.3 5 2-.9-2.2-4.9H10z" /></svg>
    </span>}
  </span>;
}

/** Two displays, each with its bar. */
export function DisplaysTilePreview() {
  const screen = (wide: boolean) => <span className="mini-display" data-wide={wide ? "" : undefined}>
    <span className="mini-display-bar"><i /><i /></span>
  </span>;
  return <span className="mini-displays">{screen(false)}{screen(true)}</span>;
}

/** A window preview card: the capture over the window's title. */
function PreviewCard() {
  return <span className="hover-card"><b /><i /></span>;
}

/** The pointer on the middle icon of a dock, and what then shows above it:
 * one app's preview, the previews of an app with two windows (two dots
 * under its icon), or only the app's name. */
export function HoverPreview({ mode, wallpaper }: { mode: WindowPreviews; wallpaper: string | null }) {
  return <span className="preview-screen preview-hover" data-mode={mode}>
    {wallpaper ? <img className="preview-wallpaper" src={wallpaper} alt="" /> : null}
    {mode === "never"
      ? <span className="hover-name"><i /></span>
      : <span className="hover-cards">{mode === "multiple" ? <><PreviewCard /><PreviewCard /></> : <PreviewCard />}</span>}
    <span className="preview-dock hover-dock" style={{ "--mini-icon": "8px" } as CSSProperties}>{MINI_ICONS}</span>
    {mode === "multiple" ? <span className="hover-dots"><i /><i /></span> : null}
    <svg className="hover-pointer" viewBox="0 0 12 16"><path d="M1 1v12l3.2-3 2.3 5 2-.9-2.2-4.9H10z" /></svg>
  </span>;
}

export type HidingMode = "visible" | "automatic" | "intelligent";

/** How the bar or the dock hides: always there; gone until the pointer
 * reaches its edge; gone only while a window reaches under it. */
export function HidingPreview({ mode, target, wallpaper }: { mode: HidingMode; target: "bar" | "dock"; wallpaper: string | null }) {
  return <span className="preview-screen preview-hiding" data-mode={mode} data-target={target}>
    {wallpaper ? <img className="preview-wallpaper" src={wallpaper} alt="" /> : null}
    {target === "bar"
      ? <MiniBar className="hiding-subject" />
      : <span className="preview-dock hiding-subject" data-position="bottom" style={{ "--mini-icon": "6px" } as CSSProperties}>{MINI_ICONS}</span>}
    <span className="preview-window hiding-window"><i /><i /><i /></span>
    {mode === "automatic" ? <svg className="hiding-pointer" viewBox="0 0 12 16"><path d="M1 1v12l3.2-3 2.3 5 2-.9-2.2-4.9H10z" /></svg> : null}
  </span>;
}

/** The cards in the order the Dock shows them (`Config::dock_widgets`): the
 * saved order, then any card it lacks where that card first appears. */
export function dockWidgets(saved: readonly string[] | undefined): DockWidget[] {
  const all: DockWidget[] = ["clock", "weather"];
  const order = (saved ?? []).filter((w, i, list): w is DockWidget => all.includes(w as DockWidget) && list.indexOf(w) === i);
  all.forEach((w, i) => { if (!order.includes(w)) order.splice(Math.min(i, order.length), 0, w); });
  return order;
}

/** The end of the Dock with the clock beside the weather, in their order,
 * reading the time now as the Dock does: "10:45" over "Mar, 8 dic". */
export function DockClockPreview({ on, weather, order, locale, wallpaper }: {
  on: boolean; weather: boolean; order: DockWidget[]; locale: string; wallpaper: string | null;
}) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).formatToParts(now);
  const time = parts.filter((p) => p.type !== "dayPeriod").map((p) => p.value).join("").trim();
  const marker = parts.find((p) => p.type === "dayPeriod")?.value ?? "";
  const day = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" }).format(now).replace(/\./g, "");
  const date = day.charAt(0).toLocaleUpperCase(locale) + day.slice(1);
  const cards = order.filter((w) => w === "clock" || weather).map((w) => w === "weather"
    ? <span key={w} className="mini-weather"><span><b>18°</b><small /></span><i /></span>
    : <span key={w} className="mini-clock">
        <span className="mini-time">{time}{marker ? <small>{marker}</small> : null}</span>
        <span className="mini-date">{date}</span>
        <svg className="mini-drag" viewBox="0 0 24 8" aria-hidden="true"><path d="M2 4h20M2 4l3-3M2 4l3 3M22 4l-3-3M22 4l-3 3" /></svg>
      </span>);
  return <span className="preview-screen preview-clock" data-on={on ? "" : undefined}>
    {wallpaper ? <img className="preview-wallpaper" src={wallpaper} alt="" /> : null}
    <span className="clock-dock">{MINI_ICONS}<span className="clock-cards">{cards}</span></span>
  </span>;
}

/** A fixed dock item with its own icon, as the dock shows it. Start is drawn
 * as the dock draws it (`Gfx::start_brush`): a blue tile, top to bottom
 * lighter to deeper, with the white Windows logo. */
export function DockItemPreview({ item }: { item: "start" | "explorer" | "downloads" | "trash" }) {
  if (item === "start") {
    return <svg className="dock-item" viewBox="0 0 48 48" aria-hidden="true">
      <defs><linearGradient id="start-tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#66ccff" /><stop offset="1" stopColor="#0a6bf2" /></linearGradient></defs>
      <rect x="3.84" y="3.84" width="40.32" height="40.32" rx="9.07" fill="url(#start-tile)" />
      {[[14, 14], [25, 14], [14, 25], [25, 25]].map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="10" height="10" fill="#fff" fillOpacity=".97" />)}
    </svg>;
  }
  const icon = item === "explorer" ? explorerIcon : item === "downloads" ? downloadsIcon : trashIcon;
  return <img className="dock-item" src={icon} alt="" />;
}
