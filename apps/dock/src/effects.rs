//! Light in the Dock's glass, under the icons, as the pointer moves over it
//! (`Config::dock_effect`): rings like water, a trail of light, a pool of
//! light, a gleam, or clouds of color.
//!
//! The dock only says where a new light starts, or where one goes, as the
//! pointer moves; the compositor grows, glides and fades it on its own. No
//! timer runs. Away from the pointer only the aurora's colors move, as the
//! menu bar's glow does (its animation and speed), and they stop while the
//! Dock is out of view. While Windows' animations are off or energy saver is
//! on, nothing moves at all: the effects that are only motion are not drawn.
//!
//! A failure here never takes the Dock down: it is logged once and the
//! effect stops; the Dock goes on without it.

use std::{
    cell::{Cell, RefCell},
    time::{Duration, Instant},
};

use anyhow::Result;
use muelle_config::{
    Config, DockEffect, DockEffectColor, MenuBarAccentAnimation, MenuBarAccentSpeed,
};
use muelle_core::{
    frame::{DockEdge, Frame as DockFrame},
    glass::{self, Drift, Stop, Trail},
    layout::Rect,
};
use windows::{
    Foundation::TimeSpan,
    UI::{
        Color,
        Composition::{
            AnimationIterationBehavior, ColorKeyFrameAnimation, CompositionColorGradientStop,
            CompositionColorSpace, CompositionEasingFunction, CompositionMappingMode,
            CompositionObject, Compositor, ContainerVisual, ImplicitAnimationCollection,
            ScalarKeyFrameAnimation, SpriteVisual, Vector3KeyFrameAnimation,
        },
    },
    core::{Interface, h},
};
use windows_numerics::{Vector2, Vector3};

/// What the Dock's glass looks like beyond its theme. Part of the stage key:
/// a change rebuilds the Dock.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Style {
    /// Percent; `muelle_config::DOCK_TRANSPARENCY_THEME` is the theme's own.
    pub transparency: u8,
    pub effect: DockEffect,
    pub color: DockEffectColor,
    /// Percent.
    pub strength: u8,
    /// Windows' animations are on and energy saver is off: lights may move.
    pub motion: bool,
    /// How the aurora's colors move: the menu bar glow's animation and
    /// speed. Still for the other effects, which a change to the glow must
    /// not rebuild.
    pub aurora_animation: MenuBarAccentAnimation,
    pub aurora_speed: MenuBarAccentSpeed,
}

impl Style {
    /// The theme's own glass, with no effect.
    #[cfg(test)]
    pub const PLAIN: Self = Self {
        transparency: muelle_config::DOCK_TRANSPARENCY_THEME,
        effect: DockEffect::Off,
        color: DockEffectColor::White,
        strength: 60,
        motion: true,
        aurora_animation: MenuBarAccentAnimation::Still,
        aurora_speed: MenuBarAccentSpeed::Normal,
    };

    /// The glass Settings chose, as Windows lets it move now.
    pub fn of(config: &Config) -> Self {
        let aurora = config.dock_effect == DockEffect::Aurora;
        Self {
            transparency: config.dock_transparency,
            effect: config.dock_effect,
            color: config.dock_effect_color,
            strength: config.dock_effect_strength,
            motion: muelle_shell::system::animations_enabled()
                && !muelle_shell::system::energy_saver_on(),
            aurora_animation: if aurora {
                config.menu_bar_accent_animation
            } else {
                MenuBarAccentAnimation::Still
            },
            aurora_speed: if aurora {
                config.menu_bar_accent_speed
            } else {
                MenuBarAccentSpeed::Normal
            },
        }
    }

    /// How the aurora's colors move, as the menu bar's glow does: not at
    /// all while nothing may move.
    fn drift(self) -> Drift {
        if !self.motion {
            return Drift::Still;
        }
        match self.aurora_animation {
            MenuBarAccentAnimation::Sweep => Drift::Sweep {
                seconds: self.aurora_speed.sweep_seconds(),
            },
            MenuBarAccentAnimation::Aura => Drift::Breathe {
                seconds: self.aurora_speed.breath_seconds(),
            },
            MenuBarAccentAnimation::Still => Drift::Still,
        }
    }
}

