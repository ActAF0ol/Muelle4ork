//! A UniFi Protect console, as the Dock's camera card and Settings ask it:
//! its cameras and their snapshots, through Protect's official Integration
//! API (`/proxy/protect/integration/v1`). Two routes reach it:
//!
//! - On the local network, straight to the console with an API key made on
//!   it. The key only ever goes to the console the user connected to: see
//!   `Trust`.
//! - From anywhere, through Ubiquiti's cloud connector at api.ui.com with a
//!   key made at unifi.ui.com (`Client::cloud`), which passes each request
//!   on to the console. api.ui.com is checked as any public site is.
//!
//! Neither a key nor a snapshot is written anywhere by this crate.

mod trust;

use std::{
    fmt,
    io::Read,
    sync::{Arc, atomic::Ordering},
    time::Duration,
};

use reqwest::{
    Method, StatusCode,
    blocking::Client as Http,
    header::{ACCEPT, CONTENT_TYPE, HeaderValue},
    redirect::Policy,
};
use rustls::ClientConfig;
use serde::Deserialize;

pub use trust::{Fingerprint, Trust};
use trust::{Seen, Verifier};

/// The largest snapshot accepted. A full-HD JPEG is well under this.
pub const SNAPSHOT_LIMIT: usize = 8 * 1024 * 1024;
/// The largest list or status accepted.
const JSON_LIMIT: usize = 2 * 1024 * 1024;
/// How much of a refusal is read for its reason.
const REASON_LIMIT: usize = 4 * 1024;
/// The longest reason kept, in characters.
const REASON_CHARS: usize = 160;
/// Ubiquiti's cloud API: the consoles a key reaches, and the connector that
/// passes a request on to one of them. The connector gives each request
/// 25 seconds and allows 100 a minute per console.
const CLOUD: &str = "https://api.ui.com";

/// What a console or ui.com answered when it turned a request down: its
/// HTTP status (0 when no request went out) and its own short reason, when
/// it gave one. The reason is plain text, cut short and without the key.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Answer {
    pub status: u16,
    pub reason: String,
}

impl fmt::Display for Answer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.reason.is_empty() {
            write!(f, "{}", self.status)
        } else {
            write!(f, "{}: {}", self.status, self.reason)
        }
    }
}

impl Answer {
    /// No answer at all: the request could not be made.
    const NONE: Self = Self {
        status: 0,
        reason: String::new(),
    };
}

/// The reason in a refusal's body: the `message`, `error` or `code` of a
/// JSON answer (ui.com's and Protect's), or an HTML page's title. Control
/// characters and runs of spaces are folded, the key is blanked out, and
/// it is cut to `REASON_CHARS`.
fn reason_from(body: &[u8], key: &str) -> String {
    let text = String::from_utf8_lossy(body);
    let found = serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|root| {
            ["message", "error", "code"]
                .iter()
                .find_map(|name| root.get(name)?.as_str().map(str::to_owned))
        })
        .or_else(|| {
            let lower = text.to_ascii_lowercase();
            let start = lower.find("<title>")? + "<title>".len();
            let end = start + lower.get(start..)?.find("</title>")?;
            text.get(start..end).map(str::to_owned)
        })
        .unwrap_or_default();
    let key = key.trim();
    let found = if key.len() >= 8 {
        found.replace(key, "…")
    } else {
        found
    };
    let mut reason = String::new();
    for word in found.split(|c: char| c.is_whitespace() || c.is_control()) {
        if word.is_empty() {
            continue;
        }
        if !reason.is_empty() {
            reason.push(' ');
        }
        reason.push_str(word);
    }
    if reason.chars().count() > REASON_CHARS {
        reason = reason.chars().take(REASON_CHARS - 1).collect();
        reason.push('…');
    }
    reason
}

#[derive(Clone, Debug, thiserror::Error, PartialEq, Eq)]
pub enum Error {
    /// Not a console address Muelle sends a key to (`camera_console`).
    #[error("console address not usable")]
    Address,
    /// An API key with characters a header cannot carry.
    #[error("API key not usable")]
    Key,
    /// The console or the camera did not answer, or answered that it is
    /// down. Worth trying again later.
    #[error("console unreachable")]
    Offline,
    /// The console or ui.com refused the key, or what it may reach.
    #[error("API key refused ({0})")]
    Unauthorized(Answer),
    /// No such camera, or a Protect without the Integration API.
    #[error("not found")]
    NotFound,
    /// The console answered with another certificate than the trusted one.
    /// Nothing was sent to it.
    #[error("console certificate changed")]
    CertificateChanged,
    /// An answer Muelle cannot use.
    #[error("unexpected answer ({0})")]
    Unexpected(Answer),
    /// An answer too large, or not what was asked for.
    #[error("unusable answer")]
    Payload,
}

