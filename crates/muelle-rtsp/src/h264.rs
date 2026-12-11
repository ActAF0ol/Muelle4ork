//! H.264 out of RTP (RFC 6184): packets in, whole pictures out, each an
//! access unit in Annex B form (every NAL unit after a 4-byte start code),
//! as Windows' decoder takes them.
//!
//! A picture with a packet missing is dropped, and so is everything after
//! it up to the next key frame, so the decoder never sees a broken one.
//! Every key frame carries the SPS and PPS before it.

use std::collections::VecDeque;

const START: [u8; 4] = [0, 0, 0, 1];
/// The largest picture taken: a 4K key frame is well under it.
const MOST: usize = 8 * 1024 * 1024;
/// Pictures waiting to be taken; more means the reader fell behind.
const QUEUE: usize = 8;

const IDR: u8 = 5;
const SPS: u8 = 7;
const PPS: u8 = 8;
const STAP_A: u8 = 24;
const FU_A: u8 = 28;

/// One picture, ready for the decoder.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccessUnit {
    /// Its NAL units in Annex B form.
    pub data: Vec<u8>,
    /// When it shows, in 100-nanosecond units from the first picture.
    pub time: u64,
    /// A key frame (IDR), which decodes on its own.
    pub key: bool,
}

pub struct Depacketizer {
    payload_type: u8,
    clock_rate: u64,
    sps: Option<Vec<u8>>,
    pps: Option<Vec<u8>>,
    /// The picture being put together, and its RTP time.
    unit: Vec<u8>,
    unit_time: Option<u32>,
    unit_key: bool,
    unit_sps: bool,
    unit_pps: bool,
    broken: bool,
    /// The NAL unit a run of FU-A fragments is putting together.
    fragment: Option<Vec<u8>>,
    last_sequence: Option<u16>,
    /// RTP time, unwrapped: the first picture's, and the last seen.
    first_time: Option<u32>,
    last_time: u32,
    elapsed: i64,
    waiting_for_key: bool,
    ready: VecDeque<AccessUnit>,
}

impl Depacketizer {
    /// For the track with `payload_type` at `clock_rate`, with the SPS and
    /// PPS its description gave.
    #[must_use]
    pub fn new(payload_type: u8, clock_rate: u32, parameter_sets: &[Vec<u8>]) -> Self {
        let mut depacketizer = Self {
            payload_type,
            clock_rate: u64::from(clock_rate.max(1)),
            sps: None,
            pps: None,
            unit: Vec::new(),
            unit_time: None,
            unit_key: false,
            unit_sps: false,
            unit_pps: false,
            broken: false,
            fragment: None,
            last_sequence: None,
            first_time: None,
            last_time: 0,
            elapsed: 0,
            waiting_for_key: true,
            ready: VecDeque::new(),
        };
        for nal in parameter_sets {
            depacketizer.remember(nal);
        }
        depacketizer
    }

    /// The SPS in use, as the description or the stream last gave it.
    #[must_use]
    pub fn sps(&self) -> Option<&[u8]> {
        self.sps.as_deref()
    }

    /// The next whole picture, oldest first.
    pub fn pop(&mut self) -> Option<AccessUnit> {
        self.ready.pop_front()
    }

    /// One RTP packet. Anything that isn't one of this track's is ignored.
    pub fn push(&mut self, packet: &[u8]) {
        let Some(rtp) = Rtp::parse(packet) else {
            return;
        };
        if rtp.payload_type != self.payload_type {
            return;
        }
        if let Some(last) = self.last_sequence {
            let step = rtp.sequence.wrapping_sub(last);
            if step == 0 || step > 0x8000 {
                // A repeat, or one that arrived late: already past it.
                return;
            }
            if step != 1 {
                self.lost();
            }
        }
        self.last_sequence = Some(rtp.sequence);
        if self.unit_time.is_some_and(|time| time != rtp.timestamp) {
            // A new picture began without the last one's marker.
            self.finish();
        }
        self.unit_time = Some(rtp.timestamp);
        self.payload(rtp.payload);
        if self.unit.len() > MOST {
            self.broken = true;
            self.unit.clear();
        }
        if rtp.marker {
            self.finish();
        }
    }

    /// A packet went missing: the picture it was in can't be shown.
    fn lost(&mut self) {
        self.broken = true;
        self.fragment = None;
    }

