//! Promoted Windows notification icons. No taskbar reveal or injection.
//! Windows remains the visibility authority. UIA and registry access run off UI.
//! Pictures come from what apps send their icons, seen by the relay (`relay`)
//! while that is on, else from Explorer's saved copy in the registry.
#[cfg(test)]
#[path = "tray/fixture.rs"]
mod fixture;
#[path = "tray/live.rs"]
mod live;
#[path = "tray/native.rs"]
mod native;
#[path = "tray/registry.rs"]
mod registry;
#[path = "tray/relay.rs"]
mod relay;
pub fn registry_path() -> windows::core::PCWSTR {
    registry::PATH
}

use muelle_shell::icons::IconImage;
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicIsize, Ordering},
        mpsc::{self, RecvTimeoutError, SyncSender},
    },
    time::{Duration, Instant},
};
use windows::Win32::{
    Foundation::{HWND, LPARAM, WPARAM},
    System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize},
    UI::WindowsAndMessaging::{IsWindow, PostMessageW},
};

/// Least time between two redraws for icon pictures alone, so an app that
/// animates its icon costs at most one menu bar redraw a second.
const IMAGE_GAP: Duration = Duration::from_secs(1);

#[derive(Clone)]
pub struct Icon {
    pub id: u64,
    pub name: String,
    pub image: Arc<IconImage>,
    /// The registry copy the image was decoded from; `None` for a live image.
    png: Option<Arc<[u8]>>,
}
#[derive(Clone, Default)]
pub struct Snapshot(Arc<Vec<Icon>>);
impl Snapshot {
    pub fn icons(&self) -> &[Icon] {
        &self.0
    }
}
impl PartialEq for Snapshot {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0) || (self.0.is_empty() && other.0.is_empty())
    }
}

enum Command {
    Refresh,
    Invoke(u64, bool),
    /// Explorer reported a new picture for an icon.
    Images,
}
#[derive(Clone)]
struct Signal {
    sender: SyncSender<Command>,
    pending: Arc<AtomicBool>,
    images: Arc<AtomicBool>,
}
impl Signal {
    fn refresh(&self) {
        if !self.pending.swap(true, Ordering::AcqRel)
            && self.sender.try_send(Command::Refresh).is_err()
        {
            self.pending.store(false, Ordering::Release);
        }
    }
    fn images(&self) {
        if !self.images.swap(true, Ordering::AcqRel)
            && self.sender.try_send(Command::Images).is_err()
        {
            self.images.store(false, Ordering::Release);
        }
    }
}

/// Hands `icons` to the menu bar when they differ from what it has.
fn publish(output: &Mutex<Snapshot>, window: &AtomicIsize, message: u32, icons: Vec<Icon>) {
    let old = output.lock().map(|s| s.clone()).unwrap_or_default();
    let changed = icons.len() != old.icons().len()
        || icons
            .iter()
            .zip(old.icons())
            .any(|(a, b)| a.id != b.id || a.name != b.name || !Arc::ptr_eq(&a.image, &b.image));
    if !changed {
        return;
    }
    if let Ok(mut state) = output.lock() {
        *state = Snapshot(Arc::new(icons));
    }
    let hwnd = window.load(Ordering::Acquire);
    if hwnd != 0 {
        // SAFETY: Target is cleared before Watch drops. Posting only; never
        // wait on the UI thread from a provider.
        unsafe {
            let _ = PostMessageW(Some(HWND(hwnd as _)), message, WPARAM(0), LPARAM(0));
        }
    }
}

/// The icons on show with Explorer's latest pictures. False when an icon lost
/// its live picture: only a full scan can bring back its registry copy.
fn with_live_images(
    icons: &[Icon],
    bound: &[(u64, live::Identity)],
    store: &live::Store,
) -> (Vec<Icon>, bool) {
    let mut complete = true;
    let icons = icons
        .iter()
        .map(|icon| {
            let image = bound
                .iter()
                .find(|(id, _)| *id == icon.id)
                .and_then(|(_, identity)| store.image(*identity));
            match image {
                Some(image) => Icon {
                    image,
                    png: None,
                    ..icon.clone()
                },
                None => {
                    complete &= icon.png.is_some();
                    icon.clone()
                }
            }
        })
        .collect();
    (icons, complete)
}

