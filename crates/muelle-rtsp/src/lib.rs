//! Live video from a camera on the local network: its RTSPS stream (RTSP
//! over TLS, the video carried in the same connection, RFC 2326 §10.12),
//! H.264 only, as whole pictures for a decoder (`AccessUnit`).
//!
//! UniFi Protect hands out an address like
//! `rtsps://192.168.1.1:7441/<alias>?enableSrtp`, its alias a secret that
//! is the stream's only key. The console's certificate is its own,
//! self-signed: any certificate is taken, the handshake still checked, so
//! the stream is only ever asked of an address on a private network
//! (`target`), never one on the internet. Nothing here logs the address.

mod base64;
pub mod h264;
mod sdp;
mod tls;

use std::{
    io::{ErrorKind, Read, Write},
    net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use rustls::{ClientConnection, StreamOwned, pki_types::ServerName};

pub use h264::AccessUnit;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(4);
/// How long an answer may take while starting.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(6);
/// How often a wait looks at the stop flag.
const POLL: Duration = Duration::from_millis(250);
/// No video for this long: the stream is gone.
const SILENCE: Duration = Duration::from_secs(10);
/// The most an answer's head or body may be.
const HEAD_LIMIT: usize = 16 * 1024;
const BODY_LIMIT: usize = 64 * 1024;
/// Bytes that are neither an answer nor a packet, skipped before giving up.
const JUNK_LIMIT: usize = 1024 * 1024;
/// RTSPS's own port, when the address names none.
const DEFAULT_PORT: u16 = 322;

#[derive(Clone, Debug, thiserror::Error, PartialEq, Eq)]
pub enum Error {
    /// Not an `rtsps://` address on a private network.
    #[error("stream address not usable")]
    Address,
    /// Nobody answered, the connection broke, or the video stopped coming.
    #[error("stream unreachable")]
    Offline,
    /// The camera answered a request with this status.
    #[error("stream refused ({0})")]
    Refused(u16),
    /// No video Muelle plays: another codec, or none.
    #[error("stream not supported ({0})")]
    Unsupported(&'static str),
    /// An answer that isn't RTSP, or not what was asked.
    #[error("unexpected answer")]
    Protocol,
    /// Asked to stop.
    #[error("stopped")]
    Stopped,
}

/// Whether `ip` is on a private network: RFC 1918, carrier-grade NAT (as
/// VPNs use), link-local, loopback, or IPv6's unique-local and link-local.
#[must_use]
pub fn private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || (a == 100 && b & 0xC0 == 64)
        }
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            v6.is_loopback()
                || first & 0xFE00 == 0xFC00
                || first & 0xFFC0 == 0xFE80
                || v6
                    .to_ipv4_mapped()
                    .is_some_and(|v4| private(IpAddr::V4(v4)))
        }
    }
}

/// Where a stream is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Target {
    host: String,
    addresses: Vec<SocketAddr>,
    /// The address as requests name it: without its query.
    url: String,
}

/// The stream at `address`, if it's an `rtsps://` address whose host is
/// on a private network. A name is looked up, and every address it has
/// must be private. Blocking while a name is looked up.
pub fn target(address: &str) -> Result<Target, Error> {
    let rest = address
        .trim()
        .strip_prefix("rtsps://")
        .ok_or(Error::Address)?;
    let rest = rest.split(['?', '#']).next().unwrap_or_default();
    let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
    if authority.is_empty() || authority.contains('@') || path.contains("..") {
        return Err(Error::Address);
    }
    let (host, port) = match authority.strip_prefix('[') {
        Some(bracketed) => {
            let (host, after) = bracketed.split_once(']').ok_or(Error::Address)?;
            let port = match after {
                "" => None,
                after => Some(after.strip_prefix(':').ok_or(Error::Address)?),
            };
            (host, port)
        }
        None => match authority.rsplit_once(':') {
            Some((host, port)) => (host, Some(port)),
            None => (authority, None),
        },
    };
    let port = match port {
        Some(port) => port.parse().map_err(|_| Error::Address)?,
        None => DEFAULT_PORT,
    };
    let addresses: Vec<SocketAddr> = match host.parse::<IpAddr>() {
        Ok(ip) => vec![SocketAddr::new(ip, port)],
        Err(_) => {
            if host.is_empty()
                || !host
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'))
            {
                return Err(Error::Address);
            }
            (host, port)
                .to_socket_addrs()
                .map_err(|_| Error::Offline)?
                .collect()
        }
    };
    if addresses.is_empty() || !addresses.iter().all(|a| private(a.ip())) {
        return Err(Error::Address);
    }
    Ok(Target {
        host: host.to_owned(),
        addresses,
        url: format!("rtsps://{authority}/{path}"),
    })
}

