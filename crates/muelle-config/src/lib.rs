//! Persistent Muelle configuration stored in `%APPDATA%\Muelle\config.json`.

use std::{
    collections::BTreeMap,
    env,
    fs::{self, File, TryLockError},
    io::{self, Write},
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use thiserror::Error;

mod camera;
mod companions;
mod dock_glass;
mod look;
mod menu_accent;
mod menu_icon;
mod search;
pub use camera::*;
pub use companions::*;
pub use dock_glass::*;
pub use look::*;
pub use menu_accent::*;
pub use menu_icon::*;
pub use search::*;

pub const CURRENT_VERSION: u32 = 1;

/// In this build only weather goes online, besides the user's own UniFi
/// Protect console once they add one. Updates, AI
/// provider usage and wallpaper downloads stay off: every configuration read
/// or saved turns them off, and each of their network requests refuses to
/// start.
pub const WEATHER_ONLY_ONLINE: bool = true;

/// Error reading or saving the configuration.
#[derive(Debug, Error)]
pub enum ConfigError {
    #[error("could not access `{path}`: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("`{path}` is not a valid configuration: {source}")]
    Parse {
        path: PathBuf,
        #[source]
        source: serde_json::Error,
    },
    #[error("could not serialize the configuration")]
    Serialize(#[from] serde_json::Error),
}

/// User settings. Missing fields use their default values, so adding fields
/// does not break existing configuration files.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub version: u32,
    /// Pinned items in dock order: apps, and the ids of `groups`.
    pub pinned: Vec<String>,
    /// Pinned apps gathered in one dock icon each.
    pub groups: Vec<DockGroup>,
    pub recent: Vec<String>,
    /// The apps pinned to the Windows taskbar when the dock last looked, to
    /// bring pins and unpins made there (even while Muelle was closed) to the
    /// dock. `None` until it first looks.
    pub taskbar_pins: Option<Vec<String>>,
    #[serde(alias = "auto_hide")]
    pub auto_hide: bool,
    /// Hide only when the foreground app overlaps the dock; leave desktop visible.
    /// Missing in an existing file means the legacy always-visible mode. New
    /// installations and Reset use Config::default(), which enables this mode.
    #[serde(default)]
    pub smart_hide: bool,
    /// Icon side at rest, in logical pixels.
    pub icon_size: u32,
    pub magnification: bool,
    /// Side of the icon under the cursor, in logical pixels.
    pub magnified_size: u32,
    /// The screen edge the dock sits on. Bottom by default, as on macOS;
    /// never the top, which belongs to the menu bar.
    pub dock_position: DockPosition,
    /// Fixed display interface identity; None preserves automatic edge switching.
    pub dock_monitor: Option<String>,
    /// Show simultaneous Docks on every connected display at the same time.
    pub dock_all_displays: bool,
    /// Which running windows each dock displays; pins remain available everywhere.
    pub dock_apps: DockApps,
    /// Distance from the chosen screen edge, in logical pixels.
    pub dock_edge_gap: u32,
    /// Space between the resting dock and maximized windows, in logical
    /// pixels. 0 lets windows touch the dock, as on macOS.
    pub dock_window_gap: u32,
    pub dock_density: DockDensity,
    pub dock_auto_hide_speed: DockAutoHideSpeed,
    /// How see-through the Dock's glass is, in percent
    /// (`DOCK_TRANSPARENCY_RANGE`). At `DOCK_TRANSPARENCY_THEME` it is the
    /// theme's own glass; lower is more solid, higher clearer. Ignored while
    /// Windows' transparency effects are off: the Dock is solid then.
    pub dock_transparency: u8,
    /// Light drawn in the Dock's glass, under the icons, as the pointer
    /// moves over it. Off by default. The compositor runs it, and nothing
    /// moves while the pointer is elsewhere.
    pub dock_effect: DockEffect,
    /// The effect's color.
    pub dock_effect_color: DockEffectColor,
    /// How much of the effect shows, in percent
    /// (`DOCK_EFFECT_STRENGTH_RANGE`).
    pub dock_effect_strength: u8,
    pub show_start: bool,
    pub show_trash: bool,
    pub show_downloads: bool,
    /// Keep Explorer pinned; otherwise it appears only while its windows are open.
    pub pin_explorer: bool,
    /// Genie effect when minimizing. On by default; while enabled, the dock
    /// turns off the system's own window transitions (see plan, "Efecto genio").
    pub genie: bool,
    /// How long the genie takes (issue #27). `Normal` is the original speed.
    pub genie_speed: GenieSpeed,
    /// Minimized windows get a live thumbnail in the right section of the
    /// dock. Off by default: they go into their app's icon instead.
    pub show_minimized: bool,
    /// Include shell-cloaked windows from Windows/tiling-WM workspaces.
    /// Off by default to preserve the current-desktop taskbar behavior.
    pub show_other_workspaces: bool,
    /// Which apps open their window previews while hovered (issue #156).
    pub window_previews: WindowPreviews,
    /// A click on an app with several windows shows them to pick from, as on
    /// the Windows taskbar. Off, the click brings the app forward with its
    /// most recently used window in front, as on macOS, and a click on the app
    /// already in front switches to its next window instead of minimizing it.
    pub click_shows_windows: bool,
    /// An app's right-click menu starts with its jump list (pinned and recent
    /// items, tasks), as on the Windows taskbar. Off, the menu has only the
    /// dock's own items and no jump list is read.
    pub jump_lists: bool,
    /// macOS-style bar across the top with the clock and status items.
    pub menu_bar: bool,
    /// Keep the menu bar off screen until the pointer touches the top edge.
    pub menu_bar_auto_hide: bool,
    /// Intelligent hiding of the menu bar, as the dock's (issue #61): it
    /// shows unless the window in front reaches under it. Settings offers it
    /// and `menu_bar_auto_hide` as one choice; auto-hide wins if both are on.
    pub menu_bar_smart_hide: bool,
    /// Show supported AI providers' plan usage in the menu bar. Always off
    /// in this build.
    pub ai_usage: bool,
    /// Show what is playing (title, controls) in the menu bar. With this and
    /// `ai_usage` off there is no island at all (issue #28).
    pub menu_bar_music: bool,
    /// Animated audio equalizer bars next to the track title in the menu bar island.
    pub menu_bar_music_visualizer: bool,
    /// Visual style and placement of the music and AI usage island in the menu bar.
    pub menu_bar_island_style: IslandStyle,
    /// Expand the music or AI usage island automatically on pointer hover.
    pub menu_bar_island_hover_expand: bool,
    /// A bell at the right end of the menu bar that opens the Windows
    /// notification center (issue #55). Off by default, so the bar looks as
    /// it always did; the clock opens notifications either way unless
    /// `menu_bar_clock_target` says otherwise.
    pub menu_bar_notifications: bool,
    /// What clicking the clock opens: an app, a shortcut, a document or a URI
    /// (e.g. the Clock app or a calendar). `None` keeps the notification
    /// center and calendar, as on the Windows taskbar.
    pub menu_bar_clock_target: Option<String>,
    /// CPU, memory and network speed in the menu bar (issue #64). Off by
    /// default: off, nothing is sampled; on, every 2 s only while the bar
    /// is on screen.
    pub menu_bar_system_monitor: bool,
    /// A circle before the name of the app in front.
    pub menu_bar_circle: bool,
    /// Pressing the circle opens a menu like macOS's Apple menu: settings,
    /// Force Quit, sleep, restart, shut down, lock and sign out.
    pub menu_bar_circle_menu: bool,
    /// What the icon before the app's name looks like.
    pub menu_bar_icon: MenuBarIcon,
    /// Muelle's copy of the user's picture, for `MenuBarIcon::Custom`.
    pub menu_bar_icon_file: Option<String>,
    /// The icon and its menu move as they open and close.
    pub menu_bar_icon_animation: bool,
    /// The menu bar on every display, as macOS draws it, not only on the
    /// primary one. On by default; the other displays show the same bar,
    /// with the app name dimmed where that app is not.
    pub menu_bar_all_displays: bool,
    /// With the bar on every display, the bars of the displays other than
    /// the one of the focused window dim, as on macOS. Off by default.
    pub menu_bar_dim_inactive: bool,
    /// The bar's notification icons follow each app's current icon. Windows
    /// 11 keeps only a saved copy of each, from when the app first showed it
    /// (OneDrive stayed drawn offline), so the dock relays the apps' icon
    /// messages to Explorer and keeps their pictures on the way. On by
    /// default; off, the saved copies are drawn and nothing is relayed.
    pub menu_bar_live_tray_icons: bool,
    /// A soft glow of color across the menu bar, over its glass ("RGB"
    /// lighting). Off by default. The compositor moves it, so the dock does
    /// no work for it frame by frame; it holds still while Windows'
    /// animations are off or energy saver is on, and stops while the bar is
    /// hidden.
    pub menu_bar_accent: bool,
    /// The glow's color, or the rainbow.
    pub menu_bar_accent_color: MenuBarAccentColor,
    /// How the glow moves.
    pub menu_bar_accent_animation: MenuBarAccentAnimation,
    /// How fast the glow moves.
    pub menu_bar_accent_speed: MenuBarAccentSpeed,
    /// How much of the glow shows, in percent
    /// (`MENU_BAR_ACCENT_BRIGHTNESS_RANGE`).
    pub menu_bar_accent_brightness: u8,
    /// Opt-in peripheral monitoring. Off means no accessory reader or queries.
    pub accessory_battery: bool,
    /// Weather card; enabled by default.
    pub weather: bool,
    /// The time and date in the Dock, beside the weather (issue #159). Off
    /// by default: the menu bar already shows them.
    pub dock_clock: bool,
    /// The order of the cards at the Dock's end, as dragged there. See
    /// `Config::dock_widgets`.
    pub dock_widget_order: Vec<DockWidget>,
    /// A camera card in the Dock, from a UniFi Protect console. Off by
    /// default; it needs the console, its API key and a camera first.
    pub dock_camera: bool,
    /// How the Dock reaches the console: on the local network, or through
    /// ui.com from anywhere.
    pub camera_route: CameraRoute,
    /// The console's address, `host` or `host:port` (`camera_console`).
    pub camera_console: Option<String>,
    /// The SHA-256 of the console's certificate, taken when Settings
    /// connected: a console answering with another one is not trusted.
    pub camera_certificate: Option<String>,
    /// The console's id at ui.com (`camera_host`), and its name as shown,
    /// for the cloud route.
    pub camera_host: Option<String>,
    pub camera_host_name: Option<String>,
    /// The camera's id on the console, and its name as shown.
    pub camera_id: Option<String>,
    pub camera_name: Option<String>,
    /// Seconds between snapshots (`CAMERA_REFRESH_RANGE`).
    pub camera_refresh_seconds: u16,
    /// Where the camera window was last.
    pub camera_window: Option<CameraWindow>,
    /// Whether the camera window stays above other windows.
    pub camera_window_on_top: bool,
    /// Display preference only: provider data and caches always remain Celsius.
    pub weather_temperature_unit: WeatherTemperatureUnit,
    /// A coarse Windows fix obtained by Settings with foreground consent.
    pub weather_location: Option<WeatherLocation>,
    /// City resolved from the automatic fix, never the manual city preference.
    pub weather_auto_city: Option<WeatherCity>,
    pub weather_location_mode: WeatherLocationMode,
    /// An explicit city never replaces the cached Windows location.
    pub weather_city: Option<WeatherCity>,
    /// The dot under apps that have windows open.
    pub show_indicators: bool,
    /// The section of recently used apps that are not pinned.
    pub show_recents: bool,
    /// A divider between the pinned apps and the running apps that are not
    /// pinned. On by default.
    pub separate_pinned: bool,
    /// Icons bounce while the app they open is starting.
    pub bounce_on_open: bool,
    /// The mascot comes out for moments worth it (an AI plan resetting or
    /// running out, the charger, energy saver).
    pub mascot: bool,
    /// Which one: Claude's crab by default, the cat, the fox, the capybara,
    /// the mochi or the girl.
    pub mascot_character: MascotCharacter,
    /// Keep a lively companion on the visible Dock between events, visiting
    /// the menu bar now and then. On by default; does not prevent automatic
    /// hiding or animate in energy saver.
    pub mascot_always_visible: bool,
    /// The mascot also suggests a break after 90 minutes of work without a
    /// pause. Off by default: a reminder is only welcome when asked for.
    pub mascot_break_reminder: bool,
    /// Desktop companions (`muelle-mate.exe`): characters who live on the
    /// desktop, sit on windows and play with the pointer. Off by default.
    pub companions: bool,
    /// Which characters are out, in order, by id (`companion_id`), at most
    /// `COMPANIONS_AT_ONCE`.
    pub companion_characters: Vec<String>,
    /// Their height, as a percentage of the screen's working height
    /// (`COMPANION_SIZE_RANGE`).
    pub companion_size: u8,
    /// They hop between windows and down to the floor on their own.
    pub companion_hop: bool,
    /// They chase a pointer that moves fast near them.
    pub companion_play: bool,
    /// Minutes without input before they nap (`COMPANION_NAP_RANGE`); 0
    /// never.
    pub companion_nap_minutes: u8,
    /// They tuck themselves away at the screen's edge while a maximized
    /// window covers it. Off by default. It replaced
    /// `companionTuckWhenMaximized`, on by default until 0.1.58, whose saved
    /// value is ignored: companions stay out unless this is turned on again.
    pub companion_tuck_for_maximized: bool,
    /// Draw them see-through, at `companion_opacity`, so what is behind them
    /// shows. Off by default.
    pub companion_see_through: bool,
    /// How solid they are while see-through, in percent
    /// (`COMPANION_OPACITY_RANGE`).
    pub companion_opacity: u8,
    /// How lively they are, in percent (`COMPANION_ACTIVITY_RANGE`): 0 lazy,
    /// mostly lounging, … 100 wild, always on the go.
    pub companion_activity: u8,
    /// How often they wander to another monitor, in percent
    /// (`COMPANION_TRAVEL_RANGE`): 0 stays on its own … 100 roams them all.
    pub companion_travel: u8,
    /// 60 frames a second instead of 30, for smoother motion at a little more
    /// GPU.
    pub companion_smooth: bool,
    /// They talk to the user now and then: facts, the weather, the time, what
    /// the user is up to. On by default.
    pub companion_talk: bool,
    /// How often they talk while `companion_talk` is on, in percent
    /// (`COMPANION_CHATTINESS_RANGE`): 0 now and then … 100 chatty.
    pub companion_chattiness: u8,
    /// They may comment on the kind of app in front, from its program name
    /// only (never window titles or contents; nothing leaves the PC).
    pub companion_app_aware: bool,
    /// Companions out together play, dance and chat with each other.
    pub companion_social: bool,
    /// How often they play together while `companion_social` is on, in
    /// percent (`COMPANION_PLAY_AMOUNT_RANGE`): 0 once in a while … 100 all
    /// the time.
    pub companion_play_amount: u8,
    /// They keep clear of where the user is typing (keys are never read).
    pub companion_avoid_typing: bool,
    /// Alarms a companion announces (`COMPANION_ALARMS_MAX`).
    pub companion_alarms: Vec<CompanionAlarm>,
    /// The personality chosen for each woman in Settings, by id
    /// (`companion_id`; never the cat), one of `COMPANION_PERSONALITIES`, at
    /// most `COMPANION_PERSONALITIES_MAX`. Empty by default: who has no
    /// choice saved gets her own (`Config::companion_personality`). Read
    /// leniently: a hand-edited value that is not text is dropped, and one
    /// that is not a map reads as empty, so the rest of the file still loads.
    #[serde(deserialize_with = "companions::lenient_personalities")]
    pub companion_personalities: BTreeMap<String, String>,
    /// Each character's own settings (0.1.63), by id (`companion_id`), at
    /// most `COMPANION_CHARACTER_SETTINGS_MAX`: size, see-through, opacity,
    /// activity, travel, hop, play with the pointer, nap, talk, chattiness,
    /// play with each other and play amount, each overriding the global of
    /// the same name for her alone (`Config::companion_settings_for`). Empty
    /// by default: everyone follows the globals. Read leniently, like
    /// `companion_personalities`.
    #[serde(deserialize_with = "companions::lenient_character_settings")]
    pub companion_character_settings: BTreeMap<String, CompanionCharacterSettings>,
    /// Settings asks GitHub Releases for a newer version when it opens. The
    /// only network access in Muelle, so it can be turned off.
    /// Always off in this build.
    pub check_updates: bool,
    /// With `check_updates`: once a day, while the user is away from the
    /// computer, new versions are downloaded and installed without asking.
    /// Always off in this build.
    pub auto_update: bool,
    pub language: Language,
    /// The look of the dock, the menu bar and their menus and panels.
    /// `Auto` (the default) follows Windows' light or dark mode.
    pub appearance: Appearance,
    /// A theme of its own for the menu bar and its menus and panels (issue
    /// #54). `None`, the default, gives it the dock's `appearance`.
    pub menu_bar_appearance: Option<Appearance>,
    /// A folder shown at the right of the dock whose contents open as a
    /// menu, with a submenu for each folder inside, like a Windows 10 taskbar
    /// toolbar. Only one: the user arranges the folder as they like.
    pub shortcuts_folder: Option<String>,
    /// The search window, opened by its shortcut or the menu bar's button.
    pub search: SearchConfig,
    // Retired switches, whose saved values are ignored: the attention
    // indicator follows Windows' own "Show badges on taskbar apps"; icons
    // always bounce for attention; window previews always have a close
    // button.
}

/// Pinned apps the user gathered in one dock icon by dropping one on
/// another. Its `id` stands for it in `pinned`, in its place.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub struct DockGroup {
    pub id: String,
    pub apps: Vec<String>,
}