/// How long a ring takes to spread out and fade.
const RIPPLE_LASTS: Duration = Duration::from_millis(1400);
/// The least time between two rings.
const RIPPLE_GAP: Duration = Duration::from_millis(80);
/// A ring's widest, and the pointer's way between two rings, in Dock
/// thicknesses. Wide enough to spread out past the magnified icons over
/// the pointer, which hide the glass under them.
const RIPPLE_SIZE: f32 = 2.6;
const RIPPLE_SPACING: f32 = 0.3;
/// How small a ring starts, against its widest.
const RIPPLE_START: f32 = 0.12;

const WAKE_LASTS: Duration = Duration::from_millis(600);
const WAKE_GAP: Duration = Duration::from_millis(18);
/// Wider than an icon, so the trail shows around the icon under the pointer.
const WAKE_SIZE: f32 = 1.2;
const WAKE_SPACING: f32 = 0.12;
/// How small a light of the trail ends, against how it starts.
const WAKE_END: f32 = 0.55;

const GLOW_SIZE: f32 = 3.0;
/// How long the pool of light takes to catch up with the pointer.
const GLOW_FOLLOW: f32 = 0.25;
const GLOW_IN: f32 = 0.3;
const GLOW_OUT: f32 = 0.45;

/// The gleam's width along the Dock and its length across, in Dock
/// thicknesses; its slant; and how long it takes to cross the Dock.
const SHIMMER_WIDTH: f32 = 1.3;
const SHIMMER_LENGTH: f32 = 3.0;
const SHIMMER_SLANT: f32 = 20.0;
const SHIMMER_LASTS: f32 = 1.0;
/// The pointer must have been away this long for the next entry to gleam
/// again, so leaving and coming straight back does not restart it.
const SHIMMER_REST: Duration = Duration::from_millis(600);

const AURORA_SIZE: f32 = 2.8;
/// How far a cloud leans toward the pointer at most, in Dock thicknesses.
const AURORA_REACH: f32 = 1.2;
/// How long a cloud takes to get where it leans: slow, like liquid.
const AURORA_FOLLOW: f32 = 0.9;

fn duration(seconds: f32) -> TimeSpan {
    TimeSpan {
        Duration: (f64::from(seconds) * 10_000_000.0).round() as i64,
    }
}

fn color(stop: &Stop) -> Color {
    Color {
        A: stop.color.a,
        R: stop.color.r,
        G: stop.color.g,
        B: stop.color.b,
    }
}

const fn v2(x: f32, y: f32) -> Vector2 {
    Vector2 { X: x, Y: y }
}

const fn v3(x: f32, y: f32) -> Vector3 {
    Vector3 { X: x, Y: y, Z: 0.0 }
}

/// A round light: a sprite painted with a radial gradient whose colors can
/// change (the rainbow takes the color of where it starts).
struct Light {
    visual: SpriteVisual,
    stops: Vec<CompositionColorGradientStop>,
    /// What it is painted with now.
    color: Cell<Option<[u8; 3]>>,
    paint: fn([u8; 3], f32) -> Vec<Stop>,
    level: f32,
}

impl Light {
    fn new(
        c: &Compositor,
        side: f32,
        paint: fn([u8; 3], f32) -> Vec<Stop>,
        level: f32,
    ) -> Result<Self> {
        let brush = c.CreateRadialGradientBrush()?;
        brush.SetMappingMode(CompositionMappingMode::Relative)?;
        brush.SetEllipseCenter(v2(0.5, 0.5))?;
        brush.SetEllipseRadius(v2(0.5, 0.5))?;
        brush.SetInterpolationSpace(CompositionColorSpace::Rgb)?;
        let collection = brush.ColorStops()?;
        let mut stops = Vec::new();
        for stop in paint([255, 255, 255], level) {
            let made = c.CreateColorGradientStopWithOffsetAndColor(stop.at, color(&stop))?;
            collection.Append(&made)?;
            stops.push(made);
        }
        let visual = c.CreateSpriteVisual()?;
        visual.SetBrush(&brush)?;
        visual.SetSize(v2(side, side))?;
        visual.SetCenterPoint(Vector3 {
            X: side / 2.0,
            Y: side / 2.0,
            Z: 0.0,
        })?;
        visual.SetOpacity(0.0)?;
        Ok(Self {
            visual,
            stops,
            color: Cell::new(Some([255, 255, 255])),
            paint,
            level,
        })
    }

