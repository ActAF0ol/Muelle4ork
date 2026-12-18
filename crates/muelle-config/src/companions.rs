//! Desktop companions: anime characters (VRM 3D models) and Kuro, a 2D black
//! cat, who live on the desktop, sit on windows and play with the pointer.
//! They run in their own process, `muelle-mate.exe`, which the Dock starts
//! while `Config::companions` is on.

use std::collections::BTreeMap;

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
/// Kuro, the cat: always a sweet, playful, ordinary cat, with no personality
/// to choose.
pub const COMPANION_CAT: &str = "kuro";

/// The personalities a woman companion can have (0.1.62), chosen for each in
/// Settings → Companions, in the order Settings lists them: the same list as
/// `PERSONALITIES` in `apps/mate/src/personality.ts`.
pub const COMPANION_PERSONALITIES: [&str; 8] = [
    "sweet", "spunky", "flirty", "tough", "tsundere", "yandere", "shy", "annoying",
];
/// The personality of anyone without a choice saved, and of every character
/// the user adds.
pub const COMPANION_DEFAULT_PERSONALITY: &str = "sweet";
/// How many personality choices are kept (the built-in women and the user's
/// characters, out or not).
pub const COMPANION_PERSONALITIES_MAX: usize = 64;
/// How many characters' own settings are kept (the built-in characters and
/// the user's, out or not).
pub const COMPANION_CHARACTER_SETTINGS_MAX: usize = 32;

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

/// Whether the character `id` names has a personality to choose: every one
/// but the cat.
#[must_use]
pub fn companion_has_personality(id: &str) -> bool {
    id != COMPANION_CAT && companion_id(id)
}

/// The personality `value` names, if it is one (`COMPANION_PERSONALITIES`),
/// whatever its case and the spaces around it.
#[must_use]
pub fn parse_companion_personality(value: &str) -> Option<&'static str> {
    let value = value.trim();
    COMPANION_PERSONALITIES
        .into_iter()
        .find(|personality| personality.eq_ignore_ascii_case(value))
}

/// A character's own personality until the user picks another, for a good
/// mix out of the box (the same table as `BUILT_IN_PERSONALITY` in
/// `apps/mate/src/personality.ts`): Lizzy (`cutegirl`) is spunky, Chloe a
/// tsundere and Ashley (`plu`) sweet, like everyone else, the user's
/// characters included. The cat gets sweet too, and ignores it.
#[must_use]
pub fn companion_default_personality(id: &str) -> &'static str {
    match id {
        "cutegirl" => "spunky",
        "chloe" => "tsundere",
        "plu" => "sweet",
        _ => COMPANION_DEFAULT_PERSONALITY,
    }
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

/// Reads `companionPersonalities` without failing the whole file: from a
/// map, the entries whose value is text (the rest are dropped); anything but
/// a map (`null`, text, a list, a number) reads as no choices.
pub(crate) fn lenient_personalities<'de, D>(
    deserializer: D,
) -> Result<BTreeMap<String, String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let serde_json::Value::Object(saved) = serde_json::Value::deserialize(deserializer)? else {
        return Ok(BTreeMap::new());
    };
    Ok(saved
        .into_iter()
        .filter_map(|(id, personality)| match personality {
            serde_json::Value::String(personality) => Some((id, personality)),
            _ => None,
        })
        .collect())
}

/// The personality choices worth keeping: for characters who have one to
/// choose (`companion_has_personality`), each a known personality spelled as
/// in `COMPANION_PERSONALITIES`, at most `COMPANION_PERSONALITIES_MAX`. The
/// ids come in order, so the built-in women are kept before the user's.
#[must_use]
pub fn companion_personalities(saved: BTreeMap<String, String>) -> BTreeMap<String, String> {
    saved
        .into_iter()
        .filter(|(id, _)| companion_has_personality(id))
        .filter_map(|(id, personality)| {
            Some((id, parse_companion_personality(&personality)?.to_owned()))
        })
        .take(COMPANION_PERSONALITIES_MAX)
        .collect()
}

