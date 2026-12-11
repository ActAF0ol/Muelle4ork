//! The Dock's glass: how see-through it is, and the light drawn in it under
//! the icons as the pointer moves over the Dock (`Config::dock_effect`).

use serde::{Deserialize, Serialize};

use crate::MenuBarAccentColor;

/// How much of the effect shows, in percent: the strength slider's ends.
pub const DOCK_EFFECT_STRENGTH_RANGE: (u8, u8) = (10, 100);
/// The transparency slider's ends, in percent.
pub const DOCK_TRANSPARENCY_RANGE: (u8, u8) = (0, 100);
/// The transparency at which the glass is exactly the theme's own: below it
/// the glass gets more solid, above it clearer.
pub const DOCK_TRANSPARENCY_THEME: u8 = 50;

/// What moves in the glass, under the icons, as the pointer goes over the
/// Dock. Nothing moves while the pointer is elsewhere.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockEffect {
    /// Rings spread out from the pointer, like water it moves through.
    Ripples,
    /// A trail of soft light follows the pointer and fades behind it.
    Wake,
    /// A pool of light under the pointer glides after it.
    Glow,
    /// A gleam of light sweeps across the glass as the pointer comes in.
    Shimmer,
    /// Soft clouds of color sit in the glass and lean toward the pointer.
    Aurora,
    /// No effect. Also what an effect added by a newer version reads as
    /// (serde needs this fallback last).
    #[default]
    #[serde(other)]
    Off,
}

/// The effect's color: clear light, one color, or every color along the
/// Dock.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockEffectColor {
    Red,
    Orange,
    Yellow,
    Green,
    Teal,
    Blue,
    Purple,
    Pink,
    /// Each color above, from one end of the Dock to the other.
    Rainbow,
    /// Clear, white light, like light on water. Also what a color added by
    /// a newer version reads as (serde needs this fallback last).
    #[default]
    #[serde(other)]
    White,
}

impl DockEffectColor {
    /// The color as red, green and blue: the menu bar glow's own for the
    /// same name. `None` for the rainbow.
    #[must_use]
    pub const fn rgb(self) -> Option<[u8; 3]> {
        match self {
            Self::Red => MenuBarAccentColor::Red.rgb(),
            Self::Orange => MenuBarAccentColor::Orange.rgb(),
            Self::Yellow => MenuBarAccentColor::Yellow.rgb(),
            Self::Green => MenuBarAccentColor::Green.rgb(),
            Self::Teal => MenuBarAccentColor::Teal.rgb(),
            Self::Blue => MenuBarAccentColor::Blue.rgb(),
            Self::Purple => MenuBarAccentColor::Purple.rgb(),
            Self::Pink => MenuBarAccentColor::Pink.rgb(),
            Self::White => Some([255, 255, 255]),
            Self::Rainbow => None,
        }
    }

    /// The colors the effect takes along the Dock, from its start to its
    /// end: one, or the rainbow's.
    #[must_use]
    pub fn colors(self) -> Vec<[u8; 3]> {
        match self.rgb() {
            Some(rgb) => vec![rgb],
            None => MenuBarAccentColor::SOLID
                .iter()
                .filter_map(|color| color.rgb())
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_values_read_as_the_fallbacks() -> Result<(), serde_json::Error> {
        let effect: DockEffect = serde_json::from_str(r#""tornado""#)?;
        assert_eq!(effect, DockEffect::Off);
        let color: DockEffectColor = serde_json::from_str(r#""ultraviolet""#)?;
        assert_eq!(color, DockEffectColor::White);
        Ok(())
    }

    #[test]
    fn values_are_saved_in_lowercase() -> Result<(), serde_json::Error> {
        assert_eq!(serde_json::to_string(&DockEffect::Ripples)?, r#""ripples""#);
        assert_eq!(serde_json::to_string(&DockEffect::Aurora)?, r#""aurora""#);
        assert_eq!(
            serde_json::to_string(&DockEffectColor::Rainbow)?,
            r#""rainbow""#
        );
        assert_eq!(
            serde_json::to_string(&DockEffectColor::White)?,
            r#""white""#
        );
        Ok(())
    }

    #[test]
    fn colors_match_the_menu_bar_glow_and_the_rainbow_has_all_of_them() {
        assert_eq!(DockEffectColor::Blue.rgb(), MenuBarAccentColor::Blue.rgb());
        assert_eq!(DockEffectColor::White.colors(), vec![[255, 255, 255]]);
        assert_eq!(DockEffectColor::Teal.colors().len(), 1);
        let rainbow = DockEffectColor::Rainbow.colors();
        assert_eq!(rainbow.len(), MenuBarAccentColor::SOLID.len());
        assert_eq!(rainbow.first().copied(), MenuBarAccentColor::Red.rgb());
        assert_eq!(rainbow.last().copied(), MenuBarAccentColor::Pink.rgb());
    }
}
