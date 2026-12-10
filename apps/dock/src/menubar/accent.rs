//! The glow of color across the bar, over its glass
//! (`Config::menu_bar_accent`). Its brush outlives each redraw of the bar,
//! so the glow moves on undisturbed when the clock or anything else on the
//! bar changes; only a change to the glow itself makes a new one. The
//! compositor moves it on its own: no timer and no work in the dock frame by
//! frame. It stops while the bar is off screen.

use anyhow::Result;
use muelle_config::{MenuBarAccentAnimation, MenuBarAccentColor};
use muelle_core::accent::{self, Axis, Effect, Glow, Motion, Rgba};
use windows::{
    Foundation::TimeSpan,
    UI::{
        Color,
        Composition::{
            AnimationIterationBehavior, CompositionAnimation, CompositionBrush,
            CompositionColorSpace, CompositionObject, Compositor,
        },
    },
    core::{HSTRING, Interface, h},
};
use windows_numerics::Vector2;

use super::{Look, MenuBar, MenuBarAccent};

impl MenuBarAccent {
    /// How it shows while nothing may move: Windows' animations are off or
    /// energy saver is on.
    const fn still(self) -> Self {
        Self {
            animation: MenuBarAccentAnimation::Still,
            ..self
        }
    }

    fn glow(self) -> Option<Glow> {
        let colors: Vec<[u8; 3]> = match self.color.rgb() {
            Some(rgb) => vec![rgb],
            None => MenuBarAccentColor::SOLID
                .iter()
                .filter_map(|color| color.rgb())
                .collect(),
        };
        let (effect, seconds) = match self.animation {
            MenuBarAccentAnimation::Sweep => (Effect::Sweep, self.speed.sweep_seconds()),
            MenuBarAccentAnimation::Aura => (Effect::Aura, self.speed.breath_seconds()),
            MenuBarAccentAnimation::Still => (Effect::Still, 1.0),
        };
        accent::glow(&colors, effect, seconds, accent::level(self.brightness))
    }
}

