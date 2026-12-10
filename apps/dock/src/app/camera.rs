//! The camera's lifecycle: one worker at a time fetching snapshots, from
//! the console on this network or through ui.com, only while the tile or
//! the window shows and the PC is awake and unlocked; the schedule; and what
//! the tile, its preview and the window ask for. Drawing never waits on the
//! network: results arrive by message.
use super::{
    App, HIDE_DELAY_MS, HIDE_TIMER, MAIN_WINDOW, MenuItem, MenuRequest, MenuTarget, Outside,
};
use crate::{
    camera::{
        self, Shot, Status, View,
        preview::{self, Preview},
        window::{self, Window},
    },
    menu,
    shell_work::SettingsCard,
    weather::{Card, Key, event},
};
use anyhow::Result;
use muelle_config::CameraRoute;
use muelle_protect::{Client, Error, Fingerprint, Trust};
use muelle_shell::{
    credentials::{self, PROTECT_KEY, UI_KEY},
    icons::IconImage,
    power,
};
use std::{
    rc::Rc,
    sync::{Arc, Mutex, PoisonError, atomic::Ordering},
    thread,
    time::{Duration, Instant},
};
use windows::Win32::{
    Foundation::{HWND, LPARAM, POINT, RECT, WPARAM},
    UI::WindowsAndMessaging::{GetWindowRect, KillTimer, PostMessageW, SetTimer, WM_APP},
};

/// A snapshot arrived, or failed to.
pub(super) const READY: u32 = WM_APP + 120;
/// The camera window told something (`window::action`).
pub(super) const WINDOW_EVENT: u32 = WM_APP + 121;
/// The next snapshot is due.
pub(super) const TIMER: usize = super::CAMERA_TIMER;
/// The pointer left the tile and the preview a moment ago.
pub(super) const HOVER_TIMER: usize = super::CAMERA_HOVER_TIMER;
/// The preview has shrunk back into the tile.
pub(super) const SHRINK_TIMER: usize = super::CAMERA_SHRINK_TIMER;

const OPEN_WINDOW: u32 = 1;
const REFRESH: u32 = 2;
const SETTINGS: u32 = 3;
const REMOVE: u32 = 4;

/// How long after the pointer leaves the preview shrinks back, so passing
/// between the tile and the preview doesn't flicker it.
const LEAVE_DELAY_MS: u32 = 300;
/// A snapshot older than this is fetched again when the pointer arrives.
const STALE_ON_HOVER: Duration = Duration::from_secs(10);
/// The least time between two requests, whatever asks for them.
const LEAST_GAP: Duration = Duration::from_secs(3);
/// How long after waking or unlocking the first snapshot is asked for:
/// the network comes back first.
const WAKE_DELAY: Duration = Duration::from_secs(3);
/// A request not back by then is given up on (the client's own limit is
/// 20 s, 30 s through ui.com): the next may start, and waits for the
/// console behind it.
const LOST_AFTER: Duration = Duration::from_secs(45);
/// The longest side a snapshot is kept at, and the most pixels one may have.
const LONGEST_SIDE: u32 = 1280;
const MOST_PIXELS: u64 = 64_000_000;

/// When to ask again after `failures` failed requests in a row: from 10 s,
/// doubling, up to 5 minutes or the chosen interval if that is longer.
fn retry_after(interval: Duration, failures: u32) -> Duration {
    let backoff = Duration::from_secs(10).saturating_mul(1 << failures.saturating_sub(1).min(8));
    backoff.min(interval.max(Duration::from_secs(300)))
}

/// Where requests go.
#[derive(Clone, PartialEq, Eq, Debug)]
enum Place {
    /// The console on this network, its certificate pinned.
    Local {
        console: String,
        certificate: String,
    },
    /// The console with this id, through ui.com's connector.
    Cloud { host: String },
}

/// What a request asks with; a change starts the camera over.
#[derive(Clone, PartialEq, Eq, Debug)]
struct Setup {
    place: Place,
    camera: String,
}

/// The console client the worker keeps between requests, for the setup
/// and key it was made with.
struct Connection {
    setup: Setup,
    key: String,
    client: Client,
}

enum Outcome {
    Picture(IconImage),
    /// No API key in Credential Manager.
    NoKey,
    Failed(Error),
}

/// Results with the generation each was asked in. A queue, not one slot:
/// a request from before a settings change or sleep can finish after the
/// one that replaced it, and must not overwrite that one's result.
type Mailbox = Arc<Mutex<Vec<(u64, Outcome)>>>;

