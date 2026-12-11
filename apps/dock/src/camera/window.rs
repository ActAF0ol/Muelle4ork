//! The camera's own window: no Windows title bar, just the picture, 16:9
//! whatever its size. Dragged anywhere by the picture, resized from its
//! edges, back where it was the next time it opens, and above the others
//! while pinned. While the pointer is over it a glass bar fades in at the
//! top with the camera's name and its buttons: Live, Protect, refresh,
//! pin and close. Live video, when on, plays in place of the snapshot.
//! It has no minimize button: Muelle's Dock lists no window of its own, so
//! a minimized one would be out of reach. What it does is decided in
//! `app/camera`.
use super::{Button, Status, View};
use crate::{
    gfx::{Gfx, Ink},
    weather,
};
use anyhow::Result;
use muelle_config::CameraWindow;
use std::{cell::Cell, sync::OnceLock};
use windows::{
    Foundation::TimeSpan,
    UI::{
        Color,
        Composition::{
            CompositionBrush, ContainerVisual, Desktop::DesktopWindowTarget, SpriteVisual,
        },
    },
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::{
            Dwm::{
                DWMWA_BORDER_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE, DwmExtendFrameIntoClientArea,
                DwmSetWindowAttribute,
            },
            Gdi::{MONITOR_DEFAULTTONULL, MonitorFromRect, ScreenToClient},
        },
        System::{LibraryLoader::GetModuleHandleW, WinRT::Composition::ICompositorDesktopInterop},
        UI::{
            Controls::MARGINS,
            HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi},
            Input::KeyboardAndMouse::VK_ESCAPE,
            WindowsAndMessaging::{
                AppendMenuW, CheckMenuItem, CreateWindowExW, DefWindowProcW, DestroyWindow,
                GA_ROOT, GWLP_USERDATA, GetAncestor, GetClientRect, GetCursorPos, GetSystemMenu,
                GetWindowLongPtrW, GetWindowRect, HTBOTTOM, HTBOTTOMLEFT, HTBOTTOMRIGHT, HTCAPTION,
                HTCLIENT, HTLEFT, HTRIGHT, HTTOP, HTTOPLEFT, HTTOPRIGHT, HWND_NOTOPMOST,
                HWND_TOPMOST, IDC_ARROW, IDC_HAND, IsIconic, IsWindowVisible, IsZoomed, KillTimer,
                LoadCursorW, LoadIconW, MF_BYCOMMAND, MF_CHECKED, MF_SEPARATOR, MF_STRING,
                MF_UNCHECKED, MINMAXINFO, NCCALCSIZE_PARAMS, RegisterClassExW, SIZE_MINIMIZED,
                SM_CXPADDEDBORDER, SM_CXSIZEFRAME, SM_CYSIZEFRAME, SW_RESTORE, SW_SHOWNORMAL,
                SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SetCursor,
                SetForegroundWindow, SetTimer, SetWindowLongPtrW, SetWindowPos, SetWindowTextW,
                ShowWindow, WINDOW_EX_STYLE, WINDOW_STYLE, WM_CLOSE, WM_DPICHANGED,
                WM_EXITSIZEMOVE, WM_GETMINMAXINFO, WM_KEYDOWN, WM_LBUTTONUP, WM_MOUSEMOVE,
                WM_NCCALCSIZE, WM_NCHITTEST, WM_NCMOUSEMOVE, WM_SETCURSOR, WM_SIZE, WM_SIZING,
                WM_SYSCOMMAND, WM_TIMER, WMSZ_BOTTOM, WMSZ_BOTTOMLEFT, WMSZ_LEFT, WMSZ_TOP,
                WMSZ_TOPLEFT, WMSZ_TOPRIGHT, WNDCLASSEXW, WS_CAPTION, WS_EX_APPWINDOW,
                WS_EX_NOREDIRECTIONBITMAP, WS_EX_TOPMOST, WS_OVERLAPPED, WS_SYSMENU, WS_THICKFRAME,
                WindowFromPoint,
            },
        },
    },
    core::{HSTRING, Interface, PCWSTR, h, w},
};
use windows_numerics::{Vector2, Vector3};

/// What the window tells the app, as `crate::app::camera_window_signal`'s
/// action.
pub mod action {
    /// Its close button, Esc, or Alt+F4.
    pub const CLOSE: usize = 0;
    /// Its pin, or "Always on top" in its system menu.
    pub const PIN: usize = 1;
    /// Moved or resized: where it is now is worth keeping.
    pub const MOVED: usize = 2;
    /// "Open Settings", under a message only Settings can answer.
    pub const SETTINGS: usize = 3;
    /// Moved to a monitor of another scale: its text is drawn again.
    pub const RESCALED: usize = 4;
    /// Its refresh button: a snapshot now.
    pub const REFRESH: usize = 5;
    /// Its Live button: live video on or off.
    pub const LIVE: usize = 6;
    /// Its Protect button: the camera in UniFi Protect's own site.
    pub const PROTECT: usize = 7;
    /// Minimized, or shown again: whether it is on screen changed.
    pub const SHOWN: usize = 8;
}

/// The picture's side ratio, which resizing keeps.
const RATIO: f32 = 16.0 / 9.0;
/// The picture's width when the window first opens, and its least, at 100%.
const START_WIDTH: f32 = 640.0;
const MIN_WIDTH: f32 = 320.0;
/// The bar's round buttons: their side, the margin around the row and the
/// gap between them, at 100%.
const BUTTON_SIDE: f32 = 30.0;
const BAR_MARGIN: f32 = 8.0;
const BUTTON_GAP: f32 = 6.0;
/// The icon font's symbols on the bar's buttons.
const CLOSE_GLYPH: char = '\u{E711}';
const PIN_GLYPH: char = '\u{E718}';
const PINNED_GLYPH: char = '\u{E840}';
/// The most controls the bar has.
const CONTROLS: usize = 5;
/// The window's border on Windows 11, a light glass gray (0x00BBGGRR).
const BORDER: u32 = 128 | (128 << 8) | (134 << 16);
/// "Always on top" in the system menu; system commands are multiples of 16.
const SYSTEM_PIN: u32 = 0x0010;
/// While the bar shows, how often the pointer is looked for over the
/// window; once it's gone, the bar fades out.
const HOVER_TIMER: usize = 1;
const HOVER_POLL_MS: u32 = 200;
const FADE_MS: i64 = 180;