    fn paint(&self, rgb: [u8; 3]) -> Result<()> {
        if self.color.get() == Some(rgb) {
            return Ok(());
        }
        for (made, stop) in self.stops.iter().zip((self.paint)(rgb, self.level)) {
            made.SetColor(color(&stop))?;
        }
        self.color.set(Some(rgb));
        Ok(())
    }

    /// Centered on `at`, in window pixels.
    fn center(&self, at: (f32, f32)) -> Result<()> {
        let size = self.visual.Size()?;
        self.visual
            .SetOffset(v3(at.0 - size.X / 2.0, at.1 - size.Y / 2.0))?;
        Ok(())
    }
}

/// What the lights left along the pointer's path are like.
struct Path {
    /// Their width, in window pixels.
    side: f32,
    lasts: Duration,
    /// The least time between two.
    gap: Duration,
    /// The pointer's way between two, in window pixels.
    spacing: f32,
    paint: fn([u8; 3], f32) -> Vec<Stop>,
    /// Their size as they start and as they end, against `side`.
    from: f32,
    to: f32,
}

/// Rings or lights left behind along the pointer's path, from a pool reused
/// in turn: a reused one simply starts again.
struct Wake {
    lights: Vec<Light>,
    next: Cell<usize>,
    trail: RefCell<Trail>,
    grow: Vector3KeyFrameAnimation,
    fade: ScalarKeyFrameAnimation,
}

impl Wake {
    fn new(
        c: &Compositor,
        layer: &ContainerVisual,
        thickness: f32,
        ripples: bool,
        level: f32,
    ) -> Result<Self> {
        let Path {
            side,
            lasts,
            gap,
            spacing,
            paint,
            from,
            to,
        } = if ripples {
            Path {
                side: RIPPLE_SIZE * thickness,
                lasts: RIPPLE_LASTS,
                gap: RIPPLE_GAP,
                spacing: RIPPLE_SPACING * thickness,
                paint: glass::ripple_stops,
                from: RIPPLE_START,
                to: 1.0,
            }
        } else {
            Path {
                side: WAKE_SIZE * thickness,
                lasts: WAKE_LASTS,
                gap: WAKE_GAP,
                spacing: WAKE_SPACING * thickness,
                paint: glass::wake_stops,
                from: 1.0,
                to: WAKE_END,
            }
        };
        let mut lights = Vec::new();
        for _ in 0..glass::pool_size(lasts, gap) {
            let light = Light::new(c, side, paint, level)?;
            layer.Children()?.InsertAtTop(&light.visual)?;
            lights.push(light);
        }
        let seconds = lasts.as_secs_f32();
        // A ring spreads fast, then slows, as one on water does.
        let spread: CompositionEasingFunction = c
            .CreateCubicBezierEasingFunction(v2(0.2, 0.6), v2(0.35, 1.0))?
            .cast()?;
        let grow = c.CreateVector3KeyFrameAnimation()?;
        grow.InsertKeyFrame(
            0.0,
            Vector3 {
                X: from,
                Y: from,
                Z: 1.0,
            },
        )?;
        grow.InsertKeyFrameWithEasingFunction(
            1.0,
            Vector3 {
                X: to,
                Y: to,
                Z: 1.0,
            },
            &spread,
        )?;
        grow.SetDuration(duration(seconds))?;
        let linear: CompositionEasingFunction = c.CreateLinearEasingFunction()?.cast()?;
        let ease: CompositionEasingFunction = c
            .CreateCubicBezierEasingFunction(v2(0.33, 0.0), v2(0.67, 1.0))?
            .cast()?;
        let fade = c.CreateScalarKeyFrameAnimation()?;
        fade.InsertKeyFrame(0.0, 0.0)?;
        fade.InsertKeyFrameWithEasingFunction(0.08, 1.0, &linear)?;
        fade.InsertKeyFrameWithEasingFunction(1.0, 0.0, &ease)?;
        fade.SetDuration(duration(seconds))?;
        Ok(Self {
            lights,
            next: Cell::new(0),
            trail: RefCell::new(Trail::new(spacing, gap)),
            grow,
            fade,
        })
    }

