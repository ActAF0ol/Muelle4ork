//! Where the user types, for the typing zone (`typing`): the system caret of
//! the window in front, or else the caret its app shows accessibility tools
//! (MSAA's `OBJID_CARET`, which Chromium and Electron apps answer). Unlike
//! the queries in `desktop`, MSAA asks the app itself, so it runs on a
//! thread of its own (`mate-caret`, asleep between questions), one question
//! at a time, and nothing waits for it. Only the caret's place is asked:
//! never the text.

use std::{
    ffi::c_void,
    ptr,
    sync::{
        Arc, Mutex, PoisonError,
        mpsc::{self, SyncSender, TrySendError},
    },
    thread,
    time::Instant,
};

use windows::{
    Win32::{
        Foundation::HWND,
        System::{
            Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize},
            Variant::{VARIANT, VT_I4},
        },
        UI::{
            Accessibility::{AccessibleObjectFromWindow, IAccessible},
            WindowsAndMessaging::{CHILDID_SELF, OBJID_CARET},
        },
    },
    core::Interface,
};

use crate::{
    desktop::{self, Front},
    geometry::Rect,
    typing::{self, CaretAsk},
};

/// The latest answer: the window asked about, its caret, and when.
type Answer = Option<(isize, Option<Rect>, Instant)>;

/// The thread that asks apps for their caret.
struct Worker {
    questions: SyncSender<isize>,
    answers: Arc<Mutex<Answer>>,
}

impl Worker {
    fn start() -> Option<Self> {
        let (questions, inbox) = mpsc::sync_channel::<isize>(1);
        let answers = Arc::new(Mutex::new(None));
        let out = Arc::clone(&answers);
        let spawned = thread::Builder::new()
            .name("mate-caret".into())
            .spawn(move || {
                // SAFETY: COM for this thread alone, for as long as it runs,
                // balanced below.
                let com = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
                // Asleep until asked; ends with the sender.
                for window in inbox {
                    let caret = if com { accessible_caret(window) } else { None };
                    *out.lock().unwrap_or_else(PoisonError::into_inner) =
                        Some((window, caret, Instant::now()));
                }
                if com {
                    // SAFETY: Balances the successful CoInitializeEx above.
                    unsafe { CoUninitialize() };
                }
            });
        match spawned {
            Ok(_) => Some(Self { questions, answers }),
            Err(error) => {
                muelle_shell::log::line(&format!("compañeros: hilo del cursor de texto: {error}"));
                None
            }
        }
    }
}

/// The caret an app shows accessibility tools, in screen pixels.
fn accessible_caret(window: isize) -> Option<Rect> {
    let mut object: *mut c_void = ptr::null_mut();
    // SAFETY: Asks for the window's caret object with the IID it is cast
    // to; the pointer is owned (and released) by `IAccessible`. The VARIANT
    // holds a plain integer, so it needs no clearing.
    unsafe {
        AccessibleObjectFromWindow(
            HWND(window as *mut _),
            OBJID_CARET.0 as u32,
            &IAccessible::IID,
            &mut object,
        )
        .ok()?;
        if object.is_null() {
            return None;
        }
        let caret = IAccessible::from_raw(object);
        let mut child = VARIANT::default();
        (*child.Anonymous.Anonymous).vt = VT_I4;
        (*child.Anonymous.Anonymous).Anonymous.lVal = CHILDID_SELF as i32;
        let (mut left, mut top, mut width, mut height) = (0, 0, 0, 0);
        caret
            .accLocation(&mut left, &mut top, &mut width, &mut height, &child)
            .ok()?;
        let rect = Rect {
            left,
            top,
            right: left.saturating_add(width.max(0)),
            bottom: top.saturating_add(height.max(0)),
        };
        typing::plausible_caret(rect).then_some(rect)
    }
}

/// What the zone finder says.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Look {
    Zone(Option<Rect>),
    /// The first answer about the window in front is on its way: keep what
    /// was known until the next look.
    Wait,
}

/// Finds the typing zone for the pointer thread, 4 times a second while the
/// user types.
pub struct Caret {
    epoch: Instant,
    ask: CaretAsk,
    worker: Option<Worker>,
    /// The worker could not start or went away: no more MSAA.
    without_worker: bool,
    /// What the last window in front was.
    front: Option<(isize, Front)>,
}

impl Caret {
    /// `epoch` is the start of the clock the times given are on.
    pub fn new(epoch: Instant) -> Self {
        Self {
            epoch,
            ask: CaretAsk::default(),
            worker: None,
            without_worker: false,
            front: None,
        }
    }

    /// Typing started again.
    pub fn new_burst(&mut self) {
        self.ask.new_burst();
    }

    /// The zone at `now`.
    pub fn zone(&mut self, now: u64) -> Look {
        let window = desktop::foreground();
        if window == 0 {
            return Look::Zone(None);
        }
        let front = match self.front {
            Some((known, front)) if known == window => front,
            _ => {
                let front = desktop::front_kind(window);
                self.front = Some((window, front));
                front
            }
        };
        if front == Front::Ignored {
            return Look::Zone(None);
        }
        let frame = desktop::frame_of(window);
        let frame_allowed = front == Front::App;
        let caret = match desktop::system_caret(window) {
            Some(caret) => Some(caret),
            None => match self.accessible(window, now) {
                Some(caret) => caret,
                None => return Look::Wait,
            },
        };
        Look::Zone(typing::zone(
            caret.map(|caret| (caret, desktop::scale_at(caret))),
            frame,
            frame_allowed,
        ))
    }

    /// The caret MSAA showed for `window`, asking again when due; `None`
    /// while waiting for the first answer about it.
    fn accessible(&mut self, window: isize, now: u64) -> Option<Option<Rect>> {
        if let Some(worker) = &self.worker {
            let answer = worker
                .answers
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .take();
            if let Some((asked, caret, at)) = answer {
                let at = at.saturating_duration_since(self.epoch).as_millis() as u64;
                self.ask.answer(asked, caret, at);
            }
        }
        let seen = self.ask.look(window, now);
        if seen.ask && self.send(window) {
            self.ask.asked(window, now);
        }
        if self.ask.waiting(window, now) {
            None
        } else {
            Some(seen.caret)
        }
    }

    /// Hands the question to the worker, starting it the first time.
    fn send(&mut self, window: isize) -> bool {
        if self.without_worker {
            return false;
        }
        if self.worker.is_none() {
            self.worker = Worker::start();
        }
        let Some(worker) = &self.worker else {
            self.without_worker = true;
            return false;
        };
        match worker.questions.try_send(window) {
            Ok(()) => true,
            // Still busy with the last one (only after it was given up on).
            Err(TrySendError::Full(_)) => false,
            Err(TrySendError::Disconnected(_)) => {
                self.worker = None;
                self.without_worker = true;
                false
            }
        }
    }
}
