//! The colored glow across the menu bar, over its glass ("RGB" lighting).

use serde::{Deserialize, Serialize};

/// How much of the glow shows, in percent: the brightness slider's ends.
pub const MENU_BAR_ACCENT_BRIGHTNESS_RANGE: (u8, u8) = (10, 100);

/// The glow's color, or every color in turn.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MenuBarAccentColor {
    Red,
    Orange,
    Yellow,
    Green,
    Teal,
    Blue,
    Purple,
    Pink,
    /// Every color above, in that order, then red again. Also what a color
    /// added by a newer version reads as (serde needs this fallback last).
    #[default]
    #[serde(other)]
    Rainbow,
}

impl MenuBarAccentColor {
    /// The colors in rainbow order, as `rgb` gives them.
    pub const SOLID: [Self; 8] = [
        Self::Red,
        Self::Orange,
        Self::Yellow,
        Self::Green,
        Self::Teal,
        Self::Blue,
        Self::Purple,
        Self::Pink,
    ];

    /// The color as red, green and blue, or `None` for the rainbow. Bright
    /// and saturated: the glow shows only part of it over the glass.
    #[must_use]
    pub const fn rgb(self) -> Option<[u8; 3]> {
        match self {
            Self::Red => Some([255, 59, 48]),
            Self::Orange => Some([255, 149, 0]),
            Self::Yellow => Some([255, 214, 10]),
            Self::Green => Some([48, 209, 88]),
            Self::Teal => Some([64, 200, 224]),
            Self::Blue => Some([10, 132, 255]),
            Self::Purple => Some([191, 90, 242]),
            Self::Pink => Some([255, 55, 95]),
            Self::Rainbow => None,
        }
    }
}

/// How the glow moves.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MenuBarAccentAnimation {
    /// A band of light (or the rainbow) travels from left to right.
    #[default]
    Sweep,
    /// The whole bar glows brighter and dimmer, like breathing; the rainbow
    /// takes the next color at each breath.
    Aura,
    /// It does not move. Also what an animation added by a newer version
    /// reads as (serde needs this fallback last).
    #[serde(other)]
    Still,
}

/// How fast the glow moves.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MenuBarAccentSpeed {
    Slow,
    Fast,
    /// Also what a speed added by a newer version reads as (serde needs this
    /// fallback last).
    #[default]
    #[serde(other)]
    Normal,
}

impl MenuBarAccentSpeed {
    /// Seconds for one sweep across the whole bar.
    #[must_use]
    pub const fn sweep_seconds(self) -> f32 {
        match self {
            Self::Slow => 18.0,
            Self::Normal => 10.0,
            Self::Fast => 5.0,
        }
    }

    /// Seconds for one breath, from dim to bright and back.
    #[must_use]
    pub const fn breath_seconds(self) -> f32 {
        match self {
            Self::Slow => 8.0,
            Self::Normal => 5.0,
            Self::Fast => 3.0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_values_read_as_the_fallbacks() -> Result<(), serde_json::Error> {
        let color: MenuBarAccentColor = serde_json::from_str(r#""ultraviolet""#)?;
        assert_eq!(color, MenuBarAccentColor::Rainbow);
        let animation: MenuBarAccentAnimation = serde_json::from_str(r#""spin""#)?;
        assert_eq!(animation, MenuBarAccentAnimation::Still);
        let speed: MenuBarAccentSpeed = serde_json::from_str(r#""ludicrous""#)?;
        assert_eq!(speed, MenuBarAccentSpeed::Normal);
        Ok(())
    }

    #[test]
    fn values_are_saved_in_lowercase() -> Result<(), serde_json::Error> {
        assert_eq!(
            serde_json::to_string(&MenuBarAccentColor::Teal)?,
            r#""teal""#
        );
        assert_eq!(
            serde_json::to_string(&MenuBarAccentAnimation::Aura)?,
            r#""aura""#
        );
        assert_eq!(
            serde_json::to_string(&MenuBarAccentSpeed::Fast)?,
            r#""fast""#
        );
        Ok(())
    }

    #[test]
    fn every_solid_color_has_its_own_rgb_and_the_rainbow_none() {
        let mut seen = Vec::new();
        for color in MenuBarAccentColor::SOLID {
            let rgb = color.rgb();
            assert!(rgb.is_some() && !seen.contains(&rgb), "{color:?}");
            seen.push(rgb);
        }
        assert_eq!(MenuBarAccentColor::Rainbow.rgb(), None);
    }

    #[test]
    fn faster_speeds_take_less_time() {
        let speeds = [
            MenuBarAccentSpeed::Slow,
            MenuBarAccentSpeed::Normal,
            MenuBarAccentSpeed::Fast,
        ];
        for pair in speeds.windows(2) {
            assert!(pair[0].sweep_seconds() > pair[1].sweep_seconds());
            assert!(pair[0].breath_seconds() > pair[1].breath_seconds());
        }
    }
}
