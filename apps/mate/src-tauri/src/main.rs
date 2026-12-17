//! Muelle's desktop companions: characters who live on the desktop, sit on
//! windows and play with the pointer. A separate process, `muelle-mate.exe`,
//! that the Dock starts while `Config::companions` is on.
//!
//! - `muelle-mate --dock-pid <pid>` (from the Dock) exits when that process
//!   ends, and by itself when a configuration change turns companions off.
//! - `muelle-mate` alone (development) keeps running.
//!
//! The behavior and the drawing are the web front end (`apps/mate/src`);
//! this process gives each character a window and tells it about the
//! desktop.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
// Elsewhere only the pure modules build, for their tests.
#![cfg_attr(not(windows), allow(dead_code))]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

mod alarms;
mod characters;
mod context;
mod geometry;
mod menu;
mod peers;
mod places;
mod settings;
mod typing;

#[cfg(windows)]
mod app;
#[cfg(windows)]
mod caret;
#[cfg(windows)]
mod desktop;
#[cfg(windows)]
mod native;
#[cfg(windows)]
mod watch;

/// The argument the Dock starts this program with, followed by its own
/// process id.
const DOCK_PID_ARG: &str = "--dock-pid";

/// The Dock's process id from a command line, if it was given.
fn dock_pid(args: impl IntoIterator<Item = String>) -> Option<u32> {
    args.into_iter()
        .skip_while(|arg| arg != DOCK_PID_ARG)
        .nth(1)?
        .parse()
        .ok()
}

#[cfg(windows)]
fn main() {
    if !native::first_instance() {
        return;
    }
    let dock = match dock_pid(std::env::args()) {
        // The Dock already ended: nothing to keep company.
        Some(pid) => match native::Dock::open(pid) {
            Some(dock) => Some(dock),
            None => return,
        },
        None => None,
    };
    app::run(dock);
}

#[cfg(not(windows))]
fn main() {
    eprintln!("muelle-mate: solo funciona en Windows");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| (*arg).to_owned()).collect()
    }

    #[test]
    fn the_dock_pid_comes_after_its_argument() {
        assert_eq!(
            dock_pid(args(&["muelle-mate.exe", "--dock-pid", "4242"])),
            Some(4242)
        );
        assert_eq!(dock_pid(args(&["muelle-mate.exe"])), None);
        assert_eq!(dock_pid(args(&["muelle-mate.exe", "--dock-pid"])), None);
        assert_eq!(
            dock_pid(args(&["muelle-mate.exe", "--dock-pid", "x"])),
            None
        );
    }
}
