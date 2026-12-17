//! Desktop companions: anime characters (VRM 3D models) and Kuro, a 2D black
//! cat, who live on the desktop, sit on windows and play with the pointer.
//! They run in their own process, `muelle-mate.exe`, which the Dock starts
//! while `Config::companions` is on.

use serde::{Deserialize, Serialize};

/// A companion's height as a percentage of its screen's working height.
pub const COMPANION_SIZE_RANGE: (u8, u8) = (15, 60);
pub const COMPANION_SIZE_DEFAULT: u8 = 36;
/// Minutes without keyboard or mouse input before companions nap; 0 never.
pub const COMPANION_NAP_RANGE: (u8, u8) = (0, 60);
pub const COMPANION_NAP_DEFAULT: u8 = 5;
/// How solid a see-through companion is, in percent: never invisible, and
/// never quite solid, or see-through would show nothing.
pub const COMPANION_OPACITY_RANGE: (u8, u8) = (20, 90);
pub const COMPANION_OPACITY_DEFAULT: u8 = 60;
/// How lively companions are, in percent: 0 lazy … 100 wild.
pub const COMPANION_ACTIVITY_RANGE: (u8, u8) = (0, 100);
pub const COMPANION_ACTIVITY_DEFAULT: u8 = 50;
/// How often they wander to another monitor, in percent: 0 stays put … 100
/// roams.
pub const COMPANION_TRAVEL_RANGE: (u8, u8) = (0, 100);
pub const COMPANION_TRAVEL_DEFAULT: u8 = 30;
/// How often they talk to the user while `companion_talk` is on, in percent:
/// 0 now and then … 100 chatty.
pub const COMPANION_CHATTINESS_RANGE: (u8, u8) = (0, 100);
pub const COMPANION_CHATTINESS_DEFAULT: u8 = 35;
/// How often they play together while `companion_social` is on, in percent:
/// 0 once in a while … 100 all the time.
pub const COMPANION_PLAY_AMOUNT_RANGE: (u8, u8) = (0, 100);
pub const COMPANION_PLAY_AMOUNT_DEFAULT: u8 = 50;
/// How many companions can be out at once.
pub const COMPANIONS_AT_ONCE: usize = 4;
/// How many alarms can be kept.
pub const COMPANION_ALARMS_MAX: usize = 20;
/// The longest alarm label, in characters.
pub const COMPANION_LABEL_MAX: usize = 40;

/// The characters that ship with Muelle. `kuro` is drawn in code; the others
/// are VRM files installed in the `companions` folder beside the programs.
pub const BUILT_IN_COMPANIONS: [&str; 4] = ["cutegirl", "chloe", "plu", "kuro"];
/// Built-in characters that left, each with the one who took her place:
/// Donny (0.1.57 and 0.1.58) gave hers to Chloe in 0.1.59.
pub const RETIRED_COMPANIONS: [(&str, &str); 1] = [("donny", "chloe")];
/// The one out when companions are first turned on.
pub const DEFAULT_COMPANION: &str = "cutegirl";
/// The start of the id of a character the user added (`user-` and its file
/// name, kept in `%APPDATA%\Muelle\companions`).
pub const USER_COMPANION_PREFIX: &str = "user-";

/// Whether `id` names a character: a built-in one, or `user-` followed by 1
/// to 48 lowercase letters, digits and single hyphens (the user file's stem).
#[must_use]
pub fn companion_id(id: &str) -> bool {
    if BUILT_IN_COMPANIONS.contains(&id) {
        return true;
    }
    let Some(stem) = id.strip_prefix(USER_COMPANION_PREFIX) else {
        return false;
    };
    (1..=48).contains(&stem.len())
        && stem
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !stem.starts_with('-')
        && !stem.ends_with('-')
        && !stem.contains("--")
}

/// The built-in character who took the place of a retired one, so a choice
/// saved by an older version keeps someone out.
#[must_use]
pub fn companion_successor(id: &str) -> Option<&'static str> {
    RETIRED_COMPANIONS
        .iter()
        .find(|(retired, _)| *retired == id)
        .map(|(_, successor)| *successor)
}