fn style() -> WINDOW_STYLE {
    // A caption and a thick frame, though neither is drawn: Windows keeps
    // its shadow, snapping, Alt+Space and rounded corners for them.
    WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_THICKFRAME
}

fn ex_style(on_top: bool) -> WINDOW_EX_STYLE {
    let base = WS_EX_APPWINDOW | WS_EX_NOREDIRECTIONBITMAP;
    if on_top { base | WS_EX_TOPMOST } else { base }
}

/// A bar control: its action and its left and right edges, each as a
/// distance back from the window's right edge.
type Control = (usize, f32, f32);
type Controls = [Option<Control>; CONTROLS];

/// What the window procedure reaches without the app: the visuals it
/// resizes and fades, and where its buttons are.
struct Inner {
    root: ContainerVisual,
    /// The bar, shown while the pointer is over the window.
    bar: Cell<Option<ContainerVisual>>,
    controls: Cell<Controls>,
    /// "Open Settings", from the picture's center.
    button: Cell<Option<Button>>,
    scale: Cell<f32>,
    /// The bar shows, and the pointer is being watched.
    hovered: Cell<bool>,
    minimized: Cell<bool>,
}

/// What the bar was drawn for; any change draws it again.
#[derive(Clone, PartialEq)]
struct BarKey {
    scale: u32,
    on_top: bool,
    refreshable: bool,
    live: bool,
    title: String,
    live_text: &'static str,
}

pub struct Window {
    hwnd: HWND,
    target: DesktopWindowTarget,
    inner: Box<Inner>,
    scene: ContainerVisual,
    drawn: u64,
    pub on_top: bool,
    /// Live video is on: the Live button shows it.
    live: bool,
    /// The live video's picture, while there is one.
    video: Option<CompositionBrush>,
    /// The video's picture `scene` was drawn with: the player's, never
    /// closed with the scene.
    scene_video: Option<CompositionBrush>,
    /// The scale `scene` was drawn at.
    drawn_scale: f32,
    bar_drawn: Option<BarKey>,
    /// The refresh symbol, which turns while `busy`.
    glyph: Option<SpriteVisual>,
    busy: bool,
}

