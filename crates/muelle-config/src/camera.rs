//! The Dock's camera card: a camera on a UniFi Protect console, which console
//! and camera, how the Dock reaches it, and how often a snapshot is taken.
//! API keys are not kept here: they live in Windows Credential Manager, never
//! in this file.

use serde::{Deserialize, Serialize};

/// Seconds between snapshots: the least and the most.
pub const CAMERA_REFRESH_RANGE: (u16, u16) = (5, 600);
/// Seconds between snapshots unless chosen otherwise.
pub const CAMERA_REFRESH_DEFAULT: u16 = 30;

/// How the Dock reaches the console.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CameraRoute {
    /// Through Ubiquiti's cloud connector at api.ui.com, from anywhere, with
    /// a key from unifi.ui.com.
    Cloud,
    /// Straight to its address, on the same network as the PC. A value from
    /// a newer version reads as this one.
    #[default]
    #[serde(other)]
    Local,
}

/// Where the camera window was last, in physical pixels on the virtual
/// screen, frame included.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraWindow {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl CameraWindow {
    /// The smallest and largest side a saved window may have.
    pub const SIDE: (i32, i32) = (120, 16_384);

    /// Whether the numbers can describe a window at all. Whether it is still
    /// on a connected monitor is for the Dock to check when it opens.
    #[must_use]
    pub fn valid(&self) -> bool {
        let side = Self::SIDE.0..=Self::SIDE.1;
        let place = -100_000..=100_000;
        side.contains(&self.width)
            && side.contains(&self.height)
            && place.contains(&self.x)
            && place.contains(&self.y)
    }
}

/// The console's address as typed or pasted, cut down to `host` or
/// `host:port`: a scheme of `https://`, a path and a trailing slash are
/// dropped. `None` for anything else, `http://` included: the API key must
/// only travel encrypted.
#[must_use]
pub fn camera_console(input: &str) -> Option<String> {
    let text = input.trim();
    let lower = text.to_ascii_lowercase();
    let rest = if lower.starts_with("https://") {
        &text["https://".len()..]
    } else if lower.contains("://") {
        return None;
    } else {
        text
    };
    let authority = rest.split('/').next().unwrap_or_default();
    if authority.is_empty()
        || authority.len() > 260
        || authority
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '@' | '?' | '#' | '\\'))
    {
        return None;
    }
    let (host, port) = if let Some(inner) = authority.strip_prefix('[') {
        // An IPv6 address, in brackets as in a URL.
        let (address, after) = inner.split_once(']')?;
        if address.parse::<std::net::Ipv6Addr>().is_err() {
            return None;
        }
        let port = match after {
            "" => None,
            _ => Some(after.strip_prefix(':')?),
        };
        (format!("[{}]", address.to_ascii_lowercase()), port)
    } else {
        let (host, port) = match authority.rsplit_once(':') {
            Some((host, port)) => (host, Some(port)),
            None => (authority, None),
        };
        if !valid_host(host) {
            return None;
        }
        (host.to_ascii_lowercase(), port)
    };
    match port {
        None => Some(host),
        Some(port) => {
            let number: u16 = port.parse().ok().filter(|&n| n > 0)?;
            // Written as typed but without leading zeros.
            Some(format!("{host}:{number}"))
        }
    }
}

/// A host name or an IPv4 address: labels of letters, digits and hyphens.
fn valid_host(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
}

/// A console's id at ui.com (`camera_host`): letters, digits, `:`, `-` and
/// `_`, as ui.com lists them. Nothing else is put in a request's path: no
/// `/`, `.`, `%` or `?`, so it can't reach another endpoint.
#[must_use]
pub fn camera_host(id: &str) -> bool {
    (1..=200).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_'))
}

/// A Protect camera id: letters, digits, `-` and `_`, as the console gives
/// them. Anything else is not sent in a request.
#[must_use]
pub fn camera_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The SHA-256 of the console's certificate, as 64 lowercase hex digits.
#[must_use]
pub fn camera_certificate(text: &str) -> bool {
    text.len() == 64
        && text
            .chars()
            .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
}