    fn payload(&mut self, payload: &[u8]) {
        let Some(&header) = payload.first() else {
            return;
        };
        match header & 0x1F {
            1..=23 => {
                self.fragment = None;
                self.nal(payload);
            }
            STAP_A => {
                self.fragment = None;
                let mut rest = &payload[1..];
                while rest.len() >= 2 {
                    let size = usize::from(u16::from_be_bytes([rest[0], rest[1]]));
                    let Some(nal) = rest.get(2..2 + size) else {
                        self.broken = true;
                        return;
                    };
                    if !nal.is_empty() {
                        self.nal(nal);
                    }
                    rest = &rest[2 + size..];
                }
            }
            FU_A => {
                let Some(&fu) = payload.get(1) else {
                    return;
                };
                let (start, end) = (fu & 0x80 != 0, fu & 0x40 != 0);
                let data = &payload[2..];
                if start {
                    let mut nal = Vec::with_capacity(data.len() * 8 + 1);
                    nal.push((header & 0xE0) | (fu & 0x1F));
                    nal.extend_from_slice(data);
                    self.fragment = Some(nal);
                } else if let Some(nal) = &mut self.fragment {
                    nal.extend_from_slice(data);
                } else {
                    // Its start was lost.
                    self.broken = true;
                    return;
                }
                if end && let Some(nal) = self.fragment.take() {
                    self.nal(&nal);
                }
            }
            // STAP-B, MTAP and FU-B (interleaved mode) and the reserved
            // types: not what a camera sends; the picture can't be whole.
            _ => self.broken = true,
        }
    }

    fn nal(&mut self, nal: &[u8]) {
        match nal[0] & 0x1F {
            IDR => self.unit_key = true,
            SPS => self.unit_sps = true,
            PPS => self.unit_pps = true,
            _ => {}
        }
        self.remember(nal);
        self.unit.extend_from_slice(&START);
        self.unit.extend_from_slice(nal);
    }

    fn remember(&mut self, nal: &[u8]) {
        match nal.first().map(|header| header & 0x1F) {
            Some(SPS) => self.sps = Some(nal.to_vec()),
            Some(PPS) => self.pps = Some(nal.to_vec()),
            _ => {}
        }
    }

    /// The picture put together so far is done.
    fn finish(&mut self) {
        let unit = std::mem::take(&mut self.unit);
        let (key, sps, pps) = (self.unit_key, self.unit_sps, self.unit_pps);
        (self.unit_key, self.unit_sps, self.unit_pps) = (false, false, false);
        let broken = std::mem::take(&mut self.broken) || self.fragment.take().is_some();
        let Some(time) = self.unit_time.take() else {
            return;
        };
        if broken {
            self.waiting_for_key = true;
            return;
        }
        if unit.is_empty() {
            return;
        }
        if self.waiting_for_key && !key {
            return;
        }
        let mut data = unit;
        if key {
            // The decoder needs both, before the picture.
            let (Some(have_sps), Some(have_pps)) = (&self.sps, &self.pps) else {
                self.waiting_for_key = true;
                return;
            };
            let mut front = Vec::new();
            if !sps {
                front.extend_from_slice(&START);
                front.extend_from_slice(have_sps);
            }
            if !pps {
                front.extend_from_slice(&START);
                front.extend_from_slice(have_pps);
            }
            if !front.is_empty() {
                front.extend_from_slice(&data);
                data = front;
            }
        }
        self.waiting_for_key = false;
        let time = self.time(time);
        if self.ready.len() >= QUEUE {
            // Behind: what's waiting is stale. Start over at a key frame.
            self.ready.clear();
            if !key {
                self.waiting_for_key = true;
                return;
            }
        }
        self.ready.push_back(AccessUnit { data, time, key });
    }

    /// RTP time as 100-nanosecond units from the first picture, through
    /// wraparound; never before the first.
    fn time(&mut self, rtp: u32) -> u64 {
        match self.first_time {
            None => {
                self.first_time = Some(rtp);
                self.elapsed = 0;
            }
            Some(_) => {
                let step = i64::from(rtp.wrapping_sub(self.last_time) as i32);
                self.elapsed = (self.elapsed + step).max(0);
            }
        }
        self.last_time = rtp;
        (self.elapsed as u64).saturating_mul(10_000_000) / self.clock_rate
    }
}

/// An RTP packet's fields (RFC 3550).
struct Rtp<'a> {
    marker: bool,
    payload_type: u8,
    sequence: u16,
    timestamp: u32,
    payload: &'a [u8],
}

