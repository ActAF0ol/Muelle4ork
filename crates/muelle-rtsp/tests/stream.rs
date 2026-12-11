//! The stream client against what others made: x264's pictures, as
//! ffmpeg's RTP packetizer sent them (STAP-A and FU-A), served by a
//! stand-in camera over TLS with a self-signed certificate.

use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use muelle_rtsp::{AccessUnit, Error, Session, Stream, h264::Depacketizer};
use rustls::{
    ServerConfig, ServerConnection, StreamOwned,
    pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject},
};

/// 24 pictures of 320×180 at 30 a second, a key frame every 8th, each
/// picture in two slices: x264 through ffmpeg (`-f h264`).
const CLIP: &[u8] = include_bytes!("fixtures/clip.h264");
/// The same clip through `ffmpeg -c copy -f rtp -pkt_size 500`: each packet
/// after its length (2 bytes, big-endian).
const PACKETS: &[u8] = include_bytes!("fixtures/clip.rtp");
const SDP: &str = "v=0\r\n\
    o=- 0 0 IN IP4 127.0.0.1\r\n\
    s=No Name\r\n\
    t=0 0\r\n\
    a=control:*\r\n\
    m=audio 0 RTP/AVP 97\r\n\
    a=rtpmap:97 MPEG4-GENERIC/16000/1\r\n\
    a=control:trackID=0\r\n\
    m=video 0 RTP/AVP 96\r\n\
    a=rtpmap:96 H264/90000\r\n\
    a=fmtp:96 packetization-mode=1; sprop-parameter-sets=Z2QADayyAoM/PgIgAAADACAAAAeB4oVJ,aOvBksiw; profile-level-id=64000D\r\n\
    a=control:trackID=1\r\n";
const CERT: &[u8] = include_bytes!("fixtures/camera-cert.pem");
const KEY: &[u8] = include_bytes!("fixtures/camera-key.pem");

fn packets() -> Vec<&'static [u8]> {
    let mut rest = PACKETS;
    let mut packets = Vec::new();
    while rest.len() >= 2 {
        let size = usize::from(u16::from_be_bytes([rest[0], rest[1]]));
        packets.push(&rest[2..2 + size]);
        rest = &rest[2 + size..];
    }
    packets
}

/// Each picture's time, in 100 ns from the first, from its packets' RTP
/// timestamps (ffmpeg rounds them from its own clock: not exactly 3000
/// apart).
fn times() -> Vec<u64> {
    let mut stamps: Vec<u32> = Vec::new();
    for packet in packets() {
        let stamp = u32::from_be_bytes([packet[4], packet[5], packet[6], packet[7]]);
        if stamps.last() != Some(&stamp) {
            stamps.push(stamp);
        }
    }
    stamps
        .iter()
        .map(|&stamp| u64::from(stamp.wrapping_sub(stamps[0])) * 10_000_000 / 90_000)
        .collect()
}

/// The NAL units in an Annex B stream, without their start codes.
fn nals(stream: &[u8]) -> Vec<&[u8]> {
    let mut starts = Vec::new();
    let mut i = 0;
    while i + 3 <= stream.len() {
        if stream[i..i + 3] == [0, 0, 1] {
            starts.push(i + 3);
            i += 3;
        } else {
            i += 1;
        }
    }
    starts
        .iter()
        .enumerate()
        .map(|(n, &start)| {
            let mut end = starts.get(n + 1).map_or(stream.len(), |next| next - 3);
            // A 4-byte start code's leading zero belongs to it.
            while end > start && stream[end - 1] == 0 {
                end -= 1;
            }
            &stream[start..end]
        })
        .collect()
}

/// What a decoder gets: every NAL unit but the parameter sets, which the
/// client repeats before each key frame.
fn pictures(nals: &[&[u8]]) -> Vec<Vec<u8>> {
    nals.iter()
        .filter(|nal| !matches!(nal[0] & 0x1F, 7 | 8))
        .map(|nal| nal.to_vec())
        .collect()
}

fn check(units: &[AccessUnit]) {
    assert_eq!(units.len(), 24, "every picture");
    let times = times();
    assert_eq!(times.len(), 24);
    for (n, unit) in units.iter().enumerate() {
        assert_eq!(unit.key, n % 8 == 0, "picture {n}");
        assert_eq!(unit.time, times[n], "picture {n}");
        // About 1/30 s apart.
        assert!(n == 0 || (333_000..=334_000).contains(&(times[n] - times[n - 1])));
        if unit.key {
            let types: Vec<u8> = nals(&unit.data).iter().map(|nal| nal[0] & 0x1F).collect();
            assert_eq!(&types[..2], [7, 8], "picture {n} starts with SPS and PPS");
        }
    }
    let out: Vec<u8> = units.iter().flat_map(|unit| unit.data.clone()).collect();
    assert_eq!(
        pictures(&nals(&out)),
        pictures(&nals(CLIP)),
        "the encoder's own NAL units, byte for byte"
    );
}

