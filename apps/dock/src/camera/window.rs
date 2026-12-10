//! The camera's own window: a normal window to drag anywhere and resize
//! freely, its picture always 16:9, back where it was the next time it
//! opens, and above the others while pinned. A refresh button and the pin
//! show in its top right corner while the pointer is over it, and a light
//! border outlines it on Windows 11. It has no minimize button:
//! Muelle's Dock lists no window of its own, so a minimized one would be
//! out of reach. What it does is decided in `app/camera`.
use super::{Button, Status, View};
use crate::{gfx::Gfx, weather};
use anyhow::Result;
use muelle_config::CameraWindow;
use std::{cell::Cell, sync::OnceLock};
use windows::{
    Foundation::TimeSpan,
    UI::Composition::{ContainerVisual, Desktop::DesktopWindowTarget, SpriteVisual},
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::{
            Dwm::{DWMWA_BORDER_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE, DwmSetWindowAttribute},
            Gdi::{MONITOR_DEFAULTTONULL, MonitorFromRect, ScreenToClient},
        },
        System::{LibraryLoader::GetModuleHandleW, WinRT::Composition::ICompositorDesktopInterop},
        UI::{
            HiDpi::{AdjustWindowRectExForDpi, GetDpiForWindow},
            Input::KeyboardAndMouse::{TME_LEAVE, TRACKMOUSEEVENT, TrackMouseEvent, VK_ESCAPE},
            WindowsAndMessaging::{
                AppendMenuW, CheckMenuItem, CreateWindowExW, DefWindowProcW, DestroyWindow,
                GWLP_USERDATA, GetClientRect, GetCursorPos, GetSystemMenu, GetWindowLongPtrW,
                GetWindowRect, HTCLIENT, HWND_NOTOPMOST, HWND_TOPMOST, IDC_ARROW, IDC_HAND,
                IsIconic, LoadCursorW, LoadIconW, MF_BYCOMMAND, MF_CHECKED, MF_SEPARATOR,
                MF_STRING, MF_UNCHECKED, MINMAXINFO, RegisterClassExW, SIZE_MINIMIZED, SW_RESTORE,
                SW_SHOWNORMAL, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SetCursor,
                SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, SetWindowTextW, ShowWindow,
                WINDOW_EX_STYLE, WINDOW_STYLE, WM_CLOSE, WM_DPICHANGED, WM_EXITSIZEMOVE,
                WM_GETMINMAXINFO, WM_KEYDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_SETCURSOR, WM_SIZE,
                WM_SIZING, WM_SYSCOMMAND, WMSZ_BOTTOM, WMSZ_BOTTOMLEFT, WMSZ_LEFT, WMSZ_TOP,
                WMSZ_TOPLEFT, WMSZ_TOPRIGHT, WNDCLASSEXW, WS_CAPTION, WS_EX_APPWINDOW,
                WS_EX_NOREDIRECTIONBITMAP, WS_EX_TOPMOST, WS_OVERLAPPED, WS_SYSMENU, WS_THICKFRAME,
            },
        },
    },
    core::{HSTRING, Interface, PCWSTR, h, w},
};
use windows_numerics::{Vector2, Vector3};

const WM_MOUSELEAVE: u32 = 0x02A3; // Not exported by this Windows metadata version.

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
}

/// The picture's side ratio, which resizing keeps.
const RATIO: f32 = 16.0 / 9.0;
/// The picture's width when the window first opens, and its least, at 100%.
const START_WIDTH: f32 = 640.0;
const MIN_WIDTH: f32 = 320.0;
/// The pin in the top right corner and the refresh button left of it:
/// their side, their margin and the gap between them, at 100%.
const PIN_SIDE: f32 = 32.0;
const PIN_MARGIN: f32 = 10.0;
const BUTTON_GAP: f32 = 8.0;
const PIN_GLYPH: char = '\u{E718}';
const PINNED_GLYPH: char = '\u{E840}';
/// The window's border on Windows 11, a light glass gray (0x00BBGGRR).
const BORDER: u32 = 128 | (128 << 8) | (134 << 16);
/// "Always on top" in the system menu; system commands are multiples of 16.
const SYSTEM_PIN: u32 = 0x0010;

