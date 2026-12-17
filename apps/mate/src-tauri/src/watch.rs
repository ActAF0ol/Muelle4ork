//! The two threads that watch the desktop for the companions. The pointer
//! thread is the only frequent one, and it sleeps while no companion is on
//! screen; the other looks once a second.

use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

use crate::{
    alarms::{self, Minutes},
    app::{self, ALARM, CURSOR, FULLSCREEN, IDLE, MAXIMIZED, Mate, TYPING},
    caret::{Caret, Look},
    context::{AppKind, Context, WEATHER_FILE, WeatherFile},
    desktop, native, settings,
    typing::{self, Activity, Typing, ZONE_EVERY_MS},
};

/// An alarm no companion could show within this long is dropped.
const ALARM_PATIENCE: Duration = Duration::from_secs(120);
/// The context is looked at this often while a companion is on screen.
const CONTEXT_EVERY: Duration = Duration::from_secs(2);

/// Left-handed buttons, read once a second rather than every frame.
static SWAPPED: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
struct Pointer {
    x: i32,
    y: i32,
    buttons: u32,
}

/// Typing, as the pointer thread sees it: keyboard activity from the last
/// input's time and the pointer, and while it lasts the zone, looked for 4
/// times a second.
struct TypingWatch {
    epoch: Instant,
    activity: Activity,
    caret: Caret,
    /// When the zone was last looked for.
    looked: Option<u64>,
    now: Typing,
}

impl TypingWatch {
    fn new() -> Self {
        let epoch = Instant::now();
        Self {
            epoch,
            activity: Activity::default(),
            caret: Caret::new(epoch),
            looked: None,
            now: Typing::IDLE,
        }
    }

    /// Not typing, and nothing known: after the companions were away.
    fn reset(&mut self) {
        self.activity.reset();
        self.looked = None;
        self.now = Typing::IDLE;
    }

    /// One look, with the pointer just read; `on` is the avoid-typing
    /// setting (off: never typing, and nothing is looked at).
    fn look(&mut self, on: bool, pointer: Option<(i32, i32, u32)>) {
        if !on {
            self.reset();
            return;
        }
        let now = self.epoch.elapsed().as_millis() as u64;
        let was = self.activity.active();
        if !self.activity.observe(now, desktop::last_input(), pointer) {
            self.looked = None;
            self.now = Typing::IDLE;
            return;
        }
        if !was {
            self.caret.new_burst();
        }
        if self
            .looked
            .is_none_or(|at| now.saturating_sub(at) >= ZONE_EVERY_MS)
        {
            self.looked = Some(now);
            // While the app's first answer is on its way, what was known
            // stays (at the start of typing: not yet typing).
            if let Look::Zone(zone) = self.caret.zone(now) {
                self.now = Typing { active: true, zone };
            }
        }
    }
}

/// What the companions may talk about, looked at by the seconds thread.
struct ContextWatch {
    weather: WeatherFile,
    /// The app in front last seen (kept while a companion's own window is).
    app: Option<AppKind>,
}

impl ContextWatch {
    fn new() -> Self {
        Self {
            weather: WeatherFile::new(muelle_config::default_path().with_file_name(WEATHER_FILE)),
            app: None,
        }
    }

    fn look(&mut self, app_aware: bool) -> Context {
        if !app_aware {
            self.app = None;
        } else if let Some(app) = desktop::app_in_front() {
            self.app = app;
        }
        let unix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| {
                i64::try_from(since.as_secs()).unwrap_or(i64::MAX)
            });
        Context {
            app: self.app,
            weather: self.weather.weather(Instant::now(), unix),
            battery: desktop::battery(),
        }
    }
}

pub fn start(app: AppHandle) {
    SWAPPED.store(desktop::buttons_swapped(), Ordering::Relaxed);
    let frames = app.clone();
    for (name, spawned) in [
        (
            "pointer",
            thread::Builder::new()
                .name("mate-pointer".into())
                .spawn(move || pointer(&frames)),
        ),
        (
            "seconds",
            thread::Builder::new()
                .name("mate-seconds".into())
                .spawn(move || seconds(&app)),
        ),
    ] {
        if let Err(error) = spawned {
            muelle_shell::log::line(&format!("compañeros: hilo {name}: {error}"));
        }
    }
}