#[derive(Default)]
pub(super) struct State {
    card: Option<Card>,
    preview: Option<Preview>,
    window: Option<Window>,
    /// The setup the state is for; `None` inside while not set up.
    configured: Option<Option<Setup>>,
    shot: Option<Rc<Shot>>,
    status: Option<Status>,
    shots: u64,
    /// Results of requests made before this changed are dropped.
    generation: u64,
    mailbox: Mailbox,
    connection: Arc<Mutex<Option<Connection>>>,
    /// The request in flight, since when.
    pending: Option<Instant>,
    last_attempt: Option<Instant>,
    last_picture: Option<Instant>,
    failures: u32,
    /// Ask as soon as `not_before` and the least gap allow.
    asap: bool,
    not_before: Option<Instant>,
    due: Option<Instant>,
    tile_hover: bool,
    preview_hover: bool,
    /// The tile failed to draw: not again before then.
    draw_retry: Option<Instant>,
}

pub(crate) fn window_signal(source: HWND, action: usize) {
    // Posted, so the window's procedure never re-enters the app.
    // SAFETY: Posting to our own main window.
    unsafe {
        let _ = PostMessageW(
            Some(HWND(MAIN_WINDOW.load(Ordering::Relaxed) as *mut _)),
            WINDOW_EVENT,
            WPARAM(action),
            LPARAM(source.0 as isize),
        );
    }
}

/// One request, on the worker: the snapshot, decoded.
fn fetch(slot: &Mutex<Option<Connection>>, setup: &Setup) -> Outcome {
    // Each way has its own key: the console's, or the ui.com account's.
    let target = match setup.place {
        Place::Local { .. } => PROTECT_KEY,
        Place::Cloud { .. } => UI_KEY,
    };
    let Some(key) = credentials::read(target) else {
        return Outcome::NoKey;
    };
    let mut slot = slot.lock().unwrap_or_else(PoisonError::into_inner);
    // The key can change in Settings without any other setting changing.
    if !slot
        .as_ref()
        .is_some_and(|kept| kept.setup == *setup && kept.key == key)
    {
        *slot = None;
        let client = match &setup.place {
            Place::Local {
                console,
                certificate,
            } => {
                let Some(pin) = Fingerprint::parse(certificate) else {
                    return Outcome::Failed(Error::CertificateChanged);
                };
                Client::new(console, &key, Trust::Pinned(pin))
            }
            Place::Cloud { host } => Client::cloud(host, &key),
        };
        match client {
            Ok(client) => {
                *slot = Some(Connection {
                    setup: setup.clone(),
                    key,
                    client,
                });
            }
            Err(error) => return Outcome::Failed(error),
        }
    }
    let Some(connection) = slot.as_ref() else {
        return Outcome::Failed(Error::Unexpected(0));
    };
    match connection.client.snapshot(&setup.camera) {
        Ok(snapshot) => {
            drop(slot);
            decode(&snapshot.bytes).map_or(Outcome::Failed(Error::Payload), Outcome::Picture)
        }
        Err(error) => {
            if matches!(error, Error::Unauthorized | Error::CertificateChanged) {
                // Made again, with whatever key is saved then.
                *slot = None;
            }
            Outcome::Failed(error)
        }
    }
}

fn decode(bytes: &[u8]) -> Option<IconImage> {
    use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize};
    // SAFETY: This worker's own apartment, balanced when it was joined.
    let joined = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
    let image = muelle_shell::imagery::decode_photo(bytes, LONGEST_SIDE, MOST_PIXELS);
    if joined {
        // SAFETY: Balances the successful call above.
        unsafe { CoUninitialize() };
    }
    image
}

/// How a failed request shows.
fn status_of(error: &Error) -> Status {
    match error {
        Error::Address => Status::Setup,
        Error::Key | Error::Unauthorized => Status::Unauthorized,
        Error::CertificateChanged => Status::Certificate,
        Error::NotFound => Status::Missing,
        Error::Offline => Status::Offline,
        Error::Unexpected(_) | Error::Payload => Status::Unexpected,
    }
}

fn top_center(r: RECT) -> POINT {
    POINT {
        x: (r.left + r.right) / 2,
        y: r.top,
    }
}

impl App {
    pub(super) fn camera_card(&self) -> Option<&Card> {
        self.camera.card.as_ref()
    }