impl Window {
    /// Opens where `saved` says when that is still on a monitor, or else
    /// centered on `screen`, the Dock's monitor, at `scale`.
    pub fn new(
        gfx: &Gfx,
        view: &View,
        saved: Option<CameraWindow>,
        on_top: bool,
        screen: RECT,
        scale: f32,
    ) -> Result<Self> {
        let bounds = saved
            .filter(CameraWindow::valid)
            .map(|saved| RECT {
                left: saved.x,
                top: saved.y,
                right: saved.x + saved.width,
                bottom: saved.y + saved.height,
            })
            // SAFETY: Plain query.
            .filter(|rect| !unsafe { MonitorFromRect(rect, MONITOR_DEFAULTTONULL) }.is_invalid())
            .unwrap_or_else(|| centered(screen, scale));
        let hwnd = create(bounds, on_top, view.title())?;
        let root = gfx.compositor.CreateContainerVisual()?;
        let inner = Box::new(Inner {
            root: root.clone(),
            bar: Cell::new(None),
            controls: Cell::new([None; CONTROLS]),
            button: Cell::new(None),
            scale: Cell::new(dpi_scale(hwnd)),
            hovered: Cell::new(false),
            minimized: Cell::new(false),
        });
        // SAFETY: Our own new window.
        let target = unsafe {
            gfx.compositor
                .cast::<ICompositorDesktopInterop>()?
                .CreateDesktopWindowTarget(hwnd, false)
        };
        let target = match target {
            Ok(target) => target,
            Err(error) => {
                // SAFETY: Our own window, never shown.
                unsafe {
                    let _ = DestroyWindow(hwnd);
                }
                return Err(error.into());
            }
        };
        let scale = inner.scale.get();
        let mut window = Self {
            hwnd,
            target,
            scene: gfx.compositor.CreateContainerVisual()?,
            inner,
            drawn: 0,
            on_top,
            live: false,
            video: None,
            scene_video: None,
            drawn_scale: scale,
            bar_drawn: None,
            glyph: None,
            busy: false,
        };
        window.target.SetRoot(&window.inner.root)?;
        // An empty scene until the first drawing below takes its place.
        window.inner.root.Children()?.InsertAtTop(&window.scene)?;
        // The picture follows the window's size from here on.
        // SAFETY: `inner` lives in its box as long as the window does.
        unsafe {
            SetWindowLongPtrW(
                hwnd,
                GWLP_USERDATA,
                std::ptr::from_ref::<Inner>(&window.inner) as isize,
            );
        }
        fit(hwnd);
        sync_size(hwnd, &window.inner);
        window.redraw(gfx, view)?;
        window.system_menu(view)?;
        // SAFETY: Our own window, shown and brought forward as a click on
        // the tile asked.
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNORMAL);
            let _ = SetForegroundWindow(hwnd);
        }
        Ok(window)
    }

    pub fn hwnd(&self) -> HWND {
        self.hwnd
    }

    /// Whether it is on screen: open and not minimized.
    pub fn showing(&self) -> bool {
        // SAFETY: Plain queries on our own window.
        unsafe { IsWindowVisible(self.hwnd).as_bool() && !IsIconic(self.hwnd).as_bool() }
    }

    /// Brings it back to the front, as opening it again does.
    pub fn bring_forward(&self) {
        // SAFETY: Our own window.
        unsafe {
            if IsIconic(self.hwnd).as_bool() {
                let _ = ShowWindow(self.hwnd, SW_RESTORE);
            }
            let _ = SetForegroundWindow(self.hwnd);
        }
    }

    /// Shows `view` if it changed, or if the window moved to a monitor of
    /// another scale.
    pub fn update(&mut self, gfx: &Gfx, view: &View) -> Result<()> {
        if view.revision() == self.drawn && self.inner.scale.get() == self.drawn_scale {
            return Ok(());
        }
        // SAFETY: Our own window.
        unsafe { SetWindowTextW(self.hwnd, &HSTRING::from(view.title()))? };
        self.redraw(gfx, view)
    }

    /// Live video on or off, as the Live button shows; `video` is its
    /// picture once there is one, shown over the last snapshot, which stays
    /// below until the first video picture covers it.
    pub fn set_live(
        &mut self,
        gfx: &Gfx,
        view: &View,
        live: bool,
        video: Option<CompositionBrush>,
    ) -> Result<()> {
        let same_video = match (&self.video, &video) {
            (Some(old), Some(new)) => old == new,
            (None, None) => true,
            _ => false,
        };
        if self.live == live && same_video {
            return Ok(());
        }
        self.live = live;
        if same_video {
            return self.sync_bar(gfx, view);
        }
        self.video = video;
        self.redraw(gfx, view)
    }

    fn redraw(&mut self, gfx: &Gfx, view: &View) -> Result<()> {
        let scale = self.inner.scale.get();
        let scene = gfx.compositor.CreateContainerVisual()?;
        scene.SetRelativeSizeAdjustment(Vector2::new(1.0, 1.0))?;
        // The compositor stretches one copy at the picture's own size: no
        // drawing while the window is resized.
        let photo = match &view.shot {
            Some(shot) => {
                let surface = gfx.image_surface(&shot.image)?;
                let brush = gfx.compositor.CreateSurfaceBrushWithSurface(&surface)?;
                brush.SetStretch(windows::UI::Composition::CompositionStretch::UniformToFill)?;
                brush.SetHorizontalAlignmentRatio(0.5)?;
                brush.SetVerticalAlignmentRatio(0.5)?;
                brush.SetBitmapInterpolationMode(
                    windows::UI::Composition::CompositionBitmapInterpolationMode::Linear,
                )?;
                Some(brush.cast()?)
            }
            None => None,
        };
        let button = super::paint_scene(
            gfx,
            &scene,
            view,
            scale,
            photo.as_ref(),
            self.video.as_ref(),
            false,
            true,
        )?;
        let children = self.inner.root.Children()?;
        // Under the bar, which stays: a refresh turning as the picture it
        // asked for arrives goes on turning smoothly.
        children.InsertAtBottom(&scene)?;
        let _ = children.Remove(&self.scene);
        let old = std::mem::replace(&mut self.scene, scene);
        if let Some(video) = std::mem::replace(&mut self.scene_video, self.video.clone()) {
            release_video(&old, &video);
        }
        weather::close_tree(&old);
        self.inner.button.set(button);
        self.drawn = view.revision();
        self.drawn_scale = scale;
        self.sync_bar(gfx, view)
    }

    /// The bar, drawn again when anything on it changed.
    fn sync_bar(&mut self, gfx: &Gfx, view: &View) -> Result<()> {
        let scale = self.inner.scale.get();
        let key = BarKey {
            scale: scale.to_bits(),
            on_top: self.on_top,
            refreshable: view.status != Status::Setup,
            live: self.live,
            title: view.title().to_owned(),
            live_text: view.text().live,
        };
        if self.bar_drawn.as_ref() == Some(&key) {
            return Ok(());
        }
        let (bar, glyph, controls) = bar(gfx, scale, &key)?;
        if !self.inner.hovered.get() {
            bar.SetOpacity(0.0)?;
        }
        let children = self.inner.root.Children()?;
        children.InsertAtTop(&bar)?;
        if let Some(old) = self.inner.bar.take() {
            let _ = children.Remove(&old);
            weather::close_tree(&old);
        }
        self.inner.bar.set(Some(bar));
        self.inner.controls.set(controls);
        self.bar_drawn = Some(key);
        self.glyph = glyph;
        if self.busy
            && let Some(glyph) = &self.glyph
        {
            super::spin(glyph, true)?;
        }
        Ok(())
    }

    /// Turns the refresh symbol while a snapshot is on its way.
    pub fn set_busy(&mut self, busy: bool) -> Result<()> {
        if self.busy == busy {
            return Ok(());
        }
        self.busy = busy;
        match &self.glyph {
            Some(glyph) => super::spin(glyph, busy),
            None => Ok(()),
        }
    }

    /// Keeps it above other windows, or lets it go back among them.
    pub fn set_on_top(&mut self, gfx: &Gfx, view: &View, on_top: bool) -> Result<()> {
        self.on_top = on_top;
        // SAFETY: Our own window.
        unsafe {
            SetWindowPos(
                self.hwnd,
                Some(if on_top { HWND_TOPMOST } else { HWND_NOTOPMOST }),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            )?;
            let menu = GetSystemMenu(self.hwnd, false);
            let _ = CheckMenuItem(
                menu,
                SYSTEM_PIN,
                (MF_BYCOMMAND | if on_top { MF_CHECKED } else { MF_UNCHECKED }).0,
            );
        }
        // The pin's look follows.
        self.sync_bar(gfx, view)
    }

    fn system_menu(&self, view: &View) -> Result<()> {
        // SAFETY: Our own window's menu; the text lives for the call.
        unsafe {
            let menu = GetSystemMenu(self.hwnd, false);
            AppendMenuW(menu, MF_SEPARATOR, 0, None)?;
            let label = HSTRING::from(view.text().on_top);
            let flags = MF_STRING
                | if self.on_top {
                    MF_CHECKED
                } else {
                    MF_UNCHECKED
                };
            AppendMenuW(menu, flags, SYSTEM_PIN as usize, PCWSTR(label.as_ptr()))?;
        }
        Ok(())
    }

    /// Where the window is, worth keeping; nothing while it is minimized.
    pub fn placement(&self) -> Option<CameraWindow> {
        let mut rect = RECT::default();
        // SAFETY: Our own window; writes only the local rectangle.
        unsafe {
            if IsIconic(self.hwnd).as_bool() || GetWindowRect(self.hwnd, &mut rect).is_err() {
                return None;
            }
        }
        Some(CameraWindow {
            x: rect.left,
            y: rect.top,
            width: rect.right - rect.left,
            height: rect.bottom - rect.top,
        })
        .filter(CameraWindow::valid)
    }
}