#[test]
fn ffmpegs_packets_come_back_as_x264s_pictures() {
    let mut depacketizer = Depacketizer::new(96, 90_000, &[]);
    let mut units = Vec::new();
    for packet in packets() {
        depacketizer.push(packet);
        while let Some(unit) = depacketizer.pop() {
            units.push(unit);
        }
    }
    check(&units);
    assert_eq!(
        depacketizer.sps().and_then(muelle_rtsp::h264::dimensions),
        Some((320, 180))
    );
}

#[test]
fn a_lost_packet_costs_the_pictures_up_to_the_next_key_frame() {
    let packets = packets();
    // A packet from the middle of picture 10 (between key frames 8 and 16).
    let mut depacketizer = Depacketizer::new(96, 90_000, &[]);
    let mut shown = Vec::new();
    let mut timestamps = Vec::new();
    for packet in &packets {
        let time = u32::from_be_bytes([packet[4], packet[5], packet[6], packet[7]]);
        if !timestamps.contains(&time) {
            timestamps.push(time);
        }
    }
    let lost = packets
        .iter()
        .position(|p| u32::from_be_bytes([p[4], p[5], p[6], p[7]]) == timestamps[10])
        .unwrap_or_default();
    for (i, packet) in packets.iter().enumerate() {
        if i != lost {
            depacketizer.push(packet);
        }
        while let Some(unit) = depacketizer.pop() {
            shown.push(unit.time);
        }
    }
    let times = times();
    let expected: Vec<u64> = (0..24)
        .filter(|n| !(10..16).contains(n))
        .map(|n| times[n])
        .collect();
    assert_eq!(shown, expected);
}

/// The requests the camera got, as `METHOD url` with any Session and
/// Transport headers after.
type Log = Arc<Mutex<Vec<String>>>;

fn camera() -> Result<(u16, Log), Box<dyn std::error::Error>> {
    let certificate = CertificateDer::from_pem_slice(CERT)?;
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let config = Arc::new(
        ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()?
            .with_no_client_auth()
            .with_single_cert(vec![certificate], PrivateKeyDer::from_pem_slice(KEY)?)?,
    );
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    let log = Log::default();
    let served = log.clone();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (config, log) = (config.clone(), served.clone());
            thread::spawn(move || serve(stream, config, &log));
        }
    });
    Ok((port, log))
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
        let mut headers = Vec::new();
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap_or(0) == 0 {
                return;
            }
            let line = line.trim_end().to_owned();
            if line.is_empty() {
                break;
            }
            headers.push(line);
        }
        let header = |name: &str| {
            headers
                .iter()
                .filter_map(|line| line.split_once(':'))
                .find(|(n, _)| n.eq_ignore_ascii_case(name))
                .map(|(_, value)| value.trim().to_owned())
        };
        let mut words = request.split_whitespace();
        let (method, url) = (
            words.next().unwrap_or("").to_owned(),
            words.next().unwrap_or("").to_owned(),
        );
        let cseq = header("CSeq").unwrap_or_default();
        let mut entry = format!("{method} {url}");
        for name in ["Session", "Transport"] {
            if let Some(value) = header(name) {
                entry.push_str(&format!(" {name}={value}"));
            }
        }
        if let Ok(mut log) = log.lock() {
            log.push(entry);
        }
        let reply = match method.as_str() {
            "OPTIONS" => format!(
                "RTSP/1.0 200 OK\r\nCSeq: {cseq}\r\nPublic: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN\r\n\r\n"
            ),
            "DESCRIBE" => format!(
                "RTSP/1.0 200 OK\r\nCSeq: {cseq}\r\nContent-Base: {url}/\r\nContent-Type: application/sdp\r\nContent-Length: {}\r\n\r\n{SDP}",
                SDP.len()
            ),
            "SETUP" => format!(
                "RTSP/1.0 200 OK\r\nCSeq: {cseq}\r\nTransport: RTP/AVP/TCP;unicast;interleaved=2-3\r\nSession: 4F2A9C;timeout=60\r\n\r\n"
            ),
            "PLAY" => format!("RTSP/1.0 200 OK\r\nCSeq: {cseq}\r\nSession: 4F2A9C\r\n\r\n"),
            "TEARDOWN" => return,
            _ => format!("RTSP/1.0 501 Not Implemented\r\nCSeq: {cseq}\r\n\r\n"),
        };
        if tls.write_all(reply.as_bytes()).is_err() {
            return;
        }
        if method == "PLAY" {
            for packet in packets() {
                // Video on the channel SETUP gave, RTCP on the next.
                let mut frame = vec![b'$', 2];
                frame.extend_from_slice(&(packet.len() as u16).to_be_bytes());
                frame.extend_from_slice(packet);
                if tls.write_all(&frame).is_err() {
                    return;
                }
                if tls.write_all(b"$\x03\x00\x02rr").is_err() {
                    return;
                }
            }
        }
        let _ = tls.flush();
    }
}

