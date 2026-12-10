//! The Dock's camera, from a UniFi Protect console: the tile at the Dock's
//! end (`Tile`, drawn in a `weather::Card` as the clock is), the larger
//! preview its hover slides out (`preview`) and its own window (`window`).
//! Fetching and its schedule live in `app/camera.rs`: nothing drawn here
//! waits on the network.
#[path = "camera/preview.rs"]
pub mod preview;
#[path = "camera/text.rs"]
pub mod text;
#[path = "camera/window.rs"]
pub mod window;

use crate::{
    gfx::{Gfx, Ink, LabelBrush},
    weather::{self, Key},
};
use anyhow::Result;
use muelle_config::Language;
use muelle_shell::icons::IconImage;
use std::{
    hash::{Hash, Hasher},
    rc::Rc,
};
use text::Text;
use windows::{
    UI::{
        Color,
        Composition::{CompositionBrush, ContainerVisual, SpriteVisual},
    },
    Win32::{
        Foundation::SYSTEMTIME,
        Globalization::{DATE_SHORTDATE, GetDateFormatEx, GetTimeFormatEx, TIME_NOSECONDS},
        System::SystemInformation::GetLocalTime,
    },
    core::Interface,
};
use windows_numerics::{Vector2, Vector3};

/// The icon font's camera and warning symbols.
const CAMERA_GLYPH: char = '\u{E722}';
const WARNING_GLYPH: char = '\u{E7BA}';

/// A snapshot as decoded. Each view draws its own copy at its own size, so
/// closing one view's drawing never takes the picture from another.
pub struct Shot {
    pub image: IconImage,
    /// When it arrived, in local time: its timestamp.
    pub taken: SYSTEMTIME,
    /// Counts snapshots, so views know when theirs is out of date.
    pub number: u64,
}

impl Shot {
    pub fn new(image: IconImage, number: u64) -> Self {
        // SAFETY: Plain query.
        let taken = unsafe { GetLocalTime() };
        Self {
            image,
            taken,
            number,
        }
    }
}

/// How the camera is doing, as its views show it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Status {
    /// No console, key or camera chosen yet.
    Setup,
    /// Waiting for the first snapshot.
    Connecting,
    /// The latest snapshot arrived when it was due.
    Fresh,
    /// The console or the camera doesn't answer: the last snapshot stays,
    /// marked, and it is asked again in the background.
    Offline,
    /// The console refused the API key.
    Unauthorized,
    /// The console answered with another certificate than the one trusted.
    Certificate,
    /// The chosen camera isn't on the console anymore.
    Missing,
    /// The console sent something that isn't a picture.
    Unexpected,
}

impl Status {
    /// Problems only Settings can solve: nothing is asked of the console
    /// again until the settings change.
    pub fn needs_settings(self) -> bool {
        matches!(
            self,
            Self::Setup | Self::Unauthorized | Self::Certificate | Self::Missing
        )
    }

    /// What a view says instead of, or over, the picture.
    pub fn message(self, t: &Text, pictured: bool) -> Option<&'static str> {
        match self {
            Self::Setup => Some(t.setup),
            Self::Connecting if !pictured => Some(t.connecting),
            Self::Offline if !pictured => Some(t.offline),
            Self::Unauthorized => Some(t.unauthorized),
            Self::Certificate => Some(t.certificate),
            Self::Missing => Some(t.missing),
            Self::Unexpected if !pictured => Some(t.unexpected),
            _ => None,
        }
    }

    fn code(self) -> u64 {
        self as u64
    }
}

/// What every view of the camera shows.
#[derive(Clone)]
pub struct View {
    pub shot: Option<Rc<Shot>>,
    pub status: Status,
    /// The camera's name on the console; empty before it is known.
    pub name: String,
    pub language: Language,
}

impl View {
    /// Changes whenever anything a view draws changes.
    pub fn revision(&self) -> u64 {
        let mut hasher = std::hash::DefaultHasher::new();
        self.shot.as_ref().map(|shot| shot.number).hash(&mut hasher);
        self.status.code().hash(&mut hasher);
        self.name.hash(&mut hasher);
        std::mem::discriminant(&self.language).hash(&mut hasher);
        hasher.finish()
    }