impl Drop for Window {
    fn drop(&mut self) {
        // SAFETY: Our own window. Its procedure stops reaching `inner`
        // before the window and its box go.
        unsafe {
            let _ = KillTimer(Some(self.hwnd), HOVER_TIMER);
            SetWindowLongPtrW(self.hwnd, GWLP_USERDATA, 0);
        }
        let _ = self
            .target
            .SetRoot(None::<&windows::UI::Composition::Visual>);
        let _ = self.target.Close();
        if let Some(video) = &self.scene_video {
            release_video(&self.scene, video);
        }
        weather::close_tree(&self.inner.root);
        // SAFETY: Our own window, destroyed once.
        unsafe {
            let _ = DestroyWindow(self.hwnd);
        }
    }
}

/// The bar's row of controls: its top and bottom at `scale`.
fn row(scale: f32) -> (f32, f32) {
    let margin = (BAR_MARGIN * scale).round();
    (margin, margin + (BUTTON_SIDE * scale).round())
}

/// The bar's controls from the right edge in: close, pin, then refresh
/// when `refreshable`, Protect, and Live (`live_width` wide) when
/// `refreshable`.
fn controls(scale: f32, refreshable: bool, live_width: f32) -> Controls {
    use action::{CLOSE, LIVE, PIN, PROTECT, REFRESH};
    let side = (BUTTON_SIDE * scale).round();
    let gap = (BUTTON_GAP * scale).round();
    let wanted = [
        (CLOSE, side, true),
        (PIN, side, true),
        (REFRESH, side, refreshable),
        (PROTECT, side, true),
        (LIVE, live_width.ceil(), refreshable),
    ];
    let mut out = [None; CONTROLS];
    let mut end = (BAR_MARGIN * scale).round();
    for (slot, (action, width, _)) in wanted.into_iter().filter(|w| w.2).enumerate() {
        out[slot] = Some((action, end + width, end));
        end += width + gap;
    }
    out
}

/// The bar: a shade from the top, the camera's name, and its controls,
/// laid out from the right edge so they follow the window's width. And the
/// refresh symbol, which turns, and where the controls are.
fn bar(
    gfx: &Gfx,
    scale: f32,
    key: &BarKey,
) -> Result<(ContainerVisual, Option<SpriteVisual>, Controls)> {
    let c = &gfx.compositor;
    let (top, bottom) = row(scale);
    let height = top + bottom;
    let side = bottom - top;
    let bar = c.CreateContainerVisual()?;
    bar.SetRelativeSizeAdjustment(Vector2::new(1.0, 0.0))?;
    bar.SetSize(Vector2::new(0.0, height))?;
    // Dark at the very top, clear below the buttons: the name and the
    // buttons read over any picture.
    let shade = c.CreateLinearGradientBrush()?;
    shade.SetStartPoint(Vector2::new(0.0, 0.0))?;
    shade.SetEndPoint(Vector2::new(0.0, 1.0))?;
    for (at, alpha) in [(0.0, 150), (0.55, 90), (1.0, 0)] {
        shade
            .ColorStops()?
            .Append(&c.CreateColorGradientStopWithOffsetAndColor(
                at,
                Color {
                    A: alpha,
                    R: 0,
                    G: 0,
                    B: 0,
                },
            )?)?;
    }
    let backdrop = c.CreateSpriteVisual()?;
    backdrop.SetBrush(&shade)?;
    backdrop.SetRelativeSizeAdjustment(Vector2::new(1.0, 0.0))?;
    backdrop.SetSize(Vector2::new(0.0, (height * 1.6).round()))?;
    bar.Children()?.InsertAtTop(&backdrop)?;
    // Red while live video is on, glass while it's off.
    let pill = if key.refreshable {
        Some(if key.live {
            gfx.tinted_pill_brush(
                key.live_text,
                scale,
                [0.86, 0.19, 0.17, 0.94],
                [1.0, 1.0, 1.0, 0.98],
                160.0 * scale,
            )?
        } else {
            gfx.pill_brush(key.live_text, scale, false, 160.0 * scale)?
        })
    } else {
        None
    };
    let layout = controls(
        scale,
        key.refreshable,
        pill.as_ref().map_or(0.0, |p| p.width),
    );
    let buttons = c.CreateContainerVisual()?;
    buttons.SetRelativeOffsetAdjustment(Vector3::new(1.0, 0.0, 0.0))?;
    bar.Children()?.InsertAtTop(&buttons)?;
    let mut spinner = None;
    for &(action, start, _) in layout.iter().flatten() {
        if action == action::LIVE {
            if let Some(pill) = &pill {
                super::label(
                    gfx,
                    &buttons,
                    pill,
                    -start,
                    top + (side - pill.height) / 2.0,
                    1.0,
                )?;
            }
            continue;
        }
        let glyph = match action {
            action::CLOSE => CLOSE_GLYPH,
            action::PIN if key.on_top => PINNED_GLYPH,
            action::PIN => PIN_GLYPH,
            action::REFRESH => super::REFRESH_GLYPH,
            _ => super::PROTECT_GLYPH,
        };
        // A smaller symbol than the Dock's: the buttons are small. The pin
        // is lit while the window stays on top; it is part of the bar, so it
        // shows and fades with it.
        let on = action == action::PIN && key.on_top;
        let (button, symbol) = super::toggle_button(gfx, side, glyph, 0.85 * scale, on)?;
        button.SetOffset(Vector3::new(-start, top, 0.0))?;
        buttons.Children()?.InsertAtTop(&button)?;
        if action == action::REFRESH {
            spinner = Some(symbol);
        }
    }
    // The name, cut where the controls begin.
    let reserved = layout
        .iter()
        .flatten()
        .map(|&(_, start, _)| start)
        .fold(0.0_f32, f32::max);
    let left = (BAR_MARGIN * scale).round() + (4.0 * scale).round();
    let room = c.CreateContainerVisual()?;
    room.SetOffset(Vector3::new(left, 0.0, 0.0))?;
    room.SetRelativeSizeAdjustment(Vector2::new(1.0, 0.0))?;
    room.SetSize(Vector2::new(
        -(left + reserved + (BUTTON_GAP * scale).round()),
        height,
    ))?;
    room.SetClip(&c.CreateInsetClip()?)?;
    let name = gfx.text_brush(&key.title, scale, true, Ink::Light)?;
    super::label(
        gfx,
        &room,
        &name,
        0.0,
        (top + bottom - name.height) / 2.0,
        1.0,
    )?;
    bar.Children()?.InsertAtTop(&room)?;
    Ok((bar, spinner, layout))
}