    pub(super) fn is_camera_preview(&self, source: HWND) -> bool {
        self.camera
            .preview
            .as_ref()
            .is_some_and(|preview| preview.hwnd() == source)
    }

    pub(super) fn camera_holds_open(&self) -> bool {
        self.camera.tile_hover || self.camera.preview_hover
    }

    fn camera_setup(&self) -> Option<Setup> {
        let config = &self.config;
        if !config.camera_ready() {
            return None;
        }
        let place = match config.camera_route {
            CameraRoute::Local => Place::Local {
                console: config.camera_console.clone()?,
                certificate: config.camera_certificate.clone()?,
            },
            CameraRoute::Cloud => Place::Cloud {
                host: config.camera_host.clone()?,
            },
        };
        Some(Setup {
            place,
            camera: config.camera_id.clone()?,
        })
    }

    fn camera_view(&self) -> View {
        View {
            shot: self.camera.shot.clone(),
            status: self.camera.status.unwrap_or(Status::Setup),
            name: self.config.camera_name.clone().unwrap_or_default(),
            language: crate::strings::language(),
            cloud: self.config.camera_route == CameraRoute::Cloud,
        }
    }

    /// A snapshot is on its way, or asked for and about to be.
    fn camera_busy(&self) -> bool {
        self.camera.pending.is_some() || (self.camera.asap && self.camera_wanted())
    }

    /// Starts over when the way to the console, its certificate or the
    /// camera changed.
    fn camera_configure(&mut self) {
        let setup = self.camera_setup();
        if self.camera.configured.as_ref() == Some(&setup) {
            return;
        }
        // Protect's camera ids are its own, whichever way the console is
        // reached: switching between this network and ui.com keeps the
        // last picture.
        let same_camera = self
            .camera
            .configured
            .as_ref()
            .and_then(Option::as_ref)
            .zip(setup.as_ref())
            .is_some_and(|(old, new)| old.camera == new.camera);
        if !same_camera {
            // Another camera's picture would be wrong, even for a moment.
            self.camera.shot = None;
            self.camera.last_picture = None;
        }
        self.camera.generation = self.camera.generation.wrapping_add(1);
        self.camera.pending = None;
        self.camera.failures = 0;
        self.camera.last_attempt = None;
        self.camera.asap = true;
        self.camera.status = Some(if setup.is_some() {
            if self.camera.shot.is_some() {
                Status::Fresh
            } else {
                Status::Connecting
            }
        } else {
            Status::Setup
        });
        self.camera.configured = Some(setup);
    }

    /// Settings saved something: an answer only Settings could give may
    /// have come, such as a new key with all else the same.
    pub(super) fn camera_settings_saved(&mut self) {
        if self
            .camera
            .status
            .is_some_and(|status| status.needs_settings() || status == Status::Unexpected)
        {
            self.camera.failures = 0;
            self.camera.asap = true;
            self.camera_schedule();
        }
    }

    /// Whether snapshots are wanted now: the camera is set up, something
    /// shows it, and nobody is away.
    fn camera_wanted(&self) -> bool {
        self.config.camera_ready()
            && !self.weather_paused()
            && (self.camera.card.is_some() || self.camera.window.is_some())
    }

    /// The tile, the preview and the window, as the Dock now is; called
    /// with the other cards on every Dock frame.
    pub(super) fn sync_camera(&mut self) {
        self.camera_configure();
        self.sync_camera_card();
        let view = self.camera_view();
        if let Some(preview) = &mut self.camera.preview
            && let Err(error) = preview.update(&self.gfx, &view)
        {
            muelle_shell::log::line(&format!("vista previa de la cámara: {error:#}"));
            self.camera.preview = None;
        }
        if let Some(window) = &mut self.camera.window
            && let Err(error) = window.update(&self.gfx, &view)
        {
            crate::recovery::graphics_error(&error);
            muelle_shell::log::line(&format!("ventana de la cámara: {error:#}"));
        }
        // The refresh symbols turn while a snapshot is on its way; a
        // failure there costs only the turning.
        let busy = self.camera_busy();
        if let Some(preview) = &mut self.camera.preview
            && let Err(error) = preview.set_busy(busy)
        {
            muelle_shell::log::line(&format!("vista previa de la cámara: {error:#}"));
        }
        if let Some(window) = &mut self.camera.window
            && let Err(error) = window.set_busy(busy)
        {
            muelle_shell::log::line(&format!("ventana de la cámara: {error:#}"));
        }
        self.camera_schedule();
    }

