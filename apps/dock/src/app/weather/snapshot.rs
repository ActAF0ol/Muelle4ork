//! The weather as the Dock last fetched it, for the desktop companions
//! (`apps/mate`), which never go online themselves: `weather-now.json`
//! beside the configuration, with only what they may talk about. No city,
//! coordinates or time zone ever goes in it.
use muelle_config::WeatherTemperatureUnit;
use muelle_weather::{Condition, Forecast};
use serde::Serialize;
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

/// Read by `apps/mate/src-tauri/src/context.rs`.
const FILE: &str = "weather-now.json";
const TEMPORARY: &str = "weather-now.json.tmp";

/// What `weather-now.json` holds.
#[derive(Debug, PartialEq, Serialize)]
pub(super) struct Snapshot {
    /// When the forecast arrived, Unix seconds.
    fetched: i64,
    /// Whole degrees in `unit`, as the card shows them.
    temperature: i32,
    unit: &'static str,
    condition: &'static str,
    /// Daytime at the place.
    day: bool,
    /// Today's, in `unit`.
    high: Option<i32>,
    low: Option<i32>,
}

/// The companions' word for a condition; `None` when the provider gave none.
pub(super) fn condition(condition: Condition) -> Option<&'static str> {
    Some(match condition {
        Condition::Clear => "clear",
        Condition::PartlyCloudy => "partly",
        Condition::Overcast => "cloudy",
        Condition::Fog => "fog",
        Condition::Drizzle => "drizzle",
        Condition::Rain | Condition::FreezingRain | Condition::Showers => "rain",
        Condition::Snow => "snow",
        Condition::Thunderstorm => "storm",
        Condition::Unknown => return None,
    })
}

/// Whole degrees, rounded as `weather::degrees` rounds them for the card.
fn degrees(celsius: f32, unit: WeatherTemperatureUnit) -> i32 {
    unit.convert_celsius(celsius).round() as i32
}

/// The snapshot of `forecast` at `now` (Unix seconds), fetched at `fetched`;
/// `None` when its condition is unknown.
pub(super) fn snapshot(
    forecast: &Forecast,
    unit: WeatherTemperatureUnit,
    now: i64,
    fetched: i64,
) -> Option<Snapshot> {
    let current = &forecast.current;
    let condition = condition(current.condition)?;
    let today = forecast.calendar_day(now);
    let today = forecast
        .days
        .iter()
        .find(|day| forecast.calendar_day(day.time) == today);
    let day = current
        .is_day
        .or_else(|| {
            let today = today?;
            Some(today.sunrise? <= now && now < today.sunset?)
        })
        .unwrap_or(true);
    Some(Snapshot {
        fetched,
        temperature: degrees(current.temperature_c, unit),
        unit: match unit {
            WeatherTemperatureUnit::Celsius => "C",
            WeatherTemperatureUnit::Fahrenheit => "F",
        },
        condition,
        day,
        high: today.map(|day| degrees(day.high_c, unit)),
        low: today.map(|day| degrees(day.low_c, unit)),
    })
}

/// The folder of the configuration file; never the user's own in tests.
pub(super) fn folder() -> Option<PathBuf> {
    if cfg!(test) {
        return None;
    }
    muelle_config::default_path()
        .parent()
        .map(Path::to_path_buf)
}

/// Writes the snapshot through a temporary file, so the companions never
/// read half of one.
pub(super) fn write(folder: &Path, snapshot: &Snapshot) -> io::Result<()> {
    let text = serde_json::to_vec(snapshot).map_err(io::Error::other)?;
    let temporary = folder.join(TEMPORARY);
    fs::write(&temporary, text)?;
    fs::rename(&temporary, folder.join(FILE)).inspect_err(|_| {
        let _ = fs::remove_file(&temporary);
    })
}

