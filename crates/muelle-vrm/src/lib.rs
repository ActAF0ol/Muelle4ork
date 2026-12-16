//! Reads what Settings shows about a VRM model: its name, its authors, the
//! conditions it may be used under and its thumbnail. Nothing else of the
//! model is touched: the companion process renders it.
//!
//! VRM files come from anywhere (VRoid Hub, Booth, a friend), so everything
//! here treats them as hostile: every offset and length is checked before it
//! is used, sizes are capped before anything is allocated, and a broken file
//! is an error, never a panic.
//!
//! A VRM is a binary glTF (GLB): a 12-byte header, a JSON chunk describing
//! the scene and an optional binary chunk holding buffers. VRM 0.x keeps its
//! metadata in `extensions.VRM.meta`, VRM 1.0 in `extensions.VRMC_vrm.meta`.

use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};

use serde_json::Value;
use thiserror::Error;

/// The largest file read: well above any avatar from VRoid Studio.
pub const MAX_FILE_BYTES: u64 = 128 * 1024 * 1024;
/// The largest JSON chunk accepted. VRoid's are a few hundred kilobytes.
pub const MAX_JSON_BYTES: u32 = 16 * 1024 * 1024;
/// The largest thumbnail kept; a bigger one is left out, not an error.
pub const MAX_THUMBNAIL_BYTES: u64 = 4 * 1024 * 1024;
/// How many characters of each text are kept.
pub const NAME_MAX: usize = 80;
pub const AUTHOR_MAX: usize = 80;
pub const LICENSE_MAX: usize = 120;
/// At most this many authors are listed.
pub const AUTHORS_MAX: usize = 8;
/// A license address longer than this is not kept.
const URL_MAX: usize = 1024;

const GLB_MAGIC: &[u8; 4] = b"glTF";
const GLB_HEADER: u64 = 12;
const CHUNK_HEADER: u64 = 8;
const CHUNK_JSON: u32 = 0x4E4F_534A;
const CHUNK_BIN: u32 = 0x004E_4942;

/// Which VRM specification a model follows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Spec {
    /// VRM 0.x (`extensions.VRM`), what VRoid Studio exported until 1.x.
    Vrm0,
    /// VRM 1.0 (`extensions.VRMC_vrm`).
    Vrm1,
}

/// What a VRM model says about itself.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VrmInfo {
    pub spec: Spec,
    /// The model's name; empty when the file has none (VRoid Studio leaves
    /// the title blank unless the author fills it in).
    pub name: String,
    pub authors: Vec<String>,
    pub license: License,
    pub thumbnail: Option<Thumbnail>,
}

/// The conditions the author set. `None` means the file does not say.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct License {
    /// A short name for the license, such as "CC BY" or "VRoid Hub license".
    pub name: String,
    /// Whether the model may be shared with others.
    pub redistribution: Option<bool>,
    /// Whether using the model requires crediting its author.
    pub credit_required: Option<bool>,
    /// Where the full license is, if it is an http(s) address.
    pub url: Option<String>,
}

/// The picture the author chose to represent the model.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Thumbnail {
    /// `image/png` or `image/jpeg`, decided from the bytes themselves.
    pub mime: &'static str,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Error)]
