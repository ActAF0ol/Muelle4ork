//! Win32 plumbing beyond Tauri: one copy at a time, ending with the Dock,
//! the window that hears about configuration changes, the companion's
//! popup menu, and keeping companion windows from ever taking the focus.

use std::{
    sync::{
        OnceLock,
        atomic::{AtomicIsize, AtomicU32, Ordering},
    },
    thread,
};

use muelle_shell::dock_link;
use tauri::AppHandle;
use windows::{
    Win32::{
        Foundation::{ERROR_ALREADY_EXISTS, GetLastError, HANDLE, HWND, LPARAM, LRESULT, WPARAM},
        System::{
            LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW},
            Threading::{
                AttachThreadInput, CreateMutexW, GetCurrentThreadId, INFINITE, OpenProcess,
                PROCESS_SYNCHRONIZE, WaitForSingleObject,
            },
        },
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::{
                AllowSetForegroundWindow, AppendMenuW, ChangeWindowMessageFilterEx,
                CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DispatchMessageW,
                GW_HWNDFIRST, GW_HWNDNEXT, GWL_EXSTYLE, GetForegroundWindow, GetMessageW,
                GetWindow, GetWindowLongW, GetWindowThreadProcessId, HMENU, HWND_MESSAGE,
                HWND_TOPMOST, IsWindow, IsWindowVisible, MA_NOACTIVATE, MF_CHECKED, MF_GRAYED,
                MF_POPUP, MF_SEPARATOR, MF_STRING, MSG, MSGFLT_ALLOW, PostMessageW, RegisterClassW,
                RegisterWindowMessageW, STYLESTRUCT, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE,
                SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_NOZORDER, SetForegroundWindow, SetWindowLongW,
                SetWindowPos, TPM_NONOTIFY, TPM_RETURNCMD, TPM_RIGHTBUTTON, TrackPopupMenuEx,
                WINDOW_EX_STYLE, WINDOW_STYLE, WINDOWPOS, WM_ACTIVATE, WM_APP, WM_CLOSE,
                WM_DPICHANGED, WM_MOUSEACTIVATE, WM_NCDESTROY, WM_NULL, WM_STYLECHANGING,
                WM_WINDOWPOSCHANGING, WNDCLASSW, WS_EX_APPWINDOW, WS_EX_NOACTIVATE,
                WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
            },
        },
    },
    core::{HSTRING, Owned, PCSTR, PCWSTR, w},
};

use crate::{
    desktop,
    menu::{self, MealEntry, PlayEntry, Step},
};

/// Named per Windows session, like the Dock's own objects.
const INSTANCE_MUTEX: PCWSTR = w!("Local\\Muelle.Mate");
/// The hidden window that owns the companion's menu.
const MENU_CLASS: PCWSTR = w!("MuelleMateMenu");
/// Asks the message thread to open a companion's menu: `wparam` is the
/// companion's index, `lparam` the screen point (`pack`).
const WM_OPEN_MENU: u32 = WM_APP + 1;
/// Gives the focus back to the window that had it (`wparam`).
const WM_GIVE_BACK: u32 = WM_APP + 2;
const SUBCLASS_ID: usize = 0x4D61_7465;
/// Extended styles a companion window always has: never activated, never in
/// Alt+Tab or the taskbar.
const KEEP: WINDOW_EX_STYLE = WINDOW_EX_STYLE(WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0);

static APP: OnceLock<AppHandle> = OnceLock::new();
static CONFIG_CHANGED: AtomicU32 = AtomicU32::new(0);
static MENU_OWNER: AtomicIsize = AtomicIsize::new(0);
static LISTENER: AtomicIsize = AtomicIsize::new(0);
/// The last window in front that is not a companion, kept by the pointer
/// thread while companions are on screen.
static LAST_FRONT: AtomicIsize = AtomicIsize::new(0);

fn log(text: &str) {
    muelle_shell::log::line(&format!("compañeros: {text}"));
}

