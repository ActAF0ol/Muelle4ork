//! When the user's alarms go off. Pure: the clock is read elsewhere.

use muelle_config::CompanionAlarm;

/// The alarms that go off at `minute` (after local midnight) on `weekday`
/// (0 = Monday).
pub fn due(
    alarms: &[CompanionAlarm],
    weekday: u8,
    minute: u16,
) -> impl Iterator<Item = &CompanionAlarm> {
    alarms.iter().filter(move |alarm| {
        alarm.enabled && alarm.on_weekday(weekday) && alarm.minutes() == Some(minute)
    })
}

/// Windows counts weekdays from Sunday (0); alarms from Monday.
pub fn monday_based(sunday_based: u16) -> u8 {
    ((sunday_based + 6) % 7) as u8
}

/// Says once when the clock reaches a new minute, so an alarm checked
/// every second goes off once.
#[derive(Debug, Default)]
pub struct Minutes {
    last: Option<u64>,
}

impl Minutes {
    /// `stamp` names the local minute (date and time); `true` the first
    /// time each one is seen.
    pub fn is_new(&mut self, stamp: u64) -> bool {
        let new = self.last != Some(stamp);
        self.last = Some(stamp);
        new
    }
}

/// A local date and time down to the minute as one number, for `Minutes`.
pub fn stamp(year: u16, month: u16, day: u16, hour: u16, minute: u16) -> u64 {
    (((u64::from(year) * 13 + u64::from(month)) * 32 + u64::from(day)) * 24 + u64::from(hour)) * 60
        + u64::from(minute)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn alarm(time: &str, days: u8, enabled: bool) -> CompanionAlarm {
        CompanionAlarm {
            time: time.to_owned(),
            label: format!("at {time}"),
            days,
            enabled,
        }
    }

    #[test]
    fn alarms_go_off_on_their_minute_and_days_only() {
        let alarms = [
            alarm("07:30", CompanionAlarm::EVERY_DAY, true),
            // Weekdays only.
            alarm("07:30", 0b001_1111, true),
            alarm("07:30", CompanionAlarm::EVERY_DAY, false),
            alarm("07:31", CompanionAlarm::EVERY_DAY, true),
            alarm("bad", CompanionAlarm::EVERY_DAY, true),
        ];
        let labels = |weekday, minute| {
            due(&alarms, weekday, minute)
                .map(|a| a.days)
                .collect::<Vec<_>>()
        };
        // Monday 07:30: both enabled 07:30 alarms.
        assert_eq!(labels(0, 450), [CompanionAlarm::EVERY_DAY, 0b001_1111]);
        // Sunday 07:30: not the weekday one.
        assert_eq!(labels(6, 450), [CompanionAlarm::EVERY_DAY]);
        assert_eq!(labels(0, 451).len(), 1);
        assert!(labels(0, 449).is_empty());
    }

    #[test]
    fn windows_weekdays_become_monday_based() {
        // SYSTEMTIME: 0 = Sunday, 1 = Monday … 6 = Saturday.
        assert_eq!(monday_based(0), 6);
        assert_eq!(monday_based(1), 0);
        assert_eq!(monday_based(6), 5);
    }

    #[test]
    fn each_minute_is_new_once() {
        let mut minutes = Minutes::default();
        let a = stamp(2026, 12, 16, 7, 30);
        let b = stamp(2026, 12, 16, 7, 31);
        assert!(minutes.is_new(a));
        assert!(!minutes.is_new(a));
        assert!(minutes.is_new(b));
        assert!(!minutes.is_new(b));
        // The same time on another day is another minute.
        assert_ne!(a, stamp(2026, 12, 17, 7, 30));
        assert_ne!(stamp(2026, 1, 31, 23, 59), stamp(2026, 2, 1, 0, 0));
    }
}
