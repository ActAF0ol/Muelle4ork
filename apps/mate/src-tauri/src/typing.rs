//! Typing, as the companions learn of it (`Typing` in
//! `apps/mate/src/desktop.ts`): keyboard activity inferred without reading a
//! single key, and the part of the screen to keep clear. Pure, so the timing
//! and the zone are tested without Windows; `watch` and `caret` feed it.
//!
//! Times are milliseconds on any steady clock.

use serde::Serialize;

use crate::geometry::Rect;

/// Typing goes on this long after the last keyboard-like input.
pub const HOLD_MS: u64 = 4000;
/// Typing starts with this many keyboard-like inputs …
const START_INPUTS: usize = 3;
/// … this close together: a lone key, a click of another button or a notch
/// of the wheel is not typing.
const START_WITHIN_MS: u64 = 1500;
/// Input this soon after the pointer moved is the mouse's: a slow hand moves
/// it less than a pixel at a time.
const STILL_MS: u64 = 200;
/// How often the zone is looked for while typing (4 times a second).
pub const ZONE_EVERY_MS: u64 = 250;
/// A zone that moved or changed size by this many pixels or fewer is no news.
const NOTICE: u32 = 24;
/// The band kept clear around the caret, in logical pixels: mostly to the
/// left (the words just typed) and above (the lines before).
const BAND_LEFT: f64 = 640.0;
const BAND_RIGHT: f64 = 240.0;
const BAND_ABOVE: f64 = 160.0;
const BAND_BELOW: f64 = 100.0;
/// The largest caret believed, either way (pixels).
const MAX_CARET: i32 = 2000;

/// What the companions are told.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Typing {
    pub active: bool,
    /// Screen pixels; `None` when unknown, and always while not typing.
    pub zone: Option<Rect>,
}

impl Typing {
    pub const IDLE: Self = Self {
        active: false,
        zone: None,
    };
}

/// Whether a window that was last sent `sent` (`None`: nothing yet) must
/// hear `now`: typing started or stopped, or its zone came, went, moved or
/// changed size by more than `NOTICE` pixels.
pub fn worth_sending(sent: Option<&Typing>, now: &Typing) -> bool {
    let Some(sent) = sent else {
        return true;
    };
    if sent.active != now.active {
        return true;
    }
    match (sent.zone, now.zone) {
        (None, None) => false,
        (Some(was), Some(is)) => [
            was.left.abs_diff(is.left),
            was.top.abs_diff(is.top),
            was.right.abs_diff(is.right),
            was.bottom.abs_diff(is.bottom),
        ]
        .iter()
        .any(|moved| *moved > NOTICE),
        _ => true,
    }
}

/// Keyboard activity from two things any program may read: when the last
/// input of any kind happened, and where the pointer is with its button.
/// Input while the pointer stays put is the keyboard's (or the wheel's,
/// which is fine): no key is ever read.
#[derive(Debug, Default)]
pub struct Activity {
    /// The last input's time stamp (`GetLastInputInfo`): only changes count.
    input: Option<u32>,
    pointer: Option<(i32, i32, u32)>,
    /// When the pointer last moved or its button changed.
    moved: Option<u64>,
    /// The latest keyboard-like inputs, newest first.
    recent: [Option<u64>; START_INPUTS],
    /// The last keyboard-like input while typing.
    last: Option<u64>,
    active: bool,
}

impl Activity {
    /// Forgets everything: after a pause in looking, a changed input time
    /// says nothing about the keyboard.
    pub fn reset(&mut self) {
        *self = Self::default();
    }

    pub fn active(&self) -> bool {
        self.active
    }

    /// One look at `now`: the last input's time stamp and the pointer with
    /// its buttons (`None` while Windows hides them). Whether the user is
    /// typing.
    pub fn observe(
        &mut self,
        now: u64,
        input: Option<u32>,
        pointer: Option<(i32, i32, u32)>,
    ) -> bool {
        if pointer != self.pointer {
            self.pointer = pointer;
            self.moved = Some(now);
        }
        let changed = matches!((self.input, input), (Some(was), Some(is)) if was != is);
        if input.is_some() {
            self.input = input;
        }
        let still = pointer.is_some()
            && self
                .moved
                .is_none_or(|moved| now.saturating_sub(moved) >= STILL_MS);
        if changed && still {
            self.recent.rotate_right(1);
            self.recent[0] = Some(now);
            let burst = self.recent[START_INPUTS - 1]
                .is_some_and(|oldest| now.saturating_sub(oldest) <= START_WITHIN_MS);
            if self.active || burst {
                self.active = true;
                self.last = Some(now);
            }
        }
        if self.active
            && self
                .last
                .is_none_or(|last| now.saturating_sub(last) >= HOLD_MS)
        {
            // Over: the next time takes a fresh burst.
            self.active = false;
            self.recent = [None; START_INPUTS];
        }
        self.active
    }
}

