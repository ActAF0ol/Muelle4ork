//! The larger picture a hover on the camera's tile slides out, 320 by 180,
//! growing out of the tile and shrinking back into it. Like the tile, its
//! window never takes focus; what happens to it is decided in `app/camera`.
use super::View;
use crate::{gfx::Gfx, weather};
use anyhow::Result;
use muelle_core::frame::DockEdge;
use std::sync::OnceLock;
use windows::{
    Foundation::TimeSpan,
    UI::Composition::{CompositionEasingFunction, ContainerVisual, Desktop::DesktopWindowTarget},
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
        Graphics::Dwm::{
            DWMNCRP_DISABLED, DWMWA_NCRENDERING_POLICY, DWMWA_WINDOW_CORNER_PREFERENCE,
            DWMWCP_DONOTROUND, DwmSetWindowAttribute,
        },
        System::{LibraryLoader::GetModuleHandleW, WinRT::Composition::ICompositorDesktopInterop},
        UI::{
            Input::KeyboardAndMouse::{TME_LEAVE, TRACKMOUSEEVENT, TrackMouseEvent},
            WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyWindow, GWLP_USERDATA, GetWindowLongPtrW,
                HWND_TOPMOST, IDC_HAND, LoadCursorW, MA_NOACTIVATE, RegisterClassW,
                SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SetCursor, SetWindowLongPtrW, SetWindowPos,
                SetWindowTextW, ShowWindow, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEACTIVATE,
                WM_MOUSEMOVE, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SETCURSOR, WNDCLASSW,
                WS_EX_NOACTIVATE, WS_EX_NOREDIRECTIONBITMAP, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
                WS_POPUP,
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

pub struct Preview {
    hwnd: HWND,
    target: DesktopWindowTarget,
    root: ContainerVisual,
    /// The picture and its labels, replaced when the view changes.
    scene: ContainerVisual,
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
    /// `animate` (Windows' own animation setting).
    pub fn new(
        gfx: &Gfx,
        view: &View,
        tile: RECT,
        edge: DockEdge,
        screen: RECT,
        scale: f32,
        animate: bool,
    ) -> Result<Self> {
        let (bounds, origin) = place(tile, edge, screen, scale);
        let (width, height) = (
            (bounds.right - bounds.left) as f32,
            (bounds.bottom - bounds.top) as f32,
        );
        let root = gfx.compositor.CreateContainerVisual()?;
        root.SetSize(Vector2::new(width, height))?;
        let radius = 12.0 * scale;
        let round = gfx.compositor.CreateRoundedRectangleGeometry()?;
        round.SetSize(Vector2::new(width, height))?;
        round.SetCornerRadius(Vector2::new(radius, radius))?;
        root.SetClip(&gfx.compositor.CreateGeometricClipWithGeometry(&round)?)?;
        root.SetCenterPoint(Vector3::new(origin.X, origin.Y, 0.0))?;
        let scene = scene(gfx, view, width, height, scale)?;
        root.Children()?.InsertAtTop(&scene)?;
        // Grows from about the tile's own size.
        let tile_side =
            ((tile.right - tile.left) as f32 / width).max((tile.bottom - tile.top) as f32 / height);
        let small = tile_side.clamp(0.2, 0.9);
        let hwnd = create(bounds)?;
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
        let preview = Self {
            hwnd,
            target,
            root,
            scene,
            drawn: view.revision(),
            scale,
            small,
            closing: false,
        };
        preview.target.SetRoot(&preview.root)?;
        preview.caption(view)?;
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
        children.InsertAtTop(&fresh)?;
        children.Remove(&self.scene)?;
        weather::close_tree(&std::mem::replace(&mut self.scene, fresh));
        self.drawn = view.revision();
        self.caption(view)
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
    super::paint_scene(gfx, &scene, view, scale, photo.as_ref(), true, false)?;
    Ok(scene)
}

fn create(r: RECT) -> Result<HWND> {
    static CLASS: OnceLock<()> = OnceLock::new();
    // SAFETY: Registers and creates our own window class and window.
    unsafe {
        let instance = GetModuleHandleW(None)?;
        let class = w!("MuelleCameraPreview");
        CLASS.get_or_init(|| {
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(procedure),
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
        crate::menu::apply_popup_frame(hwnd);
        // The picture rounds itself; a frame from Windows would add a rim.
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

/// Tells the app, as the tile does (`weather::event`): the pointer entered
/// or left, or it was clicked or right-clicked.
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
        WM_LBUTTONDOWN => set(flags() | LEFT_DOWN),
        WM_RBUTTONDOWN => set(flags() | RIGHT_DOWN),
        WM_LBUTTONUP | WM_RBUTTONUP => {
            let bit = if msg == WM_LBUTTONUP {
                LEFT_DOWN
            } else {
                RIGHT_DOWN
            };
            let state = flags();
            set(state & !bit);
            // Only a press that started here: not one that closed a menu.
            if state & bit != 0 {
                signal(if bit == LEFT_DOWN {
                    event::CLICK
                } else {
                    event::MENU
                });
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
