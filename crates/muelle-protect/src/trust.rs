//! Which console is trusted. A console signs its own certificate, so no
//! authority vouches for it: what is trusted is the certificate itself, by
//! its SHA-256, taken the first time the user connects (as SSH does).

use sha2::{Digest, Sha256};
use std::{
    fmt,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use rustls::{
    CertificateError, DigitallySignedStruct, Error as TlsError, SignatureScheme,
    client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
    crypto::{WebPkiSupportedAlgorithms, verify_tls12_signature, verify_tls13_signature},
    pki_types::{CertificateDer, ServerName, UnixTime},
};

/// The SHA-256 of a certificate as the console sends it.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Fingerprint(pub [u8; 32]);

impl Fingerprint {
    #[must_use]
    pub fn of(certificate: &[u8]) -> Self {
        Self(Sha256::digest(certificate).into())
    }

    /// From 64 hex digits, as kept in the settings file.
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        if text.len() != 64 || !text.is_ascii() {
            return None;
        }
        let mut bytes = [0; 32];
        for (byte, pair) in bytes.iter_mut().zip(text.as_bytes().chunks(2)) {
            let pair = std::str::from_utf8(pair).ok()?;
            *byte = u8::from_str_radix(pair, 16).ok()?;
        }
        Some(Self(bytes))
    }

    /// 64 lowercase hex digits, as kept in the settings file.
    #[must_use]
    pub fn hex(&self) -> String {
        self.0.iter().map(|byte| format!("{byte:02x}")).collect()
    }

    /// Uppercase pairs between colons, as certificate viewers show it.
    #[must_use]
    pub fn grouped(&self) -> String {
        self.0
            .iter()
            .map(|byte| format!("{byte:02X}"))
            .collect::<Vec<_>>()
            .join(":")
    }
}

impl fmt::Debug for Fingerprint {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Fingerprint({})", self.hex())
    }
}

/// How to treat the console's certificate.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trust {
    /// Whatever it is: only when the user connects in Settings, who then
    /// keeps what was met (`Client::certificate`).
    FirstUse,
    /// Only this one. Another stops the connection before any request, so
    /// the API key is never sent to it.
    Pinned(Fingerprint),
}

/// What the last handshakes met, shared with the client.
#[derive(Debug, Default)]
pub(crate) struct Seen {
    pub(crate) certificate: Mutex<Option<Fingerprint>>,
    pub(crate) refused: AtomicBool,
}

#[derive(Debug)]
pub(crate) struct Verifier {
    pub(crate) trust: Trust,
    pub(crate) seen: Arc<Seen>,
    pub(crate) algorithms: WebPkiSupportedAlgorithms,
}

impl ServerCertVerifier for Verifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        let met = Fingerprint::of(end_entity.as_ref());
        *self
            .seen
            .certificate
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(met);
        match self.trust {
            Trust::Pinned(pinned) if pinned != met => {
                self.seen.refused.store(true, Ordering::Release);
                Err(TlsError::InvalidCertificate(
                    CertificateError::ApplicationVerificationFailure,
                ))
            }
            // The name and dates are not checked: the certificate itself is
            // what is trusted, and consoles name theirs as they please.
            _ => Ok(ServerCertVerified::assertion()),
        }
    }

    // The handshake must still be signed with that certificate's key.
    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls12_signature(message, cert, dss, &self.algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls13_signature(message, cert, dss, &self.algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.algorithms.supported_schemes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fingerprint_reads_back_as_written() {
        let print = Fingerprint::of(b"certificate");
        assert_eq!(Fingerprint::parse(&print.hex()), Some(print));
        assert_eq!(Fingerprint::parse(&print.hex().to_uppercase()), Some(print));
        assert_eq!(print.hex().len(), 64);
        assert!(muelle_config::camera_certificate(&print.hex()));
        let grouped = print.grouped();
        assert_eq!(grouped.split(':').count(), 32);
        assert_eq!(grouped, grouped.to_uppercase());
        for text in ["", "zz", &"0".repeat(63), &"0".repeat(65), &"é".repeat(32)] {
            assert_eq!(Fingerprint::parse(text), None, "{text}");
        }
    }
}
