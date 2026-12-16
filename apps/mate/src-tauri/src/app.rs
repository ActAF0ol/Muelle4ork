//! The companions' windows and what they ask of this process: the commands
//! and events of `apps/mate/src/desktop.ts`, one transparent window per
//! character (`mate-<index>`, `index.html?index=<index>`).

use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
    sync::{Condvar, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use muelle_config::{Config, Language};
use serde::Serialize;
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, RunEvent, State, Webview, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, ipc::Response,
};

use crate::{
    characters::{self, Character, Kind},
    desktop,
    geometry::{Ledge, Surfaces},
    menu::Choice,
    native,
    places::{self, Places, SavedPlace},
    watch,
};

/// Event names, as `bridge.ts` listens for them.
pub const CURSOR: &str = "mate://cursor";
pub const IDLE: &str = "mate://idle";
pub const LEDGE: &str = "mate://ledge";
pub const FULLSCREEN: &str = "mate://fullscreen";
pub const MAXIMIZED: &str = "mate://maximized";
pub const ALARM: &str = "mate://alarm";
pub const SETTINGS: &str = "mate://settings";
pub const COMMAND: &str = "mate://command";

/// The largest window side `place` accepts: more than any screen.
const MAX_SIDE: i32 = 8192;
/// Saved places reach the disk at most this often.
const SAVE_EVERY: Duration = Duration::from_secs(5);

fn log(text: &str) {
    muelle_shell::log::line(&format!("compañeros: {text}"));
}

/// Everything the commands and the watching threads share.
pub struct Mate {
    inner: Mutex<Inner>,
    /// Wakes the pointer thread when a companion comes on screen.
    pub wake: Condvar,
}

pub struct Inner {
    pub config: Config,
    pub slots: Vec<Slot>,
    pub places: Places,
    pub places_dirty: bool,
    pub places_saved: Option<Instant>,
    /// Alarms that went off before any companion was ready to show them.
    pub alarms: Vec<(Instant, String)>,
    /// Characters left out for a missing file, logged once.
    missing: Vec<String>,
}

/// One companion and its window.
pub struct Slot {
    pub index: usize,
    pub label: String,
    pub character: Character,
    pub window: Option<WebviewWindow>,
    pub hwnd: isize,
    /// The front end called `init`, so it listens for events.
    pub ready: bool,
    /// Placed at least once (until then the window stays hidden).
    pub placed: bool,
    /// The last `show` asked for it to be visible.
    pub wanted: bool,
    pub catching: bool,
    pub follow: Option<Follow>,
    /// The last values sent, so only changes go out.
    pub fullscreen: Option<bool>,
    pub maximized: Option<bool>,
}

impl Slot {
    fn new(index: usize, character: Character) -> Self {
        Self {
            index,
            label: format!("mate-{index}"),
            character,
            window: None,
            hwnd: 0,
            ready: false,
            placed: false,
            wanted: true,
            catching: false,
            follow: None,
            fullscreen: None,
            maximized: None,
        }
    }

    /// On screen now: placed and not hidden.
    pub fn on_screen(&self) -> bool {
        self.hwnd != 0 && self.placed && self.wanted
    }
}

/// A window whose top edge a companion rides.
pub struct Follow {
    pub window: isize,
    /// The top the front end believes the edge is at.
    pub at: i32,
    /// The last edge seen: `None` until the first look.
    pub last: Option<Option<Ledge>>,
}

impl Mate {
    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn wait<'a>(&self, guard: MutexGuard<'a, Inner>) -> MutexGuard<'a, Inner> {
        self.wake
            .wait(guard)
            .unwrap_or_else(PoisonError::into_inner)
    }
}

impl Inner {
    fn slot(&self, label: &str) -> Option<&Slot> {
        self.slots.iter().find(|slot| slot.label == label)
    }

