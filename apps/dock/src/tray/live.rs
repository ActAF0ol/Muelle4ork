//! Live notification-icon images, straight from Explorer's notification-area
//! manager (`ITrayNotify`, the interface behind Windows' "Notification Area
//! Icons" control panel, which Chromium also uses). Explorer answers a new
//! callback at once with every icon it holds and then reports each change, so
//! an icon's image follows the app. The registry's `IconSnapshot` is only
//! Explorer's saved copy and can keep an app's first image for good: OneDrive
//! starts out offline and stayed drawn that way (issue #121).
//!
//! Read-only: Muelle registers a callback and never sets a preference. When
//! Explorer does not offer the interface, the registry copy is used as before.
#![allow(non_snake_case, reason = "COM methods keep Windows' names")]
use muelle_shell::icons::{IconImage, icon_image};
use std::{
    ffi::c_void,
    sync::{Arc, Mutex},
};
use windows::{
    Win32::{
        Foundation::{HWND, S_OK},
        System::Com::{CLSCTX_ALL, CoCreateInstance},
        UI::WindowsAndMessaging::{FindWindowW, HICON},
    },
    core::{GUID, HRESULT, IUnknown, Interface, PWSTR, w},
};
use windows_core::{IUnknown_Vtbl, implement, interface};

use super::Signal;

/// Explorer's notification-area manager.
const CLSID_TRAY_NOTIFY: GUID = GUID::from_u128(0x25DEAD04_1EAC_4911_9E3A_AD0A4AB560FD);
/// Explorer keeps one entry per icon it has seen; bounded all the same.
const MOST: usize = 256;
/// Notification icons are small; anything larger is not one.
const LARGEST: u32 = 256;

/// One icon as Explorer describes it. The layout belongs to the interface
/// below: it cannot change without the interface's identifier changing.
#[repr(C)]
struct NotifyItem {
    exe_name: PWSTR,
    tip: PWSTR,
    icon: HICON,
    hwnd: HWND,
    preference: u32,
    id: u32,
    guid: GUID,
}

#[interface("D782CCBA-AFB0-43F1-94DB-FDA3779EACCB")]
unsafe trait INotificationCB: IUnknown {
    fn Notify(&self, event: u32, item: *const NotifyItem) -> HRESULT;
}

/// Windows 8 and later. Only the first two methods are declared: Muelle never
/// calls the others (SetPreference, EnableAutoTray, DoAction), which change
/// what Windows shows.
#[interface("D133CE13-3537-48BA-93A7-AFCD5D2053B4")]
unsafe trait ITrayNotify: IUnknown {
    fn RegisterCallback(&self, callback: *mut c_void, cookie: *mut u32) -> HRESULT;
    fn UnregisterCallback(&self, cookie: *mut u32) -> HRESULT;
}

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

/// The latest image Explorer reported for each icon.
#[derive(Default)]
pub(super) struct Store(Mutex<Vec<Entry>>);

impl Store {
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

    /// Records an icon's image (`None`: it has none to show). True when what
    /// would be drawn changed; an app setting the same picture again is not a
    /// change, so it costs no redraw.
    fn put(&self, guid: GUID, hwnd: isize, id: u32, image: Option<IconImage>) -> bool {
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

#[implement(INotificationCB)]
struct Callback {
    store: Arc<Store>,
    signal: Signal,
}

impl INotificationCB_Impl for Callback_Impl {
    unsafe fn Notify(&self, _event: u32, item: *const NotifyItem) -> HRESULT {
        // SAFETY: Explorer passes the item for the duration of this call.
        let Some(item) = (unsafe { item.as_ref() }) else {
            return S_OK;
        };
        // Copied now: Explorer may replace this icon as soon as the call ends.
        let image = (!item.icon.is_invalid())
            .then(|| icon_image(item.icon))
            .flatten()
            .filter(|image| {
                (1..=LARGEST).contains(&image.width) && (1..=LARGEST).contains(&image.height)
            });
        if self
            .store
            .put(item.guid, item.hwnd.0 as isize, item.id, image)
        {
            self.signal.images();
        }
        S_OK
    }
}

/// The taskbar window Explorer runs now (0: none). A new one means Explorer
/// restarted and its notification area with it.
pub(super) fn taskbar() -> isize {
    // SAFETY: Class lookup only.
    unsafe { FindWindowW(w!("Shell_TrayWnd"), None) }.map_or(0, |window| window.0 as isize)
}

/// A callback registered with one Explorer; unregistered when dropped.
pub(super) struct Feed {
    tray: ITrayNotify,
    cookie: u32,
    taskbar: isize,
    _callback: INotificationCB,
}

impl Feed {
    /// Registers with the Explorer that runs `taskbar`. Before this returns,
    /// Explorer has reported every icon it holds into `store`. Called on the
    /// tray worker's MTA, only once Explorer's tray answers.
    pub fn start(store: &Arc<Store>, signal: Signal, taskbar: isize) -> Option<Self> {
        store.clear();
        // SAFETY: Explorer's own class, as Chromium creates it. The callback
        // and its store outlive the registration (dropped after unregistering).
        let feed = unsafe {
            let unknown: IUnknown = CoCreateInstance(&CLSID_TRAY_NOTIFY, None, CLSCTX_ALL).ok()?;
            let tray: ITrayNotify = unknown.cast().ok()?;
            let callback: INotificationCB = Callback {
                store: store.clone(),
                signal,
            }
            .into();
            let mut cookie = 0;
            tray.RegisterCallback(callback.as_raw(), &mut cookie)
                .ok()
                .ok()?;
            Self {
                tray,
                cookie,
                taskbar,
                _callback: callback,
            }
        };
        Some(feed)
    }

    pub fn serves(&self, taskbar: isize) -> bool {
        self.taskbar == taskbar
    }
}

impl Drop for Feed {
    fn drop(&mut self) {
        // SAFETY: Our own registration on the MTA that made it. A pointer to
        // the cookie, as the interface takes it. Fails quickly, harmlessly,
        // when that Explorer is gone.
        unsafe {
            let _ = self.tray.UnregisterCallback(&mut self.cookie);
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
