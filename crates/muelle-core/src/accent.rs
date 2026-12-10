//! The colored glow across the menu bar ("RGB" lighting) as plain numbers:
//! the gradient that paints it and how that gradient moves. The compositor
//! runs the motion on its own, so the glow costs the dock no work per frame.
//!
//! The glow stays translucent at every brightness, so the bar's glass still
//! shows through it.

use std::f32::consts::PI;

/// A color with straight (not premultiplied) alpha.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rgba {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

/// A point of a gradient: how far along it, from 0 to 1, and its color.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stop {
    pub at: f32,
    pub color: Rgba,
}

/// The direction a gradient runs in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Axis {
    /// Left to right; `Glow::span` bar widths long, from the bar's left edge
    /// unless it slides.
    Horizontal,
    /// Top to bottom, as tall as the bar: brighter toward the bottom edge,
    /// as if the bar lit what is under it.
    Vertical,
}

/// How the glow moves.
#[derive(Clone, Debug, PartialEq)]
pub enum Motion {
    Still,
    /// The gradient's start slides from one bar width left of the bar to the
    /// bar's left edge in `seconds`, at an even pace, over and over. The
    /// second bar width of the gradient repeats the first, so each pass
    /// carries on exactly where the last one ended.
    Slide {
        seconds: f32,
    },
    /// Each pass takes `seconds` and goes through `frames`, over and over;
    /// between two frames every stop eases from the one's color to the
    /// other's. The last frame matches the first.
    Breathe {
        seconds: f32,
        frames: Vec<Frame>,
    },
}

/// The colors of the gradient's stops, in order, at one moment of a pass
/// (`at`, from 0 to 1).
#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    pub at: f32,
    pub colors: Vec<Rgba>,
}

/// Everything the compositor needs to paint and move the glow.
#[derive(Clone, Debug, PartialEq)]
pub struct Glow {
    pub axis: Axis,
    /// How many bar widths a horizontal gradient spans; 1 for vertical ones.
    pub span: f32,
    pub stops: Vec<Stop>,
    pub motion: Motion,
}

/// What the glow does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Effect {
    /// A band of light, or the rainbow, travels from left to right.
    Sweep,
    /// The glow brightens and dims like breathing; a rainbow takes its next
    /// color at each breath.
    Aura,
    Still,
}

/// The most opacity one color reaches at full brightness: it tints the
/// glass without hiding it.
pub const SOLID_PEAK: f32 = 0.6;
/// The most opacity the rainbow reaches at full brightness while all its
/// colors show at once: less, so that many colors do not look loud.
pub const RAINBOW_PEAK: f32 = 0.45;
/// How much of a sweeping band's color tints the rest of the bar.
const SWEEP_BASE: f32 = 0.18;
/// Half the width of a sweeping band, in bar widths.
const BAND_HALF_WIDTH: f32 = 0.18;
/// Points along each side of a band's soft edge.
const BAND_STEPS: u8 = 4;
/// The top of a vertical glow, against its bottom.
const TOP: f32 = 0.4;
/// The dimmest a breath gets, against its brightest.
const BREATH_LOW: f32 = 0.25;
/// A still glow of one color, against the brightest of a breath.
const STILL_LEVEL: f32 = 0.8;

/// Brightness in percent, as the fraction of the glow that shows.
#[must_use]
pub fn level(brightness: u8) -> f32 {
    (f32::from(brightness) / 100.0).clamp(0.0, 1.0)
}