/// `false` when another copy already runs in this Windows session.
pub fn first_instance() -> bool {
    // SAFETY: Creates or opens a named mutex. The handle is never closed: it
    // marks this process as the one running until it exits.
    unsafe {
        match CreateMutexW(None, true, INSTANCE_MUTEX) {
            Ok(_) => GetLastError() != ERROR_ALREADY_EXISTS,
            // Without the mutex, running twice beats not running.
            Err(_) => true,
        }
    }
}

/// The Dock's process, opened only to wait for it to end.
pub struct Dock(isize);

impl Dock {
    /// `None` if the process is gone (or not ours to watch).
    pub fn open(pid: u32) -> Option<Self> {
        // SAFETY: Opens a handle with the sole right to wait on it;
        // `exit_with` closes it.
        match unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) } {
            Ok(process) => Some(Self(process.0 as isize)),
            Err(error) => {
                log(&format!("el Dock (proceso {pid}) no está: {error}"));
                None
            }
        }
    }

    /// Ends this process when the Dock's ends. The thread sleeps until then.
    pub fn exit_with(self, app: AppHandle) {
        let process = self.0;
        let spawned = thread::Builder::new()
            .name("mate-dock".into())
            .spawn(move || {
                // SAFETY: The handle was opened in `open` and is owned (and
                // closed) here.
                unsafe {
                    let process = Owned::new(HANDLE(process as *mut _));
                    WaitForSingleObject(*process, INFINITE);
                }
                stop_listening();
                app.exit(0);
            });
        if let Err(error) = spawned {
            log(&format!("esperar al Dock: {error}"));
        }
    }
}

/// Starts the thread with the window that hears `Muelle.ConfigChanged`
/// (class `MuelleMateWindow`, message-only, so nothing can see or click it)
/// and owns the menu. It sleeps in `GetMessageW` between messages.
pub fn start_listener(app: AppHandle) {
    let _ = APP.set(app);
    let spawned = thread::Builder::new()
        .name("mate-messages".into())
        .spawn(|| {
            if let Err(error) = listen() {
                log(&format!("ventana de mensajes: {error}"));
            }
        });
    if let Err(error) = spawned {
        log(&format!("hilo de mensajes: {error}"));
    }
}

fn listen() -> windows::core::Result<()> {
    // SAFETY: Registers and creates this thread's own windows, then runs its
    // message loop; the strings are static.
    unsafe {
        let instance = GetModuleHandleW(None)?;
        let message = RegisterWindowMessageW(dock_link::CONFIG_CHANGED);
        CONFIG_CHANGED.store(message, Ordering::Relaxed);
        for class in [dock_link::MATE_WINDOW_CLASS, MENU_CLASS] {
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(window_proc),
                hInstance: instance.into(),
                lpszClassName: class,
                ..Default::default()
            });
        }
        let listener = CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            dock_link::MATE_WINDOW_CLASS,
            w!("Muelle"),
            WINDOW_STYLE::default(),
            0,
            0,
            0,
            0,
            Some(HWND_MESSAGE),
            None,
            Some(instance.into()),
            None,
        )?;
        // An unelevated Settings can still reach an elevated Dock's
        // companions; the message carries no data.
        let _ = ChangeWindowMessageFilterEx(listener, message, MSGFLT_ALLOW, None);
        // A menu needs an owner that can come to the front, which a
        // message-only window cannot. This one is never shown.
        let owner = CreateWindowExW(
            WS_EX_TOOLWINDOW,
            MENU_CLASS,
            w!("Muelle"),
            WS_POPUP,
            0,
            0,
            0,
            0,
            None,
            None,
            Some(instance.into()),
            None,
        )?;
        MENU_OWNER.store(owner.0 as isize, Ordering::Relaxed);
        LISTENER.store(listener.0 as isize, Ordering::Relaxed);
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            DispatchMessageW(&msg);
        }
    }
    Ok(())
}

/// Takes the `MuelleMateWindow` away as this process starts to exit, so a
/// Dock starting meanwhile (restarted, or companions turned on again) does
/// not take it for companions still running.
pub fn stop_listening() {
    let listener = LISTENER.swap(0, Ordering::Relaxed);
    if listener != 0 {
        // SAFETY: Posts to our own window; its thread destroys it.
        unsafe {
            let _ = PostMessageW(
                Some(HWND(listener as *mut _)),
                WM_CLOSE,
                WPARAM(0),
                LPARAM(0),
            );
        }
    }
}