#[test]
fn a_camera_streams_over_tls_until_the_session_ends() -> Result<(), Box<dyn std::error::Error>> {
    let (port, log) = camera()?;
    let stop = Arc::new(AtomicBool::new(false));
    let address = format!("rtsps://127.0.0.1:{port}/Ab12Cd34?enableSrtp");
    let (mut session, stream) = Session::open(&address, &stop)?;
    assert_eq!(
        stream,
        Stream {
            width: 320,
            height: 180
        }
    );
    let units = (0..24)
        .map(|_| session.next(&stop))
        .collect::<Result<Vec<_>, _>>()?;
    check(&units);
    // Nothing more comes: waiting ends when asked to stop.
    let stopper = stop.clone();
    let asker = thread::spawn(move || {
        thread::sleep(Duration::from_millis(300));
        stopper.store(true, Ordering::Release);
    });
    assert_eq!(session.next(&stop).err(), Some(Error::Stopped));
    let _ = asker.join();
    drop(session);
    thread::sleep(Duration::from_millis(200));
    let base = format!("rtsps://127.0.0.1:{port}/Ab12Cd34");
    let requests = log.lock().map(|log| log.clone()).unwrap_or_default();
    assert_eq!(
        requests,
        [
            format!("OPTIONS {base}"),
            format!("DESCRIBE {base}"),
            format!("SETUP {base}/trackID=1 Transport=RTP/AVP/TCP;unicast;interleaved=0-1"),
            format!("PLAY {base}/ Session=4F2A9C"),
            format!("TEARDOWN {base}/ Session=4F2A9C"),
        ],
        "the alias, never its query; the video track only; and an end"
    );
    Ok(())
}

#[test]
fn a_slow_console_is_waited_for_through_the_handshake() -> Result<(), Box<dyn std::error::Error>> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    let certificate = CertificateDer::from_pem_slice(CERT)?;
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let config = Arc::new(
        ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()?
            .with_no_client_auth()
            .with_single_cert(vec![certificate], PrivateKeyDer::from_pem_slice(KEY)?)?,
    );
    // One connection: the session's.
    thread::spawn(move || {
        if let Some(stream) = listener.incoming().flatten().next() {
            // Slower than a poll: a console far away, or a VPN.
            thread::sleep(std::time::Duration::from_millis(900));
            let Ok(connection) = ServerConnection::new(config) else {
                return;
            };
            let mut tls = StreamOwned::new(connection, stream);
            let mut cseq = 0;
            loop {
                let mut reader = BufReader::new(&mut tls);
                let mut line = String::new();
                let mut done = false;
                while reader.read_line(&mut line).unwrap_or(0) > 0 {
                    if line == "\r\n" {
                        done = true;
                        break;
                    }
                    line.clear();
                }
                if !done {
                    return;
                }
                cseq += 1;
                let status = if cseq == 1 { "200 OK" } else { "404 Not Found" };
                let reply = format!("RTSP/1.0 {status}\r\nCSeq: {cseq}\r\n\r\n");
                if tls.write_all(reply.as_bytes()).is_err() {
                    return;
                }
            }
        }
    });
    let stop = AtomicBool::new(false);
    // The handshake waited for; the refusal after it is the camera's.
    let refused = Session::open(&format!("rtsps://127.0.0.1:{port}/gone"), &stop).err();
    assert_eq!(refused, Some(Error::Refused(404)));
    Ok(())
}

#[test]
fn a_refusal_says_its_status() -> Result<(), Box<dyn std::error::Error>> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    let certificate = CertificateDer::from_pem_slice(CERT)?;
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let config = Arc::new(
        ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()?
            .with_no_client_auth()
            .with_single_cert(vec![certificate], PrivateKeyDer::from_pem_slice(KEY)?)?,
    );
    // One connection: the session's.
    thread::spawn(move || {
        if let Some(stream) = listener.incoming().flatten().next() {
            let Ok(connection) = ServerConnection::new(config) else {
                return;
            };
            let mut tls = StreamOwned::new(connection, stream);
            let mut cseq = 0;
            loop {
                let mut reader = BufReader::new(&mut tls);
                let mut line = String::new();
                let mut done = false;
                while reader.read_line(&mut line).unwrap_or(0) > 0 {
                    if line == "\r\n" {
                        done = true;
                        break;
                    }
                    line.clear();
                }
                if !done {
                    return;
                }
                cseq += 1;
                let status = if cseq == 1 { "200 OK" } else { "404 Not Found" };
                let reply = format!("RTSP/1.0 {status}\r\nCSeq: {cseq}\r\n\r\n");
                if tls.write_all(reply.as_bytes()).is_err() {
                    return;
                }
            }
        }
    });
    let stop = AtomicBool::new(false);
    let refused = Session::open(&format!("rtsps://127.0.0.1:{port}/gone"), &stop).err();
    assert_eq!(refused, Some(Error::Refused(404)));
    // Nobody there at all.
    let closed = TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
    let offline = Session::open(&format!("rtsps://127.0.0.1:{closed}/x"), &stop).err();
    assert_eq!(offline, Some(Error::Offline));
    Ok(())
}