/// The glow of `colors` (one, or several to show in turn, like a rainbow)
/// with this `effect` at this `level` of brightness (0 to 1). `seconds` is
/// the time of one sweep across the bar, or of one breath. `None` without
/// colors.
#[must_use]
pub fn glow(colors: &[[u8; 3]], effect: Effect, seconds: f32, level: f32) -> Option<Glow> {
    let first = *colors.first()?;
    let level = level.clamp(0.0, 1.0);
    let seconds = seconds.max(0.1);
    let rainbow = colors.len() > 1;
    Some(match effect {
        Effect::Sweep if rainbow => Glow {
            axis: Axis::Horizontal,
            span: 2.0,
            stops: rainbow_stops(colors, 2, RAINBOW_PEAK * level),
            motion: Motion::Slide { seconds },
        },
        Effect::Sweep => Glow {
            axis: Axis::Horizontal,
            span: 2.0,
            stops: band_stops(first, SOLID_PEAK * level),
            motion: Motion::Slide { seconds },
        },
        Effect::Aura => {
            let high = SOLID_PEAK * level;
            let low = high * BREATH_LOW;
            let mut frames = Vec::with_capacity(colors.len() * 2 + 1);
            let count = colors.len() as f32;
            for (index, &color) in colors.iter().enumerate() {
                let start = index as f32 / count;
                frames.push(vertical_frame(start, color, low));
                frames.push(vertical_frame(start + 0.5 / count, color, high));
            }
            frames.push(vertical_frame(1.0, first, low));
            Glow {
                axis: Axis::Vertical,
                span: 1.0,
                stops: vertical_stops(first, low),
                motion: Motion::Breathe {
                    seconds: seconds * count,
                    frames,
                },
            }
        }
        Effect::Still if rainbow => Glow {
            axis: Axis::Horizontal,
            span: 1.0,
            stops: rainbow_stops(colors, 1, RAINBOW_PEAK * level),
            motion: Motion::Still,
        },
        Effect::Still => Glow {
            axis: Axis::Vertical,
            span: 1.0,
            stops: vertical_stops(first, SOLID_PEAK * level * STILL_LEVEL),
            motion: Motion::Still,
        },
    })
}

fn rgba([r, g, b]: [u8; 3], opacity: f32) -> Rgba {
    Rgba {
        r,
        g,
        b,
        a: (opacity.clamp(0.0, 1.0) * 255.0).round() as u8,
    }
}

/// The rainbow `periods` times over, each from the first color back to it:
/// without the way back when it shows once and holds still.
fn rainbow_stops(colors: &[[u8; 3]], periods: usize, opacity: f32) -> Vec<Stop> {
    let count = colors.len();
    if periods == 1 {
        let last = (count - 1).max(1) as f32;
        return colors
            .iter()
            .enumerate()
            .map(|(index, &color)| Stop {
                at: index as f32 / last,
                color: rgba(color, opacity),
            })
            .collect();
    }
    let steps = count * periods;
    (0..=steps)
        .map(|index| Stop {
            at: index as f32 / steps as f32,
            color: rgba(colors[index % count], opacity),
        })
        .collect()
}

/// A faint tint with one soft band of `color` in each of two bar widths.
fn band_stops(color: [u8; 3], peak: f32) -> Vec<Stop> {
    let base = peak * SWEEP_BASE;
    // Along the gradient, which spans two bar widths.
    let half = BAND_HALF_WIDTH / 2.0;
    let steps = i16::from(BAND_STEPS);
    let mut stops = vec![Stop {
        at: 0.0,
        color: rgba(color, base),
    }];
    for center in [0.25, 0.75] {
        for step in -steps..=steps {
            let along = f32::from(step) / f32::from(steps);
            // A raised cosine: the band has no hard edge.
            let rise = 0.5 + 0.5 * (PI * along).cos();
            stops.push(Stop {
                at: center + along * half,
                color: rgba(color, base + (peak - base) * rise),
            });
        }
        stops.push(Stop {
            at: center + 0.25,
            color: rgba(color, base),
        });
    }
    stops
}

fn vertical_stops(color: [u8; 3], opacity: f32) -> Vec<Stop> {
    vec![
        Stop {
            at: 0.0,
            color: rgba(color, opacity * TOP),
        },
        Stop {
            at: 1.0,
            color: rgba(color, opacity),
        },
    ]
}

