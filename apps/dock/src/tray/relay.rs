//! Live notification-icon pictures, relayed. Explorer's registry copy keeps an
//! app's first picture (OneDrive stayed drawn "offline", issue #121) and on
//! Windows 11 its notification-area interface accepts a callback but never
//! reports a change. Apps find the taskbar by its window class and send it
//! their icons, so this hidden window of that class stays first in line,
//! copies each picture and hands every message to Explorer unchanged, as
//! RetroBar's tray service does with Explorer running. Explorer still owns
//! every icon: when the relay stops, or Muelle exits or crashes, apps reach
//! Explorer directly again and nothing is lost.
//!
//! Costs: a check once a second (and when the foreground window changes)
//! that the relay is still first, and a copy of a picture each time an app
//! changes its icon.
use super::{Signal, live::Store};
use muelle_shell::{
    icons::{IconImage, icon_image_within},
    taskbar::{RELAY_PROPERTY, explorer_tray},
};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, AtomicIsize, Ordering},
    },
    time::{Duration, Instant},
};
use windows::{
    Win32::{
        Foundation::{HANDLE, HWND, LPARAM, LRESULT, RECT, WPARAM},
        System::{
            DataExchange::COPYDATASTRUCT,
            LibraryLoader::GetModuleHandleW,
            Threading::{
                GetCurrentProcessId, GetCurrentThread, SetThreadPriority,
                THREAD_PRIORITY_ABOVE_NORMAL,
            },
        },
        UI::{
            Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent},
            Shell::{SHAllocShared, SHFreeShared, SHLockShared, SHUnlockShared},
            WindowsAndMessaging::{
                ChangeWindowMessageFilterEx, CreateWindowExW, DefWindowProcW, DestroyWindow,
                DispatchMessageW, EVENT_SYSTEM_FOREGROUND, EnumThreadWindows, FindWindowExW,
                FindWindowW, GetClassNameW, GetMessageW, GetShellWindow, GetWindowRect,
                GetWindowThreadProcessId, HICON, HWND_TOPMOST, InSendMessage, KillTimer, MSG,
                MSGFLT_ALLOW, PostMessageW, PostQuitMessage, RegisterClassExW,
                RegisterWindowMessageW, RemovePropW, SMTO_ABORTIFHUNG, SMTO_BLOCK, SMTO_NORMAL,
                SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
                SendMessageTimeoutW, SendMessageW, SendNotifyMessageW, SetPropW, SetTimer,
                SetWindowPos, TranslateMessage, WINDOWPOS, WINEVENT_OUTOFCONTEXT,
                WINEVENT_SKIPOWNPROCESS, WM_CLOSE, WM_COMMAND, WM_COPYDATA, WM_DESTROY,
                WM_NCCREATE, WM_NCDESTROY, WM_SYSCOMMAND, WM_TIMER, WM_USER, WM_WINDOWPOSCHANGING,
                WNDCLASSEXW, WS_CHILD, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
                WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
            },
        },
    },
    core::{BOOL, GUID, w},
};

/// `COPYDATASTRUCT::dwData` of a `SHAppBarMessage` call.
const APPBAR_DATA: usize = 0;
/// Shell's appbar message: `APPBARDATA` in a 40-byte layout (the window
/// as a 32-bit value), the call, the memory shared for its rectangle and
/// the process that memory is opened from, 64 bytes in all.
const APPBAR_MESSAGE_SIZE: usize = 64;
/// The shared rectangle's block: the 40-byte `APPBARDATA`.
const APPBAR_SIZE: usize = 40;
const AT_SHARED: usize = 48;
const AT_SHARED_PROCESS: usize = 56;
/// `COPYDATASTRUCT::dwData` of a `Shell_NotifyIcon` call.
const TRAY_DATA: usize = 1;
/// Shell's tray message: an 8-byte header, then `NOTIFYICONDATAW` in its
/// 32-bit layout (handles as 32-bit values), 964 bytes in all.
const TRAY_DATA_SIZE: usize = 964;
const NIM_ADD: u32 = 0;
const NIM_MODIFY: u32 = 1;
const NIM_DELETE: u32 = 2;
const NIM_SETVERSION: u32 = 4;
const NIF_ICON: u32 = 0x02;
const NIF_INFO: u32 = 0x10;
const NIF_GUID: u32 = 0x20;
const AT_MESSAGE: usize = 4;
const AT_WINDOW: usize = 12;
const AT_ID: usize = 16;
const AT_FLAGS: usize = 20;
const AT_ICON: usize = 28;
const AT_GUID: usize = 944;
/// Explorer answers this one later; it is posted on, as RetroBar does.
const POSTED: u32 = WM_USER + 372;
const TIMER: usize = 1;
/// How often the relay checks that apps still reach it first.
const CHECK_MS: u32 = 1000;
/// Explorer is given as long as `Shell_NotifyIcon` itself waits.
const FORWARD_MS: u32 = 4000;
/// How long after a nudge an app's re-add counts as an answer to it.
const NUDGE_ANSWER: Duration = Duration::from_secs(10);
/// While the relay waits on Explorer, other apps' calls arrive and are
/// forwarded inside that wait. Past this many, they wait their turn instead
/// (never dropped), so a burst cannot grow the stack without bound.
const DEEPEST: u32 = 64;
/// Notification icons are small; anything larger is not one, and is not
/// even read.
const LARGEST: u32 = 256;
/// Windows asked to send their icons again, at most, per nudge.
const MOST_RECIPIENTS: usize = 256;
const CLASS: windows::core::PCWSTR = w!("Shell_TrayWnd");
const NOTIFY_CLASS: windows::core::PCWSTR = w!("TrayNotifyWnd");