/// What the stream is, once it plays.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stream {
    /// The picture's size, from its SPS; 1280×720 when that can't be read
    /// before the first picture.
    pub width: u32,
    pub height: u32,
}

type Tls = StreamOwned<ClientConnection, TcpStream>;

struct Answer {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Answer {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }

    fn ok(self) -> Result<Self, Error> {
        if (200..300).contains(&self.status) {
            Ok(self)
        } else {
            Err(Error::Refused(self.status))
        }
    }
}

enum Item {
    Answer(Answer),
    Packet(u8, Vec<u8>),
}

/// A playing stream. Dropping it ends it: TEARDOWN, then the connection
/// closes.
pub struct Session {
    tls: Tls,
    buffer: Vec<u8>,
    junk: usize,
    sequence: u32,
    /// The URL PLAY and TEARDOWN name.
    url: String,
    session: Option<String>,
    keepalive: Duration,
    last_keepalive: Instant,
    last_video: Instant,
    channel: u8,
    video: h264::Depacketizer,
}

impl Session {
    /// Connects to `address` and starts its video. Blocking, at most some
    /// seconds; returns early with `Stopped` once `stop` is set.
    pub fn open(address: &str, stop: &AtomicBool) -> Result<(Self, Stream), Error> {
        if stop.load(Ordering::Relaxed) {
            return Err(Error::Stopped);
        }
        let target = target(address)?;
        let tcp = connect(&target.addresses)?;
        let _ = tcp.set_nodelay(true);
        tcp.set_read_timeout(Some(POLL))
            .and_then(|()| tcp.set_write_timeout(Some(Duration::from_secs(5))))
            .map_err(|_| Error::Offline)?;
        let name = match target.host.parse::<IpAddr>() {
            Ok(ip) => ServerName::IpAddress(ip.into()),
            Err(_) => ServerName::try_from(target.host.clone()).map_err(|_| Error::Address)?,
        };
        let config = tls::config().ok_or(Error::Protocol)?;
        let connection =
            ClientConnection::new(Arc::new(config), name).map_err(|_| Error::Protocol)?;
        let mut session = Self {
            tls: StreamOwned::new(connection, tcp),
            buffer: Vec::new(),
            junk: 0,
            sequence: 0,
            url: target.url.clone(),
            session: None,
            keepalive: Duration::from_secs(25),
            last_keepalive: Instant::now(),
            last_video: Instant::now(),
            channel: 0,
            video: h264::Depacketizer::new(96, 90_000, &[]),
        };
        session.handshake(stop)?;
        // Some servers want to be asked what they can do first; the
        // answer itself changes nothing.
        if let Err(error @ (Error::Offline | Error::Stopped | Error::Protocol)) =
            session.request("OPTIONS", &target.url, &[], stop)
        {
            return Err(error);
        }
        let described = session
            .request(
                "DESCRIBE",
                &target.url,
                &[("Accept", "application/sdp")],
                stop,
            )?
            .ok()?;
        let base = described
            .header("Content-Base")
            .or_else(|| described.header("Content-Location"))
            .map(str::trim)
            .filter(|base| {
                let lower = base.to_ascii_lowercase();
                lower.starts_with("rtsp://") || lower.starts_with("rtsps://")
            })
            .unwrap_or(&target.url)
            .to_owned();
        let sdp = std::str::from_utf8(&described.body).map_err(|_| Error::Protocol)?;
        let description = sdp::describe(sdp)?;
        let video = &description.video;
        let setup = session
            .request(
                "SETUP",
                &sdp::resolve(&base, &video.control),
                &[("Transport", "RTP/AVP/TCP;unicast;interleaved=0-1")],
                stop,
            )?
            .ok()?;
        let header = setup.header("Session").ok_or(Error::Protocol)?;
        let (id, timeout) = session_header(header).ok_or(Error::Protocol)?;
        session.session = Some(id);
        session.keepalive = (timeout / 2).clamp(Duration::from_secs(5), Duration::from_secs(30));
        session.channel = setup.header("Transport").and_then(interleaved).unwrap_or(0);
        session.video =
            h264::Depacketizer::new(video.payload_type, video.clock_rate, &video.parameter_sets);
        session.url = sdp::resolve(&base, description.control.as_deref().unwrap_or("*"));
        let url = session.url.clone();
        session
            .request("PLAY", &url, &[("Range", "npt=0.000-")], stop)?
            .ok()?;
        let now = Instant::now();
        (session.last_keepalive, session.last_video) = (now, now);
        let (width, height) = session
            .video
            .sps()
            .and_then(h264::dimensions)
            .unwrap_or((1280, 720));
        Ok((session, Stream { width, height }))
    }

