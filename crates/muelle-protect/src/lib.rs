//! A UniFi Protect console, as the Dock's camera card and Settings ask it:
//! its cameras and their snapshots, through Protect's official Integration
//! API (`/proxy/protect/integration/v1`) with an API key from the console.
//!
//! The key only ever goes to the console the user connected to: see
//! `Trust`. Neither it nor a snapshot is written anywhere by this crate.

mod trust;

use std::{
    io::Read,
    sync::{Arc, atomic::Ordering},
    time::Duration,
};

use reqwest::{
    StatusCode,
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

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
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
    /// The console refused the key.
    #[error("API key refused")]
    Unauthorized,
    /// No such camera, or a Protect without the Integration API.
    #[error("not found")]
    NotFound,
    /// The console answered with another certificate than the trusted one.
    /// Nothing was sent to it.
    #[error("console certificate changed")]
    CertificateChanged,
    /// An answer Muelle cannot use.
    #[error("unexpected answer ({0})")]
    Unexpected(u16),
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
            Self::Unauthorized => "unauthorized",
            Self::NotFound => "notFound",
            Self::CertificateChanged => "certificate",
            Self::Unexpected(_) => "unexpected",
            Self::Payload => "payload",
        }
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
        let key = key.trim();
        if key.is_empty() || key.len() > 512 || !key.bytes().all(|b| b.is_ascii_graphic()) {
            return Err(Error::Key);
        }
        let mut key = HeaderValue::from_str(key).map_err(|_| Error::Key)?;
        // Never shown in a debug print of a request.
        key.set_sensitive(true);
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let seen = Arc::new(Seen::default());
        let verifier = Verifier {
            trust,
            seen: seen.clone(),
            algorithms: provider.signature_verification_algorithms,
        };
        let tls = ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|_| Error::Unexpected(0))?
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
            .map_err(|_| Error::Unexpected(0))?;
        Ok(Self {
            http,
            base: format!("https://{console}/proxy/protect/integration/v1"),
            key,
            seen,
        })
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

    /// The answer's type and body, at most `limit` bytes of it.
    fn get(&self, path: &str, accept: &str, limit: usize) -> Result<(String, Vec<u8>), Error> {
        let response = self
            .http
            .get(format!("{}{path}", self.base))
            .header("X-API-KEY", self.key.clone())
            .header(ACCEPT, accept)
            .send()
            .map_err(|_| self.failure())?;
        let status = response.status();
        if !status.is_success() {
            return Err(match status {
                StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Error::Unauthorized,
                StatusCode::NOT_FOUND => Error::NotFound,
                // The console is there but the camera or Protect is not, or
                // it is busy: as good as offline for now.
                StatusCode::TOO_MANY_REQUESTS | StatusCode::REQUEST_TIMEOUT => Error::Offline,
                status if status.is_server_error() => Error::Offline,
                status => Error::Unexpected(status.as_u16()),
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
