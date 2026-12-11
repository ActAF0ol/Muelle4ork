//! A stand-in console on 127.0.0.1 with a self-signed certificate, as real
//! consoles have, answering a few requests the way Protect does.

use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    sync::{Arc, Mutex},
    thread,
};

use muelle_protect::{Client, Error, Fingerprint, Trust};
use rustls::{
    ServerConfig, ServerConnection, StreamOwned,
    pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject},
};

const CERT: &[u8] = include_bytes!("fixtures/console-cert.pem");
const KEY: &[u8] = include_bytes!("fixtures/console-key.pem");
const API_KEY: &str = "test-key_0123456789";
const CAMERA: &str = "65b2c1f0a1b2c3d4e5f60718";

/// The requests the console got, as `METHOD path key`.
type Log = Arc<Mutex<Vec<String>>>;

struct Console {
    address: String,
    log: Log,
    certificate: Fingerprint,
}

fn certificate() -> Result<CertificateDer<'static>, Box<dyn std::error::Error>> {
    Ok(CertificateDer::from_pem_slice(CERT)?)
}

/// Serves each connection on its own thread until the test ends.
fn console() -> Result<Console, Box<dyn std::error::Error>> {
    let certificate = certificate()?;
    let fingerprint = Fingerprint::of(certificate.as_ref());
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let config = Arc::new(
        ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()?
            .with_no_client_auth()
            .with_single_cert(vec![certificate], PrivateKeyDer::from_pem_slice(KEY)?)?,
    );
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let address = format!("127.0.0.1:{}", listener.local_addr()?.port());
    let log = Log::default();
    let served = log.clone();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (config, log) = (config.clone(), served.clone());
            thread::spawn(move || serve(stream, config, &log));
        }
    });
    Ok(Console {
        address,
        log,
        certificate: fingerprint,
    })
}

fn serve(stream: TcpStream, config: Arc<ServerConfig>, log: &Log) {
    let Ok(connection) = ServerConnection::new(config) else {
        return;
    };
    let mut tls = StreamOwned::new(connection, stream);
    loop {
        let mut reader = BufReader::new(&mut tls);
        let mut request = String::new();
        if reader.read_line(&mut request).unwrap_or(0) == 0 {
            return;
        }
        let mut key = String::new();
        let mut length = 0usize;
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap_or(0) == 0 {
                return;
            }
            let line = line.trim_end();
            if line.is_empty() {
                break;
            }
            if let Some((name, value)) = line.split_once(':') {
                if name.eq_ignore_ascii_case("x-api-key") {
                    key = value.trim().to_owned();
                } else if name.eq_ignore_ascii_case("content-length") {
                    length = value.trim().parse().unwrap_or(0);
                }
            }
        }
        let mut sent = vec![0; length.min(4096)];
        if std::io::Read::read_exact(&mut reader, &mut sent).is_err() {
            return;
        }
        let mut words = request.split_whitespace();
        let (method, path) = (words.next().unwrap_or(""), words.next().unwrap_or(""));
        if let Ok(mut log) = log.lock() {
            let sent = String::from_utf8_lossy(&sent);
            log.push(
                format!("{method} {path} {key} {sent}")
                    .trim_end()
                    .to_owned(),
            );
        }
        let stream = format!("/proxy/protect/integration/v1/cameras/{CAMERA}/rtsps-stream");
        let (status, kind, body): (&str, &str, Vec<u8>) = if key != API_KEY {
            (
                "401 Unauthorized",
                "application/json",
                br#"{"error":"Unauthorized"}"#.to_vec(),
            )
        } else {
            match path {
                p if p == stream && method == "GET" => (
                    "200 OK",
                    "application/json",
                    br#"{"high":null,"medium":null,"low":null}"#.to_vec(),
                ),
                p if p == stream && method == "POST" => (
                    "200 OK",
                    "application/json",
                    br#"{"medium":"rtsps://192.168.1.1:7441/Ab12Cd34?enableSrtp"}"#.to_vec(),
                ),
                "/proxy/protect/integration/v1/cameras/abc/rtsps-stream" => (
                    "403 Forbidden",
                    "application/json",
                    br#"{"error":"forbidden","message":"insufficient permissions"}"#.to_vec(),
                ),
                "/proxy/protect/integration/v1/meta/info" => (
                    "200 OK",
                    "application/json",
                    br#"{"applicationVersion":"6.0.53"}"#.to_vec(),
                ),
                "/proxy/protect/integration/v1/cameras" => (
                    "200 OK",
                    "application/json; charset=utf-8",
                    format!(
                        r#"[{{"id":"{CAMERA}","name":" Front\ndoor ","state":"CONNECTED","modelKey":"camera"}},{{"id":"../../x","name":"Odd"}},{{"id":"abc","name":"Garage","state":"DISCONNECTED"}}]"#
                    )
                    .into_bytes(),
                ),
                p if p == format!("/proxy/protect/integration/v1/cameras/{CAMERA}/snapshot") => {
                    ("200 OK", "image/jpeg", vec![0xFF, 0xD8, 0xFF, 0xD9])
                }
                "/proxy/protect/integration/v1/cameras/abc/snapshot" => (
                    "503 Service Unavailable",
                    "application/json",
                    b"{}".to_vec(),
                ),
                "/proxy/protect/integration/v1/cameras/html/snapshot" => {
                    ("200 OK", "text/html", b"<html></html>".to_vec())
                }
                _ => ("404 Not Found", "application/json", b"{}".to_vec()),
            }
        };
        let head = format!(
            "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\n\r\n",
            body.len()
        );
        if tls.write_all(head.as_bytes()).is_err() || tls.write_all(&body).is_err() {
            return;
        }
        let _ = tls.flush();
    }
}