fn dpi_scale(hwnd: HWND) -> f32 {
    // SAFETY: Plain query on our own window.
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    if dpi == 0 { 1.0 } else { dpi as f32 / 96.0 }
}

/// Where the window opens the first time: its start size, in the middle
/// of `screen`. With no frame, the window is the picture.
fn centered(screen: RECT, scale: f32) -> RECT {
    let w = (START_WIDTH * scale).round() as i32;
    let h = (START_WIDTH / RATIO * scale).round() as i32;
    let left = screen.left + ((screen.right - screen.left) - w) / 2;
    let top = screen.top + ((screen.bottom - screen.top) - h) / 2;
    RECT {
        left,
        top,
        right: left + w,
        bottom: top + h,
    }
}

/// The frame's width and height: the window's size less its client area.
/// None is drawn, so this is 0 but for a moment while Windows applies that.
fn frame(hwnd: HWND) -> (i32, i32) {
    let (mut window, mut client) = (RECT::default(), RECT::default());
    // SAFETY: Our own window; writes only the local rectangles.
    unsafe {
        if GetWindowRect(hwnd, &mut window).is_err() || GetClientRect(hwnd, &mut client).is_err() {
            return (0, 0);
        }
    }
    (
        (window.right - window.left) - (client.right - client.left),
        (window.bottom - window.top) - (client.bottom - client.top),
    )
}

/// The client height that keeps the picture 16:9 at `width`.
fn height_for(width: i32) -> i32 {
    (width as f32 / RATIO).round() as i32
}

fn width_for(height: i32) -> i32 {
    (height as f32 * RATIO).round() as i32
}

/// Makes the client area 16:9 again, keeping its width: a window saved
/// with a frame, before the frame went, or on a monitor of another scale.
fn fit(hwnd: HWND) {
    let mut client = RECT::default();
    // SAFETY: Our own window; writes only the local rectangle.
    if unsafe { GetClientRect(hwnd, &mut client) }.is_err() {
        return;
    }
    let width = client.right - client.left;
    let height = height_for(width);
    if height == client.bottom - client.top {
        return;
    }
    let (fw, fh) = frame(hwnd);
    // SAFETY: Our own window.
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            None,
            0,
            0,
            width + fw,
            height + fh,
            SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
        );
    }
}

/// Keeps `rect`, the window being resized by its `side`, around a 16:9
/// client area; `frame` is the window's size less its client area.
pub(crate) fn keep_ratio(rect: &mut RECT, side: u32, frame: (i32, i32), least: i32) {
    let (fw, fh) = frame;
    let width = (rect.right - rect.left - fw).max(least);
    let height = (rect.bottom - rect.top - fh).max(height_for(least));
    match side {
        // Dragging the top or bottom edge: the height leads.
        WMSZ_TOP | WMSZ_BOTTOM => {
            let width = width_for(height);
            if side == WMSZ_TOP {
                rect.top = rect.bottom - height - fh;
            } else {
                rect.bottom = rect.top + height + fh;
            }
            rect.right = rect.left + width + fw;
        }
        // Any other edge or corner: the width leads, and the height
        // follows from the edge being dragged.
        _ => {
            let height = height_for(width);
            if side == WMSZ_LEFT || side == WMSZ_TOPLEFT || side == WMSZ_BOTTOMLEFT {
                rect.left = rect.right - width - fw;
            } else {
                rect.right = rect.left + width + fw;
            }
            if side == WMSZ_TOPLEFT || side == WMSZ_TOPRIGHT {
                rect.top = rect.bottom - height - fh;
            } else {
                rect.bottom = rect.top + height + fh;
            }
        }
    }
}

fn sync_size(hwnd: HWND, inner: &Inner) {
    let mut client = RECT::default();
    // SAFETY: Our own window; writes only the local rectangle.
    if unsafe { GetClientRect(hwnd, &mut client) }.is_ok() {
        let _ = inner.root.SetSize(Vector2::new(
            (client.right - client.left) as f32,
            (client.bottom - client.top) as f32,
        ));
    }
}

