//! The Companions page: the characters there are to put out, and the
//! user's own VRM models, which are added and removed here. The companion
//! process (`muelle-mate.exe`) reads the same folders by id.

use std::{
    collections::HashMap,
    env, fs, io,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex, PoisonError},
    thread,
    time::SystemTime,
};

use muelle_config::{USER_COMPANION_PREFIX, companion_id, user_companion_id};
use muelle_vrm::{Thumbnail, VrmError, VrmInfo};
use serde::Serialize;
use windows::{
    Win32::{
        Foundation::{E_FAIL, HWND},
        System::Com::{
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
            CoTaskMemFree, CoUninitialize,
        },
        UI::Shell::{
            Common::COMDLG_FILTERSPEC, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FileOpenDialog,
            IFileOpenDialog, SIGDN_FILESYSPATH,
        },
    },
    core::{HSTRING, PCWSTR, w},
};

/// How a character is drawn: a VRM model, or Kuro, drawn in code.
const KIND_VRM: &str = "vrm";
const KIND_CAT: &str = "cat";

/// A character that ships with Muelle, with the credit its author asked for.
struct BuiltIn {
    id: &'static str,
    name: &'static str,
    author: &'static str,
    credit: &'static str,
    kind: &'static str,
}

/// In `BUILT_IN_COMPANIONS` order (checked by a test).
const BUILT_INS: [BuiltIn; 4] = [
    BuiltIn {
        id: "cutegirl",
        name: "Lizzy",
        author: "Mijuuri",
        credit: "Lizzy: the \"Cute Girl\" model by Mijuuri",
        kind: KIND_VRM,
    },
    BuiltIn {
        id: "chloe",
        name: "Chloe",
        author: "C",
        credit: "Chloe by C",
        kind: KIND_VRM,
    },
    BuiltIn {
        id: "plu",
        name: "Ashley",
        author: "Plu",
        credit: "Ashley: the \"Plu v2.0\" model by Plu, used with the creator's permission",
        kind: KIND_VRM,
    },
    BuiltIn {
        id: "kuro",
        name: "Kuro",
        author: "Muelle",
        credit: "Kuro by Muelle",
        kind: KIND_CAT,
    },
];

/// A character as the page lists it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionEntry {
    id: String,
    name: String,
    author: String,
    /// The credit line a built-in character's author asked for.
    credit: Option<String>,
    license: String,
    /// Whether the author allows sharing the model; `None` if it does not say.
    redistribution: Option<bool>,
    built_in: bool,
    kind: &'static str,
    /// A small picture as a `data:` URL.
    thumbnail: Option<String>,
    /// The model file is not there (a development build has no installed
    /// models) or cannot be read, or, for a built-in character, the
    /// companion process is not installed.
    missing: bool,
}

/// What the page shows of a model file, kept while the file is unchanged.
#[derive(Clone, Debug)]
struct Model {
    name: String,
    author: String,
    license: String,
    redistribution: Option<bool>,
    thumbnail: Option<String>,
}

impl From<VrmInfo> for Model {
    fn from(info: VrmInfo) -> Self {
        Self {
            name: info.name,
            author: info.authors.join(", "),
            license: info.license.name,
            redistribution: info.license.redistribution,
            thumbnail: info.thumbnail.as_ref().and_then(thumbnail_uri),
        }
    }
}

/// The file's size and modification time when it was read.
type Stamp = (u64, Option<SystemTime>);
/// Parsed models by path; a file that failed to read is kept as `None` too.
type Models = HashMap<PathBuf, (Stamp, Option<Model>)>;

/// Reading a model means decoding its thumbnail, which VRoid Studio makes
/// 2048 pixels wide, so coming back to the page reuses what is here.
static MODELS: LazyLock<Mutex<Models>> = LazyLock::new(Mutex::default);

fn models() -> std::sync::MutexGuard<'static, Models> {
    MODELS.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The model at `path`, read once per version of the file.
fn model(path: &Path) -> Option<Model> {
    let metadata = fs::metadata(path).ok().filter(fs::Metadata::is_file)?;
    let stamp = (metadata.len(), metadata.modified().ok());
    if let Some((seen, model)) = models().get(path)
        && *seen == stamp
    {
        return model.clone();
    }
    let model = match muelle_vrm::read_vrm_file(path) {
        Ok(info) => Some(Model::from(info)),
        Err(error) => {
            // The file's name only: the folder would name the user.
            muelle_shell::log::line(&format!(
                "acompañantes: no se pudo leer `{}`: {error}",
                path.file_name().unwrap_or_default().to_string_lossy()
            ));
            None
        }
    };
    models().insert(path.to_owned(), (stamp, model.clone()));
    model
}