fn vertical_frame(at: f32, color: [u8; 3], opacity: f32) -> Frame {
    Frame {
        at,
        colors: vertical_stops(color, opacity)
            .into_iter()
            .map(|stop| stop.color)
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RAINBOW: [[u8; 3]; 8] = [
        [255, 59, 48],
        [255, 149, 0],
        [255, 214, 10],
        [48, 209, 88],
        [64, 200, 224],
        [10, 132, 255],
        [191, 90, 242],
        [255, 55, 95],
    ];
    const BLUE: [u8; 3] = [10, 132, 255];

    /// The color of the gradient at `at`, between its stops, as the
    /// compositor blends them; each channel as a fraction.
    fn sample(stops: &[Stop], at: f32) -> [f32; 4] {
        let channels = |c: Rgba| [c.r, c.g, c.b, c.a].map(f32::from);
        for pair in stops.windows(2) {
            if at <= pair[1].at {
                let width = pair[1].at - pair[0].at;
                let t = if width > 0.0 {
                    ((at - pair[0].at) / width).clamp(0.0, 1.0)
                } else {
                    1.0
                };
                let (from, to) = (channels(pair[0].color), channels(pair[1].color));
                return std::array::from_fn(|i| from[i] + (to[i] - from[i]) * t);
            }
        }
        stops.last().map_or([0.0; 4], |stop| channels(stop.color))
    }

    fn all() -> Vec<Glow> {
        let mut glows = Vec::new();
        for colors in [&RAINBOW[..], &[BLUE][..]] {
            for effect in [Effect::Sweep, Effect::Aura, Effect::Still] {
                glows.extend(glow(colors, effect, 10.0, 0.5));
            }
        }
        glows
    }

    #[test]
    fn stops_run_in_order_from_one_end_to_the_other() {
        for glow in all() {
            assert!(glow.stops.len() >= 2, "{glow:?}");
            assert_eq!(glow.stops.first().map(|stop| stop.at), Some(0.0));
            assert_eq!(glow.stops.last().map(|stop| stop.at), Some(1.0));
            for pair in glow.stops.windows(2) {
                assert!(pair[0].at < pair[1].at, "{glow:?}");
            }
        }
    }

    #[test]
    fn a_sweep_repeats_itself_so_each_pass_carries_on_the_last() {
        for colors in [&RAINBOW[..], &[BLUE][..]] {
            let sweep = glow(colors, Effect::Sweep, 10.0, 1.0);
            let Some(Glow {
                axis: Axis::Horizontal,
                span,
                stops,
                motion: Motion::Slide { seconds },
            }) = sweep
            else {
                panic!("a sweep slides sideways: {sweep:?}");
            };
            assert!((span - 2.0).abs() < f32::EPSILON);
            assert!((seconds - 10.0).abs() < f32::EPSILON);
            for step in 0..=100 {
                let at = step as f32 / 200.0;
                let (first, second) = (sample(&stops, at), sample(&stops, at + 0.5));
                for (a, b) in first.iter().zip(second) {
                    assert!((a - b).abs() < 0.51, "{at}: {first:?} {second:?}");
                }
            }
        }
    }

    #[test]
    fn a_band_rises_softly_out_of_a_faint_tint() {
        let Some(sweep) = glow(&[BLUE], Effect::Sweep, 10.0, 1.0) else {
            panic!("one color glows");
        };
        let peak = (SOLID_PEAK * 255.0).round() as u8;
        let alphas: Vec<u8> = sweep.stops.iter().map(|stop| stop.color.a).collect();
        assert_eq!(alphas.iter().max(), Some(&peak));
        let base = alphas[0];
        assert!(base > 0 && base < peak / 4, "{alphas:?}");
        // From the tint up to the middle of the first band and back down.
        let middle = sweep
            .stops
            .iter()
            .position(|stop| (stop.at - 0.25).abs() < 1e-6)
            .unwrap_or_default();
        assert_eq!(alphas[middle], peak);
        assert!(alphas[..=middle].windows(2).all(|pair| pair[0] <= pair[1]));
        assert!(
            alphas[middle..]
                .iter()
                .take(6)
                .collect::<Vec<_>>()
                .windows(2)
                .all(|pair| pair[0] >= pair[1])
        );
        for stop in &sweep.stops {
            assert_eq!((stop.color.r, stop.color.g, stop.color.b), (10, 132, 255));
        }
    }

    #[test]
    fn the_rainbow_shows_every_color_and_starts_over_where_it_began() {
        let Some(sweep) = glow(&RAINBOW, Effect::Sweep, 10.0, 1.0) else {
            panic!("the rainbow glows");
        };
        let colors: Vec<[u8; 3]> = sweep
            .stops
            .iter()
            .map(|stop| [stop.color.r, stop.color.g, stop.color.b])
            .collect();
        for color in RAINBOW {
            assert!(colors.contains(&color));
        }
        assert_eq!(colors.first(), colors.last());
        let opacity = (RAINBOW_PEAK * 255.0).round() as u8;
        assert!(sweep.stops.iter().all(|stop| stop.color.a == opacity));
    }

    #[test]
    fn brightness_scales_the_glow_and_it_never_hides_the_glass() {
        let strongest = |level| {
            glow(&[BLUE], Effect::Sweep, 10.0, level).map_or(0, |glow| {
                glow.stops
                    .iter()
                    .map(|stop| stop.color.a)
                    .max()
                    .unwrap_or(0)
            })
        };
        assert!(strongest(0.1) < strongest(0.4));
        assert!(strongest(0.4) < strongest(1.0));
        // Past full brightness it stays as it is.
        assert_eq!(strongest(1.0), strongest(5.0));
        for glow in [&RAINBOW[..], &[BLUE][..]]
            .into_iter()
            .flat_map(|colors| {
                [Effect::Sweep, Effect::Aura, Effect::Still].map(|e| glow(colors, e, 5.0, 1.0))
            })
            .flatten()
        {
            let mut alphas: Vec<u8> = glow.stops.iter().map(|stop| stop.color.a).collect();
            if let Motion::Breathe { frames, .. } = &glow.motion {
                alphas.extend(
                    frames
                        .iter()
                        .flat_map(|frame| frame.colors.iter().map(|c| c.a)),
                );
            }
            assert!(alphas.iter().all(|&a| a <= 153), "{glow:?}");
        }
        assert_eq!(level(40), 0.4);
        assert_eq!(level(200), 1.0);
    }

    #[test]
    fn a_breath_ends_as_it_began_so_it_loops_without_a_jump() {
        for colors in [&RAINBOW[..], &[BLUE][..]] {
            let aura = glow(colors, Effect::Aura, 5.0, 0.5);
            let Some(Glow {
                axis: Axis::Vertical,
                stops,
                motion: Motion::Breathe { seconds, frames },
                ..
            }) = aura
            else {
                panic!("an aura breathes: {aura:?}");
            };
            // One breath per color.
            assert!((seconds - 5.0 * colors.len() as f32).abs() < 1e-4);
            assert_eq!(frames.len(), colors.len() * 2 + 1);
            assert_eq!(frames.first().map(|frame| frame.at), Some(0.0));
            assert_eq!(frames.last().map(|frame| frame.at), Some(1.0));
            assert_eq!(
                frames.first().map(|f| &f.colors),
                frames.last().map(|f| &f.colors)
            );
            for pair in frames.windows(2) {
                assert!(pair[0].at < pair[1].at);
            }
            for frame in &frames {
                assert_eq!(frame.colors.len(), stops.len());
                // Brighter toward the bottom of the bar.
                assert!(frame.colors[0].a < frame.colors[1].a);
            }
            // It starts as its first frame shows it.
            let first: Vec<Rgba> = stops.iter().map(|stop| stop.color).collect();
            assert_eq!(Some(&first), frames.first().map(|frame| &frame.colors));
            // Dim, bright, dim: each color once.
            for (index, color) in colors.iter().enumerate() {
                let dim = &frames[index * 2].colors[1];
                let bright = &frames[index * 2 + 1].colors[1];
                assert!(dim.a * 3 < bright.a, "{dim:?} {bright:?}");
                assert_eq!([bright.r, bright.g, bright.b], *color);
            }
        }
    }

    #[test]
    fn a_still_glow_does_not_move() {
        for colors in [&RAINBOW[..], &[BLUE][..]] {
            let still = glow(colors, Effect::Still, 5.0, 0.5);
            assert!(still.is_some_and(|glow| glow.motion == Motion::Still && glow.span == 1.0));
        }
    }

    #[test]
    fn there_is_no_glow_without_a_color() {
        assert_eq!(glow(&[], Effect::Sweep, 5.0, 1.0), None);
    }
}