impl Error {
    /// A short name for the error, as Settings and the log show it.
    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::Address => "address",
            Self::Key => "key",
            Self::Offline => "offline",
            Self::Unauthorized(_) => "unauthorized",
            Self::NotFound => "notFound",
            Self::CertificateChanged => "certificate",
            Self::Unexpected(_) => "unexpected",
            Self::Payload => "payload",
        }
    }

    /// What the server answered, for a refusal or an answer Muelle could
    /// not use.
    #[must_use]
    pub const fn answer(&self) -> Option<&Answer> {
        match self {
            Self::Unauthorized(answer) | Self::Unexpected(answer) => Some(answer),
            _ => None,
        }
    }

    /// A request that could not be made at all.
    const fn unbuilt() -> Self {
        Self::Unexpected(Answer::NONE)
    }

    /// Whether trying again later may work by itself, with nothing changed.
    #[must_use]
    pub const fn passing(&self) -> bool {
        matches!(self, Self::Offline | Self::Unexpected(_) | Self::Payload)
    }
}

/// What the console says about itself.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    #[serde(default)]
    pub application_version: String,
}

/// A camera on the console.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Camera {
    pub id: String,
    #[serde(default)]
    pub name: String,
    /// `CONNECTED`, `CONNECTING` or `DISCONNECTED`.
    #[serde(default)]
    pub state: String,
}

impl Camera {
    #[must_use]
    pub fn connected(&self) -> bool {
        self.state.eq_ignore_ascii_case("CONNECTED")
    }
}

/// A console a ui.com key reaches.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Console {
    /// Its id at ui.com, as `muelle_config::camera_host` keeps it.
    pub id: String,
    /// Its name as the user gave it, or its host name or address.
    pub name: String,
    /// Whether ui.com lists UniFi Protect on it; `None` when it doesn't say.
    pub protect: Option<bool>,
}

/// The consoles in ui.com's list (`GET /v1/hosts`), those with Protect
/// first. Only each one's id is relied on; its name and apps are read from
/// whichever field holds them, so a console still lists if those move.
fn consoles_from(body: &[u8]) -> Result<Vec<Console>, Error> {
    use serde_json::Value;
    let root: Value = serde_json::from_slice(body).map_err(|_| Error::Payload)?;
    let hosts = root
        .get("data")
        .unwrap_or(&root)
        .as_array()
        .ok_or(Error::Payload)?;
    let mut consoles: Vec<Console> = hosts
        .iter()
        .filter_map(|host| {
            let id = host.get("id")?.as_str()?;
            if !muelle_config::camera_host(id) {
                return None;
            }
            let name = [
                "/reportedState/name",
                "/userData/name",
                "/reportedState/hostname",
                "/reportedState/hardware/name",
                "/ipAddress",
            ]
            .iter()
            .filter_map(|path| host.pointer(path)?.as_str())
            .map(muelle_config::camera_name)
            .find(|name| !name.is_empty())
            .unwrap_or_else(|| format!("{}…", id.chars().take(8).collect::<String>()));
            let protect = host
                .pointer("/reportedState/controllers")
                .and_then(Value::as_array)
                .map(|apps| {
                    apps.iter().any(|app| {
                        app.get("name")
                            .and_then(Value::as_str)
                            .is_some_and(|name| name.to_ascii_lowercase().contains("protect"))
                    })
                });
            Some(Console {
                id: id.to_owned(),
                name,
                protect,
            })
        })
        .collect();
    // Stable: ui.com's own order otherwise.
    consoles.sort_by_key(|console| console.protect != Some(true));
    Ok(consoles)
}

/// The camera's live stream in an answer to `rtsps-stream`: the address
/// for `quality` if there is one, otherwise any `rtsps://` address in it.
/// Returned as `rtsps://host:port/alias`, without the `?enableSrtp` Protect
/// adds (Muelle takes the stream over the encrypted connection itself).
fn stream_from(body: &[u8], quality: &str) -> Option<String> {
    use serde_json::Value;
    fn any(value: &Value) -> Option<&str> {
        match value {
            Value::String(text) if text.starts_with("rtsps://") => Some(text),
            Value::Array(items) => items.iter().find_map(any),
            Value::Object(fields) => fields.values().find_map(any),
            _ => None,
        }
    }
    let root: Value = serde_json::from_slice(body).ok()?;
    let found = root
        .get(quality)
        .and_then(Value::as_str)
        .filter(|text| text.starts_with("rtsps://"))
        .or_else(|| any(&root))?;
    let rest = found.strip_prefix("rtsps://")?;
    let rest = rest.split(['?', '#']).next()?;
    let (authority, alias) = rest.split_once('/')?;
    let fine = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_');
    if alias.is_empty() || alias.len() > 128 || !alias.chars().all(fine) {
        return None;
    }
    if authority.is_empty()
        || authority.contains('@')
        || !authority
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '[' | ']' | '-'))
    {
        return None;
    }
    Some(format!("rtsps://{authority}/{alias}"))
}