/// The Explorer taskbar the apps on show were last asked for their icons
/// (0: none). Asked once per Explorer: every ask makes apps add their icons
/// again, and Explorer still has them all.
static NUDGED_FOR: AtomicIsize = AtomicIsize::new(0);

/// Lets the next relay ask again; for when live pictures are turned off and
/// the pictures it had are forgotten.
pub(super) fn forget_nudge() {
    NUDGED_FOR.store(0, Ordering::Release);
}

/// What the relay thread and the tray worker share.
#[derive(Default)]
pub(super) struct Shared {
    /// The relay window (0: none).
    window: AtomicIsize,
    /// Set once the relay is first; the worker then asks the apps on show
    /// to send their icons again, so their pictures arrive without waiting
    /// for each to change.
    ready: AtomicBool,
    /// The windows to ask, handed from the worker to the relay.
    targets: Mutex<Vec<isize>>,
}

impl Shared {
    /// Asks the apps behind `targets` for their icons, once the relay is
    /// first. True when asked.
    pub fn nudge(&self, targets: &[isize]) -> bool {
        let window = self.window.load(Ordering::Acquire);
        if targets.is_empty() || window == 0 || !self.ready.swap(false, Ordering::AcqRel) {
            return false;
        }
        if let Ok(mut pending) = self.targets.lock() {
            pending.clear();
            pending.extend_from_slice(targets);
        }
        // SAFETY: Registration of a private message name, then a post to our
        // own relay window; a closed window just drops it.
        unsafe {
            let message = RegisterWindowMessageW(w!("Muelle.TrayRelay.Nudge"));
            message != 0
                && PostMessageW(Some(HWND(window as _)), message, WPARAM(0), LPARAM(0)).is_ok()
        }
    }
}

/// One `Shell_NotifyIcon` call, as far as the relay reads it.
#[derive(Debug, PartialEq)]
struct TrayMessage {
    message: u32,
    window: isize,
    id: u32,
    flags: u32,
    icon: isize,
    guid: GUID,
}

fn read_u32(bytes: &[u8], at: usize) -> Option<u32> {
    let field = bytes.get(at..at + 4)?;
    Some(u32::from_le_bytes([field[0], field[1], field[2], field[3]]))
}

fn read_u16(bytes: &[u8], at: usize) -> Option<u16> {
    let field = bytes.get(at..at + 2)?;
    Some(u16::from_le_bytes([field[0], field[1]]))
}

/// Reads a tray message, or `None` for anything else. Handles travel as
/// 32-bit values and are sign-extended, as Windows defines them.
fn parse(bytes: &[u8]) -> Option<TrayMessage> {
    if bytes.len() < TRAY_DATA_SIZE {
        return None;
    }
    let message = read_u32(bytes, AT_MESSAGE)?;
    if message > NIM_SETVERSION {
        return None;
    }
    let flags = read_u32(bytes, AT_FLAGS)?;
    let guid = if flags & NIF_GUID == 0 {
        GUID::zeroed()
    } else {
        let tail = bytes.get(AT_GUID + 8..AT_GUID + 16)?;
        let mut data4 = [0; 8];
        data4.copy_from_slice(tail);
        GUID::from_values(
            read_u32(bytes, AT_GUID)?,
            read_u16(bytes, AT_GUID + 4)?,
            read_u16(bytes, AT_GUID + 6)?,
            data4,
        )
    };
    Some(TrayMessage {
        message,
        window: read_u32(bytes, AT_WINDOW)? as i32 as isize,
        id: read_u32(bytes, AT_ID)?,
        flags,
        icon: read_u32(bytes, AT_ICON)? as i32 as isize,
        guid,
    })
}

/// The same call as an update of an icon Explorer already has. A balloon is
/// left out: the app asked for one only if Explorer had lost its icon.
/// The memory an appbar call shares for its rectangle and the process it
/// is opened from; `None` when the call shares none or is not one Shell
/// sends.
fn appbar_shared(call: &[u8]) -> Option<(isize, u32)> {
    if call.len() != APPBAR_MESSAGE_SIZE || read_u32(call, 0)? as usize != APPBAR_SIZE {
        return None;
    }
    let shared = i64::from_le_bytes(call.get(AT_SHARED..AT_SHARED + 8)?.try_into().ok()?);
    let owner = read_u32(call, AT_SHARED_PROCESS)?;
    (shared != 0 && owner != 0).then_some((shared as isize, owner))
}

/// The same appbar call with its rectangle in `shared`, opened from
/// process `owner`.
fn with_shared(call: &[u8], shared: isize, owner: u32) -> Vec<u8> {
    let mut copy = call.to_vec();
    copy[AT_SHARED..AT_SHARED + 8].copy_from_slice(&(shared as i64).to_le_bytes());
    copy[AT_SHARED_PROCESS..AT_SHARED_PROCESS + 4].copy_from_slice(&owner.to_le_bytes());
    copy
}

fn as_modify(bytes: &[u8]) -> Option<Vec<u8>> {
    let flags = read_u32(bytes, AT_FLAGS)?;
    let mut copy = bytes.to_vec();
    copy.get_mut(AT_MESSAGE..AT_MESSAGE + 4)?
        .copy_from_slice(&NIM_MODIFY.to_le_bytes());
    copy.get_mut(AT_FLAGS..AT_FLAGS + 4)?
        .copy_from_slice(&(flags & !NIF_INFO).to_le_bytes());
    Some(copy)
}

