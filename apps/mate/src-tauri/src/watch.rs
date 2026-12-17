//! The two threads that watch the desktop for the companions. The pointer
//! thread is the only frequent one, and it sleeps while no companion is on
//! screen; the other looks once a second.

use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

use crate::{
    alarms::{self, Minutes},
    app::{self, ALARM, CURSOR, FULLSCREEN, IDLE, MAXIMIZED, Mate},
    desktop, native, settings,
};

/// An alarm no companion could show within this long is dropped.
const ALARM_PATIENCE: Duration = Duration::from_secs(120);

/// Left-handed buttons, read once a second rather than every frame.
static SWAPPED: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
struct Pointer {
    x: i32,
    y: i32,
    buttons: u32,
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
/// when it moved or a button changed) and, at ~30 Hz, the windows they ride.
fn pointer(app: &AppHandle) {
    let mate = app.state::<Mate>();
    let mut last: Option<Pointer> = None;
    let mut tick = 0u64;
    let mut targets: Vec<String> = Vec::new();
    let mut looks = Vec::new();
    loop {
        let rate = {
            let mut inner = mate.lock();
            while !inner
                .slots
                .iter()
                .any(|slot| slot.ready && slot.on_screen())
            {
                // Asleep until a companion shows; then the pointer is new.
                last = None;
                inner = mate.wait(inner);
            }
            targets.clear();
            targets.extend(
                inner
                    .slots
                    .iter()
                    .filter(|slot| slot.ready && slot.on_screen())
                    .map(|slot| slot.label.clone()),
            );
            settings::frame_rate(&inner.config).max(1)
        };
        native::note_front();
        if let Some((x, y, buttons)) = desktop::pointer(SWAPPED.load(Ordering::Relaxed)) {
            let now = Pointer { x, y, buttons };
            if last != Some(now) {
                last = Some(now);
                for label in &targets {
                    app::emit(app, label, CURSOR, now);
                }
            }
        }
        if rate <= 30 || tick.is_multiple_of(2) {
            app::poll_follows(app, &mate, &mut looks);
        }
        tick = tick.wrapping_add(1);
        thread::sleep(Duration::from_micros(1_000_000 / u64::from(rate)));
    }
}

/// Once a second: idle time, full-screen and maximized windows on each
/// companion's screen (sent on change), alarms, and saving places.
fn seconds(app: &AppHandle) {
    let mate = app.state::<Mate>();
    let mut minutes = Minutes::default();
    loop {
        thread::sleep(Duration::from_secs(1));
        SWAPPED.store(desktop::buttons_swapped(), Ordering::Relaxed);
        let ready: Vec<(usize, isize)> = mate
            .lock()
            .slots
            .iter()
            .filter(|slot| slot.ready && slot.hwnd != 0)
            .map(|slot| (slot.index, slot.hwnd))
            .collect();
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
        app::flush_places(app, false);
    }
}