/// What a click at `(x, y)`, in a client area `width` by `height`, reaches:
/// a control on the bar, or the "Open Settings" button in the middle.
fn hit_at(
    controls: &Controls,
    button: Option<Button>,
    scale: f32,
    size: (f32, f32),
    (x, y): (f32, f32),
) -> Option<usize> {
    let (width, height) = size;
    let (top, bottom) = row(scale);
    if y >= top && y < bottom {
        for &(action, start, end) in controls.iter().flatten() {
            if x >= width - start && x < width - end {
                return Some(action);
            }
        }
    }
    let (cx, cy) = (width / 2.0, height / 2.0);
    if let Some((left, top, w, h)) = button
        && x >= cx + left
        && x < cx + left + w
        && y >= cy + top
        && y < cy + top + h
    {
        return Some(action::SETTINGS);
    }
    None
}

fn hit(hwnd: HWND, inner: &Inner, point: POINT) -> Option<usize> {
    let mut client = RECT::default();
    // SAFETY: Our own window; writes only the local rectangle.
    unsafe { GetClientRect(hwnd, &mut client) }.ok()?;
    hit_at(
        &inner.controls.get(),
        inner.button.get(),
        inner.scale.get(),
        (client.right as f32, client.bottom as f32),
        (point.x as f32, point.y as f32),
    )
}

/// Which part of the window the screen point `(x, y)` is over: a resizing
/// edge, a button (the client area), or else the picture, which drags the
/// window as a title bar would.
fn hit_test(hwnd: HWND, inner: Option<&Inner>, x: i32, y: i32) -> u32 {
    let mut rect = RECT::default();
    // SAFETY: Our own window; writes only the local rectangle.
    if unsafe { GetWindowRect(hwnd, &mut rect) }.is_err() {
        return HTCLIENT;
    }
    // SAFETY: Plain query.
    if !unsafe { IsZoomed(hwnd) }.as_bool() {
        // SAFETY: Plain queries.
        let edge = unsafe {
            let dpi = GetDpiForWindow(hwnd).max(96);
            GetSystemMetricsForDpi(SM_CXSIZEFRAME, dpi)
                + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi)
        }
        .max(4);
        let (left, right) = (x < rect.left + edge, x >= rect.right - edge);
        let (top, bottom) = (y < rect.top + edge, y >= rect.bottom - edge);
        let side = match (left, right, top, bottom) {
            (true, _, true, _) => Some(HTTOPLEFT),
            (_, true, true, _) => Some(HTTOPRIGHT),
            (true, _, _, true) => Some(HTBOTTOMLEFT),
            (_, true, _, true) => Some(HTBOTTOMRIGHT),
            (true, ..) => Some(HTLEFT),
            (_, true, ..) => Some(HTRIGHT),
            (_, _, true, _) => Some(HTTOP),
            (.., true) => Some(HTBOTTOM),
            _ => None,
        };
        if let Some(side) = side {
            return side;
        }
    }
    // The client area's own corner: inset by the frame when maximized.
    let mut point = POINT { x, y };
    // SAFETY: Our own window; writes only the local point.
    if !unsafe { ScreenToClient(hwnd, &mut point) }.as_bool() {
        point = POINT {
            x: x - rect.left,
            y: y - rect.top,
        };
    }
    match inner.and_then(|inner| hit(hwnd, inner, point)) {
        Some(_) => HTCLIENT,
        None => HTCAPTION,
    }
}

/// Takes `video` off the sprites of `scene` that show it, so closing the
/// scene leaves it alone: it is the player's, which may still be playing.
fn release_video(scene: &ContainerVisual, video: &CompositionBrush) {
    let Ok(video) = video.cast::<windows::core::IUnknown>() else {
        return;
    };
    let Ok(children) = scene.Children() else {
        return;
    };
    for child in children {
        if let Ok(sprite) = child.cast::<SpriteVisual>()
            && let Ok(brush) = sprite.Brush()
            && brush
                .cast::<windows::core::IUnknown>()
                .is_ok_and(|brush| brush == video)
        {
            let _ = sprite.SetBrush(None::<&CompositionBrush>);
        }
    }
}

/// The bar fades in, or out.
fn show_bar(inner: &Inner, shown: bool) {
    let bar = inner.bar.take();
    if let Some(bar) = &bar
        && let Ok(compositor) = bar.Compositor()
        && let Ok(fade) = compositor.CreateScalarKeyFrameAnimation()
    {
        let _ = fade.SetDuration(TimeSpan {
            Duration: FADE_MS * 10_000,
        });
        let _ = fade.InsertKeyFrame(1.0, if shown { 1.0 } else { 0.0 });
        let _ = bar.StartAnimation(h!("Opacity"), &fade);
    }
    inner.bar.set(bar);
}

/// The pointer moved over the window: the bar shows, and the pointer is
/// watched until it leaves.
fn hovering(hwnd: HWND, inner: &Inner) {
    if inner.hovered.replace(true) {
        return;
    }
    show_bar(inner, true);
    // SAFETY: Our own window's timer.
    unsafe { SetTimer(Some(hwnd), HOVER_TIMER, HOVER_POLL_MS, None) };
}

/// Whether the pointer is over this window, and nothing covers it there.
fn pointer_over(hwnd: HWND) -> bool {
    let mut point = POINT::default();
    // SAFETY: Writes only the local point; plain queries.
    unsafe {
        GetCursorPos(&mut point).is_ok() && {
            let under = WindowFromPoint(point);
            !under.is_invalid() && (under == hwnd || GetAncestor(under, GA_ROOT) == hwnd)
        }
    }
}