/// At the frame rate while a companion is on screen: the pointer (sent
/// when it moved or a button changed), typing (sent on change, a frame
/// after it is seen) and, at ~30 Hz, the windows they ride.
fn pointer(app: &AppHandle) {
    let mate = app.state::<Mate>();
    let mut last: Option<Pointer> = None;
    let mut tick = 0u64;
    let mut targets: Vec<String> = Vec::new();
    let mut looks = Vec::new();
    let mut typing = TypingWatch::new();
    let mut typed: Vec<String> = Vec::new();
    loop {
        let (rate, avoid_typing, typing_now) = {
            let mut inner = mate.lock();
            while !inner
                .slots
                .iter()
                .any(|slot| slot.ready && slot.on_screen())
            {
                // Asleep until a companion shows; then the pointer is new,
                // and so is everything typing knew.
                last = None;
                typing.reset();
                inner = mate.wait(inner);
            }
            targets.clear();
            typed.clear();
            let typing_now = typing.now;
            for slot in inner
                .slots
                .iter_mut()
                .filter(|slot| slot.ready && slot.on_screen())
            {
                targets.push(slot.label.clone());
                if typing::worth_sending(slot.typing_sent.as_ref(), &typing_now) {
                    slot.typing_sent = Some(typing_now);
                    typed.push(slot.label.clone());
                }
            }
            (
                settings::frame_rate(&inner.config).max(1),
                inner.config.companion_avoid_typing,
                typing_now,
            )
        };
        for label in &typed {
            app::emit(app, label, TYPING, typing_now);
        }
        native::note_front();
        let pointer = desktop::pointer(SWAPPED.load(Ordering::Relaxed));
        if let Some((x, y, buttons)) = pointer {
            let now = Pointer { x, y, buttons };
            if last != Some(now) {
                last = Some(now);
                for label in &targets {
                    app::emit(app, label, CURSOR, now);
                }
            }
        }
        typing.look(avoid_typing, pointer);
        if rate <= 30 || tick.is_multiple_of(2) {
            app::poll_follows(app, &mate, &mut looks);
        }
        tick = tick.wrapping_add(1);
        thread::sleep(Duration::from_micros(1_000_000 / u64::from(rate)));
    }
}

/// Once a second: idle time, full-screen and maximized windows on each
/// companion's screen (sent on change), alarms, saving places, and every
/// other second while a companion is on screen, what they may talk about.
fn seconds(app: &AppHandle) {
    let mate = app.state::<Mate>();
    let mut minutes = Minutes::default();
    let mut context = ContextWatch::new();
    // When the context was last looked at; `None` while none is shown.
    let mut context_at: Option<Instant> = None;
    loop {
        thread::sleep(Duration::from_secs(1));
        SWAPPED.store(desktop::buttons_swapped(), Ordering::Relaxed);
        let (ready, shown, app_aware) = {
            let inner = mate.lock();
            let ready: Vec<(usize, isize)> = inner
                .slots
                .iter()
                .filter(|slot| slot.ready && slot.hwnd != 0)
                .map(|slot| (slot.index, slot.hwnd))
                .collect();
            let shown = inner
                .slots
                .iter()
                .any(|slot| slot.ready && slot.on_screen());
            (ready, shown, inner.config.companion_app_aware)
        };
        let (stamp, weekday, minute) = desktop::local_minute();
        let new_minute = minutes.is_new(stamp);

        // Measured without the lock: these walk the desktop's windows.
        let mut states = Vec::with_capacity(ready.len());
        if !ready.is_empty() {
            let maximized = desktop::maximized_monitors();
            let mut fullscreen: Vec<(isize, bool)> = Vec::new();
            for &(index, hwnd) in &ready {
                let Some((monitor, bounds)) = desktop::monitor_of(hwnd) else {
                    continue;
                };
                let covered = match fullscreen.iter().find(|(m, _)| *m == monitor) {
                    Some(&(_, covered)) => covered,
                    None => {
                        let covered = desktop::fullscreen_on(bounds);
                        fullscreen.push((monitor, covered));
                        covered
                    }
                };
                states.push((index, covered, maximized.contains(&monitor)));
            }
        }
        let idle = if ready.is_empty() {
            0
        } else {
            desktop::idle_seconds()
        };

        let mut events: Vec<(String, &'static str, Value)> = Vec::new();
        {
            let mut inner = mate.lock();
            let inner = &mut *inner;
            if new_minute {
                let now = Instant::now();
                inner.alarms.extend(
                    alarms::due(&inner.config.companion_alarms, weekday, minute)
                        .map(|alarm| (now, alarm.label.clone())),
                );
            }
            for (index, covered, maximized) in states {
                let Some(slot) = inner
                    .slots
                    .iter_mut()
                    .find(|slot| slot.index == index && slot.ready)
                else {
                    continue;
                };
                if slot.fullscreen != Some(covered) {
                    slot.fullscreen = Some(covered);
                    events.push((slot.label.clone(), FULLSCREEN, Value::Bool(covered)));
                }
                if slot.maximized != Some(maximized) {
                    slot.maximized = Some(maximized);
                    events.push((slot.label.clone(), MAXIMIZED, Value::Bool(maximized)));
                }
            }
            for slot in inner
                .slots
                .iter()
                .filter(|slot| slot.ready && slot.on_screen())
            {
                events.push((slot.label.clone(), IDLE, json!(idle)));
            }
            // Alarms go to the first companion out, once it listens.
            inner.alarms.retain(|(at, _)| at.elapsed() < ALARM_PATIENCE);
            if let Some(first) = inner
                .slots
                .iter()
                .filter(|slot| slot.ready)
                .min_by_key(|slot| slot.index)
            {
                for (_, label) in inner.alarms.drain(..) {
                    events.push((first.label.clone(), ALARM, json!({ "label": label })));
                }
            }
        }
        for (label, event, payload) in events {
            app::emit(app, &label, event, payload);
        }
        if shown {
            // Leeway for the sleep running a little short.
            if context_at
                .is_none_or(|at| at.elapsed() + Duration::from_millis(100) >= CONTEXT_EVERY)
            {
                context_at = Some(Instant::now());
                app::set_context(app, context.look(app_aware));
            }
            // Also to one just shown or started.
            app::share_context(app, None);
        } else {
            context_at = None;
        }
        app::flush_places(app, false);
    }
}