/// Reads several models at once, a few at a time: each decodes a large
/// picture, which takes a moment and some memory.
fn read_models(paths: &[PathBuf]) -> Vec<Option<Model>> {
    let mut out = Vec::with_capacity(paths.len());
    for batch in paths.chunks(4) {
        thread::scope(|scope| {
            let readers: Vec<_> = batch
                .iter()
                .map(|path| scope.spawn(move || model(path)))
                .collect();
            out.extend(
                readers
                    .into_iter()
                    .map(|reader| reader.join().ok().flatten()),
            );
        });
    }
    out
}

/// Where the installer puts the built-in models: beside the programs.
fn built_in_folder() -> Option<PathBuf> {
    Some(env::current_exe().ok()?.with_file_name("companions"))
}

/// The companion process, installed beside the programs unless the user
/// left the desktop companions out when installing.
const MATE_EXE: &str = "muelle-mate.exe";

/// Whether the companion process is installed beside Settings. Without it
/// no character can come out: the installer leaves it out, with the
/// built-in models, when the user unchecks the desktop companions. A
/// development build runs from `target`, where nothing is installed, and
/// counts as installed, as it always has.
fn mate_installed() -> bool {
    cfg!(debug_assertions) || env::current_exe().is_ok_and(|exe| mate_beside(&exe))
}

/// Whether `muelle-mate.exe` is a file in the folder of the program `exe`.
fn mate_beside(exe: &Path) -> bool {
    exe.with_file_name(MATE_EXE).is_file()
}

/// Whether the desktop companions are installed. If not, the page says how
/// to add them and leaves the saved choices as they are.
#[tauri::command]
pub fn companions_installed() -> bool {
    mate_installed()
}

/// `%APPDATA%\Muelle\companions`, beside the configuration.
fn user_folder() -> PathBuf {
    muelle_config::default_path().with_file_name("companions")
}

/// The file of a character the user added, from its id alone; `None` for
/// any other id. Paths are never taken from the window.
fn user_file(id: &str) -> Option<PathBuf> {
    let stem = id.strip_prefix(USER_COMPANION_PREFIX)?;
    companion_id(id).then(|| user_folder().join(format!("{stem}.vrm")))
}

/// The user's models, by id. A file whose name is not one an id leads back
/// to is left out: the companion process could not find it by its id.
fn user_models() -> Vec<(String, PathBuf)> {
    let Ok(folder) = fs::read_dir(user_folder()) else {
        return Vec::new();
    };
    let mut found: Vec<(String, PathBuf)> = folder
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .filter_map(|entry| {
            let path = entry.path();
            if !path
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("vrm"))
            {
                return None;
            }
            let id = format!("{USER_COMPANION_PREFIX}{}", path.file_stem()?.to_str()?);
            companion_id(&id).then_some((id, path))
        })
        .collect();
    found.sort();
    found
}

/// A built-in character as listed; `mate` says whether the companion
/// process is installed, without which none of them can come out, Kuro
/// included, though she needs no model file.
fn built_in_entry(built_in: &BuiltIn, model: Option<Model>, mate: bool) -> CompanionEntry {
    let vrm = built_in.kind == KIND_VRM;
    CompanionEntry {
        id: built_in.id.to_owned(),
        // The names and authors are fixed: two of the files have no title.
        name: built_in.name.to_owned(),
        author: built_in.author.to_owned(),
        credit: Some(built_in.credit.to_owned()),
        license: model
            .as_ref()
            .map(|model| model.license.clone())
            .unwrap_or_default(),
        redistribution: model.as_ref().and_then(|model| model.redistribution),
        built_in: true,
        kind: built_in.kind,
        missing: !mate || (vrm && model.is_none()),
        thumbnail: model.and_then(|model| model.thumbnail),
    }
}