unsafe extern "system" fn window_proc(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let config_changed = CONFIG_CHANGED.load(Ordering::Relaxed);
    if config_changed != 0 && message == config_changed {
        if let Some(app) = APP.get() {
            crate::app::reload(app);
        }
        return LRESULT(0);
    }
    if message == WM_OPEN_MENU {
        if let Some(app) = APP.get() {
            show_menu(app, window, wparam.0, unpack(lparam));
        }
        return LRESULT(0);
    }
    // SAFETY: Default handling of a message for our own window.
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}

/// A screen point in one `LPARAM` (64-bit, so no coordinate is cut).
fn pack(x: i32, y: i32) -> LPARAM {
    LPARAM(((u64::from(x as u32) << 32) | u64::from(y as u32)) as isize)
}

fn unpack(lparam: LPARAM) -> (i32, i32) {
    let bits = lparam.0 as u64;
    ((bits >> 32) as u32 as i32, bits as u32 as i32)
}

/// Opens companion `index`'s menu at a screen point, on the message thread
/// (the menu runs its own loop there, never on the windows' thread).
pub fn open_menu(index: usize, x: i32, y: i32) {
    let owner = MENU_OWNER.load(Ordering::Relaxed);
    if owner == 0 {
        return;
    }
    // SAFETY: Posts plain numbers to our own window.
    unsafe {
        let _ = PostMessageW(
            Some(HWND(owner as *mut _)),
            WM_OPEN_MENU,
            WPARAM(index),
            pack(x, y),
        );
    }
}

/// The popup menu with every entry of `menu::MENU`, its submenus attached
/// (destroying it destroys them), and "Play together" and "Eat together"
/// made for `company`.
fn build_menu(spanish: bool, company: &menu::Company) -> Option<HMENU> {
    // SAFETY: Creates menus owned by the caller; the strings live through
    // each call, and a submenu that cannot be attached is destroyed.
    unsafe {
        let popup = CreatePopupMenu().ok()?;
        // The menu being filled is the last; a submenu that could not be
        // made is a null one, which takes nothing.
        let mut open = vec![popup];
        menu::walk(&mut |step| {
            let menu = open.last().copied().unwrap_or(popup);
            match step {
                Step::Item(id, item) => {
                    let label = if spanish { item.spanish } else { item.english };
                    let flags = if item.checked(company) == Some(true) {
                        MF_STRING | MF_CHECKED
                    } else {
                        MF_STRING
                    };
                    let _ = AppendMenuW(menu, flags, id, &HSTRING::from(label));
                }
                Step::Separator => {
                    let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
                }
                Step::Open(_) => open.push(CreatePopupMenu().unwrap_or_default()),
                Step::Close(submenu) => {
                    let Some(sub) = open.pop().filter(|sub| !sub.is_invalid()) else {
                        return;
                    };
                    let parent = open.last().copied().unwrap_or(popup);
                    let label = if spanish {
                        submenu.spanish
                    } else {
                        submenu.english
                    };
                    attach(parent, sub, label, false);
                }
                Step::Together(labels) => {
                    let together = menu::together(labels, company, spanish);
                    let Ok(sub) = CreatePopupMenu() else {
                        return;
                    };
                    for partner in &together.partners {
                        let Ok(games) = CreatePopupMenu() else {
                            continue;
                        };
                        for entry in &partner.entries {
                            let _ = match entry {
                                PlayEntry::Item { id, label } => {
                                    AppendMenuW(games, MF_STRING, *id, &HSTRING::from(*label))
                                }
                                PlayEntry::Separator => {
                                    AppendMenuW(games, MF_SEPARATOR, 0, PCWSTR::null())
                                }
                            };
                        }
                        attach(sub, games, &partner.label, partner.greyed);
                    }
                    attach(menu, sub, together.label, together.greyed);
                }
                Step::Meals(labels) => {
                    let meals = menu::meals(labels, company, spanish);
                    let Ok(sub) = CreatePopupMenu() else {
                        return;
                    };
                    for meal in &meals.meals {
                        let Ok(with) = CreatePopupMenu() else {
                            continue;
                        };
                        for entry in &meal.entries {
                            let _ = match entry {
                                MealEntry::Item { id, label, greyed } => AppendMenuW(
                                    with,
                                    if *greyed {
                                        MF_STRING | MF_GRAYED
                                    } else {
                                        MF_STRING
                                    },
                                    *id,
                                    &HSTRING::from(label.as_str()),
                                ),
                                MealEntry::Separator => {
                                    AppendMenuW(with, MF_SEPARATOR, 0, PCWSTR::null())
                                }
                            };
                        }
                        attach(sub, with, meal.label, meal.greyed);
                    }
                    let (id, label) = meals.surprise;
                    let _ = AppendMenuW(sub, MF_SEPARATOR, 0, PCWSTR::null());
                    let _ = AppendMenuW(sub, MF_STRING, id, &HSTRING::from(label));
                    attach(menu, sub, meals.label, meals.greyed);
                }
            }
        });
        Some(popup)
    }
}

