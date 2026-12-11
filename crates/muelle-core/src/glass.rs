//! The Dock's glass as plain numbers: how see-through it is, and the light
//! the effects draw in it under the icons (`Config::dock_effect`).
//!
//! The effects are made of soft round lights and rings that the compositor
//! grows, moves and fades on its own. The dock only says where a new one
//! starts, as the pointer moves: nothing runs, and nothing costs anything,
//! while the pointer is away from the Dock.
//!
//! Every light stays translucent, so the glass shows through it.

use std::time::{Duration, Instant};

pub use crate::accent::{Rgba, Stop};

/// What the transparency slider changes in the glass.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Clarity {
    /// The tint's alpha.
    pub tint: u8,
    /// How much of the blurred backdrop shows, from 0 to 1: the rest shows
    /// what is behind the Dock unblurred.
    pub backdrop: f32,
    /// How much of the Dock's shadow is drawn, from 0 to 1. Through clear
    /// glass a shadow would show as a dark smudge.
    pub shadow: f32,
}

/// The transparency at which the glass is the theme's own
/// (`muelle_config::DOCK_TRANSPARENCY_THEME`).
pub const THEME_TRANSPARENCY: u8 = 50;
/// The tint's alpha at no transparency at all: nearly solid, so a hint of
/// the glass is left.
const SOLIDEST: u8 = 235;

/// The glass of a theme whose tint has `alpha`, at `transparency` percent.
/// At `THEME_TRANSPARENCY` it is the theme's own. Below, the tint thickens
/// toward nearly solid; above, the tint, the blur and the shadow thin out
/// together, to clear glass at 100.
#[must_use]
pub fn clarity(alpha: u8, transparency: u8) -> Clarity {
    let at = f32::from(transparency.min(100)) / 100.0;
    let theme = f32::from(THEME_TRANSPARENCY) / 100.0;
    if at <= theme {
        let toward_solid = (theme - at) / theme;
        let most = f32::from(alpha.max(SOLIDEST));
        let base = f32::from(alpha);
        Clarity {
            tint: (base + (most - base) * toward_solid).round() as u8,
            backdrop: 1.0,
            shadow: 1.0,
        }
    } else {
        let left = 1.0 - (at - theme) / (1.0 - theme);
        Clarity {
            tint: (f32::from(alpha) * left).round() as u8,
            backdrop: left,
            shadow: left,
        }
    }
}

/// Strength in percent, as the fraction of the effect that shows.
#[must_use]
pub fn level(strength: u8) -> f32 {
    (f32::from(strength) / 100.0).clamp(0.0, 1.0)
}

/// The color at `along` (0 at the Dock's start, 1 at its end) of `colors`
/// spread evenly from one end to the other: the one color, or a blend of the
/// two nearest. Black without colors.
#[must_use]
pub fn color_at(colors: &[[u8; 3]], along: f32) -> [u8; 3] {
    let (Some(&first), Some(&last)) = (colors.first(), colors.last()) else {
        return [0, 0, 0];
    };
    if colors.len() == 1 || !along.is_finite() || along <= 0.0 {
        return first;
    }
    if along >= 1.0 {
        return last;
    }
    let spot = along * (colors.len() - 1) as f32;
    let index = (spot.floor() as usize).min(colors.len() - 2);
    let mix = spot - index as f32;
    let (a, b) = (colors[index], colors[index + 1]);
    let blend = |a: u8, b: u8| (f32::from(a) + (f32::from(b) - f32::from(a)) * mix).round() as u8;
    [blend(a[0], b[0]), blend(a[1], b[1]), blend(a[2], b[2])]
}

/// `color` taken `amount` (0 to 1) of the way to white: the bright crest of
/// a ring or the hot middle of a light.
#[must_use]
pub fn lighter([r, g, b]: [u8; 3], amount: f32) -> [u8; 3] {
    let amount = amount.clamp(0.0, 1.0);
    let up = |value: u8| (f32::from(value) + (255.0 - f32::from(value)) * amount).round() as u8;
    [up(r), up(g), up(b)]
}

fn rgba([r, g, b]: [u8; 3], opacity: f32) -> Rgba {
    Rgba {
        r,
        g,
        b,
        a: (opacity.clamp(0.0, 1.0) * 255.0).round() as u8,
    }
}