fn user_entry(id: String, model: Option<Model>) -> CompanionEntry {
    let stem = id.strip_prefix(USER_COMPANION_PREFIX).unwrap_or(&id);
    let model = model.as_ref();
    CompanionEntry {
        name: model
            .map(|model| model.name.clone())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| stem.to_owned()),
        author: model.map(|model| model.author.clone()).unwrap_or_default(),
        credit: None,
        license: model.map(|model| model.license.clone()).unwrap_or_default(),
        redistribution: model.and_then(|model| model.redistribution),
        built_in: false,
        kind: KIND_VRM,
        thumbnail: model.and_then(|model| model.thumbnail.clone()),
        missing: model.is_none(),
        id,
    }
}

fn list() -> Vec<CompanionEntry> {
    let installed = built_in_folder();
    let mate = mate_installed();
    let users = user_models();
    // Each character's file, if it has one, in the order of the list.
    let files: Vec<Option<PathBuf>> = BUILT_INS
        .iter()
        .map(|built_in| {
            let folder = installed.as_ref().filter(|_| built_in.kind == KIND_VRM)?;
            Some(folder.join(format!("{}.vrm", built_in.id)))
        })
        .chain(users.iter().map(|(_, path)| Some(path.clone())))
        .collect();
    let present: Vec<PathBuf> = files.iter().flatten().cloned().collect();
    let mut read = read_models(&present).into_iter();
    let mut models = files
        .iter()
        .map(|file| file.as_ref().and_then(|_| read.next().flatten()));
    let mut entries: Vec<CompanionEntry> = BUILT_INS
        .iter()
        .map(|built_in| built_in_entry(built_in, models.next().flatten(), mate))
        .collect();
    entries.extend(
        users
            .into_iter()
            .map(|(id, _)| user_entry(id, models.next().flatten())),
    );
    entries
}

/// Every character: the built-in ones in their order, then the user's.
#[tauri::command]
pub async fn companions_list() -> Vec<CompanionEntry> {
    tauri::async_runtime::spawn_blocking(list)
        .await
        .unwrap_or_default()
}

/// Why a model could not be added, as the window explains it.
#[derive(Debug, PartialEq, Eq)]
enum Problem {
    /// Not a VRM model, or a damaged one.
    Format,
    /// Over `muelle_vrm::MAX_FILE_BYTES`.
    Size,
    /// It could not be read or copied.
    Save,
}

impl Problem {
    fn code(&self) -> &'static str {
        match self {
            Self::Format => "format",
            Self::Size => "size",
            Self::Save => "save",
        }
    }
}

impl From<VrmError> for Problem {
    fn from(error: VrmError) -> Self {
        match error {
            VrmError::TooLarge => Self::Size,
            VrmError::Io(_) => Self::Save,
            _ => Self::Format,
        }
    }
}

impl From<io::Error> for Problem {
    fn from(_: io::Error) -> Self {
        Self::Save
    }
}