    pub fn text(&self) -> &'static Text {
        text::text(self.language)
    }

    /// The camera's name, or "Camera" before it is known.
    pub fn title(&self) -> &str {
        if self.name.is_empty() {
            self.text().title
        } else {
            &self.name
        }
    }

    /// The badge under the picture: its time, and "Offline" when the
    /// console stopped answering since.
    fn badge(&self) -> Option<(String, bool)> {
        let shot = self.shot.as_ref()?;
        let time = stamp(shot.taken);
        Some(match self.status {
            Status::Offline => (format!("{} · {time}", self.text().offline), true),
            _ => (time, false),
        })
    }
}

/// The time a snapshot arrived, with its date when it isn't today's.
pub fn stamp(taken: SYSTEMTIME) -> String {
    // SAFETY: Plain query.
    let now = unsafe { GetLocalTime() };
    let mut time = [0u16; 32];
    // SAFETY: The buffer lives for the call, which returns the length
    // written including the terminator (0 on failure).
    let len = unsafe { GetTimeFormatEx(None, TIME_NOSECONDS, Some(&taken), None, Some(&mut time)) };
    let time = String::from_utf16_lossy(&time[..(len - 1).max(0) as usize]);
    if (now.wYear, now.wMonth, now.wDay) == (taken.wYear, taken.wMonth, taken.wDay) {
        return time;
    }
    let mut date = [0u16; 64];
    // SAFETY: As above.
    let len = unsafe {
        GetDateFormatEx(
            None,
            DATE_SHORTDATE,
            Some(&taken),
            None,
            Some(&mut date),
            None,
        )
    };
    let date = String::from_utf16_lossy(&date[..(len - 1).max(0) as usize]);
    format!("{date} {time}")
}

/// The camera's tile at the Dock's end: the latest snapshot, filling it.
pub struct Tile<'a>(pub &'a View);

impl weather::Face for Tile<'_> {
    fn paint(&self, gfx: &Gfx, _key: Key, root: &ContainerVisual, size: Vector2) -> Result<()> {
        let view = self.0;
        let (width, height) = (size.X, size.Y);
        // Sized by the shorter side, as the weather and clock tiles are.
        let u = width.min(height) / 48.0;
        backdrop(gfx, root)?;
        let message = view.status.message(view.text(), view.shot.is_some());
        if let Some(shot) = &view.shot {
            let photo =
                gfx.photo_brush(&shot.image, width.round() as u32, height.round() as u32)?;
            fill(gfx, root, &photo.cast()?, 1.0)?;
        }
        if view.shot.is_some() && message.is_some() {
            scrim(gfx, root, 0.55)?;
        }
        if view.shot.is_none() || message.is_some() {
            // The camera, or a warning when Settings must step in.
            let glyph = if view.status.needs_settings() || view.status == Status::Unexpected {
                WARNING_GLYPH
            } else {
                CAMERA_GLYPH
            };
            let opacity = if view.status == Status::Connecting {
                0.6
            } else {
                0.92
            };
            let brush = gfx.glyph_brush(&[(glyph, 1.0)], 1.25 * u, Ink::Light)?;
            let (x, y) = ((width - brush.width) / 2.0, (height - brush.height) / 2.0);
            label(gfx, root, &brush, x, y, opacity)?;
        } else if view.status == Status::Offline {
            // The last picture, dimmed, says it is not live.
            scrim(gfx, root, 0.35)?;
            let badge = offline_pill(gfx, view.text().offline, 0.62 * u, width - 8.0 * u)?;
            label(
                gfx,
                root,
                &badge,
                4.0 * u,
                height - badge.height - 4.0 * u,
                1.0,
            )?;
        }
        Ok(())
    }

    fn caption(&self, _key: Key) -> String {
        let view = self.0;
        let t = view.text();
        let status = match view.status {
            Status::Fresh => view.badge().map(|(time, _)| time),
            Status::Offline => Some(t.offline.to_owned()),
            status => status.message(t, false).map(str::to_owned),
        };
        match status {
            Some(status) => format!("{} · {} · {status}", t.title, view.title()),
            None => format!("{} · {}", t.title, view.title()),
        }
    }
}