/// An API key as a header, never shown in a debug print of a request.
fn key_header(key: &str) -> Result<HeaderValue, Error> {
    let key = key.trim();
    if key.is_empty() || key.len() > 512 || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(Error::Key);
    }
    let mut key = HeaderValue::from_str(key).map_err(|_| Error::Key)?;
    key.set_sensitive(true);
    Ok(key)
}

/// A client for api.ui.com: Windows' own trusted certificates, https only,
/// no redirects (the key goes nowhere else), and long enough to wait for
/// the connector's own 25 seconds.
fn cloud_http() -> Result<Http, Error> {
    Http::builder()
        .https_only(true)
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .pool_idle_timeout(Duration::from_secs(90))
        .user_agent(concat!("Muelle/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| Error::unbuilt())
}

/// A snapshot as the console sent it: JPEG bytes, usually.
pub struct Snapshot {
    pub bytes: Vec<u8>,
}

/// One console, reached with one key. Keeps its connection between requests.
pub struct Client {
    http: Http,
    base: String,
    key: HeaderValue,
    seen: Arc<Seen>,
}

impl Client {
    /// `console` as `muelle_config::camera_console` writes it. Blocking:
    /// never call from an async task or the UI thread.
    pub fn new(console: &str, key: &str, trust: Trust) -> Result<Self, Error> {
        let console = muelle_config::camera_console(console).ok_or(Error::Address)?;
        let key = key_header(key)?;
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let seen = Arc::new(Seen::default());
        let verifier = Verifier {
            trust,
            seen: seen.clone(),
            algorithms: provider.signature_verification_algorithms,
        };
        let tls = ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|_| Error::unbuilt())?
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(verifier))
            .with_no_client_auth();
        let http = Http::builder()
            .tls_backend_preconfigured(tls)
            .no_proxy()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(20))
            .pool_idle_timeout(Duration::from_secs(90))
            .user_agent(concat!("Muelle/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|_| Error::unbuilt())?;
        Ok(Self {
            http,
            base: format!("https://{console}/proxy/protect/integration/v1"),
            key,
            seen,
        })
    }

    /// A console anywhere, through ui.com's cloud connector: `host` is its
    /// id there (`consoles`), and `key` one made at unifi.ui.com. Blocking,
    /// as `new` is.
    pub fn cloud(host: &str, key: &str) -> Result<Self, Error> {
        if !muelle_config::camera_host(host) {
            return Err(Error::Address);
        }
        Ok(Self {
            http: cloud_http()?,
            base: format!("{CLOUD}/v1/connector/consoles/{host}/protect/integration/v1"),
            key: key_header(key)?,
            seen: Arc::default(),
        })
    }

    /// The consoles a ui.com key reaches; also proves the key works.
    pub fn consoles(key: &str) -> Result<Vec<Console>, Error> {
        let client = Self {
            http: cloud_http()?,
            base: format!("{CLOUD}/v1"),
            key: key_header(key)?,
            seen: Arc::default(),
        };
        let (_, body) = client.get("/hosts", "application/json", JSON_LIMIT)?;
        consoles_from(&body)
    }

    /// The certificate the console answered with last, to be trusted from
    /// now on after a first connection.
    #[must_use]
    pub fn certificate(&self) -> Option<Fingerprint> {
        *self
            .seen
            .certificate
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The console's Protect version; also proves the key works.
    pub fn info(&self) -> Result<Info, Error> {
        let (_, body) = self.get("/meta/info", "application/json", JSON_LIMIT)?;
        serde_json::from_slice(&body).map_err(|_| Error::Payload)
    }

    /// The cameras on the console, in its order. A camera with an id Muelle
    /// would not send back is left out.
    pub fn cameras(&self) -> Result<Vec<Camera>, Error> {
        let (_, body) = self.get("/cameras", "application/json", JSON_LIMIT)?;
        let cameras: Vec<Camera> = serde_json::from_slice(&body).map_err(|_| Error::Payload)?;
        Ok(cameras
            .into_iter()
            .filter(|camera| muelle_config::camera_id(&camera.id))
            .map(|camera| Camera {
                name: muelle_config::camera_name(&camera.name),
                ..camera
            })
            .collect())
    }

    /// The camera's picture now, at the console's standard size.
    pub fn snapshot(&self, camera: &str) -> Result<Snapshot, Error> {
        if !muelle_config::camera_id(camera) {
            return Err(Error::NotFound);
        }
        let (kind, bytes) = self.get(
            &format!("/cameras/{camera}/snapshot"),
            "image/jpeg, image/*",
            SNAPSHOT_LIMIT,
        )?;
        if !kind.starts_with("image/") || bytes.is_empty() {
            return Err(Error::Payload);
        }
        Ok(Snapshot { bytes })
    }

    /// The address of the camera's secure live stream (RTSPS) at `quality`
    /// (`high`, `medium` or `low`), switching that stream on in Protect when
    /// it is off. The address is a secret: whoever has it can watch, so it
    /// is never logged or stored.
    pub fn stream(&self, camera: &str, quality: &str) -> Result<String, Error> {
        if !muelle_config::camera_id(camera) {
            return Err(Error::NotFound);
        }
        let path = format!("/cameras/{camera}/rtsps-stream");
        match self.get(&path, "application/json", JSON_LIMIT) {
            Ok((_, body)) => {
                if let Some(address) = stream_from(&body, quality) {
                    return Ok(address);
                }
            }
            // Protect answers "not found" for a camera with no stream on.
            Err(Error::NotFound) => {}
            Err(error) => return Err(error),
        }
        let ask = serde_json::json!({ "qualities": [quality] }).to_string();
        let (_, body) = self.send(
            Method::POST,
            &path,
            "application/json",
            Some(ask.into_bytes()),
            JSON_LIMIT,
        )?;
        stream_from(&body, quality).ok_or(Error::Payload)
    }

    /// The answer's type and body, at most `limit` bytes of it.
    fn get(&self, path: &str, accept: &str, limit: usize) -> Result<(String, Vec<u8>), Error> {
        self.send(Method::GET, path, accept, None, limit)
    }

    fn send(
        &self,
        method: Method,
        path: &str,
        accept: &str,
        body: Option<Vec<u8>>,
        limit: usize,
    ) -> Result<(String, Vec<u8>), Error> {
        let mut request = self
            .http
            .request(method, format!("{}{path}", self.base))
            .header("X-API-KEY", self.key.clone())
            .header(ACCEPT, accept);
        if let Some(body) = body {
            request = request.header(CONTENT_TYPE, "application/json").body(body);
        }
        let response = request.send().map_err(|_| self.failure())?;
        let status = response.status();
        if !status.is_success() {
            let answer = || {
                let mut said = Vec::new();
                let _ = response.take(REASON_LIMIT as u64).read_to_end(&mut said);
                Answer {
                    status: status.as_u16(),
                    reason: reason_from(&said, self.key.to_str().unwrap_or_default()),
                }
            };
            return Err(match status {
                StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Error::Unauthorized(answer()),
                StatusCode::NOT_FOUND => Error::NotFound,
                // The console is there but the camera or Protect is not, or
                // it is busy: as good as offline for now.
                StatusCode::TOO_MANY_REQUESTS | StatusCode::REQUEST_TIMEOUT => Error::Offline,
                status if status.is_server_error() => Error::Offline,
                _ => Error::Unexpected(answer()),
            });
        }
        let kind = response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|kind| kind.to_str().ok())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let mut body = Vec::new();
        response
            .take(limit as u64 + 1)
            .read_to_end(&mut body)
            .map_err(|_| self.failure())?;
        if body.len() > limit {
            return Err(Error::Payload);
        }
        Ok((kind, body))
    }

    /// What a request that got no answer means.
    fn failure(&self) -> Error {
        if self.seen.refused.load(Ordering::Acquire) {
            Error::CertificateChanged
        } else {
            Error::Offline
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOST: &str = "900A6F00301100000000074A6BA90000000007A3387E0000000063EC9853:123456789";

    #[test]
    fn cloud_requests_go_to_that_console_through_the_connector() -> Result<(), Error> {
        let client = Client::cloud(HOST, " key-from-ui.com ")?;
        assert_eq!(
            client.base,
            format!("https://api.ui.com/v1/connector/consoles/{HOST}/protect/integration/v1")
        );
        // Nothing that could point the key at another endpoint.
        for host in ["", "..", "../hosts", "a/b", "a?b", "a%2Fb"] {
            assert_eq!(
                Client::cloud(host, "key").err(),
                Some(Error::Address),
                "{host}"
            );
        }
        for key in ["", "  ", "two words", "line\nbreak"] {
            assert_eq!(Client::cloud(HOST, key).err(), Some(Error::Key), "{key:?}");
        }
        Ok(())
    }

    #[test]
    fn a_refusal_keeps_its_own_short_reason_without_the_key() {
        let key = "abcdefgh12345678";
        assert_eq!(
            reason_from(
                br#"{"code":"forbidden","httpStatusCode":403,"message":"insufficient permissions","traceId":"x"}"#,
                key
            ),
            "insufficient permissions"
        );
        assert_eq!(
            reason_from(br#"{"error":"Unauthorized"}"#, key),
            "Unauthorized"
        );
        assert_eq!(
            reason_from(
                b"<html><head><TITLE>Bad\n  gateway</TITLE></head></html>",
                key
            ),
            "Bad gateway"
        );
        assert_eq!(
            reason_from(br#"{"message":"key abcdefgh12345678 unknown"}"#, key),
            "key … unknown"
        );
        assert_eq!(reason_from(b"", key), "");
        assert_eq!(reason_from(b"\xff\xfe", key), "");
        let long = format!(r#"{{"message":"{}"}}"#, "x".repeat(500));
        assert_eq!(
            reason_from(long.as_bytes(), key).chars().count(),
            REASON_CHARS
        );
        let answer = Answer {
            status: 403,
            reason: "insufficient permissions".to_owned(),
        };
        assert_eq!(answer.to_string(), "403: insufficient permissions");
        assert_eq!(Error::Unauthorized(answer.clone()).answer(), Some(&answer));
        assert_eq!(Answer::NONE.to_string(), "0");
    }

    #[test]
    fn the_stream_address_is_the_asked_quality_without_its_query() {
        let body = br#"{"high":"rtsps://192.168.1.1:7441/HiGh123?enableSrtp","medium":"rtsps://192.168.1.1:7441/Med_456-x?enableSrtp","low":null}"#;
        assert_eq!(
            stream_from(body, "medium").as_deref(),
            Some("rtsps://192.168.1.1:7441/Med_456-x")
        );
        // Another quality when the asked one is missing.
        assert_eq!(
            stream_from(body, "low").as_deref(),
            Some("rtsps://192.168.1.1:7441/HiGh123")
        );
        assert_eq!(
            stream_from(
                br#"{"streams":[{"url":"rtsps://[fd00::1]:7441/abc"}]}"#,
                "medium"
            )
            .as_deref(),
            Some("rtsps://[fd00::1]:7441/abc")
        );
        for body in [
            br#"{"medium":"rtsp://192.168.1.1:7447/abc"}"#.as_slice(),
            br#"{"medium":"rtsps://user@evil:7441/abc"}"#,
            br#"{"medium":"rtsps://192.168.1.1:7441/../x"}"#,
            br#"{"medium":"rtsps://192.168.1.1:7441/"}"#,
            br#"{"medium":null}"#,
            b"<html>",
        ] {
            assert_eq!(stream_from(body, "medium"), None);
        }
    }

    #[test]
    fn consoles_list_with_protect_first_and_a_readable_name() -> Result<(), Error> {
        let body = format!(
            r#"{{"data":[
                {{"id":"nvr:1","reportedState":{{"hostname":"gateway","controllers":[{{"name":"network"}}]}}}},
                {{"id":"{HOST}","ipAddress":"203.0.113.9","reportedState":{{"name":"Home","hostname":"udm","controllers":[{{"name":"network"}},{{"name":"protect"}}]}}}},
                {{"id":"bare:2"}},
                {{"id":"../hosts","reportedState":{{"name":"Trap"}}}},
                {{"name":"no id"}}
            ],"httpStatusCode":200,"traceId":"x"}}"#
        );
        let consoles = consoles_from(body.as_bytes())?;
        assert_eq!(
            consoles,
            [
                Console {
                    id: HOST.to_owned(),
                    name: "Home".to_owned(),
                    protect: Some(true)
                },
                Console {
                    id: "nvr:1".to_owned(),
                    name: "gateway".to_owned(),
                    protect: Some(false)
                },
                Console {
                    id: "bare:2".to_owned(),
                    name: "bare:2…".to_owned(),
                    protect: None
                },
            ]
        );
        // A bare list reads the same; anything else is not a list.
        assert_eq!(
            consoles_from(br#"[{"id":"a:1","ipAddress":"198.51.100.2"}]"#)?[0].name,
            "198.51.100.2"
        );
        assert_eq!(consoles_from(br#"{"data":{}}"#).err(), Some(Error::Payload));
        assert_eq!(consoles_from(b"<html>").err(), Some(Error::Payload));
        Ok(())
    }
}
