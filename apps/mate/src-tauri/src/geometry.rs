//! What the companions know about the desktop, as the front end receives it
//! (`apps/mate/src/desktop.ts`), and where on it they can stand. Pure, so the
//! ledge rules are tested without Windows.

use serde::Serialize;

/// The narrowest piece of a window's top edge a companion is offered.
pub const MIN_LEDGE: i32 = 80;

/// Screen pixels, right and bottom exclusive.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn width(self) -> i32 {
        self.right - self.left
    }

    pub fn height(self) -> i32 {
        self.bottom - self.top
    }

    /// Whether this covers all of `other`.
    pub fn covers(self, other: Self) -> bool {
        self.left <= other.left
            && self.top <= other.top
            && self.right >= other.right
            && self.bottom >= other.bottom
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Screen {
    pub bounds: Rect,
    /// The screen minus the menu bar and a Dock that keeps its space.
    pub work: Rect,
    /// Physical pixels per CSS pixel (DPI / 96).
    pub scale: f64,
}

/// The visible part of a window's top edge.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Ledge {
    /// The window's handle, as a number.
    pub window: i64,
    pub left: i32,
    pub right: i32,
    pub top: i32,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Surfaces {
    pub screens: Vec<Screen>,
    pub ledges: Vec<Ledge>,
}

/// One window on screen, as the stacking order lists it from the top.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stacked {
    pub window: i64,
    /// The frame as drawn, without invisible resize borders.
    pub rect: Rect,
    /// An app window a companion may stand on. Every entry hides what is
    /// below it, standable or not.
    pub standable: bool,
}

/// The ledges of the standable windows in `stack` (top of the stacking
/// order first): each one's top edge without the stretches that windows
/// above it cover, cut to the work areas, in pieces at least `MIN_LEDGE`
/// wide.
pub fn ledges(stack: &[Stacked], work: &[Rect]) -> Vec<Ledge> {
    let mut out = Vec::new();
    for (index, window) in stack.iter().enumerate() {
        if !window.standable || window.rect.width() < MIN_LEDGE {
            continue;
        }
        let top = window.rect.top;
        let mut pieces = vec![(window.rect.left, window.rect.right)];
        for above in &stack[..index] {
            // The row she stands on is the window's own top row.
            if above.rect.top <= top && top < above.rect.bottom {
                subtract(&mut pieces, above.rect.left, above.rect.right);
                if pieces.is_empty() {
                    break;
                }
            }
        }
        // Somewhere she has room above: below a work area's top edge.
        let mut kept: Vec<(i32, i32)> = Vec::new();
        for area in work
            .iter()
            .filter(|area| area.top < top && top < area.bottom)
        {
            for &(left, right) in &pieces {
                let (left, right) = (left.max(area.left), right.min(area.right));
                if right > left {
                    kept.push((left, right));
                }
            }
        }
        // Side-by-side screens split a ledge that is one on the desktop.
        kept.sort_unstable();
        let mut merged: Vec<(i32, i32)> = Vec::with_capacity(kept.len());
        for (left, right) in kept {
            match merged.last_mut() {
                Some(last) if left <= last.1 => last.1 = last.1.max(right),
                _ => merged.push((left, right)),
            }
        }
        out.extend(
            merged
                .into_iter()
                .filter(|(left, right)| right - left >= MIN_LEDGE)
                .map(|(left, right)| Ledge {
                    window: window.window,
                    left,
                    right,
                    top,
                }),
        );
    }
    out
}