/// The badge that says the picture is not live: white on the system red.
fn offline_pill(gfx: &Gfx, text: &str, scale: f32, max_width: f32) -> Result<LabelBrush> {
    gfx.tinted_pill_brush(
        text,
        scale,
        [0.86, 0.19, 0.17, 0.94],
        [1.0, 1.0, 1.0, 0.98],
        max_width,
    )
}

/// A dark graphite gradient filling `root`, behind the picture and in
/// place of it while there is none.
fn backdrop(gfx: &Gfx, root: &ContainerVisual) -> Result<()> {
    let tint = gfx.compositor.CreateLinearGradientBrush()?;
    tint.SetStartPoint(Vector2::new(0.0, 0.0))?;
    tint.SetEndPoint(Vector2::new(1.0, 1.0))?;
    for (at, shade) in [(0.0, 64), (1.0, 30)] {
        tint.ColorStops()?
            .Append(&gfx.compositor.CreateColorGradientStopWithOffsetAndColor(
                at,
                Color {
                    A: 255,
                    R: shade,
                    G: shade + 2,
                    B: shade + 8,
                },
            )?)?;
    }
    fill(gfx, root, &tint.cast()?, 1.0)?;
    Ok(())
}

/// Black over everything in `root` below it, at `opacity`.
fn scrim(gfx: &Gfx, root: &ContainerVisual, opacity: f32) -> Result<()> {
    let black = gfx.compositor.CreateColorBrushWithColor(Color {
        A: 255,
        R: 0,
        G: 0,
        B: 0,
    })?;
    fill(gfx, root, &black.cast()?, opacity)?;
    Ok(())
}

/// `brush` over the whole of `root`, following its size.
fn fill(
    gfx: &Gfx,
    root: &ContainerVisual,
    brush: &CompositionBrush,
    opacity: f32,
) -> Result<SpriteVisual> {
    let sprite = gfx.compositor.CreateSpriteVisual()?;
    sprite.SetBrush(brush)?;
    sprite.SetRelativeSizeAdjustment(Vector2::new(1.0, 1.0))?;
    sprite.SetOpacity(opacity)?;
    root.Children()?.InsertAtTop(&sprite)?;
    Ok(sprite)
}

/// `brush` at its own size, its top left corner at `x`, `y` in `root`.
fn label(
    gfx: &Gfx,
    root: &ContainerVisual,
    brush: &LabelBrush,
    x: f32,
    y: f32,
    opacity: f32,
) -> Result<SpriteVisual> {
    let sprite = gfx.compositor.CreateSpriteVisual()?;
    sprite.SetBrush(&brush.brush)?;
    sprite.SetSize(Vector2::new(brush.width, brush.height))?;
    sprite.SetOffset(Vector3::new(x.round(), y.round(), 0.0))?;
    sprite.SetOpacity(opacity)?;
    root.Children()?.InsertAtTop(&sprite)?;
    Ok(sprite)
}

/// Where the "Open Settings" button of a scene is, as its left, top,
/// width and height in pixels from the scene's center.
pub type Button = (f32, f32, f32, f32);

