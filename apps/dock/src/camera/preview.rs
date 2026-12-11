//! The larger picture a hover on the camera's tile slides out, 320 by 180,
//! growing out of the tile and shrinking back into it, in a glass rim, with
//! a refresh button and a button to watch in UniFi Protect in its top right
//! corner. Like the tile, its window
//! never takes focus; what happens to it is decided in `app/camera`.
use super::{Status, View};
use crate::{gfx::Gfx, weather};
use anyhow::Result;
use muelle_core::frame::DockEdge;
use std::sync::OnceLock;
use windows::{
    Foundation::TimeSpan,
    UI::Composition::{
        CompositionEasingFunction, ContainerVisual, Desktop::DesktopWindowTarget, SpriteVisual,
    },
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::Dwm::{
            DWMNCRP_DISABLED, DWMWA_NCRENDERING_POLICY, DWMWA_WINDOW_CORNER_PREFERENCE,
            DWMWCP_DONOTROUND, DwmSetWindowAttribute,
        },
        System::{LibraryLoader::GetModuleHandleW, WinRT::Composition::ICompositorDesktopInterop},
        UI::{
            Input::KeyboardAndMouse::{TME_LEAVE, TRACKMOUSEEVENT, TrackMouseEvent},
            WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyWindow, GWLP_USERDATA, GetClientRect,
                GetWindowLongPtrW, HWND_TOPMOST, IDC_HAND, LoadCursorW, MA_NOACTIVATE,
                RegisterClassW, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SetCursor, SetWindowLongPtrW,
                SetWindowPos, SetWindowTextW, ShowWindow, WINDOW_LONG_PTR_INDEX, WM_LBUTTONDOWN,
                WM_LBUTTONUP, WM_MOUSEACTIVATE, WM_MOUSEMOVE, WM_RBUTTONDOWN, WM_RBUTTONUP,
                WM_SETCURSOR, WNDCLASSW, WS_EX_NOACTIVATE, WS_EX_NOREDIRECTIONBITMAP,
                WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
            },
        },
    },
    core::{HSTRING, Interface, h, w},
};
use windows_numerics::{Vector2, Vector3};

const WM_MOUSELEAVE: u32 = 0x02A3; // Not exported by this Windows metadata version.

/// The preview's size and its distance from the tile, in pixels at 100%.
pub const WIDTH: f32 = 320.0;
pub const HEIGHT: f32 = 180.0;
const GAP: f32 = 8.0;
/// Growing out, an ease-out of a quarter second; shrinking back, quicker.
pub const GROW_MS: u32 = 250;
pub const SHRINK_MS: u32 = 180;
/// The buttons in the top right corner: their side, their margin and the
/// gap between them.
const BUTTON_SIDE: f32 = 28.0;
const BUTTON_MARGIN: f32 = 10.0;
const BUTTON_GAP: f32 = 6.0;
/// The corners' radius.
const RADIUS: f32 = 12.0;

/// What the preview tells the app besides what the tile does
/// (`weather::event`): its refresh button, or its button to watch in UniFi
/// Protect, was clicked.
pub const REFRESH: usize = 16;
pub const PROTECT: usize = 17;

/// The buttons from the right edge: refresh in the corner, Protect beside it.
const BUTTONS: [usize; 2] = [REFRESH, PROTECT];

/// Where the button `index` from the right of a preview `width` across at
/// `scale` is, as its left, top, right and bottom edges: drawn and clicked
/// alike.
pub fn button_at(width: f32, scale: f32, index: usize) -> (f32, f32, f32, f32) {
    let side = (BUTTON_SIDE * scale).round();
    let margin = (BUTTON_MARGIN * scale).round();
    let gap = (BUTTON_GAP * scale).round();
    let right = width - margin - index as f32 * (side + gap);
    (right - side, margin, right, margin + side)
}