    /// The refresh button or "Refresh now": a snapshot as soon as the
    /// least gap between requests allows, even after a problem only
    /// Settings could solve. One already on its way is answer enough.
    fn camera_refresh_now(&mut self) {
        if self.camera.pending.is_none() {
            self.camera.asap = true;
            self.camera.failures = 0;
        }
        self.sync_camera();
    }

    fn sync_camera_card(&mut self) {
        let shown = self.config.dock_camera && self.cards_allowed();
        let Some(stage) = self.stage.as_ref().filter(|_| shown) else {
            self.suspend_camera_card();
            return;
        };
        let Some(placement) = stage.camera_place else {
            self.suspend_camera_card();
            return;
        };
        let view = self.camera_view();
        let key = Key {
            placement,
            screen: stage.key.screen,
            look: stage.key.look,
            scale: stage.scale,
            revision: view.revision(),
            language: view.language,
            temperature_unit: self.config.weather_temperature_unit,
        };
        if key.visible_bounds().is_none() {
            self.suspend_camera_card();
            return;
        }
        let tile = camera::Tile(&view);
        let redraw = !self
            .camera
            .card
            .as_ref()
            .is_some_and(|card| card.key.same_surface(key));
        let result = match &mut self.camera.card {
            // Moving with the Dock: nothing is drawn.
            Some(card) if card.key.same_surface(key) => card.reposition(key),
            _ if self
                .camera
                .draw_retry
                .is_some_and(|after| Instant::now() < after) =>
            {
                return;
            }
            Some(card) => card.update(&self.gfx, key, &tile),
            None => Card::new(&self.gfx, key, &tile).map(|card| self.camera.card = Some(card)),
        };
        if let Err(error) = result {
            self.suspend_camera_card();
            self.camera.draw_retry = Some(Instant::now() + Duration::from_secs(60));
            crate::recovery::graphics_error(&error);
            muelle_shell::log::line(&format!("tarjeta de la cámara: {error:#}"));
            return;
        }
        self.camera.draw_retry = None;
        if redraw {
            self.queue_weather_graphics_trim();
        }
    }

    fn suspend_camera_card(&mut self) {
        let released = self.camera.card.take().is_some() || self.camera.preview.is_some();
        self.camera.preview = None;
        self.camera.preview_hover = false;
        // SAFETY: Our own window's timers, on its thread.
        unsafe {
            let _ = KillTimer(Some(self.input), HOVER_TIMER);
            let _ = KillTimer(Some(self.input), SHRINK_TIMER);
        }
        if released {
            self.queue_weather_graphics_trim();
        }
        if std::mem::take(&mut self.camera.tile_hover) && self.config.hides_automatically() {
            // SAFETY: Our own window, on its thread.
            unsafe { SetTimer(Some(self.input), HIDE_TIMER, HIDE_DELAY_MS, None) };
        }
    }

    /// When the next request is due, if any is wanted.
    fn camera_next(&self, now: Instant) -> Option<Instant> {
        if let Some(started) = self.camera.pending {
            // Only the watchdog, for a request that never came back.
            return Some(started + LOST_AFTER);
        }
        let status = self.camera.status.unwrap_or(Status::Setup);
        if !self.camera_wanted() || (status.needs_settings() && !self.camera.asap) {
            return None;
        }
        let interval = Duration::from_secs(u64::from(self.config.camera_refresh_seconds));
        let mut due = match self.camera.last_attempt {
            _ if self.camera.asap => now,
            None => now,
            Some(at) if self.camera.failures == 0 => at + interval,
            Some(at) => at + retry_after(interval, self.camera.failures),
        };
        if let Some(at) = self.camera.last_attempt {
            due = due.max(at + LEAST_GAP);
        }
        if let Some(after) = self.camera.not_before {
            due = due.max(after);
        }
        Some(due)
    }

    fn camera_schedule(&mut self) {
        let now = Instant::now();
        let due = self.camera_next(now);
        if self.camera.due == due
            || (due.is_some_and(|d| d <= now) && self.camera.due.is_some_and(|old| old <= now))
        {
            return;
        }
        self.camera.due = due;
        // SAFETY: Our own window's timer, on its thread; the same id replaces it.
        unsafe {
            let _ = KillTimer(Some(self.input), TIMER);
            if let Some(due) = due {
                let delay = due
                    .saturating_duration_since(now)
                    .as_millis()
                    .clamp(10, u128::from(u32::MAX)) as u32;
                if SetTimer(Some(self.input), TIMER, delay, None) == 0 {
                    self.camera.due = None;
                }
            }
        }
    }