fn style() -> WINDOW_STYLE {
    WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_THICKFRAME
}

fn ex_style(on_top: bool) -> WINDOW_EX_STYLE {
    let base = WS_EX_APPWINDOW | WS_EX_NOREDIRECTIONBITMAP;
    if on_top { base | WS_EX_TOPMOST } else { base }
}

/// What the window procedure reaches without the app: the visuals it
/// resizes and where its buttons are.
struct Inner {
    root: ContainerVisual,
    /// The refresh button and the pin, shown while the pointer is over
    /// the window.
    chrome: Cell<Option<ContainerVisual>>,
    /// The refresh button is there: something is set up to refresh.
    refreshable: Cell<bool>,
    /// "Open Settings", from the picture's center.
    button: Cell<Option<Button>>,
    scale: Cell<f32>,
    tracking: Cell<bool>,
}

pub struct Window {
    hwnd: HWND,
    target: DesktopWindowTarget,
    inner: Box<Inner>,
    scene: ContainerVisual,
    drawn: u64,
    pub on_top: bool,
    /// The scale `scene` was drawn at.
    drawn_scale: f32,
    /// What the chrome was drawn for: its scale's bits, pinned, refreshable.
    chrome_drawn: Option<(u32, bool, bool)>,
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
            .unwrap_or_else(|| centered(screen, scale, on_top));
        let hwnd = create(bounds, on_top, view.title())?;
        let root = gfx.compositor.CreateContainerVisual()?;
        let inner = Box::new(Inner {
            root: root.clone(),
            chrome: Cell::new(None),
            refreshable: Cell::new(false),
            button: Cell::new(None),
            scale: Cell::new(dpi_scale(hwnd)),
            tracking: Cell::new(false),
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
            drawn_scale: scale,
            chrome_drawn: None,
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
        let button = super::paint_scene(gfx, &scene, view, scale, photo.as_ref(), false, true)?;
        let children = self.inner.root.Children()?;
        // Under the chrome, which stays: a refresh turning as the picture
        // it asked for arrives goes on turning smoothly.
        children.InsertAtBottom(&scene)?;
        let _ = children.Remove(&self.scene);
        weather::close_tree(&std::mem::replace(&mut self.scene, scene));
        self.inner.button.set(button);
        self.drawn = view.revision();
        self.drawn_scale = scale;
        self.sync_chrome(gfx, view)
    }

    /// The refresh button and the pin, drawn again when the scale, the
    /// pin's state or whether there is anything to refresh changed.
    fn sync_chrome(&mut self, gfx: &Gfx, view: &View) -> Result<()> {
        let scale = self.inner.scale.get();
        let refreshable = view.status != Status::Setup;
        let wanted = (scale.to_bits(), self.on_top, refreshable);
        if self.chrome_drawn == Some(wanted) {
            return Ok(());
        }
        let (chrome, glyph) = chrome(gfx, scale, self.on_top, refreshable)?;
        if !self.inner.tracking.get() {
            chrome.SetOpacity(0.0)?;
        }
        let children = self.inner.root.Children()?;
        children.InsertAtTop(&chrome)?;
        if let Some(old) = self.inner.chrome.take() {
            let _ = children.Remove(&old);
            weather::close_tree(&old);
        }
        self.inner.chrome.set(Some(chrome));
        self.inner.refreshable.set(refreshable);
        self.chrome_drawn = Some(wanted);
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
        self.sync_chrome(gfx, view)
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
            SetWindowLongPtrW(self.hwnd, GWLP_USERDATA, 0);
        }
        let _ = self
            .target
            .SetRoot(None::<&windows::UI::Composition::Visual>);
        let _ = self.target.Close();
        weather::close_tree(&self.inner.root);
        // SAFETY: Our own window, destroyed once.
        unsafe {
            let _ = DestroyWindow(self.hwnd);
        }
    }
}

