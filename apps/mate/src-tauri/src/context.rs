//! What a companion may talk about (`Context` in `apps/mate/src/desktop.ts`):
//! the kind of app in front, from its program's file name only; the weather
//! as the Dock last fetched it (the companions never go online); and the
//! battery. Pure but for reading the Dock's weather file, so it is tested
//! without Windows.

use std::{
    fs::File,
    io::Read,
    path::PathBuf,
    time::{Duration, Instant, SystemTime},
};

use serde::{Deserialize, Serialize};

/// The Dock's weather snapshot, beside the configuration file (written by
/// `apps/dock/src/app/weather/snapshot.rs`).
pub const WEATHER_FILE: &str = "weather-now.json";
/// Weather older than this is not talked about.
const WEATHER_MAX_AGE_SECONDS: i64 = 3 * 60 * 60;
/// A snapshot from a clock this far ahead is not believed.
const WEATHER_AHEAD_SECONDS: i64 = 10 * 60;
/// The weather file is looked at no more often than this.
const WEATHER_CHECK: Duration = Duration::from_secs(60);
/// A larger weather file is not the Dock's.
const WEATHER_MAX_BYTES: u64 = 4096;
/// Temperatures beyond these (either unit) are not believed.
const COLDEST: f64 = -150.0;
const HOTTEST: f64 = 150.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AppKind {
    Code,
    Terminal,
    Browser,
    Writing,
    Spreadsheet,
    Slides,
    Email,
    Chat,
    Meeting,
    Music,
    Video,
    Design,
    Game,
    Files,
    Notes,
}

/// Programs by file name (lowercase). `explorer.exe` is in `app_kind`.
const APPS: &[(&str, AppKind)] = &[
    ("code.exe", AppKind::Code),
    ("code - insiders.exe", AppKind::Code),
    ("cursor.exe", AppKind::Code),
    ("windsurf.exe", AppKind::Code),
    ("devenv.exe", AppKind::Code),
    ("idea64.exe", AppKind::Code),
    ("pycharm64.exe", AppKind::Code),
    ("webstorm64.exe", AppKind::Code),
    ("rider64.exe", AppKind::Code),
    ("clion64.exe", AppKind::Code),
    ("goland64.exe", AppKind::Code),
    ("phpstorm64.exe", AppKind::Code),
    ("rustrover64.exe", AppKind::Code),
    ("studio64.exe", AppKind::Code),
    ("sublime_text.exe", AppKind::Code),
    ("notepad++.exe", AppKind::Code),
    ("zed.exe", AppKind::Code),
    ("windowsterminal.exe", AppKind::Terminal),
    ("wt.exe", AppKind::Terminal),
    ("cmd.exe", AppKind::Terminal),
    ("powershell.exe", AppKind::Terminal),
    ("pwsh.exe", AppKind::Terminal),
    ("conhost.exe", AppKind::Terminal),
    ("alacritty.exe", AppKind::Terminal),
    ("wezterm-gui.exe", AppKind::Terminal),
    ("mintty.exe", AppKind::Terminal),
    ("conemu64.exe", AppKind::Terminal),
    ("chrome.exe", AppKind::Browser),
    ("msedge.exe", AppKind::Browser),
    ("firefox.exe", AppKind::Browser),
    ("brave.exe", AppKind::Browser),
    ("opera.exe", AppKind::Browser),
    ("vivaldi.exe", AppKind::Browser),
    ("arc.exe", AppKind::Browser),
    ("zen.exe", AppKind::Browser),
    ("librewolf.exe", AppKind::Browser),
    ("winword.exe", AppKind::Writing),
    ("wordpad.exe", AppKind::Writing),
    ("scrivener.exe", AppKind::Writing),
    ("excel.exe", AppKind::Spreadsheet),
    ("scalc.exe", AppKind::Spreadsheet),
    ("powerpnt.exe", AppKind::Slides),
    ("simpress.exe", AppKind::Slides),
    ("outlook.exe", AppKind::Email),
    ("olk.exe", AppKind::Email),
    ("thunderbird.exe", AppKind::Email),
    ("hxoutlook.exe", AppKind::Email),
    ("mailbird.exe", AppKind::Email),
    ("slack.exe", AppKind::Chat),
    ("discord.exe", AppKind::Chat),
    ("telegram.exe", AppKind::Chat),
    ("whatsapp.exe", AppKind::Chat),
    ("signal.exe", AppKind::Chat),
    ("element.exe", AppKind::Chat),
    ("teams.exe", AppKind::Meeting),
    ("ms-teams.exe", AppKind::Meeting),
    ("zoom.exe", AppKind::Meeting),
    ("webex.exe", AppKind::Meeting),
    ("ciscowebexstart.exe", AppKind::Meeting),
    ("skype.exe", AppKind::Meeting),
    ("spotify.exe", AppKind::Music),
    ("itunes.exe", AppKind::Music),
    ("musicbee.exe", AppKind::Music),
    ("foobar2000.exe", AppKind::Music),
    ("aimp.exe", AppKind::Music),
    ("tidal.exe", AppKind::Music),
    ("vlc.exe", AppKind::Video),
    ("mpc-hc.exe", AppKind::Video),
    ("mpc-hc64.exe", AppKind::Video),
    ("mpc-be.exe", AppKind::Video),
    ("mpc-be64.exe", AppKind::Video),
    ("potplayermini.exe", AppKind::Video),
    ("potplayermini64.exe", AppKind::Video),
    ("mpv.exe", AppKind::Video),
    ("wmplayer.exe", AppKind::Video),
    ("photoshop.exe", AppKind::Design),
    ("illustrator.exe", AppKind::Design),
    ("afterfx.exe", AppKind::Design),
    ("adobe premiere pro.exe", AppKind::Design),
    ("figma.exe", AppKind::Design),
    ("blender.exe", AppKind::Design),
    ("krita.exe", AppKind::Design),
    ("inkscape.exe", AppKind::Design),
    ("gimp.exe", AppKind::Design),
    ("gimp-2.10.exe", AppKind::Design),
    ("mspaint.exe", AppKind::Design),
    ("paintdotnet.exe", AppKind::Design),
    ("steam.exe", AppKind::Game),
    ("epicgameslauncher.exe", AppKind::Game),
    ("battle.net.exe", AppKind::Game),
    ("notepad.exe", AppKind::Notes),
    ("onenote.exe", AppKind::Notes),
    ("obsidian.exe", AppKind::Notes),
    ("notion.exe", AppKind::Notes),
    ("joplin.exe", AppKind::Notes),
    ("logseq.exe", AppKind::Notes),
];