/// Hangs submenu `sub` on `parent` under `label` (greyed: it does not
/// open), or destroys it.
///
/// # Safety
/// Both must be menus of the caller's, `sub` attached nowhere else.
unsafe fn attach(parent: HMENU, sub: HMENU, label: &str, greyed: bool) {
    let flags = if greyed {
        MF_STRING | MF_POPUP | MF_GRAYED
    } else {
        MF_STRING | MF_POPUP
    };
    // SAFETY: As the caller promises; a submenu left unattached is ours to
    // destroy.
    unsafe {
        if AppendMenuW(parent, flags, sub.0 as usize, &HSTRING::from(label)).is_err() {
            let _ = DestroyMenu(sub);
        }
    }
}

fn show_menu(app: &AppHandle, owner: HWND, index: usize, at: (i32, i32)) {
    let spanish = crate::app::spanish(app);
    let company = crate::app::company(app, index);
    apply_theme(!muelle_shell::system::uses_light_theme());
    let Some(popup) = build_menu(spanish, &company) else {
        return;
    };
    // SAFETY: The menu is ours and destroyed before returning. As for the
    // Dock's menus, the owner must be in front for a click outside to close
    // the menu.
    let chosen = unsafe {
        let previous = GetForegroundWindow();
        come_forward(owner);
        let chosen = TrackPopupMenuEx(
            popup,
            (TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON).0,
            at.0,
            at.1,
            owner,
            None,
        );
        let _ = PostMessageW(Some(owner), WM_NULL, WPARAM(0), LPARAM(0));
        let _ = DestroyMenu(popup);
        (
            usize::try_from(chosen.0).ok().and_then(menu::choice),
            previous,
        )
    };
    let (chosen, previous) = chosen;
    // Settings, once started, takes the focus itself; otherwise it goes
    // back to where it was.
    let handed_over = chosen.is_some_and(|choice| crate::app::menu_choice(app, index, choice, at));
    // SAFETY: Reads the foreground window and gives the focus back from our
    // own (invisible) window.
    unsafe {
        if !handed_over && GetForegroundWindow() == owner && !previous.is_invalid() {
            let _ = SetForegroundWindow(previous);
        }
    }
}

/// Brings the menu's owner to the front. The click that asked for the menu
/// went to the web view's own process, so Windows may refuse this process;
/// sharing input with the window in front for a moment lets it through.
///
/// # Safety
/// `owner` must be a window of the calling thread.
unsafe fn come_forward(owner: HWND) {
    // SAFETY: Calls on our own window and thread; the input attachment is
    // undone at once.
    unsafe {
        if SetForegroundWindow(owner).as_bool() {
            return;
        }
        let front = GetForegroundWindow();
        let theirs = GetWindowThreadProcessId(front, None);
        let ours = GetCurrentThreadId();
        if theirs != 0 && theirs != ours && AttachThreadInput(ours, theirs, true).as_bool() {
            let _ = SetForegroundWindow(owner);
            let _ = AttachThreadInput(ours, theirs, false);
        }
    }
}

