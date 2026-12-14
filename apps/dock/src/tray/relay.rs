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
//! Costs: a check once a second that the relay is still first, and a copy of
//! a picture each time an app changes its icon.
use super::{Signal, live::Store};
use muelle_shell::{
    icons::{IconImage, icon_image},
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
        UI::WindowsAndMessaging::{
            ChangeWindowMessageFilterEx, CreateWindowExW, DefWindowProcW, DestroyWindow,
            DispatchMessageW, EnumThreadWindows, FindWindowExW, FindWindowW, GetMessageW,
            GetWindowRect, GetWindowThreadProcessId, HICON, HWND_TOPMOST, InSendMessage, KillTimer,
            MSG, MSGFLT_ALLOW, PostMessageW, PostQuitMessage, RegisterClassExW,
            RegisterWindowMessageW, RemovePropW, SMTO_ABORTIFHUNG, SMTO_NORMAL, SWP_NOACTIVATE,
            SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SendMessageTimeoutW,
            SendNotifyMessageW, SetPropW, SetTimer, SetWindowPos, TranslateMessage, WINDOWPOS,
            WM_APP, WM_CLOSE, WM_COMMAND, WM_COPYDATA, WM_DESTROY, WM_SYSCOMMAND, WM_TIMER,
            WM_USER, WM_WINDOWPOSCHANGING, WNDCLASSEXW, WS_CHILD, WS_EX_LAYERED, WS_EX_NOACTIVATE,
            WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
        },
    },
    core::{BOOL, GUID, w},
};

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
/// Nested forwards beyond this mean a loop, never real traffic.
const DEEPEST: u32 = 16;
/// Notification icons are small; anything larger is not one.
const LARGEST: u32 = 256;
/// Windows asked to send their icons again, at most, per nudge.
const MOST_RECIPIENTS: usize = 256;
const CLASS: windows::core::PCWSTR = w!("Shell_TrayWnd");
const NOTIFY_CLASS: windows::core::PCWSTR = w!("TrayNotifyWnd");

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
    /// Asks the apps behind `targets` for their icons, once per relay start
    /// and only once the relay is first. True when asked.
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
fn as_modify(bytes: &[u8]) -> Option<Vec<u8>> {
    let flags = read_u32(bytes, AT_FLAGS)?;
    let mut copy = bytes.to_vec();
    copy.get_mut(AT_MESSAGE..AT_MESSAGE + 4)?
        .copy_from_slice(&NIM_MODIFY.to_le_bytes());
    copy.get_mut(AT_FLAGS..AT_FLAGS + 4)?
        .copy_from_slice(&(flags & !NIF_INFO).to_le_bytes());
    Some(copy)
}

/// Which messages go on to Explorer. Registered messages are left out: they
/// are broadcasts Explorer already receives itself (TaskbarCreated among
/// them), and the relay's own. A close never closes the relay nor Explorer.
fn forwarded(message: u32) -> bool {
    matches!(message, WM_COPYDATA | WM_COMMAND | WM_SYSCOMMAND)
        || (WM_USER..WM_APP).contains(&message)
}

struct Context {
    store: Arc<Store>,
    signal: Signal,
    shared: Arc<Shared>,
    stop: Arc<AtomicBool>,
    taskbar_created: u32,
    close: u32,
    nudge: u32,
    notify: Cell<Option<HWND>>,
    first: Cell<bool>,
    started: Cell<bool>,
    depth: Cell<u32>,
    rect: Cell<RECT>,
    notify_rect: Cell<RECT>,
    /// When the apps were last asked for their icons, and which.
    nudged: RefCell<Option<(Instant, Vec<isize>)>>,
}