    fn start(&self, at: (f32, f32), rgb: [u8; 3]) -> Result<()> {
        if !self.trail.borrow_mut().step(at, Instant::now()) {
            return Ok(());
        }
        let index = self.next.get();
        self.next.set((index + 1) % self.lights.len().max(1));
        let Some(light) = self.lights.get(index) else {
            return Ok(());
        };
        light.paint(rgb)?;
        light.center(at)?;
        light.visual.StartAnimation(h!("Scale"), &self.grow)?;
        light.visual.StartAnimation(h!("Opacity"), &self.fade)?;
        Ok(())
    }
}

/// An animation that makes a visual glide to each new offset it is given,
/// from wherever it is, instead of jumping there.
fn glide(c: &Compositor, seconds: f32) -> Result<ImplicitAnimationCollection> {
    let ease: CompositionEasingFunction = c
        .CreateCubicBezierEasingFunction(v2(0.1, 0.9), v2(0.2, 1.0))?
        .cast()?;
    let glide = c.CreateVector3KeyFrameAnimation()?;
    glide.SetTarget(h!("Offset"))?;
    glide.InsertExpressionKeyFrameWithEasingFunction(1.0, h!("this.FinalValue"), &ease)?;
    glide.SetDuration(duration(seconds))?;
    let implicit = c.CreateImplicitAnimationCollection()?;
    implicit.Insert(h!("Offset"), &glide)?;
    Ok(implicit)
}

/// From one opacity to another in `seconds`, easing out.
fn fade_to(c: &Compositor, to: f32, seconds: f32) -> Result<ScalarKeyFrameAnimation> {
    let ease: CompositionEasingFunction = c
        .CreateCubicBezierEasingFunction(v2(0.2, 0.0), v2(0.2, 1.0))?
        .cast()?;
    let fade = c.CreateScalarKeyFrameAnimation()?;
    fade.InsertExpressionKeyFrame(0.0, h!("this.StartingValue"))?;
    fade.InsertKeyFrameWithEasingFunction(1.0, to, &ease)?;
    fade.SetDuration(duration(seconds))?;
    Ok(fade)
}

/// The pool of light under the pointer.
struct Pool {
    light: Light,
    /// Glides after the pointer; `None` while nothing may move.
    glide: Option<ImplicitAnimationCollection>,
    show: Option<ScalarKeyFrameAnimation>,
    hide: Option<ScalarKeyFrameAnimation>,
    shown: Cell<bool>,
}

impl Pool {
    fn new(
        c: &Compositor,
        layer: &ContainerVisual,
        thickness: f32,
        level: f32,
        motion: bool,
    ) -> Result<Self> {
        let light = Light::new(c, GLOW_SIZE * thickness, glass::glow_stops, level)?;
        layer.Children()?.InsertAtTop(&light.visual)?;
        let (glide, show, hide) = if motion {
            (
                Some(glide(c, GLOW_FOLLOW)?),
                Some(fade_to(c, 1.0, GLOW_IN)?),
                Some(fade_to(c, 0.0, GLOW_OUT)?),
            )
        } else {
            (None, None, None)
        };
        Ok(Self {
            light,
            glide,
            show,
            hide,
            shown: Cell::new(false),
        })
    }

    fn follow(&self, at: Option<(f32, f32)>, rgb: [u8; 3]) -> Result<()> {
        let visual = &self.light.visual;
        match at {
            Some(at) => {
                self.light.paint(rgb)?;
                if self.shown.replace(true) {
                    return self.light.center(at);
                }
                // Coming in: start where the pointer is, then follow it.
                visual.SetImplicitAnimations(None)?;
                self.light.center(at)?;
                if let Some(glide) = &self.glide {
                    visual.SetImplicitAnimations(glide)?;
                }
                match &self.show {
                    Some(show) => visual.StartAnimation(h!("Opacity"), show)?,
                    None => visual.SetOpacity(1.0)?,
                }
                Ok(())
            }
            None if self.shown.replace(false) => {
                match &self.hide {
                    Some(hide) => visual.StartAnimation(h!("Opacity"), hide)?,
                    None => visual.SetOpacity(0.0)?,
                }
                Ok(())
            }
            None => Ok(()),
        }
    }
}