/// Removes `[left, right)` from a list of disjoint spans.
fn subtract(pieces: &mut Vec<(i32, i32)>, left: i32, right: i32) {
    let mut rest = Vec::with_capacity(pieces.len() + 1);
    for &(a, b) in pieces.iter() {
        if right <= a || left >= b {
            rest.push((a, b));
            continue;
        }
        if left > a {
            rest.push((a, left));
        }
        if right < b {
            rest.push((right, b));
        }
    }
    *pieces = rest;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(left: i32, top: i32, right: i32, bottom: i32) -> Rect {
        Rect {
            left,
            top,
            right,
            bottom,
        }
    }

    fn window(id: i64, r: Rect) -> Stacked {
        Stacked {
            window: id,
            rect: r,
            standable: true,
        }
    }

    const WORK: Rect = Rect {
        left: 0,
        top: 30,
        right: 1920,
        bottom: 1040,
    };

    #[test]
    fn a_lone_window_offers_its_whole_top_edge() {
        let stack = [window(1, rect(100, 200, 900, 700))];
        assert_eq!(
            ledges(&stack, &[WORK]),
            [Ledge {
                window: 1,
                left: 100,
                right: 900,
                top: 200
            }]
        );
    }

    #[test]
    fn windows_above_cut_the_edge_and_those_below_do_not() {
        let stack = [
            // Above, across the middle of the edge below.
            window(1, rect(400, 100, 600, 500)),
            window(2, rect(100, 200, 900, 700)),
            // Below: it hides nothing of window 2.
            window(3, rect(0, 150, 1000, 900)),
        ];
        let found = ledges(&stack, &[WORK]);
        let of = |id| {
            found
                .iter()
                .filter(|l| l.window == id)
                .map(|l| (l.left, l.right))
                .collect::<Vec<_>>()
        };
        assert_eq!(of(1), [(400, 600)]);
        assert_eq!(of(2), [(100, 400), (600, 900)]);
        // Window 3's edge at 150 is under window 1 (100..500) and window 2
        // does not reach up to it.
        assert_eq!(of(3), [(0, 400), (600, 1000)]);
    }

    #[test]
    fn a_window_ending_exactly_at_the_edge_does_not_cover_it() {
        let stack = [
            window(1, rect(100, 0, 900, 200)),
            window(2, rect(100, 200, 900, 700)),
        ];
        assert!(ledges(&stack, &[WORK]).iter().any(|l| l.window == 2));
    }

    #[test]
    fn narrow_pieces_and_unstandable_windows_are_left_out() {
        let mut dialog = window(1, rect(150, 100, 860, 400));
        dialog.standable = false;
        let stack = [dialog, window(2, rect(100, 200, 900, 700))];
        // 50 px left on one side, 40 on the other: both too narrow.
        let found = ledges(&stack, &[WORK]);
        assert!(found.is_empty(), "{found:?}");
    }

    #[test]
    fn ledges_stay_inside_the_work_areas() {
        // Under the menu bar strip, and partly off the right of the screen.
        let stack = [
            window(1, rect(100, 10, 900, 700)),
            window(2, rect(1500, 300, 2400, 700)),
        ];
        assert_eq!(
            ledges(&stack, &[WORK]),
            [Ledge {
                window: 2,
                left: 1500,
                right: 1920,
                top: 300
            }]
        );
    }

    #[test]
    fn side_by_side_screens_keep_one_ledge() {
        let right = Rect {
            left: 1920,
            top: 0,
            right: 3840,
            bottom: 1080,
        };
        let stack = [window(1, rect(1500, 300, 2400, 700))];
        assert_eq!(
            ledges(&stack, &[WORK, right]),
            [Ledge {
                window: 1,
                left: 1500,
                right: 2400,
                top: 300
            }]
        );
    }

    #[test]
    fn a_fully_covered_edge_gives_nothing() {
        let stack = [
            window(1, rect(0, 0, 1920, 1040)),
            window(2, rect(100, 200, 900, 700)),
        ];
        assert!(ledges(&stack, &[WORK]).iter().all(|l| l.window != 2));
    }

    #[test]
    fn rect_covers() {
        let screen = rect(0, 0, 1920, 1080);
        assert!(rect(-8, -8, 1928, 1088).covers(screen));
        assert!(screen.covers(screen));
        assert!(!rect(0, 0, 1920, 1040).covers(screen));
    }
}
