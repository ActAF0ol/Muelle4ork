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
use serde_json::Value;
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, RunEvent, State, Webview, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, ipc::Response,
};

use crate::{
    characters::{self, Character, Kind},
    context::Context,
    desktop,
    geometry::{Ledge, Surfaces},
    menu::{Choice, Company, Partner},
    native,
    peers::{self, Companion, Peer, PeerStatus, SentStatus},
    places::{self, Places, SavedPlace},
    settings::{CompanionSettings, settings_of},
    typing::Typing,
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
pub const PEERS: &str = "mate://peers";
pub const SOCIAL: &str = "mate://social";
pub const TYPING: &str = "mate://typing";
pub const CONTEXT: &str = "mate://context";

/// The largest window side `place` accepts: more than any screen.
const MAX_SIDE: i32 = 8192;
/// Saved places reach the disk at most this often.
const SAVE_EVERY: Duration = Duration::from_secs(5);
/// `raise` called again sooner (every frame, say) does nothing.
const RAISE_GAP: Duration = Duration::from_millis(100);

fn log(text: &str) {
    muelle_shell::log::line(&format!("compañeros: {text}"));
}

/// Everything the commands and the watching threads share.
pub struct Mate {
    inner: Mutex<Inner>,
    /// Wakes the pointer thread when a companion comes on screen.
    pub wake: Condvar,
    /// Held (before `inner`, never after) while the peers or the context
    /// are worked out and sent, so they arrive in the order they were
    /// worked out and a window never keeps an older list.
    relay: Mutex<()>,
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
    /// What the companions may talk about, once known, and its version.
    pub context: Option<Context>,
    pub context_version: u64,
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
    /// Where she said she is (`status`), checked.
    pub status: Option<PeerStatus>,
    /// The peers list last sent.
    pub peers_sent: Option<Vec<Peer>>,
    /// The typing state last sent (by the pointer thread).
    pub typing_sent: Option<Typing>,
    /// The version of the context last sent.
    pub context_sent: Option<u64>,
    /// When `raise` last reordered (or looked at) her window.
    pub raised: Option<Instant>,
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
            status: None,
            peers_sent: None,
            typing_sent: None,
            context_sent: None,
            raised: None,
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

    fn relay(&self) -> MutexGuard<'_, ()> {
        self.relay.lock().unwrap_or_else(PoisonError::into_inner)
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

/// Tells each ready companion on screen (and the window `also`, just
/// started) which others are out, when that changed for her: every other
/// one on screen that said where she is.
pub fn share_peers(app: &AppHandle, also: Option<&str>) {
    let mate = app.state::<Mate>();
    let _order = mate.relay();
    let sends: Vec<(String, Vec<Peer>)> = {
        let mut inner = mate.lock();
        let lists: Vec<(usize, Vec<Peer>)> = {
            let out: Vec<Companion<'_>> = inner
                .slots
                .iter()
                .map(|slot| Companion {
                    index: slot.index,
                    kind: slot.character.kind,
                    name: &slot.character.name,
                    id: &slot.character.id,
                    on_screen: slot.ready && slot.on_screen(),
                    status: slot.status,
                })
                .collect();
            inner
                .slots
                .iter()
                .filter(|slot| {
                    slot.ready && (slot.on_screen() || also == Some(slot.label.as_str()))
                })
                .map(|slot| (slot.index, peers::peers_for(slot.index, &out)))
                .collect()
        };
        let mut sends = Vec::new();
        for (index, peers) in lists {
            let Some(slot) = inner.slots.iter_mut().find(|slot| slot.index == index) else {
                continue;
            };
            if slot.peers_sent.as_ref() != Some(&peers) {
                sends.push((slot.label.clone(), peers.clone()));
                slot.peers_sent = Some(peers);
            }
        }
        sends
    };
    for (label, peers) in sends {
        emit(app, &label, PEERS, peers);
    }
}

/// Keeps what the companions may talk about, if it changed, and tells
/// those on screen.
pub fn set_context(app: &AppHandle, context: Context) {
    {
        let mate = app.state::<Mate>();
        let mut inner = mate.lock();
        if inner.context == Some(context) {
            return;
        }
        inner.context = Some(context);
        inner.context_version = inner.context_version.wrapping_add(1);
    }
    share_context(app, None);
}

/// Sends the context to each ready companion on screen (and the window
/// `also`, just started) that has not had this one yet.
pub fn share_context(app: &AppHandle, also: Option<&str>) {
    let mate = app.state::<Mate>();
    let _order = mate.relay();
    let (context, labels) = {
        let mut inner = mate.lock();
        let Some(context) = inner.context else {
            return;
        };
        let version = inner.context_version;
        let mut labels = Vec::new();
        for slot in inner.slots.iter_mut().filter(|slot| {
            slot.ready
                && (slot.on_screen() || also == Some(slot.label.as_str()))
                && slot.context_sent != Some(version)
        }) {
            slot.context_sent = Some(version);
            labels.push(slot.label.clone());
        }
        (context, labels)
    };
    for label in labels {
        emit(app, &label, CONTEXT, context);
    }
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
            context: None,
            context_version: 0,
        }),
        wake: Condvar::new(),
        relay: Mutex::new(()),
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
            save,
            status,
            social,
            raise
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
        // None wanted (the last one unchecked): every window closes, and
        // the process stays, idle, until one is chosen again.
        let (away, new) = {
            let out: Vec<&str> = inner
                .slots
                .iter()
                .map(|slot| slot.character.id.as_str())
                .collect();
            let (away, new) = characters::changes(&out, &wanted);
            (away, new.into_iter().cloned().collect::<Vec<_>>())
        };
        let mut closing = Vec::new();
        let mut place = 0;
        inner.slots.retain_mut(|slot| {
            let keep = !away.contains(&place);
            place += 1;
            if !keep && let Some(window) = slot.window.take() {
                closing.push(window);
            }
            keep
        });
        let mut opening = Vec::new();
        for character in new {
            // A window just closed may still hold its label for a moment.
            let Some(index) = (0..characters::MAX_OUT).find(|index| {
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
    // A companion put away leaves the others' lists.
    share_peers(app, None);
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
    // Each window her own (0.1.63): her settings over the globals.
    let sends: Vec<(String, CompanionSettings)> = {
        let inner = mate.lock();
        inner
            .slots
            .iter()
            .filter(|slot| slot.ready)
            .map(|slot| {
                (
                    slot.label.clone(),
                    settings_of(&inner.config, &slot.character.id),
                )
            })
            .collect()
    };
    for (label, settings) in sends {
        emit(app, &label, SETTINGS, settings);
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
        Choice::Tell(_) | Choice::Play { .. } | Choice::Meal { .. } => {
            let label = app
                .state::<Mate>()
                .lock()
                .slots
                .iter()
                .find(|slot| slot.index == index && slot.ready)
                .map(|slot| slot.label.clone());
            if let (Some(label), Some(command)) = (label, choice.command()) {
                emit(app, &label, COMMAND, command);
            }
            false
        }
        Choice::Pointer => {
            toggle_pointer(app, index);
            false
        }
        Choice::Settings => open_settings(at),
        Choice::PutAway => {
            put_away();
            false
        }
    }
}

/// Who may play or eat with companion `index`, for her menu: every other
/// companion out, on any screen, by index; one can be asked once her
/// window listens, she is on screen and she plays with the others (her own
/// `social`). With her own "Play with the pointer" for its check mark.
pub fn company(app: &AppHandle, index: usize) -> Company {
    let mate = app.state::<Mate>();
    let inner = mate.lock();
    let me = inner.slots.iter().find(|slot| slot.index == index);
    let her = me.map_or_else(
        || inner.config.companion_settings_for(""),
        |slot| inner.config.companion_settings_for(&slot.character.id),
    );
    Company {
        me: me.map_or(Kind::Vrm, |slot| slot.character.kind),
        index,
        social: her.social,
        pointer: her.play,
        partners: inner
            .slots
            .iter()
            .filter(|slot| slot.index != index)
            .map(|slot| Partner {
                index: slot.index,
                kind: slot.character.kind,
                name: slot.character.name.clone(),
                ready: slot.ready
                    && slot.on_screen()
                    && inner
                        .config
                        .companion_settings_for(&slot.character.id)
                        .social,
            })
            .collect(),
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

/// Turns "Play with the pointer" on or off for companion `index` alone
/// (`companionCharacterSettings.<id>.play`, read, changed and saved under
/// the configuration's lock), tells her window at once, and lets the Dock
/// and Settings know.
fn toggle_pointer(app: &AppHandle, index: usize) {
    let mate = app.state::<Mate>();
    let (id, current) = {
        let inner = mate.lock();
        let Some(slot) = inner.slots.iter().find(|slot| slot.index == index) else {
            return;
        };
        (slot.character.id.clone(), inner.config.clone())
    };
    let saved = muelle_config::update(&muelle_config::default_path(), |saved| {
        // No file yet (started by hand): from what she lives by now, not
        // the defaults, which have companions off.
        let mut config = saved.unwrap_or(current);
        let play = !config.companion_settings_for(&id).play;
        config
            .companion_character_settings
            .entry(id.clone())
            .or_default()
            .play = Some(play);
        Ok(config)
    });
    let config = match saved {
        Ok(config) => config,
        Err(error) => {
            log(&format!("no se pudo guardar el ajuste: {error}"));
            return;
        }
    };
    let send = {
        let mut inner = mate.lock();
        inner.config = config;
        inner
            .slots
            .iter()
            .find(|slot| slot.index == index && slot.ready && slot.character.id == id)
            .map(|slot| {
                (
                    slot.label.clone(),
                    settings_of(&inner.config, &slot.character.id),
                )
            })
    };
    if let Some((label, settings)) = send {
        emit(app, &label, SETTINGS, settings);
    }
    muelle_shell::dock_link::notify_config_changed();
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
        slot.status = None;
        slot.peers_sent = None;
        slot.typing_sent = None;
        slot.context_sent = None;
        let was_catching = std::mem::replace(&mut slot.catching, false);
        let init = MateInit {
            index: slot.index,
            character: CharacterInfo {
                id: slot.character.id.clone(),
                kind: slot.character.kind,
                name: slot.character.name.clone(),
            },
            settings: settings_of(&inner.config, &slot.character.id),
            place: inner.places.places.get(&slot.character.id).copied(),
        };
        (init, was_catching)
    };
    if was_catching {
        let _ = webview.set_ignore_cursor_events(true);
    }
    // It listens already: the others out (a reloaded page also leaves
    // theirs until it says where it is), and what it may talk about.
    let app = webview.app_handle();
    share_peers(app, Some(webview.label()));
    share_context(app, Some(webview.label()));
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
        share_peers(webview.app_handle(), None);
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
    share_peers(webview.app_handle(), None);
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

/// Where she is and whether she is free, for the others: kept and passed on
/// (`mate://peers`) when it changed. At most ~4 a second per companion.
#[tauri::command]
fn status(webview: WebviewWindow, mate: State<'_, Mate>, status: SentStatus) {
    let Some(status) = status.sanitized() else {
        return;
    };
    {
        let mut inner = mate.lock();
        let Some(slot) = inner.slot_mut(webview.label()) else {
            return;
        };
        if !slot.ready || slot.status == Some(status) {
            return;
        }
        slot.status = Some(status);
    }
    share_peers(webview.app_handle(), None);
}

/// Puts her window in front of the other companions' (a hug, a kiss,
/// petting the cat) without the focus, and without moving it among other
/// programs' windows. At most every `RAISE_GAP`.
#[tauri::command]
fn raise(webview: WebviewWindow, mate: State<'_, Mate>) {
    let (window, others) = {
        let mut inner = mate.lock();
        let now = Instant::now();
        let Some(slot) = inner.slot_mut(webview.label()) else {
            return;
        };
        if !slot.on_screen()
            || slot
                .raised
                .is_some_and(|at| now.duration_since(at) < RAISE_GAP)
        {
            return;
        }
        slot.raised = Some(now);
        let window = slot.hwnd;
        let others: Vec<isize> = inner
            .slots
            .iter()
            .filter(|slot| slot.hwnd != 0 && slot.hwnd != window)
            .map(|slot| slot.hwnd)
            .collect();
        (window, others)
    };
    native::raise(window, &others);
}

/// A message for companion `to`, relayed as is (`mate://social`) when it is
/// a small tagged object for another companion out; anything else is
/// dropped without a word.
#[tauri::command]
fn social(webview: WebviewWindow, mate: State<'_, Mate>, to: usize, message: Value) {
    #[derive(Clone, Serialize)]
    struct Social {
        from: usize,
        message: Value,
    }
    if !peers::relayable(&message) {
        return;
    }
    let (from, label) = {
        let inner = mate.lock();
        let Some(from) = inner
            .slot(webview.label())
            .filter(|slot| slot.ready)
            .map(|slot| slot.index)
        else {
            return;
        };
        let Some(target) = inner
            .slots
            .iter()
            .find(|slot| slot.index == to && slot.index != from && slot.ready)
        else {
            return;
        };
        (from, target.label.clone())
    };
    emit(
        webview.app_handle(),
        &label,
        SOCIAL,
        Social { from, message },
    );
}