/// Speed of the genie. Three steps, not a slider: a duration in milliseconds
/// would ask the user to guess, and these three cover what anyone asked for.
/// The screen edge the dock sits on: the three macOS offers.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockPosition {
    Left,
    Right,
    /// Also what an unknown value from a newer version reads as (serde
    /// needs this fallback last).
    #[default]
    #[serde(other)]
    Bottom,
}

/// Which mascot comes out for the moments worth it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MascotCharacter {
    Crab,
    Cat,
    Fox,
    Capybara,
    Mochi,
    Girl,
    /// Santa. Also what an unknown value from a newer version reads
    /// as (serde needs the fallback variant last).
    #[default]
    #[serde(other)]
    Santa,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GenieSpeed {
    Faster,
    Normal,
    /// Also what an unknown value from a newer version reads as (serde needs
    /// the fallback variant last).
    #[default]
    #[serde(other)]
    Fast,
}

/// A card at the Dock's end, after the apps.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockWidget {
    Weather,
    Clock,
    /// A camera on a UniFi Protect console.
    Camera,
    /// A card from a newer version; ignored.
    #[serde(other)]
    Unknown,
}

impl DockWidget {
    /// Every card, in the order they first appear.
    pub const ALL: [Self; 3] = [Self::Clock, Self::Weather, Self::Camera];
}

