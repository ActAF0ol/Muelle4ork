//! Synthetic files exercise every refusal; unwrapping is how a test fails.
#![allow(clippy::unwrap_used)]

use std::{fs, path::PathBuf};

use super::*;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR-not-a-real-picture";
const JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0, 16, b'J', b'F', b'I', b'F'];

/// A GLB around `json` and an optional binary chunk, padded as the spec asks.
fn glb(json: &str, bin: Option<&[u8]>) -> Vec<u8> {
    let mut json = json.as_bytes().to_vec();
    while !json.len().is_multiple_of(4) {
        json.push(b' ');
    }
    let mut body = Vec::new();
    body.extend_from_slice(&(json.len() as u32).to_le_bytes());
    body.extend_from_slice(&CHUNK_JSON.to_le_bytes());
    body.extend_from_slice(&json);
    if let Some(bin) = bin {
        let mut bin = bin.to_vec();
        while !bin.len().is_multiple_of(4) {
            bin.push(0);
        }
        body.extend_from_slice(&(bin.len() as u32).to_le_bytes());
        body.extend_from_slice(&CHUNK_BIN.to_le_bytes());
        body.extend_from_slice(&bin);
    }
    let mut out = b"glTF".to_vec();
    out.extend_from_slice(&2u32.to_le_bytes());
    out.extend_from_slice(&(12 + body.len() as u32).to_le_bytes());
    out.extend_from_slice(&body);
    out
}

/// The scaffolding of a model whose image 0 is `picture`, stored after 4
/// bytes of something else in the binary chunk.
fn model(extensions: &str, picture: &[u8]) -> Vec<u8> {
    let mut bin = vec![1, 2, 3, 4];
    bin.extend_from_slice(picture);
    let json = format!(
        r#"{{"asset":{{"version":"2.0"}},
            "buffers":[{{"byteLength":{len}}}],
            "bufferViews":[{{"buffer":0,"byteOffset":0,"byteLength":4}},
                           {{"buffer":0,"byteOffset":4,"byteLength":{picture}}}],
            "images":[{{"bufferView":1,"mimeType":"image/png"}}],
            "textures":[{{"source":0}}],
            "extensions":{extensions}}}"#,
        len = bin.len(),
        picture = picture.len(),
    );
    glb(&json, Some(&bin))
}

const VROID_URL: &str = "https://hub.vroid.com/license?allowed_to_use_user=everyone&credit=necessary&modification=allow&redistribution=disallow&version=1";

fn vrm0() -> Vec<u8> {
    model(
        &format!(
            r#"{{"VRM":{{"meta":{{"title":"  Mika\n","author":"Ana\u0007 Pérez",
                "licenseName":"Other","otherLicenseUrl":"{VROID_URL}","texture":0}}}}}}"#
        ),
        PNG,
    )
}

fn vrm1() -> Vec<u8> {
    model(
        r#"{"VRMC_vrm":{"specVersion":"1.0","meta":{"name":"Robo","authors":["A"," ","B"],
            "licenseUrl":"https://vrm.dev/licenses/1.0/","allowRedistribution":true,
            "creditNotation":"required","thumbnailImage":0}}}"#,
        JPEG,
    )
}

#[test]
fn a_vrm0_model_reads_its_meta_and_vroid_hub_conditions() {
    let info = read_vrm(&vrm0()).unwrap();
    assert_eq!(info.spec, Spec::Vrm0);
    assert_eq!(info.name, "Mika");
    assert_eq!(info.authors, ["Ana Pérez"]);
    assert_eq!(
        info.license,
        License {
            name: "VRoid Hub license".into(),
            redistribution: Some(false),
            credit_required: Some(true),
            url: Some(VROID_URL.into()),
        }
    );
    let thumbnail = info.thumbnail.unwrap();
    assert_eq!(thumbnail.mime, "image/png");
    assert_eq!(thumbnail.bytes, PNG);
}

#[test]
fn a_vrm1_model_reads_its_meta() {
    let info = read_vrm(&vrm1()).unwrap();
    assert_eq!(info.spec, Spec::Vrm1);
    assert_eq!(info.name, "Robo");
    assert_eq!(info.authors, ["A", "B"]);
    assert_eq!(info.license.name, "VRM Public License 1.0");
    assert_eq!(info.license.redistribution, Some(true));
    assert_eq!(info.license.credit_required, Some(true));
    assert_eq!(
        info.license.url.as_deref(),
        Some("https://vrm.dev/licenses/1.0/")
    );
    let thumbnail = info.thumbnail.unwrap();
    assert_eq!(
        (thumbnail.mime, thumbnail.bytes.as_slice()),
        ("image/jpeg", JPEG)
    );
}