/// A slanted gleam that crosses the glass once as the pointer comes in.
struct Gleam {
    visual: SpriteVisual,
    fade: ScalarKeyFrameAnimation,
    c: Compositor,
    /// When the pointer last came in or left.
    last: Cell<Option<Instant>>,
    inside: Cell<bool>,
}

impl Gleam {
    fn new(
        c: &Compositor,
        layer: &ContainerVisual,
        edge: DockEdge,
        thickness: f32,
        colors: &[[u8; 3]],
        level: f32,
    ) -> Result<Self> {
        let brush = c.CreateLinearGradientBrush()?;
        brush.SetInterpolationSpace(CompositionColorSpace::Rgb)?;
        let (along, across) = (SHIMMER_WIDTH * thickness, SHIMMER_LENGTH * thickness);
        let (size, start, end) = if edge.is_vertical() {
            (v2(across, along), v2(0.5, 0.0), v2(0.5, 1.0))
        } else {
            (v2(along, across), v2(0.0, 0.5), v2(1.0, 0.5))
        };
        brush.SetStartPoint(start)?;
        brush.SetEndPoint(end)?;
        let collection = brush.ColorStops()?;
        for stop in glass::shimmer_stops(colors, level) {
            collection
                .Append(&c.CreateColorGradientStopWithOffsetAndColor(stop.at, color(&stop))?)?;
        }
        let visual = c.CreateSpriteVisual()?;
        visual.SetBrush(&brush)?;
        visual.SetSize(size)?;
        visual.SetCenterPoint(Vector3 {
            X: size.X / 2.0,
            Y: size.Y / 2.0,
            Z: 0.0,
        })?;
        visual.SetRotationAngleInDegrees(SHIMMER_SLANT)?;
        visual.SetOpacity(0.0)?;
        layer.Children()?.InsertAtTop(&visual)?;
        let linear: CompositionEasingFunction = c.CreateLinearEasingFunction()?.cast()?;
        let fade = c.CreateScalarKeyFrameAnimation()?;
        fade.InsertKeyFrame(0.0, 0.0)?;
        fade.InsertKeyFrameWithEasingFunction(0.15, 1.0, &linear)?;
        fade.InsertKeyFrameWithEasingFunction(0.85, 1.0, &linear)?;
        fade.InsertKeyFrameWithEasingFunction(1.0, 0.0, &linear)?;
        fade.SetDuration(duration(SHIMMER_LASTS))?;
        Ok(Self {
            visual,
            fade,
            c: c.clone(),
            last: Cell::new(None),
            inside: Cell::new(false),
        })
    }

    /// Crosses from `from` to `to`, the window points of where its middle
    /// starts and ends, if the pointer just came in after a rest.
    fn enter(&self, inside: bool, from: (f32, f32), to: (f32, f32)) -> Result<()> {
        if self.inside.replace(inside) == inside {
            return Ok(());
        }
        let now = Instant::now();
        let rested = self
            .last
            .replace(Some(now))
            .is_none_or(|last| now.saturating_duration_since(last) >= SHIMMER_REST);
        if !inside || !rested {
            return Ok(());
        }
        let size = self.visual.Size()?;
        let corner = |(x, y): (f32, f32)| v3(x - size.X / 2.0, y - size.Y / 2.0);
        let ease: CompositionEasingFunction = self
            .c
            .CreateCubicBezierEasingFunction(v2(0.45, 0.0), v2(0.55, 1.0))?
            .cast()?;
        let cross = self.c.CreateVector3KeyFrameAnimation()?;
        cross.InsertKeyFrame(0.0, corner(from))?;
        cross.InsertKeyFrameWithEasingFunction(1.0, corner(to), &ease)?;
        cross.SetDuration(duration(SHIMMER_LASTS))?;
        self.visual.SetOffset(corner(to))?;
        self.visual.StartAnimation(h!("Offset"), &cross)?;
        self.visual.StartAnimation(h!("Opacity"), &self.fade)?;
        Ok(())
    }
}