/// Where the pin and the refresh button are in a client area `width`
/// across at `scale`, each as its left, top, right and bottom edges:
/// drawn and clicked alike.
fn buttons_at(width: f32, scale: f32) -> [(f32, f32, f32, f32); 2] {
    let side = (PIN_SIDE * scale).round();
    let margin = (PIN_MARGIN * scale).round();
    let gap = (BUTTON_GAP * scale).round();
    let pin = width - margin;
    let refresh = pin - side - gap;
    [
        (pin - side, margin, pin, margin + side),
        (refresh - side, margin, refresh, margin + side),
    ]
}

/// The top right corner's buttons, following the window's width: the pin,
/// filled while the window stays on top, and left of it the refresh
/// button when `refreshable`, with its symbol.
fn chrome(
    gfx: &Gfx,
    scale: f32,
    on_top: bool,
    refreshable: bool,
) -> Result<(ContainerVisual, Option<SpriteVisual>)> {
    // Laid out from a client area this wide, then pinned to its right edge.
    let width = 1000.0;
    let [pin_at, refresh_at] = buttons_at(width, scale);
    let chrome = gfx.compositor.CreateContainerVisual()?;
    chrome.SetSize(Vector2::new(pin_at.2 - refresh_at.0, pin_at.3 - pin_at.1))?;
    chrome.SetRelativeOffsetAdjustment(Vector3::new(1.0, 0.0, 0.0))?;
    chrome.SetOffset(Vector3::new(refresh_at.0 - width, refresh_at.1, 0.0))?;
    let side = pin_at.2 - pin_at.0;
    let glyph = if on_top { PINNED_GLYPH } else { PIN_GLYPH };
    let (pin, _) = super::round_button(gfx, side, glyph, scale)?;
    pin.SetOffset(Vector3::new(pin_at.0 - refresh_at.0, 0.0, 0.0))?;
    chrome.Children()?.InsertAtTop(&pin)?;
    let glyph = if refreshable {
        let (refresh, glyph) = super::round_button(gfx, side, super::REFRESH_GLYPH, scale)?;
        chrome.Children()?.InsertAtTop(&refresh)?;
        Some(glyph)
    } else {
        None
    };
    Ok((chrome, glyph))
}

fn dpi_scale(hwnd: HWND) -> f32 {
    // SAFETY: Plain query on our own window.
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    if dpi == 0 { 1.0 } else { dpi as f32 / 96.0 }
}

/// The window's size around a client area of `width` by `height` at `dpi`.
fn outer(width: i32, height: i32, dpi: u32, on_top: bool) -> (i32, i32) {
    let mut rect = RECT {
        left: 0,
        top: 0,
        right: width,
        bottom: height,
    };
    // SAFETY: Writes only the local rectangle.
    if unsafe { AdjustWindowRectExForDpi(&mut rect, style(), false, ex_style(on_top), dpi) }
        .is_err()
    {
        return (width, height);
    }
    (rect.right - rect.left, rect.bottom - rect.top)
}