fn stop(at: f32, color: [u8; 3], opacity: f32) -> Stop {
    Stop {
        at,
        color: rgba(color, opacity),
    }
}

/// The most opacity a ring's crest reaches at full strength.
pub const RIPPLE_PEAK: f32 = 0.85;
/// The most opacity a trail's light reaches at full strength.
pub const WAKE_PEAK: f32 = 0.7;
/// The most opacity the pool of light reaches at full strength.
pub const GLOW_PEAK: f32 = 0.7;
/// The most opacity the gleam reaches at full strength.
pub const SHIMMER_PEAK: f32 = 0.7;
/// The most opacity a cloud of color reaches at full strength: it colors the
/// glass without hiding what is behind it.
pub const AURORA_PEAK: f32 = 0.6;

/// A ring of water from its middle (0) to its edge (1): clear inside, then a
/// bright crest with a faint shadow just outside it, as a ripple bends the
/// light on water.
#[must_use]
pub fn ripple_stops(color: [u8; 3], level: f32) -> Vec<Stop> {
    let peak = RIPPLE_PEAK * level.clamp(0.0, 1.0);
    let crest = lighter(color, 0.55);
    vec![
        stop(0.0, color, 0.0),
        stop(0.56, color, 0.0),
        stop(0.72, color, peak * 0.3),
        stop(0.8, crest, peak),
        stop(0.87, color, peak * 0.28),
        stop(0.93, [0, 0, 0], peak * 0.2),
        stop(1.0, [0, 0, 0], 0.0),
    ]
}

/// One light of a trail, from its middle (0) to its edge (1): hot in the
/// middle, soft at the edge. It stays bright out to about half its width,
/// where it shows around the icon under the pointer.
#[must_use]
pub fn wake_stops(color: [u8; 3], level: f32) -> Vec<Stop> {
    let peak = WAKE_PEAK * level.clamp(0.0, 1.0);
    vec![
        stop(0.0, lighter(color, 0.6), peak),
        stop(0.45, lighter(color, 0.2), peak * 0.8),
        stop(0.75, color, peak * 0.35),
        stop(1.0, color, 0.0),
    ]
}

/// The pool of light under the pointer, from its middle (0) to its edge (1).
/// Its middle is under the icons the pointer magnifies, so it keeps much of
/// its light out past them.
#[must_use]
pub fn glow_stops(color: [u8; 3], level: f32) -> Vec<Stop> {
    let peak = GLOW_PEAK * level.clamp(0.0, 1.0);
    vec![
        stop(0.0, lighter(color, 0.5), peak),
        stop(0.4, lighter(color, 0.15), peak * 0.75),
        stop(0.7, color, peak * 0.3),
        stop(1.0, color, 0.0),
    ]
}

/// The gleam across its width, from one side (0) to the other (1). `colors`
/// spread across it: one, or the rainbow.
#[must_use]
pub fn shimmer_stops(colors: &[[u8; 3]], level: f32) -> Vec<Stop> {
    let peak = SHIMMER_PEAK * level.clamp(0.0, 1.0);
    let at = |along: f32| lighter(color_at(colors, along), 0.35);
    vec![
        stop(0.0, at(0.0), 0.0),
        stop(0.3, at(0.25), peak * 0.45),
        stop(0.5, at(0.5), peak),
        stop(0.7, at(0.75), peak * 0.45),
        stop(1.0, at(1.0), 0.0),
    ]
}

/// A cloud of color, from its middle (0) to its edge (1).
#[must_use]
pub fn aurora_stops(color: [u8; 3], level: f32) -> Vec<Stop> {
    let peak = AURORA_PEAK * level.clamp(0.0, 1.0);
    vec![
        stop(0.0, color, peak),
        stop(0.45, color, peak * 0.75),
        stop(0.75, color, peak * 0.3),
        stop(1.0, color, 0.0),
    ]
}

/// How far apart the clouds of color rest, in Dock thicknesses: close
/// enough to run together into one band of color.
pub const AURORA_SPACING: f32 = 1.4;
/// The fewest and the most clouds along a Dock.
pub const AURORA_CLOUDS: (usize, usize) = (3, 12);