/// Whether a caret rectangle is believable: some height, not huge.
pub fn plausible_caret(caret: Rect) -> bool {
    (1..=MAX_CARET).contains(&caret.height()) && (0..=MAX_CARET).contains(&caret.width())
}

/// The part two rectangles share, if any.
pub fn intersection(a: Rect, b: Rect) -> Option<Rect> {
    let shared = Rect {
        left: a.left.max(b.left),
        top: a.top.max(b.top),
        right: a.right.min(b.right),
        bottom: a.bottom.min(b.bottom),
    };
    (shared.width() > 0 && shared.height() > 0).then_some(shared)
}

/// The band kept clear around a caret (screen pixels; `scale` is its
/// screen's physical pixels per logical one), within the window's `frame`
/// when known; `None` when none of it is in the frame.
pub fn band(caret: Rect, scale: f64, frame: Option<Rect>) -> Option<Rect> {
    let scale = if scale.is_finite() {
        scale.clamp(0.5, 8.0)
    } else {
        1.0
    };
    let pixels = |logical: f64| (logical * scale).round() as i32;
    let band = Rect {
        left: caret.left.saturating_sub(pixels(BAND_LEFT)),
        top: caret.top.saturating_sub(pixels(BAND_ABOVE)),
        right: caret.right.saturating_add(pixels(BAND_RIGHT)),
        bottom: caret.bottom.saturating_add(pixels(BAND_BELOW)),
    };
    match frame {
        Some(frame) => intersection(band, frame),
        None => Some(band),
    }
}

/// Where the typing happens: the band around the caret (with its screen's
/// scale) when there is one, else the window's frame when that makes sense
/// (`frame_allowed` is false for the desktop and the taskbar).
pub fn zone(caret: Option<(Rect, f64)>, frame: Option<Rect>, frame_allowed: bool) -> Option<Rect> {
    let fallback = frame.filter(|frame| frame_allowed && frame.width() > 0 && frame.height() > 0);
    caret
        .filter(|(caret, _)| plausible_caret(*caret))
        .and_then(|(caret, scale)| band(caret, scale, frame))
        .or(fallback)
}

/// Asked at most this often per window.
const ASK_EVERY_MS: u64 = 500;
/// An answer older than this is not used.
const FRESH_MS: u64 = 1000;
/// Typing waits this long for the first answer about a window, so its zone
/// does not jump from the whole window to the caret.
const WAIT_MS: u64 = 300;
/// A question unanswered this long: the app is slow or hung, and the window
/// counts as having no caret.
const PATIENCE_MS: u64 = 2000;

/// What accessibility (MSAA) says about the caret of the window in front.
/// The app itself answers, on another thread, so a slow or hung one never
/// holds anything up: one question at a time, at most twice a second, and a
/// window that showed no caret is not asked again until typing starts anew.
#[derive(Debug, Default)]
pub struct CaretAsk {
    window: isize,
    /// Whether the window showed a caret this way: unknown, yes or no.
    works: Option<bool>,
    /// The latest caret it showed, and when.
    caret: Option<(Rect, u64)>,
    /// The question out, if any: about which window, since when.
    pending: Option<(isize, u64)>,
    asked_at: Option<u64>,
}

/// `CaretAsk::look`'s answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Seen {
    /// The caret to use now, if any.
    pub caret: Option<Rect>,
    /// Ask about the window now (then call `asked`).
    pub ask: bool,
}

impl CaretAsk {
    /// Typing started again: windows that showed no caret get another try
    /// (the user may have clicked into a text box).
    pub fn new_burst(&mut self) {
        if self.works == Some(false) {
            self.works = None;
        }
    }