impl<'a> Rtp<'a> {
    fn parse(packet: &'a [u8]) -> Option<Self> {
        if packet.len() < 12 || packet[0] >> 6 != 2 {
            return None;
        }
        let csrc = usize::from(packet[0] & 0x0F);
        let mut start = 12 + 4 * csrc;
        if packet[0] & 0x10 != 0 {
            let words = packet.get(start + 2..start + 4)?;
            start += 4 + 4 * usize::from(u16::from_be_bytes([words[0], words[1]]));
        }
        let mut end = packet.len();
        if packet[0] & 0x20 != 0 {
            end = end.checked_sub(usize::from(*packet.last()?))?;
        }
        Some(Self {
            marker: packet[1] & 0x80 != 0,
            payload_type: packet[1] & 0x7F,
            sequence: u16::from_be_bytes([packet[2], packet[3]]),
            timestamp: u32::from_be_bytes([packet[4], packet[5], packet[6], packet[7]]),
            payload: packet.get(start..end)?,
        })
    }
}

/// The picture size an SPS gives, after cropping, or `None` when it can't
/// be read.
#[must_use]
pub fn dimensions(sps: &[u8]) -> Option<(u32, u32)> {
    // Without emulation prevention bytes (00 00 03 → 00 00).
    let mut raw = Vec::with_capacity(sps.len());
    let mut zeros = 0;
    for &byte in sps.get(1..)? {
        if zeros >= 2 && byte == 3 {
            zeros = 0;
            continue;
        }
        zeros = if byte == 0 { zeros + 1 } else { 0 };
        raw.push(byte);
    }
    let mut bits = Bits::new(&raw);
    let profile = bits.read(8)?;
    bits.read(16)?; // constraint flags, level
    bits.ue()?; // seq_parameter_set_id
    let mut chroma_format = 1;
    let mut separate_planes = false;
    if matches!(
        profile,
        100 | 110 | 122 | 244 | 44 | 83 | 86 | 118 | 128 | 138 | 139 | 134 | 135
    ) {
        chroma_format = bits.ue()?;
        if chroma_format == 3 {
            separate_planes = bits.read(1)? == 1;
        }
        bits.ue()?; // bit_depth_luma_minus8
        bits.ue()?; // bit_depth_chroma_minus8
        bits.read(1)?; // qpprime_y_zero_transform_bypass_flag
        if bits.read(1)? == 1 {
            let lists = if chroma_format == 3 { 12 } else { 8 };
            for list in 0..lists {
                if bits.read(1)? == 1 {
                    let size = if list < 6 { 16 } else { 64 };
                    let (mut last, mut next) = (8i64, 8i64);
                    for _ in 0..size {
                        if next != 0 {
                            next = (last + bits.se()? + 256).rem_euclid(256);
                        }
                        if next != 0 {
                            last = next;
                        }
                    }
                }
            }
        }
    }
    bits.ue()?; // log2_max_frame_num_minus4
    match bits.ue()? {
        0 => {
            bits.ue()?; // log2_max_pic_order_cnt_lsb_minus4
        }
        1 => {
            bits.read(1)?;
            bits.se()?;
            bits.se()?;
            for _ in 0..bits.ue()?.min(255) {
                bits.se()?;
            }
        }
        _ => {}
    }
    bits.ue()?; // max_num_ref_frames
    bits.read(1)?; // gaps_in_frame_num_value_allowed_flag
    let width_mbs = bits.ue()? + 1;
    let height_units = bits.ue()? + 1;
    let frame_only = bits.read(1)?;
    if frame_only == 0 {
        bits.read(1)?; // mb_adaptive_frame_field_flag
    }
    bits.read(1)?; // direct_8x8_inference_flag
    let (mut left, mut right, mut top, mut bottom) = (0, 0, 0, 0);
    if bits.read(1)? == 1 {
        (left, right, top, bottom) = (bits.ue()?, bits.ue()?, bits.ue()?, bits.ue()?);
    }
    let fields = 2 - frame_only;
    let (unit_x, unit_y) = if separate_planes || chroma_format == 0 {
        (1, fields)
    } else {
        let (sub_width, sub_height) = match chroma_format {
            1 => (2, 2),
            2 => (2, 1),
            _ => (1, 1),
        };
        (sub_width, sub_height * fields)
    };
    let width = (width_mbs * 16).checked_sub(unit_x * (left + right))?;
    let height = (fields * height_units * 16).checked_sub(unit_y * (top + bottom))?;
    let width = u32::try_from(width)
        .ok()
        .filter(|&w| (16..=8192).contains(&w))?;
    let height = u32::try_from(height)
        .ok()
        .filter(|&h| (16..=8192).contains(&h))?;
    Some((width, height))
}