    pub(super) fn camera_tick(&mut self) -> Result<()> {
        self.camera.due = None;
        // SAFETY: Our own window's timer, on its thread.
        unsafe {
            let _ = KillTimer(Some(self.input), TIMER);
        }
        let now = Instant::now();
        if let Some(started) = self.camera.pending
            && now >= started + LOST_AFTER
        {
            muelle_shell::log::line("cámara: la consola no respondió; se vuelve a intentar");
            self.camera.pending = None;
            self.camera.generation = self.camera.generation.wrapping_add(1);
            self.camera.failures = self.camera.failures.saturating_add(1);
            self.camera.status = Some(Status::Offline);
        }
        if self.camera.pending.is_none()
            && let Some(setup) = self.camera_setup()
            && self.camera_next(now).is_some_and(|due| due <= now)
        {
            self.camera_fetch(setup, now);
        }
        self.sync_camera();
        Ok(())
    }

    fn camera_fetch(&mut self, setup: Setup, now: Instant) {
        self.camera.asap = false;
        self.camera.not_before = None;
        self.camera.last_attempt = Some(now);
        self.camera.pending = Some(now);
        let generation = self.camera.generation;
        let mailbox = self.camera.mailbox.clone();
        let connection = self.camera.connection.clone();
        let target = self.input.0 as isize;
        let spawned = thread::Builder::new()
            .name("muelle-camera".into())
            .spawn(move || {
                power::set_thread_efficiency(true);
                // The key, TLS, the request and decoding all stay here.
                let outcome = fetch(&connection, &setup);
                if let Outcome::Failed(error) = &outcome {
                    muelle_shell::log::line(&format!("cámara: {}", error.code()));
                }
                mailbox
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push((generation, outcome));
                // SAFETY: Posting to our own window.
                unsafe {
                    let _ = PostMessageW(Some(HWND(target as *mut _)), READY, WPARAM(0), LPARAM(0));
                }
            });
        if spawned.is_err() {
            muelle_shell::log::line("cámara: no se pudo iniciar el trabajador");
            self.camera.pending = None;
            self.camera.failures = self.camera.failures.saturating_add(1);
        }
    }

    /// A request came back.
    pub(super) fn camera_arrived(&mut self) -> Result<()> {
        let results = std::mem::take(
            &mut *self
                .camera
                .mailbox
                .lock()
                .unwrap_or_else(PoisonError::into_inner),
        );
        // Those asked before the settings changed, or before sleeping, are
        // dropped; one generation has one request at a time.
        let current = self.camera.generation;
        let Some(outcome) = results
            .into_iter()
            .rev()
            .find(|(generation, _)| *generation == current)
            .map(|(_, outcome)| outcome)
        else {
            self.camera_schedule();
            return Ok(());
        };
        self.camera.pending = None;
        let now = Instant::now();
        match outcome {
            Outcome::Picture(image) => {
                self.camera.shots = self.camera.shots.wrapping_add(1);
                self.camera.shot = Some(Rc::new(Shot::new(image, self.camera.shots)));
                self.camera.last_picture = Some(now);
                self.camera.failures = 0;
                self.camera.status = Some(Status::Fresh);
            }
            Outcome::NoKey => {
                self.camera.connection = Arc::default();
                self.camera.status = Some(Status::Setup);
            }
            Outcome::Failed(error) => {
                let status = status_of(&error);
                if !status.needs_settings() {
                    self.camera.failures = self.camera.failures.saturating_add(1);
                }
                self.camera.status = Some(status);
            }
        }
        self.sync_camera();
        Ok(())
    }

    /// Asks for a snapshot now if the last one is older than `age`.
    fn camera_refresh_if_older(&mut self, age: Duration) {
        let status = self.camera.status.unwrap_or(Status::Setup);
        if status.needs_settings() {
            return;
        }
        if self
            .camera
            .last_picture
            .is_none_or(|at| at.elapsed() >= age)
        {
            self.camera.asap = true;
            self.camera_schedule();
        }
    }