    /// The next whole picture. Blocking until one comes; `Offline` after
    /// `SILENCE` without video, `Stopped` once `stop` is set.
    pub fn next(&mut self, stop: &AtomicBool) -> Result<AccessUnit, Error> {
        loop {
            if let Some(unit) = self.video.pop() {
                return Ok(unit);
            }
            if let Some(item) = self.take()? {
                if let Item::Packet(channel, packet) = item {
                    self.packet(channel, &packet);
                }
                // An answer now is to a keepalive: nothing to do.
                continue;
            }
            if self.last_video.elapsed() >= SILENCE {
                return Err(Error::Offline);
            }
            if self.last_keepalive.elapsed() >= self.keepalive {
                self.last_keepalive = Instant::now();
                let url = self.url.clone();
                self.send("OPTIONS", &url, &[])?;
            }
            self.fill(stop)?;
        }
    }

    /// The SPS the stream uses now, which can change mid-stream.
    #[must_use]
    pub fn sps(&self) -> Option<&[u8]> {
        self.video.sps()
    }

    fn packet(&mut self, channel: u8, packet: &[u8]) {
        if channel == self.channel {
            self.last_video = Instant::now();
            self.video.push(packet);
        }
    }

    fn request(
        &mut self,
        method: &str,
        url: &str,
        headers: &[(&str, &str)],
        stop: &AtomicBool,
    ) -> Result<Answer, Error> {
        self.send(method, url, headers)?;
        let sent = self.sequence;
        let deadline = Instant::now() + ANSWER_TIMEOUT;
        loop {
            match self.take()? {
                Some(Item::Answer(answer)) => {
                    let sequence = answer.header("CSeq").and_then(|s| s.trim().parse().ok());
                    // An answer to an earlier request is passed over.
                    if sequence.is_none_or(|s: u32| s == sent) {
                        return Ok(answer);
                    }
                }
                Some(Item::Packet(channel, packet)) => self.packet(channel, &packet),
                None => {
                    if Instant::now() >= deadline {
                        return Err(Error::Offline);
                    }
                    self.fill(stop)?;
                }
            }
        }
    }