    /// The answer about `window`, found at `at`.
    pub fn answer(&mut self, window: isize, caret: Option<Rect>, at: u64) {
        self.pending = None;
        if window != self.window {
            return;
        }
        match caret {
            Some(caret) => {
                self.works = Some(true);
                self.caret = Some((caret, at));
            }
            None => {
                // A window that showed one keeps being asked: its focus may
                // just be outside a text box for now.
                if self.works != Some(true) {
                    self.works = Some(false);
                }
                self.caret = None;
            }
        }
    }

    /// Looks at `window`, the one in front.
    pub fn look(&mut self, window: isize, now: u64) -> Seen {
        if window != self.window {
            self.window = window;
            self.works = None;
            self.caret = None;
        }
        if let Some((asked, since)) = self.pending
            && asked == self.window
            && now.saturating_sub(since) >= PATIENCE_MS
        {
            self.works = Some(false);
            self.caret = None;
        }
        Seen {
            caret: self
                .caret
                .filter(|(_, at)| now.saturating_sub(*at) <= FRESH_MS)
                .map(|(caret, _)| caret),
            ask: self.pending.is_none()
                && self.works != Some(false)
                && self
                    .asked_at
                    .is_none_or(|at| now.saturating_sub(at) >= ASK_EVERY_MS),
        }
    }

    /// The question about `window` went out.
    pub fn asked(&mut self, window: isize, now: u64) {
        self.pending = Some((window, now));
        self.asked_at = Some(now);
    }