    pub(super) fn camera_suspended(&mut self) {
        // A request across sleep comes back as a timeout: dropped.
        self.camera.generation = self.camera.generation.wrapping_add(1);
        self.camera.pending = None;
        self.sync_camera();
    }

    /// Woken or unlocked: a fresh picture shortly, once the network is back.
    pub(super) fn camera_resumed(&mut self) {
        self.camera.asap = true;
        self.camera.failures = 0;
        self.camera.not_before = Some(Instant::now() + WAKE_DELAY);
        self.sync_camera();
    }

    /// The tile told something: hovered, left, clicked or right-clicked.
    pub(super) fn camera_event(&mut self, event: usize) -> Result<Option<Outside>> {
        match event {
            event::ENTER | event::LEAVE => {
                self.camera.tile_hover = event == event::ENTER;
                self.card_hover(self.camera.tile_hover)?;
                self.camera_hover_changed()?;
                Ok(None)
            }
            _ => self.camera_press(event),
        }
    }

    /// The preview told the same, or that its refresh button was clicked.
    pub(super) fn camera_preview_event(&mut self, event: usize) -> Result<Option<Outside>> {
        match event {
            event::ENTER | event::LEAVE => {
                self.camera.preview_hover = event == event::ENTER;
                self.card_hover(self.camera.preview_hover)?;
                self.camera_hover_changed()?;
                Ok(None)
            }
            // The preview stays out: the new picture shows in it.
            preview::REFRESH if self.camera_setup().is_some() => {
                if !(self.drag.is_some() || self.drag_over || self.switching) {
                    self.camera_refresh_now();
                }
                Ok(None)
            }
            // Nothing to refresh yet: as a click, on to Settings.
            preview::REFRESH => self.camera_press(event::CLICK),
            _ => self.camera_press(event),
        }
    }

    fn camera_hover_changed(&mut self) -> Result<()> {
        if self.camera.tile_hover || self.camera.preview_hover {
            // SAFETY: Our own window's timer, on its thread.
            unsafe {
                let _ = KillTimer(Some(self.input), HOVER_TIMER);
            }
            if self.camera.tile_hover {
                self.camera_show_preview()?;
            } else if let Some(preview) = self.camera.preview.as_mut().filter(|p| p.closing) {
                preview.regrow(&self.gfx)?;
            }
        } else if self.camera.preview.is_some() {
            // SAFETY: Our own window's timer, on its thread.
            unsafe { SetTimer(Some(self.input), HOVER_TIMER, LEAVE_DELAY_MS, None) };
        }
        Ok(())
    }

    fn camera_show_preview(&mut self) -> Result<()> {
        if let Some(preview) = &mut self.camera.preview {
            if preview.closing {
                preview.regrow(&self.gfx)?;
                // SAFETY: Our own window's timer, on its thread.
                unsafe {
                    let _ = KillTimer(Some(self.input), SHRINK_TIMER);
                }
            }
            return Ok(());
        }
        // Reordering, dragging, Alt+Tab and menus keep the pointer busy.
        if self.drag.is_some()
            || self.drag_over
            || self.switching
            || self.menu_open
            || self.clock.drag.is_some()
        {
            return Ok(());
        }
        let (Some(card), Some(stage)) = (&self.camera.card, &self.stage) else {
            return Ok(());
        };
        let (tile, edge, screen, scale) = (
            card.key.placement.bounds,
            stage.frame.edge,
            stage.key.screen,
            stage.scale,
        );
        let view = self.camera_view();
        let animate = muelle_shell::system::animations_enabled();
        self.camera_refresh_if_older(STALE_ON_HOVER);
        let busy = self.camera_busy();
        self.camera.preview = Some(Preview::new(
            &self.gfx, &view, tile, edge, screen, scale, animate, busy,
        )?);
        Ok(())
    }

    /// The pointer stayed away from the tile and the preview: the preview
    /// shrinks back into the tile.
    pub(super) fn camera_hover_tick(&mut self) -> Result<()> {
        // SAFETY: Our own window's timer, on its thread.
        unsafe {
            let _ = KillTimer(Some(self.input), HOVER_TIMER);
        }
        if self.camera.tile_hover || self.camera.preview_hover {
            return Ok(());
        }
        if !muelle_shell::system::animations_enabled() {
            self.camera.preview = None;
            return Ok(());
        }
        if let Some(preview) = self.camera.preview.as_mut().filter(|p| !p.closing) {
            preview.shrink(&self.gfx)?;
            // SAFETY: Our own window's timer, on its thread.
            unsafe {
                SetTimer(
                    Some(self.input),
                    SHRINK_TIMER,
                    preview::SHRINK_MS + 20,
                    None,
                )
            };
        }
        Ok(())
    }