/// Which messages go on to Explorer, as RetroBar forwards them: data,
/// commands, and every message from `WM_USER` up. The relay's own messages
/// and TaskbarCreated (Explorer's own broadcast) are handled before this.
/// A close never closes the relay nor Explorer.
fn forwarded(message: u32) -> bool {
    matches!(message, WM_COPYDATA | WM_COMMAND | WM_SYSCOMMAND) || message >= WM_USER
}

struct Context {
    store: Arc<Store>,
    signal: Signal,
    shared: Arc<Shared>,
    stop: Arc<AtomicBool>,
    taskbar_created: u32,
    close: u32,
    nudge: u32,
    relay: Cell<Option<HWND>>,
    notify: Cell<Option<HWND>>,
    first: Cell<bool>,
    started: Cell<bool>,
    destroyed: Cell<bool>,
    depth: Cell<u32>,
    warned_depth: Cell<bool>,
    warned_appbar: Cell<bool>,
    /// When the apps were last asked for their icons, and which.
    nudged: RefCell<Option<(Instant, Vec<isize>)>>,
}

thread_local! {
    static CONTEXT: RefCell<Option<Rc<Context>>> = const { RefCell::new(None) };
}

/// The relay's context, cloned out at once: forwarding can bring a nested
/// call here. `None` before creation and once the thread is ending.
fn context() -> Option<Rc<Context>> {
    CONTEXT
        .try_with(|context| context.try_borrow().ok().and_then(|c| c.clone()))
        .ok()
        .flatten()
}