/// Where the clouds of color rest along a Dock `length` long and `thickness`
/// thick, as fractions of its length: evenly, about `AURORA_SPACING` apart.
#[must_use]
pub fn aurora_homes(length: f32, thickness: f32) -> Vec<f32> {
    let (fewest, most) = AURORA_CLOUDS;
    let fit = if length.is_finite() && thickness > 0.0 {
        (length / (AURORA_SPACING * thickness)).round()
    } else {
        0.0
    };
    let count = (fit.max(0.0) as usize).clamp(fewest, most);
    (0..count)
        .map(|index| (index as f32 + 0.5) / count as f32)
        .collect()
}
/// The part of its way to the pointer a cloud goes.
pub const AURORA_PULL: f32 = 0.35;

/// Where a cloud resting at `home` goes with the pointer at `pointer` (both
/// in the same coordinates): part of the way toward it, at most `reach`.
/// Home without a pointer.
#[must_use]
pub fn aurora_spot(home: (f32, f32), pointer: Option<(f32, f32)>, reach: f32) -> (f32, f32) {
    let Some((x, y)) = pointer.filter(|(x, y)| x.is_finite() && y.is_finite()) else {
        return home;
    };
    let (dx, dy) = ((x - home.0) * AURORA_PULL, (y - home.1) * AURORA_PULL);
    let length = dx.hypot(dy);
    let reach = reach.max(0.0);
    let shrink = if length > reach && length > 0.0 {
        reach / length
    } else {
        1.0
    };
    (home.0 + dx * shrink, home.1 + dy * shrink)
}

/// How the aurora's colors move: as the menu bar's glow does, at its pace.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Drift {
    Still,
    /// The colors flow from the Dock's start to its end, one Dock length
    /// every `seconds`. One color: a band of it brightens as it passes.
    Sweep {
        seconds: f32,
    },
    /// The clouds brighten and dim together, one breath every `seconds`;
    /// the rainbow takes its next color at each breath.
    Breathe {
        seconds: f32,
    },
}

/// One moment of a cloud's pass (`at`, from 0 to 1): its color and how much
/// of its light shows.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shade {
    pub at: f32,
    pub color: [u8; 3],
    pub gain: f32,
}

/// How one cloud's color moves: each pass takes `seconds` and goes through
/// `shades`, over and over, the last matching the first. `breath`: eased in
/// and out like a breath; otherwise at an even pace.
#[derive(Clone, Debug, PartialEq)]
pub struct CloudMotion {
    pub seconds: f32,
    pub shades: Vec<Shade>,
    pub breath: bool,
}

/// What shows between two passes of a sweeping band of one color, and the
/// dimmest of a breath, against the brightest.
const DRIFT_LOW: f32 = 0.3;
/// Half the width of a band of one color sweeping along the Dock, in Dock
/// lengths.
const DRIFT_BAND: f32 = 0.35;
/// Moments of a sweeping pass.
const DRIFT_STEPS: usize = 24;

/// `colors` spread evenly around a loop one Dock length long, the last
/// running back into the first: the color at `along`, any number of
/// lengths away.
fn color_around(colors: &[[u8; 3]], along: f32) -> [u8; 3] {
    let count = colors.len();
    let Some(&first) = colors.first() else {
        return [0, 0, 0];
    };
    if count == 1 || !along.is_finite() {
        return first;
    }
    let spot = along.rem_euclid(1.0) * count as f32;
    let index = (spot.floor() as usize).min(count - 1);
    let mix = spot - index as f32;
    let (a, b) = (colors[index], colors[(index + 1) % count]);
    let blend =
        |i: usize| (f32::from(a[i]) + (f32::from(b[i]) - f32::from(a[i])) * mix).round() as u8;
    [blend(0), blend(1), blend(2)]
}

