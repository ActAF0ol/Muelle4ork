//! Which characters come out, where their model files are, and reading one
//! safely: a VRM file is a binary glTF (`.glb`) the user may have picked
//! from anywhere.

use std::{
    fs::File,
    io::{self, Read},
    path::{Path, PathBuf},
};

use muelle_config::USER_COMPANION_PREFIX;
use serde::Serialize;

/// The largest model the window is given; bigger files are refused before
/// anything is read.
pub const MAX_MODEL_BYTES: u64 = 128 * 1024 * 1024;

/// `kuro` is drawn in code: no file.
pub const CAT: &str = "kuro";

/// The most characters out at once: their windows are numbered from 0.
pub const MAX_OUT: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Vrm,
    Cat,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Character {
    pub id: String,
    pub kind: Kind,
    pub name: String,
    /// The model file; `None` for the cat.
    pub model: Option<PathBuf>,
}

/// The name shown for a character: the built-ins' own, a user model's file
/// name.
pub fn display_name(id: &str) -> String {
    match id {
        "cutegirl" => "Cute Girl".to_owned(),
        "chloe" => "Chloe".to_owned(),
        "plu" => "Plu".to_owned(),
        CAT => "Kuro".to_owned(),
        other => other
            .strip_prefix(USER_COMPANION_PREFIX)
            .unwrap_or(other)
            .to_owned(),
    }
}

/// Where a character's model lives: built-ins in `installed` (the
/// `companions` folder beside the programs), the user's in `user`
/// (`%APPDATA%\Muelle\companions`). `None` for the cat and for ids that are
/// not characters.
pub fn model_path(id: &str, installed: &Path, user: &Path) -> Option<PathBuf> {
    if id == CAT || !muelle_config::companion_id(id) {
        return None;
    }
    Some(match id.strip_prefix(USER_COMPANION_PREFIX) {
        // `companion_id` allows only lowercase letters, digits and hyphens
        // here, so the name cannot leave the folder.
        Some(stem) => user.join(format!("{stem}.vrm")),
        None => installed.join(format!("{id}.vrm")),
    })
}

/// The characters to show for `ids`, in order, and the ids left out because
/// their model file is missing (with the path looked at).
pub fn resolve(
    ids: &[String],
    installed: &[&Path],
    user: &Path,
) -> (Vec<Character>, Vec<(String, PathBuf)>) {
    let mut found = Vec::new();
    let mut missing = Vec::new();
    for id in ids {
        if !muelle_config::companion_id(id) || found.iter().any(|c: &Character| &c.id == id) {
            continue;
        }
        if id == CAT {
            found.push(Character {
                id: id.clone(),
                kind: Kind::Cat,
                name: display_name(id),
                model: None,
            });
            continue;
        }
        let paths: Vec<PathBuf> = installed
            .iter()
            .filter_map(|folder| model_path(id, folder, user))
            .collect();
        match paths.iter().find(|path| path.is_file()) {
            Some(path) => found.push(Character {
                id: id.clone(),
                kind: Kind::Vrm,
                name: display_name(id),
                model: Some(path.clone()),
            }),
            None => missing.push((id.clone(), paths.into_iter().next().unwrap_or_default())),
        }
    }
    (found, missing)
}

/// What it takes to go from the characters out (`out`, by id, in window
/// order) to `wanted`: the places in `out` of those put away, and the
/// wanted characters not out yet, in order. An empty `wanted` puts every
/// one away and brings none out.
pub fn changes<'a>(out: &[&str], wanted: &'a [Character]) -> (Vec<usize>, Vec<&'a Character>) {
    let away = out
        .iter()
        .enumerate()
        .filter(|(_, id)| !wanted.iter().any(|c| c.id == **id))
        .map(|(place, _)| place)
        .collect();
    let new = wanted
        .iter()
        .filter(|c| !out.contains(&c.id.as_str()))
        .collect();
    (away, new)
}

/// Why a file is not a model the window may load.
#[derive(Debug, PartialEq, Eq)]
pub enum BadModel {
    TooBig,
    NotGlb,
}

impl std::fmt::Display for BadModel {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::TooBig => "el modelo pasa de 128 MB",
            Self::NotGlb => "no es un archivo VRM (glTF binario)",
        })
    }
}

/// Checks a file's size and its binary glTF header (magic `glTF`, version
/// 2, a total length that fits the file) before it is read whole.
pub fn check_header(header: &[u8], file_len: u64) -> Result<(), BadModel> {
    if file_len > MAX_MODEL_BYTES {
        return Err(BadModel::TooBig);
    }
    let word = |at: usize| {
        header
            .get(at..at + 4)
            .and_then(|bytes| bytes.try_into().ok())
            .map(u32::from_le_bytes)
    };
    match (header.get(..4), word(4), word(8)) {
        (Some(b"glTF"), Some(2), Some(length)) if u64::from(length) <= file_len && length >= 20 => {
            Ok(())
        }
        _ => Err(BadModel::NotGlb),
    }
}