pub struct Preview {
    hwnd: HWND,
    target: DesktopWindowTarget,
    root: ContainerVisual,
    /// The picture and its labels, replaced when the view changes.
    scene: ContainerVisual,
    /// The buttons, hidden while nothing is set up, and the refresh symbol.
    buttons: ContainerVisual,
    glyph: SpriteVisual,
    /// A snapshot is on its way: the symbol turns.
    busy: bool,
    drawn: u64,
    scale: f32,
    /// What the preview grows from and shrinks to: about the tile's size.
    small: f32,
    /// Shrinking back into the tile, to be dropped once it has.
    pub closing: bool,
}

/// Where the preview of a tile at `tile`, on a Dock along `edge`, goes on
/// `screen`: beside the tile on the screen's side, kept on the screen. And
/// the point on its edge nearest the tile, which it grows from.
pub fn place(tile: RECT, edge: DockEdge, screen: RECT, scale: f32) -> (RECT, Vector2) {
    let (w, h) = (
        (WIDTH * scale).round() as i32,
        (HEIGHT * scale).round() as i32,
    );
    let gap = (GAP * scale).round() as i32;
    let (cx, cy) = ((tile.left + tile.right) / 2, (tile.top + tile.bottom) / 2);
    let (x, y) = match edge {
        DockEdge::Bottom => (cx - w / 2, tile.top - gap - h),
        DockEdge::Left => (tile.right + gap, cy - h / 2),
        DockEdge::Right => (tile.left - gap - w, cy - h / 2),
    };
    // A screen smaller than the preview keeps its top left corner on it.
    let x = x.min(screen.right - gap - w).max(screen.left + gap);
    let y = y.min(screen.bottom - gap - h).max(screen.top + gap);
    let origin = match edge {
        DockEdge::Bottom => Vector2::new((cx - x) as f32, h as f32),
        DockEdge::Left => Vector2::new(0.0, (cy - y) as f32),
        DockEdge::Right => Vector2::new(w as f32, (cy - y) as f32),
    };
    (
        RECT {
            left: x,
            top: y,
            right: x + w,
            bottom: y + h,
        },
        Vector2::new(origin.X.clamp(0.0, w as f32), origin.Y.clamp(0.0, h as f32)),
    )
}