    pub(super) fn camera_shrink_tick(&mut self) -> Result<()> {
        // SAFETY: Our own window's timer, on its thread.
        unsafe {
            let _ = KillTimer(Some(self.input), SHRINK_TIMER);
        }
        if self.camera.preview.as_ref().is_some_and(|p| p.closing) {
            self.camera.preview = None;
            self.queue_weather_graphics_trim();
        }
        Ok(())
    }

    pub(super) fn drop_camera_preview(&mut self) {
        if self.camera.preview.take().is_some() {
            self.camera.preview_hover = false;
            // SAFETY: Our own window's timers, on its thread.
            unsafe {
                let _ = KillTimer(Some(self.input), HOVER_TIMER);
                let _ = KillTimer(Some(self.input), SHRINK_TIMER);
            }
            self.queue_weather_graphics_trim();
        }
    }

    /// A click or a right-click on the tile or its preview.
    fn camera_press(&mut self, event: usize) -> Result<Option<Outside>> {
        // Reordering, OLE drops and Alt+Tab own their interaction.
        if self.drag.is_some() || self.drag_over || self.switching {
            return Ok(None);
        }
        let Some(card) = &self.camera.card else {
            return Ok(None);
        };
        let (bounds, look) = (card.key.placement.bounds, card.key.look);
        let view = self.camera_view();
        self.drop_camera_preview();
        if event == event::CLICK {
            // A problem only Settings can solve: there, at the camera.
            if view.status.needs_settings() {
                return Ok(Some(Outside::OpenSettings {
                    card: SettingsCard::Camera,
                    point: top_center(bounds),
                }));
            }
            self.camera_open_window()?;
            return Ok(None);
        }
        if event != event::MENU {
            return Ok(None);
        }
        let t = view.text();
        let mut items = vec![MenuItem::Header(view.title().to_owned())];
        if let Some(shot) = view.shot.as_ref() {
            let time = camera::stamp(shot.taken);
            items.push(MenuItem::Header(if view.status == Status::Offline {
                format!("{} · {time}", t.offline)
            } else {
                time
            }));
        }
        items.extend([
            MenuItem::Separator,
            MenuItem::action(OPEN_WINDOW, t.open_window),
            MenuItem::action(REFRESH, t.refresh),
            MenuItem::Separator,
            MenuItem::action(SETTINGS, t.settings),
            MenuItem::Separator,
            MenuItem::action(REMOVE, t.remove),
        ]);
        Ok(Some(Outside::Menu(MenuRequest {
            gfx: self.gfx.clone(),
            target: MenuTarget::Camera,
            items,
            anchor: top_center(bounds),
            placement: menu::Placement::Above,
            look,
        })))
    }

    pub(super) fn camera_command(&mut self, command: u32, point: POINT) -> Result<Option<Outside>> {
        Ok(match command {
            OPEN_WINDOW => {
                self.camera_open_window()?;
                None
            }
            REFRESH => {
                self.camera_refresh_now();
                None
            }
            SETTINGS => Some(Outside::OpenSettings {
                card: SettingsCard::Camera,
                point,
            }),
            REMOVE => {
                muelle_config::update_preferences(
                    &muelle_config::default_path(),
                    serde_json::Map::from_iter([("dockCamera".to_owned(), false.into())]),
                )?;
                self.config.dock_camera = false;
                self.sync_camera();
                self.refresh_dock()?;
                self.hide_if_unused()?;
                None
            }
            _ => None,
        })
    }

    /// A menu closed: it held the pointer, so where it is now is asked.
    pub(super) fn camera_after_menu(&mut self, pointer: HWND) {
        self.camera.tile_hover = self
            .camera
            .card
            .as_ref()
            .is_some_and(|card| card.track_after_menu(pointer == card.hwnd()));
    }

    fn camera_open_window(&mut self) -> Result<()> {
        if let Some(window) = &self.camera.window {
            window.bring_forward();
            return Ok(());
        }
        let Some(stage) = &self.stage else {
            return Ok(());
        };
        let (screen, scale) = (stage.key.screen, stage.scale);
        let view = self.camera_view();
        self.camera.window = Some(Window::new(
            &self.gfx,
            &view,
            self.config.camera_window,
            self.config.camera_window_on_top,
            screen,
            scale,
        )?);
        // Opening it is asking for the camera now; its refresh symbol turns
        // from the start.
        self.camera_refresh_if_older(LEAST_GAP);
        self.sync_camera();
        Ok(())
    }