/// Reads a model file after checking it. The read stops at the size first
/// seen, so a file growing meanwhile cannot make it bigger.
pub fn read_model(path: &Path) -> io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let mut header = [0u8; 12];
    file.read_exact(&mut header)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, BadModel::NotGlb.to_string()))?;
    check_header(&header, len)
        .map_err(|bad| io::Error::new(io::ErrorKind::InvalidData, bad.to_string()))?;
    let mut bytes = Vec::with_capacity(len as usize);
    bytes.extend_from_slice(&header);
    file.take(len - header.len() as u64)
        .read_to_end(&mut bytes)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn glb(length: u32) -> Vec<u8> {
        let mut bytes = b"glTF".to_vec();
        bytes.extend_from_slice(&2u32.to_le_bytes());
        bytes.extend_from_slice(&length.to_le_bytes());
        bytes
    }

    #[test]
    fn names_are_the_built_ins_own_or_the_file_name() {
        assert_eq!(display_name("cutegirl"), "Cute Girl");
        assert_eq!(display_name("chloe"), "Chloe");
        assert_eq!(display_name("plu"), "Plu");
        assert_eq!(display_name("kuro"), "Kuro");
        assert_eq!(display_name("user-my-model-2"), "my-model-2");
    }

    #[test]
    fn model_paths_stay_in_their_folders() {
        let (installed, user) = (
            Path::new("/install/companions"),
            Path::new("/data/companions"),
        );
        assert_eq!(
            model_path("plu", installed, user),
            Some(installed.join("plu.vrm"))
        );
        assert_eq!(
            model_path("user-miku", installed, user),
            Some(user.join("miku.vrm"))
        );
        assert_eq!(model_path("kuro", installed, user), None);
        assert_eq!(model_path("user-../x", installed, user), None);
        assert_eq!(model_path("nobody", installed, user), None);
    }

    #[test]
    fn missing_models_are_left_out_and_the_cat_needs_none() {
        let folder = std::env::temp_dir().join(format!("muelle-mate-chars-{}", std::process::id()));
        std::fs::create_dir_all(&folder).expect("folder");
        let mut model = glb(20);
        model.resize(20, 0);
        std::fs::write(folder.join("plu.vrm"), model).expect("write");
        let ids = ["kuro", "chloe", "plu", "plu", "bad id"].map(str::to_owned);
        let (found, missing) = resolve(&ids, &[folder.as_path()], &folder);
        assert_eq!(
            found
                .iter()
                .map(|c| (c.id.as_str(), c.kind))
                .collect::<Vec<_>>(),
            [("kuro", Kind::Cat), ("plu", Kind::Vrm)]
        );
        assert_eq!(
            found[1].model.as_deref(),
            Some(folder.join("plu.vrm").as_path())
        );
        assert_eq!(missing, [("chloe".to_owned(), folder.join("chloe.vrm"))]);
        assert_eq!(read_model(&folder.join("plu.vrm")).expect("read").len(), 20);
        let _ = std::fs::remove_dir_all(folder);
    }

    #[test]
    fn no_characters_chosen_means_none_out_and_nothing_missing() {
        let folder = Path::new("/nowhere/companions");
        let (found, missing) = resolve(&[], &[folder], folder);
        assert!(found.is_empty() && missing.is_empty());
    }

    fn character(id: &str) -> Character {
        Character {
            id: id.to_owned(),
            kind: if id == CAT { Kind::Cat } else { Kind::Vrm },
            name: display_name(id),
            model: None,
        }
    }

    #[test]
    fn an_empty_list_puts_every_one_away_and_a_new_one_comes_back() {
        let none: [Character; 0] = [];
        assert_eq!(changes(&["kuro", "plu"], &none), (vec![0, 1], vec![]));
        assert_eq!(changes(&[], &none), (vec![], vec![]));
        let kuro = [character("kuro")];
        assert_eq!(changes(&[], &kuro), (vec![], vec![&kuro[0]]));
        assert_eq!(changes(&["kuro"], &kuro), (vec![], vec![]));
        let two = [character("chloe"), character("kuro")];
        assert_eq!(
            changes(&["plu", "kuro"], &two),
            (vec![0], vec![&two[0]]),
            "plu goes, kuro stays, chloe comes"
        );
    }

    #[test]
    fn only_binary_gltf_files_of_a_sane_size_are_read() {
        assert_eq!(check_header(&glb(1000), 1000), Ok(()));
        assert_eq!(check_header(&glb(1000), 999), Err(BadModel::NotGlb));
        assert_eq!(check_header(&glb(4), 1000), Err(BadModel::NotGlb));
        assert_eq!(
            check_header(&glb(1000), MAX_MODEL_BYTES + 1),
            Err(BadModel::TooBig)
        );
        let mut v1 = glb(1000);
        v1[4] = 1;
        assert_eq!(check_header(&v1, 1000), Err(BadModel::NotGlb));
        assert_eq!(check_header(b"PK\x03\x04", 1000), Err(BadModel::NotGlb));
        assert_eq!(check_header(&[], 0), Err(BadModel::NotGlb));
    }
}
