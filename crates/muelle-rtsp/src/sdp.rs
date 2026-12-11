//! The part of a stream's description (SDP, RFC 8866) that Muelle plays:
//! its first H.264 video track.

use crate::{Error, base64};

/// The video track to set up.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Video {
    pub(crate) payload_type: u8,
    pub(crate) clock_rate: u32,
    /// The track's `a=control`, as written.
    pub(crate) control: String,
    /// The SPS and PPS from `sprop-parameter-sets`, without start codes.
    pub(crate) parameter_sets: Vec<Vec<u8>>,
}

/// The whole description: its first H.264 track and the session's own
/// `a=control`, if it has one.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Description {
    pub(crate) video: Video,
    pub(crate) control: Option<String>,
}

pub(crate) fn describe(sdp: &str) -> Result<Description, Error> {
    let mut session_control = None;
    // Each media section: its `m=` line and its attributes.
    let mut sections: Vec<(&str, Vec<&str>)> = Vec::new();
    for line in sdp.lines().map(str::trim) {
        if let Some(media) = line.strip_prefix("m=") {
            sections.push((media, Vec::new()));
        } else if let Some(attribute) = line.strip_prefix("a=") {
            match sections.last_mut() {
                Some((_, attributes)) => attributes.push(attribute),
                None => {
                    if let Some(control) = attribute.strip_prefix("control:") {
                        session_control = Some(control.trim().to_owned());
                    }
                }
            }
        }
    }
    let mut other = None;
    for (media, attributes) in &sections {
        let mut words = media.split_whitespace();
        if words.next() != Some("video") {
            continue;
        }
        let formats: Vec<u8> = words.skip(2).filter_map(|w| w.parse().ok()).collect();
        for &format in &formats {
            let Some((codec, clock_rate)) = rtpmap(attributes, format) else {
                continue;
            };
            if !codec.eq_ignore_ascii_case("H264") {
                if codec.eq_ignore_ascii_case("H265") || codec.eq_ignore_ascii_case("HEVC") {
                    other = Some("H.265");
                }
                other.get_or_insert("codec");
                continue;
            }
            let parameter_sets = fmtp(attributes, format)
                .and_then(|params| {
                    params
                        .split(';')
                        .map(str::trim)
                        .find_map(|param| param.strip_prefix("sprop-parameter-sets="))
                })
                .map(|sets| {
                    sets.split(',')
                        .filter_map(base64::decode)
                        .filter(|nal| !nal.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let control = attributes
                .iter()
                .find_map(|a| a.strip_prefix("control:"))
                .map(|c| c.trim().to_owned())
                .unwrap_or_default();
            return Ok(Description {
                video: Video {
                    payload_type: format,
                    clock_rate,
                    control,
                    parameter_sets,
                },
                control: session_control,
            });
        }
    }
    Err(Error::Unsupported(other.unwrap_or("no video")))
}

/// `a=rtpmap:<format> <codec>/<clock rate>` for `format`.
fn rtpmap<'a>(attributes: &[&'a str], format: u8) -> Option<(&'a str, u32)> {
    attributes.iter().find_map(|attribute| {
        let rest = attribute.strip_prefix("rtpmap:")?;
        let (number, map) = rest.split_once(char::is_whitespace)?;
        if number.trim().parse::<u8>().ok()? != format {
            return None;
        }
        let mut parts = map.trim().split('/');
        let codec = parts.next()?;
        let clock = parts.next()?.trim().parse().ok().filter(|&c| c > 0)?;
        Some((codec, clock))
    })
}

/// The parameters of `a=fmtp:<format> ...` for `format`.
fn fmtp<'a>(attributes: &[&'a str], format: u8) -> Option<&'a str> {
    attributes.iter().find_map(|attribute| {
        let rest = attribute.strip_prefix("fmtp:")?;
        let (number, params) = rest.split_once(char::is_whitespace)?;
        (number.trim().parse::<u8>().ok()? == format).then_some(params.trim())
    })
}

/// A control URL as a request names it: an absolute one as is, a relative
/// one after `base`, `*` or nothing as `base` itself.
pub(crate) fn resolve(base: &str, control: &str) -> String {
    if control.is_empty() || control == "*" {
        return base.to_owned();
    }
    let lower = control.to_ascii_lowercase();
    if lower.starts_with("rtsp://") || lower.starts_with("rtsps://") {
        return control.to_owned();
    }
    if base.ends_with('/') {
        format!("{base}{control}")
    } else {
        format!("{base}/{control}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PROTECT_LIKE: &str = "v=0\r\n\
        o=- 1 1 IN IP4 0.0.0.0\r\n\
        s=Protect\r\n\
        t=0 0\r\n\
        a=control:*\r\n\
        m=audio 0 RTP/AVP 97\r\n\
        a=rtpmap:97 MPEG4-GENERIC/16000/1\r\n\
        a=control:trackID=0\r\n\
        m=video 0 RTP/AVP 96\r\n\
        a=rtpmap:96 H264/90000\r\n\
        a=fmtp:96 packetization-mode=1; profile-level-id=4D401F; sprop-parameter-sets=Z0IAH5WoFAFuQA==,aM4G4g==\r\n\
        a=control:trackID=1\r\n";

    #[test]
    fn the_first_h264_track_with_its_parameter_sets() -> Result<(), Error> {
        let description = describe(PROTECT_LIKE)?;
        assert_eq!(description.control.as_deref(), Some("*"));
        let video = description.video;
        assert_eq!(
            (video.payload_type, video.clock_rate, video.control.as_str()),
            (96, 90000, "trackID=1")
        );
        assert_eq!(video.parameter_sets.len(), 2);
        assert_eq!(video.parameter_sets[0][0] & 0x1F, 7);
        assert_eq!(video.parameter_sets[1][0] & 0x1F, 8);
        Ok(())
    }

    #[test]
    fn other_codecs_say_which() {
        let hevc = "v=0\nm=video 0 RTP/AVP 96\na=rtpmap:96 H265/90000\n";
        assert_eq!(describe(hevc).err(), Some(Error::Unsupported("H.265")));
        let audio = "v=0\nm=audio 0 RTP/AVP 0\n";
        assert_eq!(describe(audio).err(), Some(Error::Unsupported("no video")));
        // No sprop: still playable, the camera sends them in the stream.
        let bare = "m=video 0 RTP/AVP 98\na=rtpmap:98 h264/90000\n";
        assert_eq!(describe(bare).map(|d| d.video.parameter_sets.len()), Ok(0));
    }

    #[test]
    fn control_urls_resolve_against_the_base() {
        let base = "rtsps://192.168.1.1:7441/abc";
        assert_eq!(
            resolve(base, "trackID=1"),
            "rtsps://192.168.1.1:7441/abc/trackID=1"
        );
        assert_eq!(
            resolve(&format!("{base}/"), "trackID=1"),
            "rtsps://192.168.1.1:7441/abc/trackID=1"
        );
        assert_eq!(resolve(base, "*"), base);
        assert_eq!(resolve(base, ""), base);
        assert_eq!(resolve(base, "rtsp://x/y/stream=0"), "rtsp://x/y/stream=0");
    }
}