/// A camera's name as shown, on one line and at most 100 characters.
#[must_use]
pub fn camera_name(name: &str) -> String {
    let one_line: String = name
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    one_line.trim().chars().take(100).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_console_address_is_cut_to_its_host_and_port() {
        for (typed, kept) in [
            ("192.168.1.1", "192.168.1.1"),
            ("  192.168.1.1  ", "192.168.1.1"),
            ("https://192.168.1.1/", "192.168.1.1"),
            ("HTTPS://192.168.1.1/protect/dashboard", "192.168.1.1"),
            ("unifi.local", "unifi.local"),
            ("UniFi.Local:443", "unifi.local:443"),
            ("10.0.0.2:0443", "10.0.0.2:443"),
            ("[FE80::1]", "[fe80::1]"),
            ("https://[fe80::1]:7443/", "[fe80::1]:7443"),
        ] {
            assert_eq!(camera_console(typed).as_deref(), Some(kept), "{typed}");
        }
    }

    #[test]
    fn a_console_address_that_could_leak_the_key_or_mislead_is_refused() {
        for typed in [
            "",
            "   ",
            "http://192.168.1.1",
            "ftp://192.168.1.1",
            "user@192.168.1.1",
            "https://user:pass@192.168.1.1",
            "192.168.1.1:0",
            "192.168.1.1:65536",
            "192.168.1.1:port",
            "192.168.1.1?x",
            "192.168.1.1#x",
            "bad host",
            "-bad.local",
            "bad..local",
            "[not-ipv6]",
            "[fe80::1]x",
            "\\\\server",
        ] {
            assert_eq!(camera_console(typed), None, "{typed:?}");
        }
    }

    #[test]
    fn only_plain_camera_ids_and_full_fingerprints_are_kept() {
        assert!(camera_id("65b2c1f0a1b2c3d4e5f60718"));
        assert!(camera_id("cam_1-a"));
        for id in ["", "../snapshot", "a b", "id?x", &"a".repeat(65)] {
            assert!(!camera_id(id), "{id}");
        }
        assert!(camera_certificate(&"ab12".repeat(16)));
        for text in [
            "",
            &"AB12".repeat(16),
            &"ab12".repeat(15),
            &"zz12".repeat(16),
        ] {
            assert!(!camera_certificate(text), "{text}");
        }
    }

    #[test]
    fn only_plain_ui_com_console_ids_are_kept() {
        assert!(camera_host(
            "900A6F00301100000000074A6BA90000000007A3387E0000000063EC9853:123456789"
        ));
        assert!(camera_host("console_1-a"));
        for id in [
            "",
            "..",
            "../hosts",
            "a/b",
            "a b",
            "id?x",
            "id%2F",
            "id.x",
            &"a".repeat(201),
        ] {
            assert!(!camera_host(id), "{id}");
        }
    }

    #[test]
    fn a_route_from_a_newer_version_reads_as_local() -> Result<(), serde_json::Error> {
        assert_eq!(
            serde_json::from_str::<CameraRoute>(r#""cloud""#)?,
            CameraRoute::Cloud
        );
        assert_eq!(
            serde_json::from_str::<CameraRoute>(r#""local""#)?,
            CameraRoute::Local
        );
        assert_eq!(
            serde_json::from_str::<CameraRoute>(r#""satellite""#)?,
            CameraRoute::Local
        );
        assert_eq!(serde_json::to_string(&CameraRoute::Cloud)?, r#""cloud""#);
        Ok(())
    }

    #[test]
    fn a_camera_name_stays_on_one_short_line() {
        assert_eq!(camera_name("  Front\ndoor  "), "Front door");
        assert_eq!(camera_name(&"x".repeat(150)).chars().count(), 100);
    }

    #[test]
    fn a_saved_window_must_have_a_usable_size_and_place() {
        let window = CameraWindow {
            x: -1200,
            y: 40,
            width: 640,
            height: 400,
        };
        assert!(window.valid());
        assert!(
            !CameraWindow {
                width: 10,
                ..window
            }
            .valid()
        );
        assert!(
            !CameraWindow {
                x: i32::MAX,
                ..window
            }
            .valid()
        );
    }
}