/// How the cloud resting at `home` (a fraction of the Dock's length) of
/// `colors` moves with `drift`. `None` while it holds still.
#[must_use]
pub fn aurora_motion(colors: &[[u8; 3]], home: f32, drift: Drift) -> Option<CloudMotion> {
    let first = *colors.first()?;
    match drift {
        Drift::Still => None,
        Drift::Sweep { seconds } if colors.len() > 1 => {
            // What is at `home` once the colors have moved `at` lengths on.
            let shades = (0..=DRIFT_STEPS)
                .map(|step| {
                    let at = step as f32 / DRIFT_STEPS as f32;
                    Shade {
                        at,
                        color: color_around(colors, home - at),
                        gain: 1.0,
                    }
                })
                .collect();
            Some(CloudMotion {
                seconds: seconds.max(0.1),
                shades,
                breath: false,
            })
        }
        Drift::Sweep { seconds } => {
            // The band starts and ends a half width past the Dock's ends, so
            // one pass leads into the next without a jump.
            let shades = (0..=DRIFT_STEPS)
                .map(|step| {
                    let at = step as f32 / DRIFT_STEPS as f32;
                    let middle = -DRIFT_BAND + (1.0 + 2.0 * DRIFT_BAND) * at;
                    let near = (1.0 - (home - middle).abs() / DRIFT_BAND).clamp(0.0, 1.0);
                    // Smooth at its edges and at its top.
                    let near = near * near * (3.0 - 2.0 * near);
                    Shade {
                        at,
                        color: first,
                        gain: DRIFT_LOW + (1.0 - DRIFT_LOW) * near,
                    }
                })
                .collect();
            Some(CloudMotion {
                seconds: seconds.max(0.1),
                shades,
                breath: false,
            })
        }
        Drift::Breathe { seconds } => {
            let count = colors.len() as f32;
            let mut shades = Vec::with_capacity(colors.len() * 2 + 1);
            for (index, &color) in colors.iter().enumerate() {
                let start = index as f32 / count;
                shades.push(Shade {
                    at: start,
                    color,
                    gain: DRIFT_LOW,
                });
                shades.push(Shade {
                    at: start + 0.5 / count,
                    color,
                    gain: 1.0,
                });
            }
            shades.push(Shade {
                at: 1.0,
                color: first,
                gain: DRIFT_LOW,
            });
            Some(CloudMotion {
                seconds: seconds.max(0.1) * count,
                shades,
                breath: true,
            })
        }
    }
}

/// When the pointer's path leaves a new ring or light behind: every
/// `spacing` pixels it moves, but never sooner than `gap` after the last, so
/// a fast pointer cannot make more than the compositor shows at once.
#[derive(Clone, Debug)]
pub struct Trail {
    spacing: f32,
    gap: Duration,
    last: Option<((f32, f32), Instant)>,
}

impl Trail {
    #[must_use]
    pub const fn new(spacing: f32, gap: Duration) -> Self {
        Self {
            spacing,
            gap,
            last: None,
        }
    }

    /// The pointer is now `at`: whether a new one starts there. The first
    /// point after `reset` always starts one.
    pub fn step(&mut self, at: (f32, f32), now: Instant) -> bool {
        if !(at.0.is_finite() && at.1.is_finite()) {
            return false;
        }
        let start = match self.last {
            None => true,
            Some(((x, y), when)) => {
                (at.0 - x).hypot(at.1 - y) >= self.spacing
                    && now.saturating_duration_since(when) >= self.gap
            }
        };
        if start {
            self.last = Some((at, now));
        }
        start
    }

    /// The pointer left: the next point starts afresh.
    pub fn reset(&mut self) {
        self.last = None;
    }
}

/// How many a trail can show at once, at most: as many as it starts in the
/// time each lasts, plus one.
#[must_use]
pub fn pool_size(lasts: Duration, gap: Duration) -> usize {
    if gap.is_zero() {
        return 1;
    }
    (lasts.as_secs_f64() / gap.as_secs_f64()).ceil() as usize + 1
}

#[cfg(test)]
mod tests {
    use super::*;

