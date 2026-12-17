//! What the companions see of the desktop: screens, the windows they can
//! stand on, the pointer, the user's last input and the local time. Only
//! read-only queries that send no message to other programs, so a hung app
//! can never stall a companion.

use std::collections::HashMap;

use muelle_shell::tracker;
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, POINT, RECT},
        Graphics::{
            Dwm::{DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute},
            Gdi::{
                ClientToScreen, EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR,
                MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromRect, MonitorFromWindow,
            },
        },
        System::{
            Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
            SystemInformation::{GetLocalTime, GetTickCount},
            Threading::GetCurrentProcessId,
        },
        UI::{
            HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, GetLastInputInfo, LASTINPUTINFO, VK_LBUTTON, VK_RBUTTON,
            },
            WindowsAndMessaging::{
                EnumWindows, GUITHREADINFO, GWL_EXSTYLE, GWL_STYLE, GetClassNameW, GetCursorPos,
                GetForegroundWindow, GetGUIThreadInfo, GetSystemMetrics, GetWindowLongW,
                GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
                IsZoomed, SM_SWAPBUTTON, WS_CAPTION, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
                WS_EX_TRANSPARENT,
            },
        },
    },
    core::BOOL,
};

use crate::{
    alarms,
    context::{self, AppKind, Battery},
    geometry::{self, Ledge, Rect, Screen, Stacked, Surfaces},
};

/// The smallest window a companion stands on.
const MIN_WIDTH: i32 = 200;
const MIN_HEIGHT: i32 = 120;

/// The desktop, the taskbar and the shell's own surfaces: never a ledge.
const SHELL_CLASSES: [&str; 9] = [
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "Windows.UI.Core.CoreWindow",
    "MultitaskingViewFrame",
    "XamlExplorerHostIslandWindow",
    "ForegroundStaging",
    "NotifyIconOverflowWindow",
];

/// Muelle's programs, whose windows are not furniture for the companions.
const MUELLE_PROGRAMS: [&str; 3] = ["muelle.exe", "muelle-settings.exe", "muelle-mate.exe"];

/// The Dock's search window (`search_link::SEARCH_WINDOW_CLASS`): the one
/// Muelle window the user types in.
const SEARCH_CLASS: &str = "MuelleSearchWindow";
/// File Explorer's folder windows.
const FOLDER_CLASS: &str = "CabinetWClass";

fn rect(r: RECT) -> Rect {
    Rect {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
    }
}

fn hwnd(window: isize) -> HWND {
    HWND(window as *mut _)
}

/// Whether a window belongs to this process (the companions themselves).
pub fn is_own(window: HWND) -> bool {
    let mut pid = 0u32;
    // SAFETY: Read-only query with a stack output; a stale handle reads 0.
    unsafe {
        GetWindowThreadProcessId(window, Some(&mut pid));
        pid != 0 && pid == GetCurrentProcessId()
    }
}

/// The screens, ordered left to right (then top to bottom) so their indexes
/// stay the same from one start to the next.
pub fn screens() -> Vec<Screen> {
    unsafe extern "system" fn push(monitor: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
        // SAFETY: EnumDisplayMonitors runs synchronously; `data` is the
        // vector the caller keeps alive for that call.
        unsafe { (*(data.0 as *mut Vec<HMONITOR>)).push(monitor) };
        BOOL(1)
    }
    let mut monitors: Vec<HMONITOR> = Vec::new();
    // SAFETY: The callback's vector outlives the synchronous enumeration.
    let _ = unsafe {
        EnumDisplayMonitors(None, None, Some(push), LPARAM((&raw mut monitors) as isize))
    };
    let mut screens: Vec<Screen> = monitors.into_iter().filter_map(screen_of).collect();
    screens.sort_by_key(|screen| (screen.bounds.left, screen.bounds.top));
    screens
}

fn screen_of(monitor: HMONITOR) -> Option<Screen> {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    // SAFETY: Read-only queries into correctly sized stack structures.
    unsafe {
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return None;
        }
        let (mut dpi_x, mut dpi_y) = (96u32, 96u32);
        // 96 DPI (100 %) if Windows cannot say.
        let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
        Some(Screen {
            bounds: rect(info.rcMonitor),
            work: rect(info.rcWork),
            scale: f64::from(dpi_x.max(1)) / 96.0,
        })
    }
}