/// The preview's and the window's picture: `view` painted into `root`,
/// which the caller sizes and may resize, as every part keeps its place
/// from the edges or the center. `photo` covers the whole area; `named`
/// adds the camera's name at the top, and `button` an "Open Settings"
/// button under a message only Settings can answer.
pub fn paint_scene(
    gfx: &Gfx,
    root: &ContainerVisual,
    view: &View,
    scale: f32,
    photo: Option<&CompositionBrush>,
    named: bool,
    button: bool,
) -> Result<Option<Button>> {
    let t = view.text();
    let pictured = view.shot.is_some() && photo.is_some();
    backdrop(gfx, root)?;
    if let Some(photo) = photo.filter(|_| view.shot.is_some()) {
        fill(gfx, root, photo, 1.0)?;
    }
    let message = view.status.message(t, pictured);
    let margin = 10.0 * scale;
    if named {
        let name = gfx.pill_brush(view.title(), 0.92 * scale, false, 220.0 * scale)?;
        label(gfx, root, &name, margin, margin, 1.0)?;
    }
    if let Some((text, offline)) = view.badge().filter(|_| !view.status.needs_settings()) {
        let badge = if offline {
            offline_pill(gfx, &text, 0.92 * scale, 280.0 * scale)?
        } else {
            gfx.pill_brush(&text, 0.92 * scale, false, 280.0 * scale)?
        };
        let sprite = label(gfx, root, &badge, 0.0, 0.0, 1.0)?;
        sprite.SetRelativeOffsetAdjustment(Vector3::new(0.0, 1.0, 0.0))?;
        sprite.SetOffset(Vector3::new(margin, -(margin + badge.height).round(), 0.0))?;
    }
    let Some(message) = message else {
        return Ok(None);
    };
    if pictured {
        scrim(gfx, root, 0.55)?;
    }
    // The message block, centered: a symbol, the words, maybe a button.
    let glyph = if view.status.needs_settings() || view.status == Status::Unexpected {
        WARNING_GLYPH
    } else {
        CAMERA_GLYPH
    };
    let symbol = gfx.glyph_brush(&[(glyph, 1.0)], 1.6 * scale, Ink::Light)?;
    let words = gfx.text_brush_wrapped(message, scale, 13.0, false, Ink::Light, 280.0 * scale)?;
    let action = if button && view.status.needs_settings() {
        Some(gfx.pill_brush(t.open_settings, scale, true, 280.0 * scale)?)
    } else {
        None
    };
    let gap = 8.0 * scale;
    let width = [
        Some(symbol.width),
        Some(words.width),
        action.as_ref().map(|a| a.width),
    ]
    .into_iter()
    .flatten()
    .fold(1.0_f32, f32::max)
    .ceil();
    let words_top = symbol.height + gap;
    let action_top = words_top + words.height + 1.5 * gap;
    let height = action
        .as_ref()
        .map_or(words_top + words.height, |a| action_top + a.height)
        .ceil();
    let block = gfx.compositor.CreateContainerVisual()?;
    block.SetSize(Vector2::new(width, height))?;
    block.SetRelativeOffsetAdjustment(Vector3::new(0.5, 0.5, 0.0))?;
    block.SetAnchorPoint(Vector2::new(0.5, 0.5))?;
    root.Children()?.InsertAtTop(&block)?;
    let centered = |w: f32| (width - w) / 2.0;
    label(gfx, &block, &symbol, centered(symbol.width), 0.0, 0.92)?;
    label(gfx, &block, &words, centered(words.width), words_top, 0.95)?;
    Ok(match action {
        Some(action) => {
            let x = centered(action.width);
            label(gfx, &block, &action, x, action_top, 1.0)?;
            Some((
                x - width / 2.0,
                action_top - height / 2.0,
                action.width,
                action.height,
            ))
        }
        None => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_settings_can_answer_a_refused_key_a_new_certificate_or_a_missing_camera() {
        for status in [
            Status::Setup,
            Status::Unauthorized,
            Status::Certificate,
            Status::Missing,
        ] {
            assert!(status.needs_settings(), "{status:?}");
            // Said whether or not an older picture is there.
            for pictured in [false, true] {
                assert!(status.message(text::text(Language::En), pictured).is_some());
            }
        }
        for status in [
            Status::Connecting,
            Status::Fresh,
            Status::Offline,
            Status::Unexpected,
        ] {
            assert!(!status.needs_settings(), "{status:?}");
        }
        // An older picture speaks for itself while the console is away.
        let t = text::text(Language::En);
        assert_eq!(Status::Offline.message(t, true), None);
        assert_eq!(Status::Offline.message(t, false), Some(t.offline));
        assert_eq!(Status::Fresh.message(t, false), None);
    }

    #[test]
    fn a_view_redraws_when_its_picture_status_name_or_language_change() {
        let view = View {
            shot: None,
            status: Status::Connecting,
            name: "Door".into(),
            language: Language::En,
        };
        let same = view.clone();
        assert_eq!(view.revision(), same.revision());
        let shot = Rc::new(Shot {
            image: IconImage {
                width: 1,
                height: 1,
                bgra: vec![0; 4],
            },
            taken: SYSTEMTIME::default(),
            number: 1,
        });
        for changed in [
            View {
                shot: Some(shot),
                ..view.clone()
            },
            View {
                status: Status::Offline,
                ..view.clone()
            },
            View {
                name: "Yard".into(),
                ..view.clone()
            },
            View {
                language: Language::Es,
                ..view.clone()
            },
        ] {
            assert_ne!(changed.revision(), view.revision());
        }
    }
}