    fn slot_mut(&mut self, label: &str) -> Option<&mut Slot> {
        self.slots.iter_mut().find(|slot| slot.label == label)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionSettings {
    size: f64,
    hop: bool,
    play: bool,
    nap_minutes: u8,
    tuck_when_maximized: bool,
    frame_rate: u32,
}

pub fn frame_rate(config: &Config) -> u32 {
    if config.companion_smooth { 60 } else { 30 }
}

fn settings_of(config: &Config) -> CompanionSettings {
    CompanionSettings {
        size: f64::from(config.companion_size) / 100.0,
        hop: config.companion_hop,
        play: config.companion_play,
        nap_minutes: config.companion_nap_minutes,
        tuck_when_maximized: config.companion_tuck_when_maximized,
        frame_rate: frame_rate(config),
    }
}

#[derive(Serialize)]
struct CharacterInfo {
    id: String,
    kind: Kind,
    name: String,
}

#[derive(Serialize)]
struct MateInit {
    index: usize,
    character: CharacterInfo,
    settings: CompanionSettings,
    place: Option<SavedPlace>,
}

/// Sends an event to one companion window.
pub fn emit<S: Serialize + Clone>(app: &AppHandle, label: &str, event: &str, payload: S) {
    let _ = app.emit_to(EventTarget::webview_window(label), event, payload);
}

fn load_config() -> Config {
    match muelle_config::load(&muelle_config::default_path()) {
        Ok(config) => config.unwrap_or_default(),
        Err(error) => {
            log(&format!("no se pudo leer la configuración: {error}"));
            Config::default()
        }
    }
}

/// Where built-in models are looked for: the `companions` folder beside
/// this program, and in development the repository's own copies.
fn model_folders() -> Vec<PathBuf> {
    let mut folders: Vec<PathBuf> = env::current_exe()
        .map(|exe| exe.with_file_name("companions"))
        .into_iter()
        .collect();
    if cfg!(debug_assertions) {
        folders.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../characters"));
    }
    folders
}

/// `%APPDATA%\Muelle\companions`, where the user's own models are kept.
fn user_folder() -> PathBuf {
    PathBuf::from(env::var_os("APPDATA").unwrap_or_default())
        .join("Muelle")
        .join("companions")
}

/// Runs the companions until the Dock ends or they are turned off.
pub fn run(dock: Option<native::Dock>) {
    let config = load_config();
    // The Dock starts this only while companions are on; one turned off
    // meanwhile has nothing to show. Started by hand, it runs anyway.
    if dock.is_some() && !config.companions {
        return;
    }
    log("inicio");
    let mate = Mate {
        inner: Mutex::new(Inner {
            config,
            slots: Vec::new(),
            places: places::load(&places::default_path()),
            places_dirty: false,
            places_saved: None,
            alarms: Vec::new(),
            missing: Vec::new(),
        }),
        wake: Condvar::new(),
    };
    let app = tauri::Builder::default()
        .manage(mate)
        .invoke_handler(tauri::generate_handler![
            init,
            character,
            surfaces,
            place,
            show,
            catch_pointer,
            follow,
            menu,
            save
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            native::start_listener(handle.clone());
            if let Some(dock) = dock {
                dock.exit_with(handle.clone());
            }
            sync_windows(&handle);
            watch::start(handle);
            Ok(())
        })
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|app, event| match event {
            // Closing the last companion (characters changed) is not an
            // exit: the process lives as long as companions are on.
            RunEvent::ExitRequested {
                code: None, api, ..
            } => api.prevent_exit(),
            RunEvent::Exit => flush_places(app, true),
            _ => {}
        }),
        Err(error) => log(&format!("no se pudo iniciar: {error}")),
    }
}

/// Opens and closes windows so there is one per character out.
fn sync_windows(app: &AppHandle) {
    let mate = app.state::<Mate>();
    let ids = mate.lock().config.companion_characters.clone();
    let folders = model_folders();
    let folders: Vec<&Path> = folders.iter().map(PathBuf::as_path).collect();
    let (wanted, missing) = characters::resolve(&ids, &folders, &user_folder());
    let (closing, opening) = {
        let mut inner = mate.lock();
        let missing_ids: Vec<String> = missing.iter().map(|(id, _)| id.clone()).collect();
        if missing_ids != inner.missing {
            for (id, path) in &missing {
                log(&format!("falta el modelo de {id}: {}", path.display()));
            }
            inner.missing = missing_ids;
        }
        let mut closing = Vec::new();
        inner.slots.retain_mut(|slot| {
            let keep = wanted.iter().any(|c| c.id == slot.character.id);
            if !keep && let Some(window) = slot.window.take() {
                closing.push(window);
            }
            keep
        });
        let mut opening = Vec::new();
        for character in wanted {
            if inner
                .slots
                .iter()
                .any(|slot| slot.character.id == character.id)
            {
                continue;
            }
            // A window just closed may still hold its label for a moment.
            let Some(index) = (0..64).find(|index| {
                !inner.slots.iter().any(|slot| slot.index == *index)
                    && app.get_webview_window(&format!("mate-{index}")).is_none()
            }) else {
                continue;
            };
            inner.slots.push(Slot::new(index, character.clone()));
            opening.push((index, character));
        }
        inner.slots.sort_by_key(|slot| slot.index);
        (closing, opening)
    };
    for window in closing {
        let _ = window.destroy();
    }
    for (index, character) in opening {
        let opened = open_window(app, index, &character);
        let mut inner = mate.lock();
        let slot = inner
            .slots
            .iter_mut()
            .find(|slot| slot.index == index && slot.character.id == character.id);
        match (opened, slot) {
            (Ok((window, hwnd)), Some(slot)) => {
                slot.window = Some(window);
                slot.hwnd = hwnd;
            }
            // Taken out by a reload meanwhile.
            (Ok((window, _)), None) => {
                drop(inner);
                let _ = window.destroy();
            }
            (Err(error), _) => {
                log(&format!(
                    "no se pudo abrir la ventana de {}: {error}",
                    character.id
                ));
                inner
                    .slots
                    .retain(|slot| !(slot.index == index && slot.character.id == character.id));
            }
        }
    }
}

