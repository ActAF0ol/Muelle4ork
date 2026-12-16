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
/// How many companions can be out at once.
pub const COMPANIONS_AT_ONCE: usize = 4;
/// How many alarms can be kept.
pub const COMPANION_ALARMS_MAX: usize = 20;
/// The longest alarm label, in characters.
pub const COMPANION_LABEL_MAX: usize = 40;

/// The characters that ship with Muelle. `kuro` is drawn in code; the others
/// are VRM files installed in the `companions` folder beside the programs.
pub const BUILT_IN_COMPANIONS: [&str; 4] = ["cutegirl", "donny", "plu", "kuro"];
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

/// The characters out, valid and each once, at most `COMPANIONS_AT_ONCE`.
#[must_use]
pub fn companion_characters(ids: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(COMPANIONS_AT_ONCE);
    for id in ids {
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
        let ids = ["kuro", "kuro", "nope", "donny", "plu", "cutegirl", "user-a"]
            .map(str::to_owned)
            .to_vec();
        assert_eq!(
            companion_characters(ids),
            ["kuro", "donny", "plu", "cutegirl"]
        );
        let mut many = vec![alarm("25:00", 1)];
        many.extend((0..30).map(|_| alarm("08:00", 0xFF)));
        let kept = companion_alarms(many);
        assert_eq!(kept.len(), COMPANION_ALARMS_MAX);
        assert!(kept.iter().all(|a| a.days == CompanionAlarm::EVERY_DAY));
    }
}