/// The id a user's file gets, from its name: lowercase letters and digits,
/// with anything else between them turned into single hyphens. `None` when
/// nothing usable is left.
#[must_use]
pub fn user_companion_id(file_stem: &str) -> Option<String> {
    let mut stem = String::new();
    for c in file_stem.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            stem.push(c);
        } else if !stem.is_empty() && !stem.ends_with('-') {
            stem.push('-');
        }
    }
    let mut stem = stem.trim_end_matches('-').to_owned();
    stem.truncate(48);
    let stem = stem.trim_end_matches('-');
    let id = format!("{USER_COMPANION_PREFIX}{stem}");
    companion_id(&id).then_some(id)
}

/// An alarm a companion announces: she wakes, comes out, waves and shows the
/// label in a speech bubble.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionAlarm {
    /// The local time, `HH:MM` on a 24-hour clock.
    pub time: String,
    pub label: String,
    /// The days it goes off: bit 0 is Monday … bit 6 Sunday.
    pub days: u8,
    pub enabled: bool,
}

impl CompanionAlarm {
    pub const EVERY_DAY: u8 = 0x7F;

    /// Minutes after midnight, if `time` is a valid `HH:MM`.
    #[must_use]
    pub fn minutes(&self) -> Option<u16> {
        let (h, m) = self.time.split_once(':')?;
        if h.len() != 2 || m.len() != 2 {
            return None;
        }
        let h: u16 = h.parse().ok()?;
        let m: u16 = m.parse().ok()?;
        (h < 24 && m < 60).then_some(h * 60 + m)
    }

    /// Whether it goes off on a weekday, 0 being Monday.
    #[must_use]
    pub fn on_weekday(&self, monday_based: u8) -> bool {
        monday_based < 7 && self.days & (1 << monday_based) != 0
    }

    #[must_use]
    pub fn valid(&self) -> bool {
        self.minutes().is_some() && self.days & Self::EVERY_DAY != 0
    }
}

/// An alarm label cut down to what a bubble shows: one line, no control
/// characters, at most `COMPANION_LABEL_MAX` characters.
#[must_use]
pub fn companion_label(text: &str) -> String {
    let one_line: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    one_line
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(COMPANION_LABEL_MAX)
        .collect()
}

/// The characters out, valid and each once, at most `COMPANIONS_AT_ONCE`. A
/// retired character is replaced by her successor.
#[must_use]
pub fn companion_characters(ids: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(COMPANIONS_AT_ONCE);
    for id in ids {
        let id = companion_successor(&id).map_or(id, str::to_owned);
        if companion_id(&id) && !out.contains(&id) && out.len() < COMPANIONS_AT_ONCE {
            out.push(id);
        }
    }
    out
}