/// One character's own settings (0.1.63), chosen for her in Settings →
/// Companions or from her menu ("Play with the pointer"). Each field set
/// overrides, for her alone, the global setting it names, with the same type
/// and range; one unset follows the global, so the globals stay everyone's
/// defaults. Only the fields set are saved. Read leniently: a field of the
/// wrong type is dropped and a number out of range is brought into it, so a
/// hand-edited value never breaks the rest of the file.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionCharacterSettings {
    /// `companion_size` (`COMPANION_SIZE_RANGE`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u8>,
    /// `companion_see_through`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub see_through: Option<bool>,
    /// `companion_opacity` (`COMPANION_OPACITY_RANGE`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opacity: Option<u8>,
    /// `companion_activity` (`COMPANION_ACTIVITY_RANGE`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub activity: Option<u8>,
    /// `companion_travel` (`COMPANION_TRAVEL_RANGE`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub travel: Option<u8>,
    /// `companion_hop`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hop: Option<bool>,
    /// `companion_play`: she plays with the pointer.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub play: Option<bool>,
    /// `companion_nap_minutes` (`COMPANION_NAP_RANGE`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nap_minutes: Option<u8>,
    /// `companion_talk`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub talk: Option<bool>,
    /// `companion_chattiness` (`COMPANION_CHATTINESS_RANGE`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chattiness: Option<u8>,
    /// `companion_social`: she plays with the others.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub social: Option<bool>,
    /// `companion_play_amount` (`COMPANION_PLAY_AMOUNT_RANGE`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub play_amount: Option<u8>,
}

impl CompanionCharacterSettings {
    /// One character's entry as saved: from a map, each field of the right
    /// type (a number is rounded and brought into its range); `None` for
    /// anything but a map.
    fn from_value(value: &serde_json::Value) -> Option<Self> {
        let entry = value.as_object()?;
        let flag = |key: &str| entry.get(key).and_then(serde_json::Value::as_bool);
        let number = |key: &str| {
            let number = entry.get(key)?.as_f64()?;
            // Saturates: below 0 is 0, above 255 is 255, before the ranges.
            number
                .is_finite()
                .then(|| number.round().clamp(0.0, 255.0) as u8)
        };
        Some(
            Self {
                size: number("size"),
                see_through: flag("seeThrough"),
                opacity: number("opacity"),
                activity: number("activity"),
                travel: number("travel"),
                hop: flag("hop"),
                play: flag("play"),
                nap_minutes: number("napMinutes"),
                talk: flag("talk"),
                chattiness: number("chattiness"),
                social: flag("social"),
                play_amount: number("playAmount"),
            }
            .sanitized(),
        )
    }

    /// Nothing of her own: she follows every global.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// Each number set brought into the range of the global it overrides.
    #[must_use]
    pub fn sanitized(self) -> Self {
        let within = |value: Option<u8>, (low, high): (u8, u8)| value.map(|v| v.clamp(low, high));
        Self {
            size: within(self.size, COMPANION_SIZE_RANGE),
            opacity: within(self.opacity, COMPANION_OPACITY_RANGE),
            activity: within(self.activity, COMPANION_ACTIVITY_RANGE),
            travel: within(self.travel, COMPANION_TRAVEL_RANGE),
            nap_minutes: within(self.nap_minutes, COMPANION_NAP_RANGE),
            chattiness: within(self.chattiness, COMPANION_CHATTINESS_RANGE),
            play_amount: within(self.play_amount, COMPANION_PLAY_AMOUNT_RANGE),
            ..self
        }
    }
}

impl<'de> Deserialize<'de> for CompanionCharacterSettings {
    /// Never fails on a value: anything but a map reads as nothing of her own.
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let value = serde_json::Value::deserialize(deserializer)?;
        Ok(Self::from_value(&value).unwrap_or_default())
    }
}

/// A character's settings as she lives them: her own
/// (`CompanionCharacterSettings`) where she has them, else the globals
/// (`Config::companion_settings_for`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CompanionCharacterResolved {
    pub size: u8,
    pub see_through: bool,
    pub opacity: u8,
    pub activity: u8,
    pub travel: u8,
    pub hop: bool,
    pub play: bool,
    pub nap_minutes: u8,
    pub talk: bool,
    pub chattiness: u8,
    pub social: bool,
    pub play_amount: u8,
}