/// Which apps open their window previews while hovered. A click on an app
/// with several windows shows them to pick from whatever this says.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WindowPreviews {
    /// Only apps with two windows or more, where there is one to choose.
    #[default]
    Multiple,
    /// None: hovering magnifies the icon and names the app, as on macOS.
    Never,
    /// Every app with a window. Also what an unknown value from a newer
    /// version reads as (serde needs the fallback variant last).
    #[serde(other)]
    Always,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockDensity {
    Compact,
    Spacious,
    #[default]
    #[serde(other)]
    Normal,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockApps {
    Display,
    #[default]
    #[serde(other)]
    All,
}

impl DockDensity {
    /// Icon spacing and inner padding, in logical pixels, independent of icon size.
    #[must_use]
    pub const fn spacing(self) -> (f32, f32) {
        match self {
            Self::Compact => (8.0, 6.0),
            Self::Normal => (12.0, 9.0),
            Self::Spacious => (16.0, 12.0),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockAutoHideSpeed {
    Smooth,
    #[default]
    Fast,
    #[serde(other)]
    Normal,
}

impl DockAutoHideSpeed {
    /// Frequency of the existing critically damped slide spring; dwell is unchanged.
    #[must_use]
    pub const fn omega(self) -> f32 {
        match self {
            Self::Smooth => 16.0,
            Self::Normal => 24.0,
            Self::Fast => 36.0,
        }
    }
}

impl GenieSpeed {
    /// How long one genie flight lasts, minimizing or restoring.
    #[must_use]
    pub fn seconds(self) -> f32 {
        match self {
            Self::Normal => 0.5,
            Self::Fast => 0.35,
            Self::Faster => 0.25,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IslandStyle {
    /// Compact rounded bubble placed next to the right-side status indicators.
    Bubble,
    /// Centered curved notch hanging from the top of the menu bar.
    #[default]
    #[serde(other)]
    Notch,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Es,
    En,
    Fr,
    Zh,
    Hi,
    Ar,
    Bn,
    Pt,
    Ru,
    Ko,
    /// Follow the Windows display language. Also what a language added by a
    /// newer version reads as, so the file stays valid for older versions
    /// (serde requires this fallback to be the last variant).
    #[default]
    #[serde(other)]
    Auto,
}

/// The themes Settings offers, as macOS offers its appearances. Every glass
/// theme falls back to a solid one while Windows has transparency off.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Appearance {
    Light,
    Dark,
    /// Diffuse glass following Windows' light or dark palette.
    Frosted,
    /// Barely tinted glass with a bright rim. Light content.
    Clear,
    /// Neutral lens-like glass. Older Aurora preferences migrate on read.
    #[serde(rename = "liquidGlass", alias = "aurora")]
    LiquidGlass,
    /// Follow Windows' light or dark mode. Also what a theme added by a newer
    /// version reads as (serde needs this fallback last).
    #[default]
    #[serde(other)]
    Auto,
}

pub const ICON_SIZE_RANGE: (u32, u32) = (24, 96);
pub const DOCK_EDGE_GAP_RANGE: (u32, u32) = (0, 32);
pub const DOCK_WINDOW_GAP_RANGE: (u32, u32) = (0, 32);
pub const MAX_MAGNIFIED_SIZE: u32 = 160;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WeatherLocationMode {
    #[default]
    Auto,
    City,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WeatherTemperatureUnit {
    Fahrenheit,
    #[default]
    #[serde(other)]
    Celsius,
}

impl WeatherTemperatureUnit {
    pub fn convert_celsius(self, value: f32) -> f32 {
        match self {
            Self::Celsius => value,
            Self::Fahrenheit => value * 1.8 + 32.0,
        }
    }
    pub const fn symbol(self) -> &'static str {
        match self {
            Self::Celsius => "°C",
            Self::Fahrenheit => "°F",
        }
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherCity {
    pub label: String,
    pub latitude_e2: i32,
    pub longitude_e2: i32,
    /// IANA zone from the city lookup, when available. Older saved cities remain valid.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timezone: Option<String>,
}

impl std::fmt::Debug for WeatherCity {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("WeatherCity(redacted)")
    }
}

impl WeatherCity {
    pub fn from_degrees(label: String, latitude: f64, longitude: f64) -> Option<Self> {
        let (latitude_e2, longitude_e2) = coarse_weather_coordinates(latitude, longitude)?;
        let city = Self {
            label,
            latitude_e2,
            longitude_e2,
            timezone: None,
        };
        city.valid().then_some(city)
    }

    pub fn valid(&self) -> bool {
        !self.label.trim().is_empty()
            && self.label.chars().count() <= 160
            && !self.label.chars().any(char::is_control)
            && (-9000..=9000).contains(&self.latitude_e2)
            && (-18000..=18000).contains(&self.longitude_e2)
    }
}

/// Approximate location only. No precise coordinate, location history or
/// device identifier is kept. The timestamp is the Windows fix's UTC time.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherLocation {
    pub latitude_e2: i32,
    pub longitude_e2: i32,
    pub updated_at: u64,
}

impl std::fmt::Debug for WeatherLocation {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("WeatherLocation(approximate, redacted)")
    }
}

impl WeatherLocation {
    pub fn from_degrees(latitude: f64, longitude: f64, updated_at: u64) -> Option<Self> {
        let (latitude_e2, longitude_e2) = coarse_weather_coordinates(latitude, longitude)?;
        let location = Self {
            latitude_e2,
            longitude_e2,
            updated_at,
        };
        location.valid().then_some(location)
    }

    pub fn valid(self) -> bool {
        (-9000..=9000).contains(&self.latitude_e2)
            && (-18000..=18000).contains(&self.longitude_e2)
            && self.updated_at > 0
            && self.updated_at < 253_402_300_800
    }
}

fn coarse_weather_coordinates(latitude: f64, longitude: f64) -> Option<(i32, i32)> {
    (latitude.is_finite()
        && longitude.is_finite()
        && (-90.0..=90.0).contains(&latitude)
        && (-180.0..=180.0).contains(&longitude))
    .then(|| {
        (
            (latitude * 100.0).round() as i32,
            (longitude * 100.0).round() as i32,
        )
    })
}

impl Config {
    /// The cards shown at the Dock's end, in their saved order. A card the
    /// saved order lacks (added by a newer version, or never dragged) goes
    /// where it first appears; repeats and unknown cards are ignored.
    #[must_use]
    pub fn dock_widgets(&self) -> Vec<DockWidget> {
        let mut order: Vec<DockWidget> = Vec::with_capacity(DockWidget::ALL.len());
        for &widget in &self.dock_widget_order {
            if widget != DockWidget::Unknown && !order.contains(&widget) {
                order.push(widget);
            }
        }
        for (at, widget) in DockWidget::ALL.into_iter().enumerate() {
            if !order.contains(&widget) {
                order.insert(at.min(order.len()), widget);
            }
        }
        order.retain(|widget| match widget {
            DockWidget::Weather => self.weather,
            DockWidget::Clock => self.dock_clock,
            DockWidget::Camera => self.dock_camera,
            DockWidget::Unknown => false,
        });
        order
    }

    /// Whether the camera card knows where to ask: a camera, and on the
    /// local network the console and its trusted certificate, or through
    /// ui.com the console's id there. The API key is checked when it is read.
    #[must_use]
    pub fn camera_ready(&self) -> bool {
        self.camera_id.is_some()
            && match self.camera_route {
                CameraRoute::Local => {
                    self.camera_console.is_some() && self.camera_certificate.is_some()
                }
                CameraRoute::Cloud => self.camera_host.is_some(),
            }
    }
    pub fn display_weather_city(&self) -> Option<&WeatherCity> {
        match self.weather_location_mode {
            WeatherLocationMode::City => self.weather_city.as_ref(),
            WeatherLocationMode::Auto => self.weather_auto_city.as_ref().filter(|city| {
                self.weather_location.is_some_and(|loc| {
                    loc.latitude_e2 == city.latitude_e2 && loc.longitude_e2 == city.longitude_e2
                })
            }),
        }
    }

    pub fn selected_weather_city(&self) -> Option<&WeatherCity> {
        (self.weather_location_mode == WeatherLocationMode::City)
            .then_some(self.weather_city.as_ref())
            .flatten()
    }

    pub fn weather_coordinates(&self) -> Option<(i32, i32)> {
        match self.weather_location_mode {
            WeatherLocationMode::Auto => self
                .weather_location
                .map(|loc| (loc.latitude_e2, loc.longitude_e2)),
            WeatherLocationMode::City => self
                .weather_city
                .as_ref()
                .map(|city| (city.latitude_e2, city.longitude_e2)),
        }
    }

    /// Either policy needs a reveal strip and leaves maximized windows the full work area.
    pub fn hides_automatically(&self) -> bool {
        self.auto_hide || self.smart_hide
    }

    /// A character's personality (`COMPANION_PERSONALITIES`): the one saved
    /// for her in `companion_personalities`, else her own
    /// (`companion_default_personality`). The cat has none to choose: she
    /// gets the default, and ignores it.
    #[must_use]
    pub fn companion_personality(&self, id: &str) -> &'static str {
        self.companion_personalities
            .get(id)
            .filter(|_| companion_has_personality(id))
            .and_then(|saved| parse_companion_personality(saved))
            .unwrap_or_else(|| companion_default_personality(id))
    }

    /// Character `id`'s settings: her own (`companion_character_settings`)
    /// where she has them, within their ranges, else the globals.
    #[must_use]
    pub fn companion_settings_for(&self, id: &str) -> CompanionCharacterResolved {
        let own = self
            .companion_character_settings
            .get(id)
            .copied()
            .unwrap_or_default()
            .sanitized();
        CompanionCharacterResolved {
            size: own.size.unwrap_or(self.companion_size),
            see_through: own.see_through.unwrap_or(self.companion_see_through),
            opacity: own.opacity.unwrap_or(self.companion_opacity),
            activity: own.activity.unwrap_or(self.companion_activity),
            travel: own.travel.unwrap_or(self.companion_travel),
            hop: own.hop.unwrap_or(self.companion_hop),
            play: own.play.unwrap_or(self.companion_play),
            nap_minutes: own.nap_minutes.unwrap_or(self.companion_nap_minutes),
            talk: own.talk.unwrap_or(self.companion_talk),
            chattiness: own.chattiness.unwrap_or(self.companion_chattiness),
            social: own.social.unwrap_or(self.companion_social),
            play_amount: own.play_amount.unwrap_or(self.companion_play_amount),
        }
    }

    /// Brings out-of-range values (a hand-edited file) back into range.
    #[must_use]
    pub fn sanitized(mut self) -> Self {
        self.icon_size = self.icon_size.clamp(ICON_SIZE_RANGE.0, ICON_SIZE_RANGE.1);
        self.dock_edge_gap = self
            .dock_edge_gap
            .clamp(DOCK_EDGE_GAP_RANGE.0, DOCK_EDGE_GAP_RANGE.1);
        self.dock_window_gap = self
            .dock_window_gap
            .clamp(DOCK_WINDOW_GAP_RANGE.0, DOCK_WINDOW_GAP_RANGE.1);
        self.dock_monitor = self.dock_monitor.filter(|id| {
            !id.trim().is_empty() && id.len() <= 512 && !id.chars().any(char::is_control)
        });
        self.magnified_size = self
            .magnified_size
            .clamp(self.icon_size, MAX_MAGNIFIED_SIZE);
        self.shortcuts_folder = self
            .shortcuts_folder
            .map(|folder| folder.trim().to_owned())
            .filter(|folder| !folder.is_empty());
        self.menu_bar_clock_target = self
            .menu_bar_clock_target
            .map(|target| target.trim().to_owned())
            .filter(|target| !target.is_empty());
        self.menu_bar_icon_file = self
            .menu_bar_icon_file
            .map(|file| file.trim().to_owned())
            .filter(|file| !file.is_empty());
        self.menu_bar_accent_brightness = self.menu_bar_accent_brightness.clamp(
            MENU_BAR_ACCENT_BRIGHTNESS_RANGE.0,
            MENU_BAR_ACCENT_BRIGHTNESS_RANGE.1,
        );
        self.dock_transparency = self
            .dock_transparency
            .clamp(DOCK_TRANSPARENCY_RANGE.0, DOCK_TRANSPARENCY_RANGE.1);
        self.dock_effect_strength = self
            .dock_effect_strength
            .clamp(DOCK_EFFECT_STRENGTH_RANGE.0, DOCK_EFFECT_STRENGTH_RANGE.1);
        self.search = self.search.sanitized();
        self.companion_characters = companion_characters(self.companion_characters);
        self.companion_size = self
            .companion_size
            .clamp(COMPANION_SIZE_RANGE.0, COMPANION_SIZE_RANGE.1);
        self.companion_nap_minutes = self
            .companion_nap_minutes
            .clamp(COMPANION_NAP_RANGE.0, COMPANION_NAP_RANGE.1);
        self.companion_opacity = self
            .companion_opacity
            .clamp(COMPANION_OPACITY_RANGE.0, COMPANION_OPACITY_RANGE.1);
        self.companion_activity = self
            .companion_activity
            .clamp(COMPANION_ACTIVITY_RANGE.0, COMPANION_ACTIVITY_RANGE.1);
        self.companion_travel = self
            .companion_travel
            .clamp(COMPANION_TRAVEL_RANGE.0, COMPANION_TRAVEL_RANGE.1);
        self.companion_chattiness = self
            .companion_chattiness
            .clamp(COMPANION_CHATTINESS_RANGE.0, COMPANION_CHATTINESS_RANGE.1);
        self.companion_play_amount = self
            .companion_play_amount
            .clamp(COMPANION_PLAY_AMOUNT_RANGE.0, COMPANION_PLAY_AMOUNT_RANGE.1);
        self.companion_alarms = companion_alarms(self.companion_alarms);
        self.companion_personalities = companion_personalities(self.companion_personalities);
        self.companion_character_settings =
            companion_character_settings(self.companion_character_settings);
        self.camera_console = self.camera_console.as_deref().and_then(camera_console);
        self.camera_certificate = self
            .camera_certificate
            .filter(|text| camera_certificate(text));
        self.camera_host = self.camera_host.filter(|id| camera_host(id));
        self.camera_host_name = self
            .camera_host_name
            .map(|name| camera_name(&name))
            .filter(|name| !name.is_empty());
        self.camera_id = self.camera_id.filter(|id| camera_id(id));
        self.camera_name = self
            .camera_name
            .map(|name| camera_name(&name))
            .filter(|name| !name.is_empty());
        self.camera_refresh_seconds = self
            .camera_refresh_seconds
            .clamp(CAMERA_REFRESH_RANGE.0, CAMERA_REFRESH_RANGE.1);
        self.camera_window = self.camera_window.filter(CameraWindow::valid);
        self.weather_location = self.weather_location.filter(|location| location.valid());
        self.weather_city = self.weather_city.filter(WeatherCity::valid);
        self.weather_auto_city = self.weather_auto_city.filter(|city| {
            city.valid()
                && self.weather_location.is_some_and(|loc| {
                    loc.latitude_e2 == city.latitude_e2 && loc.longitude_e2 == city.longitude_e2
                })
        });
        if WEATHER_ONLY_ONLINE {
            self.check_updates = false;
            self.auto_update = false;
            self.ai_usage = false;
        }
        self
    }

    /// Scale of the icon under the cursor (1.0 = no magnification).
    #[must_use]
    pub fn max_scale(&self) -> f32 {
        if self.magnification {
            self.magnified_size as f32 / self.icon_size as f32
        } else {
            1.0
        }
    }
}

impl Default for Config {
    fn default() -> Self {
        Self {
            version: CURRENT_VERSION,
            pinned: Vec::new(),
            groups: Vec::new(),
            recent: Vec::new(),
            taskbar_pins: None,
            auto_hide: false,
            smart_hide: true,
            icon_size: 48,
            dock_monitor: None,
            dock_all_displays: false,
            dock_apps: DockApps::All,
            dock_edge_gap: 8,
            dock_window_gap: 8,
            magnification: true,
            dock_position: DockPosition::Bottom,
            dock_density: DockDensity::Normal,
            dock_auto_hide_speed: DockAutoHideSpeed::Fast,
            dock_transparency: DOCK_TRANSPARENCY_THEME,
            dock_effect: DockEffect::Off,
            dock_effect_color: DockEffectColor::White,
            dock_effect_strength: 60,
            show_start: true,
            show_trash: true,
            show_downloads: true,
            pin_explorer: true,
            magnified_size: 77,
            genie: true,
            genie_speed: GenieSpeed::Fast,
            show_minimized: false,
            show_other_workspaces: false,
            window_previews: WindowPreviews::Multiple,
            click_shows_windows: true,
            jump_lists: true,
            menu_bar: true,
            menu_bar_auto_hide: false,
            menu_bar_smart_hide: false,
            ai_usage: false,
            menu_bar_music: true,
            menu_bar_music_visualizer: false,
            menu_bar_island_style: IslandStyle::Notch,
            menu_bar_island_hover_expand: false,
            menu_bar_notifications: false,
            menu_bar_system_monitor: false,
            menu_bar_all_displays: true,
            menu_bar_dim_inactive: false,
            menu_bar_live_tray_icons: true,
            menu_bar_accent: false,
            menu_bar_accent_color: MenuBarAccentColor::Rainbow,
            menu_bar_accent_animation: MenuBarAccentAnimation::Sweep,
            menu_bar_accent_speed: MenuBarAccentSpeed::Normal,
            menu_bar_accent_brightness: 40,
            menu_bar_clock_target: None,
            menu_bar_circle: true,
            menu_bar_circle_menu: true,
            menu_bar_icon: MenuBarIcon::Windows,
            menu_bar_icon_file: None,
            menu_bar_icon_animation: true,
            accessory_battery: false,
            weather: true,
            dock_clock: false,
            dock_widget_order: DockWidget::ALL.to_vec(),
            dock_camera: false,
            camera_route: CameraRoute::Local,
            camera_console: None,
            camera_certificate: None,
            camera_host: None,
            camera_host_name: None,
            camera_id: None,
            camera_name: None,
            camera_refresh_seconds: CAMERA_REFRESH_DEFAULT,
            camera_window: None,
            camera_window_on_top: false,
            weather_temperature_unit: WeatherTemperatureUnit::Celsius,
            weather_location: None,
            weather_auto_city: None,
            weather_location_mode: WeatherLocationMode::Auto,
            weather_city: None,
            show_indicators: true,
            show_recents: true,
            separate_pinned: true,
            bounce_on_open: true,
            mascot: true,
            mascot_character: MascotCharacter::Santa,
            mascot_always_visible: true,
            mascot_break_reminder: false,
            companions: false,
            companion_characters: vec![DEFAULT_COMPANION.to_owned()],
            companion_size: COMPANION_SIZE_DEFAULT,
            companion_hop: true,
            companion_play: true,
            companion_nap_minutes: COMPANION_NAP_DEFAULT,
            companion_tuck_for_maximized: false,
            companion_see_through: false,
            companion_opacity: COMPANION_OPACITY_DEFAULT,
            companion_activity: COMPANION_ACTIVITY_DEFAULT,
            companion_travel: COMPANION_TRAVEL_DEFAULT,
            companion_smooth: false,
            companion_talk: true,
            companion_chattiness: COMPANION_CHATTINESS_DEFAULT,
            companion_app_aware: true,
            companion_social: true,
            companion_play_amount: COMPANION_PLAY_AMOUNT_DEFAULT,
            companion_avoid_typing: true,
            companion_alarms: Vec::new(),
            companion_personalities: BTreeMap::new(),
            companion_character_settings: BTreeMap::new(),
            check_updates: false,
            auto_update: false,
            language: Language::Auto,
            appearance: Appearance::Auto,
            menu_bar_appearance: None,
            shortcuts_folder: None,
            search: SearchConfig::default(),
        }
    }
}

/// Moves the settings folder from before the app was renamed to Muelle.
pub fn migrate_legacy_folder() {
    let roaming = PathBuf::from(env::var_os("APPDATA").unwrap_or_default());
    let (old, new) = (roaming.join("WinDock"), roaming.join("Muelle"));
    if old.is_dir() && !new.exists() {
        let _ = fs::rename(old, new);
    }
}

#[must_use]
pub fn default_path() -> PathBuf {
    PathBuf::from(env::var_os("APPDATA").unwrap_or_default())
        .join("Muelle")
        .join("config.json")
}

/// Reads the configuration. Returns `Ok(None)` if the file does not exist yet.
pub fn load(path: &Path) -> Result<Option<Config>, ConfigError> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(source) => {
            return Err(ConfigError::Io {
                path: path.to_owned(),
                source,
            });
        }
    };
    // Notepad on older Windows 10 and PowerShell 5.1's UTF8 encoding start the
    // file with a byte order mark, which is not JSON.
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    serde_json::from_str(text)
        .map(|config: Config| Some(config.sanitized()))
        .map_err(|source| ConfigError::Parse {
            path: path.to_owned(),
            source,
        })
}

/// Replaces the configuration under the same lock used by incremental edits.
pub fn save(path: &Path, config: &Config) -> Result<(), ConfigError> {
    let _lock = lock_for_write(path)?;
    write_config(path, config)
}

/// Reads, changes and publishes one version while other writers wait. Readers
/// can still load the last complete version without acquiring the lock.
pub fn update(
    path: &Path,
    edit: impl FnOnce(Option<Config>) -> Result<Config, ConfigError>,
) -> Result<Config, ConfigError> {
    let _lock = lock_for_write(path)?;
    let saved = match load(path) {
        Ok(saved) => saved,
        // An unreadable file made every later save fail, so no setting could
        // change again (issue #98). Keep it for repair; start from defaults.
        Err(ConfigError::Parse { .. }) => {
            fs::rename(path, path.with_extension("json.corrupt")).map_err(|source| {
                ConfigError::Io {
                    path: path.to_owned(),
                    source,
                }
            })?;
            None
        }
        Err(error) => return Err(error),
    };
    let config = edit(saved)?.sanitized();
    write_config(path, &config)?;
    Ok(config)
}

/// Updates only preferences explicitly changed in Settings. The roster and
/// schema version belong to the dock and may have changed since Settings opened.
pub fn update_preferences(
    path: &Path,
    patch: serde_json::Map<String, serde_json::Value>,
) -> Result<Config, ConfigError> {
    update(path, |saved| {
        let mut fields = serde_json::to_value(saved.unwrap_or_default())?;
        if let Some(fields) = fields.as_object_mut() {
            for (key, value) in patch {
                if fields.contains_key(&key)
                    && !matches!(
                        key.as_str(),
                        "version" | "pinned" | "groups" | "recent" | "taskbarPins"
                    )
                {
                    fields.insert(key, value);
                }
            }
        }
        serde_json::from_value(fields).map_err(|source| ConfigError::Parse {
            path: path.to_owned(),
            source,
        })
    })
}

fn lock_for_write(path: &Path) -> Result<File, ConfigError> {
    let io_error = |source| ConfigError::Io {
        path: path.to_owned(),
        source,
    };
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder).map_err(io_error)?;
    }
    // Lock a separate file so the atomic rename cannot replace the lock.
    // Closing the handle releases it, including when a process exits.
    let lock = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path.with_extension("json.lock"))
        .map_err(io_error)?;
    let start = Instant::now();
    loop {
        match lock.try_lock() {
            Ok(()) => return Ok(lock),
            Err(TryLockError::WouldBlock) if start.elapsed() < Duration::from_millis(80) => {
                thread::sleep(Duration::from_millis(4));
            }
            Err(TryLockError::WouldBlock) => {
                return Err(io_error(io::Error::new(
                    io::ErrorKind::WouldBlock,
                    "Settings and the Dock are both saving the configuration",
                )));
            }
            Err(TryLockError::Error(error)) => return Err(io_error(error)),
        }
    }
}