/// Lets a program this process just started (Settings) come to the front.
pub fn allow_foreground(pid: u32) {
    // SAFETY: Grants a right; no handle or pointer involved.
    let _ = unsafe { AllowSetForegroundWindow(pid) };
}

/// Windows has no public API for dark Win32 menus; as the Dock does, this
/// uses `uxtheme.dll` functions by ordinal. Elsewhere the menu stays light.
fn apply_theme(dark: bool) {
    type SetPreferredAppMode = unsafe extern "system" fn(i32) -> i32;
    type FlushMenuThemes = unsafe extern "system" fn();
    const FORCE_DARK: i32 = 2;
    const FORCE_LIGHT: i32 = 3;
    static FUNCTIONS: OnceLock<Option<(SetPreferredAppMode, FlushMenuThemes)>> = OnceLock::new();
    let functions = FUNCTIONS.get_or_init(|| {
        // SAFETY: The functions at these ordinals have these signatures
        // since Windows 10 1903, and the library is never unloaded.
        unsafe {
            let module = LoadLibraryW(w!("uxtheme.dll")).ok()?;
            let set = GetProcAddress(module, PCSTR(135 as *const u8))?;
            let flush = GetProcAddress(module, PCSTR(136 as *const u8))?;
            Some((
                std::mem::transmute::<unsafe extern "system" fn() -> isize, SetPreferredAppMode>(
                    set,
                ),
                std::mem::transmute::<unsafe extern "system" fn() -> isize, FlushMenuThemes>(flush),
            ))
        }
    });
    if let Some((set, flush)) = functions {
        // SAFETY: Signatures checked above; both only change this process's
        // menu theme.
        unsafe {
            set(if dark { FORCE_DARK } else { FORCE_LIGHT });
            flush();
        }
    }
}