/// The screen a window is on (most of it), as a monitor handle and bounds.
pub fn monitor_of(window: isize) -> Option<(isize, Rect)> {
    // SAFETY: Read-only queries; a closed window falls back to the nearest
    // monitor, which is harmless here.
    unsafe {
        let monitor = MonitorFromWindow(hwnd(window), MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        GetMonitorInfoW(monitor, &mut info)
            .as_bool()
            .then(|| (monitor.0 as isize, rect(info.rcMonitor)))
    }
}

/// The top-level windows, from the top of the stacking order down.
fn top_level_windows() -> Vec<HWND> {
    unsafe extern "system" fn push(window: HWND, data: LPARAM) -> BOOL {
        // SAFETY: EnumWindows runs synchronously; `data` is the vector the
        // caller keeps alive for that call.
        unsafe { (*(data.0 as *mut Vec<HWND>)).push(window) };
        BOOL(1)
    }
    let mut windows: Vec<HWND> = Vec::with_capacity(512);
    // SAFETY: The callback's vector outlives the synchronous enumeration.
    let _ = unsafe { EnumWindows(Some(push), LPARAM((&raw mut windows) as isize)) };
    windows
}

/// Hidden by the system although "visible": on another virtual desktop, or
/// a suspended Store app.
fn is_cloaked(window: HWND) -> bool {
    let mut cloaked = 0u32;
    // SAFETY: `cloaked` is a valid 4-byte output.
    unsafe {
        let _ = DwmGetWindowAttribute(
            window,
            DWMWA_CLOAKED,
            (&raw mut cloaked).cast(),
            size_of::<u32>() as u32,
        );
    }
    cloaked != 0
}

/// The frame as drawn, without the invisible resize borders.
fn frame(window: HWND) -> Option<Rect> {
    let mut bounds = RECT::default();
    // SAFETY: `bounds` is a valid output of the attribute's size.
    let framed = unsafe {
        DwmGetWindowAttribute(
            window,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&raw mut bounds).cast(),
            size_of::<RECT>() as u32,
        )
    };
    if framed.is_err() {
        // SAFETY: Read-only query into a stack structure.
        unsafe { GetWindowRect(window, &mut bounds) }.ok()?;
    }
    Some(rect(bounds))
}

fn class_name(window: HWND) -> String {
    let mut buffer = [0u16; 128];
    // SAFETY: The buffer outlives the call, which returns the length written.
    let len = unsafe { GetClassNameW(window, &mut buffer) };
    String::from_utf16_lossy(&buffer[..len.max(0) as usize])
}

/// The window's `GWL_STYLE` and `GWL_EXSTYLE` bits.
fn styles(window: HWND) -> (u32, u32) {
    // SAFETY: Read-only queries on a window handle.
    unsafe {
        (
            GetWindowLongW(window, GWL_STYLE) as u32,
            GetWindowLongW(window, GWL_EXSTYLE) as u32,
        )
    }
}

fn process_of(window: HWND) -> u32 {
    let mut pid = 0u32;
    // SAFETY: Read-only query with a stack output.
    unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
    pid
}

/// Visible and not minimized; the cheap part of `on_screen`.
fn shown(window: HWND) -> bool {
    // SAFETY: Read-only queries; a closed window reads as not visible.
    unsafe { IsWindowVisible(window).as_bool() && !IsIconic(window).as_bool() }
}

/// Shown on screen: visible, not minimized, not cloaked.
fn on_screen(window: HWND) -> bool {
    shown(window) && !is_cloaked(window)
}

/// An ordinary app window with a title bar, of a size worth standing on,
/// that is neither maximized nor full screen.
fn standable(window: HWND, style: u32, ex_style: u32, frame: Rect, screens: &[Screen]) -> bool {
    style & WS_CAPTION.0 == WS_CAPTION.0
        && ex_style & (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) == 0
        && frame.width() >= MIN_WIDTH
        && frame.height() >= MIN_HEIGHT
        // SAFETY: Read-only query on a window handle.
        && !unsafe { IsZoomed(window) }.as_bool()
        && !screens.iter().any(|screen| frame.covers(screen.bounds))
}

/// Whether a window is one of Muelle's (the Dock, Settings), by its class
/// or, once per process, by its program.
fn is_muelle(window: HWND, class: &str, programs: &mut HashMap<u32, bool>) -> bool {
    if class.starts_with("Muelle") {
        return true;
    }
    let pid = process_of(window);
    *programs.entry(pid).or_insert_with(|| {
        tracker::process_image(pid).is_some_and(|image| {
            let name = image.rsplit(['\\', '/']).next().unwrap_or(&image);
            MUELLE_PROGRAMS
                .iter()
                .any(|program| name.eq_ignore_ascii_case(program))
        })
    })
}