pub struct Watch {
    signal: Signal,
    snapshot: Arc<Mutex<Snapshot>>,
    target: Arc<AtomicIsize>,
    stopped: Arc<AtomicBool>,
    store: Arc<live::Store>,
    shared: Arc<relay::Shared>,
    relay: Option<relay::Relay>,
}
impl Watch {
    /// `live`: relay apps' icon messages for their current pictures.
    pub fn new(hwnd: isize, message: u32, live: bool) -> Option<Self> {
        let (sender, receiver) = mpsc::sync_channel(16);
        let snapshot = Arc::new(Mutex::new(Snapshot::default()));
        let target = Arc::new(AtomicIsize::new(hwnd));
        let stopped = Arc::new(AtomicBool::new(false));
        let output = snapshot.clone();
        let window = target.clone();
        let stop = stopped.clone();
        let signal = Signal {
            sender,
            pending: Arc::new(AtomicBool::new(false)),
            images: Arc::new(AtomicBool::new(false)),
        };
        let events = signal.clone();
        let pending = signal.pending.clone();
        let images_pending = signal.images.clone();
        // Kept for the whole run: a menu bar built again keeps the pictures.
        let store = live::Store::process();
        let shared = Arc::new(relay::Shared::default());
        let pictures = store.clone();
        let relay_state = shared.clone();
        std::thread::Builder::new()
            .name("tray-icons".into())
            .spawn(move || {
                // SAFETY: The worker owns the MTA and all UIA interfaces, destroyed
                // before CoUninitialize; no UI thread waits for a provider.
                if unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok() }.is_err() {
                    return;
                }
                if let Ok(mut client) = native::Client::new(events.clone()) {
                    let store = pictures;
                    // Each icon on show and its Shell identity, from the last scan.
                    let mut bound: Vec<(u64, live::Identity)> = Vec::new();
                    let mut last_scan = Instant::now()
                        .checked_sub(Duration::from_secs(1))
                        .unwrap_or_else(Instant::now);
                    let mut last_images = Instant::now()
                        .checked_sub(IMAGE_GAP)
                        .unwrap_or_else(Instant::now);
                    let mut retry: Option<Duration> = None;
                    let mut retry_at: Option<Instant> = None;
                    let mut images_due: Option<Instant> = None;
                    while !stop.load(Ordering::Acquire) {
                        let wake = retry_at.into_iter().chain(images_due).min();
                        let received = match wake {
                            Some(at) => {
                                match receiver
                                    .recv_timeout(at.saturating_duration_since(Instant::now()))
                                {
                                    Ok(command) => Some(command),
                                    Err(RecvTimeoutError::Timeout) => None,
                                    Err(RecvTimeoutError::Disconnected) => break,
                                }
                            }
                            None => match receiver.recv() {
                                Ok(command) => Some(command),
                                Err(_) => break,
                            },
                        };
                        if stop.load(Ordering::Acquire) {
                            break;
                        }
                        let mut command = match received {
                            Some(Command::Images) => {
                                images_pending.store(false, Ordering::Release);
                                images_due.get_or_insert(last_images + IMAGE_GAP);
                                continue;
                            }
                            Some(command) => command,
                            None => {
                                let now = Instant::now();
                                if images_due.is_some_and(|at| at <= now) {
                                    images_due = None;
                                    last_images = now;
                                    let old = output.lock().map(|s| s.clone()).unwrap_or_default();
                                    let (icons, complete) =
                                        with_live_images(old.icons(), &bound, &store);
                                    publish(&output, &window, message, icons);
                                    if !complete {
                                        events.refresh();
                                    }
                                }
                                if retry_at.is_some_and(|at| at <= now) {
                                    Command::Refresh
                                } else {
                                    continue;
                                }
                            }
                        };
                        // Coalesce provider bursts without delaying user actions.
                        if matches!(command, Command::Refresh) {
                            let wait =
                                Duration::from_millis(250).saturating_sub(last_scan.elapsed());
                            let until = Instant::now() + wait;
                            while Instant::now() < until {
                                match receiver
                                    .recv_timeout(until.saturating_duration_since(Instant::now()))
                                {
                                    Ok(next @ Command::Invoke(_, _)) => {
                                        command = next;
                                        break;
                                    }
                                    Ok(Command::Refresh) => {}
                                    // The scan below takes the latest pictures.
                                    Ok(Command::Images) => {
                                        images_pending.store(false, Ordering::Release);
                                    }
                                    Err(_) => break,
                                }
                            }
                            pending.store(false, Ordering::Release);
                        }
                        if stop.load(Ordering::Acquire) {
                            break;
                        }
                        let records = registry::records();
                        let owners = registry::owners(&records);
                        let buttons = if records.is_empty() {
                            Vec::new()
                        } else {
                            client.buttons().unwrap_or_default()
                        };
                        // Retry only a failed attachment (startup/Explorer restart).
                        // An attached, idle tray blocks on events without polling.
                        retry = if !records.is_empty() && !client.connected() {
                            Some(retry.map_or(Duration::from_secs(1), |d: Duration| {
                                (d * 2).min(Duration::from_secs(30))
                            }))
                        } else {
                            None
                        };
                        retry_at = retry.map(|delay| Instant::now() + delay);
                        // SAFETY: Window handle checks only.
                        store.retain_windows(|hwnd| unsafe {
                            IsWindow(Some(HWND(hwnd as _))).as_bool()
                        });
                        let old = output.lock().map(|s| s.clone()).unwrap_or_default();
                        let locations: Vec<_> = records
                            .iter()
                            .filter_map(|r| {
                                let (rect, owner) = registry::location(r, &owners)?;
                                let identity = match (r.guid, owner) {
                                    (Some(guid), _) => live::Identity::Guid(guid),
                                    (None, Some(hwnd)) => {
                                        live::Identity::Window { hwnd, id: r.uid? }
                                    }
                                    (None, None) => return None,
                                };
                                Some((r.id, rect, identity))
                            })
                            .collect();
                        let mut icons = Vec::new();
                        let mut identities = Vec::new();
                        for record in records {
                            let Some((_, rect, identity)) =
                                locations.iter().find(|(id, _, _)| *id == record.id)
                            else {
                                continue;
                            };
                            let mut matches =
                                buttons.iter().filter(|b| native::contains(b.rect, *rect));
                            let Some(button) = matches.next() else {
                                continue;
                            };
                            if matches.next().is_some() {
                                continue;
                            }
                            // Never paint two cached records for one live button or
                            // guess which app to activate when identities disagree.
                            if locations
                                .iter()
                                .filter(|(_, r, _)| native::contains(button.rect, *r))
                                .count()
                                != 1
                            {
                                continue;
                            }
                            if let Command::Invoke(id, context) = command
                                && id == record.id
                                && let Err(error) = native::Client::invoke(button, context)
                            {
                                muelle_shell::log::line(&format!(
                                    "bandeja: acción no disponible ({:?})",
                                    error.code()
                                ));
                            }
                            let (image, png) = if let Some(image) = store.image(*identity) {
                                (image, None)
                            } else {
                                let Some(png) = registry::snapshot(record.id) else {
                                    continue;
                                };
                                let previous = old.icons().iter().find(|i| {
                                    i.id == record.id && i.png.as_deref() == Some(png.as_slice())
                                });
                                let image = previous
                                    .map(|i| i.image.clone())
                                    .or_else(|| decode(&png).map(Arc::new));
                                let Some(image) = image else {
                                    continue;
                                };
                                let png = previous
                                    .and_then(|i| i.png.clone())
                                    .unwrap_or_else(|| Arc::from(png));
                                (image, Some(png))
                            };
                            identities.push((record.id, *identity));
                            icons.push((
                                rect.left,
                                Icon {
                                    id: record.id,
                                    name: button.name.clone(),
                                    image,
                                    png,
                                },
                            ));
                        }
                        icons.sort_by_key(|(left, _)| *left);
                        let icons: Vec<_> = icons.into_iter().map(|(_, i)| i).collect();
                        bound = identities;
                        // Once the relay is first, the apps on show are asked
                        // for their icons, so their pictures need no change.
                        let mut targets: Vec<isize> = bound
                            .iter()
                            .filter_map(|(_, identity)| match identity {
                                live::Identity::Window { hwnd, .. } => Some(*hwnd),
                                live::Identity::Guid(_) => None,
                            })
                            .collect();
                        targets.sort_unstable();
                        targets.dedup();
                        relay_state.nudge(&targets);
                        publish(&output, &window, message, icons);
                        // This scan drew the latest pictures.
                        images_due = None;
                        last_images = Instant::now();
                        last_scan = Instant::now();
                        // Refresh signals are interchangeable; leave action commands
                        // ordered rather than draining and losing a click.
                    }
                }
                unsafe {
                    CoUninitialize();
                }
            })
            .ok()?;
        let mut watch = Self {
            signal,
            snapshot,
            target,
            stopped,
            store,
            shared,
            relay: None,
        };
        watch.set_live(live);
        watch.refresh();
        Some(watch)
    }
    /// Starts or stops relaying icon messages. Stopped, the saved copies
    /// come back at the next scan.
    pub fn set_live(&mut self, live: bool) {
        let running = self.relay.as_ref().is_some_and(relay::Relay::running);
        if live && !running {
            self.relay =
                relay::Relay::start(self.store.clone(), self.signal.clone(), self.shared.clone());
        } else if !live {
            // Pictures from a relay of an earlier menu bar go too.
            self.relay = None;
            self.store.clear();
            relay::forget_nudge();
            self.signal.images();
        }
    }
    pub fn snapshot(&self) -> Snapshot {
        self.snapshot.lock().map(|s| s.clone()).unwrap_or_default()
    }
    pub fn refresh(&self) {
        self.signal.refresh();
    }
    pub fn invoke(&self, id: u64, context: bool) {
        let _ = self.signal.sender.try_send(Command::Invoke(id, context));
    }
}
impl Drop for Watch {
    fn drop(&mut self) {
        self.target.store(0, Ordering::Release);
        self.stopped.store(true, Ordering::Release);
        let _ = self.signal.sender.try_send(Command::Refresh);
        // No join on UI: bounded UIA transactions and COM teardown stay on worker.
    }
}

