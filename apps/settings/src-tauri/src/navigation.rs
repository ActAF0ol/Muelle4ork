//! One-shot navigation from the Dock, shared by new and existing Settings windows.
use std::sync::atomic::{AtomicU8, Ordering};

pub const WEATHER_ARG: &str = "--weather";
pub const CAMERA_ARG: &str = "--camera";

/// Where the Dock asked Settings to go: nowhere in particular, or one card.
pub const NOWHERE: u8 = 0;
const WEATHER: u8 = 1;
const CAMERA: u8 = 2;

/// The card the arguments of a launch ask for.
pub fn target(args: &[String]) -> u8 {
    if args.iter().any(|arg| arg == CAMERA_ARG) {
        CAMERA
    } else if args.iter().any(|arg| arg == WEATHER_ARG) {
        WEATHER
    } else {
        NOWHERE
    }
}
/// Captured by the click, before the shell queue or process startup can lag.
pub fn display_point(args: &[String]) -> Option<(i32, i32)> {
    let value = args
        .iter()
        .find_map(|arg| arg.strip_prefix("--display-point="))?;
    let (x, y) = value.split_once(',')?;
    Some((x.parse().ok()?, y.parse().ok()?))
}
pub const EVENT: &str = "settings-navigation";

pub struct Navigation(AtomicU8);

impl Navigation {
    pub fn new(target: u8) -> Self {
        Self(AtomicU8::new(target))
    }

    /// Asks for `target` (`target()`); the latest request wins.
    pub fn request(&self, target: u8) {
        if target != NOWHERE {
            self.0.store(target, Ordering::Release);
        }
    }

    fn take(&self) -> Option<&'static str> {
        match self.0.swap(NOWHERE, Ordering::AcqRel) {
            WEATHER => Some("weather"),
            CAMERA => Some("camera"),
            _ => None,
        }
    }
}

#[tauri::command]
pub fn settings_target(navigation: tauri::State<'_, Navigation>) -> Option<&'static str> {
    navigation.take()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn display_point_preserves_signed_physical_coordinates_and_rejects_bad_arguments() {
        assert_eq!(
            display_point(&["--weather".into(), "--display-point=-1050,-200".into()]),
            Some((-1050, -200))
        );
        for value in [
            "--weather",
            "--display-point=10",
            "--display-point=10,20,30",
            "--display-point=2147483648,0",
        ] {
            assert_eq!(display_point(&[value.into()]), None);
        }
    }

    #[test]
    fn navigation_survives_window_startup_and_is_consumed_once() {
        let navigation = Navigation::new(target(&["--weather".into()]));
        assert_eq!(navigation.take(), Some("weather"));
        assert_eq!(navigation.take(), None);
        navigation.request(target(&["--weather".into()]));
        navigation.request(target(&["--weather".into()]));
        assert_eq!(navigation.take(), Some("weather"));
        assert_eq!(navigation.take(), None);
        // The latest request wins; a launch asking for nothing keeps it.
        navigation.request(target(&["--weather".into()]));
        navigation.request(target(&["--camera".into(), "--display-point=0,0".into()]));
        navigation.request(target(&["--display-point=0,0".into()]));
        assert_eq!(navigation.take(), Some("camera"));
        assert_eq!(navigation.take(), None);
        assert_eq!(Navigation::new(target(&[])).take(), None);
    }
}