/// Asks for a VRM model, checks it and keeps a copy among the user's
/// characters; returns it, or `None` if the user cancels. A refused model
/// fails with a `Problem` code. `models` names the dialog's file type.
#[tauri::command]
pub async fn companions_add(
    window: tauri::WebviewWindow,
    models: String,
) -> Result<Option<CompanionEntry>, String> {
    let owner = window
        .hwnd()
        .map(|hwnd| hwnd.0 as isize)
        .unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(picked) = pick_vrm(owner, &models) else {
            return Ok(None);
        };
        add(&picked, &user_folder()).map(Some).map_err(|problem| {
            muelle_shell::log::line(&format!(
                "acompañantes: no se pudo añadir `{}`: {}",
                picked.file_name().unwrap_or_default().to_string_lossy(),
                problem.code()
            ));
            problem.code().to_owned()
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Copies a checked model into `folder` under a name of its own.
fn add(picked: &Path, folder: &Path) -> Result<CompanionEntry, Problem> {
    // Checked before copying, so a wrong file costs no disk space.
    let info = muelle_vrm::read_vrm_file(picked)?;
    let id = picked
        .file_stem()
        .and_then(|stem| stem.to_str())
        .and_then(user_companion_id)
        .or_else(|| user_companion_id(&info.name))
        .unwrap_or_else(|| format!("{USER_COMPANION_PREFIX}companion"));
    let base = id.strip_prefix(USER_COMPANION_PREFIX).unwrap_or(&id);
    fs::create_dir_all(folder)?;
    let stem = free_stem(folder, base).ok_or(Problem::Save)?;
    let target = folder.join(format!("{stem}.vrm"));
    // Copied under another name first: the companion process never sees a
    // half-written model, and a failed copy leaves nothing behind.
    let part = folder.join(format!("{stem}.vrm.part"));
    let copied = fs::copy(picked, &part)
        .and_then(|_| writable(&part))
        .map_err(Problem::from)
        // The copy is what the companion will load, so it is what is checked.
        .and_then(|()| muelle_vrm::read_vrm_file(&part).map_err(Problem::from))
        .and_then(|_| fs::rename(&part, &target).map_err(Problem::from));
    if let Err(problem) = copied {
        let _ = fs::remove_file(&part);
        return Err(problem);
    }
    let id = format!("{USER_COMPANION_PREFIX}{stem}");
    Ok(user_entry(id, model(&target)))
}

/// Copying keeps a read-only source's attribute, which would make Remove
/// fail later: Windows does not delete read-only files.
#[allow(
    clippy::permissions_set_readonly_false,
    reason = "Windows only: clears the read-only attribute, not Unix permissions"
)]
fn writable(path: &Path) -> io::Result<()> {
    let mut permissions = fs::metadata(path)?.permissions();
    if permissions.readonly() {
        permissions.set_readonly(false);
        fs::set_permissions(path, permissions)?;
    }
    Ok(())
}

/// `base`, or `base-2`, `base-3`… whichever no file uses yet, within the
/// length an id allows.
fn free_stem(folder: &Path, base: &str) -> Option<String> {
    (1..1000).find_map(|n: usize| {
        let stem = if n == 1 {
            base.to_owned()
        } else {
            let suffix = format!("-{n}");
            // Ids are ASCII, so any byte is a character boundary.
            let head = base
                .get(..base.len().min(48 - suffix.len()))?
                .trim_end_matches('-');
            format!("{head}{suffix}")
        };
        let free = companion_id(&format!("{USER_COMPANION_PREFIX}{stem}"))
            && !folder.join(format!("{stem}.vrm")).exists()
            && !folder.join(format!("{stem}.vrm.part")).exists();
        free.then_some(stem)
    })
}

/// Deletes a model the user added. Only `user-` ids are accepted, and the
/// file is found from the id, never from a path the window sends.
#[tauri::command]
pub async fn companions_remove(id: String) -> Result<(), String> {
    let path = user_file(&id).ok_or_else(|| "no es un acompañante del usuario".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        models().remove(&path);
        match fs::remove_file(&path) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => {
                muelle_shell::log::line(&format!(
                    "acompañantes: no se pudo quitar `{id}`: {error}"
                ));
                Err(error.to_string())
            }
            _ => Ok(()),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Asks for a `.vrm` file with the standard Windows dialog, as Settings
/// asks for the menu bar's picture; `None` if the user cancels.
fn pick_vrm(owner: isize, models: &str) -> Option<PathBuf> {
    // SAFETY: Balanced below, once every COM object is released.
    let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let picked = pick_in_apartment(owner, models);
    if com.is_ok() {
        // SAFETY: Balances the successful initialization above.
        unsafe { CoUninitialize() };
    }
    picked.ok().map(PathBuf::from)
}

fn pick_in_apartment(owner: isize, models: &str) -> windows::core::Result<String> {
    // SAFETY: COM calls with arguments that live for each call; the path the
    // dialog returns is freed once copied.
    unsafe {
        let dialog: IFileOpenDialog =
            CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        dialog.SetOptions(dialog.GetOptions()? | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST)?;
        let models = HSTRING::from(models);
        dialog.SetFileTypes(&[COMDLG_FILTERSPEC {
            pszName: PCWSTR(models.as_ptr()),
            pszSpec: w!("*.vrm"),
        }])?;
        // Cancelling is an error here, and ends the pick.
        dialog.Show(Some(HWND(owner as *mut _)))?;
        let raw = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = raw.to_string();
        CoTaskMemFree(Some(raw.0.cast()));
        path.map_err(|_| E_FAIL.into())
    }
}

/// The longest side of a card's picture, in pixels: twice its size on
/// screen, for high-DPI displays.
const PICTURE_SIZE: u32 = 192;
/// The most memory decoding a thumbnail may take (2048 × 2048 RGBA is 16 MB).
const DECODE_LIMIT: usize = 32 * 1024 * 1024;
/// A picture that cannot be made smaller is shown as it is up to this size.
const PASS_THROUGH_LIMIT: usize = 512 * 1024;

/// A thumbnail as a small `data:` URL. A PNG is scaled down, so the window
/// receives a few kilobytes instead of VRoid's 3 MB pictures.
fn thumbnail_uri(thumbnail: &Thumbnail) -> Option<String> {
    use base64::Engine;
    let (mime, bytes) = match (thumbnail.mime, small_png(&thumbnail.bytes)) {
        (_, Some(small)) => ("image/png", small),
        (mime, None) if thumbnail.bytes.len() <= PASS_THROUGH_LIMIT => {
            (mime, thumbnail.bytes.clone())
        }
        _ => return None,
    };
    Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/// A PNG scaled to fit `PICTURE_SIZE`, averaging the pixels each one
/// covers. Colors are weighted by alpha so transparent edges do not darken.
/// `None` for anything but a PNG that decodes within `DECODE_LIMIT`.
fn small_png(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut decoder = png::Decoder::new_with_limits(
        io::Cursor::new(bytes),
        png::Limits {
            bytes: DECODE_LIMIT,
        },
    );
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().ok()?;
    let size = reader.output_buffer_size()?;
    if size > DECODE_LIMIT {
        return None;
    }
    let mut pixels = vec![0; size];
    let frame = reader.next_frame(&mut pixels).ok()?;
    let channels = match frame.color_type {
        png::ColorType::Grayscale => 1,
        png::ColorType::GrayscaleAlpha => 2,
        png::ColorType::Rgb => 3,
        png::ColorType::Rgba => 4,
        png::ColorType::Indexed => return None,
    };
    let (width, height) = (frame.width, frame.height);
    if frame.bit_depth != png::BitDepth::Eight || width == 0 || height == 0 || frame.line_size == 0
    {
        return None;
    }
    let scale = (PICTURE_SIZE as f32 / width.max(height) as f32).min(1.0);
    let small_width = ((width as f32 * scale).round() as u32).max(1);
    let small_height = ((height as f32 * scale).round() as u32).max(1);
    // Per small pixel: red, green and blue times alpha, alpha, pixel count.
    let mut sums = vec![[0u64; 5]; (small_width * small_height) as usize];
    for (y, row) in pixels
        .chunks_exact(frame.line_size)
        .take(height as usize)
        .enumerate()
    {
        let small_y = y as u64 * u64::from(small_height) / u64::from(height);
        for (x, pixel) in row.chunks_exact(channels).take(width as usize).enumerate() {
            let small_x = x as u64 * u64::from(small_width) / u64::from(width);
            let [r, g, b, a] = match *pixel {
                [gray] => [gray, gray, gray, 255],
                [gray, alpha] => [gray, gray, gray, alpha],
                [r, g, b] => [r, g, b, 255],
                [r, g, b, a] => [r, g, b, a],
                _ => return None,
            };
            let at = (small_y * u64::from(small_width) + small_x) as usize;
            let sum = sums.get_mut(at)?;
            let a64 = u64::from(a);
            sum[0] += u64::from(r) * a64;
            sum[1] += u64::from(g) * a64;
            sum[2] += u64::from(b) * a64;
            sum[3] += a64;
            sum[4] += 1;
        }
    }
    let mut rgba = Vec::with_capacity(sums.len() * 4);
    for [r, g, b, a, count] in sums {
        let color = |sum: u64| sum.checked_div(a).unwrap_or(0).min(255) as u8;
        rgba.extend_from_slice(&[
            color(r),
            color(g),
            color(b),
            a.checked_div(count).unwrap_or(0).min(255) as u8,
        ]);
    }
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, small_width, small_height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.write_header().ok()?.write_image_data(&rgba).ok()?;
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use muelle_config::BUILT_IN_COMPANIONS;

    use super::*;

    #[test]
    fn built_ins_follow_the_shared_list() {
        let ids: Vec<&str> = BUILT_INS.iter().map(|built_in| built_in.id).collect();
        assert_eq!(ids, BUILT_IN_COMPANIONS);
        let cat: Vec<&str> = BUILT_INS
            .iter()
            .filter(|built_in| built_in.kind == KIND_CAT)
            .map(|built_in| built_in.id)
            .collect();
        assert_eq!(cat, ["kuro"]);
    }

    #[test]
    fn only_user_ids_lead_to_a_file() {
        let file = user_file("user-my-model").unwrap_or_default();
        assert!(file.ends_with(Path::new("companions").join("my-model.vrm")));
        for id in [
            "cutegirl",
            "kuro",
            "user-",
            "user-../x",
            "user-A",
            r"user-..\x",
            "x",
        ] {
            assert_eq!(user_file(id), None, "{id}");
        }
    }

    #[test]
    fn a_missing_built_in_model_shows_its_fixed_name_and_credit() {
        let entry = built_in_entry(&BUILT_INS[0], None, true);
        assert_eq!(entry.name, "Lizzy");
        assert_eq!(
            entry.credit.as_deref(),
            Some("Lizzy: the \"Cute Girl\" model by Mijuuri")
        );
        assert!(entry.missing && entry.built_in && entry.kind == KIND_VRM);
        let kuro = built_in_entry(&BUILT_INS[3], None, true);
        assert!(!kuro.missing && kuro.kind == KIND_CAT);
        let json = serde_json::to_value(&kuro).unwrap_or_default();
        assert_eq!(json["builtIn"], true);
        assert!(json["thumbnail"].is_null());
    }

    #[test]
    fn without_the_companion_process_no_built_in_character_is_available() {
        let model = || Model {
            name: "Lizzy".into(),
            author: "Mijuuri".into(),
            license: "VRoid Hub".into(),
            redistribution: Some(true),
            thumbnail: None,
        };
        assert!(!built_in_entry(&BUILT_INS[0], Some(model()), true).missing);
        for built_in in &BUILT_INS {
            let entry = built_in_entry(built_in, Some(model()), false);
            assert!(entry.missing, "{}", built_in.id);
            // What the page shows of them stays: only coming out is off.
            assert_eq!(entry.name, built_in.name);
        }
        let kuro = built_in_entry(&BUILT_INS[3], None, false);
        assert!(kuro.missing && kuro.kind == KIND_CAT);
    }

    #[test]
    fn the_companion_process_counts_only_as_a_file_beside_the_program() {
        let folder = scratch("installed");
        let exe = folder.join("muelle-settings.exe");
        let _ = fs::write(&exe, b"");
        let alone = mate_beside(&exe);
        // A folder of that name is not the program.
        let _ = fs::create_dir(folder.join(MATE_EXE));
        let folder_named_like_it = mate_beside(&exe);
        let _ = fs::remove_dir(folder.join(MATE_EXE));
        let _ = fs::write(folder.join(MATE_EXE), b"");
        let installed = mate_beside(&exe);
        let _ = fs::remove_dir_all(&folder);

        assert!(!alone);
        assert!(!folder_named_like_it);
        assert!(installed);
    }

    #[test]
    fn user_models_without_a_name_go_by_their_file() {
        let unnamed = Model {
            name: String::new(),
            author: "Ana".into(),
            license: "CC0".into(),
            redistribution: Some(true),
            thumbnail: None,
        };
        let entry = user_entry("user-my-model".into(), Some(unnamed));
        assert_eq!(
            (entry.name.as_str(), entry.author.as_str()),
            ("my-model", "Ana")
        );
        assert!(!entry.built_in && !entry.missing);
        assert!(user_entry("user-broken".into(), None).missing);
    }

    fn scratch(name: &str) -> PathBuf {
        let folder =
            env::temp_dir().join(format!("muelle-companions-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        let _ = fs::create_dir_all(&folder);
        folder
    }

    #[test]
    fn free_stems_count_up_and_stay_valid_ids() {
        let folder = scratch("stems");
        assert_eq!(free_stem(&folder, "mika").as_deref(), Some("mika"));
        let _ = fs::write(folder.join("mika.vrm"), b"");
        let _ = fs::write(folder.join("mika-2.vrm.part"), b"");
        assert_eq!(free_stem(&folder, "mika").as_deref(), Some("mika-3"));
        let long = "a-".repeat(23) + "bb";
        assert_eq!(long.len(), 48);
        let _ = fs::write(folder.join(format!("{long}.vrm")), b"");
        let next = free_stem(&folder, &long).unwrap_or_default();
        assert!(companion_id(&format!("user-{next}")), "{next}");
        assert!(next.ends_with("-2") && next.len() <= 48, "{next}");
        let _ = fs::remove_dir_all(&folder);
    }

    /// A minimal VRM 1.0 file named `name`.
    fn tiny_vrm(name: &str) -> Vec<u8> {
        let mut json = format!(r#"{{"extensions":{{"VRMC_vrm":{{"meta":{{"name":"{name}"}}}}}}}}"#)
            .into_bytes();
        while !json.len().is_multiple_of(4) {
            json.push(b' ');
        }
        let mut out = b"glTF".to_vec();
        out.extend_from_slice(&2u32.to_le_bytes());
        out.extend_from_slice(&(20 + json.len() as u32).to_le_bytes());
        out.extend_from_slice(&(json.len() as u32).to_le_bytes());
        out.extend_from_slice(&0x4E4F_534Au32.to_le_bytes());
        out.extend_from_slice(&json);
        out
    }

    #[test]
    #[allow(
        clippy::permissions_set_readonly_false,
        reason = "puts the scratch file back as it was"
    )]
    fn adding_checks_the_model_and_copies_it_under_a_free_name() {
        let source = scratch("source");
        let folder = scratch("added");
        let picked = source.join("My Model (v2).VRM");
        let _ = fs::write(&picked, tiny_vrm("Mika"));
        // As the development models are: the copy must still be removable.
        if let Ok(mut permissions) = fs::metadata(&picked).map(|metadata| metadata.permissions()) {
            permissions.set_readonly(true);
            let _ = fs::set_permissions(&picked, permissions);
        }
        let first = add(&picked, &folder);
        let second = add(&picked, &folder);
        let unnamed = source.join("初音.vrm");
        let _ = fs::write(&unnamed, tiny_vrm("Miku 2"));
        let by_title = add(&unnamed, &folder);
        let bad = source.join("notes.vrm");
        let _ = fs::write(&bad, b"not a model at all");
        let refused = add(&bad, &folder);
        let copy_writable = fs::metadata(folder.join("my-model-v2.vrm"))
            .is_ok_and(|metadata| !metadata.permissions().readonly());
        let left: Vec<_> = fs::read_dir(&folder)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        if let Ok(mut permissions) = fs::metadata(&picked).map(|metadata| metadata.permissions()) {
            permissions.set_readonly(false);
            let _ = fs::set_permissions(&picked, permissions);
        }
        let _ = fs::remove_dir_all(&source);
        let _ = fs::remove_dir_all(&folder);

        assert!(copy_writable);
        let first = first.map(|entry| entry.id);
        assert_eq!(first.as_deref(), Ok("user-my-model-v2"));
        assert_eq!(
            second.map(|entry| entry.id).as_deref(),
            Ok("user-my-model-v2-2")
        );
        assert_eq!(by_title.map(|entry| entry.id).as_deref(), Ok("user-miku-2"));
        assert_eq!(refused.map(|entry| entry.id), Err(Problem::Format));
        let mut left = left;
        left.sort();
        assert_eq!(left, ["miku-2.vrm", "my-model-v2-2.vrm", "my-model-v2.vrm"]);
    }

    #[test]
    fn pictures_are_scaled_down_with_their_alpha() {
        let (width, height) = (400u32, 200u32);
        let mut rgba = Vec::new();
        for _ in 0..width * height {
            rgba.extend_from_slice(&[255, 0, 0, 255]);
        }
        let mut big = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut big, width, height);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let written = encoder
                .write_header()
                .and_then(|mut writer| writer.write_image_data(&rgba));
            assert!(written.is_ok());
        }
        let small = small_png(&big).unwrap_or_default();
        let mut decoder = png::Decoder::new(io::Cursor::new(small.as_slice()));
        decoder.set_transformations(png::Transformations::IDENTITY);
        let reader = decoder.read_info();
        let info = reader.as_ref().map(|reader| reader.info());
        assert_eq!(
            info.map(|info| (info.width, info.height)).ok(),
            Some((PICTURE_SIZE, PICTURE_SIZE / 2))
        );
        assert_eq!(small_png(b"\x89PNG\r\n\x1a\nbroken"), None);
        let jpeg = Thumbnail {
            mime: "image/jpeg",
            bytes: vec![0xFF, 0xD8, 0xFF, 0xE0],
        };
        assert_eq!(
            thumbnail_uri(&jpeg).as_deref(),
            Some("data:image/jpeg;base64,/9j/4A==")
        );
    }
}