/// The glow's brush and what moves it.
pub(super) struct Accent {
    /// What it was made for: any other look makes a new one.
    look: MenuBarAccent,
    brush: CompositionBrush,
    /// Each moving property: whose it is, its name and how it moves.
    motion: Vec<(CompositionObject, &'static HSTRING, CompositionAnimation)>,
    running: bool,
}

const fn color(color: Rgba) -> Color {
    Color {
        A: color.a,
        R: color.r,
        G: color.g,
        B: color.b,
    }
}

fn duration(seconds: f32) -> TimeSpan {
    TimeSpan {
        Duration: (f64::from(seconds) * 10_000_000.0).round() as i64,
    }
}

impl Accent {
    /// Paints `look` and gets its motion ready; it starts with `run`.
    fn new(c: &Compositor, look: MenuBarAccent) -> Result<Option<Self>> {
        let Some(glow) = look.glow() else {
            return Ok(None);
        };
        let brush = c.CreateLinearGradientBrush()?;
        brush.SetInterpolationSpace(CompositionColorSpace::Rgb)?;
        // Relative to the bar: (0, 0) is its top left corner, (1, 1) its
        // bottom right one.
        let (start, end) = match glow.axis {
            Axis::Horizontal => (Vector2::new(0.0, 0.5), Vector2::new(glow.span, 0.5)),
            Axis::Vertical => (Vector2::new(0.5, 0.0), Vector2::new(0.5, 1.0)),
        };
        brush.SetStartPoint(start)?;
        brush.SetEndPoint(end)?;
        let collection = brush.ColorStops()?;
        let mut stops = Vec::with_capacity(glow.stops.len());
        for stop in &glow.stops {
            let made = c.CreateColorGradientStopWithOffsetAndColor(stop.at, color(stop.color))?;
            collection.Append(&made)?;
            stops.push(made);
        }
        let mut motion = Vec::new();
        match glow.motion {
            Motion::Still => {}
            Motion::Slide { seconds } => {
                // An even pace, so one pass runs into the next unseen.
                let linear = c.CreateLinearEasingFunction()?;
                for (property, at) in [(h!("StartPoint"), start), (h!("EndPoint"), end)] {
                    let slide = c.CreateVector2KeyFrameAnimation()?;
                    // From one bar width to the left to where it is drawn.
                    slide.InsertKeyFrameWithEasingFunction(
                        0.0,
                        Vector2::new(at.X - 1.0, at.Y),
                        &linear,
                    )?;
                    slide.InsertKeyFrameWithEasingFunction(1.0, at, &linear)?;
                    slide.SetDuration(duration(seconds))?;
                    slide.SetIterationBehavior(AnimationIterationBehavior::Forever)?;
                    motion.push((brush.cast()?, property, slide.cast()?));
                }
            }
            Motion::Breathe { seconds, frames } => {
                // In and out like a sine: no jolt at the brightest or dimmest.
                let ease = c.CreateCubicBezierEasingFunction(
                    Vector2::new(0.37, 0.0),
                    Vector2::new(0.63, 1.0),
                )?;
                for (index, stop) in stops.iter().enumerate() {
                    let breathe = c.CreateColorKeyFrameAnimation()?;
                    breathe.SetInterpolationColorSpace(CompositionColorSpace::Rgb)?;
                    for frame in &frames {
                        if let Some(&shade) = frame.colors.get(index) {
                            breathe.InsertKeyFrameWithEasingFunction(
                                frame.at,
                                color(shade),
                                &ease,
                            )?;
                        }
                    }
                    breathe.SetDuration(duration(seconds))?;
                    breathe.SetIterationBehavior(AnimationIterationBehavior::Forever)?;
                    motion.push((stop.cast()?, h!("Color"), breathe.cast()?));
                }
            }
        }
        Ok(Some(Self {
            look,
            brush: brush.cast()?,
            motion,
            running: false,
        }))
    }

    /// Moves while `on`. Stopped, it holds where it was and costs nothing.
    fn run(&mut self, on: bool) -> Result<()> {
        if self.running == on || self.motion.is_empty() {
            return Ok(());
        }
        for (target, property, animation) in &self.motion {
            if on {
                target.StartAnimation(property, animation)?;
            } else {
                target.StopAnimation(property)?;
            }
        }
        self.running = on;
        Ok(())
    }
}

impl Drop for Accent {
    fn drop(&mut self) {
        let _ = self.run(false);
    }
}

impl MenuBar {
    /// The glow's brush for `look`, the one of the last redraw unless the
    /// glow changed. `None` while it is off, or if it could not be made: the
    /// bar is drawn without it then.
    pub(super) fn accent_brush(&mut self, c: &Compositor, look: &Look) -> Option<CompositionBrush> {
        let wanted = look
            .widgets
            .accent
            .map(|accent| if look.motion { accent } else { accent.still() });
        if self.accent.as_ref().map(|accent| accent.look) != wanted {
            self.accent = None;
            // One that failed is not tried again at every redraw.
            if let Some(wanted) = wanted.filter(|wanted| self.accent_failed != Some(*wanted)) {
                match Accent::new(c, wanted) {
                    Ok(accent) => {
                        self.accent = accent;
                        self.accent_failed = None;
                    }
                    Err(error) => {
                        muelle_shell::log::line(&format!("brillo de la barra superior: {error:#}"));
                        self.accent_failed = Some(wanted);
                    }
                }
            }
        }
        self.accent.as_ref().map(|accent| accent.brush.clone())
    }

    /// The glow moves only while the bar is on screen.
    pub(super) fn run_accent(&mut self, on_screen: bool) {
        if let Some(accent) = &mut self.accent
            && let Err(error) = accent.run(on_screen)
        {
            muelle_shell::log::line(&format!("brillo de la barra superior: {error:#}"));
        }
    }
}