impl Context {
    /// Stays first among windows of Explorer's taskbar class, so apps keep
    /// reaching the relay; also mirrors Explorer's taskbar where apps look
    /// for it.
    fn keep_first(&self, relay: HWND) {
        // SAFETY: Class lookups and z-order/position changes of our own
        // hidden window; nothing is shown or activated.
        let first = unsafe {
            let mut first = FindWindowW(CLASS, None).ok() == Some(relay);
            if !first {
                let _ = SetWindowPos(
                    relay,
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
                first = FindWindowW(CLASS, None).ok() == Some(relay);
            }
            first
        };
        if first != self.first.replace(first) {
            muelle_shell::log::line(if first {
                "bandeja: relevo de iconos activo"
            } else {
                "bandeja: otra ventana de bandeja va delante del relevo"
            });
        }
        if first && !self.started.replace(true) {
            self.shared.ready.store(true, Ordering::Release);
            self.signal.refresh();
        }
        self.mirror(relay);
    }

    /// What apps read from "the taskbar" through this window is Explorer's:
    /// its rectangle and its notification area's, for popups placed by the
    /// taskbar, and the property that routes apps' progress bars and badges.
    fn mirror(&self, relay: HWND) {
        muelle_shell::taskband::copy_to(relay);
        let Some(explorer) = explorer_tray() else {
            return;
        };
        // SAFETY: Reads of window rectangles; moves of our own hidden windows.
        unsafe {
            let mut rect = RECT::default();
            if GetWindowRect(explorer, &mut rect).is_err() {
                return;
            }
            let mut current = RECT::default();
            // Compared with where the relay is, not where it was put: anyone
            // moving "the taskbar" moves this window.
            if GetWindowRect(relay, &mut current).is_ok() && current != rect {
                let _ = SetWindowPos(
                    relay,
                    None,
                    rect.left,
                    rect.top,
                    rect.right - rect.left,
                    rect.bottom - rect.top,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
            let Some(notify) = self.notify.get() else {
                return;
            };
            let mut area = rect;
            if let Ok(window) = FindWindowExW(Some(explorer), None, NOTIFY_CLASS, None) {
                let mut found = RECT::default();
                if GetWindowRect(window, &mut found).is_ok() {
                    area = found;
                }
            }
            let mut current = RECT::default();
            if GetWindowRect(notify, &mut current).is_ok() && current != area {
                // A borderless popup: its client area starts at its corner.
                let _ = SetWindowPos(
                    notify,
                    None,
                    area.left - rect.left,
                    area.top - rect.top,
                    area.right - area.left,
                    area.bottom - area.top,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
        }
    }

    /// Keeps the picture an app just gave its icon. Read before Explorer
    /// sees the call: the app may destroy its icon as soon as it returns.
    fn capture(&self, message: &TrayMessage) {
        // Live pictures were turned off: they would outlive the store's
        // clearing and show while off.
        if self.stop.load(Ordering::SeqCst) {
            return;
        }
        let picture = match message.message {
            NIM_ADD | NIM_MODIFY if message.flags & NIF_ICON != 0 => picture(message.icon),
            NIM_DELETE => None,
            _ => return,
        };
        if self
            .store
            .put(message.guid, message.window, message.id, picture)
        {
            self.signal.images();
        }
    }

    fn answers_nudge(&self, window: isize) -> bool {
        self.nudged
            .borrow()
            .as_ref()
            .is_some_and(|(at, windows)| at.elapsed() < NUDGE_ANSWER && windows.contains(&window))
    }

    /// Asks each app the worker named to send its icons again, with the
    /// message Explorer itself sends when it starts. Once per Explorer.
    fn nudge(&self, relay: HWND) {
        let targets = self
            .shared
            .targets
            .lock()
            .map(|mut targets| std::mem::take(&mut *targets))
            .unwrap_or_default();
        self.keep_first(relay);
        if targets.is_empty() || !self.first.get() || self.taskbar_created == 0 {
            return;
        }
        let Some(explorer) = explorer_tray() else {
            return;
        };
        let explorer = explorer.0 as isize;
        if NUDGED_FOR.swap(explorer, Ordering::AcqRel) == explorer {
            return;
        }
        let windows = recipients(&targets);
        *self.nudged.borrow_mut() = Some((Instant::now(), targets));
        for window in windows {
            // SAFETY: A notification that never waits on the app.
            unsafe {
                let _ = SendNotifyMessageW(
                    HWND(window as _),
                    self.taskbar_created,
                    WPARAM(0),
                    LPARAM(0),
                );
            }
        }
    }

    /// Hands a message to Explorer as it came: a sent one is sent and
    /// Explorer's answer returned, a posted one is posted. `patient`: wait
    /// for Explorer however long it takes, as the caller would have.
    fn forward(&self, message: u32, wparam: WPARAM, lparam: LPARAM, patient: bool) -> LRESULT {
        let Some(explorer) = explorer_tray() else {
            return LRESULT(0);
        };
        // SAFETY: Same arguments as the caller gave the taskbar.
        unsafe {
            if message == POSTED || (message != WM_COPYDATA && !InSendMessage().as_bool()) {
                let _ = PostMessageW(Some(explorer), message, wparam, lparam);
                return LRESULT(0);
            }
            self.send(explorer, message, wparam, lparam, patient)
        }
    }

    /// # Safety
    /// The arguments must be valid for `message`, as a direct send needs;
    /// for WM_COPYDATA Windows copies the data again for Explorer.
    unsafe fn send(
        &self,
        target: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        patient: bool,
    ) -> LRESULT {
        let depth = self.depth.get();
        if depth >= DEEPEST && !self.warned_depth.replace(true) {
            muelle_shell::log::line("bandeja: ráfaga de mensajes; el relevo los atiende en orden");
        }
        self.depth.set(depth + 1);
        // SAFETY: Per the caller. A normal wait still takes incoming sends,
        // as SendMessage does, so Explorer can reach the relay meanwhile.
        let result = unsafe {
            if patient {
                // Appbar calls: their callers block until Explorer answers and
                // trust the answer, so a timeout must not stand in for one.
                SendMessageW(target, message, Some(wparam), Some(lparam))
            } else {
                let flags = if depth >= DEEPEST {
                    SMTO_BLOCK | SMTO_ABORTIFHUNG
                } else {
                    SMTO_NORMAL | SMTO_ABORTIFHUNG
                };
                let mut answer = 0usize;
                let delivered = SendMessageTimeoutW(
                    target,
                    message,
                    wparam,
                    lparam,
                    flags,
                    FORWARD_MS,
                    Some(&mut answer),
                );
                if delivered.0 == 0 {
                    LRESULT(0)
                } else {
                    LRESULT(answer as isize)
                }
            }
        };
        self.depth.set(depth);
        result
    }

    /// Appbar calls that answer with a rectangle (reserving a strip of the
    /// screen, asking where the taskbar is) hand it over in memory shared
    /// with the window they reach, which Explorer cannot open once the call
    /// came through the relay: the menu bar and the Dock kept no strip, so
    /// maximized windows went under them. As ManagedShell does, Explorer
    /// gets its own copy and its answer is copied back. `None`: the call
    /// shares nothing, or the copy could not be made; it goes on unchanged.
    fn forward_appbar(&self, call: &[u8], wparam: WPARAM) -> Option<LRESULT> {
        let (shared, owner) = appbar_shared(call)?;
        let explorer = explorer_tray()?;
        let mut explorer_process = 0;
        // SAFETY: A process query of a window.
        unsafe { GetWindowThreadProcessId(explorer, Some(&mut explorer_process)) };
        if explorer_process == 0 {
            return None;
        }
        // SAFETY: The caller's block is opened from the process the call
        // names and stays valid until it returns; ours is made for Explorer,
        // read back after the synchronous send and freed. Both hold
        // `APPBAR_SIZE` bytes.
        unsafe {
            let theirs = SHLockShared(HANDLE(shared as *mut _), owner);
            if theirs.is_null() {
                self.warn_appbar();
                return None;
            }
            let copy = SHAllocShared(Some(theirs), APPBAR_SIZE as u32, explorer_process);
            if copy.0.is_null() {
                let _ = SHUnlockShared(theirs);
                self.warn_appbar();
                return None;
            }
            let message = with_shared(call, copy.0 as isize, explorer_process);
            let again = COPYDATASTRUCT {
                dwData: APPBAR_DATA,
                cbData: message.len() as u32,
                lpData: message.as_ptr() as *mut _,
            };
            let result = self.send(
                explorer,
                WM_COPYDATA,
                wparam,
                LPARAM(&raw const again as isize),
                true,
            );
            let answer = SHLockShared(copy, explorer_process);
            if !answer.is_null() {
                std::ptr::copy_nonoverlapping(answer as *const u8, theirs as *mut u8, APPBAR_SIZE);
                let _ = SHUnlockShared(answer);
            }
            let _ = SHUnlockShared(theirs);
            let _ = SHFreeShared(copy, explorer_process);
            Some(result)
        }
    }

    fn warn_appbar(&self) {
        if !self.warned_appbar.replace(true) {
            muelle_shell::log::line(
                "bandeja: no se pudo copiar la memoria de una barra de aplicaciones; se reenvía sin cambios",
            );
        }
    }

    fn copy_data(&self, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        // SAFETY: For WM_COPYDATA, Windows passes a structure and data valid
        // for this call; both are only read.
        let data = unsafe { (lparam.0 as *const COPYDATASTRUCT).as_ref() };
        let patient = data.is_some_and(|data| data.dwData == APPBAR_DATA);
        let bytes = data
            .filter(|data| {
                data.dwData == TRAY_DATA
                    && data.cbData as usize >= TRAY_DATA_SIZE
                    && !data.lpData.is_null()
            })
            // SAFETY: Windows copied `cbData` bytes for this call.
            .map(|data| unsafe {
                std::slice::from_raw_parts(data.lpData as *const u8, data.cbData as usize)
            });
        let message = bytes.and_then(parse);
        if let Some(message) = &message {
            self.capture(message);
        }
        if let Some(data) = data.filter(|data| {
            data.dwData == APPBAR_DATA
                && data.cbData as usize == APPBAR_MESSAGE_SIZE
                && !data.lpData.is_null()
        }) {
            // SAFETY: Windows copied `cbData` bytes for this call.
            let call = unsafe {
                std::slice::from_raw_parts(data.lpData as *const u8, data.cbData as usize)
            };
            if let Some(result) = self.forward_appbar(call, wparam) {
                return result;
            }
        }
        let result = self.forward(WM_COPYDATA, wparam, lparam, patient);
        // An app answering the nudge adds an icon Explorer already has, which
        // Explorer refuses; it gets the update it meant instead.
        if result.0 == 0
            && let (Some(bytes), Some(message)) = (bytes, &message)
            && message.message == NIM_ADD
            && self.answers_nudge(message.window)
            && let Some(copy) = as_modify(bytes)
            && let Some(explorer) = explorer_tray()
        {
            let again = COPYDATASTRUCT {
                dwData: TRAY_DATA,
                cbData: copy.len() as u32,
                lpData: copy.as_ptr() as *mut _,
            };
            // SAFETY: `again` and `copy` outlive the synchronous send.
            return unsafe {
                self.send(
                    explorer,
                    WM_COPYDATA,
                    wparam,
                    LPARAM(&raw const again as isize),
                    false,
                )
            };
        }
        result
    }
}

/// Who hears the nudge: each icon's window and the other top-level windows
/// of its thread, as when Explorer restarts (an app may listen on another
/// window than its icon's). Never Muelle's own windows, Explorer's, or a
/// taskbar.
fn recipients(targets: &[isize]) -> Vec<isize> {
    unsafe extern "system" fn collect(window: HWND, data: LPARAM) -> BOOL {
        // SAFETY: `data` is the vector passed below, borrowed for the call.
        let list = unsafe { &mut *(data.0 as *mut Vec<isize>) };
        list.push(window.0 as isize);
        (list.len() < MOST_RECIPIENTS).into()
    }
    // SAFETY: Process, thread and class queries, and a synchronous
    // enumeration that borrows our vector only while it runs.
    unsafe {
        let own = GetCurrentProcessId();
        let mut shell = 0;
        let desktop = GetShellWindow();
        if !desktop.is_invalid() {
            GetWindowThreadProcessId(desktop, Some(&mut shell));
        }
        let mut windows = Vec::new();
        for &target in targets {
            let mut process = 0;
            let thread = GetWindowThreadProcessId(HWND(target as _), Some(&mut process));
            if thread == 0 || process == 0 || process == own || process == shell {
                continue;
            }
            windows.push(target);
            if windows.len() < MOST_RECIPIENTS {
                let _ =
                    EnumThreadWindows(thread, Some(collect), LPARAM((&raw mut windows) as isize));
            }
        }
        windows.sort_unstable();
        windows.dedup();
        windows.retain(|&window| {
            let mut class = [0u16; 32];
            let len = GetClassNameW(HWND(window as _), &mut class);
            !is_taskbar_class(&class[..len.max(0) as usize])
        });
        windows.truncate(MOST_RECIPIENTS);
        windows
    }
}

fn is_taskbar_class(class: &[u16]) -> bool {
    let class = String::from_utf16_lossy(class);
    class == "Shell_TrayWnd" || class == "Shell_SecondaryTrayWnd"
}

/// A notification icon's picture, when it is a readable icon of icon size.
fn picture(icon: isize) -> Option<IconImage> {
    if icon == 0 {
        return None;
    }
    icon_image_within(HICON(icon as _), LARGEST)
        .filter(|image| image.width >= 1 && image.height >= 1)
}

/// The mirrored notification area answers nothing itself.
unsafe extern "system" fn notify_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // SAFETY: Default handling, with the arguments Windows passed.
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}

/// The foreground changing is when Explorer brings its taskbar forward
/// (Start, the taskbar itself): the relay goes back in front at once.
unsafe extern "system" fn foreground_changed(
    _hook: HWINEVENTHOOK,
    _event: u32,
    _window: HWND,
    _object: i32,
    _child: i32,
    _thread: u32,
    _time: u32,
) {
    if let Some(context) = context()
        && let Some(relay) = context.relay.get()
        && !context.destroyed.get()
    {
        context.keep_first(relay);
    }
}

unsafe extern "system" fn relay_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match message {
        // Marked from its first message to its last, so that Muelle's own
        // lookups of Explorer's taskbar never take the relay for it.
        WM_NCCREATE => {
            // SAFETY: A property on our own window, then default handling.
            unsafe {
                let _ = SetPropW(hwnd, RELAY_PROPERTY, Some(HANDLE(1 as _)));
                return DefWindowProcW(hwnd, message, wparam, lparam);
            }
        }
        WM_NCDESTROY => {
            // SAFETY: Our own window's property, then default handling.
            unsafe {
                let _ = RemovePropW(hwnd, RELAY_PROPERTY);
                return DefWindowProcW(hwnd, message, wparam, lparam);
            }
        }
        _ => {}
    }
    let Some(context) = context() else {
        // SAFETY: Default handling for the window's own creation messages.
        return unsafe { DefWindowProcW(hwnd, message, wparam, lparam) };
    };
    match message {
        WM_COPYDATA => context.copy_data(wparam, lparam),
        WM_TIMER if wparam.0 == TIMER => {
            // Closed when stopped, and when Explorer's taskbar is gone: then
            // apps must find no taskbar, as without Muelle, until it is back.
            if context.stop.load(Ordering::SeqCst) || explorer_tray().is_none() {
                // SAFETY: Our own window, on its own thread.
                unsafe {
                    let _ = DestroyWindow(hwnd);
                }
            } else {
                context.keep_first(hwnd);
            }
            LRESULT(0)
        }
        WM_WINDOWPOSCHANGING => {
            // Never shown, whoever asks: apps hiding and showing "the taskbar"
            // by its class reach this window first.
            // SAFETY: Windows passes a valid WINDOWPOS for this message.
            if let Some(position) = unsafe { (lparam.0 as *mut WINDOWPOS).as_mut() } {
                position.flags &= !SWP_SHOWWINDOW;
            }
            unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
        }
        WM_CLOSE => LRESULT(0),
        WM_DESTROY => {
            context.destroyed.set(true);
            // SAFETY: Our own window and message loop.
            unsafe {
                let _ = KillTimer(Some(hwnd), TIMER);
                PostQuitMessage(0);
            }
            LRESULT(0)
        }
        _ if message == context.close && message != 0 => {
            // SAFETY: Our own window, on its own thread.
            unsafe {
                let _ = DestroyWindow(hwnd);
            }
            LRESULT(0)
        }
        _ if message == context.nudge && message != 0 => {
            context.nudge(hwnd);
            LRESULT(0)
        }
        _ if message == context.taskbar_created && message != 0 => {
            // Explorer restarted: its new taskbar went in front, and the apps
            // re-adding their icons may have reached it first. Asked again
            // (`NUDGED_FOR` keeps that to once per Explorer).
            context.started.set(false);
            context.keep_first(hwnd);
            LRESULT(0)
        }
        _ if forwarded(message) => context.forward(message, wparam, lparam, false),
        // SAFETY: Default handling of everything else.
        _ => unsafe { DefWindowProcW(hwnd, message, wparam, lparam) },
    }
}

/// The relay, while live pictures are on. Dropping it closes the window;
/// apps then reach Explorer directly.
pub(super) struct Relay {
    window: Arc<AtomicIsize>,
    stop: Arc<AtomicBool>,
    finished: Arc<AtomicBool>,
}

impl Relay {
    pub fn start(store: Arc<Store>, signal: Signal, shared: Arc<Shared>) -> Option<Self> {
        // Elevated, the relay would stand between ordinary apps and Explorer
        // and Windows would drop their messages to it.
        // SAFETY: Our own process id.
        if muelle_shell::launcher::process_is_elevated(unsafe { GetCurrentProcessId() }) {
            muelle_shell::log::line(
                "bandeja: Muelle corre como administrador; sin relevo de iconos",
            );
            return None;
        }
        let window = Arc::new(AtomicIsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));
        let finished = Arc::new(AtomicBool::new(false));
        let (own_window, own_stop, own_finished) = (window.clone(), stop.clone(), finished.clone());
        std::thread::Builder::new()
            .name("tray-relay".into())
            .spawn(move || {
                run(store, signal, shared, own_window, own_stop);
                own_finished.store(true, Ordering::Release);
            })
            .ok()?;
        Some(Self {
            window,
            stop,
            finished,
        })
    }

    /// False once its thread gave up (its window could not be made).
    pub fn running(&self) -> bool {
        !self.finished.load(Ordering::Acquire)
    }
}

impl Drop for Relay {
    fn drop(&mut self) {
        // Ordered with the thread's own store-then-check, so one of the two
        // always sees the other: the window is closed either way.
        self.stop.store(true, Ordering::SeqCst);
        let window = self.window.load(Ordering::SeqCst);
        if window != 0 {
            // SAFETY: A post to our own relay window; a closed one drops it.
            unsafe {
                let close = RegisterWindowMessageW(w!("Muelle.TrayRelay.Close"));
                if close != 0 {
                    let _ = PostMessageW(Some(HWND(window as _)), close, WPARAM(0), LPARAM(0));
                }
            }
        }
    }
}

static CLASSES: OnceLock<bool> = OnceLock::new();

/// The relay thread: a relay window whenever Explorer's taskbar exists,
/// until stopped.
fn run(
    store: Arc<Store>,
    signal: Signal,
    shared: Arc<Shared>,
    window: Arc<AtomicIsize>,
    stop: Arc<AtomicBool>,
) {
    // Apps wait on the relay while they set their icons: it must never be
    // the slow one, on efficiency cores or behind busy threads. It sleeps
    // otherwise.
    muelle_shell::power::set_thread_efficiency(false);
    // SAFETY: Priority and module queries for this thread and process.
    let instance = unsafe {
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
        GetModuleHandleW(None)
    };
    let Ok(instance) = instance else {
        return;
    };
    // SAFETY: Registration of this process's own classes, once.
    CLASSES.get_or_init(|| unsafe {
        let relay = RegisterClassExW(&WNDCLASSEXW {
            cbSize: size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(relay_proc),
            hInstance: instance.into(),
            lpszClassName: CLASS,
            ..Default::default()
        });
        let notify = RegisterClassExW(&WNDCLASSEXW {
            cbSize: size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(notify_proc),
            hInstance: instance.into(),
            lpszClassName: NOTIFY_CLASS,
            ..Default::default()
        });
        relay != 0 && notify != 0
    });
    while !stop.load(Ordering::SeqCst) {
        // Never a taskbar of this class before Explorer's own exists: an app
        // that waits for the taskbar must not add its icons too early.
        if explorer_tray().is_none() {
            std::thread::sleep(Duration::from_secs(1));
            continue;
        }
        if !serve(&store, &signal, &shared, &window, &stop, instance) {
            break;
        }
    }
}

/// Runs one relay window until it closes. False when it could not be made.
fn serve(
    store: &Arc<Store>,
    signal: &Signal,
    shared: &Arc<Shared>,
    window: &AtomicIsize,
    stop: &Arc<AtomicBool>,
    instance: windows::Win32::Foundation::HMODULE,
) -> bool {
    let context = Rc::new(Context {
        store: store.clone(),
        signal: signal.clone(),
        shared: shared.clone(),
        stop: stop.clone(),
        // SAFETY: Registrations of message names.
        taskbar_created: unsafe { RegisterWindowMessageW(w!("TaskbarCreated")) },
        close: unsafe { RegisterWindowMessageW(w!("Muelle.TrayRelay.Close")) },
        nudge: unsafe { RegisterWindowMessageW(w!("Muelle.TrayRelay.Nudge")) },
        relay: Cell::new(None),
        notify: Cell::new(None),
        first: Cell::new(false),
        started: Cell::new(false),
        destroyed: Cell::new(false),
        depth: Cell::new(0),
        warned_depth: Cell::new(false),
        warned_appbar: Cell::new(false),
        nudged: RefCell::new(None),
    });
    let _ = CONTEXT.try_with(|slot| *slot.borrow_mut() = Some(context.clone()));
    // SAFETY: Creation of our own hidden windows on this thread, which then
    // runs their message loop until they close.
    unsafe {
        let relay = match CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TRANSPARENT,
            CLASS,
            w!(""),
            WS_POPUP,
            0,
            0,
            0,
            0,
            None,
            None,
            Some(instance.into()),
            None,
        ) {
            Ok(relay) => relay,
            Err(error) => {
                muelle_shell::log::line(&format!(
                    "bandeja: no se pudo crear el relevo de iconos ({:?})",
                    error.code()
                ));
                let _ = CONTEXT.try_with(|slot| slot.borrow_mut().take());
                return false;
            }
        };
        context.relay.set(Some(relay));
        // Apps of lower integrity reach Explorer's taskbar; they must reach
        // the relay too, or their icons would not be added at all.
        let _ = ChangeWindowMessageFilterEx(relay, WM_COPYDATA, MSGFLT_ALLOW, None);
        context.notify.set(
            CreateWindowExW(
                Default::default(),
                NOTIFY_CLASS,
                w!(""),
                WS_CHILD,
                0,
                0,
                0,
                0,
                Some(relay),
                None,
                Some(instance.into()),
                None,
            )
            .ok(),
        );
        // Before apps can reach it: the property that routes their progress
        // bars and badges.
        muelle_shell::taskband::copy_to(relay);
        // Stored before `stop` is read, as `Relay::drop` sets `stop` before
        // reading the window: one of the two closes it.
        window.store(relay.0 as isize, Ordering::SeqCst);
        shared.window.store(relay.0 as isize, Ordering::Release);
        let mut hook = HWINEVENTHOOK::default();
        if stop.load(Ordering::SeqCst) {
            let _ = DestroyWindow(relay);
        } else {
            SetTimer(Some(relay), TIMER, CHECK_MS, None);
            hook = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                None,
                Some(foreground_changed),
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            );
            context.keep_first(relay);
        }
        // Only the relay's own end stops the loop: a quit message someone
        // else posts to "the taskbar" is ignored.
        let mut message = MSG::default();
        loop {
            match GetMessageW(&mut message, None, 0, 0).0 {
                -1 => {
                    let _ = DestroyWindow(relay);
                    break;
                }
                0 if context.destroyed.get() => break,
                0 => {}
                _ => {
                    let _ = TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
            }
        }
        if !hook.is_invalid() {
            let _ = UnhookWinEvent(hook);
        }
        let _ = shared.window.compare_exchange(
            relay.0 as isize,
            0,
            Ordering::AcqRel,
            Ordering::Acquire,
        );
        window.store(0, Ordering::SeqCst);
        let _ = CONTEXT.try_with(|slot| slot.borrow_mut().take());
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tray_data(message: u32, window: u32, id: u32, flags: u32, icon: u32) -> Vec<u8> {
        let mut bytes = vec![0; TRAY_DATA_SIZE];
        bytes[0..4].copy_from_slice(&0x3475_3423u32.to_le_bytes());
        bytes[AT_MESSAGE..AT_MESSAGE + 4].copy_from_slice(&message.to_le_bytes());
        bytes[8..12].copy_from_slice(&956u32.to_le_bytes());
        bytes[AT_WINDOW..AT_WINDOW + 4].copy_from_slice(&window.to_le_bytes());
        bytes[AT_ID..AT_ID + 4].copy_from_slice(&id.to_le_bytes());
        bytes[AT_FLAGS..AT_FLAGS + 4].copy_from_slice(&flags.to_le_bytes());
        bytes[AT_ICON..AT_ICON + 4].copy_from_slice(&icon.to_le_bytes());
        bytes
    }

    #[test]
    fn reads_a_window_identified_icon() {
        let bytes = tray_data(NIM_MODIFY, 0x0001_0234, 501, NIF_ICON | 0x1, 0x0002_0456);
        assert_eq!(
            parse(&bytes),
            Some(TrayMessage {
                message: NIM_MODIFY,
                window: 0x0001_0234,
                id: 501,
                flags: NIF_ICON | 0x1,
                icon: 0x0002_0456,
                guid: GUID::zeroed(),
            })
        );
    }

    #[test]
    fn reads_a_guid_only_when_the_call_names_one() {
        let guid = GUID::from_u128(0x1122_3344_5566_7788_99AA_BBCC_DDEE_FF00);
        let mut bytes = tray_data(NIM_ADD, 1, 2, NIF_GUID, 0);
        bytes[AT_GUID..AT_GUID + 4].copy_from_slice(&guid.data1.to_le_bytes());
        bytes[AT_GUID + 4..AT_GUID + 6].copy_from_slice(&guid.data2.to_le_bytes());
        bytes[AT_GUID + 6..AT_GUID + 8].copy_from_slice(&guid.data3.to_le_bytes());
        bytes[AT_GUID + 8..AT_GUID + 16].copy_from_slice(&guid.data4);
        assert_eq!(parse(&bytes).map(|m| m.guid), Some(guid));
        bytes[AT_FLAGS..AT_FLAGS + 4].copy_from_slice(&0u32.to_le_bytes());
        assert_eq!(parse(&bytes).map(|m| m.guid), Some(GUID::zeroed()));
    }

    #[test]
    fn handles_are_sign_extended() {
        let bytes = tray_data(NIM_MODIFY, 0xFFFF_FFF0, 1, NIF_ICON, 0x8000_0000);
        let message = parse(&bytes);
        assert_eq!(message.as_ref().map(|m| m.window), Some(-16));
        assert_eq!(message.map(|m| m.icon), Some(i32::MIN as isize));
    }

    #[test]
    fn ignores_short_data_and_unknown_calls() {
        let bytes = tray_data(NIM_ADD, 1, 1, NIF_ICON, 1);
        assert!(parse(&bytes[..TRAY_DATA_SIZE - 1]).is_none());
        assert!(parse(&tray_data(9, 1, 1, NIF_ICON, 1)).is_none());
    }

    #[test]
    fn a_refused_add_becomes_the_same_update_without_a_balloon() -> anyhow::Result<()> {
        let bytes = tray_data(NIM_ADD, 7, 3, NIF_ICON | NIF_INFO | NIF_GUID, 9);
        let copy = as_modify(&bytes).ok_or_else(|| anyhow::anyhow!("no copy"))?;
        let message = parse(&copy).ok_or_else(|| anyhow::anyhow!("unreadable copy"))?;
        assert_eq!(message.message, NIM_MODIFY);
        assert_eq!(message.flags, NIF_ICON | NIF_GUID);
        assert_eq!((message.window, message.id, message.icon), (7, 3, 9));
        assert_eq!(copy.len(), bytes.len());
        Ok(())
    }

    #[test]
    fn only_messages_meant_for_explorer_go_on() {
        assert!(forwarded(WM_COPYDATA));
        assert!(forwarded(WM_COMMAND));
        assert!(forwarded(WM_SYSCOMMAND));
        assert!(forwarded(POSTED));
        assert!(forwarded(0xC123));
        assert!(!forwarded(WM_CLOSE));
        assert!(!forwarded(WM_TIMER));
        assert!(!forwarded(WM_DESTROY));
    }

    #[test]
    fn taskbars_never_hear_the_nudge() {
        let class = |name: &str| name.encode_utf16().collect::<Vec<u16>>();
        assert!(is_taskbar_class(&class("Shell_TrayWnd")));
        assert!(is_taskbar_class(&class("Shell_SecondaryTrayWnd")));
        assert!(!is_taskbar_class(&class("OneDrive_Tray")));
    }

    fn appbar_call(shared: i64, owner: u32) -> Vec<u8> {
        let mut call = vec![0u8; APPBAR_MESSAGE_SIZE];
        call[0..4].copy_from_slice(&(APPBAR_SIZE as u32).to_le_bytes());
        call[40..44].copy_from_slice(&3u32.to_le_bytes()); // ABM_SETPOS
        call[AT_SHARED..AT_SHARED + 8].copy_from_slice(&shared.to_le_bytes());
        call[AT_SHARED_PROCESS..AT_SHARED_PROCESS + 4].copy_from_slice(&owner.to_le_bytes());
        call
    }

    #[test]
    fn reads_the_memory_an_appbar_call_shares() {
        assert_eq!(
            appbar_shared(&appbar_call(0x1a4, 4242)),
            Some((0x1a4, 4242))
        );
        // Calls without a rectangle share nothing and go on unchanged.
        assert_eq!(appbar_shared(&appbar_call(0, 4242)), None);
        // Another layout is never rewritten.
        assert_eq!(appbar_shared(&appbar_call(0x1a4, 4242)[..60]), None);
        let mut wrong = appbar_call(0x1a4, 4242);
        wrong[0..4].copy_from_slice(&48u32.to_le_bytes());
        assert_eq!(appbar_shared(&wrong), None);
    }

    #[test]
    fn explorer_gets_the_same_call_with_its_own_memory() {
        let call = appbar_call(0x1a4, 4242);
        let again = with_shared(&call, 0x2b8, 77);
        assert_eq!(appbar_shared(&again), Some((0x2b8, 77)));
        assert_eq!(again.len(), call.len());
        assert_eq!(again[..AT_SHARED], call[..AT_SHARED]);
        assert_eq!(
            again[AT_SHARED_PROCESS + 4..],
            call[AT_SHARED_PROCESS + 4..]
        );
    }
}
