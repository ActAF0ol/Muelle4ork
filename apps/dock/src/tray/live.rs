//! The latest picture each notification icon was given, as the relay
//! (`relay`) saw apps send them. Looked up by the identity Shell gives the
//! icon: its GUID, else its window and id.
use muelle_shell::icons::IconImage;
use std::sync::{Arc, Mutex};
use windows::core::GUID;

/// Bounded all the same: an entry per icon the relay saw.
const MOST: usize = 256;

/// Which notification icon an image belongs to, as Shell identifies it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Identity {
    Guid(GUID),
    Window { hwnd: isize, id: u32 },
}

struct Entry {
    guid: GUID,
    hwnd: isize,
    id: u32,
    image: Arc<IconImage>,
}

impl Entry {
    fn is(&self, guid: GUID, hwnd: isize, id: u32) -> bool {
        if guid == GUID::zeroed() {
            self.guid == GUID::zeroed() && self.hwnd == hwnd && self.id == id
        } else {
            self.guid == guid
        }
    }

    fn matches(&self, identity: Identity) -> bool {
        match identity {
            Identity::Guid(guid) => guid != GUID::zeroed() && self.guid == guid,
            Identity::Window { hwnd, id } => self.hwnd == hwnd && self.id == id,
        }
    }
}

/// The latest picture each icon was given.
#[derive(Default)]
pub(super) struct Store(Mutex<Vec<Entry>>);

impl Store {
    /// The pictures of this run, shared by every menu bar the dock builds.
    pub fn process() -> Arc<Self> {
        static STORE: std::sync::OnceLock<Arc<Store>> = std::sync::OnceLock::new();
        STORE.get_or_init(|| Arc::new(Self::default())).clone()
    }

    pub fn image(&self, identity: Identity) -> Option<Arc<IconImage>> {
        let entries = self.0.lock().ok()?;
        entries
            .iter()
            .find(|entry| entry.matches(identity))
            .map(|entry| entry.image.clone())
    }

    pub fn clear(&self) {
        if let Ok(mut entries) = self.0.lock() {
            entries.clear();
        }
    }

    /// Forgets icons whose window is gone: their app exited without
    /// removing them, and a new window could reuse the handle.
    pub fn retain_windows(&self, alive: impl Fn(isize) -> bool) {
        if let Ok(mut entries) = self.0.lock() {
            entries.retain(|entry| alive(entry.hwnd));
        }
    }

    /// Records an icon's image (`None`: it has none to show). True when what
    /// would be drawn changed; an app setting the same picture again is not a
    /// change, so it costs no redraw.
    pub fn put(&self, guid: GUID, hwnd: isize, id: u32, image: Option<IconImage>) -> bool {
        let Ok(mut entries) = self.0.lock() else {
            return false;
        };
        let at = entries.iter().position(|entry| entry.is(guid, hwnd, id));
        match (at, image) {
            (Some(at), None) => {
                entries.remove(at);
                true
            }
            (None, None) => false,
            (Some(at), Some(image)) => {
                let entry = &mut entries[at];
                entry.hwnd = hwnd;
                entry.id = id;
                if *entry.image == image {
                    return false;
                }
                entry.image = Arc::new(image);
                true
            }
            (None, Some(image)) => {
                if entries.len() >= MOST {
                    entries.remove(0);
                }
                entries.push(Entry {
                    guid,
                    hwnd,
                    id,
                    image: Arc::new(image),
                });
                true
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(shade: u8) -> IconImage {
        IconImage {
            width: 1,
            height: 1,
            bgra: vec![shade, shade, shade, 255],
        }
    }

    const APP: GUID = GUID::from_u128(0x1234);

    #[test]
    fn an_icon_is_found_by_its_guid_or_its_window_and_id() {
        let store = Store::default();
        assert!(store.put(APP, 10, 1, Some(picture(1))));
        assert!(store.put(GUID::zeroed(), 20, 7, Some(picture(2))));
        assert_eq!(store.image(Identity::Guid(APP)).map(|i| i.bgra[0]), Some(1));
        assert_eq!(
            store
                .image(Identity::Window { hwnd: 20, id: 7 })
                .map(|i| i.bgra[0]),
            Some(2)
        );
        assert!(store.image(Identity::Window { hwnd: 20, id: 8 }).is_none());
        assert!(store.image(Identity::Guid(GUID::zeroed())).is_none());
    }

    #[test]
    fn a_new_picture_replaces_the_old_and_the_same_picture_is_no_change() {
        let store = Store::default();
        assert!(store.put(GUID::zeroed(), 20, 7, Some(picture(1))));
        let first = store.image(Identity::Window { hwnd: 20, id: 7 });
        assert!(!store.put(GUID::zeroed(), 20, 7, Some(picture(1))));
        let same = store.image(Identity::Window { hwnd: 20, id: 7 });
        assert!(matches!((&first, &same), (Some(a), Some(b)) if Arc::ptr_eq(a, b)));
        assert!(store.put(GUID::zeroed(), 20, 7, Some(picture(9))));
        assert_eq!(
            store
                .image(Identity::Window { hwnd: 20, id: 7 })
                .map(|i| i.bgra[0]),
            Some(9)
        );
    }

    #[test]
    fn an_icon_without_a_picture_falls_back_to_the_saved_copy() {
        let store = Store::default();
        assert!(store.put(APP, 10, 1, Some(picture(1))));
        assert!(store.put(APP, 10, 1, None));
        assert!(store.image(Identity::Guid(APP)).is_none());
        assert!(!store.put(APP, 10, 1, None));
    }

    #[test]
    fn a_guid_icon_keeps_its_picture_when_its_app_restarts() {
        let store = Store::default();
        assert!(store.put(APP, 10, 1, Some(picture(1))));
        assert!(!store.put(APP, 99, 1, Some(picture(1))));
        assert!(store.image(Identity::Guid(APP)).is_some());
    }

    #[test]
    fn icons_of_closed_windows_are_forgotten() {
        let store = Store::default();
        assert!(store.put(APP, 10, 1, Some(picture(1))));
        assert!(store.put(GUID::zeroed(), 20, 7, Some(picture(2))));
        store.retain_windows(|hwnd| hwnd == 20);
        assert!(store.image(Identity::Guid(APP)).is_none());
        assert!(store.image(Identity::Window { hwnd: 20, id: 7 }).is_some());
    }

    #[test]
    fn the_store_stays_bounded() {
        let store = Store::default();
        for hwnd in 0..(MOST as isize + 10) {
            store.put(GUID::zeroed(), hwnd, 1, Some(picture(1)));
        }
        assert!(store.image(Identity::Window { hwnd: 0, id: 1 }).is_none());
        assert!(
            store
                .image(Identity::Window {
                    hwnd: MOST as isize + 9,
                    id: 1
                })
                .is_some()
        );
    }
}