/// The file name at the end of a program's path.
pub fn file_name(path: &str) -> &str {
    path.rsplit(['\\', '/']).next().unwrap_or(path)
}

/// The kind of app a program is, from its file name (any case);
/// `files_window` says whether the window in front is a File Explorer
/// window (`CabinetWClass`), the only Explorer window that counts.
pub fn app_kind(file_name: &str, files_window: bool) -> Option<AppKind> {
    let name = file_name.to_ascii_lowercase();
    if name == "explorer.exe" {
        return files_window.then_some(AppKind::Files);
    }
    if name.starts_with("affinity") && name.ends_with(".exe") {
        return Some(AppKind::Design);
    }
    APPS.iter()
        .find(|(program, _)| *program == name)
        .map(|&(_, kind)| kind)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Unit {
    C,
    F,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Condition {
    Clear,
    Partly,
    Cloudy,
    Fog,
    Drizzle,
    Rain,
    Snow,
    Storm,
}

/// The weather as the companions get it.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Weather {
    pub temperature: f64,
    pub unit: Unit,
    pub condition: Condition,
    pub day: bool,
    pub high: Option<f64>,
    pub low: Option<f64>,
}

/// `weather-now.json` as the Dock writes it.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct Snapshot {
    /// Unix seconds.
    fetched: i64,
    temperature: f64,
    unit: Unit,
    condition: Condition,
    day: bool,
    high: Option<f64>,
    low: Option<f64>,
}

fn believable(temperature: f64) -> bool {
    temperature.is_finite() && (COLDEST..=HOTTEST).contains(&temperature)
}

impl Snapshot {
    /// The snapshot in a file's text; `None` when it is not one.
    pub fn parse(text: &str) -> Option<Self> {
        let snapshot: Self = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
        believable(snapshot.temperature).then_some(Self {
            high: snapshot.high.filter(|t| believable(*t)),
            low: snapshot.low.filter(|t| believable(*t)),
            ..snapshot
        })
    }