/// Takes the snapshot away; fine when there is none.
pub(super) fn remove(folder: &Path) -> io::Result<()> {
    match fs::remove_file(folder.join(FILE)) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// Logs the first failure only, and nothing of the weather or the path.
pub(super) fn failed(error: &io::Error) {
    static LOGGED: AtomicBool = AtomicBool::new(false);
    if !LOGGED.swap(true, Ordering::Relaxed) {
        muelle_shell::log::line(&format!(
            "clima: no se pudo guardar el resumen para los compañeros ({:?})",
            error.kind()
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::{Result, anyhow};
    use muelle_weather::{Current, Day};

    /// 2025-06-15 12:00 UTC, 14:00 in Madrid.
    const NOON: i64 = 1_749_988_800;
    /// 2025-06-15 00:00 in Madrid.
    const MIDNIGHT: i64 = 1_749_938_400;

    fn day(time: i64, low_c: f32, high_c: f32) -> Day {
        Day {
            time,
            low_c,
            high_c,
            condition: Condition::Clear,
            wind_max_kmh: None,
            precipitation_percent: None,
            sunrise: Some(time + 6 * 3600 + 45 * 60),
            sunset: Some(time + 21 * 3600 + 45 * 60),
        }
    }

    fn forecast(condition: Condition, is_day: Option<bool>) -> Forecast {
        Forecast {
            timezone: "Europe/Madrid".into(),
            utc_offset_seconds: 7200,
            current: Current {
                time: NOON,
                temperature_c: 21.4,
                feels_like_c: None,
                wind_kmh: None,
                condition,
                is_day,
            },
            hours: Vec::new(),
            days: vec![
                day(MIDNIGHT - 86_400, 10.0, 18.0),
                day(MIDNIGHT, 14.6, 27.2),
                day(MIDNIGHT + 86_400, 12.0, 20.0),
            ],
        }
    }

    /// The snapshot of a sample forecast at `now`.
    fn sample(
        condition: Condition,
        is_day: Option<bool>,
        unit: WeatherTemperatureUnit,
        now: i64,
    ) -> Result<Snapshot> {
        snapshot(&forecast(condition, is_day), unit, now, NOON - 5)
            .ok_or_else(|| anyhow!("no snapshot"))
    }

    #[test]
    fn every_condition_has_the_companions_word_but_unknown() {
        let words = [
            (Condition::Clear, Some("clear")),
            (Condition::PartlyCloudy, Some("partly")),
            (Condition::Overcast, Some("cloudy")),
            (Condition::Fog, Some("fog")),
            (Condition::Drizzle, Some("drizzle")),
            (Condition::Rain, Some("rain")),
            (Condition::FreezingRain, Some("rain")),
            (Condition::Showers, Some("rain")),
            (Condition::Snow, Some("snow")),
            (Condition::Thunderstorm, Some("storm")),
            (Condition::Unknown, None),
        ];
        for (from, word) in words {
            assert_eq!(condition(from), word, "{from:?}");
        }
        // From the provider's own codes.
        for (code, word) in [
            (0, "clear"),
            (2, "partly"),
            (3, "cloudy"),
            (45, "fog"),
            (53, "drizzle"),
            (63, "rain"),
            (67, "rain"),
            (81, "rain"),
            (75, "snow"),
            (95, "storm"),
        ] {
            assert_eq!(condition(Condition::from_wmo(code)), Some(word), "{code}");
        }
    }

    #[test]
    fn the_snapshot_holds_only_what_the_companions_may_say() -> Result<()> {
        let snapshot = sample(
            Condition::PartlyCloudy,
            Some(true),
            WeatherTemperatureUnit::Celsius,
            NOON,
        )?;
        assert_eq!(
            serde_json::to_value(&snapshot)?,
            serde_json::json!({
                "fetched": NOON - 5,
                "temperature": 21,
                "unit": "C",
                "condition": "partly",
                "day": true,
                "high": 27,
                "low": 15
            })
        );
        Ok(())
    }

    #[test]
    fn fahrenheit_is_written_as_the_card_shows_it() -> Result<()> {
        let snapshot = sample(
            Condition::Rain,
            Some(false),
            WeatherTemperatureUnit::Fahrenheit,
            NOON,
        )?;
        // 21.4 °C is 70.52 °F; 27.2 °C is 80.96 °F; 14.6 °C is 58.28 °F.
        assert_eq!(
            (
                snapshot.temperature,
                snapshot.unit,
                snapshot.high,
                snapshot.low
            ),
            (71, "F", Some(81), Some(58))
        );
        assert_eq!((snapshot.condition, snapshot.day), ("rain", false));
        // No negative zero.
        let mut cold = forecast(Condition::Snow, Some(true));
        cold.current.temperature_c = -0.3;
        let cold = super::snapshot(&cold, WeatherTemperatureUnit::Celsius, NOON, NOON)
            .ok_or_else(|| anyhow!("no snapshot"))?;
        assert_eq!(serde_json::to_value(&cold)?["temperature"], 0);
        Ok(())
    }

    #[test]
    fn without_today_or_daylight_the_snapshot_says_so() -> Result<()> {
        let mut later = forecast(Condition::Clear, None);
        // Today's row gone: no high or low.
        later.days.remove(1);
        let snapshot = snapshot(&later, WeatherTemperatureUnit::Celsius, NOON, NOON)
            .ok_or_else(|| anyhow!("no snapshot"))?;
        assert_eq!((snapshot.high, snapshot.low), (None, None));
        assert!(snapshot.day, "unknown counts as day");
        // Daylight from today's sunrise and sunset when the provider has no flag.
        let night = sample(
            Condition::Clear,
            None,
            WeatherTemperatureUnit::Celsius,
            MIDNIGHT + 23 * 3600,
        )?;
        assert!(!night.day);
        // A condition the provider did not give: nothing to write.
        assert!(
            sample(
                Condition::Unknown,
                Some(true),
                WeatherTemperatureUnit::Celsius,
                NOON
            )
            .is_err()
        );
        Ok(())
    }

    #[test]
    fn tests_never_touch_the_users_folder() {
        assert_eq!(folder(), None);
    }

    #[test]
    fn the_file_is_replaced_whole_and_removed_quietly() -> Result<()> {
        let folder =
            std::env::temp_dir().join(format!("muelle-weather-now-{}", std::process::id()));
        fs::create_dir_all(&folder)?;
        let celsius = WeatherTemperatureUnit::Celsius;
        write(&folder, &sample(Condition::Fog, Some(true), celsius, NOON)?)?;
        write(
            &folder,
            &sample(Condition::Thunderstorm, Some(true), celsius, NOON)?,
        )?;
        let text = fs::read_to_string(folder.join(FILE))?;
        assert!(text.contains("\"storm\""), "{text}");
        assert!(!folder.join(TEMPORARY).exists());
        remove(&folder)?;
        assert!(!folder.join(FILE).exists());
        remove(&folder)?;
        let _ = fs::remove_dir_all(&folder);
        Ok(())
    }
}
