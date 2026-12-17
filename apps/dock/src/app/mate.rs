//! The desktop companions live in their own process, `muelle-mate.exe`,
//! installed beside the Dock. The Dock starts it while they are on and at
//! least one character is chosen, at its own start and when the
//! configuration changes. It ends by itself: with the Dock (it waits on
//! this process) or when companions are turned off. With every character
//! unchecked it stays, idle and windowless, until one is chosen again.

use std::{
    cell::Cell,
    env,
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use muelle_config::Config;
use muelle_shell::dock_link;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// A companion process that cannot start, or quits at once, must not turn
/// every configuration change into another launch.
const RETRY_AFTER: Duration = Duration::from_secs(10);

thread_local! {
    static LAST_START: Cell<Option<Instant>> = const { Cell::new(None) };
    static MISSING_LOGGED: Cell<bool> = const { Cell::new(false) };
}

/// Whether the companions' process is wanted: they are on and at least one
/// character is chosen (nothing to show otherwise, so nothing is started).
pub(super) fn wanted(config: &Config) -> bool {
    config.companions && !config.companion_characters.is_empty()
}

/// Starts the companions if they are wanted (`wanted`) and not running.
/// Called on the UI thread at start and on each configuration reload, never
/// in a loop.
pub(super) fn sync(enabled: bool) {
    if !enabled || dock_link::mate_is_running() {
        return;
    }
    if LAST_START
        .get()
        .is_some_and(|at| at.elapsed() < RETRY_AFTER)
    {
        return;
    }
    let Ok(dock) = env::current_exe() else {
        return;
    };
    let mate = dock.with_file_name("muelle-mate.exe");
    if !mate.is_file() {
        if !MISSING_LOGGED.replace(true) {
            muelle_shell::log::line(&format!("compañeros: no está {}", mate.display()));
        }
        return;
    }
    LAST_START.set(Some(Instant::now()));
    let started = Command::new(&mate)
        .arg("--dock-pid")
        .arg(std::process::id().to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
    match started {
        Ok(_) => muelle_shell::log::line("compañeros: iniciados"),
        Err(error) => {
            muelle_shell::log::line(&format!("compañeros: no se pudieron iniciar: {error}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn started_only_while_on_with_a_character_chosen() {
        let on = Config {
            companions: true,
            companion_characters: vec!["kuro".to_owned()],
            ..Config::default()
        };
        assert!(wanted(&on));
        let none = Config {
            companion_characters: Vec::new(),
            ..on.clone()
        };
        assert!(!wanted(&none), "every character unchecked");
        let off = Config {
            companions: false,
            ..on
        };
        assert!(!wanted(&off), "turned off");
    }
}