/// Clouds of color resting along the glass, leaning toward the pointer,
/// their colors moving as the menu bar's glow does.
struct Clouds {
    lights: Vec<Light>,
    /// Where each rests, as a fraction of the Dock's length.
    homes: Vec<f32>,
    /// Where each was last sent, in window pixels.
    spots: Vec<Cell<Option<(f32, f32)>>>,
    /// Glides them; `None` while nothing may move.
    glide: Option<ImplicitAnimationCollection>,
    /// Each gradient stop's color and how it moves; empty while it holds
    /// still.
    shifts: Vec<(CompositionObject, ColorKeyFrameAnimation)>,
    running: Cell<bool>,
}

impl Clouds {
    #[allow(clippy::too_many_arguments)]
    fn new(
        c: &Compositor,
        layer: &ContainerVisual,
        thickness: f32,
        length: f32,
        colors: &[[u8; 3]],
        level: f32,
        motion: bool,
        drift: Drift,
    ) -> Result<Self> {
        let glide = if motion {
            Some(glide(c, AURORA_FOLLOW)?)
        } else {
            None
        };
        // Like the menu bar's glow: an even pace for a sweep, in and out
        // like a sine for a breath.
        let linear: CompositionEasingFunction = c.CreateLinearEasingFunction()?.cast()?;
        let breath: CompositionEasingFunction = c
            .CreateCubicBezierEasingFunction(v2(0.37, 0.0), v2(0.63, 1.0))?
            .cast()?;
        let homes = glass::aurora_homes(length, thickness);
        let mut lights = Vec::new();
        let mut shifts = Vec::new();
        for &home in &homes {
            let light = Light::new(c, AURORA_SIZE * thickness, glass::aurora_stops, level)?;
            light.paint(glass::color_at(colors, home))?;
            if let Some(cloud) = glass::aurora_motion(colors, home, drift) {
                let ease = if cloud.breath { &breath } else { &linear };
                for (index, stop) in light.stops.iter().enumerate() {
                    let shift = c.CreateColorKeyFrameAnimation()?;
                    shift.SetInterpolationColorSpace(CompositionColorSpace::Rgb)?;
                    for shade in &cloud.shades {
                        if let Some(at) =
                            (light.paint)(shade.color, light.level * shade.gain).get(index)
                        {
                            shift.InsertKeyFrameWithEasingFunction(shade.at, color(at), ease)?;
                        }
                    }
                    shift.SetDuration(duration(cloud.seconds))?;
                    shift.SetIterationBehavior(AnimationIterationBehavior::Forever)?;
                    shifts.push((stop.cast()?, shift));
                }
            }
            layer.Children()?.InsertAtTop(&light.visual)?;
            lights.push(light);
        }
        let spots = lights.iter().map(|_| Cell::new(None)).collect();
        Ok(Self {
            lights,
            homes,
            spots,
            glide,
            shifts,
            running: Cell::new(false),
        })
    }

    /// The colors move while `on`. Stopped, they hold and cost nothing.
    fn run(&self, on: bool) -> Result<()> {
        if self.running.get() == on || self.shifts.is_empty() {
            return Ok(());
        }
        for (stop, shift) in &self.shifts {
            if on {
                stop.StartAnimation(h!("Color"), shift)?;
            } else {
                stop.StopAnimation(h!("Color"))?;
            }
        }
        self.running.set(on);
        Ok(())
    }

    /// Sends each to `spot(home)`, unless it is already there.
    fn place(&self, spot: impl Fn(f32) -> (f32, f32)) -> Result<()> {
        for ((light, &home), last) in self.lights.iter().zip(&self.homes).zip(&self.spots) {
            let at = spot(home);
            if last
                .get()
                .is_some_and(|(x, y)| (x - at.0).abs() < 0.5 && (y - at.1).abs() < 0.5)
            {
                continue;
            }
            // The first time, it appears where it rests; from then on it
            // glides wherever it is sent.
            let first = last.replace(Some(at)).is_none();
            light.center(at)?;
            if first {
                light.visual.SetOpacity(1.0)?;
                if let Some(glide) = &self.glide {
                    light.visual.SetImplicitAnimations(glide)?;
                }
            }
        }
        Ok(())
    }
}

impl Drop for Clouds {
    fn drop(&mut self) {
        let _ = self.run(false);
    }
}

enum Kind {
    Wake(Wake),
    Pool(Pool),
    Gleam(Gleam),
    Clouds(Clouds),
}