impl Preview {
    /// Shows `view` beside the tile at `tile`, growing out of it when
    /// `animate` (Windows' own animation setting); `busy` while a snapshot
    /// is on its way.
    #[expect(
        clippy::too_many_arguments,
        reason = "Where the tile is and how the preview shows are decided together"
    )]
    pub fn new(
        gfx: &Gfx,
        view: &View,
        tile: RECT,
        edge: DockEdge,
        screen: RECT,
        scale: f32,
        animate: bool,
        busy: bool,
    ) -> Result<Self> {
        let (bounds, origin) = place(tile, edge, screen, scale);
        let (width, height) = (
            (bounds.right - bounds.left) as f32,
            (bounds.bottom - bounds.top) as f32,
        );
        let root = gfx.compositor.CreateContainerVisual()?;
        root.SetSize(Vector2::new(width, height))?;
        let radius = RADIUS * scale;
        let round = gfx.compositor.CreateRoundedRectangleGeometry()?;
        round.SetSize(Vector2::new(width, height))?;
        round.SetCornerRadius(Vector2::new(radius, radius))?;
        root.SetClip(&gfx.compositor.CreateGeometricClipWithGeometry(&round)?)?;
        root.SetCenterPoint(Vector3::new(origin.X, origin.Y, 0.0))?;
        let scene = scene(gfx, view, width, height, scale)?;
        root.Children()?.InsertAtTop(&scene)?;
        let buttons = gfx.compositor.CreateContainerVisual()?;
        buttons.SetRelativeSizeAdjustment(Vector2::new(1.0, 1.0))?;
        let mut glyph = None;
        for (index, &which) in BUTTONS.iter().enumerate() {
            let (left, top, right, _) = button_at(width, scale, index);
            let symbol = if which == REFRESH {
                super::REFRESH_GLYPH
            } else {
                super::PROTECT_GLYPH
            };
            let (button, symbol) = super::round_button(gfx, right - left, symbol, 0.9 * scale)?;
            button.SetOffset(Vector3::new(left, top, 0.0))?;
            buttons.Children()?.InsertAtTop(&button)?;
            if which == REFRESH {
                glyph = Some(symbol);
            }
        }
        let glyph = glyph.ok_or_else(|| anyhow::anyhow!("no refresh button"))?;
        root.Children()?.InsertAtTop(&buttons)?;
        root.Children()?
            .InsertAtTop(&super::rim(gfx, width, height, radius, scale)?)?;
        // Grows from about the tile's own size.
        let tile_side =
            ((tile.right - tile.left) as f32 / width).max((tile.bottom - tile.top) as f32 / height);
        let small = tile_side.clamp(0.2, 0.9);
        let hwnd = create(bounds, scale)?;
        // SAFETY: Our own new window.
        let target = unsafe {
            gfx.compositor
                .cast::<ICompositorDesktopInterop>()?
                .CreateDesktopWindowTarget(hwnd, true)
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
        let mut preview = Self {
            hwnd,
            target,
            root,
            scene,
            buttons,
            glyph,
            busy: false,
            drawn: view.revision(),
            scale,
            small,
            closing: false,
        };
        preview.target.SetRoot(&preview.root)?;
        preview.caption(view)?;
        preview.show_button(view)?;
        if busy && let Err(error) = preview.set_busy(true) {
            muelle_shell::log::line(&format!("vista previa de la cámara: {error:#}"));
        }
        if animate {
            preview.root.SetScale(Vector3::new(small, small, 1.0))?;
            preview.root.SetOpacity(0.0)?;
            preview.animate(gfx, 1.0, 1.0, GROW_MS, ease_out())?;
        }
        // SAFETY: Our own window; shown without taking focus.
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE
                    | windows::Win32::UI::WindowsAndMessaging::SWP_NOMOVE
                    | windows::Win32::UI::WindowsAndMessaging::SWP_NOSIZE,
            );
        }
        Ok(preview)
    }

    pub fn hwnd(&self) -> HWND {
        self.hwnd
    }

    /// Shows `view` if it changed: a new snapshot while hovering.
    pub fn update(&mut self, gfx: &Gfx, view: &View) -> Result<()> {
        if view.revision() == self.drawn {
            return Ok(());
        }
        let size = self.root.Size()?;
        let fresh = scene(gfx, view, size.X, size.Y, self.scale)?;
        let children = self.root.Children()?;
        // Under the buttons and the rim, which stay.
        children.InsertAtBottom(&fresh)?;
        children.Remove(&self.scene)?;
        weather::close_tree(&std::mem::replace(&mut self.scene, fresh));
        self.drawn = view.revision();
        self.show_button(view)?;
        self.caption(view)
    }

    /// Turns the refresh symbol while a snapshot is on its way.
    pub fn set_busy(&mut self, busy: bool) -> Result<()> {
        if self.busy == busy {
            return Ok(());
        }
        self.busy = busy;
        super::spin(&self.glyph, busy)
    }

    /// The buttons, unless there is nothing set up to refresh or watch.
    fn show_button(&self, view: &View) -> Result<()> {
        let shown = view.status != Status::Setup;
        self.buttons.SetOpacity(if shown { 1.0 } else { 0.0 })?;
        // SAFETY: Our own window's extra bytes, which its class has.
        unsafe {
            SetWindowLongPtrW(self.hwnd, BUTTON_SLOT, isize::from(shown));
        }
        Ok(())
    }

    /// Shrinks back into the tile; the caller drops it after `SHRINK_MS`.
    pub fn shrink(&mut self, gfx: &Gfx) -> Result<()> {
        self.closing = true;
        self.animate(gfx, self.small, 0.0, SHRINK_MS, ease_in())
    }

    /// The pointer came back while it shrank: it grows out again from
    /// wherever it got to.
    pub fn regrow(&mut self, gfx: &Gfx) -> Result<()> {
        self.closing = false;
        self.animate(gfx, 1.0, 1.0, GROW_MS, ease_out())
    }

    fn animate(
        &self,
        gfx: &Gfx,
        scale: f32,
        opacity: f32,
        ms: u32,
        (a, b): (Vector2, Vector2),
    ) -> Result<()> {
        let c = &gfx.compositor;
        let ease: CompositionEasingFunction = c.CreateCubicBezierEasingFunction(a, b)?.cast()?;
        let duration = TimeSpan {
            Duration: i64::from(ms) * 10_000,
        };
        // No first key frame: each starts from where the last one left
        // off, so turning back halfway is smooth.
        let size = c.CreateVector3KeyFrameAnimation()?;
        size.SetDuration(duration)?;
        size.InsertKeyFrameWithEasingFunction(1.0, Vector3::new(scale, scale, 1.0), &ease)?;
        self.root.StartAnimation(h!("Scale"), &size)?;
        let fade = c.CreateScalarKeyFrameAnimation()?;
        fade.SetDuration(duration)?;
        fade.InsertKeyFrameWithEasingFunction(1.0, opacity, &ease)?;
        self.root.StartAnimation(h!("Opacity"), &fade)?;
        Ok(())
    }

    fn caption(&self, view: &View) -> Result<()> {
        // SAFETY: Our own window.
        unsafe { SetWindowTextW(self.hwnd, &HSTRING::from(view.title()))? };
        Ok(())
    }
}

