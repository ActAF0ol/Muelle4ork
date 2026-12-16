//! How other Muelle processes talk to the running dock.

use windows::{
    Win32::{
        Foundation::{LPARAM, WAIT_OBJECT_0, WPARAM},
        System::Threading::{
            CreateEventW, EVENT_MODIFY_STATE, INFINITE, OpenEventW, SetEvent, WaitForSingleObject,
        },
        UI::WindowsAndMessaging::{
            FindWindowExW, FindWindowW, HWND_MESSAGE, PostMessageW, RegisterWindowMessageW,
            SPI_SETDESKWALLPAPER, WM_SETTINGCHANGE,
        },
    },
    core::{Owned, PCWSTR, w},
};

pub const DOCK_WINDOW_CLASS: PCWSTR = w!("MuelleWindow");
/// Class of the desktop companions' (`muelle-mate.exe`) message-only window,
/// which also hears `CONFIG_CHANGED`.
pub const MATE_WINDOW_CLASS: PCWSTR = w!("MuelleMateWindow");
/// Name of the registered window message meaning "the configuration file changed".
pub const CONFIG_CHANGED: PCWSTR = w!("Muelle.ConfigChanged");
/// A direct selection in Settings requests a finite preview after reloading.
pub const PREVIEW_MASCOT: usize = 1;
/// Event the dock sets when the user quits Muelle, so an open Settings window
/// closes with it. The `Local\` prefix keeps it to this Windows session.
const QUIT_EVENT: PCWSTR = w!("Local\\Muelle.Quit");

/// `true` if a dock is running in this session.
#[must_use]
pub fn is_running() -> bool {
    // SAFETY: Read-only window lookup.
    unsafe { FindWindowW(DOCK_WINDOW_CLASS, None).is_ok() }
}

/// `true` if the desktop companions are running in this session.
#[must_use]
pub fn mate_is_running() -> bool {
    // SAFETY: Read-only lookup among message-only windows.
    unsafe { FindWindowExW(Some(HWND_MESSAGE), None, MATE_WINDOW_CLASS, None).is_ok() }
}

/// Tells the dock and the desktop companions, if they are running, to
/// reload the configuration. A window message instead of a file watcher:
/// they spend nothing while idle.
pub fn notify_config_changed() {
    notify_config_changed_with_preview(false);
}

/// Like `notify_config_changed`, with an explicit selection preview. No
/// character or pointer crosses processes; the saved config stays authoritative.
pub fn notify_config_changed_with_preview(preview_mascot: bool) {
    // SAFETY: Looks up windows and posts a message without associated data.
    unsafe {
        let message = RegisterWindowMessageW(CONFIG_CHANGED);
        if let Ok(dock) = FindWindowW(DOCK_WINDOW_CLASS, None) {
            let _ = PostMessageW(
                Some(dock),
                message,
                WPARAM(if preview_mascot { PREVIEW_MASCOT } else { 0 }),
                LPARAM(0),
            );
        }
        // The preview is the Dock's mascot only.
        if let Ok(mate) = FindWindowExW(Some(HWND_MESSAGE), None, MATE_WINDOW_CLASS, None) {
            let _ = PostMessageW(Some(mate), message, WPARAM(0), LPARAM(0));
        }
    }
}

/// Refreshes Muelle's backdrop after a successful wallpaper change. Posting
/// only to our window neither waits for nor wakes unrelated applications.
pub fn notify_wallpaper_changed() {
    // SAFETY: No pointers or borrowed data cross the process boundary.
    unsafe {
        if let Ok(dock) = FindWindowW(DOCK_WINDOW_CLASS, None) {
            let _ = PostMessageW(
                Some(dock),
                WM_SETTINGCHANGE,
                WPARAM(SPI_SETDESKWALLPAPER.0 as usize),
                LPARAM(0),
            );
        }
    }
}

/// Tells Settings, if it is open, that the user quit Muelle. Only the user's
/// own Quit sends it: an installer stopping the dock leaves Settings alone.
pub fn notify_quit() {
    // SAFETY: Opens a named event only to set it; `Owned` closes the handle.
    unsafe {
        if let Ok(event) = OpenEventW(EVENT_MODIFY_STATE, false, QUIT_EVENT) {
            let event = Owned::new(event);
            let _ = SetEvent(*event);
        }
    }
}

/// Blocks until the user quits Muelle (`notify_quit`), without using the CPU
/// meanwhile. `false` if the wait could not be set up: the caller is then
/// simply never told. Auto-reset, so the one waiter takes the signal and a
/// Settings opened later does not see an old one.
#[must_use]
pub fn wait_for_quit() -> bool {
    // SAFETY: Waits on an event this process holds; `Owned` closes the handle.
    unsafe {
        let Ok(event) = CreateEventW(None, false, false, QUIT_EVENT) else {
            return false;
        };
        let event = Owned::new(event);
        WaitForSingleObject(*event, INFINITE) == WAIT_OBJECT_0
    }
}