    /// The weather to talk about at `now` (Unix seconds): none once it is
    /// over 3 hours old.
    pub fn weather_at(&self, now: i64) -> Option<Weather> {
        let age = now.saturating_sub(self.fetched);
        (-WEATHER_AHEAD_SECONDS..=WEATHER_MAX_AGE_SECONDS)
            .contains(&age)
            .then_some(Weather {
                temperature: self.temperature,
                unit: self.unit,
                condition: self.condition,
                day: self.day,
                high: self.high,
                low: self.low,
            })
    }
}

/// The Dock's weather file, read again only when it changed, and looked at
/// no more than once a minute.
#[derive(Debug)]
pub struct WeatherFile {
    path: PathBuf,
    checked: Option<Instant>,
    modified: Option<SystemTime>,
    snapshot: Option<Snapshot>,
}

impl WeatherFile {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            checked: None,
            modified: None,
            snapshot: None,
        }
    }

    /// The weather to talk about now (`unix`: Unix seconds).
    pub fn weather(&mut self, now: Instant, unix: i64) -> Option<Weather> {
        if self
            .checked
            .is_none_or(|at| now.saturating_duration_since(at) >= WEATHER_CHECK)
        {
            self.checked = Some(now);
            let modified = self
                .path
                .metadata()
                .and_then(|metadata| metadata.modified())
                .ok();
            if modified != self.modified {
                self.modified = modified;
                self.snapshot = modified.and_then(|_| self.read());
            }
        }
        self.snapshot?.weather_at(unix)
    }

    fn read(&self) -> Option<Snapshot> {
        let mut text = String::new();
        File::open(&self.path)
            .ok()?
            .take(WEATHER_MAX_BYTES + 1)
            .read_to_string(&mut text)
            .ok()?;
        if text.len() as u64 > WEATHER_MAX_BYTES {
            return None;
        }
        Snapshot::parse(&text)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Battery {
    pub percent: u8,
    /// On mains power, or charging.
    pub charging: bool,
}

/// The battery from `GetSystemPowerStatus`: `None` without one (flag 128),
/// or when Windows cannot tell (flag or percentage 255).
pub fn battery(flag: u8, percent: u8, ac_line: u8) -> Option<Battery> {
    const CHARGING: u8 = 8;
    const NO_BATTERY: u8 = 128;
    const UNKNOWN: u8 = 255;
    if flag == UNKNOWN || flag & NO_BATTERY != 0 || percent == UNKNOWN {
        return None;
    }
    Some(Battery {
        percent: percent.min(100),
        charging: ac_line == 1 || flag & CHARGING != 0,
    })
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Context {
    pub app: Option<AppKind>,
    pub weather: Option<Weather>,
    pub battery: Option<Battery>,
}

#[cfg(test)]
mod tests {
    use std::{env, fs, process};

    use serde_json::json;

    use super::*;

    #[test]
    fn programs_are_known_by_their_file_name_in_any_case() {
        assert_eq!(
            app_kind(
                file_name(r"C:\Program Files\Microsoft VS Code\Code.exe"),
                false
            ),
            Some(AppKind::Code)
        );
        assert_eq!(app_kind("Code - Insiders.exe", false), Some(AppKind::Code));
        assert_eq!(
            app_kind("WindowsTerminal.exe", false),
            Some(AppKind::Terminal)
        );
        assert_eq!(app_kind("chrome.exe", false), Some(AppKind::Browser));
        assert_eq!(app_kind("WINWORD.EXE", false), Some(AppKind::Writing));
        assert_eq!(app_kind("EXCEL.EXE", false), Some(AppKind::Spreadsheet));
        assert_eq!(app_kind("POWERPNT.EXE", false), Some(AppKind::Slides));
        assert_eq!(app_kind("olk.exe", false), Some(AppKind::Email));
        assert_eq!(app_kind("Discord.exe", false), Some(AppKind::Chat));
        assert_eq!(app_kind("ms-teams.exe", false), Some(AppKind::Meeting));
        assert_eq!(app_kind("Spotify.exe", false), Some(AppKind::Music));
        assert_eq!(app_kind("vlc.exe", false), Some(AppKind::Video));
        assert_eq!(app_kind("Photoshop.exe", false), Some(AppKind::Design));
        assert_eq!(
            app_kind("Affinity Photo 2.exe", false),
            Some(AppKind::Design)
        );
        assert_eq!(app_kind("steam.exe", false), Some(AppKind::Game));
        assert_eq!(app_kind("Obsidian.exe", false), Some(AppKind::Notes));
        assert_eq!(app_kind("notepad.exe", false), Some(AppKind::Notes));
        assert_eq!(app_kind("Notepad++.exe", false), Some(AppKind::Code));
        assert_eq!(app_kind("unknown.exe", false), None);
        assert_eq!(app_kind("", false), None);
        assert_eq!(file_name("explorer.exe"), "explorer.exe");
        assert_eq!(file_name("C:/x/y/zed.exe"), "zed.exe");
    }

    #[test]
    fn explorer_is_files_only_in_a_folder_window() {
        assert_eq!(app_kind("explorer.exe", true), Some(AppKind::Files));
        assert_eq!(app_kind("EXPLORER.EXE", true), Some(AppKind::Files));
        // The desktop, the taskbar and the Start menu are Explorer too.
        assert_eq!(app_kind("explorer.exe", false), None);
        assert_eq!(app_kind("chrome.exe", true), Some(AppKind::Browser));
    }

    #[test]
    fn every_program_is_listed_once_in_lowercase() {
        for (index, (program, _)) in APPS.iter().enumerate() {
            assert_eq!(*program, program.to_ascii_lowercase());
            assert!(program.ends_with(".exe"), "{program}");
            assert!(
                APPS[index + 1..].iter().all(|(other, _)| other != program),
                "{program} twice"
            );
        }
    }

    #[test]
    fn app_kinds_reach_the_window_as_desktop_ts_names_them() {
        let names: Vec<String> = [
            AppKind::Code,
            AppKind::Terminal,
            AppKind::Browser,
            AppKind::Writing,
            AppKind::Spreadsheet,
            AppKind::Slides,
            AppKind::Email,
            AppKind::Chat,
            AppKind::Meeting,
            AppKind::Music,
            AppKind::Video,
            AppKind::Design,
            AppKind::Game,
            AppKind::Files,
            AppKind::Notes,
        ]
        .iter()
        .map(|kind| {
            serde_json::to_value(kind)
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect();
        assert_eq!(
            names,
            [
                "code",
                "terminal",
                "browser",
                "writing",
                "spreadsheet",
                "slides",
                "email",
                "chat",
                "meeting",
                "music",
                "video",
                "design",
                "game",
                "files",
                "notes"
            ]
        );
    }

    const SNAPSHOT: &str = r#"{"fetched":1765900000,"temperature":21,"unit":"C","condition":"partly","day":true,"high":24,"low":15}"#;

    #[test]
    fn the_docks_snapshot_becomes_the_weather_for_three_hours() {
        let snapshot = Snapshot::parse(SNAPSHOT).unwrap();
        let weather = snapshot.weather_at(1_765_900_000 + 600).unwrap();
        assert_eq!(
            serde_json::to_value(weather).unwrap(),
            json!({
                "temperature": 21.0, "unit": "C", "condition": "partly",
                "day": true, "high": 24.0, "low": 15.0
            })
        );
        assert!(snapshot.weather_at(1_765_900_000 + 3 * 3600).is_some());
        assert_eq!(snapshot.weather_at(1_765_900_000 + 3 * 3600 + 1), None);
        assert!(
            snapshot.weather_at(1_765_900_000 - 60).is_some(),
            "clocks differ a little"
        );
        assert_eq!(snapshot.weather_at(1_765_900_000 - 3600), None);
        // A byte order mark, unknown highs and lows, Fahrenheit.
        let night = Snapshot::parse(
            "\u{feff}{\"fetched\":1,\"temperature\":-4,\"unit\":\"F\",\"condition\":\"snow\",\"day\":false,\"high\":null,\"low\":null}",
        )
        .unwrap()
        .weather_at(2)
        .unwrap();
        assert_eq!(
            (night.unit, night.condition, night.day),
            (Unit::F, Condition::Snow, false)
        );
        assert_eq!((night.high, night.low), (None, None));
    }

    #[test]
    fn a_broken_snapshot_is_no_weather() {
        for text in [
            "",
            "{}",
            "null",
            "not json",
            r#"{"fetched":1,"temperature":21,"unit":"K","condition":"clear","day":true,"high":null,"low":null}"#,
            r#"{"fetched":1,"temperature":21,"unit":"C","condition":"hail","day":true,"high":null,"low":null}"#,
            r#"{"fetched":1,"temperature":"21","unit":"C","condition":"clear","day":true,"high":null,"low":null}"#,
            r#"{"fetched":1,"temperature":900,"unit":"C","condition":"clear","day":true,"high":null,"low":null}"#,
            r#"{"temperature":21,"unit":"C","condition":"clear","day":true,"high":null,"low":null}"#,
        ] {
            assert_eq!(Snapshot::parse(text), None, "{text}");
        }
        // An unbelievable high or low is left out, not the whole weather.
        let odd = Snapshot::parse(
            r#"{"fetched":1,"temperature":21,"unit":"C","condition":"clear","day":true,"high":999,"low":10}"#,
        )
        .unwrap();
        assert_eq!((odd.high, odd.low), (None, Some(10.0)));
    }

    #[test]
    fn the_weather_file_is_read_when_it_changes_and_at_most_once_a_minute() {
        let folder = env::temp_dir().join(format!("muelle-mate-weather-{}", process::id()));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join(WEATHER_FILE);
        let _ = fs::remove_file(&path);
        let mut file = WeatherFile::new(path.clone());
        let start = Instant::now();
        let unix = 1_765_900_000 + 60;
        assert_eq!(file.weather(start, unix), None, "no file yet");
        fs::write(&path, SNAPSHOT).unwrap();
        assert_eq!(
            file.weather(start + Duration::from_secs(30), unix),
            None,
            "not looked at yet"
        );
        let weather = file.weather(start + WEATHER_CHECK, unix).unwrap();
        assert_eq!(weather.temperature, 21.0);
        // Kept between looks, and dropped once too old even unchanged.
        assert!(
            file.weather(start + WEATHER_CHECK + Duration::from_secs(1), unix)
                .is_some()
        );
        assert_eq!(
            file.weather(start + WEATHER_CHECK * 2, unix + 4 * 3600),
            None
        );
        // Gone: no weather.
        fs::remove_file(&path).unwrap();
        assert_eq!(file.weather(start + WEATHER_CHECK * 3, unix), None);
        // Too large to be the Dock's.
        fs::write(&path, format!("{SNAPSHOT}{}", " ".repeat(5000))).unwrap();
        assert_eq!(file.weather(start + WEATHER_CHECK * 4, unix), None);
        let _ = fs::remove_dir_all(&folder);
    }

    #[test]
    fn the_battery_is_left_out_on_pcs_without_one() {
        assert_eq!(
            battery(1, 80, 0),
            Some(Battery {
                percent: 80,
                charging: false
            })
        );
        assert_eq!(
            battery(8, 40, 1),
            Some(Battery {
                percent: 40,
                charging: true
            })
        );
        assert_eq!(
            battery(0, 100, 1).map(|b| b.charging),
            Some(true),
            "plugged in, full"
        );
        assert_eq!(battery(4, 3, 0).map(|b| b.percent), Some(3), "critical");
        assert_eq!(battery(128, 255, 1), None, "no battery");
        assert_eq!(battery(255, 50, 0), None, "unknown");
        assert_eq!(battery(1, 255, 0), None, "unknown charge");
        assert_eq!(battery(1, 120, 0).map(|b| b.percent), Some(100));
    }

    #[test]
    fn the_context_reaches_the_window_in_the_shape_of_desktop_ts() {
        assert_eq!(
            serde_json::to_value(Context::default()).unwrap(),
            json!({"app": null, "weather": null, "battery": null})
        );
        let context = Context {
            app: Some(AppKind::Code),
            weather: Snapshot::parse(SNAPSHOT).unwrap().weather_at(1_765_900_000),
            battery: battery(8, 55, 1),
        };
        assert_eq!(
            serde_json::to_value(context).unwrap(),
            json!({
                "app": "code",
                "weather": {
                    "temperature": 21.0, "unit": "C", "condition": "partly",
                    "day": true, "high": 24.0, "low": 15.0
                },
                "battery": {"percent": 55, "charging": true}
            })
        );
    }
}