thread_local! {
    static CONTEXT: RefCell<Option<Rc<Context>>> = const { RefCell::new(None) };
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

    /// Apps that place popups by the taskbar read its rectangle, and that of
    /// its notification area, through this window: they get Explorer's.
    fn mirror(&self, relay: HWND) {
        let Some(explorer) = explorer_tray() else {
            return;
        };
        let mut rect = RECT::default();
        // SAFETY: Reads of Explorer's window rectangles; moves of our own
        // hidden windows only.
        unsafe {
            if GetWindowRect(explorer, &mut rect).is_err() {
                return;
            }
            if self.rect.replace(rect) != rect {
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
            let local = RECT {
                left: area.left - rect.left,
                top: area.top - rect.top,
                right: area.right - rect.left,
                bottom: area.bottom - rect.top,
            };
            if self.notify_rect.replace(local) != local {
                let _ = SetWindowPos(
                    notify,
                    None,
                    local.left,
                    local.top,
                    local.right - local.left,
                    local.bottom - local.top,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
        }
    }

    /// Keeps the picture an app just gave its icon. Read before Explorer
    /// sees the call: the app may destroy its icon as soon as it returns.
    fn capture(&self, message: &TrayMessage) {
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
    /// message Explorer itself sends when it starts.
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
    /// Explorer's answer returned, a posted one is posted.
    fn forward(&self, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        let Some(explorer) = explorer_tray() else {
            return LRESULT(0);
        };
        // SAFETY: Same arguments as the caller gave the taskbar; for
        // WM_COPYDATA Windows copies the data again for Explorer.
        unsafe {
            if message == POSTED || (message != WM_COPYDATA && !InSendMessage().as_bool()) {
                let _ = PostMessageW(Some(explorer), message, wparam, lparam);
                return LRESULT(0);
            }
            if self.depth.get() >= DEEPEST {
                return LRESULT(0);
            }
            self.depth.set(self.depth.get() + 1);
            let result = send(explorer, message, wparam, lparam);
            self.depth.set(self.depth.get().saturating_sub(1));
            result
        }
    }

    fn copy_data(&self, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        // SAFETY: For WM_COPYDATA, Windows passes a structure and data valid
        // for this call; both are only read.
        let data = unsafe { (lparam.0 as *const COPYDATASTRUCT).as_ref() };
        let bytes = data
            .filter(|data| {
                data.dwData == TRAY_DATA
                    && data.cbData as usize >= TRAY_DATA_SIZE
                    && !data.lpData.is_null()
            })
            .map(|data| unsafe {
                std::slice::from_raw_parts(data.lpData as *const u8, data.cbData as usize)
            });
        let message = bytes.and_then(parse);
        if let Some(message) = &message {
            self.capture(message);
        }
        let result = self.forward(WM_COPYDATA, wparam, lparam);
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
                send(
                    explorer,
                    WM_COPYDATA,
                    wparam,
                    LPARAM(&raw const again as isize),
                )
            };
        }
        result
    }
}

/// Who hears the nudge: each icon's window and the other top-level windows
/// of its thread, as when Explorer restarts (an app may listen on another
/// window than its icon's). Never Muelle's own windows.
fn recipients(targets: &[isize]) -> Vec<isize> {
    unsafe extern "system" fn collect(window: HWND, data: LPARAM) -> BOOL {
        // SAFETY: `data` is the vector passed below, borrowed for the call.
        let list = unsafe { &mut *(data.0 as *mut Vec<isize>) };
        list.push(window.0 as isize);
        (list.len() < MOST_RECIPIENTS).into()
    }
    // SAFETY: Process and thread queries, and a synchronous enumeration
    // that borrows our vector only while it runs.
    unsafe {
        let own = GetCurrentProcessId();
        let mut windows = Vec::new();
        for &target in targets {
            let mut process = 0;
            let thread = GetWindowThreadProcessId(HWND(target as _), Some(&mut process));
            if thread == 0 || process == 0 || process == own {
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
        windows.truncate(MOST_RECIPIENTS);
        windows
    }
}

/// A notification icon's picture, when it is a readable icon of icon size.
fn picture(icon: isize) -> Option<IconImage> {
    if icon == 0 {
        return None;
    }
    icon_image(HICON(icon as _)).filter(|image| {
        (1..=LARGEST).contains(&image.width) && (1..=LARGEST).contains(&image.height)
    })
}

/// # Safety
/// The arguments must be valid for `message`, as a direct send would need.
unsafe fn send(target: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let mut answer = 0usize;
    // SAFETY: Per the caller. Incoming sends are still handled while waiting,
    // as with SendMessage, so Explorer can reach the relay meanwhile.
    let delivered = unsafe {
        SendMessageTimeoutW(
            target,
            message,
            wparam,
            lparam,
            SMTO_NORMAL | SMTO_ABORTIFHUNG,
            FORWARD_MS,
            Some(&mut answer),
        )
    };
    if delivered.0 == 0 {
        LRESULT(0)
    } else {
        LRESULT(answer as isize)
    }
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

unsafe extern "system" fn relay_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // Cloned out at once: forwarding can bring a nested call here.
    let context = CONTEXT.with(|context| context.borrow().clone());
    let Some(context) = context else {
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
            // SAFETY: Our own window and message loop.
            unsafe {
                let _ = KillTimer(Some(hwnd), TIMER);
                let _ = RemovePropW(hwnd, RELAY_PROPERTY);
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
            // Explorer restarted: its new taskbar went in front.
            context.keep_first(hwnd);
            LRESULT(0)
        }
        _ if forwarded(message) => context.forward(message, wparam, lparam),
        // SAFETY: Default handling of everything else.
        _ => unsafe { DefWindowProcW(hwnd, message, wparam, lparam) },
    }
}

/// The relay, while live pictures are on. Dropping it closes the window;
/// apps then reach Explorer directly.
pub(super) struct Relay {
    window: Arc<AtomicIsize>,
    stop: Arc<AtomicBool>,
}

impl Relay {
    pub fn start(store: Arc<Store>, signal: Signal, shared: Arc<Shared>) -> Option<Self> {
        let window = Arc::new(AtomicIsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));
        let own_window = window.clone();
        let own_stop = stop.clone();
        std::thread::Builder::new()
            .name("tray-relay".into())
            .spawn(move || run(store, signal, shared, own_window, own_stop))
            .ok()?;
        Some(Self { window, stop })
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
    // SAFETY: Creation of our own hidden windows on this thread, which then
    // runs their message loop until they close.
    unsafe {
        let context = Rc::new(Context {
            store: store.clone(),
            signal: signal.clone(),
            shared: shared.clone(),
            stop: stop.clone(),
            taskbar_created: RegisterWindowMessageW(w!("TaskbarCreated")),
            close: RegisterWindowMessageW(w!("Muelle.TrayRelay.Close")),
            nudge: RegisterWindowMessageW(w!("Muelle.TrayRelay.Nudge")),
            notify: Cell::new(None),
            first: Cell::new(false),
            started: Cell::new(false),
            depth: Cell::new(0),
            rect: Cell::new(RECT::default()),
            notify_rect: Cell::new(RECT::default()),
            nudged: RefCell::new(None),
        });
        CONTEXT.with(|slot| *slot.borrow_mut() = Some(context.clone()));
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
                CONTEXT.with(|slot| slot.borrow_mut().take());
                return false;
            }
        };
        // Marks the relay so Muelle's own lookups pass over it.
        let _ = SetPropW(relay, RELAY_PROPERTY, Some(HANDLE(1 as _)));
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
        // Stored before `stop` is read, as `Relay::drop` sets `stop` before
        // reading the window: one of the two closes it.
        window.store(relay.0 as isize, Ordering::SeqCst);
        shared.window.store(relay.0 as isize, Ordering::Release);
        if stop.load(Ordering::SeqCst) {
            let _ = DestroyWindow(relay);
        } else {
            SetTimer(Some(relay), TIMER, CHECK_MS, None);
            context.keep_first(relay);
        }
        let mut message = MSG::default();
        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
        let _ = shared.window.compare_exchange(
            relay.0 as isize,
            0,
            Ordering::AcqRel,
            Ordering::Acquire,
        );
        window.store(0, Ordering::SeqCst);
        CONTEXT.with(|slot| slot.borrow_mut().take());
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
        assert!(forwarded(POSTED));
        assert!(!forwarded(WM_CLOSE));
        assert!(!forwarded(0xC123));
        assert!(!forwarded(WM_TIMER));
    }
}
