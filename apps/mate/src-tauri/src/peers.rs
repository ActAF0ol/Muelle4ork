//! What the companions out tell each other through this process: where each
//! one is (`status`, passed on to the others as `mate://peers`) and the
//! messages between two of them (`social`, passed on as `mate://social`).
//! This process only checks and relays; the brain owns what they mean
//! (`PeerStatus`, `Peer` and `SocialMessage` in `apps/mate/src/desktop.ts`).
//! Pure, so the rules are tested without Windows.

use std::{f64::consts::PI, io};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::characters::Kind;

/// Screen pixels beyond any desktop.
const FAR: f64 = 1_000_000.0;
/// More screens than anyone connects.
const MAX_SCREEN: f64 = 63.0;
/// The largest message relayed, as JSON.
pub const MAX_MESSAGE_BYTES: usize = 4096;
/// The longest `kind` or `id` of a message, in characters.
pub const MAX_TAG_CHARS: usize = 64;

/// What she stands on.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Standing {
    Floor,
    Ledge,
    None,
}

/// A status as the window sent it: numbers as JavaScript has them.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct SentStatus {
    pub x: f64,
    pub y: f64,
    pub height: f64,
    pub screen: f64,
    pub on: Standing,
    pub window: f64,
    pub free: bool,
    pub facing: f64,
}

/// A companion's status, checked: finite numbers within sensible ranges.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct PeerStatus {
    pub x: f64,
    pub y: f64,
    pub height: f64,
    pub screen: u32,
    pub on: Standing,
    /// The window she stands on when `on` is a ledge, else 0.
    pub window: i64,
    pub free: bool,
    pub facing: f64,
}

impl SentStatus {
    /// The status to keep and pass on; `None` for nonsense.
    pub fn sanitized(self) -> Option<PeerStatus> {
        let numbers = [
            self.x,
            self.y,
            self.height,
            self.screen,
            self.window,
            self.facing,
        ];
        if !numbers.iter().all(|number| number.is_finite()) {
            return None;
        }
        Some(PeerStatus {
            x: self.x.clamp(-FAR, FAR),
            y: self.y.clamp(-FAR, FAR),
            height: self.height.clamp(0.0, FAR),
            screen: self.screen.round().clamp(0.0, MAX_SCREEN) as u32,
            on: self.on,
            // Window handles are whole numbers well within 2^53.
            window: if self.on == Standing::Ledge {
                self.window.trunc() as i64
            } else {
                0
            },
            free: self.free,
            facing: self.facing.clamp(-PI, PI),
        })
    }
}

/// Another companion out, as one window hears of her.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Peer {
    pub index: usize,
    pub kind: Kind,
    pub name: String,
    /// Her character id (`CharacterInfo.id`: "cutegirl", "kuro", "user-…"),
    /// for the brain to know whose personality she has.
    pub id: String,
    #[serde(flatten)]
    pub status: PeerStatus,
}

/// One companion window, as far as the peers lists go.
pub struct Companion<'a> {
    pub index: usize,
    pub kind: Kind,
    pub name: &'a str,
    /// Her character id.
    pub id: &'a str,
    pub on_screen: bool,
    pub status: Option<PeerStatus>,
}