/// The screens and every ledge on them.
pub fn surfaces() -> Surfaces {
    let screens = screens();
    // SAFETY: Reads this process's id.
    let own = unsafe { GetCurrentProcessId() };
    let mut programs = HashMap::new();
    let mut stack = Vec::new();
    for window in top_level_windows() {
        if !shown(window) || process_of(window) == own || is_cloaked(window) {
            continue;
        }
        let (style, ex_style) = styles(window);
        // Click-through overlays hide nothing she could stand on.
        if ex_style & WS_EX_TRANSPARENT.0 != 0 {
            continue;
        }
        let Some(frame) = frame(window) else {
            continue;
        };
        if frame.width() <= 0 || frame.height() <= 0 {
            continue;
        }
        let class = class_name(window);
        if matches!(class.as_str(), "Progman" | "WorkerW") {
            // The desktop itself hides nothing.
            continue;
        }
        let standable = standable(window, style, ex_style, frame, &screens)
            && !SHELL_CLASSES.contains(&class.as_str())
            && !is_muelle(window, &class, &mut programs);
        stack.push(Stacked {
            window: window.0 as i64,
            rect: frame,
            standable,
        });
    }
    let work: Vec<Rect> = screens.iter().map(|screen| screen.work).collect();
    Surfaces {
        ledges: geometry::ledges(&stack, &work),
        screens,
    }
}

/// A followed window's whole top edge, or `None` once she cannot stand on
/// it any more: closed, hidden, minimized, cloaked, maximized or full screen.
pub fn top_edge(window: isize) -> Option<Ledge> {
    let handle = hwnd(window);
    // SAFETY: Read-only queries; a closed window fails them harmlessly.
    let usable = unsafe { IsWindow(Some(handle)).as_bool() && !IsZoomed(handle).as_bool() }
        && on_screen(handle);
    if !usable {
        return None;
    }
    let frame = frame(handle)?;
    let (_, screen) = monitor_of(window)?;
    if frame.width() < geometry::MIN_LEDGE || frame.covers(screen) {
        return None;
    }
    Some(Ledge {
        window: window as i64,
        left: frame.left,
        right: frame.right,
        top: frame.top,
    })
}

/// The monitors (handles) with a maximized app window on them.
pub fn maximized_monitors() -> Vec<isize> {
    // SAFETY: Reads this process's id.
    let own = unsafe { GetCurrentProcessId() };
    let mut monitors = Vec::new();
    for window in top_level_windows() {
        // SAFETY: Read-only query; IsZoomed is cheap and rules out most.
        if !unsafe { IsZoomed(window) }.as_bool() || !on_screen(window) {
            continue;
        }
        let (_, ex_style) = styles(window);
        if ex_style & (WS_EX_TOOLWINDOW.0 | WS_EX_TRANSPARENT.0) != 0 || process_of(window) == own {
            continue;
        }
        if let Some((monitor, _)) = monitor_of(window.0 as isize)
            && !monitors.contains(&monitor)
        {
            monitors.push(monitor);
        }
    }
    monitors
}

/// Whether a full-screen app shows on the screen `bounds`, as the Dock
/// decides it for hiding itself.
pub fn fullscreen_on(bounds: Rect) -> bool {
    tracker::fullscreen_on(RECT {
        left: bounds.left,
        top: bounds.top,
        right: bounds.right,
        bottom: bounds.bottom,
    })
}

/// Whether the mouse buttons are swapped (left-handed), so the primary
/// button is the physical right one.
pub fn buttons_swapped() -> bool {
    // SAFETY: Read-only system metric.
    unsafe { GetSystemMetrics(SM_SWAPBUTTON) != 0 }
}

/// The pointer in screen pixels and the buttons held (bit 0: the primary
/// button). `None` while Windows hides it from us (the secure desktop).
pub fn pointer(swapped: bool) -> Option<(i32, i32, u32)> {
    let mut at = windows::Win32::Foundation::POINT::default();
    // SAFETY: Read-only queries with a stack output. GetAsyncKeyState reads
    // the physical buttons, hence the swap.
    unsafe {
        GetCursorPos(&mut at).ok()?;
        let primary = if swapped { VK_RBUTTON } else { VK_LBUTTON };
        let held = GetAsyncKeyState(i32::from(primary.0)) < 0;
        Some((at.x, at.y, u32::from(held)))
    }
}

