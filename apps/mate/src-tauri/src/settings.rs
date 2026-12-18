//! The companions' settings as each window gets them (`CompanionSettings`
//! in `apps/mate/src/desktop.ts`), from the configuration.

use std::collections::BTreeMap;

use muelle_config::{Config, companion_has_personality};
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionSettings {
    size: f64,
    hop: bool,
    play: bool,
    nap_minutes: u8,
    tuck_when_maximized: bool,
    frame_rate: u32,
    see_through: bool,
    /// 0.2 … 0.9: how solid they are while `see_through` is on.
    opacity: f64,
    /// 0 lazy … 1 wild.
    activity: f64,
    /// 0 stays put … 1 roams every monitor.
    travel: f64,
    talk: bool,
    /// 0 now and then … 1 chatty.
    chattiness: f64,
    app_aware: bool,
    social: bool,
    /// 0 once in a while … 1 all the time.
    play_amount: f64,
    avoid_typing: bool,
    /// Each character out's personality by id (0.1.62), defaults applied;
    /// none for the cat (`personalityOf` in `apps/mate/src/personality.ts`).
    personalities: BTreeMap<String, String>,
}

pub fn frame_rate(config: &Config) -> u32 {
    if config.companion_smooth { 60 } else { 30 }
}

/// A percentage as a share, 0 … 1.
fn share(percent: u8) -> f64 {
    f64::from(percent.min(100)) / 100.0
}

pub fn settings_of(config: &Config) -> CompanionSettings {
    CompanionSettings {
        size: share(config.companion_size),
        hop: config.companion_hop,
        play: config.companion_play,
        nap_minutes: config.companion_nap_minutes,
        tuck_when_maximized: config.companion_tuck_for_maximized,
        frame_rate: frame_rate(config),
        see_through: config.companion_see_through,
        opacity: share(config.companion_opacity),
        activity: share(config.companion_activity),
        travel: share(config.companion_travel),
        talk: config.companion_talk,
        chattiness: share(config.companion_chattiness),
        app_aware: config.companion_app_aware,
        social: config.companion_social,
        play_amount: share(config.companion_play_amount),
        avoid_typing: config.companion_avoid_typing,
        personalities: personalities_of(config),
    }
}

/// The personality of every character out but the cat: the one chosen in
/// Settings, else her own.
fn personalities_of(config: &Config) -> BTreeMap<String, String> {
    config
        .companion_characters
        .iter()
        .filter(|id| companion_has_personality(id))
        .map(|id| (id.clone(), config.companion_personality(id).to_owned()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_configuration_sends_the_front_end_defaults() {
        let json = serde_json::to_value(settings_of(&Config::default())).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "size": 0.36,
                "hop": true,
                "play": true,
                "napMinutes": 5,
                "tuckWhenMaximized": false,
                "frameRate": 30,
                "seeThrough": false,
                "opacity": 0.6,
                "activity": 0.5,
                "travel": 0.3,
                "talk": true,
                "chattiness": 0.35,
                "appAware": true,
                "social": true,
                "playAmount": 0.5,
                "avoidTyping": true,
                "personalities": { "cutegirl": "spunky" },
            })
        );
    }

    #[test]
    fn chosen_settings_reach_the_windows_as_shares() {
        let config = Config {
            companion_smooth: true,
            companion_tuck_for_maximized: true,
            companion_see_through: true,
            companion_opacity: 20,
            companion_activity: 100,
            companion_travel: 0,
            ..Config::default()
        };
        let json = serde_json::to_value(settings_of(&config)).unwrap();
        assert_eq!(json["frameRate"], 60);
        assert_eq!(json["tuckWhenMaximized"], true);
        assert_eq!(json["seeThrough"], true);
        assert_eq!(json["opacity"], 0.2);
        assert_eq!(json["activity"], 1.0);
        assert_eq!(json["travel"], 0.0);
        let solid = Config {
            companion_opacity: 90,
            ..Config::default()
        };
        assert_eq!(
            serde_json::to_value(settings_of(&solid)).unwrap()["opacity"],
            0.9
        );
    }

    #[test]
    fn an_old_tuck_choice_does_not_tuck_them_away() {
        let config: Config =
            serde_json::from_str(r#"{"companionTuckWhenMaximized":true}"#).unwrap();
        let json = serde_json::to_value(settings_of(&config.sanitized())).unwrap();
        assert_eq!(json["tuckWhenMaximized"], false);
    }

    #[test]
    fn each_woman_out_gets_her_personality_and_the_cat_none() -> Result<(), serde_json::Error> {
        let mut config: Config = serde_json::from_str(
            r#"{
                "companions": true,
                "companionCharacters": ["kuro", "plu", "user-my-model", "chloe"],
                "companionPersonalities": {
                    "plu": "yandere",
                    "kuro": "tough",
                    "cutegirl": "shy",
                    "user-my-model": "Annoying"
                }
            }"#,
        )?;
        config = config.sanitized();
        let json = serde_json::to_value(settings_of(&config))?;
        // Lizzy is not out; Chloe has her own; the cat has none.
        assert_eq!(
            json["personalities"],
            serde_json::json!({
                "plu": "yandere",
                "user-my-model": "annoying",
                "chloe": "tsundere",
            })
        );
        // Another choice makes other settings, which `reload` sends to every
        // window out without restarting it.
        let before = settings_of(&config);
        config
            .companion_personalities
            .insert("chloe".to_owned(), "flirty".to_owned());
        let after = settings_of(&config);
        assert_ne!(before, after);
        assert_eq!(
            serde_json::to_value(after)?["personalities"]["chloe"],
            "flirty"
        );
        // Nobody out: nobody to tell.
        let none = Config {
            companion_characters: Vec::new(),
            ..config
        };
        assert_eq!(
            serde_json::to_value(settings_of(&none))?["personalities"],
            serde_json::json!({})
        );
        Ok(())
    }
}