fn decode(bytes: &[u8]) -> Option<IconImage> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_limits(png::Limits { bytes: 1024 * 1024 });
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().ok()?;
    if reader.info().width > 256 || reader.info().height > 256 {
        return None;
    }
    let mut pixels = vec![0; reader.output_buffer_size()?];
    let frame = reader.next_frame(&mut pixels).ok()?;
    let channels = match frame.color_type {
        png::ColorType::Rgba => 4,
        png::ColorType::Rgb => 3,
        png::ColorType::GrayscaleAlpha => 2,
        png::ColorType::Grayscale => 1,
        _ => return None,
    };
    let mut bgra = Vec::with_capacity(frame.width as usize * frame.height as usize * 4);
    for pixel in pixels[..frame.buffer_size()].chunks_exact(channels) {
        let alpha = match channels {
            4 => pixel[3],
            2 => pixel[1],
            _ => 255,
        };
        let rgb = if channels <= 2 {
            [pixel[0]; 3]
        } else {
            [pixel[2], pixel[1], pixel[0]]
        };
        for c in rgb {
            bgra.push((u16::from(c) * u16::from(alpha) / 255) as u8);
        }
        bgra.push(alpha);
    }
    Some(IconImage {
        width: frame.width,
        height: frame.height,
        bgra,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_snapshots_do_not_force_menu_bar_redraws() {
        assert!(Snapshot::default() == Snapshot::default());
    }

    #[test]
    fn rejects_invalid_icon_image() {
        assert!(decode(b"not a PNG icon").is_none());
    }

    #[test]
    fn grayscale_icons_keep_their_opacity_in_premultiplied_bgra() -> anyhow::Result<()> {
        let mut bytes = Vec::new();
        let mut encoder = png::Encoder::new(&mut bytes, 1, 1);
        encoder.set_color(png::ColorType::GrayscaleAlpha);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.write_header()?.write_image_data(&[200, 128])?;
        let icon = decode(&bytes).ok_or_else(|| anyhow::anyhow!("PNG decode failed"))?;
        assert_eq!(icon.bgra, [100, 100, 100, 128]);
        Ok(())
    }

    #[test]
    #[ignore = "read-only probe against the signed-in Windows desktop"]
    fn live_hidden_taskbar_icons() -> anyhow::Result<()> {
        let watch =
            Watch::new(0, 0, false).ok_or_else(|| anyhow::anyhow!("worker could not start"))?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(8) {
            let snapshot = watch.snapshot();
            if !snapshot.icons().is_empty() {
                println!(
                    "{} live promoted icons; decoded image sizes: {:?}",
                    snapshot.icons().len(),
                    snapshot
                        .icons()
                        .iter()
                        .map(|i| (i.image.width, i.image.height))
                        .collect::<Vec<_>>()
                );
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        anyhow::bail!("no promoted icon bound to a live accessible button")
    }
}