/// The effect of one Dock: a layer at the top of its glass, under its icons.
pub struct Effects {
    layer: ContainerVisual,
    kind: Kind,
    /// Dock coordinates to the window's.
    frame: DockFrame,
    thickness: f32,
    colors: Vec<[u8; 3]>,
    motion: bool,
    /// Where the glass runs along the Dock now, in Dock coordinates.
    span: Cell<(f32, f32)>,
    /// Where the pointer is, in Dock coordinates; `None` away from the Dock.
    pointer: Cell<Option<(f32, f32)>>,
    /// Set by the first failure, after which nothing is done.
    broken: Cell<bool>,
}

impl Effects {
    /// The effect of `style` at the top of `into`, the Dock's glass. `None` without
    /// one, or for one that is only motion while nothing may move. A Dock
    /// whose effect cannot be made is drawn without it.
    pub fn new(
        c: &Compositor,
        style: Style,
        frame: DockFrame,
        thickness: f32,
        length: f32,
        into: &ContainerVisual,
    ) -> Option<Self> {
        let made = (|| -> Result<Option<Self>> {
            let level = glass::level(style.strength);
            let colors = style.color.colors();
            let layer = c.CreateContainerVisual()?;
            let kind = match style.effect {
                DockEffect::Off => return Ok(None),
                DockEffect::Ripples | DockEffect::Wake | DockEffect::Shimmer if !style.motion => {
                    return Ok(None);
                }
                DockEffect::Ripples => Kind::Wake(Wake::new(c, &layer, thickness, true, level)?),
                DockEffect::Wake => Kind::Wake(Wake::new(c, &layer, thickness, false, level)?),
                DockEffect::Glow => {
                    Kind::Pool(Pool::new(c, &layer, thickness, level, style.motion)?)
                }
                DockEffect::Shimmer => Kind::Gleam(Gleam::new(
                    c, &layer, frame.edge, thickness, &colors, level,
                )?),
                DockEffect::Aurora => Kind::Clouds(Clouds::new(
                    c,
                    &layer,
                    thickness,
                    length,
                    &colors,
                    level,
                    style.motion,
                    style.drift(),
                )?),
            };
            into.Children()?.InsertAtTop(&layer)?;
            Ok(Some(Self {
                layer,
                kind,
                frame,
                thickness,
                colors,
                motion: style.motion,
                span: Cell::new((0.0, 0.0)),
                pointer: Cell::new(None),
                broken: Cell::new(false),
            }))
        })();
        made.unwrap_or_else(|error| {
            muelle_shell::log::line(&format!("efecto del cristal del dock: {error:#}"));
            None
        })
    }

    fn guard(&self, run: impl FnOnce() -> Result<()>) {
        if self.broken.get() {
            return;
        }
        if let Err(error) = run() {
            self.broken.set(true);
            // Hide whatever was left half drawn.
            let _ = self.layer.SetIsVisible(false);
            muelle_shell::log::line(&format!("efecto del cristal del dock: {error:#}"));
        }
    }

    /// The window point of Dock coordinates.
    fn window(&self, (along, across): (f32, f32)) -> (f32, f32) {
        self.frame.point(along, across)
    }

    /// How far along the glass, from 0 to 1, a Dock coordinate is.
    fn fraction(&self, along: f32) -> f32 {
        let (start, end) = self.span.get();
        if end > start {
            ((along - start) / (end - start)).clamp(0.0, 1.0)
        } else {
            0.5
        }
    }

    /// The glass is drawn at `plate` in the window, from `span.0` to
    /// `span.1` along the Dock. Called every frame.
    pub fn place(&self, plate: Rect, span: (f32, f32)) {
        self.guard(|| {
            // The glass is at the plate; the layer undoes that, so that
            // everything in it is placed in window pixels.
            self.layer.SetOffset(v3(-plate.x, -plate.y))?;
            self.span.set(span);
            if let Kind::Clouds(clouds) = &self.kind {
                self.place_clouds(clouds)?;
            }
            Ok(())
        });
    }