impl Drop for Preview {
    fn drop(&mut self) {
        let _ = self
            .target
            .SetRoot(None::<&windows::UI::Composition::Visual>);
        let _ = self.target.Close();
        weather::close_tree(&self.root);
        // SAFETY: Our own window, destroyed once.
        unsafe {
            let _ = DestroyWindow(self.hwnd);
        }
    }
}

/// A fast start that settles gently.
fn ease_out() -> (Vector2, Vector2) {
    (Vector2::new(0.16, 1.0), Vector2::new(0.3, 1.0))
}

/// A gentle start that ends fast, back into the tile.
fn ease_in() -> (Vector2, Vector2) {
    (Vector2::new(0.5, 0.0), Vector2::new(0.75, 0.0))
}

fn scene(gfx: &Gfx, view: &View, width: f32, height: f32, scale: f32) -> Result<ContainerVisual> {
    let scene = gfx.compositor.CreateContainerVisual()?;
    scene.SetRelativeSizeAdjustment(Vector2::new(1.0, 1.0))?;
    let photo = match &view.shot {
        Some(shot) => Some(
            gfx.photo_brush(&shot.image, width.round() as u32, height.round() as u32)?
                .cast()?,
        ),
        None => None,
    };
    super::paint_scene(gfx, &scene, view, scale, photo.as_ref(), None, true, false)?;
    Ok(scene)
}

// The window's extra bytes: the scale it was drawn at, and whether its
// buttons show.
const SCALE_SLOT: WINDOW_LONG_PTR_INDEX = WINDOW_LONG_PTR_INDEX(0);
const BUTTON_SLOT: WINDOW_LONG_PTR_INDEX = WINDOW_LONG_PTR_INDEX(size_of::<isize>() as i32);

fn create(r: RECT, scale: f32) -> Result<HWND> {
    static CLASS: OnceLock<()> = OnceLock::new();
    // SAFETY: Registers and creates our own window class and window.
    unsafe {
        let instance = GetModuleHandleW(None)?;
        let class = w!("MuelleCameraPreview");
        CLASS.get_or_init(|| {
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(procedure),
                cbWndExtra: 2 * size_of::<isize>() as i32,
                hInstance: instance.into(),
                lpszClassName: class,
                ..Default::default()
            });
        });
        let hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_NOREDIRECTIONBITMAP | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
            class,
            w!("Camera"),
            WS_POPUP,
            r.left,
            r.top,
            r.right - r.left,
            r.bottom - r.top,
            None,
            None,
            Some(instance.into()),
            None,
        )?;
        SetWindowLongPtrW(hwnd, SCALE_SLOT, scale.to_bits() as isize);
        crate::menu::apply_popup_frame(hwnd);
        // The picture rounds itself and draws its own rim.
        let square = DWMWCP_DONOTROUND;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&raw const square).cast(),
            size_of_val(&square) as u32,
        );
        let disabled = DWMNCRP_DISABLED;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_NCRENDERING_POLICY,
            (&raw const disabled).cast(),
            size_of_val(&disabled) as u32,
        );
        Ok(hwnd)
    }
}