fn create(r: RECT, on_top: bool, title: &str) -> Result<HWND> {
    static CLASS: OnceLock<()> = OnceLock::new();
    // SAFETY: Registers and creates our own window class and window.
    unsafe {
        let instance = GetModuleHandleW(None)?;
        let class = w!("MuelleCamera");
        CLASS.get_or_init(|| {
            // Muelle's own icon, the first in its resources.
            let icon = LoadIconW(
                Some(instance.into()),
                PCWSTR(std::ptr::without_provenance(1)),
            )
            .unwrap_or_default();
            RegisterClassExW(&WNDCLASSEXW {
                cbSize: size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(procedure),
                hInstance: instance.into(),
                hIcon: icon,
                hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
                lpszClassName: class,
                ..Default::default()
            });
        });
        let hwnd = CreateWindowExW(
            ex_style(on_top),
            class,
            &HSTRING::from(title),
            style(),
            r.left,
            r.top,
            r.right - r.left,
            r.bottom - r.top,
            None,
            None,
            Some(instance.into()),
            None,
        )?;
        // No frame is drawn (WM_NCCALCSIZE): Windows works the window out
        // again without one.
        let _ = SetWindowPos(
            hwnd,
            None,
            0,
            0,
            0,
            0,
            SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
        );
        // A frame a pixel deep, under the picture, keeps the shadow on
        // Windows 10.
        let _ = DwmExtendFrameIntoClientArea(
            hwnd,
            &MARGINS {
                cxLeftWidth: 0,
                cxRightWidth: 0,
                cyTopHeight: 0,
                cyBottomHeight: 1,
            },
        );
        let dark = windows::core::BOOL::from(true);
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            (&raw const dark).cast(),
            size_of_val(&dark) as u32,
        );
        // Outlined in light glass gray, as the preview is. Windows 10 has
        // no such setting and keeps its own border.
        let border = BORDER;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            (&raw const border).cast(),
            size_of_val(&border) as u32,
        );
        Ok(hwnd)
    }
}