/// Valid alarms with clean labels, at most `COMPANION_ALARMS_MAX`.
#[must_use]
pub fn companion_alarms(alarms: Vec<CompanionAlarm>) -> Vec<CompanionAlarm> {
    alarms
        .into_iter()
        .filter(CompanionAlarm::valid)
        .map(|mut alarm| {
            alarm.label = companion_label(&alarm.label);
            alarm.days &= CompanionAlarm::EVERY_DAY;
            alarm
        })
        .take(COMPANION_ALARMS_MAX)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Config;

    fn alarm(time: &str, days: u8) -> CompanionAlarm {
        CompanionAlarm {
            time: time.to_owned(),
            label: "Stand up".to_owned(),
            days,
            enabled: true,
        }
    }

    #[test]
    fn companion_id_should_accept_built_in_and_user_ids_only() {
        for id in BUILT_IN_COMPANIONS {
            assert!(companion_id(id));
        }
        assert!(companion_id("user-my-model-2"));
        for bad in [
            "",
            "user-",
            "user--x",
            "user-x-",
            "user-X",
            "user-a b",
            "user-../x",
            "miku",
            "user-ñ",
        ] {
            assert!(!companion_id(bad), "{bad:?}");
        }
        assert!(!companion_id(&format!("user-{}", "a".repeat(49))));
    }

    #[test]
    fn user_companion_id_should_make_a_safe_id_from_a_file_name() {
        assert_eq!(
            user_companion_id("My Model (v2)").as_deref(),
            Some("user-my-model-v2")
        );
        assert_eq!(
            user_companion_id("..\\..\\evil").as_deref(),
            Some("user-evil")
        );
        assert_eq!(user_companion_id("初音"), None);
        assert_eq!(user_companion_id("---"), None);
        let long = user_companion_id(&"ab-".repeat(40)).unwrap_or_default();
        assert!(companion_id(&long), "{long}");
    }

    #[test]
    fn alarm_should_read_its_time_and_days() {
        assert_eq!(alarm("07:30", 1).minutes(), Some(450));
        assert_eq!(alarm("23:59", 1).minutes(), Some(1439));
        for bad in ["24:00", "7:30", "07:60", "ab:cd", "0730", ""] {
            assert_eq!(alarm(bad, 1).minutes(), None, "{bad}");
        }
        let weekdays = alarm("09:00", 0b001_1111);
        assert!(weekdays.on_weekday(0) && weekdays.on_weekday(4));
        assert!(!weekdays.on_weekday(5) && !weekdays.on_weekday(6) && !weekdays.on_weekday(7));
        assert!(!alarm("09:00", 0).valid());
        assert!(!alarm("09:00", 0x80).valid());
    }

    #[test]
    fn companion_label_should_keep_one_short_line() {
        assert_eq!(companion_label("  Take\na   break\t "), "Take a break");
        assert_eq!(
            companion_label(&"x".repeat(80)).chars().count(),
            COMPANION_LABEL_MAX
        );
    }

    #[test]
    fn companion_lists_should_drop_bad_and_extra_entries() {
        let ids = ["kuro", "kuro", "nope", "chloe", "plu", "cutegirl", "user-a"]
            .map(str::to_owned)
            .to_vec();
        assert_eq!(
            companion_characters(ids),
            ["kuro", "chloe", "plu", "cutegirl"]
        );
        let mut many = vec![alarm("25:00", 1)];
        many.extend((0..30).map(|_| alarm("08:00", 0xFF)));
        let kept = companion_alarms(many);
        assert_eq!(kept.len(), COMPANION_ALARMS_MAX);
        assert!(kept.iter().all(|a| a.days == CompanionAlarm::EVERY_DAY));
    }

    #[test]
    fn companion_settings_should_start_solid_lively_and_out() -> Result<(), serde_json::Error> {
        let config = Config::default();
        assert!(!config.companion_see_through);
        assert_eq!(config.companion_opacity, 60);
        assert_eq!(config.companion_activity, 50);
        assert_eq!(config.companion_travel, 30);
        assert!(!config.companion_tuck_for_maximized);
        // A file from before these settings gets the same.
        let older: Config = serde_json::from_str(r#"{"companions":true}"#)?;
        assert_eq!(
            (
                older.companion_see_through,
                older.companion_opacity,
                older.companion_activity,
                older.companion_travel,
                older.companion_tuck_for_maximized,
            ),
            (false, 60, 50, 30, false)
        );
        Ok(())
    }

    #[test]
    fn companion_percentages_should_stay_in_range() {
        for (saved, opacity, lively) in [
            (0, COMPANION_OPACITY_RANGE.0, 0),
            (19, COMPANION_OPACITY_RANGE.0, 19),
            (20, 20, 20),
            (55, 55, 55),
            (90, 90, 90),
            (91, COMPANION_OPACITY_RANGE.1, 91),
            (100, COMPANION_OPACITY_RANGE.1, 100),
            (101, COMPANION_OPACITY_RANGE.1, 100),
            (255, COMPANION_OPACITY_RANGE.1, 100),
        ] {
            let config = Config {
                companion_opacity: saved,
                companion_activity: saved,
                companion_travel: saved,
                ..Config::default()
            }
            .sanitized();
            assert_eq!(config.companion_opacity, opacity, "{saved}");
            assert_eq!(config.companion_activity, lively, "{saved}");
            assert_eq!(config.companion_travel, lively, "{saved}");
        }
    }

    #[test]
    fn an_old_tuck_choice_should_be_ignored_so_companions_stay_out()
    -> Result<(), Box<dyn std::error::Error>> {
        let folder =
            std::env::temp_dir().join(format!("muelle-test-{}-old-tuck", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder)?;
        let path = folder.join("config.json");
        std::fs::write(
            &path,
            r#"{"companions":true,"companionTuckWhenMaximized":true,"companionHop":false}"#,
        )?;
        let config = crate::load(&path)?.ok_or("the file was written")?;
        assert!(!config.companion_tuck_for_maximized);
        assert!(
            config.companions && !config.companion_hop,
            "the rest is kept"
        );
        // Saving drops the old key for good.
        crate::save(&path, &config)?;
        let text = std::fs::read_to_string(&path)?;
        assert!(!text.contains("companionTuckWhenMaximized"), "{text}");
        let _ = std::fs::remove_dir_all(&folder);
        Ok(())
    }

    #[test]
    fn companion_settings_should_round_trip() -> Result<(), serde_json::Error> {
        let config = Config {
            companion_tuck_for_maximized: true,
            companion_see_through: true,
            companion_opacity: 35,
            companion_activity: 90,
            companion_travel: 0,
            ..Config::default()
        };
        let json = serde_json::to_value(&config)?;
        assert_eq!(json["companionTuckForMaximized"], true);
        assert_eq!(json["companionSeeThrough"], true);
        assert_eq!(json["companionOpacity"], 35);
        assert_eq!(json["companionActivity"], 90);
        assert_eq!(json["companionTravel"], 0);
        assert!(json.get("companionTuckWhenMaximized").is_none());
        let back: Config = serde_json::from_value(json)?;
        assert_eq!(back.sanitized(), config);
        Ok(())
    }

    #[test]
    fn talk_and_play_should_start_on_with_a_little_chatter() -> Result<(), serde_json::Error> {
        let config = Config::default();
        assert!(config.companion_talk);
        assert_eq!(config.companion_chattiness, COMPANION_CHATTINESS_DEFAULT);
        assert_eq!(COMPANION_CHATTINESS_DEFAULT, 35);
        assert!(config.companion_app_aware);
        assert!(config.companion_social);
        assert_eq!(config.companion_play_amount, COMPANION_PLAY_AMOUNT_DEFAULT);
        assert_eq!(COMPANION_PLAY_AMOUNT_DEFAULT, 50);
        assert!(config.companion_avoid_typing);
        // A file from 0.1.59, before these settings, gets the same and keeps
        // what it had.
        let older: Config = serde_json::from_str(
            r#"{"companions":true,"companionHop":false,"companionActivity":80,"companionSeeThrough":true}"#,
        )?;
        let older = older.sanitized();
        assert_eq!(
            (
                older.companion_talk,
                older.companion_chattiness,
                older.companion_app_aware,
                older.companion_social,
                older.companion_play_amount,
                older.companion_avoid_typing,
            ),
            (true, 35, true, true, 50, true)
        );
        assert!(older.companions && !older.companion_hop && older.companion_see_through);
        assert_eq!(older.companion_activity, 80);
        // And one from 0.1.60, before the play amount.
        let last: Config = serde_json::from_str(
            r#"{"companions":true,"companionSocial":false,"companionChattiness":90}"#,
        )?;
        let last = last.sanitized();
        assert_eq!(last.companion_play_amount, COMPANION_PLAY_AMOUNT_DEFAULT);
        assert!(!last.companion_social);
        assert_eq!(last.companion_chattiness, 90);
        Ok(())
    }

    #[test]
    fn talk_and_play_should_round_trip_in_camel_case() -> Result<(), serde_json::Error> {
        let config = Config {
            companion_talk: false,
            companion_chattiness: 90,
            companion_app_aware: false,
            companion_social: false,
            companion_play_amount: 85,
            companion_avoid_typing: false,
            ..Config::default()
        };
        let json = serde_json::to_value(&config)?;
        assert_eq!(json["companionTalk"], false);
        assert_eq!(json["companionChattiness"], 90);
        assert_eq!(json["companionAppAware"], false);
        assert_eq!(json["companionSocial"], false);
        assert_eq!(json["companionPlayAmount"], 85);
        assert_eq!(json["companionAvoidTyping"], false);
        for snake in [
            "companion_talk",
            "companion_chattiness",
            "companion_app_aware",
            "companion_social",
            "companion_play_amount",
            "companion_avoid_typing",
        ] {
            assert!(json.get(snake).is_none(), "{snake}");
        }
        let back: Config = serde_json::from_value(json)?;
        assert_eq!(back.sanitized(), config);
        Ok(())
    }

    #[test]
    fn chattiness_and_play_amount_should_stay_in_range() {
        for (saved, kept) in [
            (0, 0),
            (1, 1),
            (35, 35),
            (99, 99),
            (100, 100),
            (101, 100),
            (255, 100),
        ] {
            let config = Config {
                companion_chattiness: saved,
                companion_play_amount: saved,
                ..Config::default()
            }
            .sanitized();
            assert_eq!(config.companion_chattiness, kept, "{saved}");
            assert_eq!(config.companion_play_amount, kept, "{saved}");
        }
        assert_eq!(COMPANION_CHATTINESS_RANGE, (0, 100));
        assert_eq!(COMPANION_PLAY_AMOUNT_RANGE, (0, 100));
    }

    #[test]
    fn talk_and_play_choices_from_settings_should_be_saved_within_range()
    -> Result<(), Box<dyn std::error::Error>> {
        let folder =
            std::env::temp_dir().join(format!("muelle-test-{}-talk-play", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder)?;
        let path = folder.join("config.json");
        std::fs::write(&path, r#"{"companions":true,"companionHop":false}"#)?;
        // As Settings sends them: one patch per change, in camelCase.
        let patch = serde_json::json!({
            "companionTalk": false,
            "companionChattiness": 150,
            "companionAppAware": false,
            "companionSocial": false,
            "companionPlayAmount": 200,
            "companionAvoidTyping": false,
        });
        let saved =
            crate::update_preferences(&path, patch.as_object().cloned().unwrap_or_default())?;
        assert!(!saved.companion_talk && !saved.companion_app_aware);
        assert!(!saved.companion_social && !saved.companion_avoid_typing);
        assert_eq!(saved.companion_chattiness, COMPANION_CHATTINESS_RANGE.1);
        assert_eq!(saved.companion_play_amount, COMPANION_PLAY_AMOUNT_RANGE.1);
        assert!(saved.companions && !saved.companion_hop, "the rest is kept");
        let again = crate::load(&path)?.ok_or("the file was written")?;
        assert_eq!(again, saved);
        let text = std::fs::read_to_string(&path)?;
        assert!(text.contains(r#""companionChattiness": 100"#), "{text}");
        assert!(text.contains(r#""companionPlayAmount": 100"#), "{text}");
        let _ = std::fs::remove_dir_all(&folder);
        Ok(())
    }

    #[test]
    fn nobody_out_should_stay_nobody_out() -> Result<(), Box<dyn std::error::Error>> {
        // Settings may put the last character away (0.1.61): the empty list is
        // kept, and does not fall back to the default character.
        assert!(companion_characters(Vec::new()).is_empty());
        let none: Config = serde_json::from_str(r#"{"companions":true,"companionCharacters":[]}"#)?;
        let none = none.sanitized();
        assert!(none.companions && none.companion_characters.is_empty());
        // A list with nothing valid left is empty too.
        let bad: Config = serde_json::from_str(r#"{"companionCharacters":["nope","user-"]}"#)?;
        assert!(bad.sanitized().companion_characters.is_empty());
        // A file without the key still starts with the default character.
        let fresh: Config = serde_json::from_str(r#"{"companions":true}"#)?;
        assert_eq!(fresh.sanitized().companion_characters, [DEFAULT_COMPANION]);

        let folder =
            std::env::temp_dir().join(format!("muelle-test-{}-nobody-out", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder)?;
        let path = folder.join("config.json");
        std::fs::write(
            &path,
            r#"{"companions":true,"companionCharacters":["kuro"]}"#,
        )?;
        let patch = serde_json::json!({ "companionCharacters": [] });
        let saved =
            crate::update_preferences(&path, patch.as_object().cloned().unwrap_or_default())?;
        assert!(saved.companions && saved.companion_characters.is_empty());
        let again = crate::load(&path)?.ok_or("the file was written")?;
        assert!(again.companion_characters.is_empty());
        let _ = std::fs::remove_dir_all(&folder);
        Ok(())
    }

    #[test]
    fn donny_should_pass_her_place_to_chloe() -> Result<(), serde_json::Error> {
        assert!(!companion_id("donny"));
        assert_eq!(companion_successor("donny"), Some("chloe"));
        assert_eq!(companion_successor("chloe"), None);
        let list =
            |ids: &[&str]| companion_characters(ids.iter().map(|&id| id.to_owned()).collect());
        assert_eq!(list(&["donny"]), ["chloe"]);
        assert_eq!(list(&["plu", "donny", "kuro"]), ["plu", "chloe", "kuro"]);
        // Once, where she first appears, and within the limit.
        assert_eq!(list(&["chloe", "plu", "donny"]), ["chloe", "plu"]);
        assert_eq!(
            list(&["cutegirl", "plu", "kuro", "user-a", "donny"]),
            ["cutegirl", "plu", "kuro", "user-a"]
        );
        let saved: Config =
            serde_json::from_str(r#"{"companions":true,"companionCharacters":["donny","kuro"]}"#)?;
        assert_eq!(saved.sanitized().companion_characters, ["chloe", "kuro"]);
        Ok(())
    }
}
