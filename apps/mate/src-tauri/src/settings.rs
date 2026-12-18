//! The companions' settings as each window gets them (`CompanionSettings`
//! in `apps/mate/src/desktop.ts`), from the configuration: each character
//! her own (0.1.63), with what she chose for herself over the globals.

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

/// The settings for character `id`'s window: her own size, see-through,
/// opacity, activity, travel, hop, play with the pointer, nap, talk,
/// chattiness, play with the others and play amount where she has them
/// (`Config::companion_settings_for`), else the globals; the rest is the
/// same for everyone.
pub fn settings_of(config: &Config, id: &str) -> CompanionSettings {
    let her = config.companion_settings_for(id);
    CompanionSettings {
        size: share(her.size),
        hop: her.hop,
        play: her.play,
        nap_minutes: her.nap_minutes,
        tuck_when_maximized: config.companion_tuck_for_maximized,
        frame_rate: frame_rate(config),
        see_through: her.see_through,
        opacity: share(her.opacity),
        activity: share(her.activity),
        travel: share(her.travel),
        talk: her.talk,
        chattiness: share(her.chattiness),
        app_aware: config.companion_app_aware,
        social: her.social,
        play_amount: share(her.play_amount),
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
        let json = serde_json::to_value(settings_of(&Config::default(), "cutegirl")).unwrap();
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
        let json = serde_json::to_value(settings_of(&config, "cutegirl")).unwrap();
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
            serde_json::to_value(settings_of(&solid, "cutegirl")).unwrap()["opacity"],
            0.9
        );
    }

    #[test]
    fn an_old_tuck_choice_does_not_tuck_them_away() {
        let config: Config =
            serde_json::from_str(r#"{"companionTuckWhenMaximized":true}"#).unwrap();
        let json = serde_json::to_value(settings_of(&config.sanitized(), "cutegirl")).unwrap();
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
        let json = serde_json::to_value(settings_of(&config, "cutegirl"))?;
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
        let before = settings_of(&config, "cutegirl");
        config
            .companion_personalities
            .insert("chloe".to_owned(), "flirty".to_owned());
        let after = settings_of(&config, "cutegirl");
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
            serde_json::to_value(settings_of(&none, "cutegirl"))?["personalities"],
            serde_json::json!({})
        );
        Ok(())
    }

    #[test]
    fn each_window_gets_her_own_settings_over_the_globals() -> Result<(), serde_json::Error> {
        let config: Config = serde_json::from_str(
            r#"{
                "companions": true,
                "companionCharacters": ["cutegirl", "chloe", "plu", "kuro"],
                "companionSize": 40, "companionSmooth": true, "companionAppAware": false,
                "companionTuckForMaximized": true, "companionAvoidTyping": false,
                "companionCharacterSettings": {
                    "kuro": { "play": false, "size": 20 },
                    "plu": { "size": 60, "seeThrough": true, "opacity": 30,
                             "activity": 100, "travel": 0, "hop": false,
                             "napMinutes": 0, "talk": false, "chattiness": 100,
                             "social": false, "playAmount": 10 }
                }
            }"#,
        )?;
        let config = config.sanitized();
        let window = |id: &str| serde_json::to_value(settings_of(&config, id));
        let plu = window("plu")?;
        for (key, value) in [
            ("size", serde_json::json!(0.6)),
            ("seeThrough", serde_json::json!(true)),
            ("opacity", serde_json::json!(0.3)),
            ("activity", serde_json::json!(1.0)),
            ("travel", serde_json::json!(0.0)),
            ("hop", serde_json::json!(false)),
            ("play", serde_json::json!(true)),
            ("napMinutes", serde_json::json!(0)),
            ("talk", serde_json::json!(false)),
            ("chattiness", serde_json::json!(1.0)),
            ("social", serde_json::json!(false)),
            ("playAmount", serde_json::json!(0.1)),
        ] {
            assert_eq!(plu[key], value, "{key}");
        }
        let kuro = window("kuro")?;
        assert_eq!(kuro["play"], false);
        assert_eq!(kuro["size"], 0.2);
        assert_eq!(kuro["social"], true, "the global");
        // Who has nothing of her own gets the globals.
        let chloe = window("chloe")?;
        assert_eq!(chloe["size"], 0.4);
        assert_eq!(chloe["play"], true);
        assert_eq!(chloe["social"], true);
        assert_eq!(chloe, window("cutegirl")?);
        // What is not per character is the same for everyone.
        for json in [&plu, &kuro, &chloe] {
            assert_eq!(json["frameRate"], 60);
            assert_eq!(json["appAware"], false);
            assert_eq!(json["tuckWhenMaximized"], true);
            assert_eq!(json["avoidTyping"], false);
            assert_eq!(json["personalities"], plu["personalities"]);
        }
        Ok(())
    }

    #[test]
    fn a_menu_toggle_changes_only_her_window() {
        let mut config = Config {
            companion_characters: vec!["cutegirl".to_owned(), "chloe".to_owned()],
            ..Config::default()
        };
        let before = (
            settings_of(&config, "cutegirl"),
            settings_of(&config, "chloe"),
        );
        config
            .companion_character_settings
            .entry("chloe".to_owned())
            .or_default()
            .play = Some(false);
        let after = (
            settings_of(&config, "cutegirl"),
            settings_of(&config, "chloe"),
        );
        assert_eq!(before.0, after.0);
        assert_ne!(before.1, after.1);
        assert!(!after.1.play && after.0.play);
    }
}