/// Reads `companionCharacterSettings` without failing the whole file: from
/// a map, the entries that are maps themselves, each read leniently
/// (`CompanionCharacterSettings`); anything but a map (`null`, text, a list,
/// a number) reads as no one's own settings.
pub(crate) fn lenient_character_settings<'de, D>(
    deserializer: D,
) -> Result<BTreeMap<String, CompanionCharacterSettings>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let serde_json::Value::Object(saved) = serde_json::Value::deserialize(deserializer)? else {
        return Ok(BTreeMap::new());
    };
    Ok(saved
        .into_iter()
        .filter_map(|(id, entry)| Some((id, CompanionCharacterSettings::from_value(&entry)?)))
        .collect())
}

/// The characters' own settings worth keeping: for valid ids
/// (`companion_id`), each within its ranges and with something set, at most
/// `COMPANION_CHARACTER_SETTINGS_MAX`. The ids come in order, so the built-in
/// characters are kept before the user's.
#[must_use]
pub fn companion_character_settings(
    saved: BTreeMap<String, CompanionCharacterSettings>,
) -> BTreeMap<String, CompanionCharacterSettings> {
    saved
        .into_iter()
        .filter(|(id, _)| companion_id(id))
        .map(|(id, own)| (id, own.sanitized()))
        .filter(|(_, own)| !own.is_empty())
        .take(COMPANION_CHARACTER_SETTINGS_MAX)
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

    fn personalities(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|&(id, personality)| (id.to_owned(), personality.to_owned()))
            .collect()
    }

    #[test]
    fn personalities_should_match_the_front_end_list_and_defaults() {
        // The same order as `PERSONALITIES` in apps/mate/src/personality.ts.
        assert_eq!(
            COMPANION_PERSONALITIES,
            [
                "sweet", "spunky", "flirty", "tough", "tsundere", "yandere", "shy", "annoying"
            ]
        );
        assert_eq!(COMPANION_DEFAULT_PERSONALITY, "sweet");
        // A good mix out of the box: Lizzy, Chloe, Ashley.
        assert_eq!(companion_default_personality("cutegirl"), "spunky");
        assert_eq!(companion_default_personality("chloe"), "tsundere");
        assert_eq!(companion_default_personality("plu"), "sweet");
        for other in ["kuro", "user-my-model", "donny", "nope", ""] {
            assert_eq!(companion_default_personality(other), "sweet", "{other}");
        }
        for id in BUILT_IN_COMPANIONS {
            assert!(COMPANION_PERSONALITIES.contains(&companion_default_personality(id)));
        }
        assert_eq!(COMPANION_CAT, "kuro");
        assert!(BUILT_IN_COMPANIONS.contains(&COMPANION_CAT));
    }

    #[test]
    fn only_the_women_should_have_a_personality_to_choose() {
        for id in ["cutegirl", "chloe", "plu", "user-a", "user-my-model-2"] {
            assert!(companion_has_personality(id), "{id}");
        }
        for id in ["kuro", "donny", "user-", "user-X", "miku", ""] {
            assert!(!companion_has_personality(id), "{id}");
        }
    }

    #[test]
    fn parse_companion_personality_should_know_the_list_only() {
        for personality in COMPANION_PERSONALITIES {
            assert_eq!(parse_companion_personality(personality), Some(personality));
        }
        assert_eq!(parse_companion_personality(" Tsundere "), Some("tsundere"));
        assert_eq!(parse_companion_personality("YANDERE"), Some("yandere"));
        for bad in ["", "sexy", "evil", "sweet!", "s weet", "sweetsweet"] {
            assert_eq!(parse_companion_personality(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_saved_personality_should_win_over_her_own() {
        let config = Config {
            companion_personalities: personalities(&[
                ("cutegirl", "shy"),
                ("plu", "annoying"),
                ("user-a", "tough"),
                // Not sanitized yet: junk is ignored all the same.
                ("chloe", "evil"),
                ("kuro", "yandere"),
            ]),
            ..Config::default()
        };
        assert_eq!(config.companion_personality("cutegirl"), "shy");
        assert_eq!(config.companion_personality("plu"), "annoying");
        assert_eq!(config.companion_personality("user-a"), "tough");
        assert_eq!(config.companion_personality("chloe"), "tsundere");
        assert_eq!(config.companion_personality("kuro"), "sweet");
        assert_eq!(config.companion_personality("user-b"), "sweet");
        // Nothing saved: each her own.
        let fresh = Config::default();
        assert!(fresh.companion_personalities.is_empty());
        for id in BUILT_IN_COMPANIONS {
            assert_eq!(
                fresh.companion_personality(id),
                companion_default_personality(id)
            );
        }
    }

    #[test]
    fn personalities_should_drop_junk_when_sanitized() {
        let saved = personalities(&[
            ("cutegirl", "flirty"),
            ("chloe", " Shy "),
            ("plu", "sexy"),
            ("kuro", "tough"),
            ("donny", "sweet"),
            ("user-", "sweet"),
            ("user-../x", "sweet"),
            ("miku", "sweet"),
            ("user-a", "yandere"),
            ("user-b", ""),
        ]);
        assert_eq!(
            companion_personalities(saved),
            personalities(&[
                ("chloe", "shy"),
                ("cutegirl", "flirty"),
                ("user-a", "yandere")
            ])
        );
        // At most COMPANION_PERSONALITIES_MAX, the built-in women first.
        let mut many = personalities(&[("plu", "tough")]);
        many.extend((0..100).map(|n| (format!("user-m{n:03}"), "spunky".to_owned())));
        let kept = companion_personalities(many);
        assert_eq!(kept.len(), COMPANION_PERSONALITIES_MAX);
        assert_eq!(kept.get("plu").map(String::as_str), Some("tough"));
        let config = Config {
            companion_personalities: personalities(&[("kuro", "shy"), ("chloe", "sweet")]),
            ..Config::default()
        }
        .sanitized();
        assert_eq!(
            config.companion_personalities,
            personalities(&[("chloe", "sweet")])
        );
    }

    #[test]
    fn personalities_should_round_trip_in_camel_case() -> Result<(), serde_json::Error> {
        let empty = serde_json::to_value(Config::default())?;
        assert_eq!(empty["companionPersonalities"], serde_json::json!({}));
        let config = Config {
            companion_personalities: personalities(&[
                ("cutegirl", "tough"),
                ("plu", "tsundere"),
                ("user-my-model", "annoying"),
            ]),
            ..Config::default()
        };
        let json = serde_json::to_value(&config)?;
        assert_eq!(
            json["companionPersonalities"],
            serde_json::json!({
                "cutegirl": "tough",
                "plu": "tsundere",
                "user-my-model": "annoying",
            })
        );
        assert!(json.get("companion_personalities").is_none());
        let back: Config = serde_json::from_value(json)?;
        assert_eq!(back.sanitized(), config);
        Ok(())
    }

    #[test]
    fn an_old_config_should_give_everyone_her_own_personality() -> Result<(), serde_json::Error> {
        // A file from 0.1.61, before personalities.
        let older: Config = serde_json::from_str(
            r#"{"companions":true,"companionCharacters":["plu","kuro","cutegirl","chloe"],"companionSocial":false}"#,
        )?;
        let older = older.sanitized();
        assert!(older.companion_personalities.is_empty());
        assert_eq!(older.companion_personality("cutegirl"), "spunky");
        assert_eq!(older.companion_personality("chloe"), "tsundere");
        assert_eq!(older.companion_personality("plu"), "sweet");
        assert!(
            older.companions && !older.companion_social,
            "the rest is kept"
        );
        Ok(())
    }

    #[test]
    fn a_hand_edited_personality_should_not_break_the_rest_of_the_file()
    -> Result<(), Box<dyn std::error::Error>> {
        // Values that are not text are dropped; the others are kept.
        let mixed: Config = serde_json::from_str(
            r#"{"companions":true,"companionHop":false,"companionActivity":80,
                "companionPersonalities":{"chloe":3,"plu":"shy","cutegirl":null,
                "user-a":["tough"],"user-b":{"x":"y"},"user-c":true,"user-d":"Flirty"}}"#,
        )?;
        let mixed = mixed.sanitized();
        assert_eq!(
            mixed.companion_personalities,
            personalities(&[("plu", "shy"), ("user-d", "flirty")])
        );
        assert_eq!(mixed.companion_personality("chloe"), "tsundere");
        assert!(mixed.companions && !mixed.companion_hop);
        assert_eq!(mixed.companion_activity, 80);
        // Anything but a map reads as no choices.
        for wrong in [r#""shy""#, r#"["plu","shy"]"#, "null", "7", "true"] {
            let text = format!(
                r#"{{"companions":true,"companionChattiness":90,"companionPersonalities":{wrong}}}"#
            );
            let config: Config = serde_json::from_str(&text)?;
            assert!(config.companion_personalities.is_empty(), "{wrong}");
            assert!(config.companions, "{wrong}");
            assert_eq!(config.companion_chattiness, 90, "{wrong}");
        }
        // Read from the file as the Dock and the companions read it, and saved
        // again by a change in Settings: nothing is set aside as corrupt.
        let folder = std::env::temp_dir().join(format!(
            "muelle-test-{}-bad-personalities",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder)?;
        let path = folder.join("config.json");
        std::fs::write(
            &path,
            r#"{"companions":true,"companionSize":50,"companionPersonalities":{"chloe":3,"plu":"tough"}}"#,
        )?;
        let loaded = crate::load(&path)?.ok_or("the file was written")?;
        assert!(loaded.companions);
        assert_eq!(loaded.companion_size, 50);
        assert_eq!(loaded.companion_personality("plu"), "tough");
        assert_eq!(loaded.companion_personality("chloe"), "tsundere");
        let patch = serde_json::json!({ "companionHop": false });
        let saved =
            crate::update_preferences(&path, patch.as_object().cloned().unwrap_or_default())?;
        assert!(saved.companions && !saved.companion_hop);
        assert_eq!(saved.companion_size, 50);
        assert_eq!(
            saved.companion_personalities,
            personalities(&[("plu", "tough")])
        );
        assert!(!path.with_extension("json.corrupt").exists());
        // A patch from Settings with a wrong shape clears the choices only.
        let patch = serde_json::json!({ "companionPersonalities": "shy" });
        let saved =
            crate::update_preferences(&path, patch.as_object().cloned().unwrap_or_default())?;
        assert!(saved.companion_personalities.is_empty());
        assert_eq!(saved.companion_size, 50);
        assert!(!path.with_extension("json.corrupt").exists());
        let _ = std::fs::remove_dir_all(&folder);
        Ok(())
    }

    #[test]
    fn personality_choices_from_settings_should_be_saved_clean()
    -> Result<(), Box<dyn std::error::Error>> {
        let folder =
            std::env::temp_dir().join(format!("muelle-test-{}-personalities", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder)?;
        let path = folder.join("config.json");
        std::fs::write(&path, r#"{"companions":true,"companionHop":false}"#)?;
        // As Settings sends it: the whole map, in one patch.
        let patch = serde_json::json!({
            "companionPersonalities": {
                "cutegirl": "yandere",
                "chloe": "Flirty",
                "kuro": "tough",
                "plu": "nope",
                "user-a": "shy",
            },
        });
        let saved =
            crate::update_preferences(&path, patch.as_object().cloned().unwrap_or_default())?;
        assert_eq!(
            saved.companion_personalities,
            personalities(&[
                ("chloe", "flirty"),
                ("cutegirl", "yandere"),
                ("user-a", "shy")
            ])
        );
        assert_eq!(saved.companion_personality("plu"), "sweet");
        assert!(saved.companions && !saved.companion_hop, "the rest is kept");
        let again = crate::load(&path)?.ok_or("the file was written")?;
        assert_eq!(again, saved);
        let text = std::fs::read_to_string(&path)?;
        assert!(text.contains(r#""companionPersonalities": {"#), "{text}");
        // A later patch replaces the map: back to her own.
        let patch = serde_json::json!({ "companionPersonalities": { "chloe": "tough" } });
        let saved =
            crate::update_preferences(&path, patch.as_object().cloned().unwrap_or_default())?;
        assert_eq!(saved.companion_personality("cutegirl"), "spunky");
        assert_eq!(saved.companion_personality("chloe"), "tough");
        let _ = std::fs::remove_dir_all(&folder);
        Ok(())
    }

    fn own(json: serde_json::Value) -> Result<CompanionCharacterSettings, serde_json::Error> {
        serde_json::from_value(json)
    }

    #[test]
    fn each_character_should_start_with_the_globals() {
        let config = Config::default();
        assert!(config.companion_character_settings.is_empty());
        for id in BUILT_IN_COMPANIONS.into_iter().chain(["user-a", "nope"]) {
            assert_eq!(
                config.companion_settings_for(id),
                CompanionCharacterResolved {
                    size: COMPANION_SIZE_DEFAULT,
                    see_through: false,
                    opacity: COMPANION_OPACITY_DEFAULT,
                    activity: COMPANION_ACTIVITY_DEFAULT,
                    travel: COMPANION_TRAVEL_DEFAULT,
                    hop: true,
                    play: true,
                    nap_minutes: COMPANION_NAP_DEFAULT,
                    talk: true,
                    chattiness: COMPANION_CHATTINESS_DEFAULT,
                    social: true,
                    play_amount: COMPANION_PLAY_AMOUNT_DEFAULT,
                },
                "{id}"
            );
        }
    }

    #[test]
    fn her_own_settings_should_win_over_the_globals_and_the_rest_follow_them()
    -> Result<(), serde_json::Error> {
        let config: Config = serde_json::from_str(
            r#"{
                "companions": true,
                "companionSize": 40, "companionPlay": true, "companionSocial": true,
                "companionTalk": false, "companionPlayAmount": 70,
                "companionCharacterSettings": {
                    "kuro": { "play": false, "size": 20 },
                    "plu": { "social": false, "talk": true, "playAmount": 10,
                             "seeThrough": true, "opacity": 35, "activity": 90,
                             "travel": 0, "hop": false, "napMinutes": 0,
                             "chattiness": 100 }
                }
            }"#,
        )?;
        let config = config.sanitized();
        let kuro = config.companion_settings_for("kuro");
        assert!(!kuro.play);
        assert_eq!(kuro.size, 20);
        // The rest: the globals.
        assert!(kuro.social && !kuro.talk);
        assert_eq!(kuro.play_amount, 70);
        let plu = config.companion_settings_for("plu");
        assert_eq!(
            plu,
            CompanionCharacterResolved {
                size: 40,
                see_through: true,
                opacity: 35,
                activity: 90,
                travel: 0,
                hop: false,
                play: true,
                nap_minutes: 0,
                talk: true,
                chattiness: 100,
                social: false,
                play_amount: 10,
            }
        );
        // Anyone else: all the globals.
        let chloe = config.companion_settings_for("chloe");
        assert_eq!((chloe.size, chloe.play, chloe.social), (40, true, true));
        // A global changed later reaches whoever follows it, not her own.
        let changed = Config {
            companion_size: 55,
            companion_social: false,
            ..config
        };
        assert_eq!(changed.companion_settings_for("kuro").size, 20);
        assert!(!changed.companion_settings_for("kuro").social);
        assert_eq!(changed.companion_settings_for("chloe").size, 55);
        Ok(())
    }

    #[test]
    fn character_settings_should_round_trip_with_only_what_is_set() -> Result<(), serde_json::Error>
    {
        let empty = serde_json::to_value(Config::default())?;
        assert_eq!(empty["companionCharacterSettings"], serde_json::json!({}));
        let mut config = Config::default();
        config.companion_character_settings.insert(
            "cutegirl".to_owned(),
            CompanionCharacterSettings {
                play: Some(false),
                size: Some(50),
                ..CompanionCharacterSettings::default()
            },
        );
        config.companion_character_settings.insert(
            "user-my-model".to_owned(),
            CompanionCharacterSettings {
                see_through: Some(true),
                opacity: Some(20),
                activity: Some(0),
                travel: Some(100),
                hop: Some(true),
                nap_minutes: Some(60),
                talk: Some(false),
                chattiness: Some(1),
                social: Some(false),
                play_amount: Some(99),
                ..CompanionCharacterSettings::default()
            },
        );
        let json = serde_json::to_value(&config)?;
        assert_eq!(
            json["companionCharacterSettings"],
            serde_json::json!({
                "cutegirl": { "size": 50, "play": false },
                "user-my-model": {
                    "seeThrough": true, "opacity": 20, "activity": 0, "travel": 100,
                    "hop": true, "napMinutes": 60, "talk": false, "chattiness": 1,
                    "social": false, "playAmount": 99,
                },
            })
        );
        assert!(json.get("companion_character_settings").is_none());
        let text = serde_json::to_string(&json["companionCharacterSettings"])?;
        assert!(!text.contains("null"), "{text}");
        let back: Config = serde_json::from_value(json)?;
        assert_eq!(back.sanitized(), config);
        Ok(())
    }

    #[test]
    fn a_hand_edited_character_setting_should_drop_only_itself() -> Result<(), serde_json::Error> {
        // Wrong types drop the field; the rest of the entry is kept.
        assert_eq!(
            own(serde_json::json!({
                "play": "yes", "social": 0, "hop": null, "talk": true,
                "size": "40", "opacity": [50], "activity": { "x": 1 }, "travel": false,
                "napMinutes": 10, "unknown": 3,
            }))?,
            CompanionCharacterSettings {
                talk: Some(true),
                nap_minutes: Some(10),
                ..CompanionCharacterSettings::default()
            }
        );
        // Anything but a map is nothing of her own.
        for wrong in [
            serde_json::json!(null),
            serde_json::json!("x"),
            serde_json::json!([1]),
            serde_json::json!(4),
        ] {
            assert!(own(wrong.clone())?.is_empty(), "{wrong}");
        }
        let mixed: Config = serde_json::from_str(
            r#"{"companions":true,"companionHop":false,"companionActivity":80,
                "companionCharacterSettings":{"chloe":3,"plu":{"play":false},"kuro":null,
                "cutegirl":["x"],"user-a":"tough","user-b":{"size":"big"},
                "user-c":{"talk":false},"nope":{"play":false},"user-":{"play":false},
                "donny":{"play":false}}}"#,
        )?;
        let mixed = mixed.sanitized();
        assert_eq!(
            mixed
                .companion_character_settings
                .keys()
                .collect::<Vec<_>>(),
            ["plu", "user-c"],
            "bad entries, bad ids and empty entries are dropped"
        );
        assert!(!mixed.companion_settings_for("plu").play);
        assert!(!mixed.companion_settings_for("user-c").talk);
        assert!(mixed.companions && !mixed.companion_hop, "the rest is kept");
        assert_eq!(mixed.companion_activity, 80);
        // Anything but a map reads as nobody's own settings.
        for wrong in [r#""x""#, r#"["plu"]"#, "null", "7", "true"] {
            let text = format!(
                r#"{{"companions":true,"companionChattiness":90,"companionCharacterSettings":{wrong}}}"#
            );
            let config: Config = serde_json::from_str(&text)?;
            assert!(config.companion_character_settings.is_empty(), "{wrong}");
            assert!(config.companions, "{wrong}");
            assert_eq!(config.companion_chattiness, 90, "{wrong}");
        }
        Ok(())
    }

    #[test]
    fn character_numbers_should_be_brought_into_the_globals_ranges() -> Result<(), serde_json::Error>
    {
        let low = own(serde_json::json!({
            "size": 0, "opacity": -5, "activity": -1, "travel": -1e9,
            "napMinutes": -3, "chattiness": -0.4, "playAmount": -100,
        }))?;
        assert_eq!(
            low,
            CompanionCharacterSettings {
                size: Some(COMPANION_SIZE_RANGE.0),
                opacity: Some(COMPANION_OPACITY_RANGE.0),
                activity: Some(0),
                travel: Some(0),
                nap_minutes: Some(0),
                chattiness: Some(0),
                play_amount: Some(0),
                ..CompanionCharacterSettings::default()
            }
        );
        let high = own(serde_json::json!({
            "size": 61, "opacity": 100, "activity": 101, "travel": 1e9,
            "napMinutes": 300, "chattiness": 255, "playAmount": 4096,
        }))?;
        assert_eq!(
            high,
            CompanionCharacterSettings {
                size: Some(COMPANION_SIZE_RANGE.1),
                opacity: Some(COMPANION_OPACITY_RANGE.1),
                activity: Some(100),
                travel: Some(100),
                nap_minutes: Some(COMPANION_NAP_RANGE.1),
                chattiness: Some(100),
                play_amount: Some(100),
                ..CompanionCharacterSettings::default()
            }
        );
        // A fraction is rounded.
        assert_eq!(own(serde_json::json!({ "size": 40.6 }))?.size, Some(41));
        assert_eq!(
            own(serde_json::json!({ "opacity": 59.4 }))?.opacity,
            Some(59)
        );
        // Set in code out of range: the sanitizer and the resolver clamp it too.
        let mut config = Config::default();
        config.companion_character_settings.insert(
            "plu".to_owned(),
            CompanionCharacterSettings {
                size: Some(200),
                opacity: Some(5),
                ..CompanionCharacterSettings::default()
            },
        );
        let resolved = config.companion_settings_for("plu");
        assert_eq!(
            (resolved.size, resolved.opacity),
            (COMPANION_SIZE_RANGE.1, COMPANION_OPACITY_RANGE.0)
        );
        let config = config.sanitized();
        assert_eq!(
            config.companion_character_settings.get("plu").copied(),
            Some(CompanionCharacterSettings {
                size: Some(COMPANION_SIZE_RANGE.1),
                opacity: Some(COMPANION_OPACITY_RANGE.0),
                ..CompanionCharacterSettings::default()
            })
        );
        Ok(())
    }

    #[test]
    fn at_most_32_characters_should_keep_their_own_settings() {
        let quiet = CompanionCharacterSettings {
            talk: Some(false),
            ..CompanionCharacterSettings::default()
        };
        let mut many: BTreeMap<String, CompanionCharacterSettings> =
            (0..100).map(|n| (format!("user-m{n:03}"), quiet)).collect();
        many.insert("plu".to_owned(), quiet);
        many.insert("kuro".to_owned(), CompanionCharacterSettings::default());
        let kept = companion_character_settings(many);
        assert_eq!(kept.len(), COMPANION_CHARACTER_SETTINGS_MAX);
        assert_eq!(COMPANION_CHARACTER_SETTINGS_MAX, 32);
        // The built-in ones first; an empty entry is no entry.
        assert!(kept.contains_key("plu"));
        assert!(!kept.contains_key("kuro"));
        assert!(kept.contains_key("user-m000") && !kept.contains_key("user-m099"));
    }

    #[test]
    fn character_settings_from_settings_and_the_menu_should_be_saved_clean()
    -> Result<(), Box<dyn std::error::Error>> {
        let folder = std::env::temp_dir().join(format!(
            "muelle-test-{}-character-settings",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder)?;
        let path = folder.join("config.json");
        // A file from 0.1.62, before characters had their own settings.
        std::fs::write(
            &path,
            r#"{"companions":true,"companionHop":false,"companionSize":45,"companionPersonalities":{"plu":"shy"}}"#,
        )?;
        let older = crate::load(&path)?.ok_or("the file was written")?;
        assert!(older.companion_character_settings.is_empty());
        assert_eq!(older.companion_settings_for("plu").size, 45);
        // As Settings sends it: the whole map, in one patch.
        let patch = serde_json::json!({
            "companionCharacterSettings": {
                "kuro": { "play": false },
                "plu": { "size": 90, "social": false, "talk": "no" },
                "chloe": {},
                "nope": { "play": false },
            },
        });
        let saved =
            crate::update_preferences(&path, patch.as_object().cloned().unwrap_or_default())?;
        assert_eq!(
            saved
                .companion_character_settings
                .keys()
                .collect::<Vec<_>>(),
            ["kuro", "plu"]
        );
        let plu = saved.companion_settings_for("plu");
        assert_eq!(plu.size, COMPANION_SIZE_RANGE.1);
        assert!(!plu.social && plu.talk);
        assert!(!saved.companion_settings_for("kuro").play);
        assert!(saved.companions && !saved.companion_hop, "the rest is kept");
        assert_eq!(saved.companion_personality("plu"), "shy");
        let again = crate::load(&path)?.ok_or("the file was written")?;
        assert_eq!(again, saved);
        let text = std::fs::read_to_string(&path)?;
        assert!(
            text.contains(r#""companionCharacterSettings": {"#),
            "{text}"
        );
        assert!(!text.contains(r#""playAmount""#), "{text}");
        // As her menu does it: one character's `play`, read, changed, saved.
        let saved = crate::update(&path, |saved| {
            let mut config = saved.unwrap_or_default();
            let play = !config.companion_settings_for("cutegirl").play;
            config
                .companion_character_settings
                .entry("cutegirl".to_owned())
                .or_default()
                .play = Some(play);
            Ok(config)
        })?;
        assert!(!saved.companion_settings_for("cutegirl").play);
        assert!(
            !saved.companion_settings_for("kuro").play,
            "the others kept"
        );
        assert_eq!(saved.companion_settings_for("plu").size, 60);
        assert!(saved.companion_settings_for("chloe").play);
        // A wrong shape from Settings clears them only.
        let patch = serde_json::json!({ "companionCharacterSettings": "x" });
        let saved =
            crate::update_preferences(&path, patch.as_object().cloned().unwrap_or_default())?;
        assert!(saved.companion_character_settings.is_empty());
        assert_eq!(saved.companion_size, 45);
        assert!(!path.with_extension("json.corrupt").exists());
        let _ = std::fs::remove_dir_all(&folder);
        Ok(())
    }
}