    const RAINBOW: [[u8; 3]; 3] = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];

    #[test]
    fn the_theme_transparency_keeps_the_themes_own_glass() {
        for alpha in [14, 46, 82, 144] {
            let glass = clarity(alpha, THEME_TRANSPARENCY);
            assert_eq!(glass.tint, alpha);
            assert_eq!(glass.backdrop, 1.0);
            assert_eq!(glass.shadow, 1.0);
        }
    }

    #[test]
    fn less_transparency_thickens_the_tint_but_keeps_the_blur() {
        let mut before = clarity(82, THEME_TRANSPARENCY);
        for transparency in (0..THEME_TRANSPARENCY).rev() {
            let glass = clarity(82, transparency);
            assert!(glass.tint >= before.tint, "{transparency}");
            assert_eq!(glass.backdrop, 1.0);
            assert_eq!(glass.shadow, 1.0);
            before = glass;
        }
        assert_eq!(clarity(82, 0).tint, SOLIDEST);
        // A tint already denser than that is not thinned.
        assert_eq!(clarity(250, 0).tint, 250);
    }

    #[test]
    fn more_transparency_clears_tint_blur_and_shadow_together() {
        let mut before = clarity(82, THEME_TRANSPARENCY);
        for transparency in THEME_TRANSPARENCY + 1..=100 {
            let glass = clarity(82, transparency);
            assert!(glass.tint <= before.tint, "{transparency}");
            assert!(glass.backdrop < before.backdrop, "{transparency}");
            assert_eq!(glass.shadow, glass.backdrop);
            before = glass;
        }
        let clear = clarity(82, 100);
        assert_eq!((clear.tint, clear.backdrop, clear.shadow), (0, 0.0, 0.0));
        // Past 100 is 100.
        assert_eq!(clarity(82, 255), clear);
    }

    #[test]
    fn colors_spread_from_one_end_of_the_dock_to_the_other() {
        assert_eq!(color_at(&RAINBOW, 0.0), RAINBOW[0]);
        assert_eq!(color_at(&RAINBOW, 0.5), RAINBOW[1]);
        assert_eq!(color_at(&RAINBOW, 1.0), RAINBOW[2]);
        assert_eq!(color_at(&RAINBOW, 0.25), [128, 128, 0]);
        // Outside the Dock, and with nonsense, the nearest end.
        assert_eq!(color_at(&RAINBOW, -3.0), RAINBOW[0]);
        assert_eq!(color_at(&RAINBOW, 7.0), RAINBOW[2]);
        assert_eq!(color_at(&RAINBOW, f32::NAN), RAINBOW[0]);
        // One color is the same everywhere.
        assert_eq!(color_at(&[[9, 8, 7]], 0.7), [9, 8, 7]);
        assert_eq!(color_at(&[], 0.5), [0, 0, 0]);
    }

    #[test]
    fn lighter_goes_toward_white() {
        assert_eq!(lighter([0, 100, 255], 0.0), [0, 100, 255]);
        assert_eq!(lighter([0, 100, 255], 1.0), [255, 255, 255]);
        assert_eq!(lighter([0, 100, 255], 0.5), [128, 178, 255]);
    }

    /// Builds a light's stops from its color and strength.
    type Light = fn([u8; 3], f32) -> Vec<Stop>;

    fn peak(stops: &[Stop]) -> u8 {
        stops.iter().map(|stop| stop.color.a).max().unwrap_or(0)
    }

    #[test]
    fn every_light_fades_to_nothing_at_its_edge_and_follows_its_strength() {
        let color = [10, 132, 255];
        let all: [(Light, f32); 4] = [
            (ripple_stops, RIPPLE_PEAK),
            (wake_stops, WAKE_PEAK),
            (glow_stops, GLOW_PEAK),
            (aurora_stops, AURORA_PEAK),
        ];
        for (make, most) in all {
            let full = make(color, 1.0);
            assert_eq!(full.first().map(|stop| stop.at), Some(0.0));
            assert_eq!(
                full.last().map(|stop| (stop.at, stop.color.a)),
                Some((1.0, 0))
            );
            assert!(full.windows(2).all(|pair| pair[0].at < pair[1].at));
            assert_eq!(peak(&full), (most * 255.0).round() as u8);
            assert!(peak(&make(color, 0.3)) < peak(&full));
            // Never opaque: the glass shows through.
            assert!(peak(&full) < 255);
        }
        let gleam = shimmer_stops(&RAINBOW, 1.0);
        assert_eq!(gleam.first().map(|stop| stop.color.a), Some(0));
        assert_eq!(gleam.last().map(|stop| stop.color.a), Some(0));
        assert_eq!(peak(&gleam), (SHIMMER_PEAK * 255.0).round() as u8);
    }

    #[test]
    fn a_ring_is_clear_inside_with_its_crest_near_the_edge() {
        let ring = ripple_stops([255, 255, 255], 1.0);
        let inside: Vec<&Stop> = ring.iter().filter(|stop| stop.at < 0.6).collect();
        assert!(inside.iter().all(|stop| stop.color.a == 0));
        let crest = ring
            .iter()
            .max_by_key(|stop| stop.color.a)
            .map(|stop| stop.at);
        assert_eq!(crest, Some(0.8));
    }

    #[test]
    fn clouds_lean_toward_the_pointer_but_not_far() {
        let home = (100.0, 30.0);
        assert_eq!(aurora_spot(home, None, 50.0), home);
        assert_eq!(aurora_spot(home, Some((f32::NAN, 1.0)), 50.0), home);
        // Near: part of the way.
        let (x, y) = aurora_spot(home, Some((140.0, 30.0)), 50.0);
        assert!((x - 114.0).abs() < 1e-3 && (y - 30.0).abs() < 1e-3);
        // Far: no farther than the reach.
        let (x, y) = aurora_spot(home, Some((1100.0, 30.0)), 50.0);
        assert!((x - 150.0).abs() < 1e-3 && (y - 30.0).abs() < 1e-3);
        let (x, y) = aurora_spot(home, Some((100.0, 30.0)), 50.0);
        assert_eq!((x, y), home);
    }

    #[test]
    fn clouds_fill_the_dock_evenly_however_long_it_is() {
        let thickness = 66.0;
        let short = aurora_homes(200.0, thickness);
        assert_eq!(short.len(), AURORA_CLOUDS.0);
        let long = aurora_homes(5000.0, thickness);
        assert_eq!(long.len(), AURORA_CLOUDS.1);
        let mid = aurora_homes(486.0, thickness);
        assert_eq!(mid.len(), 5);
        for homes in [&short, &long, &mid] {
            let gap = homes[1] - homes[0];
            assert!((homes[0] - gap / 2.0).abs() < 1e-5);
            assert!(
                homes
                    .windows(2)
                    .all(|pair| (pair[1] - pair[0] - gap).abs() < 1e-5)
            );
            assert!(homes.iter().all(|home| (0.0..1.0).contains(home)));
        }
        assert_eq!(aurora_homes(f32::NAN, thickness).len(), AURORA_CLOUDS.0);
        assert_eq!(aurora_homes(500.0, 0.0).len(), AURORA_CLOUDS.0);
    }

    #[test]
    fn a_still_aurora_does_not_move() {
        assert_eq!(aurora_motion(&RAINBOW, 0.5, Drift::Still), None);
        assert_eq!(
            aurora_motion(&[], 0.5, Drift::Sweep { seconds: 10.0 }),
            None
        );
    }

    #[test]
    fn swept_colors_flow_from_start_to_end_and_loop_without_a_jump() -> Result<(), &'static str> {
        let colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
        let drift = Drift::Sweep { seconds: 10.0 };
        let left = aurora_motion(&colors, 0.25, drift).ok_or("left")?;
        let right = aurora_motion(&colors, 0.5, drift).ok_or("right")?;
        assert_eq!(left.seconds, 10.0);
        assert!(!left.breath);
        let first = left.shades.first().ok_or("first")?;
        let last = left.shades.last().ok_or("last")?;
        assert_eq!((first.at, last.at), (0.0, 1.0));
        assert_eq!(first.color, last.color);
        assert!(left.shades.windows(2).all(|pair| pair[0].at < pair[1].at));
        assert!(left.shades.iter().all(|shade| shade.gain == 1.0));
        // A quarter of a pass on, the right cloud shows what the left one
        // showed: the colors moved a quarter of the Dock to the right.
        let quarter = DRIFT_STEPS / 4;
        assert_eq!(right.shades[quarter].color, left.shades[0].color);
        assert_eq!(left.shades[0].color, colors[1]);
        Ok(())
    }

    #[test]
    fn a_band_of_one_color_passes_each_cloud_in_turn() -> Result<(), &'static str> {
        let drift = Drift::Sweep { seconds: 5.0 };
        let brightest = |home: f32| -> Result<f32, &'static str> {
            let motion = aurora_motion(&[[10, 132, 255]], home, drift).ok_or("motion")?;
            assert!(
                motion
                    .shades
                    .iter()
                    .all(|shade| shade.color == [10, 132, 255])
            );
            let (first, last) = (
                motion.shades.first().ok_or("first")?,
                motion.shades.last().ok_or("last")?,
            );
            // Between passes it is dim, so one runs into the next.
            assert_eq!((first.gain, last.gain), (DRIFT_LOW, DRIFT_LOW));
            assert!(motion.shades.iter().any(|shade| shade.gain > 0.95));
            motion
                .shades
                .iter()
                .max_by(|a, b| a.gain.total_cmp(&b.gain))
                .map(|shade| shade.at)
                .ok_or("max")
        };
        assert!(brightest(0.1)? < brightest(0.5)?);
        assert!(brightest(0.5)? < brightest(0.9)?);
        Ok(())
    }

    #[test]
    fn a_breath_brightens_and_dims_each_color_in_turn() -> Result<(), &'static str> {
        let colors = [[255, 0, 0], [0, 255, 0]];
        let drift = Drift::Breathe { seconds: 5.0 };
        let motion = aurora_motion(&colors, 0.2, drift).ok_or("motion")?;
        // Every cloud breathes alike, wherever it rests.
        assert_eq!(Some(&motion), aurora_motion(&colors, 0.8, drift).as_ref());
        assert!(motion.breath);
        assert_eq!(motion.seconds, 10.0);
        let seen: Vec<([u8; 3], f32)> = motion.shades.iter().map(|s| (s.color, s.gain)).collect();
        assert_eq!(
            seen,
            [
                (colors[0], DRIFT_LOW),
                (colors[0], 1.0),
                (colors[1], DRIFT_LOW),
                (colors[1], 1.0),
                (colors[0], DRIFT_LOW),
            ]
        );
        let one = aurora_motion(&colors[..1], 0.5, drift).ok_or("one")?;
        assert_eq!(one.seconds, 5.0);
        assert_eq!(one.shades.len(), 3);
        Ok(())
    }

    #[test]
    fn the_rainbow_loops_back_to_its_first_color() {
        let colors = [[0, 0, 0], [200, 100, 0]];
        assert_eq!(color_around(&colors, 0.0), colors[0]);
        assert_eq!(color_around(&colors, 0.5), colors[1]);
        assert_eq!(color_around(&colors, 0.75), [100, 50, 0]);
        assert_eq!(color_around(&colors, 1.0), colors[0]);
        assert_eq!(color_around(&colors, -0.5), colors[1]);
        assert_eq!(color_around(&colors, f32::INFINITY), colors[0]);
        assert_eq!(color_around(&[], 0.3), [0, 0, 0]);
    }

    #[test]
    fn a_trail_starts_one_every_so_far_but_not_too_often() {
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut trail = Trail::new(10.0, Duration::from_millis(50));
        assert!(trail.step((0.0, 0.0), at(0)));
        // Not far enough.
        assert!(!trail.step((6.0, 0.0), at(100)));
        // Far enough, but too soon.
        assert!(!trail.step((30.0, 0.0), at(20)));
        // Far enough and late enough: measured from the last one started.
        assert!(trail.step((8.0, 8.0), at(60)));
        assert!(!trail.step((9.0, 9.0), at(200)));
        assert!(!trail.step((f32::INFINITY, 0.0), at(300)));
        // A slow pointer still leaves one once it has gone far enough.
        assert!(trail.step((8.0, 20.0), at(900)));
        // After the pointer leaves, the next point starts one at once.
        trail.reset();
        assert!(trail.step((8.0, 20.0), at(901)));
    }

    #[test]
    fn the_pool_holds_every_one_that_can_show_at_once() {
        assert_eq!(
            pool_size(Duration::from_millis(1200), Duration::from_millis(75)),
            17
        );
        assert_eq!(
            pool_size(Duration::from_millis(100), Duration::from_millis(30)),
            5
        );
        assert_eq!(pool_size(Duration::from_millis(100), Duration::ZERO), 1);
    }
}