unsafe extern "system" fn procedure(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // SAFETY: Set by `Window::new` to its boxed `Inner`, cleared before the
    // window or the box go; only this UI thread reads it.
    let inner = unsafe { (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Inner).as_ref() };
    let signal = |action: usize| crate::app::camera_window_signal(hwnd, action);
    let least = |scale: f32| (MIN_WIDTH * scale).round() as i32;
    let point_of = |l: LPARAM| {
        (
            i32::from((l.0 & 0xFFFF) as i16),
            i32::from(((l.0 >> 16) & 0xFFFF) as i16),
        )
    };
    match msg {
        WM_NCCALCSIZE if w.0 != 0 => {
            // The whole window is client area: no title bar or frame drawn.
            // Maximized, Windows places it a frame's width past the screen.
            // SAFETY: Plain query.
            if unsafe { IsZoomed(hwnd) }.as_bool()
                // SAFETY: With wParam set, `l` points to the window's params.
                && let Some(params) = unsafe { (l.0 as *mut NCCALCSIZE_PARAMS).as_mut() }
            {
                // SAFETY: Plain queries.
                let (x, y) = unsafe {
                    let dpi = GetDpiForWindow(hwnd).max(96);
                    let padded = GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
                    (
                        GetSystemMetricsForDpi(SM_CXSIZEFRAME, dpi) + padded,
                        GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) + padded,
                    )
                };
                let rect = &mut params.rgrc[0];
                rect.left += x;
                rect.right -= x;
                rect.top += y;
                rect.bottom -= y;
            }
            return LRESULT(0);
        }
        WM_NCHITTEST => {
            let (x, y) = point_of(l);
            return LRESULT(hit_test(hwnd, inner, x, y) as isize);
        }
        WM_CLOSE => {
            signal(action::CLOSE);
            return LRESULT(0);
        }
        WM_KEYDOWN if w.0 == usize::from(VK_ESCAPE.0) => {
            signal(action::CLOSE);
            return LRESULT(0);
        }
        WM_SYSCOMMAND if (w.0 as u32 & 0xFFF0) == SYSTEM_PIN => {
            signal(action::PIN);
            return LRESULT(0);
        }
        WM_EXITSIZEMOVE => signal(action::MOVED),
        WM_SIZING => {
            let scale = inner.map_or_else(|| dpi_scale(hwnd), |inner| inner.scale.get());
            // SAFETY: For WM_SIZING, `l` points to the window's new rectangle.
            if let Some(rect) = unsafe { (l.0 as *mut RECT).as_mut() } {
                keep_ratio(rect, w.0 as u32, frame(hwnd), least(scale));
                return LRESULT(1);
            }
        }
        WM_GETMINMAXINFO => {
            // SAFETY: For WM_GETMINMAXINFO, `l` points to the window's limits.
            if let Some(info) = unsafe { (l.0 as *mut MINMAXINFO).as_mut() } {
                let scale = dpi_scale(hwnd);
                let (fw, fh) = frame(hwnd);
                let width = least(scale);
                info.ptMinTrackSize = POINT {
                    x: width + fw,
                    y: height_for(width) + fh,
                };
                return LRESULT(0);
            }
        }
        WM_DPICHANGED => {
            // SAFETY: For WM_DPICHANGED, `l` points to the suggested rectangle.
            if let Some(rect) = unsafe { (l.0 as *const RECT).as_ref() } {
                // SAFETY: Our own window.
                unsafe {
                    let _ = SetWindowPos(
                        hwnd,
                        None,
                        rect.left,
                        rect.top,
                        rect.right - rect.left,
                        rect.bottom - rect.top,
                        SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                }
            }
            if let Some(inner) = inner {
                inner.scale.set(f32::from((w.0 & 0xFFFF) as u16) / 96.0);
            }
            fit(hwnd);
            signal(action::RESCALED);
            return LRESULT(0);
        }
        WM_SIZE => {
            if let Some(inner) = inner {
                let minimized = w.0 == SIZE_MINIMIZED as usize;
                if inner.minimized.replace(minimized) != minimized {
                    // Off screen or back: live video and fetching follow.
                    signal(action::SHOWN);
                }
                if !minimized {
                    sync_size(hwnd, inner);
                }
            }
        }
        WM_MOUSEMOVE | WM_NCMOUSEMOVE => {
            if let Some(inner) = inner {
                hovering(hwnd, inner);
            }
        }
        WM_TIMER if w.0 == HOVER_TIMER => {
            if let Some(inner) = inner
                && !pointer_over(hwnd)
            {
                inner.hovered.set(false);
                show_bar(inner, false);
                // SAFETY: Our own window's timer.
                unsafe {
                    let _ = KillTimer(Some(hwnd), HOVER_TIMER);
                }
            }
            return LRESULT(0);
        }
        WM_LBUTTONUP => {
            let (x, y) = point_of(l);
            if let Some(action) = inner.and_then(|inner| hit(hwnd, inner, POINT { x, y })) {
                signal(action);
                return LRESULT(0);
            }
        }
        WM_SETCURSOR if (l.0 & 0xFFFF) as u32 == HTCLIENT => {
            let mut point = POINT::default();
            // SAFETY: Writes only the local point; our own window.
            let over = unsafe {
                GetCursorPos(&mut point).is_ok() && ScreenToClient(hwnd, &mut point).as_bool()
            } && inner.and_then(|inner| hit(hwnd, inner, point)).is_some();
            // SAFETY: Shared system cursors.
            unsafe {
                if let Ok(cursor) = LoadCursorW(None, if over { IDC_HAND } else { IDC_ARROW }) {
                    SetCursor(Some(cursor));
                }
            }
            return LRESULT(1);
        }
        _ => {}
    }
    // SAFETY: Default handling for our own window.
    unsafe { DefWindowProcW(hwnd, msg, w, l) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::UI::WindowsAndMessaging::{WMSZ_BOTTOMRIGHT, WMSZ_RIGHT};

    fn size(rect: RECT, frame: (i32, i32)) -> (i32, i32) {
        (
            rect.right - rect.left - frame.0,
            rect.bottom - rect.top - frame.1,
        )
    }

    #[test]
    fn resizing_from_any_side_keeps_the_picture_16_by_9() {
        // With no frame, as now, and with one, as for a moment at first.
        for frame in [(0, 0), (16, 39)] {
            for side in [
                WMSZ_LEFT,
                WMSZ_RIGHT,
                WMSZ_TOP,
                WMSZ_BOTTOM,
                WMSZ_TOPLEFT,
                WMSZ_TOPRIGHT,
                WMSZ_BOTTOMLEFT,
                WMSZ_BOTTOMRIGHT,
            ] {
                let mut rect = RECT {
                    left: 100,
                    top: 100,
                    right: 100 + 900 + frame.0,
                    bottom: 100 + 333 + frame.1,
                };
                keep_ratio(&mut rect, side, frame, 320);
                let (width, height) = size(rect, frame);
                assert!(
                    (width as f32 / height as f32 - RATIO).abs() < 0.01,
                    "{side}: {width}x{height}"
                );
            }
        }
    }

    #[test]
    fn the_bar_lays_out_from_the_right_edge() {
        use action::{CLOSE, LIVE, PIN, PROTECT, REFRESH};
        let laid = controls(1.0, true, 52.4);
        let order: Vec<usize> = laid.iter().flatten().map(|c| c.0).collect();
        assert_eq!(order, [CLOSE, PIN, REFRESH, PROTECT, LIVE]);
        // Close in the corner, each next one a gap further left.
        assert_eq!(laid[0], Some((CLOSE, 38.0, 8.0)));
        assert_eq!(laid[1], Some((PIN, 74.0, 44.0)));
        assert_eq!(laid[4], Some((LIVE, 205.0, 152.0)));
        // Nothing set up: nothing to refresh or to watch live.
        let bare: Vec<usize> = controls(1.0, false, 0.0)
            .iter()
            .flatten()
            .map(|c| c.0)
            .collect();
        assert_eq!(bare, [CLOSE, PIN, PROTECT]);
        // At 150% everything grows, the margin and gaps too.
        assert_eq!(controls(1.5, true, 80.0)[0], Some((CLOSE, 57.0, 12.0)));
        assert_eq!(row(1.5), (12.0, 57.0));
    }

    #[test]
    fn clicks_reach_the_control_under_them_at_any_width() {
        let laid = controls(1.0, true, 50.0);
        let settings = Some((-40.0, 10.0, 80.0, 30.0));
        for width in [320.0, 640.0, 1500.0] {
            let at = |x: f32, y: f32| hit_at(&laid, settings, 1.0, (width, width / RATIO), (x, y));
            assert_eq!(at(width - 20.0, 20.0), Some(action::CLOSE));
            assert_eq!(at(width - 50.0, 20.0), Some(action::PIN));
            assert_eq!(at(width - 90.0, 20.0), Some(action::REFRESH));
            assert_eq!(at(width - 125.0, 20.0), Some(action::PROTECT));
            assert_eq!(at(width - 170.0, 20.0), Some(action::LIVE));
            // Between buttons, above the row, and on the picture: nothing.
            assert_eq!(at(width - 41.0, 20.0), None);
            assert_eq!(at(width - 20.0, 4.0), None);
            assert_eq!(at(40.0, 20.0), None);
            // "Open Settings", centered.
            assert_eq!(
                at(width / 2.0, width / RATIO / 2.0 + 20.0),
                Some(action::SETTINGS)
            );
        }
    }

    #[test]
    fn resizing_moves_only_the_edges_being_dragged() {
        let frame = (0, 0);
        let start = RECT {
            left: 100,
            top: 100,
            right: 100 + 800,
            bottom: 100 + 300,
        };
        // The top left corner moves; the bottom right one stays.
        let mut rect = start;
        keep_ratio(&mut rect, WMSZ_TOPLEFT, frame, 320);
        assert_eq!((rect.right, rect.bottom), (start.right, start.bottom));
        // The bottom edge: the top and left stay.
        let mut rect = start;
        keep_ratio(&mut rect, WMSZ_BOTTOM, frame, 320);
        assert_eq!((rect.left, rect.top), (start.left, start.top));
        assert_eq!(size(rect, frame), (533, 300));
        // Never smaller than the least width.
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 50,
            bottom: 50,
        };
        keep_ratio(&mut rect, WMSZ_BOTTOMRIGHT, frame, 320);
        assert_eq!(size(rect, frame), (320, 180));
    }
}