/// Seconds since the last keyboard or mouse input in this session.
pub fn idle_seconds() -> u32 {
    let mut info = LASTINPUTINFO {
        cbSize: size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    // SAFETY: Read-only queries into a correctly sized stack structure.
    unsafe {
        if !GetLastInputInfo(&mut info).as_bool() {
            return 0;
        }
        GetTickCount().wrapping_sub(info.dwTime) / 1000
    }
}

/// The local minute: a stamp naming it, the weekday (0 = Monday) and the
/// minutes after midnight.
pub fn local_minute() -> (u64, u8, u16) {
    // SAFETY: Read-only clock query.
    let now = unsafe { GetLocalTime() };
    (
        alarms::stamp(now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute),
        alarms::monday_based(now.wDayOfWeek),
        now.wHour * 60 + now.wMinute,
    )
}

/// The window in front, as a number (0 for none).
pub fn foreground() -> isize {
    // SAFETY: Reads the foreground window handle.
    unsafe { GetForegroundWindow() }.0 as isize
}

/// What the window in front is, for the typing zone.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Front {
    /// A companion, or the Dock and the menu bar: no zone at all.
    Ignored,
    /// The desktop, the taskbar and the shell's own surfaces: the band
    /// around a caret, but never the whole window.
    Shell,
    App,
}

pub fn front_kind(window: isize) -> Front {
    let handle = hwnd(window);
    if is_own(handle) {
        return Front::Ignored;
    }
    let class = class_name(handle);
    if class.starts_with("Muelle") && class != SEARCH_CLASS {
        Front::Ignored
    } else if SHELL_CLASSES.contains(&class.as_str()) {
        Front::Shell
    } else {
        Front::App
    }
}

/// A window's frame as drawn (screen pixels).
pub fn frame_of(window: isize) -> Option<Rect> {
    frame(hwnd(window))
}

/// The text caret of the window's thread in screen pixels, when its app
/// shows the system caret. Reads the thread's state: nothing is sent to the
/// app, and nothing of the text is read.
pub fn system_caret(window: isize) -> Option<Rect> {
    let mut info = GUITHREADINFO {
        cbSize: size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    // SAFETY: Read-only queries into correctly sized stack structures; a
    // closed window fails them harmlessly.
    unsafe {
        let thread = GetWindowThreadProcessId(hwnd(window), None);
        if thread == 0 {
            return None;
        }
        GetGUIThreadInfo(thread, &mut info).ok()?;
        if info.hwndCaret.is_invalid() {
            return None;
        }
        let caret = info.rcCaret;
        let mut corners = [
            POINT {
                x: caret.left,
                y: caret.top,
            },
            POINT {
                x: caret.right,
                y: caret.bottom,
            },
        ];
        for corner in &mut corners {
            if !ClientToScreen(info.hwndCaret, corner).as_bool() {
                return None;
            }
        }
        Some(Rect {
            left: corners[0].x,
            top: corners[0].y,
            right: corners[1].x,
            bottom: corners[1].y,
        })
    }
}

/// Physical pixels per logical one on the screen with most of `rect`.
pub fn scale_at(rect: Rect) -> f64 {
    let rect = RECT {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
    };
    let (mut dpi_x, mut dpi_y) = (96u32, 96u32);
    // SAFETY: Read-only queries with stack inputs and outputs.
    unsafe {
        let monitor = MonitorFromRect(&rect, MONITOR_DEFAULTTONEAREST);
        // 96 DPI (100 %) if Windows cannot say.
        let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
    }
    f64::from(dpi_x.max(1)) / 96.0
}

/// The time stamp of the last keyboard or mouse input in this session. It
/// says when, never which key or button.
pub fn last_input() -> Option<u32> {
    let mut info = LASTINPUTINFO {
        cbSize: size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    // SAFETY: Read-only query into a correctly sized stack structure.
    unsafe { GetLastInputInfo(&mut info) }
        .as_bool()
        .then_some(info.dwTime)
}

/// The kind of app in front, from its program's file name only: never its
/// title or contents, and the name goes no further than this function.
/// `Some(None)` for apps of no listed kind; `None` when nothing new can be
/// said (no window in front, or a companion's own).
pub fn app_in_front() -> Option<Option<AppKind>> {
    // SAFETY: Reads the foreground window handle.
    let window = unsafe { GetForegroundWindow() };
    if window.is_invalid() || is_own(window) {
        return None;
    }
    let path = tracker::process_image(process_of(window));
    Some(path.and_then(|path| {
        context::app_kind(
            context::file_name(&path),
            class_name(window) == FOLDER_CLASS,
        )
    }))
}

/// The battery's charge, or `None` on PCs without one.
pub fn battery() -> Option<Battery> {
    let mut status = SYSTEM_POWER_STATUS::default();
    // SAFETY: Read-only query into a stack structure.
    unsafe { GetSystemPowerStatus(&mut status) }.ok()?;
    context::battery(
        status.BatteryFlag,
        status.BatteryLifePercent,
        status.ACLineStatus,
    )
}