    fn send(&mut self, method: &str, url: &str, headers: &[(&str, &str)]) -> Result<(), Error> {
        self.sequence = self.sequence.wrapping_add(1);
        let mut head = format!(
            "{method} {url} RTSP/1.0\r\nCSeq: {}\r\nUser-Agent: Muelle/{}\r\n",
            self.sequence,
            env!("CARGO_PKG_VERSION")
        );
        if let Some(session) = &self.session {
            head.push_str(&format!("Session: {session}\r\n"));
        }
        for (name, value) in headers {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
        head.push_str("\r\n");
        self.tls
            .write_all(head.as_bytes())
            .and_then(|()| self.tls.flush())
            .map_err(|_| Error::Offline)
    }

    /// The TLS handshake, given as long as an answer, though each read
    /// waits only `POLL`: a slow console or a VPN's round trip is waited
    /// for, and `stop` still heard.
    fn handshake(&mut self, stop: &AtomicBool) -> Result<(), Error> {
        let deadline = Instant::now() + ANSWER_TIMEOUT;
        while self.tls.conn.is_handshaking() {
            if stop.load(Ordering::Relaxed) {
                return Err(Error::Stopped);
            }
            if Instant::now() >= deadline {
                return Err(Error::Offline);
            }
            match self.tls.conn.complete_io(&mut self.tls.sock) {
                Ok(_) => {}
                // Nothing yet: rustls keeps its place, and is asked again.
                Err(error)
                    if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
                Err(error) if error.kind() == ErrorKind::InvalidData => {
                    return Err(Error::Protocol);
                }
                Err(_) => return Err(Error::Offline),
            }
        }
        Ok(())
    }

    /// Reads what has come, waiting at most `POLL`.
    fn fill(&mut self, stop: &AtomicBool) -> Result<(), Error> {
        if stop.load(Ordering::Acquire) {
            return Err(Error::Stopped);
        }
        let mut chunk = [0u8; 16 * 1024];
        match self.tls.read(&mut chunk) {
            Ok(0) => Err(Error::Offline),
            Ok(read) => {
                self.buffer.extend_from_slice(&chunk[..read]);
                Ok(())
            }
            Err(error)
                if matches!(
                    error.kind(),
                    ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted
                ) =>
            {
                Ok(())
            }
            Err(_) => Err(Error::Offline),
        }
    }

    /// The next whole answer or packet in what has come, if there is one.
    fn take(&mut self) -> Result<Option<Item>, Error> {
        let (item, used) = match parse(&self.buffer)? {
            Parsed::Item(item, used) => (Some(item), used),
            Parsed::Partial => return Ok(None),
            Parsed::Junk(skip) => {
                self.junk += skip;
                if self.junk > JUNK_LIMIT {
                    return Err(Error::Protocol);
                }
                (None, skip)
            }
        };
        self.buffer.drain(..used);
        match item {
            Some(item) => Ok(Some(item)),
            None => self.take(),
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        // The camera stops sending at once rather than at its timeout.
        let url = self.url.clone();
        let _ = self.send("TEARDOWN", &url, &[]);
        self.tls.conn.send_close_notify();
        let _ = self.tls.flush();
        let _ = self.tls.sock.shutdown(std::net::Shutdown::Both);
    }
}

fn connect(addresses: &[SocketAddr]) -> Result<TcpStream, Error> {
    addresses
        .iter()
        .find_map(|address| TcpStream::connect_timeout(address, CONNECT_TIMEOUT).ok())
        .ok_or(Error::Offline)
}

/// `Session: <id>[;timeout=<seconds>]`: the id, and how long the server
/// keeps a quiet session (60 s when it doesn't say).
fn session_header(header: &str) -> Option<(String, Duration)> {
    let mut parts = header.split(';');
    let id = parts.next()?.trim();
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_graphic()) {
        return None;
    }
    let timeout = parts
        .find_map(|part| part.trim().strip_prefix("timeout="))
        .and_then(|seconds| seconds.trim().parse().ok())
        .filter(|&seconds: &u64| seconds > 0)
        .unwrap_or(60);
    Some((id.to_owned(), Duration::from_secs(timeout)))
}

/// The RTP channel in a Transport header's `interleaved=<rtp>-<rtcp>`.
fn interleaved(transport: &str) -> Option<u8> {
    transport
        .split(';')
        .find_map(|part| part.trim().strip_prefix("interleaved="))
        .and_then(|range| range.split('-').next()?.trim().parse().ok())
}

enum Parsed {
    Item(Item, usize),
    Partial,
    /// Bytes that are neither: skip this many.
    Junk(usize),
}

fn parse(buffer: &[u8]) -> Result<Parsed, Error> {
    const ANSWER: &[u8] = b"RTSP/";
    let Some(&first) = buffer.first() else {
        return Ok(Parsed::Partial);
    };
    if first == b'$' {
        let Some(header) = buffer.get(..4) else {
            return Ok(Parsed::Partial);
        };
        let size = usize::from(u16::from_be_bytes([header[2], header[3]]));
        return Ok(match buffer.get(4..4 + size) {
            Some(packet) => Parsed::Item(Item::Packet(header[1], packet.to_vec()), 4 + size),
            None => Parsed::Partial,
        });
    }
    if buffer.len() < ANSWER.len() && ANSWER.starts_with(buffer) {
        return Ok(Parsed::Partial);
    }
    if !buffer.starts_with(ANSWER) {
        // Something else, such as a request from the server: up to the
        // next packet.
        let skip = buffer[1..]
            .iter()
            .position(|&b| b == b'$')
            .map_or(buffer.len(), |at| at + 1);
        return Ok(Parsed::Junk(skip));
    }
    let window = &buffer[..buffer.len().min(HEAD_LIMIT + 4)];
    let Some(end) = window.windows(4).position(|w| w == b"\r\n\r\n") else {
        if buffer.len() > HEAD_LIMIT {
            return Err(Error::Protocol);
        }
        return Ok(Parsed::Partial);
    };
    let head = String::from_utf8_lossy(&buffer[..end]);
    let mut lines = head.split("\r\n");
    let status = lines
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse().ok())
        .ok_or(Error::Protocol)?;
    let headers: Vec<(String, String)> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.trim().to_owned(), value.trim().to_owned()))
        .collect();
    let length = headers
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("Content-Length"))
        .map(|(_, value)| value.parse::<usize>().map_err(|_| Error::Protocol))
        .transpose()?
        .unwrap_or(0);
    if length > BODY_LIMIT {
        return Err(Error::Protocol);
    }
    let start = end + 4;
    Ok(match buffer.get(start..start + length) {
        Some(body) => Parsed::Item(
            Item::Answer(Answer {
                status,
                headers,
                body: body.to_vec(),
            }),
            start + length,
        ),
        None => Parsed::Partial,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};

    #[test]
    fn only_rtsps_on_a_private_network() -> Result<(), Error> {
        let protect = target("rtsps://192.168.1.1:7441/Ab12Cd34?enableSrtp")?;
        assert_eq!(protect.url, "rtsps://192.168.1.1:7441/Ab12Cd34");
        assert_eq!(
            protect.addresses,
            ["192.168.1.1:7441".parse().map_err(|_| Error::Address)?]
        );
        assert_eq!(target("rtsps://10.0.0.2/x")?.addresses[0].port(), 322);
        assert_eq!(target("rtsps://[fd12::1]:7441/x")?.host, "fd12::1");
        assert!(
            target("rtsps://100.71.0.3:7441/x").is_ok(),
            "a VPN's addresses"
        );
        for address in [
            "rtsp://192.168.1.1:7447/x",
            "rtsps://203.0.113.9:7441/x",
            "rtsps://[2001:db8::1]:7441/x",
            "rtsps://user@192.168.1.1/x",
            "rtsps://192.168.1.1:99999/x",
            "rtsps://192.168.1.1/../x",
            "rtsps:///x",
            "rtsps://bad_host!/x",
            "https://192.168.1.1/x",
        ] {
            assert_eq!(target(address).err(), Some(Error::Address), "{address}");
        }
        Ok(())
    }

    #[test]
    fn private_addresses() {
        for ip in [
            IpAddr::V4(Ipv4Addr::new(192, 168, 0, 1)),
            IpAddr::V4(Ipv4Addr::new(172, 31, 255, 1)),
            IpAddr::V4(Ipv4Addr::new(169, 254, 1, 1)),
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            IpAddr::V6(Ipv6Addr::new(0xfe80, 0, 0, 0, 0, 0, 0, 1)),
            IpAddr::V6(Ipv4Addr::new(10, 1, 2, 3).to_ipv6_mapped()),
        ] {
            assert!(private(ip), "{ip}");
        }
        for ip in [
            IpAddr::V4(Ipv4Addr::new(172, 32, 0, 1)),
            IpAddr::V4(Ipv4Addr::new(100, 128, 0, 1)),
            IpAddr::V4(Ipv4Addr::new(8, 8, 8, 8)),
            IpAddr::V6(Ipv6Addr::new(0x2606, 0, 0, 0, 0, 0, 0, 1)),
        ] {
            assert!(!private(ip), "{ip}");
        }
    }

    #[test]
    fn answers_and_packets_come_apart() -> Result<(), Error> {
        let mut stream =
            b"$\x00\x00\x03abcRTSP/1.0 200 OK\r\nCSeq: 4\r\nContent-Length: 2\r\n\r\nhi$\x01\x00"
                .to_vec();
        let Parsed::Item(Item::Packet(0, packet), used) = parse(&stream)? else {
            panic!("a packet first");
        };
        assert_eq!((packet.as_slice(), used), (&b"abc"[..], 7));
        stream.drain(..used);
        let Parsed::Item(Item::Answer(answer), used) = parse(&stream)? else {
            panic!("then an answer");
        };
        assert_eq!(
            (answer.status, answer.header("cseq"), answer.body.as_slice()),
            (200, Some("4"), &b"hi"[..])
        );
        stream.drain(..used);
        assert!(matches!(parse(&stream)?, Parsed::Partial), "half a packet");
        assert!(matches!(parse(b"RTS")?, Parsed::Partial));
        assert!(matches!(parse(b"GET_PARAMETER x$\x00")?, Parsed::Junk(15)));
        assert_eq!(
            parse(b"RTSP/1.0 200 OK\r\nContent-Length: 9999999\r\n\r\n").err(),
            Some(Error::Protocol)
        );
        Ok(())
    }

    #[test]
    fn session_and_transport_headers() {
        assert_eq!(
            session_header("12345678;timeout=60"),
            Some(("12345678".to_owned(), Duration::from_secs(60)))
        );
        assert_eq!(
            session_header(" abc "),
            Some(("abc".to_owned(), Duration::from_secs(60)))
        );
        assert_eq!(session_header(""), None);
        assert_eq!(
            interleaved("RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=1"),
            Some(2)
        );
        assert_eq!(interleaved("RTP/AVP;unicast;client_port=5000-5001"), None);
    }
}