    /// Whether to hold the zone back for the first answer about `window`.
    pub fn waiting(&self, window: isize, now: u64) -> bool {
        self.window == window
            && self.works.is_none()
            && self.pending.is_some_and(|(asked, since)| {
                asked == window && now.saturating_sub(since) < WAIT_MS
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(left: i32, top: i32, right: i32, bottom: i32) -> Rect {
        Rect {
            left,
            top,
            right,
            bottom,
        }
    }

    const STILL: Option<(i32, i32, u32)> = Some((500, 400, 0));

    /// Feeds one input stamp per entry (`None`: no input), 50 ms apart from
    /// `start`, the pointer still.
    fn type_at(activity: &mut Activity, start: u64, inputs: &[Option<u32>]) -> Vec<bool> {
        inputs
            .iter()
            .enumerate()
            .map(|(step, input)| activity.observe(start + step as u64 * 50, *input, STILL))
            .collect()
    }

    #[test]
    fn a_few_keys_with_the_pointer_still_are_typing_for_four_more_seconds() {
        let mut activity = Activity::default();
        // The first look only learns where things are.
        assert!(!activity.observe(0, Some(100), STILL));
        assert!(!activity.observe(300, Some(100), STILL), "no input");
        assert_eq!(
            type_at(
                &mut activity,
                400,
                &[Some(101), Some(102), Some(103), Some(104)]
            ),
            [false, false, true, true],
            "the third keyboard-like input starts it"
        );
        // Last input at 550: still typing until 4 s later.
        assert!(activity.observe(550 + HOLD_MS - 1, Some(104), STILL));
        assert!(!activity.observe(550 + HOLD_MS, Some(104), STILL));
        // Once over, one stray input does not bring it back.
        assert!(!activity.observe(9000, Some(105), STILL));
    }

    #[test]
    fn each_input_while_typing_keeps_it_going() {
        let mut activity = Activity::default();
        activity.observe(0, Some(1), STILL);
        type_at(&mut activity, 300, &[Some(2), Some(3), Some(4)]);
        let mut now = 400;
        for stamp in 5..20 {
            now += 3000;
            assert!(activity.observe(now, Some(stamp), STILL), "at {now}");
        }
        assert!(!activity.observe(now + HOLD_MS, Some(19), STILL));
    }

    #[test]
    fn lone_or_slow_inputs_are_not_typing() {
        let mut activity = Activity::default();
        activity.observe(0, Some(1), STILL);
        // One a second: a click of another button now and then, a hotkey.
        for (step, stamp) in (2..10).enumerate() {
            assert!(!activity.observe(300 + step as u64 * 1000, Some(stamp), STILL));
        }
    }

    #[test]
    fn input_with_the_pointer_moving_is_the_mouse() {
        let mut activity = Activity::default();
        activity.observe(0, Some(1), STILL);
        let mut now = 300;
        for stamp in 2..40 {
            now += 33;
            let pointer = Some((500 + stamp as i32, 400, 0));
            assert!(!activity.observe(now, Some(stamp), pointer));
        }
        // Just after it stops: the last bits of the move, not the keyboard.
        assert!(!activity.observe(now + 33, Some(40), Some((539, 400, 0))));
        assert!(!activity.observe(now + 66, Some(41), Some((539, 400, 0))));
        assert!(!activity.observe(now + 99, Some(42), Some((539, 400, 0))));
        // Pressing and releasing the button is the mouse too.
        let mut activity = Activity::default();
        activity.observe(0, Some(1), STILL);
        assert!(!activity.observe(300, Some(2), Some((500, 400, 1))));
        assert!(!activity.observe(350, Some(3), Some((500, 400, 0))));
        assert!(!activity.observe(400, Some(4), Some((500, 400, 1))));
        assert!(!activity.observe(450, Some(5), Some((500, 400, 0))));
    }

    #[test]
    fn typing_goes_on_through_a_nudge_of_the_mouse() {
        let mut activity = Activity::default();
        activity.observe(0, Some(1), STILL);
        type_at(&mut activity, 300, &[Some(2), Some(3), Some(4)]);
        assert!(activity.observe(500, Some(5), Some((510, 400, 0))));
        assert!(activity.observe(1000, Some(6), Some((510, 400, 0))));
    }

    #[test]
    fn nothing_is_typing_while_the_pointer_is_hidden_or_after_a_reset() {
        let mut activity = Activity::default();
        for (step, stamp) in (1..8).enumerate() {
            assert!(!activity.observe(step as u64 * 50, Some(stamp), None));
        }
        let mut activity = Activity::default();
        activity.observe(0, Some(1), STILL);
        type_at(&mut activity, 300, &[Some(2), Some(3), Some(4)]);
        assert!(activity.active());
        activity.reset();
        assert!(!activity.active());
        // After a pause the input time changed, which says nothing.
        assert!(!activity.observe(60_000, Some(900), STILL));
    }

    #[test]
    fn the_band_around_the_caret_is_scaled_and_kept_in_the_window() {
        let caret = rect(1000, 500, 1002, 520);
        assert_eq!(band(caret, 1.0, None), Some(rect(360, 340, 1242, 620)));
        assert_eq!(band(caret, 1.5, None), Some(rect(40, 260, 1362, 670)));
        let frame = rect(600, 300, 1800, 900);
        assert_eq!(
            band(caret, 1.0, Some(frame)),
            Some(rect(600, 340, 1242, 620))
        );
        // A caret outside its window leaves no band in it.
        assert_eq!(band(rect(10, 10, 12, 30), 1.0, Some(frame)), None);
        // A broken scale counts as 100 %.
        assert_eq!(band(caret, f64::NAN, None), band(caret, 1.0, None));
    }

    #[test]
    fn without_a_caret_the_zone_is_the_window_unless_it_is_the_desktop() {
        let frame = rect(100, 100, 1100, 900);
        let caret = rect(500, 400, 501, 420);
        assert_eq!(
            zone(Some((caret, 1.0)), Some(frame), true),
            Some(rect(100, 240, 741, 520))
        );
        assert_eq!(zone(None, Some(frame), true), Some(frame));
        assert_eq!(
            zone(None, Some(frame), false),
            None,
            "the desktop, the taskbar"
        );
        assert_eq!(zone(None, None, true), None);
        // Renaming a file on the desktop still keeps the band clear.
        assert!(zone(Some((caret, 1.0)), Some(frame), false).is_some());
        // An unbelievable caret counts as none.
        assert_eq!(
            zone(Some((rect(5, 5, 5, 5), 1.0)), Some(frame), true),
            Some(frame)
        );
        assert_eq!(
            zone(Some((rect(0, 0, 10, 5000), 1.0)), Some(frame), true),
            Some(frame)
        );
        // A caret off the window falls back to the window.
        assert_eq!(
            zone(Some((rect(5000, 5000, 5001, 5020), 1.0)), Some(frame), true),
            Some(frame)
        );
    }

    #[test]
    fn only_news_is_sent() {
        let zone = rect(100, 100, 900, 500);
        let typing = Typing {
            active: true,
            zone: Some(zone),
        };
        assert!(
            worth_sending(None, &Typing::IDLE),
            "a new window hears once"
        );
        assert!(!worth_sending(Some(&Typing::IDLE), &Typing::IDLE));
        assert!(worth_sending(Some(&Typing::IDLE), &typing));
        assert!(worth_sending(Some(&typing), &Typing::IDLE));
        let moved = |dx: i32, dright: i32| Typing {
            active: true,
            zone: Some(Rect {
                left: zone.left + dx,
                right: zone.right + dright,
                ..zone
            }),
        };
        assert!(!worth_sending(Some(&typing), &moved(24, 24)));
        assert!(!worth_sending(Some(&typing), &moved(-24, 0)));
        assert!(worth_sending(Some(&typing), &moved(25, 25)));
        assert!(worth_sending(Some(&typing), &moved(0, -25)), "resized");
        let unknown = Typing {
            active: true,
            zone: None,
        };
        assert!(worth_sending(Some(&typing), &unknown));
        assert!(worth_sending(Some(&unknown), &typing));
    }

    #[test]
    fn typing_reaches_the_window_in_the_shape_of_desktop_ts() {
        assert_eq!(
            serde_json::to_value(Typing::IDLE).unwrap(),
            serde_json::json!({"active": false, "zone": null})
        );
        assert_eq!(
            serde_json::to_value(Typing {
                active: true,
                zone: Some(rect(1, 2, 3, 4))
            })
            .unwrap(),
            serde_json::json!({"active": true, "zone": {"left": 1, "top": 2, "right": 3, "bottom": 4}})
        );
    }

    #[test]
    fn accessibility_is_asked_one_question_at_a_time_twice_a_second_at_most() {
        let mut ask = CaretAsk::default();
        let seen = ask.look(7, 0);
        assert_eq!(
            seen,
            Seen {
                caret: None,
                ask: true
            }
        );
        ask.asked(7, 0);
        assert!(ask.waiting(7, 0));
        assert!(!ask.look(7, 100).ask, "one question at a time");
        let caret = rect(10, 10, 12, 30);
        ask.answer(7, Some(caret), 120);
        assert!(!ask.waiting(7, 120));
        assert_eq!(
            ask.look(7, 250),
            Seen {
                caret: Some(caret),
                ask: false
            }
        );
        assert_eq!(
            ask.look(7, 500),
            Seen {
                caret: Some(caret),
                ask: true
            }
        );
        ask.asked(7, 500);
        // No answer for a while: the old caret goes stale.
        assert_eq!(ask.look(7, 1200).caret, None);
        // A window that showed a caret keeps being asked after a "none".
        ask.answer(7, None, 1300);
        assert_eq!(
            ask.look(7, 1300),
            Seen {
                caret: None,
                ask: true
            }
        );
        assert!(!ask.waiting(7, 1300));
    }

    #[test]
    fn a_window_without_a_caret_is_left_alone_until_typing_starts_again() {
        let mut ask = CaretAsk::default();
        ask.look(7, 0);
        ask.asked(7, 0);
        ask.answer(7, None, 10);
        assert!(!ask.look(7, 600).ask);
        assert!(!ask.look(7, 5000).ask);
        ask.new_burst();
        assert!(ask.look(7, 5000).ask);
        // Another window in front starts afresh.
        ask.asked(7, 5000);
        ask.answer(7, None, 5010);
        assert!(ask.look(8, 5600).ask);
    }

    #[test]
    fn a_hung_app_is_not_waited_for() {
        let mut ask = CaretAsk::default();
        ask.look(7, 0);
        ask.asked(7, 0);
        assert!(ask.waiting(7, WAIT_MS - 1));
        assert!(!ask.waiting(7, WAIT_MS), "the zone stops waiting");
        assert!(!ask.look(7, 1000).ask);
        // Long unanswered: no caret from it, and no second question while
        // the first is out, even for another window.
        assert_eq!(
            ask.look(7, PATIENCE_MS),
            Seen {
                caret: None,
                ask: false
            }
        );
        ask.new_burst();
        assert!(!ask.look(8, PATIENCE_MS + 600).ask);
        // It answers at last (too late to use for a window no longer in front).
        ask.answer(7, Some(rect(1, 1, 2, 20)), PATIENCE_MS + 700);
        assert_eq!(
            ask.look(8, PATIENCE_MS + 700),
            Seen {
                caret: None,
                ask: true
            }
        );
    }
}