// The window's flags (`GWLP_USERDATA`).
const TRACKING: isize = 1;
const LEFT_DOWN: isize = 2;
const RIGHT_DOWN: isize = 4;
/// The left button went down on the refresh button, or on the Protect one.
const DOWN_ON_REFRESH: isize = 8;
const DOWN_ON_PROTECT: isize = 16;
const DOWN_ON_BUTTON: isize = DOWN_ON_REFRESH | DOWN_ON_PROTECT;

/// Which button `point`, in client pixels, is on, while they show.
fn on_button(hwnd: HWND, point: POINT) -> Option<usize> {
    let mut client = RECT::default();
    // SAFETY: Our own window's extra bytes and client area.
    let (scale, shown) = unsafe {
        if GetClientRect(hwnd, &mut client).is_err() {
            return None;
        }
        (
            GetWindowLongPtrW(hwnd, SCALE_SLOT),
            GetWindowLongPtrW(hwnd, BUTTON_SLOT),
        )
    };
    if shown == 0 {
        return None;
    }
    button_under(
        client.right as f32,
        f32::from_bits(scale as u32),
        (point.x as f32, point.y as f32),
    )
}

/// Which button of a preview `width` across at `scale` is at `(x, y)`.
fn button_under(width: f32, scale: f32, (x, y): (f32, f32)) -> Option<usize> {
    BUTTONS.iter().enumerate().find_map(|(index, &which)| {
        let (left, top, right, bottom) = button_at(width, scale, index);
        (x >= left && x < right && y >= top && y < bottom).then_some(which)
    })
}

/// The pointer's place in client pixels, from a mouse message's `l`.
fn point_of(l: LPARAM) -> POINT {
    POINT {
        x: i32::from((l.0 & 0xFFFF) as i16),
        y: i32::from(((l.0 >> 16) & 0xFFFF) as i16),
    }
}