fn write_config(path: &Path, config: &Config) -> Result<(), ConfigError> {
    let io_error = |source| ConfigError::Io {
        path: path.to_owned(),
        source,
    };
    let temporary = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(config)?;
    // Reach the disk before the rename publishes it: after a power cut, a
    // renamed file whose data was still cached can come back empty or zeroed.
    let mut file = File::create(&temporary).map_err(io_error)?;
    file.write_all(text.as_bytes())
        .and_then(|()| file.sync_all())
        .map_err(io_error)?;
    drop(file);
    let start = Instant::now();
    loop {
        match fs::rename(&temporary, path) {
            Ok(()) => return Ok(()),
            // Windows can report ACCESS_DENIED as well as SHARING/LOCK_VIOLATION
            // while a scanner/reader briefly omits FILE_SHARE_DELETE. Retry only
            // publication, under the writer lock; never remove the saved file.
            Err(error)
                if cfg!(windows)
                    && matches!(error.raw_os_error(), Some(5 | 32 | 33))
                    && start.elapsed() < Duration::from_millis(80) =>
            {
                thread::sleep(Duration::from_millis(4));
            }
            Err(error) => return Err(io_error(error)),
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn automatic_city_tracks_its_fix_without_overriding_the_manual_city()
    -> Result<(), serde_json::Error> {
        let mut config: super::Config = serde_json::from_str(
            r#"{
            "weatherLocation":{"latitudeE2":-1205,"longitudeE2":-7704,"updatedAt":1},
            "weatherAutoCity":{"label":"Lima","latitudeE2":-1205,"longitudeE2":-7704},
            "weatherCity":{"label":"Lisboa","latitudeE2":3872,"longitudeE2":-914}
        }"#,
        )?;
        assert_eq!(
            config
                .display_weather_city()
                .map(|city| city.label.as_str()),
            Some("Lima")
        );
        config.weather_location_mode = super::WeatherLocationMode::City;
        assert_eq!(
            config
                .display_weather_city()
                .map(|city| city.label.as_str()),
            Some("Lisboa")
        );
        config.weather_location_mode = super::WeatherLocationMode::Auto;
        config.weather_location = super::WeatherLocation::from_degrees(1.0, 1.0, 2);
        assert!(
            config.display_weather_city().is_none(),
            "moving must never retain the wrong city name"
        );
        let config = config.sanitized();
        assert!(config.weather_auto_city.is_none());
        assert_eq!(
            config.weather_city.as_ref().map(|city| city.label.as_str()),
            Some("Lisboa")
        );
        assert!(!format!("{config:?}").contains("Lisboa"));
        Ok(())
    }
    #[test]
    fn temperature_units_preserve_old_defaults_and_round_trip() -> Result<(), serde_json::Error> {
        use super::WeatherTemperatureUnit::{Celsius, Fahrenheit};
        let mut config: super::Config =
            serde_json::from_str(r#"{"weather":false,"language":"es"}"#)?;
        assert_eq!(config.weather_temperature_unit, Celsius);
        assert!(!config.weather);
        config.weather_temperature_unit = Fahrenheit;
        let saved = serde_json::to_string(&config)?;
        assert!(saved.contains(r#""weatherTemperatureUnit":"fahrenheit""#));
        assert_eq!(serde_json::from_str::<super::Config>(&saved)?, config);
        assert_eq!(
            serde_json::from_str::<super::Config>(r#"{"weatherTemperatureUnit":"kelvin"}"#)?
                .weather_temperature_unit,
            Celsius
        );
        for (c, f) in [(0.0, 32.0), (100.0, 212.0), (-40.0, -40.0)] {
            assert!((Fahrenheit.convert_celsius(c) - f).abs() < 0.001);
            assert_eq!(Celsius.convert_celsius(c), c);
        }
        Ok(())
    }

    #[test]
    fn weather_city_is_explicit_preserves_auto_fix_and_validates_saved_data()
    -> Result<(), serde_json::Error> {
        let mut config: super::Config = serde_json::from_str("{}")?;
        assert_eq!(
            config.weather_location_mode,
            super::WeatherLocationMode::Auto
        );
        config.weather_location = super::WeatherLocation::from_degrees(38.72, -9.14, 1);
        let automatic = config.weather_coordinates();
        config.weather_city = Some(super::WeatherCity {
            label: "Lima, Perú".into(),
            latitude_e2: -1205,
            longitude_e2: -7704,
            timezone: None,
        });
        assert_eq!(config.weather_coordinates(), automatic);
        assert!(config.selected_weather_city().is_none());
        config.weather_location_mode = super::WeatherLocationMode::City;
        assert_eq!(config.weather_coordinates(), Some((-1205, -7704)));
        let round_trip: super::Config = serde_json::from_str(&serde_json::to_string(&config)?)?;
        assert_eq!(config, round_trip);
        config.weather_location_mode = super::WeatherLocationMode::Auto;
        assert_eq!(config.weather_coordinates(), automatic);
        if let Some(city) = config.weather_city.as_mut() {
            city.label.push('\n');
        }
        config = config.sanitized();
        assert!(config.weather_city.is_none());
        config.weather_location_mode = super::WeatherLocationMode::City;
        assert!(
            config.weather_coordinates().is_none(),
            "manual mode never falls back to Windows"
        );
        assert!(!format!("{config:?}").contains("1205"));
        Ok(())
    }
    #[test]
    fn weather_is_enabled_by_default_and_saves_only_a_valid_coarse_fix()
    -> Result<(), serde_json::Error> {
        let older: super::Config = serde_json::from_str("{}")?;
        assert!(older.weather && older.weather_location.is_none());
        let disabled: super::Config = serde_json::from_str(r#"{"weather":false}"#)?;
        assert!(!disabled.weather);
        let location = super::WeatherLocation::from_degrees(38.72237, -9.13931, 1_795_680_000);
        let Some(location) = location else {
            panic!("valid weather coordinate");
        };
        assert_eq!(location.latitude_e2, 3872);
        assert_eq!(location.longitude_e2, -914);
        assert!(!format!("{location:?}").contains("3872"));
        assert!(super::WeatherLocation::from_degrees(f64::NAN, 0.0, 1).is_none());
        let invalid: super::Config = serde_json::from_str(
            r#"{"weather":true,"weatherLocation":{"latitudeE2":9001,"longitudeE2":0,"updatedAt":1}}"#,
        )?;
        assert!(invalid.sanitized().weather_location.is_none());
        Ok(())
    }
    use super::*;

    #[test]
    fn retired_bluetooth_visibility_does_not_override_system_status()
    -> Result<(), serde_json::Error> {
        for old in [false, true] {
            let config: Config = serde_json::from_value(
                serde_json::json!({"menuBarBluetooth": old, "showStart": false}),
            )?;
            assert!(!config.show_start);
            assert!(
                serde_json::to_value(config)?
                    .get("menuBarBluetooth")
                    .is_none()
            );
        }
        Ok(())
    }

    #[test]
    fn menu_bar_extras_start_on_and_keep_saved_choices() -> Result<(), serde_json::Error> {
        let older: Config = serde_json::from_str("{}")?;
        assert!(older.menu_bar_circle);
        assert!(older.menu_bar_circle_menu && older.menu_bar_icon_animation);
        assert_eq!(older.menu_bar_icon, MenuBarIcon::Windows);
        let windows: Config = serde_json::from_str(r#"{"menuBarIcon":"windows"}"#)?;
        assert_eq!(windows.menu_bar_icon, MenuBarIcon::Windows);
        let ring: Config = serde_json::from_str(r#"{"menuBarIcon":"ring"}"#)?;
        assert_eq!(ring.menu_bar_icon, MenuBarIcon::Ring);
        // A look added by a newer version leaves the ring.
        let newer: Config = serde_json::from_str(r#"{"menuBarIcon":"star"}"#)?;
        assert_eq!(newer.menu_bar_icon, MenuBarIcon::Ring);
        let blank: Config = serde_json::from_str(r#"{"menuBarIconFile":"  "}"#)?;
        assert_eq!(blank.sanitized().menu_bar_icon_file, None);
        let chosen: Config = serde_json::from_str(r#"{"menuBarCircle":false}"#)?;
        assert!(!chosen.menu_bar_circle);
        let saved: Config = serde_json::from_str(&serde_json::to_string(&chosen)?)?;
        assert_eq!(saved, chosen);
        Ok(())
    }

    #[test]
    fn other_workspaces_are_opt_in_and_preserved_when_saving() -> Result<(), serde_json::Error> {
        let legacy: Config = serde_json::from_str("{}")?;
        assert!(!legacy.show_other_workspaces);
        let enabled: Config = serde_json::from_str(r#"{"showOtherWorkspaces":true}"#)?;
        let restored: Config = serde_json::from_str(&serde_json::to_string(&enabled)?)?;
        assert!(restored.show_other_workspaces);
        Ok(())
    }

    #[test]
    fn new_installs_use_intelligent_hiding_and_existing_modes_are_preserved()
    -> Result<(), serde_json::Error> {
        let fresh = Config::default();
        assert!(!fresh.auto_hide && fresh.smart_hide);
        let round_trip: Config = serde_json::from_str(&serde_json::to_string(&fresh)?)?;
        assert_eq!(round_trip, fresh);
        for (json, auto, smart) in [
            (r#"{}"#, false, false),
            (r#"{"autoHide":false}"#, false, false),
            (r#"{"autoHide":true}"#, true, false),
            (r#"{"auto_hide":true}"#, true, false),
            (r#"{"autoHide":false,"smartHide":false}"#, false, false),
            (r#"{"autoHide":false,"smartHide":true}"#, false, true),
            (r#"{"autoHide":true,"smartHide":true}"#, true, true),
        ] {
            let existing: Config = serde_json::from_str(json)?;
            assert_eq!(
                (existing.auto_hide, existing.smart_hide),
                (auto, smart),
                "{json}"
            );
        }
        Ok(())
    }

    #[test]
    fn legacy_visible_mode_and_retired_banner_preferences_are_preserved()
    -> Result<(), serde_json::Error> {
        let old: Config = serde_json::from_value(serde_json::json!({
            "notifications": true, "notificationPosition": "top-right",
            "notificationDuration": 5, "notificationDnd": true,
            "notificationBadges": false, "autoHide": false,
            "notificationBounce": false, "showPreviewCloseButton": false
        }))?;
        assert!(!old.smart_hide && !old.hides_automatically());
        let saved = serde_json::to_value(&old)?;
        assert!(saved.get("notifications").is_none());
        assert!(saved.get("notificationBadges").is_none());
        assert!(saved.get("notificationBounce").is_none());
        assert!(saved.get("showPreviewCloseButton").is_none());
        assert_eq!(saved.get("smartHide"), Some(&serde_json::json!(false)));
        Ok(())
    }

    #[test]
    fn explicitly_enabled_intelligent_hiding_survives_round_trip() -> Result<(), serde_json::Error>
    {
        let enabled: Config = serde_json::from_str(r#"{"smartHide":true,"autoHide":false}"#)?;
        let restored: Config = serde_json::from_str(&serde_json::to_string(&enabled)?)?;
        assert!(restored.smart_hide && restored.hides_automatically());
        Ok(())
    }

    #[test]
    fn older_configs_use_the_fast_default_dock_speed() -> Result<(), serde_json::Error> {
        let config: Config = serde_json::from_str(r#"{"iconSize":64}"#)?;
        assert!(
            config.show_start && config.show_trash && config.show_downloads && config.pin_explorer
        );
        assert_eq!(config.dock_density.spacing(), (12.0, 9.0));
        assert_eq!(config.dock_auto_hide_speed, DockAutoHideSpeed::Fast);
        assert_eq!(
            Config::default().dock_auto_hide_speed,
            DockAutoHideSpeed::Fast
        );
        Ok(())
    }

    #[test]
    fn dock_preferences_round_trip_and_unknown_presets_fall_back() -> Result<(), serde_json::Error>
    {
        let config: Config = serde_json::from_str(
            r#"{
            "showStart":false,"showTrash":false,"showDownloads":false,"pinExplorer":false,
            "dockDensity":"compact","dockAutoHideSpeed":"fast"
        }"#,
        )?;
        assert!(
            !config.show_start
                && !config.show_trash
                && !config.show_downloads
                && !config.pin_explorer
        );
        assert_eq!(config.dock_density.spacing(), (8.0, 6.0));
        assert_eq!(config.dock_auto_hide_speed.omega(), 36.0);
        assert_eq!(
            serde_json::from_str::<Config>(&serde_json::to_string(&config)?)?,
            config
        );
        let unknown: Config =
            serde_json::from_str(r#"{"dockDensity":"future","dockAutoHideSpeed":"future"}"#)?;
        assert_eq!(unknown.dock_density, DockDensity::Normal);
        assert_eq!(unknown.dock_auto_hide_speed, DockAutoHideSpeed::Normal);
        Ok(())
    }

    fn scratch(name: &str) -> PathBuf {
        let folder = env::temp_dir().join(format!("muelle-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        folder.join("config.json")
    }

    #[test]
    fn load_should_return_none_when_file_is_missing() {
        assert_eq!(load(&scratch("missing")).ok(), Some(None));
    }

    #[test]
    fn save_then_load_should_round_trip() {
        let path = scratch("round-trip");
        let config = Config {
            pinned: vec!["explorer".into()],
            ..Config::default()
        };
        save(&path, &config).ok();
        assert_eq!(load(&path).ok(), Some(Some(config)));
    }

    #[test]
    fn settings_patch_keeps_dock_edits_made_since_opening() -> Result<(), ConfigError> {
        let path = scratch("settings-patch");
        let initial = Config::default();
        save(&path, &initial)?;
        update(&path, |saved| {
            let mut config = saved.unwrap_or_default();
            config.auto_hide = true;
            config.pinned.push("browser".into());
            Ok(config)
        })?;
        let patch = serde_json::Map::from_iter([
            ("iconSize".into(), 64.into()),
            ("pinned".into(), serde_json::Value::Array(Vec::new())),
        ]);
        let saved = update_preferences(&path, patch)?;
        assert!(saved.auto_hide);
        assert_eq!(saved.pinned, ["browser"]);
        assert_eq!(saved.icon_size, 64);
        Ok(())
    }

    #[test]
    fn accessory_monitoring_is_opt_in_and_its_preference_round_trips() -> Result<(), ConfigError> {
        let path = scratch("accessory-monitoring");
        assert!(!Config::default().accessory_battery);
        for enabled in [true, false] {
            let saved = update_preferences(
                &path,
                serde_json::Map::from_iter([("accessoryBattery".into(), enabled.into())]),
            )?;
            assert_eq!(saved.accessory_battery, enabled);
            assert_eq!(
                load(&path)?.map(|config| config.accessory_battery),
                Some(enabled)
            );
        }
        Ok(())
    }

    #[test]
    fn retired_status_overrides_are_ignored_without_changing_other_preferences()
    -> Result<(), ConfigError> {
        let path = scratch("retired-status-overrides");
        save(&path, &Config::default())?;
        for old in [serde_json::Value::Null, false.into(), true.into()] {
            let mut patch = serde_json::Map::from_iter([
                ("menuBarSearch".into(), old.clone()),
                ("menuBarTaskView".into(), old.clone()),
                ("menuBarWidgets".into(), old.clone()),
                ("menuBarBatteryPercent".into(), old),
                ("showStart".into(), false.into()),
                ("accessoryBattery".into(), true.into()),
            ]);
            // Exercise loading an existing file, then saving a Settings patch.
            fs::write(&path, serde_json::to_vec(&patch)?).map_err(|source| ConfigError::Io {
                path: path.clone(),
                source,
            })?;
            let loaded = load(&path)?.unwrap_or_default();
            assert!(!loaded.show_start && loaded.accessory_battery);
            patch.insert("iconSize".into(), 64.into());
            let saved = update_preferences(&path, patch)?;
            assert!(!saved.show_start && saved.accessory_battery);
            assert_eq!(saved.icon_size, 64);
            let json = serde_json::to_value(load(&path)?.unwrap_or_default())?;
            for key in [
                "menuBarSearch",
                "menuBarTaskView",
                "menuBarWidgets",
                "menuBarBatteryPercent",
            ] {
                assert!(json.get(key).is_none(), "retired override {key}");
            }
        }
        Ok(())
    }

    #[test]
    fn settings_patch_keeps_the_dock_groups() -> Result<(), ConfigError> {
        let path = scratch("settings-patch-groups");
        let group = DockGroup {
            id: "muelle:group:1".into(),
            apps: vec!["a".into(), "b".into()],
        };
        save(
            &path,
            &Config {
                pinned: vec![group.id.clone()],
                groups: vec![group.clone()],
                ..Config::default()
            },
        )?;
        let patch = serde_json::Map::from_iter([
            ("iconSize".into(), 64.into()),
            ("groups".into(), serde_json::Value::Array(Vec::new())),
        ]);
        let saved = update_preferences(&path, patch)?;
        assert_eq!(saved.groups, [group]);
        assert_eq!(saved.icon_size, 64);
        Ok(())
    }

    #[test]
    fn a_busy_writer_keeps_the_last_complete_configuration() -> Result<(), ConfigError> {
        let path = scratch("write-contention");
        let original = Config::default();
        save(&path, &original)?;
        let _writer = lock_for_write(&path)?;
        let result = update(&path, |_| panic!("contending writer cannot edit"));
        assert!(
            matches!(result, Err(ConfigError::Io { source, .. }) if source.kind() == io::ErrorKind::WouldBlock)
        );
        assert_eq!(load(&path)?, Some(original));
        Ok(())
    }

    #[cfg(windows)]
    #[test]
    fn settings_save_survives_a_brief_windows_reader_blocking_replacement()
    -> Result<(), Box<dyn std::error::Error>> {
        use std::os::windows::fs::OpenOptionsExt;
        let path = scratch("windows-reader");
        let initial = Config {
            pinned: vec!["editor".into()],
            ..Config::default()
        };
        save(&path, &initial)?;
        // Model a reader/scanner that permits read/write but omits FILE_SHARE_DELETE.
        let reader = File::options().read(true).share_mode(3).open(&path)?;
        let release = thread::spawn(move || {
            thread::sleep(Duration::from_millis(30));
            drop(reader);
        });
        let saved = update_preferences(
            &path,
            serde_json::Map::from_iter([("iconSize".into(), 64.into())]),
        );
        assert!(release.join().is_ok());
        let saved = saved?;
        assert_eq!(saved.icon_size, 64);
        assert_eq!(saved.pinned, initial.pinned);
        assert_eq!(load(&path)?, Some(saved));
        Ok(())
    }

    #[cfg(windows)]
    #[test]
    fn persistent_replacement_failure_reports_the_cause_and_preserves_saved_preferences()
    -> Result<(), Box<dyn std::error::Error>> {
        use std::os::windows::fs::OpenOptionsExt;
        let path = scratch("persistent-reader");
        let initial = Config::default();
        save(&path, &initial)?;
        let reader = File::options().read(true).share_mode(3).open(&path)?;
        let patch = || serde_json::Map::from_iter([("weather".into(), true.into())]);
        let error = update_preferences(&path, patch())
            .err()
            .ok_or("replacement must fail while the reader holds the saved file")?;
        assert!(error.to_string().contains("(os error 5)"));
        assert_eq!(load(&path)?, Some(initial));
        drop(reader);
        assert!(update_preferences(&path, patch())?.weather);
        Ok(())
    }

    #[test]
    fn a_byte_order_mark_does_not_make_a_valid_file_unreadable() -> Result<(), ConfigError> {
        // Notepad on older Windows 10 and PowerShell 5.1's UTF8 encoding add one.
        let path = scratch("bom");
        save(&path, &Config::default())?;
        let text = fs::read_to_string(&path).map_err(|source| ConfigError::Io {
            path: path.clone(),
            source,
        })?;
        fs::write(&path, format!("\u{feff}{text}")).map_err(|source| ConfigError::Io {
            path: path.clone(),
            source,
        })?;
        assert_eq!(load(&path)?, Some(Config::default()));
        Ok(())
    }

    #[test]
    fn an_unreadable_file_is_set_aside_instead_of_blocking_every_save()
    -> Result<(), Box<dyn std::error::Error>> {
        // Issue #98: an empty or zero-filled file (as a power cut can leave)
        // made every later save fail, so no setting could ever change.
        for (name, broken) in [
            ("empty", Vec::new()),
            ("zeros", vec![0u8; 512]),
            ("garbage", b"{\"iconSize\": 4".to_vec()),
        ] {
            let path = scratch(&format!("unreadable-{name}"));
            fs::create_dir_all(path.parent().ok_or("parent")?)?;
            fs::write(&path, &broken)?;
            assert!(matches!(load(&path), Err(ConfigError::Parse { .. })));
            let saved = update_preferences(
                &path,
                serde_json::Map::from_iter([("iconSize".into(), 64.into())]),
            )?;
            assert_eq!(saved.icon_size, 64);
            assert_eq!(load(&path)?, Some(saved));
            // The unreadable copy is kept for repair, never deleted.
            assert_eq!(fs::read(path.with_extension("json.corrupt"))?, broken);
        }
        Ok(())
    }

    #[test]
    fn load_fills_missing_fields_and_preserves_legacy_visibility() {
        let path = scratch("partial");
        save(&path, &Config::default()).ok();
        fs::write(&path, "{}").ok();
        assert_eq!(
            load(&path).ok(),
            Some(Some(Config {
                smart_hide: false,
                ..Config::default()
            }))
        );
    }

    #[test]
    fn load_should_give_older_files_the_new_behavior_defaults() {
        let path = scratch("before-behavior");
        save(&path, &Config::default()).ok();
        fs::write(&path, r#"{"version":1,"iconSize":56}"#).ok();
        let config = load(&path).ok().flatten().unwrap_or_default();
        assert_eq!(config.icon_size, 56);
        assert!(config.show_indicators && config.show_recents && config.bounce_on_open);
        // Like new installs, older files get no updates or AI usage here.
        assert!(!config.check_updates);
        assert!(!config.auto_update);
        assert!(!config.ai_usage);
        assert!(config.weather);
        assert!(config.menu_bar_music);
        assert!(!config.accessory_battery);
        assert!(!config.show_minimized);
        assert!(config.jump_lists);
    }

    #[test]
    fn load_should_read_dock_groups() {
        let path = scratch("groups");
        save(&path, &Config::default()).ok();
        fs::write(
            &path,
            r#"{"pinned":["a","muelle:group:1"],"groups":[{"id":"muelle:group:1","apps":["b","c"]}]}"#,
        )
        .ok();
        let config = load(&path).ok().flatten().unwrap_or_default();
        assert_eq!(
            config.groups,
            [DockGroup {
                id: "muelle:group:1".into(),
                apps: vec!["b".into(), "c".into()],
            }]
        );
    }

    #[test]
    fn load_should_read_show_minimized() {
        let path = scratch("show-minimized");
        save(&path, &Config::default()).ok();
        fs::write(&path, r#"{"showMinimized":true}"#).ok();
        let config = load(&path).ok().flatten().unwrap_or_default();
        assert!(config.show_minimized);
    }

    #[test]
    fn load_should_keep_everything_but_weather_offline() {
        let path = scratch("weather-only-online");
        save(&path, &Config::default()).ok();
        fs::write(
            &path,
            r#"{"checkUpdates":true,"autoUpdate":true,"aiUsage":true,"weather":true}"#,
        )
        .ok();
        let config = load(&path).ok().flatten().unwrap_or_default();
        assert!(!config.check_updates && !config.auto_update && !config.ai_usage);
        assert!(config.weather);
        // Settings saves through `update_preferences`, which cannot turn them on.
        let patch = serde_json::json!({"checkUpdates": true, "aiUsage": true});
        let saved = update_preferences(&path, patch.as_object().cloned().unwrap_or_default());
        assert!(saved.is_ok_and(|config| !config.check_updates && !config.ai_usage));
    }

    #[test]
    fn load_should_read_the_behavior_settings() {
        let path = scratch("behavior");
        save(&path, &Config::default()).ok();
        fs::write(
            &path,
            r#"{"activeAppClick":"nothing","showRecents":false,"bounceOnOpen":false}"#,
        )
        .ok();
        let config = load(&path).ok().flatten().unwrap_or_default();
        assert!(!config.show_recents && !config.bounce_on_open);
    }

    #[test]
    fn supported_languages_round_trip_without_changing_other_settings()
    -> Result<(), serde_json::Error> {
        for (code, language) in [
            ("auto", Language::Auto),
            ("en", Language::En),
            ("es", Language::Es),
            ("fr", Language::Fr),
            ("zh", Language::Zh),
            ("hi", Language::Hi),
            ("ar", Language::Ar),
            ("bn", Language::Bn),
            ("pt", Language::Pt),
            ("ru", Language::Ru),
            ("ko", Language::Ko),
        ] {
            let value = serde_json::json!({"language": code, "iconSize": 56});
            let config: Config = serde_json::from_value(value)?;
            assert_eq!(config.language, language);
            assert_eq!(config.icon_size, 56);
            assert_eq!(serde_json::to_value(&config)?["language"], code);
        }
        Ok(())
    }

    #[test]
    fn load_should_read_french() {
        let path = scratch("french");
        save(&path, &Config::default()).ok();
        fs::write(&path, r#"{"language":"fr"}"#).ok();
        let config = load(&path).ok().flatten().unwrap_or_default();
        assert_eq!(config.language, Language::Fr);
    }

    #[test]
    fn load_should_read_an_unknown_language_as_auto() {
        let path = scratch("unknown-language");
        save(&path, &Config::default()).ok();
        fs::write(&path, r#"{"language":"de","iconSize":56}"#).ok();
        let config = load(&path).ok().flatten();
        assert_eq!(
            config.map(|config| (config.language, config.icon_size)),
            Some((Language::Auto, 56))
        );
    }

    #[test]
    fn load_should_read_the_shortcuts_folder() {
        let path = scratch("shortcuts-folder");
        save(&path, &Config::default()).ok();
        fs::write(&path, r#"{"shortcutsFolder":"D:\\Racc"}"#).ok();
        let config = load(&path).ok().flatten().unwrap_or_default();
        assert_eq!(config.shortcuts_folder.as_deref(), Some(r"D:\Racc"));
    }

    #[test]
    fn sanitized_should_forget_a_blank_shortcuts_folder() {
        let config = Config {
            shortcuts_folder: Some("  ".into()),
            ..Config::default()
        };
        assert_eq!(config.sanitized().shortcuts_folder, None);
    }

    #[test]
    fn the_menu_bar_accent_starts_off_as_a_soft_rainbow_sweep() -> Result<(), serde_json::Error> {
        let fresh = Config::default();
        assert!(!fresh.menu_bar_accent);
        assert_eq!(fresh.menu_bar_accent_color, MenuBarAccentColor::Rainbow);
        assert_eq!(
            fresh.menu_bar_accent_animation,
            MenuBarAccentAnimation::Sweep
        );
        assert_eq!(fresh.menu_bar_accent_speed, MenuBarAccentSpeed::Normal);
        assert_eq!(fresh.menu_bar_accent_brightness, 40);
        // Files from before the accent read as the same.
        let older: Config = serde_json::from_str(r#"{"menuBar":true}"#)?;
        assert!(!older.menu_bar_accent);
        assert_eq!(
            older.menu_bar_accent_animation,
            MenuBarAccentAnimation::Sweep
        );
        assert_eq!(older.menu_bar_accent_brightness, 40);
        let chosen: Config = serde_json::from_str(
            r#"{"menuBarAccent":true,"menuBarAccentColor":"blue","menuBarAccentAnimation":"aura","menuBarAccentSpeed":"slow","menuBarAccentBrightness":75}"#,
        )?;
        assert!(chosen.menu_bar_accent);
        assert_eq!(chosen.menu_bar_accent_color, MenuBarAccentColor::Blue);
        assert_eq!(
            chosen.menu_bar_accent_animation,
            MenuBarAccentAnimation::Aura
        );
        assert_eq!(chosen.menu_bar_accent_speed, MenuBarAccentSpeed::Slow);
        assert_eq!(chosen.menu_bar_accent_brightness, 75);
        Ok(())
    }

    #[test]
    fn the_dock_glass_starts_as_the_themes_own_with_no_effect() -> Result<(), serde_json::Error> {
        let fresh = Config::default();
        assert_eq!(fresh.dock_transparency, DOCK_TRANSPARENCY_THEME);
        assert_eq!(fresh.dock_effect, DockEffect::Off);
        assert_eq!(fresh.dock_effect_color, DockEffectColor::White);
        assert_eq!(fresh.dock_effect_strength, 60);
        // Files from before the effects read as the same.
        let older: Config = serde_json::from_str(r#"{"menuBar":true}"#)?;
        assert_eq!(older.dock_transparency, DOCK_TRANSPARENCY_THEME);
        assert_eq!(older.dock_effect, DockEffect::Off);
        assert_eq!(older.dock_effect_strength, 60);
        let chosen: Config = serde_json::from_str(
            r#"{"dockTransparency":80,"dockEffect":"ripples","dockEffectColor":"rainbow","dockEffectStrength":35}"#,
        )?;
        assert_eq!(chosen.dock_transparency, 80);
        assert_eq!(chosen.dock_effect, DockEffect::Ripples);
        assert_eq!(chosen.dock_effect_color, DockEffectColor::Rainbow);
        assert_eq!(chosen.dock_effect_strength, 35);
        Ok(())
    }

    #[test]
    fn the_dock_glass_sliders_stay_in_their_ranges() {
        for (saved, transparency, strength) in [
            (0, 0, DOCK_EFFECT_STRENGTH_RANGE.0),
            (9, 9, DOCK_EFFECT_STRENGTH_RANGE.0),
            (55, 55, 55),
            (101, DOCK_TRANSPARENCY_RANGE.1, DOCK_EFFECT_STRENGTH_RANGE.1),
            (255, DOCK_TRANSPARENCY_RANGE.1, DOCK_EFFECT_STRENGTH_RANGE.1),
        ] {
            let config = Config {
                dock_transparency: saved,
                dock_effect_strength: saved,
                ..Config::default()
            }
            .sanitized();
            assert_eq!(config.dock_transparency, transparency, "{saved}");
            assert_eq!(config.dock_effect_strength, strength, "{saved}");
        }
    }

    #[test]
    fn saving_the_dock_glass_keeps_its_choices() -> Result<(), ConfigError> {
        let path = scratch("dock-glass");
        let mut patch = serde_json::Map::new();
        patch.insert("dockEffect".into(), "aurora".into());
        patch.insert("dockEffectColor".into(), "purple".into());
        patch.insert("dockEffectStrength".into(), 5.into());
        patch.insert("dockTransparency".into(), 70.into());
        let saved = update_preferences(&path, patch)?;
        assert_eq!(saved.dock_effect, DockEffect::Aurora);
        assert_eq!(saved.dock_effect_color, DockEffectColor::Purple);
        assert_eq!(saved.dock_effect_strength, DOCK_EFFECT_STRENGTH_RANGE.0);
        assert_eq!(saved.dock_transparency, 70);
        assert_eq!(load(&path)?, Some(saved));
        if let Some(folder) = path.parent() {
            let _ = fs::remove_dir_all(folder);
        }
        Ok(())
    }

    #[test]
    fn the_menu_bar_accent_brightness_stays_in_its_range() {
        for (saved, kept) in [
            (0, MENU_BAR_ACCENT_BRIGHTNESS_RANGE.0),
            (9, MENU_BAR_ACCENT_BRIGHTNESS_RANGE.0),
            (55, 55),
            (101, MENU_BAR_ACCENT_BRIGHTNESS_RANGE.1),
            (255, MENU_BAR_ACCENT_BRIGHTNESS_RANGE.1),
        ] {
            let config = Config {
                menu_bar_accent_brightness: saved,
                ..Config::default()
            };
            assert_eq!(
                config.sanitized().menu_bar_accent_brightness,
                kept,
                "{saved}"
            );
        }
    }

    #[test]
    fn saving_the_menu_bar_accent_keeps_its_choices() -> Result<(), ConfigError> {
        let path = scratch("menu-bar-accent");
        let mut patch = serde_json::Map::new();
        patch.insert("menuBarAccent".into(), true.into());
        patch.insert("menuBarAccentColor".into(), "pink".into());
        patch.insert("menuBarAccentBrightness".into(), 250.into());
        let saved = update_preferences(&path, patch)?;
        assert!(saved.menu_bar_accent);
        assert_eq!(saved.menu_bar_accent_color, MenuBarAccentColor::Pink);
        assert_eq!(
            saved.menu_bar_accent_brightness,
            MENU_BAR_ACCENT_BRIGHTNESS_RANGE.1
        );
        assert_eq!(load(&path)?, Some(saved));
        if let Some(folder) = path.parent() {
            let _ = fs::remove_dir_all(folder);
        }
        Ok(())
    }

    #[test]
    fn the_menu_bar_stays_visible_unless_another_mode_is_chosen() -> Result<(), serde_json::Error> {
        let fresh = Config::default();
        assert!(!fresh.menu_bar_auto_hide && !fresh.menu_bar_smart_hide);
        let older: Config = serde_json::from_str(r#"{"menuBarAutoHide":true}"#)?;
        assert!(older.menu_bar_auto_hide && !older.menu_bar_smart_hide);
        let chosen: Config = serde_json::from_str(r#"{"menuBarSmartHide":true}"#)?;
        assert!(chosen.menu_bar_smart_hide);
        Ok(())
    }

    #[test]
    fn santa_is_enabled_by_default_without_replacing_saved_mascot_choices()
    -> Result<(), serde_json::Error> {
        assert_eq!(Config::default().mascot_character, MascotCharacter::Santa);
        assert!(Config::default().mascot);
        assert!(!Config::default().mascot_break_reminder);
        let saved: Config = serde_json::from_str(r#"{"mascot":false,"mascotCharacter":"crab"}"#)?;
        assert!(!saved.mascot);
        assert_eq!(saved.mascot_character, MascotCharacter::Crab);
        let santa: Config = serde_json::from_str(r#"{"mascotCharacter":"santa"}"#)?;
        assert_eq!(santa.mascot_character, MascotCharacter::Santa);
        let older: Config = serde_json::from_str("{}")?;
        assert_eq!(older.mascot_character, MascotCharacter::Santa);
        assert!(older.mascot_always_visible);
        let quiet: Config = serde_json::from_str(r#"{"mascotAlwaysVisible":false}"#)?;
        assert!(!quiet.mascot_always_visible);
        let cat: Config = serde_json::from_str(r#"{"mascotCharacter":"cat"}"#)?;
        assert_eq!(cat.mascot_character, MascotCharacter::Cat);
        let fox: Config = serde_json::from_str(r#"{"mascotCharacter":"fox"}"#)?;
        assert_eq!(fox.mascot_character, MascotCharacter::Fox);
        let capybara: Config = serde_json::from_str(r#"{"mascotCharacter":"capybara"}"#)?;
        assert_eq!(capybara.mascot_character, MascotCharacter::Capybara);
        let mochi: Config = serde_json::from_str(r#"{"mascotCharacter":"mochi"}"#)?;
        assert_eq!(mochi.mascot_character, MascotCharacter::Mochi);
        let girl: Config = serde_json::from_str(r#"{"mascotCharacter":"girl"}"#)?;
        assert_eq!(girl.mascot_character, MascotCharacter::Girl);
        // A mascot added by a newer version falls back to Santa.
        let newer: Config = serde_json::from_str(r#"{"mascotCharacter":"owl"}"#)?;
        assert_eq!(newer.mascot_character, MascotCharacter::Santa);
        assert_eq!(serde_json::to_value(MascotCharacter::Cat)?, "cat");
        Ok(())
    }

    #[test]
    fn live_notification_icons_are_on_unless_turned_off() -> Result<(), serde_json::Error> {
        assert!(Config::default().menu_bar_live_tray_icons);
        let older: Config = serde_json::from_str("{}")?;
        assert!(older.menu_bar_live_tray_icons);
        let chosen: Config = serde_json::from_str(r#"{"menuBarLiveTrayIcons":false}"#)?;
        assert!(!chosen.menu_bar_live_tray_icons);
        Ok(())
    }

    #[test]
    fn other_displays_bars_dim_only_when_chosen() -> Result<(), serde_json::Error> {
        assert!(!Config::default().menu_bar_dim_inactive);
        let older: Config = serde_json::from_str("{}")?;
        assert!(!older.menu_bar_dim_inactive);
        let chosen: Config = serde_json::from_str(r#"{"menuBarDimInactive":true}"#)?;
        assert!(chosen.menu_bar_dim_inactive);
        Ok(())
    }

    #[test]
    fn the_pinned_apps_divider_is_on_by_default_and_preserves_saved_choices()
    -> Result<(), serde_json::Error> {
        assert!(Config::default().separate_pinned);
        let older: Config = serde_json::from_str("{}")?;
        assert!(older.separate_pinned);
        let chosen: Config = serde_json::from_str(r#"{"separatePinned":true}"#)?;
        assert!(chosen.separate_pinned);
        let disabled: Config = serde_json::from_str(r#"{"separatePinned":false}"#)?;
        assert!(!disabled.separate_pinned);
        Ok(())
    }

    #[test]
    fn the_menu_bar_is_on_every_display_unless_turned_off() -> Result<(), serde_json::Error> {
        assert!(Config::default().menu_bar_all_displays);
        let older: Config = serde_json::from_str("{}")?;
        assert!(older.menu_bar_all_displays);
        let chosen: Config = serde_json::from_str(r#"{"menuBarAllDisplays":false}"#)?;
        assert!(!chosen.menu_bar_all_displays);
        Ok(())
    }

    #[test]
    fn the_system_monitor_is_off_unless_chosen() -> Result<(), serde_json::Error> {
        assert!(!Config::default().menu_bar_system_monitor);
        let older: Config = serde_json::from_str("{}")?;
        assert!(!older.menu_bar_system_monitor);
        let chosen: Config = serde_json::from_str(r#"{"menuBarSystemMonitor":true}"#)?;
        assert!(chosen.menu_bar_system_monitor);
        Ok(())
    }

    #[test]
    fn the_clock_opens_notifications_and_the_bell_is_off_unless_chosen()
    -> Result<(), serde_json::Error> {
        let older: Config = serde_json::from_str(r#"{"iconSize":56}"#)?;
        assert!(!older.menu_bar_notifications);
        assert_eq!(older.menu_bar_clock_target, None);
        let chosen: Config = serde_json::from_str(
            r#"{"menuBarNotifications":true,"menuBarClockTarget":"C:\\Apps\\Calendar.lnk"}"#,
        )?;
        assert!(chosen.menu_bar_notifications);
        assert_eq!(
            chosen.menu_bar_clock_target.as_deref(),
            Some(r"C:\Apps\Calendar.lnk")
        );
        assert_eq!(
            serde_json::from_str::<Config>(&serde_json::to_string(&chosen)?)?,
            chosen
        );
        Ok(())
    }

    #[test]
    fn sanitized_should_forget_a_blank_clock_target() {
        let config = Config {
            menu_bar_clock_target: Some(" \t".into()),
            ..Config::default()
        };
        assert_eq!(config.sanitized().menu_bar_clock_target, None);
        let uri = Config {
            menu_bar_clock_target: Some(" outlookcal: ".into()),
            ..Config::default()
        };
        assert_eq!(
            uri.sanitized().menu_bar_clock_target.as_deref(),
            Some("outlookcal:")
        );
    }

    #[test]
    fn load_should_fail_on_invalid_json() {
        let path = scratch("invalid");
        save(&path, &Config::default()).ok();
        fs::write(&path, "esto no es json").ok();
        assert!(matches!(load(&path), Err(ConfigError::Parse { .. })));
    }

    #[test]
    fn dock_geometry_preferences_preserve_defaults_and_accept_small_icons()
    -> Result<(), serde_json::Error> {
        let old: Config = serde_json::from_str("{}")?;
        assert_eq!((old.dock_edge_gap, old.dock_window_gap), (8, 8));
        assert!(old.dock_monitor.is_none());
        let config: Config = serde_json::from_str(
            r#"{"iconSize":24,"dockEdgeGap":999,"dockWindowGap":999,"dockMonitor":"device-b"}"#,
        )?;
        let config = config.sanitized();
        assert_eq!(config.icon_size, 24);
        assert_eq!((config.dock_edge_gap, config.dock_window_gap), (32, 32));
        let touching: Config = serde_json::from_str(r#"{"dockWindowGap":0}"#)?;
        assert_eq!(touching.sanitized().dock_window_gap, 0);
        let saved: Config = serde_json::from_str(&serde_json::to_string(&config)?)?;
        assert_eq!(saved.dock_monitor.as_deref(), Some("device-b"));
        assert_eq!((saved.icon_size, saved.dock_edge_gap), (24, 32));
        let empty = Config {
            dock_monitor: Some(" \n".into()),
            ..Config::default()
        }
        .sanitized();
        assert!(empty.dock_monitor.is_none());
        Ok(())
    }

    #[test]
    fn sanitized_should_clamp_icon_size() {
        let config = Config {
            icon_size: 500,
            ..Config::default()
        };
        assert_eq!(config.sanitized().icon_size, ICON_SIZE_RANGE.1);
    }

    #[test]
    fn sanitized_should_never_magnify_below_the_icon_size() {
        let config = Config {
            icon_size: 80,
            magnified_size: 40,
            ..Config::default()
        };
        assert_eq!(config.sanitized().magnified_size, 80);
    }

    #[test]
    fn max_scale_should_be_one_when_magnification_is_off() {
        let config = Config {
            magnification: false,
            ..Config::default()
        };
        assert_eq!(config.max_scale(), 1.0);
    }

    #[test]
    fn genie_should_be_on_by_default() {
        assert!(Config::default().genie);
        assert_eq!(Config::default().genie_speed, GenieSpeed::Fast);
    }

    #[test]
    fn the_dock_stays_at_the_bottom_unless_moved() {
        for json in [r#"{}"#, r#"{"dockPosition":"top"}"#] {
            let config: Config = serde_json::from_str(json).unwrap_or_default();
            assert_eq!(config.dock_position, DockPosition::Bottom);
        }
        let left: Config = serde_json::from_str(r#"{"dockPosition":"left"}"#).unwrap_or_default();
        assert_eq!(left.dock_position, DockPosition::Left);
    }

    #[test]
    fn the_appearance_follows_windows_unless_chosen() {
        // Files from before the setting, and themes from newer versions.
        for json in [r#"{}"#, r#"{"appearance":"sepia"}"#] {
            let config: Config = serde_json::from_str(json).unwrap_or_default();
            assert_eq!(config.appearance, Appearance::Auto);
        }
        let frosted: Config =
            serde_json::from_str(r#"{"appearance":"frosted"}"#).unwrap_or_default();
        assert_eq!(frosted.appearance, Appearance::Frosted);
    }

    #[test]
    fn the_menu_bar_shares_the_dock_theme_unless_given_its_own() -> Result<(), serde_json::Error> {
        // Files from before the setting, and an explicit "same as the dock".
        for json in [
            r#"{"appearance":"aurora"}"#,
            r#"{"menuBarAppearance":null}"#,
        ] {
            let config: Config = serde_json::from_str(json)?;
            assert_eq!(config.menu_bar_appearance, None);
        }
        let own: Config =
            serde_json::from_str(r#"{"appearance":"aurora","menuBarAppearance":"dark"}"#)?;
        assert_eq!(
            (own.appearance, own.menu_bar_appearance),
            (Appearance::LiquidGlass, Some(Appearance::Dark))
        );
        assert_eq!(
            serde_json::from_str::<Config>(&serde_json::to_string(&own)?)?,
            own
        );
        // A theme from a newer version reads as automatic, as for the dock.
        let newer: Config = serde_json::from_str(r#"{"menuBarAppearance":"sepia"}"#)?;
        assert_eq!(newer.menu_bar_appearance, Some(Appearance::Auto));
        Ok(())
    }

    #[test]
    fn aurora_migrates_to_liquid_glass_for_both_surfaces() -> Result<(), serde_json::Error> {
        let old: Config = serde_json::from_str(
            r#"{"appearance":"aurora","menuBarAppearance":"aurora","iconSize":64}"#,
        )?;
        assert_eq!(old.appearance, Appearance::LiquidGlass);
        assert_eq!(old.menu_bar_appearance, Some(Appearance::LiquidGlass));
        assert_eq!(old.icon_size, 64);
        let saved = serde_json::to_value(&old)?;
        assert_eq!(saved["appearance"], "liquidGlass");
        assert_eq!(saved["menuBarAppearance"], "liquidGlass");
        assert_eq!(serde_json::from_value::<Config>(saved)?, old);
        Ok(())
    }

    #[test]
    fn dock_clock_is_off_and_cards_keep_their_dragged_order() {
        use DockWidget::{Clock, Weather};
        let read = |json: &str| serde_json::from_str::<Config>(json).unwrap_or_default();
        assert!(!Config::default().dock_clock);
        assert_eq!(read("{}").dock_widgets(), [Weather]);
        assert_eq!(
            read(r#"{"dockClock":true}"#).dock_widgets(),
            [Clock, Weather]
        );
        let dragged = r#"{"dockClock":true,"dockWidgetOrder":["weather","clock"]}"#;
        assert_eq!(read(dragged).dock_widgets(), [Weather, Clock]);
        // Unknown, repeated and missing cards.
        let odd = r#"{"dockClock":true,"dockWidgetOrder":["radar","weather","weather"]}"#;
        assert_eq!(read(odd).dock_widgets(), [Clock, Weather]);
        let hidden = r#"{"weather":false,"dockClock":true,"dockWidgetOrder":["weather","clock"]}"#;
        assert_eq!(read(hidden).dock_widgets(), [Clock]);
    }

    #[test]
    fn the_camera_card_is_off_and_goes_after_the_others_when_turned_on() {
        use DockWidget::{Camera, Clock, Weather};
        let read = |json: &str| serde_json::from_str::<Config>(json).unwrap_or_default();
        let fresh = Config::default();
        assert!(!fresh.dock_camera && !fresh.camera_ready());
        assert_eq!(fresh.camera_refresh_seconds, CAMERA_REFRESH_DEFAULT);
        assert_eq!(fresh.camera_window, None);
        assert!(!fresh.camera_window_on_top);
        assert_eq!(
            read(r#"{"dockCamera":true}"#).dock_widgets(),
            [Weather, Camera]
        );
        // A file saved before the camera existed lists two cards.
        let older = r#"{"dockCamera":true,"dockClock":true,"dockWidgetOrder":["weather","clock"]}"#;
        assert_eq!(read(older).dock_widgets(), [Weather, Clock, Camera]);
        let dragged = r#"{"dockCamera":true,"dockWidgetOrder":["camera","weather","clock"]}"#;
        assert_eq!(read(dragged).dock_widgets(), [Camera, Weather]);
    }

    #[test]
    fn camera_settings_keep_only_what_can_be_sent_safely() -> Result<(), serde_json::Error> {
        let fingerprint = "0f".repeat(32);
        let saved: Config = serde_json::from_str(&format!(
            r#"{{"dockCamera":true,"cameraConsole":"https://192.168.1.1/","cameraCertificate":"{fingerprint}","cameraId":"65b2c1f0a1b2c3d4e5f60718","cameraName":" Front door ","cameraRefreshSeconds":45,"cameraWindow":{{"x":10,"y":20,"width":640,"height":400}},"cameraWindowOnTop":true}}"#
        ))?;
        let kept = saved.sanitized();
        assert_eq!(kept.camera_console.as_deref(), Some("192.168.1.1"));
        assert_eq!(
            kept.camera_certificate.as_deref(),
            Some(fingerprint.as_str())
        );
        assert_eq!(kept.camera_id.as_deref(), Some("65b2c1f0a1b2c3d4e5f60718"));
        assert_eq!(kept.camera_name.as_deref(), Some("Front door"));
        assert_eq!(kept.camera_refresh_seconds, 45);
        assert_eq!(
            kept.camera_window,
            Some(CameraWindow {
                x: 10,
                y: 20,
                width: 640,
                height: 400
            })
        );
        assert!(kept.camera_window_on_top && kept.camera_ready());
        let odd: Config = serde_json::from_str(
            r#"{"cameraConsole":"http://192.168.1.1","cameraCertificate":"nope","cameraId":"../x","cameraName":"  ","cameraRefreshSeconds":1,"cameraWindow":{"x":0,"y":0,"width":1,"height":1}}"#,
        )?;
        let dropped = odd.sanitized();
        assert_eq!(dropped.camera_console, None);
        assert_eq!(dropped.camera_certificate, None);
        assert_eq!(dropped.camera_id, None);
        assert_eq!(dropped.camera_name, None);
        assert_eq!(dropped.camera_refresh_seconds, CAMERA_REFRESH_RANGE.0);
        assert_eq!(dropped.camera_window, None);
        assert!(!dropped.camera_ready());
        let slow = Config {
            camera_refresh_seconds: u16::MAX,
            ..Config::default()
        };
        assert_eq!(
            slow.sanitized().camera_refresh_seconds,
            CAMERA_REFRESH_RANGE.1
        );
        Ok(())
    }

    #[test]
    fn through_ui_com_the_camera_needs_only_the_console_id_and_a_camera()
    -> Result<(), serde_json::Error> {
        let host = "900A6F00301100000000074A6BA90000000007A3387E0000000063EC9853:123456789";
        let saved: Config = serde_json::from_str(&format!(
            r#"{{"dockCamera":true,"cameraRoute":"cloud","cameraHost":"{host}","cameraHostName":" Home ","cameraId":"65b2c1f0a1b2c3d4e5f60718"}}"#
        ))?;
        let kept = saved.sanitized();
        assert_eq!(kept.camera_route, CameraRoute::Cloud);
        assert_eq!(kept.camera_host.as_deref(), Some(host));
        assert_eq!(kept.camera_host_name.as_deref(), Some("Home"));
        // No address or certificate: ui.com answers with a public one.
        assert!(kept.camera_ready());
        // The same file on the local route still needs the console.
        assert!(
            !Config {
                camera_route: CameraRoute::Local,
                ..kept.clone()
            }
            .camera_ready()
        );
        let odd: Config = serde_json::from_str(
            r#"{"cameraRoute":"cloud","cameraHost":"../v1/hosts","cameraHostName":"  ","cameraId":"door"}"#,
        )?;
        let dropped = odd.sanitized();
        assert_eq!(dropped.camera_host, None);
        assert_eq!(dropped.camera_host_name, None);
        assert!(!dropped.camera_ready());
        // Files saved before the route existed stay on the local network.
        assert_eq!(Config::default().camera_route, CameraRoute::Local);
        Ok(())
    }

    #[test]
    fn window_previews_default_to_multiple_windows_and_keep_saved_choices() {
        let read = |json: &str| serde_json::from_str::<Config>(json).unwrap_or_default();
        assert_eq!(read("{}").window_previews, WindowPreviews::Multiple);
        assert_eq!(
            read(r#"{"windowPreviews":"later"}"#).window_previews,
            WindowPreviews::Always
        );
        assert_eq!(
            read(r#"{"windowPreviews":"multiple"}"#).window_previews,
            WindowPreviews::Multiple
        );
        assert_eq!(
            read(r#"{"windowPreviews":"never"}"#).window_previews,
            WindowPreviews::Never
        );
        let saved = serde_json::to_value(Config::default()).unwrap_or_default();
        assert_eq!(saved["windowPreviews"], "multiple");
    }

    #[test]
    fn click_shows_windows_defaults_on_and_keeps_the_macos_choice() {
        let read = |json: &str| serde_json::from_str::<Config>(json).unwrap_or_default();
        assert!(read("{}").click_shows_windows);
        assert!(!read(r#"{"clickShowsWindows":false}"#).click_shows_windows);
        let saved = serde_json::to_value(Config::default()).unwrap_or_default();
        assert_eq!(saved["clickShowsWindows"], true);
    }

    #[test]
    fn genie_speed_defaults_to_fast_and_preserves_saved_choices() {
        let missing: Config = serde_json::from_str(r#"{}"#).unwrap_or_default();
        assert_eq!(missing.genie_speed, GenieSpeed::Fast);

        let unknown: Config = serde_json::from_str(r#"{"genieSpeed":"warp"}"#).unwrap_or_default();
        assert_eq!(unknown.genie_speed, GenieSpeed::Fast);

        let normal: Config = serde_json::from_str(r#"{"genieSpeed":"normal"}"#).unwrap_or_default();
        assert_eq!(normal.genie_speed, GenieSpeed::Normal);

        let fast: Config = serde_json::from_str(r#"{"genieSpeed":"fast"}"#).unwrap_or_default();
        assert_eq!(fast.genie_speed, GenieSpeed::Fast);

        let faster: Config = serde_json::from_str(r#"{"genieSpeed":"faster"}"#).unwrap_or_default();
        assert_eq!(faster.genie_speed, GenieSpeed::Faster);
        assert!(GenieSpeed::Faster.seconds() < GenieSpeed::Fast.seconds());
        assert!(GenieSpeed::Fast.seconds() < GenieSpeed::Normal.seconds());
    }

    #[test]
    fn load_should_read_files_written_before_camel_case_keys() {
        let path = scratch("legacy-keys");
        save(&path, &Config::default()).ok();
        fs::write(&path, r#"{"version":1,"pinned":["a"],"auto_hide":true}"#).ok();
        let loaded = load(&path).ok().flatten();
        assert_eq!(loaded.map(|config| config.auto_hide), Some(true));
    }
}

#[cfg(test)]
mod dock_apps_tests {
    use super::*;
    #[test]
    fn display_scope_preserves_older_defaults_and_round_trips_without_changing_other_choices()
    -> Result<(), serde_json::Error> {
        let old: Config = serde_json::from_str(
            r#"{"dockAllDisplays":true,"showOtherWorkspaces":true,"pinned":["editor"]}"#,
        )?;
        assert_eq!(old.dock_apps, DockApps::All);
        let selected = Config {
            dock_apps: DockApps::Display,
            ..old
        };
        assert_eq!(
            serde_json::from_str::<Config>(&serde_json::to_string(&selected)?)?,
            selected
        );
        assert!(selected.dock_all_displays && selected.show_other_workspaces);
        assert_eq!(selected.pinned, ["editor"]);
        assert_eq!(
            serde_json::from_str::<Config>(r#"{"dockApps":"future-mode"}"#)?.dock_apps,
            DockApps::All
        );
        Ok(())
    }
}