struct Bits<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Bits<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, at: 0 }
    }

    fn read(&mut self, count: u32) -> Option<u64> {
        let mut value = 0;
        for _ in 0..count {
            let byte = self.bytes.get(self.at / 8)?;
            value = (value << 1) | u64::from((byte >> (7 - self.at % 8)) & 1);
            self.at += 1;
        }
        Some(value)
    }

    /// Unsigned Exp-Golomb.
    fn ue(&mut self) -> Option<u64> {
        let mut zeros = 0;
        while self.read(1)? == 0 {
            zeros += 1;
            if zeros > 31 {
                return None;
            }
        }
        Some((1 << zeros) - 1 + self.read(zeros)?)
    }

    /// Signed Exp-Golomb.
    fn se(&mut self) -> Option<i64> {
        let value = self.ue()? as i64;
        Some(if value % 2 == 1 {
            (value + 1) / 2
        } else {
            -(value / 2)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPS_NAL: [u8; 4] = [0x67, 0x42, 0x00, 0x1f];
    const PPS_NAL: [u8; 2] = [0x68, 0xce];

    fn packet(sequence: u16, timestamp: u32, marker: bool, payload: &[u8]) -> Vec<u8> {
        let mut packet = vec![0x80, if marker { 0x80 | 96 } else { 96 }];
        packet.extend_from_slice(&sequence.to_be_bytes());
        packet.extend_from_slice(&timestamp.to_be_bytes());
        packet.extend_from_slice(&[0, 0, 0, 1]);
        packet.extend_from_slice(payload);
        packet
    }

    fn fragments(nal: &[u8], size: usize) -> Vec<Vec<u8>> {
        let chunks: Vec<&[u8]> = nal[1..].chunks(size).collect();
        let last = chunks.len() - 1;
        chunks
            .iter()
            .enumerate()
            .map(|(i, chunk)| {
                let mut fu = vec![(nal[0] & 0xE0) | FU_A, nal[0] & 0x1F];
                if i == 0 {
                    fu[1] |= 0x80;
                }
                if i == last {
                    fu[1] |= 0x40;
                }
                fu.extend_from_slice(chunk);
                fu
            })
            .collect()
    }

    fn annex_b(nals: &[&[u8]]) -> Vec<u8> {
        nals.iter()
            .flat_map(|nal| [&START[..], nal].concat())
            .collect()
    }

    fn hex(text: &str) -> Vec<u8> {
        (0..text.len())
            .step_by(2)
            .filter_map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok())
            .collect()
    }

    #[test]
    fn picture_sizes_from_real_encoders_sps() {
        // Made by x264 through ffmpeg: profiles, cropping, 4:2:2 and
        // interlaced, and emulation prevention bytes in each.
        for (sps, size) in [
            (
                "6764001facd9405005bb0110000003001000000303c0f1831960",
                (1280, 720),
            ),
            (
                "67640028acd940780227e5c044000003000400000300f03c60c658",
                (1920, 1080),
            ),
            (
                "6742c01ed900a02ff970110000030001000003003c0f162e48",
                (640, 360),
            ),
            (
                "674d4032eca015005ffcb80880000003008000001e078c18cb",
                (2688, 1512),
            ),
            (
                "677a001fbcd9405005bb0110000003001000000303c0f1831960",
                (1280, 720),
            ),
            (
                "6764001eacd940b47b6022000003000200000300783e28532c",
                (720, 480),
            ),
            (
                "6764001facd940fc12796230110000030001000003003c0f183196",
                (1000, 562),
            ),
        ] {
            assert_eq!(dimensions(&hex(sps)), Some(size), "{sps}");
        }
        assert_eq!(dimensions(&[0x67, 0x64]), None);
        assert_eq!(dimensions(&[]), None);
    }

    #[test]
    fn a_fragmented_key_frame_comes_out_whole_with_its_parameter_sets() -> Result<(), &'static str>
    {
        let mut d = Depacketizer::new(96, 90_000, &[SPS_NAL.to_vec(), PPS_NAL.to_vec()]);
        let idr: Vec<u8> = [0x65]
            .into_iter()
            .chain((0..3000).map(|i| i as u8))
            .collect();
        let parts = fragments(&idr, 1000);
        for (i, part) in parts.iter().enumerate() {
            d.push(&packet(10 + i as u16, 1000, i == parts.len() - 1, part));
        }
        let unit = d.pop().ok_or("a picture")?;
        assert!(unit.key);
        assert_eq!(unit.time, 0);
        assert_eq!(unit.data, annex_b(&[&SPS_NAL, &PPS_NAL, &idr]));
        assert_eq!(d.pop(), None);
        // The next, 1/30 s later, a single NAL unit.
        d.push(&packet(13, 4000, true, &[0x41, 9, 9]));
        let unit = d.pop().ok_or("another")?;
        assert_eq!((unit.key, unit.time), (false, 333_333));
        assert_eq!(unit.data, annex_b(&[&[0x41, 9, 9]]));
        Ok(())
    }

    #[test]
    fn nothing_shows_before_the_first_key_frame() -> Result<(), &'static str> {
        let mut d = Depacketizer::new(96, 90_000, &[]);
        d.push(&packet(1, 0, true, &[0x41, 1]));
        assert_eq!(d.pop(), None);
        // SPS and PPS together with the picture, aggregated (STAP-A).
        let mut stap = vec![STAP_A];
        for nal in [&SPS_NAL[..], &PPS_NAL[..], &[0x65, 7, 7][..]] {
            stap.extend_from_slice(&(nal.len() as u16).to_be_bytes());
            stap.extend_from_slice(nal);
        }
        d.push(&packet(2, 3000, true, &stap));
        let unit = d.pop().ok_or("the key frame")?;
        assert_eq!(unit.data, annex_b(&[&SPS_NAL, &PPS_NAL, &[0x65, 7, 7]]));
        assert_eq!(unit.time, 0, "time starts at the first picture shown");
        assert_eq!(d.sps(), Some(&SPS_NAL[..]));
        Ok(())
    }

    #[test]
    fn a_lost_packet_drops_pictures_until_the_next_key_frame() {
        let mut d = Depacketizer::new(96, 90_000, &[SPS_NAL.to_vec(), PPS_NAL.to_vec()]);
        d.push(&packet(1, 0, true, &[0x65, 1]));
        assert!(d.pop().is_some());
        let parts = fragments(&[0x41, 1, 2, 3, 4, 5, 6], 2);
        d.push(&packet(2, 3000, false, &parts[0]));
        // parts[1] lost.
        d.push(&packet(4, 3000, true, &parts[2]));
        assert_eq!(d.pop(), None);
        d.push(&packet(5, 6000, true, &[0x41, 2]));
        assert_eq!(d.pop(), None, "depends on the broken one");
        d.push(&packet(6, 9000, true, &[0x65, 3]));
        assert!(d.pop().is_some_and(|unit| unit.key));
        // Late and repeated packets are ignored.
        d.push(&packet(5, 6000, true, &[0x41, 2]));
        d.push(&packet(6, 9000, true, &[0x41, 2]));
        assert_eq!(d.pop(), None);
    }

    #[test]
    fn a_new_timestamp_finishes_a_picture_without_its_marker() {
        let mut d = Depacketizer::new(96, 90_000, &[SPS_NAL.to_vec(), PPS_NAL.to_vec()]);
        d.push(&packet(1, 0, false, &[0x65, 1]));
        d.push(&packet(2, 3000, true, &[0x41, 2]));
        assert!(d.pop().is_some_and(|unit| unit.key && unit.time == 0));
        assert!(
            d.pop()
                .is_some_and(|unit| !unit.key && unit.time == 333_333)
        );
    }

    #[test]
    fn time_runs_on_through_wraparound() {
        let mut d = Depacketizer::new(96, 90_000, &[SPS_NAL.to_vec(), PPS_NAL.to_vec()]);
        d.push(&packet(1, u32::MAX - 1499, true, &[0x65, 1]));
        d.push(&packet(2, 1500, true, &[0x41, 1]));
        assert_eq!(d.pop().map(|u| u.time), Some(0));
        assert_eq!(d.pop().map(|u| u.time), Some(333_333));
    }

    #[test]
    fn other_payload_types_and_junk_are_ignored() {
        let mut d = Depacketizer::new(96, 90_000, &[SPS_NAL.to_vec(), PPS_NAL.to_vec()]);
        let mut other = packet(1, 0, true, &[0x65, 1]);
        other[1] = 0x80 | 97;
        d.push(&other);
        d.push(&[0x80, 0x60]);
        d.push(&[]);
        assert_eq!(d.pop(), None);
        // Padding and an extension header are stepped over.
        let mut padded = packet(2, 0, true, &[0x65, 1, 0, 0, 3]);
        padded[0] |= 0x20;
        d.push(&padded);
        assert_eq!(
            d.pop().map(|u| u.data),
            Some(annex_b(&[&SPS_NAL, &PPS_NAL, &[0x65, 1]]))
        );
        let mut extended = vec![0x90, 0x80 | 96, 0, 3, 0, 0, 0x0B, 0xB8, 0, 0, 0, 1];
        extended.extend_from_slice(&[0xBE, 0xDE, 0, 1, 1, 2, 3, 4, 0x41, 5]);
        d.push(&extended);
        assert_eq!(d.pop().map(|u| u.data), Some(annex_b(&[&[0x41, 5]])));
    }
}