fn open_window(
    app: &AppHandle,
    index: usize,
    character: &Character,
) -> tauri::Result<(WebviewWindow, isize)> {
    let window = WebviewWindowBuilder::new(
        app,
        format!("mate-{index}"),
        WebviewUrl::App(format!("index.html?index={index}").into()),
    )
    .title(&character.name)
    .transparent(true)
    .decorations(false)
    .shadow(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .focused(false)
    .focusable(false)
    .visible(false)
    .inner_size(160.0, 320.0)
    // Files dropped on her go to the app below, not to a web page.
    .disable_drag_drop_handler()
    .build()?;
    // Clicks pass through until the front end catches the pointer.
    window.set_ignore_cursor_events(true)?;
    let hwnd = window.hwnd()?.0 as isize;
    app.run_on_main_thread(move || native::keep_unfocused(hwnd))?;
    Ok((window, hwnd))
}

/// The configuration changed (`Muelle.ConfigChanged`): follow it. Runs on
/// the message thread.
pub fn reload(app: &AppHandle) {
    let config = match muelle_config::load(&muelle_config::default_path()) {
        Ok(config) => config.unwrap_or_default(),
        Err(error) => {
            log(&format!("no se pudo leer la configuración: {error}"));
            return;
        }
    };
    if !config.companions {
        log("desactivados; se cierran");
        native::stop_listening();
        flush_places(app, true);
        app.exit(0);
        return;
    }
    let mate = app.state::<Mate>();
    mate.lock().config = config;
    // Also when the list is the same: a user model may have arrived.
    sync_windows(app);
    let (settings, labels) = {
        let inner = mate.lock();
        let labels: Vec<String> = inner
            .slots
            .iter()
            .filter(|slot| slot.ready)
            .map(|slot| slot.label.clone())
            .collect();
        (settings_of(&inner.config), labels)
    };
    for label in labels {
        emit(app, &label, SETTINGS, settings.clone());
    }
    // The frame rate may have changed.
    mate.wake.notify_all();
}

/// Writes the saved places if they changed, at most every `SAVE_EVERY`
/// unless `now`.
pub fn flush_places(app: &AppHandle, now: bool) {
    let mate = app.state::<Mate>();
    let snapshot = {
        let mut inner = mate.lock();
        let due = now
            || inner
                .places_saved
                .is_none_or(|at| at.elapsed() >= SAVE_EVERY);
        if !inner.places_dirty || !due {
            return;
        }
        inner.places_dirty = false;
        inner.places_saved = Some(Instant::now());
        inner.places.clone()
    };
    if let Err(error) = places::save(&places::default_path(), &snapshot) {
        log(&format!("no se pudieron guardar las posiciones: {error}"));
    }
}

/// Whether the menu speaks Spanish: chosen in Settings, or Windows' own
/// language when Settings follows it.
pub fn spanish(app: &AppHandle) -> bool {
    match app.state::<Mate>().lock().config.language {
        Language::Es => true,
        Language::Auto => {
            muelle_shell::system::ui_language() == muelle_shell::system::UiLanguage::Spanish
        }
        _ => false,
    }
}

/// Does what was chosen in companion `index`'s menu. `true` when another
/// program (Settings) now takes the focus.
pub fn menu_choice(app: &AppHandle, index: usize, choice: Choice, at: (i32, i32)) -> bool {
    match choice {
        Choice::Tell(command) => {
            let label = app
                .state::<Mate>()
                .lock()
                .slots
                .iter()
                .find(|slot| slot.index == index && slot.ready)
                .map(|slot| slot.label.clone());
            if let Some(label) = label {
                emit(app, &label, COMMAND, command);
            }
            false
        }
        Choice::Settings => open_settings(at),
        Choice::PutAway => {
            put_away();
            false
        }
    }
}

/// Settings, open at the companions section on her screen, started from
/// this program's folder as the Dock starts it. `true` once started.
fn open_settings(at: (i32, i32)) -> bool {
    let started = env::current_exe().and_then(|exe| {
        Command::new(exe.with_file_name("muelle-settings.exe"))
            .args(["--section", "companions"])
            .arg(format!("--display-point={},{}", at.0, at.1))
            .spawn()
    });
    match started {
        Ok(child) => {
            native::allow_foreground(child.id());
            true
        }
        Err(error) => {
            log(&format!("no se pudo abrir Ajustes: {error}"));
            false
        }
    }
}

/// Turns companions off, as the Settings switch does; the reload that
/// follows closes this process.
fn put_away() {
    let mut patch = serde_json::Map::new();
    patch.insert("companions".into(), serde_json::Value::Bool(false));
    match muelle_config::update_preferences(&muelle_config::default_path(), patch) {
        Ok(_) => muelle_shell::dock_link::notify_config_changed(),
        Err(error) => log(&format!("no se pudo guardar el ajuste: {error}")),
    }
}

/// Looks at the windows the companions on screen follow and tells each one
/// whose ledge moved or went away. Called by the pointer thread at ~30 Hz.
pub fn poll_follows(
    app: &AppHandle,
    mate: &Mate,
    looks: &mut Vec<(usize, isize, i32, Option<Option<Ledge>>)>,
) {
    looks.clear();
    looks.extend(
        mate.lock()
            .slots
            .iter()
            .filter(|slot| slot.ready && slot.on_screen())
            .filter_map(|slot| {
                let follow = slot.follow.as_ref()?;
                Some((slot.index, follow.window, follow.at, follow.last))
            }),
    );
    if looks.is_empty() {
        return;
    }
    let mut changes: Vec<(String, Option<Ledge>)> = Vec::new();
    {
        let seen: Vec<(usize, isize, Option<Ledge>, bool)> = looks
            .iter()
            .map(|&(index, window, _at, last)| {
                let now = desktop::top_edge(window);
                let tell = match last {
                    // The first look always reports the window's whole top
                    // edge once: the front end stood on a piece of it (the
                    // part not covered) and needs the window's own ends to
                    // ride it without guessing.
                    None => true,
                    Some(last) => last != now,
                };
                (index, window, now, tell)
            })
            .collect();
        let mut inner = mate.lock();
        for (index, window, now, tell) in seen {
            let Some(slot) = inner.slots.iter_mut().find(|slot| slot.index == index) else {
                continue;
            };
            // Followed another window (or none) meanwhile.
            if slot
                .follow
                .as_ref()
                .is_none_or(|follow| follow.window != window)
            {
                continue;
            }
            if now.is_none() {
                // Gone: nothing more to follow until asked again.
                slot.follow = None;
            } else if let Some(follow) = slot.follow.as_mut() {
                follow.last = Some(now);
            }
            if tell {
                changes.push((slot.label.clone(), now));
            }
        }
    }
    for (label, ledge) in changes {
        emit(app, &label, LEDGE, ledge);
    }
}

// ------------------------------------------------------------------ commands

#[tauri::command]
fn init(webview: WebviewWindow, mate: State<'_, Mate>) -> Result<MateInit, String> {
    let (init, was_catching) = {
        let mut inner = mate.lock();
        let settings = settings_of(&inner.config);
        let inner = &mut *inner;
        let slot = inner
            .slots
            .iter_mut()
            .find(|slot| slot.label == webview.label())
            .ok_or("ventana desconocida")?;
        // A (re)loaded page starts afresh: it follows nothing, lets clicks
        // through, and is sent the current state again.
        slot.ready = true;
        slot.fullscreen = None;
        slot.maximized = None;
        slot.follow = None;
        let was_catching = std::mem::replace(&mut slot.catching, false);
        let init = MateInit {
            index: slot.index,
            character: CharacterInfo {
                id: slot.character.id.clone(),
                kind: slot.character.kind,
                name: slot.character.name.clone(),
            },
            settings,
            place: inner.places.places.get(&slot.character.id).copied(),
        };
        (init, was_catching)
    };
    if was_catching {
        let _ = webview.set_ignore_cursor_events(true);
    }
    Ok(init)
}

/// The character's model file, as raw bytes (an `ArrayBuffer` in the
/// window); empty for the cat.
#[tauri::command]
async fn character(webview: WebviewWindow, mate: State<'_, Mate>) -> Result<Response, String> {
    let model = {
        let inner = mate.lock();
        inner
            .slot(webview.label())
            .and_then(|slot| slot.character.model.clone())
    };
    let Some(path) = model else {
        return Ok(Response::new(Vec::new()));
    };
    let read = tauri::async_runtime::spawn_blocking(move || {
        characters::read_model(&path).inspect_err(|error| {
            log(&format!("no se pudo leer {}: {error}", path.display()));
        })
    })
    .await
    .map_err(|error| error.to_string())?;
    read.map(Response::new).map_err(|error| error.to_string())
}

#[tauri::command]
async fn surfaces() -> Result<Surfaces, String> {
    tauri::async_runtime::spawn_blocking(desktop::surfaces)
        .await
        .map_err(|error| error.to_string())
}

/// Runs on the windows' thread (a synchronous command), so moving the
/// window is a single call: it comes up to 60 times a second.
#[tauri::command]
fn place(webview: WebviewWindow, mate: State<'_, Mate>, x: i32, y: i32, width: i32, height: i32) {
    let (hwnd, first, show) = {
        let mut inner = mate.lock();
        let Some(slot) = inner.slot_mut(webview.label()) else {
            return;
        };
        if slot.hwnd == 0 {
            return;
        }
        let first = !slot.placed;
        slot.placed = true;
        (slot.hwnd, first, first && slot.wanted)
    };
    native::place(
        hwnd,
        x,
        y,
        width.clamp(1, MAX_SIDE),
        height.clamp(1, MAX_SIDE),
        first,
    );
    if show {
        let _ = webview.show();
        mate.wake.notify_all();
    }
}

#[tauri::command]
fn show(webview: WebviewWindow, mate: State<'_, Mate>, visible: bool) {
    let changed = {
        let mut inner = mate.lock();
        let Some(slot) = inner.slot_mut(webview.label()) else {
            return;
        };
        let was = slot.on_screen();
        slot.wanted = visible;
        was != slot.on_screen()
    };
    if !changed {
        return;
    }
    // A hidden web view stops drawing (and its animation frames) too.
    let view: &Webview = webview.as_ref();
    if visible {
        let _ = view.show();
        let _ = webview.show();
        mate.wake.notify_all();
    } else {
        let _ = webview.hide();
        let _ = view.hide();
    }
}

#[tauri::command]
fn catch_pointer(webview: WebviewWindow, mate: State<'_, Mate>, on: bool) {
    {
        let mut inner = mate.lock();
        let Some(slot) = inner.slot_mut(webview.label()) else {
            return;
        };
        if slot.catching == on {
            return;
        }
        slot.catching = on;
    }
    let _ = webview.set_ignore_cursor_events(!on);
}

#[tauri::command]
fn follow(webview: WebviewWindow, mate: State<'_, Mate>, window: Option<i64>, at: i32) {
    let mut inner = mate.lock();
    if let Some(slot) = inner.slot_mut(webview.label()) {
        slot.follow = window.filter(|&window| window != 0).map(|window| Follow {
            window: window as isize,
            at,
            last: None,
        });
    }
}

#[tauri::command]
fn menu(webview: WebviewWindow, mate: State<'_, Mate>, x: i32, y: i32) {
    let index = mate.lock().slot(webview.label()).map(|slot| slot.index);
    if let Some(index) = index {
        native::open_menu(index, x, y);
    }
}

#[tauri::command]
fn save(webview: WebviewWindow, mate: State<'_, Mate>, place: SavedPlace) {
    let Some(place) = place.sanitized() else {
        return;
    };
    let mut inner = mate.lock();
    let Some(id) = inner
        .slot(webview.label())
        .map(|slot| slot.character.id.clone())
    else {
        return;
    };
    if inner.places.places.get(&id) != Some(&place) {
        inner.places.places.insert(id, place);
        inner.places_dirty = true;
    }
}
