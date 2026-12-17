//! Where each character was, kept across restarts in
//! `%APPDATA%\Muelle\companions-state.json` as
//! `{"places": {id: {"screen": n, "across": share}}}`.

use std::{
    collections::BTreeMap,
    env, fs, io,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

/// More screens than anyone connects: anything past it is a broken file.
const MAX_SCREEN: u32 = 63;

/// The screen and the share of its width, so a resolution change keeps her
/// near where she was.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct SavedPlace {
    pub screen: u32,
    pub across: f64,
}

impl SavedPlace {
    /// A place the front end can use as is; `None` for nonsense.
    pub fn sanitized(self) -> Option<Self> {
        (self.across.is_finite() && self.screen <= MAX_SCREEN).then(|| Self {
            screen: self.screen,
            across: self.across.clamp(0.0, 1.0),
        })
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Places {
    #[serde(default)]
    pub places: BTreeMap<String, SavedPlace>,
}

pub fn default_path() -> PathBuf {
    PathBuf::from(env::var_os("APPDATA").unwrap_or_default())
        .join("Muelle")
        .join("companions-state.json")
}

/// The saved places; empty when the file is missing or unreadable (it only
/// remembers positions, so starting over is harmless). A retired
/// character's place passes to her successor, unless she has her own.
pub fn load(path: &Path) -> Places {
    let Ok(text) = fs::read_to_string(path) else {
        return Places::default();
    };
    let Ok(read) = serde_json::from_str::<Places>(text.trim_start_matches('\u{feff}')) else {
        return Places::default();
    };
    let mut places = BTreeMap::new();
    for (id, place) in read.places {
        let Some(place) = place.sanitized() else {
            continue;
        };
        if let Some(successor) = muelle_config::companion_successor(&id) {
            places.entry(successor.to_owned()).or_insert(place);
        } else if muelle_config::companion_id(&id) {
            places.insert(id, place);
        }
    }
    Places { places }
}

/// Writes the whole file through a temporary one, so a crash or a full disk
/// never leaves half a file.
pub fn save(path: &Path, places: &Places) -> io::Result<()> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    let text = serde_json::to_string_pretty(places).map_err(io::Error::other)?;
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, text)?;
    fs::rename(&temporary, path).inspect_err(|_| {
        let _ = fs::remove_file(&temporary);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let folder = env::temp_dir().join(format!("muelle-mate-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        folder
    }

    #[test]
    fn places_survive_a_save_and_load() {
        let folder = folder("roundtrip");
        let path = folder.join("companions-state.json");
        let mut places = Places::default();
        places.places.insert(
            "cutegirl".into(),
            SavedPlace {
                screen: 1,
                across: 0.25,
            },
        );
        save(&path, &places).expect("save");
        assert_eq!(load(&path), places);
        assert!(!path.with_extension("json.tmp").exists());
        // Saving again replaces the file.
        places.places.insert(
            "kuro".into(),
            SavedPlace {
                screen: 0,
                across: 1.0,
            },
        );
        save(&path, &places).expect("save again");
        assert_eq!(load(&path).places.len(), 2);
        let _ = fs::remove_dir_all(folder);
    }

    #[test]
    fn broken_files_and_entries_are_dropped() {
        let folder = folder("broken");
        fs::create_dir_all(&folder).expect("folder");
        let path = folder.join("companions-state.json");
        assert_eq!(load(&path), Places::default());
        fs::write(&path, "{not json").expect("write");
        assert_eq!(load(&path), Places::default());
        fs::write(
            &path,
            "\u{feff}{\"places\": {\"plu\": {\"screen\": 0, \"across\": 7.5}, \
             \"../evil\": {\"screen\": 0, \"across\": 0.5}, \
             \"chloe\": {\"screen\": 999, \"across\": 0.5}}}",
        )
        .expect("write");
        let read = load(&path);
        assert_eq!(read.places.len(), 1);
        assert_eq!(
            read.places.get("plu"),
            Some(&SavedPlace {
                screen: 0,
                across: 1.0
            })
        );
        let _ = fs::remove_dir_all(folder);
    }

    #[test]
    fn nonsense_places_are_refused() {
        let place = |screen, across| SavedPlace { screen, across }.sanitized();
        assert_eq!(place(0, f64::NAN), None);
        assert_eq!(place(64, 0.5), None);
        assert_eq!(
            place(2, -1.0),
            Some(SavedPlace {
                screen: 2,
                across: 0.0
            })
        );
    }

    #[test]
    fn donnys_place_passes_to_chloe_unless_she_has_one() {
        let folder = folder("successor");
        fs::create_dir_all(&folder).expect("folder");
        let path = folder.join("companions-state.json");
        let donny = "\"donny\": {\"screen\": 1, \"across\": 0.25}";
        fs::write(&path, format!("{{\"places\": {{{donny}}}}}")).expect("write");
        let read = load(&path);
        assert_eq!(read.places.len(), 1);
        assert_eq!(
            read.places.get("chloe"),
            Some(&SavedPlace {
                screen: 1,
                across: 0.25
            })
        );
        fs::write(
            &path,
            format!("{{\"places\": {{{donny}, \"chloe\": {{\"screen\": 0, \"across\": 0.75}}}}}}"),
        )
        .expect("write");
        assert_eq!(
            load(&path).places.get("chloe"),
            Some(&SavedPlace {
                screen: 0,
                across: 0.75
            })
        );
        let _ = fs::remove_dir_all(folder);
    }
}