/// Tells the app, as the tile does (`weather::event`): the pointer entered
/// or left, or it was clicked or right-clicked. And `REFRESH` or `PROTECT`,
/// for a click that went down and up on that button.
unsafe extern "system" fn procedure(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    use weather::event;
    let flags = || unsafe { GetWindowLongPtrW(hwnd, GWLP_USERDATA) };
    let set = |value: isize| unsafe {
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, value);
    };
    let signal = |event: usize| crate::app::weather_signal(hwnd, event);
    match msg {
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        WM_MOUSEMOVE if flags() & TRACKING == 0 => {
            let mut tracked = TRACKMOUSEEVENT {
                cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                dwFlags: TME_LEAVE,
                hwndTrack: hwnd,
                dwHoverTime: 0,
            };
            // SAFETY: Tracks our own window.
            if unsafe { TrackMouseEvent(&mut tracked) }.is_ok() {
                set(flags() | TRACKING);
                signal(event::ENTER);
            }
        }
        WM_MOUSELEAVE => {
            set(0);
            signal(event::LEAVE);
        }
        WM_LBUTTONDOWN => {
            let on = match on_button(hwnd, point_of(l)) {
                Some(REFRESH) => DOWN_ON_REFRESH,
                Some(_) => DOWN_ON_PROTECT,
                None => 0,
            };
            set((flags() & !DOWN_ON_BUTTON) | LEFT_DOWN | on);
        }
        WM_RBUTTONDOWN => set(flags() | RIGHT_DOWN),
        WM_LBUTTONUP => {
            let state = flags();
            set(state & !(LEFT_DOWN | DOWN_ON_BUTTON));
            // Only a press that started here: not one that closed a menu.
            if state & LEFT_DOWN != 0 {
                let down_on = if state & DOWN_ON_REFRESH != 0 {
                    Some(REFRESH)
                } else if state & DOWN_ON_PROTECT != 0 {
                    Some(PROTECT)
                } else {
                    None
                };
                match down_on {
                    None => signal(event::CLICK),
                    Some(which) if on_button(hwnd, point_of(l)) == Some(which) => signal(which),
                    Some(_) => {}
                }
                // Down on the button and up off it: nothing, as a button does.
            }
        }
        WM_RBUTTONUP => {
            let state = flags();
            set(state & !RIGHT_DOWN);
            if state & RIGHT_DOWN != 0 {
                signal(event::MENU);
            }
        }
        WM_SETCURSOR => {
            // SAFETY: A shared system cursor.
            unsafe {
                if let Ok(cursor) = LoadCursorW(None, IDC_HAND) {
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

    const SCREEN: RECT = RECT {
        left: 0,
        top: 0,
        right: 1920,
        bottom: 1080,
    };

    fn tile(left: i32, top: i32, width: i32, height: i32) -> RECT {
        RECT {
            left,
            top,
            right: left + width,
            bottom: top + height,
        }
    }

    #[test]
    fn the_preview_grows_out_of_the_tile_toward_the_screen() {
        // Above a bottom Dock's tile, centered, growing from its bottom edge.
        let (r, origin) = place(tile(900, 1010, 85, 48), DockEdge::Bottom, SCREEN, 1.0);
        assert_eq!((r.right - r.left, r.bottom - r.top), (320, 180));
        assert_eq!(r.bottom, 1010 - 8);
        assert_eq!((r.left + r.right) / 2, 942);
        assert_eq!((origin.X, origin.Y), (160.0, 180.0));
        // Beside side Docks, growing from the edge facing the tile.
        let (r, origin) = place(tile(10, 500, 48, 48), DockEdge::Left, SCREEN, 1.0);
        assert_eq!(r.left, 58 + 8);
        assert_eq!(origin.X, 0.0);
        let (r, origin) = place(tile(1862, 500, 48, 48), DockEdge::Right, SCREEN, 1.0);
        assert_eq!(r.right, 1862 - 8);
        assert_eq!(origin.X, 320.0);
    }

    #[test]
    fn the_buttons_sit_in_the_top_right_corner_at_any_scale() {
        assert_eq!(button_at(320.0, 1.0, 0), (282.0, 10.0, 310.0, 38.0));
        assert_eq!(button_at(320.0, 1.0, 1), (248.0, 10.0, 276.0, 38.0));
        let (left, top, right, bottom) = button_at(480.0, 1.5, 0);
        assert_eq!((right - left, bottom - top), (42.0, 42.0));
        assert_eq!((480.0 - right, top), (15.0, 15.0));
        // Clear of the camera's name, which is at most 220 across from the left.
        assert!(button_at(320.0, 1.0, 1).0 > 10.0 + 220.0);
    }

    #[test]
    fn each_button_answers_only_over_itself() {
        assert_eq!(button_under(320.0, 1.0, (290.0, 20.0)), Some(REFRESH));
        assert_eq!(button_under(320.0, 1.0, (250.0, 20.0)), Some(PROTECT));
        // The gap between them, and the picture, are neither.
        assert_eq!(button_under(320.0, 1.0, (279.0, 20.0)), None);
        assert_eq!(button_under(320.0, 1.0, (100.0, 100.0)), None);
        assert_eq!(button_under(640.0, 2.0, (590.0, 40.0)), Some(REFRESH));
    }

    #[test]
    fn the_preview_stays_on_the_screen_and_still_grows_from_the_tile() {
        // A tile at the very right end: the preview slides left, and grows
        // from the point over the tile, not its own middle.
        let (r, origin) = place(tile(1880, 1010, 40, 48), DockEdge::Bottom, SCREEN, 2.0);
        assert_eq!(r.right, 1920 - 16);
        assert!(origin.X > 320.0 && origin.X <= 640.0);
        // A screen too small for it keeps its corner on the screen.
        let small = RECT {
            left: 0,
            top: 0,
            right: 200,
            bottom: 120,
        };
        let (r, _) = place(tile(80, 80, 40, 40), DockEdge::Bottom, small, 1.0);
        assert_eq!((r.left, r.top), (8, 8));
    }
}