    fn place_clouds(&self, clouds: &Clouds) -> Result<()> {
        let (start, end) = self.span.get();
        let middle = self.thickness / 2.0;
        let pointer = self.pointer.get().filter(|_| self.motion);
        clouds.place(|home| {
            let home = (start + (end - start) * home, middle);
            let spot = glass::aurora_spot(home, pointer, AURORA_REACH * self.thickness);
            self.window(spot)
        })
    }

    /// What moves on its own (the aurora's colors) moves only while `on`:
    /// the Dock is in view. Cheap to call again with the same answer.
    pub fn run(&self, on: bool) {
        if let Kind::Clouds(clouds) = &self.kind {
            self.guard(|| clouds.run(on));
        }
    }

    /// The pointer is at `at` in Dock coordinates (along, across), or left
    /// the Dock with `None`.
    pub fn pointer(&self, at: Option<(f32, f32)>) {
        // Lights stay in the glass: the pointer above magnified icons still
        // draws on the glass under them.
        let at = at.map(|(along, across)| (along, across.max(0.0).min(self.thickness)));
        let was = self.pointer.replace(at);
        self.guard(|| match &self.kind {
            Kind::Wake(wake) => match at {
                Some(at) => wake.start(
                    self.window(at),
                    glass::color_at(&self.colors, self.fraction(at.0)),
                ),
                None => {
                    wake.trail.borrow_mut().reset();
                    Ok(())
                }
            },
            Kind::Pool(pool) => {
                let rgb = at.map_or([255, 255, 255], |at| {
                    glass::color_at(&self.colors, self.fraction(at.0))
                });
                pool.follow(at.map(|at| self.window(at)), rgb)
            }
            Kind::Gleam(gleam) => {
                let (start, end) = self.span.get();
                let across = self.thickness / 2.0;
                let reach = SHIMMER_WIDTH * self.thickness;
                // Past both ends, by more at the end, where the glass grows
                // as the icons magnify.
                let from = self.window((start - reach, across));
                let to = self.window((end + reach * 2.0, across));
                gleam.enter(at.is_some(), from, to)
            }
            Kind::Clouds(clouds) if self.motion && was != at => self.place_clouds(clouds),
            Kind::Clouds(_) => Ok(()),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_plain_style_is_the_settings_default() {
        let config = Config::default();
        let style = Style {
            motion: true,
            ..Style::of(&config)
        };
        assert_eq!(style, Style::PLAIN);
    }

    #[test]
    fn only_the_aurora_follows_the_menu_bar_glow() {
        let glowing = Config {
            menu_bar_accent_animation: MenuBarAccentAnimation::Aura,
            menu_bar_accent_speed: MenuBarAccentSpeed::Fast,
            ..Config::default()
        };
        let ripples = Style::of(&Config {
            dock_effect: DockEffect::Ripples,
            ..glowing.clone()
        });
        // A change to the glow does not rebuild a Dock without the aurora.
        assert_eq!(ripples.aurora_animation, MenuBarAccentAnimation::Still);
        assert_eq!(ripples.aurora_speed, MenuBarAccentSpeed::Normal);
        let aurora = Style {
            motion: true,
            ..Style::of(&Config {
                dock_effect: DockEffect::Aurora,
                ..glowing
            })
        };
        assert_eq!(
            aurora.drift(),
            Drift::Breathe {
                seconds: MenuBarAccentSpeed::Fast.breath_seconds()
            }
        );
        let sweep = Style {
            aurora_animation: MenuBarAccentAnimation::Sweep,
            aurora_speed: MenuBarAccentSpeed::Slow,
            ..aurora
        };
        assert_eq!(
            sweep.drift(),
            Drift::Sweep {
                seconds: MenuBarAccentSpeed::Slow.sweep_seconds()
            }
        );
        // Nothing moves while Windows asks for less motion.
        assert_eq!(
            Style {
                motion: false,
                ..sweep
            }
            .drift(),
            Drift::Still
        );
        let still = Style {
            aurora_animation: MenuBarAccentAnimation::Still,
            ..aurora
        };
        assert_eq!(still.drift(), Drift::Still);
    }

    #[test]
    fn pools_hold_every_ring_and_light_that_can_show_at_once() {
        assert!(glass::pool_size(RIPPLE_LASTS, RIPPLE_GAP) >= 16);
        assert!(glass::pool_size(WAKE_LASTS, WAKE_GAP) <= 40);
    }
}