pub enum VrmError {
    #[error("could not read the file: {0}")]
    Io(#[from] io::Error),
    #[error("the file is larger than {} MB", MAX_FILE_BYTES / 1024 / 1024)]
    TooLarge,
    #[error("not a binary glTF file")]
    NotGlb,
    #[error("unsupported glTF version {0}")]
    Version(u32),
    #[error("the file is cut short")]
    Truncated,
    #[error("malformed glTF chunk")]
    BadChunk,
    #[error("the glTF description is larger than {} MB", MAX_JSON_BYTES / 1024 / 1024)]
    JsonTooLarge,
    #[error("malformed glTF description: {0}")]
    Json(#[from] serde_json::Error),
    #[error("not a VRM model")]
    NotVrm,
}

/// Reads a VRM model held in memory.
pub fn read_vrm(bytes: &[u8]) -> Result<VrmInfo, VrmError> {
    let mut source = bytes;
    read(&mut source)
}

/// Reads a VRM model from a file. Only the header, the JSON chunk and the
/// thumbnail are read, not the meshes and textures that make up most of it.
pub fn read_vrm_file(path: impl AsRef<Path>) -> Result<VrmInfo, VrmError> {
    let file = File::open(path)?;
    let size = file.metadata()?.len();
    if size > MAX_FILE_BYTES {
        return Err(VrmError::TooLarge);
    }
    read(&mut FileSource { file, size })
}

/// Random access to the bytes of a GLB, wherever they are.
trait Source {
    fn size(&self) -> u64;
    /// Exactly `len` bytes at `offset`; `Truncated` if they are not there.
    fn read_at(&mut self, offset: u64, len: u64) -> Result<Vec<u8>, VrmError>;
}

impl Source for &[u8] {
    fn size(&self) -> u64 {
        self.len() as u64
    }

    fn read_at(&mut self, offset: u64, len: u64) -> Result<Vec<u8>, VrmError> {
        let start = usize::try_from(offset).map_err(|_| VrmError::Truncated)?;
        let len = usize::try_from(len).map_err(|_| VrmError::Truncated)?;
        let end = start.checked_add(len).ok_or(VrmError::Truncated)?;
        self.get(start..end)
            .map(<[u8]>::to_vec)
            .ok_or(VrmError::Truncated)
    }
}

struct FileSource {
    file: File,
    size: u64,
}

impl Source for FileSource {
    fn size(&self) -> u64 {
        self.size
    }

    fn read_at(&mut self, offset: u64, len: u64) -> Result<Vec<u8>, VrmError> {
        // Checked against the size first, so a lying length allocates nothing.
        if offset.checked_add(len).is_none_or(|end| end > self.size) {
            return Err(VrmError::Truncated);
        }
        let len = usize::try_from(len).map_err(|_| VrmError::Truncated)?;
        let mut bytes = vec![0; len];
        self.file.seek(SeekFrom::Start(offset))?;
        self.file.read_exact(&mut bytes).map_err(|error| {
            if error.kind() == io::ErrorKind::UnexpectedEof {
                VrmError::Truncated
            } else {
                VrmError::Io(error)
            }
        })?;
        Ok(bytes)
    }
}

fn u32_at(bytes: &[u8], at: usize) -> Result<u32, VrmError> {
    bytes
        .get(at..at + 4)
        .and_then(|word| word.try_into().ok())
        .map(u32::from_le_bytes)
        .ok_or(VrmError::Truncated)
}

/// Where the binary chunk's bytes are in the file.
#[derive(Clone, Copy)]
struct Bin {
    start: u64,
    len: u64,
}

fn read(source: &mut impl Source) -> Result<VrmInfo, VrmError> {
    if source.size() > MAX_FILE_BYTES {
        return Err(VrmError::TooLarge);
    }
    let header = source.read_at(0, GLB_HEADER).map_err(|error| match error {
        VrmError::Truncated => VrmError::NotGlb,
        error => error,
    })?;
    if header.get(..4) != Some(GLB_MAGIC.as_slice()) {
        return Err(VrmError::NotGlb);
    }
    let version = u32_at(&header, 4)?;
    if version != 2 {
        return Err(VrmError::Version(version));
    }
    // Bytes past the declared length are not part of the model.
    let declared = u64::from(u32_at(&header, 8)?);
    if declared > source.size() {
        return Err(VrmError::Truncated);
    }
    if declared < GLB_HEADER + CHUNK_HEADER {
        return Err(VrmError::BadChunk);
    }

    let chunk = source.read_at(GLB_HEADER, CHUNK_HEADER)?;
    let json_len = u32_at(&chunk, 0)?;
    if u32_at(&chunk, 4)? != CHUNK_JSON {
        return Err(VrmError::BadChunk);
    }
    if json_len > MAX_JSON_BYTES {
        return Err(VrmError::JsonTooLarge);
    }
    let json_start = GLB_HEADER + CHUNK_HEADER;
    let json_end = json_start + u64::from(json_len);
    if json_end > declared {
        return Err(VrmError::Truncated);
    }
    let json = source.read_at(json_start, u64::from(json_len))?;

    // The binary chunk, if any, comes right after the JSON one (chunks are
    // padded to four bytes, so no alignment is needed in a valid file).
    let mut bin = None;
    if json_end + CHUNK_HEADER <= declared {
        let chunk = source.read_at(json_end, CHUNK_HEADER)?;
        let len = u64::from(u32_at(&chunk, 0)?);
        if u32_at(&chunk, 4)? == CHUNK_BIN {
            let start = json_end + CHUNK_HEADER;
            if start + len > declared {
                return Err(VrmError::Truncated);
            }
            bin = Some(Bin { start, len });
        }
    }

    // Exporters pad the chunk with spaces; some with NUL bytes, which JSON
    // does not allow after the value.
    let text = json
        .iter()
        .rposition(|&byte| !matches!(byte, b' ' | b'\t' | b'\r' | b'\n' | 0))
        .map_or(&json[..0], |last| &json[..=last]);
    let gltf: Value = serde_json::from_slice(text)?;
    let extensions = gltf.get("extensions");
    // A file carrying both is a VRM 1.0 that kept its old metadata.
    let (spec, meta) = match (
        extensions.and_then(|ext| ext.get("VRMC_vrm")),
        extensions.and_then(|ext| ext.get("VRM")),
    ) {
        (Some(vrm1), _) if vrm1.is_object() => (Spec::Vrm1, vrm1.get("meta")),
        (_, Some(vrm0)) if vrm0.is_object() => (Spec::Vrm0, vrm0.get("meta")),
        _ => return Err(VrmError::NotVrm),
    };
    let empty = Value::Null;
    let meta = meta.filter(|meta| meta.is_object()).unwrap_or(&empty);
    let text_at = |key: &str| meta.get(key).and_then(Value::as_str).unwrap_or("");

    let (name, authors, license, image) = match spec {
        Spec::Vrm0 => {
            let authors = clean(text_at("author"), AUTHOR_MAX);
            // `texture` names a texture, whose `source` is the image.
            let image = index(meta.get("texture"))
                .and_then(|texture| gltf.get("textures")?.get(texture))
                .and_then(|texture| index(texture.get("source")));
            (
                clean(text_at("title"), NAME_MAX),
                (!authors.is_empty())
                    .then_some(authors)
                    .into_iter()
                    .collect(),
                vrm0_license(meta),
                image,
            )
        }
        Spec::Vrm1 => {
            let authors = meta
                .get("authors")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(|author| clean(author, AUTHOR_MAX))
                .filter(|author| !author.is_empty())
                .take(AUTHORS_MAX)
                .collect();
            (
                clean(text_at("name"), NAME_MAX),
                authors,
                vrm1_license(meta),
                index(meta.get("thumbnailImage")),
            )
        }
    };
    let thumbnail = match (image, bin) {
        (Some(image), Some(bin)) => thumbnail(source, &gltf, image, bin),
        _ => None,
    };
    Ok(VrmInfo {
        spec,
        name,
        authors,
        license,
        thumbnail,
    })
}

/// A glTF array index; anything else (negative, fractional, text) is none.
fn index(value: Option<&Value>) -> Option<usize> {
    usize::try_from(value?.as_u64()?).ok()
}

/// The thumbnail's bytes, if the image is stored in the binary chunk, fits
/// inside it, is small enough and really is a PNG or JPEG. A bad thumbnail
/// leaves the model without one; the model itself may still be fine.
fn thumbnail(source: &mut impl Source, gltf: &Value, image: usize, bin: Bin) -> Option<Thumbnail> {
    let view = index(gltf.get("images")?.get(image)?.get("bufferView"))?;
    let view = gltf.get("bufferViews")?.get(view)?;
    // Buffer 0 without a `uri` is the GLB's own binary chunk.
    if index(view.get("buffer"))? != 0 || gltf.get("buffers")?.get(0)?.get("uri").is_some() {
        return None;
    }
    let offset = match view.get("byteOffset") {
        None => 0,
        Some(offset) => offset.as_u64()?,
    };
    let len = view.get("byteLength")?.as_u64()?;
    if len == 0 || len > MAX_THUMBNAIL_BYTES || offset.checked_add(len)? > bin.len {
        return None;
    }
    let bytes = source.read_at(bin.start.checked_add(offset)?, len).ok()?;
    let mime = image_type(&bytes)?;
    Some(Thumbnail { mime, bytes })
}

/// The picture's type from its first bytes: the file's `mimeType` is the
/// author's claim, the bytes are what a viewer would decode.
fn image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else {
        None
    }
}

fn vrm0_license(meta: &Value) -> License {
    let text_at = |key: &str| meta.get(key).and_then(Value::as_str).unwrap_or("");
    let url = web_address(text_at("otherLicenseUrl"))
        .or_else(|| web_address(text_at("otherPermissionUrl")));
    let raw = text_at("licenseName").trim();
    let (name, redistribution, credit_required) = match raw {
        "Redistribution_Prohibited" => ("Redistribution prohibited", Some(false), None),
        "CC0" => ("CC0", Some(true), Some(false)),
        "CC_BY" => ("CC BY", Some(true), Some(true)),
        "CC_BY_NC" => ("CC BY-NC", Some(true), Some(true)),
        "CC_BY_SA" => ("CC BY-SA", Some(true), Some(true)),
        "CC_BY_NC_SA" => ("CC BY-NC-SA", Some(true), Some(true)),
        "CC_BY_ND" => ("CC BY-ND", Some(true), Some(true)),
        "CC_BY_NC_ND" => ("CC BY-NC-ND", Some(true), Some(true)),
        "" | "Other" => ("", None, None),
        _ => (raw, None, None),
    };
    let mut license = License {
        name: clean(name, LICENSE_MAX),
        redistribution,
        credit_required,
        url,
    };
    // VRoid Hub writes "Other" and puts the real conditions in the address.
    if let Some((redistribution, credit)) =
        [text_at("otherLicenseUrl"), text_at("otherPermissionUrl")]
            .into_iter()
            .find_map(vroid_hub_conditions)
    {
        license.redistribution = license.redistribution.or(redistribution);
        license.credit_required = license.credit_required.or(credit);
        if license.name.is_empty() {
            "VRoid Hub license".clone_into(&mut license.name);
        }
    }
    if license.name.is_empty() && !raw.is_empty() {
        "Other license".clone_into(&mut license.name);
    }
    license
}

fn vrm1_license(meta: &Value) -> License {
    let text_at = |key: &str| meta.get(key).and_then(Value::as_str).unwrap_or("");
    let address = text_at("licenseUrl").trim();
    let url = web_address(address);
    let name = if vpl_1_0(address) {
        "VRM Public License 1.0"
    } else if vroid_hub_conditions(address).is_some() {
        "VRoid Hub license"
    } else if url.is_some() {
        "Custom license"
    } else {
        ""
    };
    License {
        name: name.to_owned(),
        redistribution: meta.get("allowRedistribution").and_then(Value::as_bool),
        credit_required: match text_at("creditNotation") {
            "required" => Some(true),
            "unnecessary" => Some(false),
            _ => None,
        },
        url,
    }
}

/// Whether an address is the VRM Public License 1.0, which VRM 1.0 models
/// name by default.
fn vpl_1_0(address: &str) -> bool {
    let address = address
        .strip_prefix("https://")
        .or_else(|| address.strip_prefix("http://"))
        .unwrap_or("");
    let address = address.strip_suffix('/').unwrap_or(address);
    address == "vrm.dev/licenses/1.0" || address == "vrm.dev/en/licenses/1.0"
}

/// The redistribution and credit conditions in a VRoid Hub license address,
/// e.g. `https://hub.vroid.com/license?…&credit=unnecessary&…&redistribution=allow`.
/// `None` for an address that is not VRoid Hub's.
fn vroid_hub_conditions(address: &str) -> Option<(Option<bool>, Option<bool>)> {
    let rest = address
        .trim()
        .strip_prefix("https://hub.vroid.com/")
        .or_else(|| address.trim().strip_prefix("http://hub.vroid.com/"))?;
    let query = rest.split_once('?')?.1;
    let query = query.split_once('#').map_or(query, |(query, _)| query);
    let (mut redistribution, mut credit) = (None, None);
    for pair in query.split('&') {
        match pair.split_once('=') {
            Some(("redistribution", "allow")) => redistribution = Some(true),
            Some(("redistribution", "disallow")) => redistribution = Some(false),
            Some(("credit", "necessary")) => credit = Some(true),
            Some(("credit", "unnecessary")) => credit = Some(false),
            _ => {}
        }
    }
    Some((redistribution, credit))
}

/// An http(s) address kept as written, or none for anything else (another
/// scheme, spaces, control characters, an absurd length).
fn web_address(address: &str) -> Option<String> {
    let address = address.trim();
    let usable = (address.starts_with("https://") || address.starts_with("http://"))
        && address.len() <= URL_MAX
        && !address.chars().any(|c| c.is_whitespace() || c.is_control());
    usable.then(|| address.to_owned())
}

/// Text from the file made safe to show: one line, without control or
/// bidirectional-override characters (which could disguise a name), trimmed
/// and at most `max` characters.
fn clean(text: &str, max: usize) -> String {
    let mut out = String::new();
    let mut count = 0;
    let mut space = false;
    for c in text.chars() {
        if c.is_control() || c.is_whitespace() {
            space = !out.is_empty();
            continue;
        }
        if matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}')
        {
            continue;
        }
        if space {
            if count + 1 >= max {
                break;
            }
            out.push(' ');
            count += 1;
            space = false;
        }
        if count >= max {
            break;
        }
        out.push(c);
        count += 1;
    }
    out
}

#[cfg(test)]
mod tests;