    /// The camera window told something (`window::action`).
    pub(super) fn camera_window_event(
        &mut self,
        source: HWND,
        action: usize,
    ) -> Result<Option<Outside>> {
        let Some(open) = self.camera.window.as_mut().filter(|w| w.hwnd() == source) else {
            return Ok(None);
        };
        match action {
            window::action::CLOSE => {
                let placement = open.placement();
                // Closing it stops its requests: the tile asks on its own.
                self.camera.window = None;
                self.save_camera_window(placement);
                self.camera_schedule();
            }
            window::action::MOVED => {
                let placement = open.placement();
                self.save_camera_window(placement);
            }
            window::action::PIN => {
                let on_top = !open.on_top;
                let view = self.camera_view();
                if let Some(open) = &mut self.camera.window {
                    open.set_on_top(&self.gfx, &view, on_top)?;
                }
                self.config.camera_window_on_top = on_top;
                if let Err(error) = muelle_config::update_preferences(
                    &muelle_config::default_path(),
                    serde_json::Map::from_iter([("cameraWindowOnTop".to_owned(), on_top.into())]),
                ) {
                    muelle_shell::log::line(&format!("ventana de la cámara: {error:#}"));
                }
            }
            window::action::SETTINGS => {
                let mut rect = RECT::default();
                // SAFETY: Our own window; writes only the local rectangle.
                let point = if unsafe { GetWindowRect(source, &mut rect) }.is_ok() {
                    POINT {
                        x: (rect.left + rect.right) / 2,
                        y: (rect.top + rect.bottom) / 2,
                    }
                } else {
                    POINT::default()
                };
                return Ok(Some(Outside::OpenSettings {
                    card: SettingsCard::Camera,
                    point,
                }));
            }
            window::action::REFRESH => self.camera_refresh_now(),
            window::action::RESCALED => {
                let view = self.camera_view();
                if let Some(open) = &mut self.camera.window {
                    open.update(&self.gfx, &view)?;
                }
            }
            _ => {}
        }
        Ok(None)
    }

    fn save_camera_window(&mut self, placement: Option<muelle_config::CameraWindow>) {
        let Some(placement) = placement.filter(|p| self.config.camera_window != Some(*p)) else {
            return;
        };
        self.config.camera_window = Some(placement);
        let saved = serde_json::to_value(placement)
            .map_err(anyhow::Error::from)
            .and_then(|value| {
                muelle_config::update_preferences(
                    &muelle_config::default_path(),
                    serde_json::Map::from_iter([("cameraWindow".to_owned(), value)]),
                )
                .map_err(anyhow::Error::from)
            });
        if let Err(error) = saved {
            muelle_shell::log::line(&format!("ventana de la cámara: {error:#}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_offline_console_is_asked_less_and_less_often() {
        let interval = Duration::from_secs(30);
        let waits: Vec<u64> = (1..=8)
            .map(|failures| retry_after(interval, failures).as_secs())
            .collect();
        assert_eq!(waits, [10, 20, 40, 80, 160, 300, 300, 300]);
        // Never more often than every 10 s, nor more than the interval
        // once that is past 5 minutes.
        assert_eq!(retry_after(Duration::from_secs(600), 30).as_secs(), 600);
        assert_eq!(retry_after(Duration::from_secs(5), 1).as_secs(), 10);
        assert_eq!(retry_after(interval, u32::MAX).as_secs(), 300);
    }

    #[test]
    fn each_failure_shows_as_what_the_user_can_do_about_it() {
        assert_eq!(status_of(&Error::Offline), Status::Offline);
        assert_eq!(status_of(&Error::Unauthorized), Status::Unauthorized);
        assert_eq!(status_of(&Error::Key), Status::Unauthorized);
        assert_eq!(status_of(&Error::CertificateChanged), Status::Certificate);
        assert_eq!(status_of(&Error::NotFound), Status::Missing);
        assert_eq!(status_of(&Error::Address), Status::Setup);
        // Transient: retried in the background like an offline console.
        for error in [Error::Payload, Error::Unexpected(418)] {
            assert!(!status_of(&error).needs_settings());
        }
    }
}