/// Where the window opens the first time: its start size, in the middle
/// of `screen`.
fn centered(screen: RECT, scale: f32, on_top: bool) -> RECT {
    let width = (START_WIDTH * scale).round() as i32;
    let height = (START_WIDTH / RATIO * scale).round() as i32;
    let (w, h) = outer(width, height, (96.0 * scale).round() as u32, on_top);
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

/// Makes the client area 16:9 again, keeping its width: a window saved on
/// a monitor whose frame was another size.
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

/// What a click at `point`, in client pixels, reaches.
fn hit(hwnd: HWND, inner: &Inner, point: POINT) -> Option<usize> {
    let mut client = RECT::default();
    // SAFETY: Our own window; writes only the local rectangle.
    unsafe { GetClientRect(hwnd, &mut client) }.ok()?;
    let (x, y) = (point.x as f32, point.y as f32);
    let [pin, refresh] = buttons_at(client.right as f32, inner.scale.get());
    let within = |(left, top, right, bottom): (f32, f32, f32, f32)| {
        x >= left && x < right && y >= top && y < bottom
    };
    if within(pin) {
        return Some(action::PIN);
    }
    if inner.refreshable.get() && within(refresh) {
        return Some(action::REFRESH);
    }
    let (cx, cy) = (client.right as f32 / 2.0, client.bottom as f32 / 2.0);
    if let Some((left, top, width, height)) = inner.button.get()
        && x >= cx + left
        && x < cx + left + width
        && y >= cy + top
        && y < cy + top + height
    {
        return Some(action::SETTINGS);
    }
    None
}

/// The buttons fade in while the pointer is over the window, and out after.
fn show_chrome(inner: &Inner, shown: bool) {
    let chrome = inner.chrome.take();
    if let Some(chrome) = &chrome
        && let Ok(compositor) = chrome.Compositor()
        && let Ok(fade) = compositor.CreateScalarKeyFrameAnimation()
    {
        let _ = fade.SetDuration(TimeSpan {
            Duration: 150 * 10_000,
        });
        let _ = fade.InsertKeyFrame(1.0, if shown { 1.0 } else { 0.0 });
        let _ = chrome.StartAnimation(h!("Opacity"), &fade);
    }
    inner.chrome.set(chrome);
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
        // A dark title bar over a dark picture, whatever the app theme.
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
    match msg {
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
        WM_SIZE if w.0 != SIZE_MINIMIZED as usize => {
            if let Some(inner) = inner {
                sync_size(hwnd, inner);
            }
        }
        WM_MOUSEMOVE => {
            if let Some(inner) = inner.filter(|inner| !inner.tracking.get()) {
                let mut tracked = TRACKMOUSEEVENT {
                    cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE,
                    hwndTrack: hwnd,
                    dwHoverTime: 0,
                };
                // SAFETY: Tracks our own window.
                if unsafe { TrackMouseEvent(&mut tracked) }.is_ok() {
                    inner.tracking.set(true);
                    show_chrome(inner, true);
                }
            }
        }
        WM_MOUSELEAVE => {
            if let Some(inner) = inner {
                inner.tracking.set(false);
                show_chrome(inner, false);
            }
        }
        WM_LBUTTONUP => {
            let point = POINT {
                x: i32::from((l.0 & 0xFFFF) as i16),
                y: i32::from(((l.0 >> 16) & 0xFFFF) as i16),
            };
            if let Some(action) = inner.and_then(|inner| hit(hwnd, inner, point)) {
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
        let frame = (16, 39);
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

    #[test]
    fn the_refresh_button_sits_left_of_the_pin_in_the_top_right_corner() {
        let [pin, refresh] = buttons_at(640.0, 1.0);
        assert_eq!(pin, (598.0, 10.0, 630.0, 42.0));
        assert_eq!(refresh, (558.0, 10.0, 590.0, 42.0));
        // At 150% everything grows, the margin and gap too.
        let [pin, refresh] = buttons_at(960.0, 1.5);
        assert_eq!((pin.2, pin.2 - pin.0), (945.0, 48.0));
        assert_eq!(pin.0 - refresh.2, 12.0);
        // Laid out the same whatever the width: the chrome follows the
        // right edge.
        let [a, b] = buttons_at(1000.0, 1.25);
        let [c, d] = buttons_at(400.0, 1.25);
        assert_eq!((a.0 - 1000.0, b.0 - 1000.0), (c.0 - 400.0, d.0 - 400.0));
    }

    #[test]
    fn resizing_moves_only_the_edges_being_dragged() {
        let frame = (16, 39);
        let start = RECT {
            left: 100,
            top: 100,
            right: 100 + 800 + frame.0,
            bottom: 100 + 300 + frame.1,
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