/// Makes a companion window impossible to activate, and keeps it that way
/// whatever Tauri later does to its styles. Runs on the windows' thread.
pub fn keep_unfocused(window: isize) {
    let window = HWND(window as *mut _);
    // SAFETY: Subclasses a window of this thread (Tauri's main thread, which
    // owns every companion window) and updates its own styles.
    unsafe {
        if !SetWindowSubclass(window, Some(companion_proc), SUBCLASS_ID, 0).as_bool() {
            log("no se pudo vigilar el foco de una ventana");
        }
        let style = GetWindowLongW(window, GWL_EXSTYLE) as u32;
        SetWindowLongW(
            window,
            GWL_EXSTYLE,
            ((style | KEEP.0) & !WS_EX_APPWINDOW.0) as i32,
        );
        let _ = SetWindowPos(
            window,
            None,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

/// What a companion window does differently from Tauri's windows.
unsafe extern "system" fn companion_proc(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    // SAFETY: Windows passes valid structures with these messages; the
    // calls act on this window or read the foreground window.
    unsafe {
        match message {
            // A click on the web view must not activate the window.
            WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
            // Tauri rewrites the extended style whenever a flag of its own
            // changes (click-through, for one): keep ours in.
            WM_STYLECHANGING if wparam.0 as i32 == GWL_EXSTYLE.0 => {
                let style = &mut *(lparam.0 as *mut STYLESTRUCT);
                style.styleNew = (style.styleNew | KEEP.0) & !WS_EX_APPWINDOW.0;
            }
            // Showing it (Tauri uses SW_SHOW) or moving it never activates.
            WM_WINDOWPOSCHANGING => {
                let position = &mut *(lparam.0 as *mut WINDOWPOS);
                position.flags |= SWP_NOACTIVATE;
            }
            // WebView2 can still activate the window as it takes the focus
            // on a click; hand it back to the app that had it.
            WM_ACTIVATE if wparam.0 & 0xFFFF != 0 => {
                let previous = HWND(lparam.0 as *mut _);
                let back = if !previous.is_invalid() && !desktop::is_own(previous) {
                    previous.0 as isize
                } else {
                    LAST_FRONT.load(Ordering::Relaxed)
                };
                if back != 0 {
                    let _ =
                        PostMessageW(Some(window), WM_GIVE_BACK, WPARAM(back as usize), LPARAM(0));
                }
            }
            WM_GIVE_BACK => {
                let back = HWND(wparam.0 as *mut _);
                if desktop::is_own(GetForegroundWindow())
                    && IsWindow(Some(back)).as_bool()
                    && IsWindowVisible(back).as_bool()
                {
                    let _ = SetForegroundWindow(back);
                }
                return LRESULT(0);
            }
            // The front end sizes the window in physical pixels every frame;
            // Tauri resizing it for the new screen's scale would fight that.
            // WebView2 follows the screen's scale by itself.
            WM_DPICHANGED => return LRESULT(0),
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(window, Some(companion_proc), SUBCLASS_ID);
            }
            _ => {}
        }
        DefSubclassProc(window, message, wparam, lparam)
    }
}

/// Remembers the window in front when it is not a companion, so the focus
/// has somewhere to go back to. Called with the pointer polling.
pub fn note_front() {
    // SAFETY: Reads the foreground window handle.
    let front = unsafe { GetForegroundWindow() };
    if !front.is_invalid() && !desktop::is_own(front) {
        LAST_FRONT.store(front.0 as isize, Ordering::Relaxed);
    }
}

/// Moves and sizes a companion window without activating it. The first
/// time, it also goes to the top of the always-on-top windows. Called on
/// the windows' thread, so it costs one call.
pub fn place(window: isize, x: i32, y: i32, width: i32, height: i32, first: bool) {
    let flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    // SAFETY: Positions our own window.
    unsafe {
        let _ = if first {
            SetWindowPos(
                HWND(window as *mut _),
                Some(HWND_TOPMOST),
                x,
                y,
                width,
                height,
                flags,
            )
        } else {
            SetWindowPos(
                HWND(window as *mut _),
                None,
                x,
                y,
                width,
                height,
                flags | SWP_NOZORDER,
            )
        };
    }
}

/// Puts companion `window` in front of the other companions' windows
/// (`others`) without activating it: just above the highest of them that is
/// above it, so it stays where it was among other programs' windows, and
/// stays always-on-top. Nothing moves when it is in front already. Called
/// on the windows' thread.
pub fn raise(window: isize, others: &[isize]) {
    /// A safety cap on the walk, in case the z-order changes while it runs;
    /// the walk normally stops within the few always-on-top windows.
    const LOOK: usize = 4096;
    let window = HWND(window as *mut _);
    // SAFETY: Reads the z-order and window styles, and reorders our own
    // window; a window gone meanwhile only makes a call fail.
    unsafe {
        // Walk down from the top of her band (always-on-top) and stop at the
        // first companion window: if that is her own, she is in front already.
        let Ok(mut at) = GetWindow(window, GW_HWNDFIRST) else {
            return;
        };
        let mut above: Option<HWND> = None;
        let mut highest = None;
        for _ in 0..LOOK {
            if at.is_invalid() || at == window {
                break;
            }
            if others.contains(&(at.0 as isize)) {
                highest = Some(at);
                break;
            }
            above = Some(at);
            let Ok(next) = GetWindow(at, GW_HWNDNEXT) else {
                break;
            };
            at = next;
        }
        if highest.is_none() {
            return;
        }
        // Below the window above that companion; at the very top when there
        // is none (or it is not always-on-top, which would take that away).
        let after = match above {
            Some(above) if (GetWindowLongW(above, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0) != 0 => {
                above
            }
            _ => HWND_TOPMOST,
        };
        let _ = SetWindowPos(
            window,
            Some(after),
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn points_cross_one_lparam_intact() {
        for (x, y) in [(0, 0), (-1920, 1080), (i32::MIN, i32::MAX), (3839, -2160)] {
            assert_eq!(unpack(pack(x, y)), (x, y));
        }
    }
}