/// The peers companion `to` hears of: every other one on screen that has
/// said where she is.
pub fn peers_for(to: usize, out: &[Companion<'_>]) -> Vec<Peer> {
    out.iter()
        .filter(|companion| companion.index != to && companion.on_screen)
        .filter_map(|companion| {
            Some(Peer {
                index: companion.index,
                kind: companion.kind,
                name: companion.name.to_owned(),
                id: companion.id.to_owned(),
                status: companion.status?,
            })
        })
        .collect()
}

/// Counts the bytes of a JSON text up to a limit, without keeping them.
struct Limit {
    left: usize,
}

impl io::Write for Limit {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.left = self
            .left
            .checked_sub(bytes.len())
            .ok_or_else(|| io::Error::other("too long"))?;
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Whether a message may be relayed: an object with a string `kind` and
/// `id` of at most `MAX_TAG_CHARS` characters each, at most
/// `MAX_MESSAGE_BYTES` as JSON.
pub fn relayable(message: &Value) -> bool {
    let Some(object) = message.as_object() else {
        return false;
    };
    let tag = |key: &str| {
        object
            .get(key)
            .and_then(Value::as_str)
            .is_some_and(|tag| tag.chars().count() <= MAX_TAG_CHARS)
    };
    tag("kind")
        && tag("id")
        && serde_json::to_writer(
            Limit {
                left: MAX_MESSAGE_BYTES,
            },
            message,
        )
        .is_ok()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn sent() -> SentStatus {
        SentStatus {
            x: 640.5,
            y: 1040.0,
            height: 320.0,
            screen: 1.0,
            on: Standing::Ledge,
            window: 132_456.0,
            free: true,
            facing: 0.4,
        }
    }

    #[test]
    fn a_status_comes_from_the_window_as_javascript_sends_it() {
        let status: SentStatus = serde_json::from_value(json!({
            "x": 640.5, "y": 1040, "height": 320, "screen": 1,
            "on": "ledge", "window": 132456, "free": true, "facing": 0.4
        }))
        .unwrap();
        assert_eq!(status, sent());
        for on in ["floor", "ledge", "none"] {
            let mut value = json!({
                "x": 0, "y": 0, "height": 0, "screen": 0,
                "on": on, "window": 0, "free": false, "facing": 0
            });
            assert!(serde_json::from_value::<SentStatus>(value.clone()).is_ok());
            value["on"] = json!("roof");
            assert!(serde_json::from_value::<SentStatus>(value).is_err());
        }
        // NaN reaches Rust as null: refused.
        assert!(
            serde_json::from_value::<SentStatus>(json!({
                "x": null, "y": 0, "height": 0, "screen": 0,
                "on": "none", "window": 0, "free": false, "facing": 0
            }))
            .is_err()
        );
    }

    #[test]
    fn statuses_are_kept_within_sensible_ranges() {
        let status = sent().sanitized().unwrap();
        assert_eq!(status.x, 640.5);
        assert_eq!(status.screen, 1);
        assert_eq!(status.window, 132_456);
        let wild = SentStatus {
            x: -5e9,
            y: 5e9,
            height: -3.0,
            screen: 400.2,
            facing: 9.0,
            ..sent()
        }
        .sanitized()
        .unwrap();
        assert_eq!((wild.x, wild.y, wild.height), (-FAR, FAR, 0.0));
        assert_eq!(wild.screen, 63);
        assert_eq!(wild.facing, PI);
        let negative = SentStatus {
            screen: -2.0,
            facing: -7.0,
            ..sent()
        }
        .sanitized()
        .unwrap();
        assert_eq!((negative.screen, negative.facing), (0, -PI));
        // Only a ledge names a window.
        for on in [Standing::Floor, Standing::None] {
            assert_eq!(SentStatus { on, ..sent() }.sanitized().unwrap().window, 0);
        }
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert_eq!(SentStatus { x: bad, ..sent() }.sanitized(), None);
            assert_eq!(
                SentStatus {
                    facing: bad,
                    ..sent()
                }
                .sanitized(),
                None
            );
            assert_eq!(
                SentStatus {
                    window: bad,
                    ..sent()
                }
                .sanitized(),
                None
            );
        }
    }

    #[test]
    fn each_companion_hears_of_the_others_on_screen_that_said_where_they_are() {
        let status = sent().sanitized().unwrap();
        let out = [
            Companion {
                index: 0,
                kind: Kind::Vrm,
                name: "Chloe",
                id: "chloe",
                on_screen: true,
                status: Some(status),
            },
            Companion {
                index: 1,
                kind: Kind::Cat,
                name: "Kuro",
                id: "kuro",
                on_screen: true,
                status: Some(PeerStatus { x: 10.0, ..status }),
            },
            // Hidden: gone from the others' lists.
            Companion {
                index: 2,
                kind: Kind::Vrm,
                name: "Ashley",
                id: "plu",
                on_screen: false,
                status: Some(status),
            },
            // Has not said where she is yet.
            Companion {
                index: 4,
                kind: Kind::Vrm,
                name: "Lizzy",
                id: "cutegirl",
                on_screen: true,
                status: None,
            },
        ];
        let to_chloe = peers_for(0, &out);
        assert_eq!(to_chloe.len(), 1);
        assert_eq!(to_chloe[0].index, 1);
        assert_eq!(to_chloe[0].kind, Kind::Cat);
        assert_eq!(to_chloe[0].name, "Kuro");
        assert_eq!(to_chloe[0].id, "kuro");
        assert_eq!(to_chloe[0].status.x, 10.0);
        let to_plu: Vec<(usize, String)> = peers_for(2, &out)
            .into_iter()
            .map(|p| (p.index, p.id))
            .collect();
        assert_eq!(to_plu, [(0, "chloe".to_owned()), (1, "kuro".to_owned())]);
        assert!(peers_for(0, &out[..1]).is_empty(), "alone: an empty list");
        assert!(peers_for(0, &[]).is_empty(), "none out at all");
    }

    #[test]
    fn a_peer_reaches_the_window_in_the_shape_of_desktop_ts() {
        let peer = Peer {
            index: 3,
            kind: Kind::Cat,
            name: "Kuro".into(),
            id: "kuro".into(),
            status: sent().sanitized().unwrap(),
        };
        assert_eq!(
            serde_json::to_value(&peer).unwrap(),
            json!({
                "index": 3, "kind": "cat", "name": "Kuro", "id": "kuro",
                "x": 640.5, "y": 1040.0, "height": 320.0, "screen": 1,
                "on": "ledge", "window": 132456, "free": true, "facing": 0.4
            })
        );
    }

    #[test]
    fn only_small_tagged_objects_are_relayed() {
        assert!(relayable(
            &json!({"kind": "invite", "id": "a1", "game": "rps"})
        ));
        assert!(relayable(&json!({"kind": "", "id": ""})));
        assert!(!relayable(&json!({"kind": "invite"})), "no id");
        assert!(!relayable(&json!({"id": "a1"})), "no kind");
        assert!(!relayable(&json!({"kind": 3, "id": "a1"})));
        assert!(!relayable(&json!({"kind": "invite", "id": null})));
        assert!(!relayable(&json!(["invite", "a1"])));
        assert!(!relayable(&json!("invite")));
        assert!(!relayable(&Value::Null));
        let long = "x".repeat(MAX_TAG_CHARS + 1);
        assert!(!relayable(&json!({"kind": long, "id": "a1"})));
        assert!(!relayable(&json!({"kind": "invite", "id": long})));
        // Characters, not bytes.
        let accented = "ñ".repeat(MAX_TAG_CHARS);
        assert!(relayable(&json!({"kind": accented, "id": "a1"})));
        // The whole message, as JSON.
        let fits = |filler: usize| json!({"kind": "k", "id": "i", "f": "y".repeat(filler)});
        let base = serde_json::to_string(&fits(0)).unwrap().len();
        assert!(relayable(&fits(MAX_MESSAGE_BYTES - base)));
        assert!(!relayable(&fits(MAX_MESSAGE_BYTES - base + 1)));
    }
}