fn requests(console: &Console) -> Vec<String> {
    console
        .log
        .lock()
        .map(|log| log.clone())
        .unwrap_or_default()
}

#[test]
fn first_use_meets_the_console_and_remembers_its_certificate()
-> Result<(), Box<dyn std::error::Error>> {
    let console = console()?;
    let client = Client::new(&console.address, API_KEY, Trust::FirstUse)?;
    assert_eq!(client.certificate(), None);
    let info = client.info()?;
    assert_eq!(info.application_version, "6.0.53");
    assert_eq!(client.certificate(), Some(console.certificate));
    Ok(())
}

#[test]
fn a_trusted_console_lists_its_cameras_and_hands_out_snapshots()
-> Result<(), Box<dyn std::error::Error>> {
    let console = console()?;
    let client = Client::new(
        &format!("https://{}/", console.address),
        API_KEY,
        Trust::Pinned(console.certificate),
    )?;
    let cameras = client.cameras()?;
    let names: Vec<(&str, &str, bool)> = cameras
        .iter()
        .map(|c| (c.id.as_str(), c.name.as_str(), c.connected()))
        .collect();
    assert_eq!(
        names,
        [(CAMERA, "Front door", true), ("abc", "Garage", false)],
        "an id Muelle would not send back is left out"
    );
    assert_eq!(client.snapshot(CAMERA)?.bytes, [0xFF, 0xD8, 0xFF, 0xD9]);
    // The camera is offline: Protect answers, but without a picture.
    assert_eq!(client.snapshot("abc").err(), Some(Error::Offline));
    assert_eq!(client.snapshot("gone").err(), Some(Error::NotFound));
    assert_eq!(client.snapshot("html").err(), Some(Error::Payload));
    // Never sent: not an id the console gave.
    let before = requests(&console).len();
    assert_eq!(client.snapshot("../meta").err(), Some(Error::NotFound));
    assert_eq!(requests(&console).len(), before);
    Ok(())
}

#[test]
fn another_certificate_stops_the_connection_before_the_key_is_sent()
-> Result<(), Box<dyn std::error::Error>> {
    let console = console()?;
    let other = Fingerprint([7; 32]);
    let client = Client::new(&console.address, API_KEY, Trust::Pinned(other))?;
    assert_eq!(client.info().err(), Some(Error::CertificateChanged));
    assert_eq!(
        client.snapshot(CAMERA).err(),
        Some(Error::CertificateChanged)
    );
    assert_eq!(client.certificate(), Some(console.certificate));
    assert!(
        requests(&console).is_empty(),
        "no request, so no key, may reach a console with another certificate"
    );
    Ok(())
}

#[test]
fn a_refused_key_reads_as_unauthorized() -> Result<(), Box<dyn std::error::Error>> {
    let console = console()?;
    let client = Client::new(
        &console.address,
        "wrong-key",
        Trust::Pinned(console.certificate),
    )?;
    let refused = Error::Unauthorized(muelle_protect::Answer {
        status: 401,
        reason: "Unauthorized".to_owned(),
    });
    assert_eq!(client.cameras().err(), Some(refused.clone()));
    assert!(!refused.passing());
    Ok(())
}

#[test]
fn a_live_stream_is_switched_on_when_protect_has_none_yet() -> Result<(), Box<dyn std::error::Error>>
{
    let console = console()?;
    let client = Client::new(
        &console.address,
        API_KEY,
        Trust::Pinned(console.certificate),
    )?;
    assert_eq!(
        client.stream(CAMERA, "medium")?,
        "rtsps://192.168.1.1:7441/Ab12Cd34"
    );
    let asked = requests(&console);
    assert_eq!(asked.len(), 2);
    assert!(asked[0].starts_with(&format!(
        "GET /proxy/protect/integration/v1/cameras/{CAMERA}/rtsps-stream "
    )));
    assert!(
        asked[1].ends_with(r#"{"qualities":["medium"]}"#),
        "{}",
        asked[1]
    );
    assert_eq!(
        client.stream("abc", "medium").err(),
        Some(Error::Unauthorized(muelle_protect::Answer {
            status: 403,
            reason: "insufficient permissions".to_owned(),
        }))
    );
    assert_eq!(client.stream("../x", "medium").err(), Some(Error::NotFound));
    Ok(())
}

#[test]
fn nobody_answering_reads_as_offline_and_is_worth_retrying()
-> Result<(), Box<dyn std::error::Error>> {
    // A port that was free a moment ago, now closed.
    let port = TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
    let client = Client::new(&format!("127.0.0.1:{port}"), API_KEY, Trust::FirstUse)?;
    let error = client.info().err();
    assert_eq!(error, Some(Error::Offline));
    assert!(Error::Offline.passing());
    Ok(())
}

#[test]
fn addresses_and_keys_that_cannot_be_used_are_refused_up_front() {
    for address in ["http://192.168.1.1", "", "user@host"] {
        assert_eq!(
            Client::new(address, API_KEY, Trust::FirstUse).err(),
            Some(Error::Address),
            "{address}"
        );
    }
    for key in ["", "   ", "with space", "line\nbreak", "ключ"] {
        assert_eq!(
            Client::new("192.168.1.1", key, Trust::FirstUse).err(),
            Some(Error::Key),
            "{key:?}"
        );
    }
}