#[test]
fn standard_vrm0_licenses_have_known_conditions() {
    for (raw, name, redistribution, credit) in [
        ("CC0", "CC0", Some(true), Some(false)),
        ("CC_BY_NC_SA", "CC BY-NC-SA", Some(true), Some(true)),
        (
            "Redistribution_Prohibited",
            "Redistribution prohibited",
            Some(false),
            None,
        ),
        ("Other", "Other license", None, None),
        ("", "", None, None),
    ] {
        let file = model(
            &format!(
                r#"{{"VRM":{{"meta":{{"licenseName":"{raw}","otherLicenseUrl":"ftp://x"}}}}}}"#
            ),
            PNG,
        );
        let license = read_vrm(&file).unwrap().license;
        assert_eq!(license.name, name, "{raw}");
        assert_eq!(license.redistribution, redistribution, "{raw}");
        assert_eq!(license.credit_required, credit, "{raw}");
        assert_eq!(license.url, None, "only web addresses are kept");
    }
}

#[test]
fn a_model_without_meta_or_thumbnail_still_reads() {
    let info = read_vrm(&glb(r#"{"extensions":{"VRM":{}}}"#, None)).unwrap();
    assert_eq!(info.spec, Spec::Vrm0);
    assert!(info.name.is_empty() && info.authors.is_empty() && info.thumbnail.is_none());
    // VRM 1.0 wins when a converter left the old extension behind.
    let both =
        r#"{"extensions":{"VRM":{"meta":{"title":"old"}},"VRMC_vrm":{"meta":{"name":"new"}}}}"#;
    assert_eq!(read_vrm(&glb(both, None)).unwrap().name, "new");
}

#[test]
fn plain_gltf_and_garbage_are_refused() {
    assert!(matches!(
        read_vrm(&glb(r#"{"asset":{"version":"2.0"}}"#, None)),
        Err(VrmError::NotVrm)
    ));
    assert!(matches!(
        read_vrm(&glb(r#"{"extensions":{"VRM":true}}"#, None)),
        Err(VrmError::NotVrm)
    ));
    assert!(matches!(read_vrm(b""), Err(VrmError::NotGlb)));
    assert!(matches!(
        read_vrm(b"PK\x03\x04 a zip file"),
        Err(VrmError::NotGlb)
    ));
    let mut version1 = vrm0();
    version1[4] = 1;
    assert!(matches!(read_vrm(&version1), Err(VrmError::Version(1))));
    assert!(matches!(
        read_vrm(&glb("{not json", None)),
        Err(VrmError::Json(_))
    ));
    // The JSON chunk must come first.
    let mut swapped = vrm0();
    swapped[16..20].copy_from_slice(&CHUNK_BIN.to_le_bytes());
    assert!(matches!(read_vrm(&swapped), Err(VrmError::BadChunk)));
}

#[test]
fn every_truncation_is_an_error_not_a_panic() {
    for file in [vrm0(), vrm1()] {
        for len in 0..file.len() {
            assert!(read_vrm(&file[..len]).is_err(), "cut at {len}");
        }
        // Extra bytes after the declared length are ignored.
        let mut longer = file.clone();
        longer.extend_from_slice(b"trailing");
        assert!(read_vrm(&longer).is_ok());
    }
}

#[test]
fn random_bytes_and_flipped_bytes_never_panic() {
    // A small xorshift: deterministic, no dependency.
    let mut state = 0x9E37_79B9_7F4A_7C15_u64;
    let mut next = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    for _ in 0..2000 {
        let len = (next() % 200) as usize;
        let mut bytes: Vec<u8> = (0..len).map(|_| next() as u8).collect();
        if bytes.len() >= 12 && next() % 2 == 0 {
            bytes[..4].copy_from_slice(b"glTF");
            bytes[4..8].copy_from_slice(&2u32.to_le_bytes());
        }
        let _ = read_vrm(&bytes);
    }
    for base in [vrm0(), vrm1()] {
        for _ in 0..3000 {
            let mut bytes = base.clone();
            let at = (next() as usize) % bytes.len();
            bytes[at] = next() as u8;
            let _ = read_vrm(&bytes);
        }
    }
}

#[test]
fn oversize_and_lying_chunks_are_refused() {
    // A JSON chunk claiming more than the limit is refused before reading.
    let mut huge = vrm0();
    huge[12..16].copy_from_slice(&(MAX_JSON_BYTES + 1).to_le_bytes());
    assert!(matches!(read_vrm(&huge), Err(VrmError::JsonTooLarge)));
    // One claiming more than the file holds.
    let mut long = vrm0();
    let past_end = long.len() as u32;
    long[12..16].copy_from_slice(&past_end.to_le_bytes());
    assert!(matches!(read_vrm(&long), Err(VrmError::Truncated)));
    // A header claiming more than the file holds.
    let mut header = vrm0();
    header[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(matches!(read_vrm(&header), Err(VrmError::Truncated)));
    // A binary chunk claiming more than the file holds.
    let file = vrm0();
    let json_len = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
    let mut bin = file.clone();
    let at = 20 + json_len;
    bin[at..at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(matches!(read_vrm(&bin), Err(VrmError::Truncated)));
}

#[test]
fn a_bad_thumbnail_is_left_out_without_refusing_the_model() {
    let meta = r#"{"VRMC_vrm":{"meta":{"name":"x","thumbnailImage":0}}}"#;
    let with_views = |views: &str, buffers: &str| {
        let json = format!(
            r#"{{"buffers":{buffers},"bufferViews":{views},"images":[{{"bufferView":0}}],"extensions":{meta}}}"#
        );
        read_vrm(&glb(&json, Some(PNG))).unwrap().thumbnail
    };
    let fine = format!(r#"[{{"buffer":0,"byteLength":{}}}]"#, PNG.len());
    assert!(with_views(&fine, "[{}]").is_some());
    for views in [
        // Past the end of the binary chunk.
        format!(
            r#"[{{"buffer":0,"byteOffset":8,"byteLength":{}}}]"#,
            PNG.len()
        ),
        // Offsets that overflow.
        r#"[{"buffer":0,"byteOffset":18446744073709551615,"byteLength":2}]"#.to_owned(),
        r#"[{"buffer":0,"byteOffset":-4,"byteLength":2}]"#.to_owned(),
        // Another buffer, no length, zero length, and no such view.
        r#"[{"buffer":1,"byteLength":8}]"#.to_owned(),
        r#"[{"buffer":0}]"#.to_owned(),
        r#"[{"buffer":0,"byteLength":0}]"#.to_owned(),
        "[]".to_owned(),
        // Bigger than a thumbnail may be.
        format!(
            r#"[{{"buffer":0,"byteLength":{}}}]"#,
            MAX_THUMBNAIL_BYTES + 1
        ),
    ] {
        assert!(with_views(&views, "[{}]").is_none(), "{views}");
    }
    // Buffer 0 is an external file, not the binary chunk.
    assert!(with_views(&fine, r#"[{"uri":"x.bin"}]"#).is_none());
    // An image index that is not there, or not an index.
    for image in ["5", "-1", "1.5", "\"0\""] {
        let json = format!(
            r#"{{"bufferViews":[{{"buffer":0,"byteLength":4}}],"images":[{{"bufferView":0}}],
                "extensions":{{"VRMC_vrm":{{"meta":{{"thumbnailImage":{image}}}}}}}}}"#
        );
        assert!(
            read_vrm(&glb(&json, Some(PNG)))
                .unwrap()
                .thumbnail
                .is_none(),
            "{image}"
        );
    }
    // Bytes that are neither PNG nor JPEG, whatever the file claims.
    let gif = model(
        r#"{"VRMC_vrm":{"meta":{"thumbnailImage":0}}}"#,
        b"GIF89a....",
    );
    assert!(read_vrm(&gif).unwrap().thumbnail.is_none());
}

#[test]
fn texts_are_cleaned_and_capped() {
    assert_eq!(clean("  a\tb\n\nc  ", 80), "a b c");
    assert_eq!(clean("\u{202E}evil\u{202C}.exe", 80), "evil.exe");
    assert_eq!(clean(&"é".repeat(200), NAME_MAX).chars().count(), NAME_MAX);
    assert_eq!(clean("abc def", 4), "abc");
    assert_eq!(clean("", 4), "");
    let long_name = format!(
        r#"{{"extensions":{{"VRMC_vrm":{{"meta":{{"name":"{}","authors":["{}"],"licenseUrl":"https://example.com/{}"}}}}}}}}"#,
        "n".repeat(500),
        "a".repeat(500),
        "l".repeat(2000)
    );
    let info = read_vrm(&glb(&long_name, None)).unwrap();
    assert_eq!(info.name.chars().count(), NAME_MAX);
    assert_eq!(info.authors[0].chars().count(), AUTHOR_MAX);
    assert_eq!(info.license.url, None);
    assert_eq!(info.license.name, "");
    let many = format!(
        r#"{{"extensions":{{"VRMC_vrm":{{"meta":{{"authors":[{}]}}}}}}}}"#,
        vec!["\"x\""; 50].join(",")
    );
    assert_eq!(
        read_vrm(&glb(&many, None)).unwrap().authors.len(),
        AUTHORS_MAX
    );
}

#[test]
fn vroid_hub_addresses_are_read_only_from_vroid_hub() {
    assert_eq!(
        vroid_hub_conditions(
            "https://hub.vroid.com/license?credit=unnecessary&redistribution=allow#x"
        ),
        Some((Some(true), Some(false)))
    );
    assert_eq!(vroid_hub_conditions("https://hub.vroid.com/license"), None);
    assert_eq!(
        vroid_hub_conditions("https://example.com/license?redistribution=allow"),
        None
    );
    assert_eq!(
        vroid_hub_conditions("https://hub.vroid.com.evil.io/license?redistribution=allow"),
        None
    );
}

fn temp_file(name: &str, bytes: &[u8]) -> PathBuf {
    let path = std::env::temp_dir().join(format!("muelle-vrm-{}-{name}", std::process::id()));
    fs::write(&path, bytes).unwrap();
    path
}

#[test]
fn files_read_like_memory_and_huge_ones_are_refused() {
    let path = temp_file("model.vrm", &vrm1());
    let info = read_vrm_file(&path);
    let _ = fs::remove_file(&path);
    assert_eq!(info.unwrap(), read_vrm(&vrm1()).unwrap());

    let path = temp_file("huge.vrm", &vrm1());
    // Sparse on most file systems, so this costs no disk space.
    let grown = fs::OpenOptions::new()
        .write(true)
        .open(&path)
        .and_then(|file| file.set_len(MAX_FILE_BYTES + 1));
    let refused = read_vrm_file(&path);
    let _ = fs::remove_file(&path);
    grown.unwrap();
    assert!(matches!(refused, Err(VrmError::TooLarge)));

    let path = temp_file("cut.vrm", &vrm1()[..40]);
    let cut = read_vrm_file(&path);
    let _ = fs::remove_file(&path);
    assert!(matches!(cut, Err(VrmError::Truncated)));

    assert!(matches!(
        read_vrm_file(std::env::temp_dir().join("muelle-vrm-missing.vrm")),
        Err(VrmError::Io(_))
    ));
}

/// The models used while developing companions, when they are present
/// (they are not in the repository).
fn dev_model(name: &str) -> Option<VrmInfo> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../apps/mate/dev-models")
        .join(name);
    if !path.is_file() {
        return None;
    }
    let from_file = read_vrm_file(&path).unwrap();
    let from_memory = read_vrm(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(from_file, from_memory, "{name}");
    Some(from_file)
}

#[test]
fn the_development_models_read_as_expected() {
    if let Some(cute) = dev_model("cutegirl.vrm") {
        assert_eq!(cute.spec, Spec::Vrm0);
        // VRoid Studio leaves the title and author blank.
        assert_eq!((cute.name.as_str(), cute.authors.len()), ("", 0));
        assert_eq!(cute.license.name, "VRoid Hub license");
        assert_eq!(cute.license.credit_required, Some(true));
        assert_eq!(cute.license.redistribution, Some(true));
        assert_eq!(cute.thumbnail.map(|t| t.mime), Some("image/png"));
    }
    if let Some(donny) = dev_model("donny.vrm") {
        assert_eq!(donny.spec, Spec::Vrm0);
        assert_eq!(donny.name, "ドニー");
        assert_eq!(donny.authors, ["不沈空母"]);
        assert_eq!(donny.license.credit_required, Some(false));
        assert_eq!(donny.license.redistribution, Some(true));
        assert!(donny.thumbnail.is_some());
    }
    if let Some(plu) = dev_model("plu.vrm") {
        // Exported by VRoid Studio as VRM 0.x, despite its 1.x version.
        assert_eq!(plu.spec, Spec::Vrm0);
        assert_eq!(plu.license.redistribution, Some(false));
        assert_eq!(plu.license.credit_required, Some(false));
        assert!(plu.thumbnail.is_some());
    }
    if let Some(sample) = dev_model("sample.vrm") {
        assert_eq!(sample.spec, Spec::Vrm1);
        assert_eq!(sample.name, "VRM1_Constraint_Twist_Sample");
        assert_eq!(sample.authors, ["pixiv Inc."]);
        assert_eq!(sample.license.name, "VRM Public License 1.0");
        assert_eq!(sample.license.redistribution, Some(true));
        assert_eq!(sample.license.credit_required, Some(false));
        assert_eq!(sample.thumbnail.map(|t| t.mime), Some("image/png"));
    }
}
