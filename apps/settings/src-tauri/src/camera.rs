//! The Dock's camera: connecting to a UniFi Protect console and listing its
//! cameras, on the local network or through ui.com. Each route's API key
//! goes to Windows Credential Manager, and only once it has been accepted;
//! it never comes back to the window.

use std::sync::{Mutex, PoisonError};

use muelle_protect::{Camera, Client, Error, Fingerprint, Trust};
use muelle_shell::credentials::{self, PROTECT_KEY, UI_KEY};
use serde::Serialize;

/// Connecting and forgetting take turns, so a key saved by a connection
/// still on its way can't outlive a later "Forget console".
static KEY_STORE: Mutex<()> = Mutex::new(());

/// A camera as the window lists it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraChoice {
    id: String,
    name: String,
    online: bool,
}

/// What connecting found.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    /// The address as saved (`muelle_config::camera_console`).
    console: String,
    /// The console's certificate as saved, and as a person reads it.
    certificate: String,
    fingerprint: String,
    /// Protect's version on the console.
    version: String,
    cameras: Vec<CameraChoice>,
}

fn choices(cameras: Vec<Camera>) -> Vec<CameraChoice> {
    cameras
        .into_iter()
        .map(|camera| CameraChoice {
            online: camera.connected(),
            name: if camera.name.is_empty() {
                camera.id.clone()
            } else {
                camera.name
            },
            id: camera.id,
        })
        .collect()
}

/// A console a ui.com key reaches, as the window lists it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleChoice {
    id: String,
    name: String,
    /// Whether ui.com lists UniFi Protect on it; unknown when it doesn't say.
    protect: Option<bool>,
}

/// What a console reached through ui.com has.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudCameras {
    /// Protect's version on the console.
    version: String,
    cameras: Vec<CameraChoice>,
}

/// The error as the window names it. Logged without the key or address.
fn code(error: &Error) -> String {
    muelle_shell::log::line(&format!("settings: cámara: {}", error.code()));
    error.code().to_owned()
}

/// Whether an API key is saved. The key itself stays where it is.
#[tauri::command]
pub async fn camera_key_saved() -> bool {
    tauri::async_runtime::spawn_blocking(|| credentials::read(PROTECT_KEY).is_some())
        .await
        .unwrap_or(false)
}

/// Connects to `console` with `key`, or with the saved key when `key` is
/// empty, trusting the certificate the console answers with: the user asked
/// for this console. A typed key is saved only once the console accepts it.
#[tauri::command]
pub async fn camera_connect(console: String, key: Option<String>) -> Result<Connection, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _turn = KEY_STORE.lock().unwrap_or_else(PoisonError::into_inner);
        let console =
            muelle_config::camera_console(&console).ok_or_else(|| code(&Error::Address))?;
        let typed = key
            .map(|key| key.trim().to_owned())
            .filter(|key| !key.is_empty());
        let key = match &typed {
            Some(key) => key.clone(),
            None => credentials::read(PROTECT_KEY).ok_or("keyNeeded")?,
        };
        let client = Client::new(&console, &key, Trust::FirstUse).map_err(|e| code(&e))?;
        let info = client.info().map_err(|e| code(&e))?;
        let cameras = client.cameras().map_err(|e| code(&e))?;
        let certificate = client.certificate().ok_or_else(|| code(&Error::Payload))?;
        if let Some(key) = typed
            && let Err(error) = credentials::write(PROTECT_KEY, &key)
        {
            muelle_shell::log::line(&format!("settings: guardar la clave de la cámara: {error}"));
            return Err("keyStore".to_owned());
        }
        Ok(Connection {
            console,
            certificate: certificate.hex(),
            fingerprint: certificate.grouped(),
            version: info.application_version,
            cameras: choices(cameras),
        })
    })
    .await
    .map_err(|_| "unexpected".to_owned())?
}

/// The cameras on `console`, which must still answer with `certificate`,
/// the one trusted when it was connected. The window passes both, as it
/// shows them: its latest changes may not be saved yet.
#[tauri::command]
pub async fn camera_list(
    console: String,
    certificate: String,
) -> Result<Vec<CameraChoice>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let console =
            muelle_config::camera_console(&console).ok_or_else(|| code(&Error::Address))?;
        let pinned =
            Fingerprint::parse(&certificate).ok_or_else(|| code(&Error::CertificateChanged))?;
        let key = credentials::read(PROTECT_KEY).ok_or("keyNeeded")?;
        let client = Client::new(&console, &key, Trust::Pinned(pinned)).map_err(|e| code(&e))?;
        client.cameras().map(choices).map_err(|e| code(&e))
    })
    .await
    .map_err(|_| "unexpected".to_owned())?
}

/// Forgets the saved API key. The window clears the console and camera.
#[tauri::command]
pub async fn camera_forget() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let _turn = KEY_STORE.lock().unwrap_or_else(PoisonError::into_inner);
        credentials::delete(PROTECT_KEY).map_err(|error| {
            muelle_shell::log::line(&format!("settings: borrar la clave de la cámara: {error}"));
            "keyStore".to_owned()
        })
    })
    .await
    .map_err(|_| "unexpected".to_owned())?
}

/// Whether a ui.com key is saved. The key itself stays where it is.
#[tauri::command]
pub async fn camera_cloud_key_saved() -> bool {
    tauri::async_runtime::spawn_blocking(|| credentials::read(UI_KEY).is_some())
        .await
        .unwrap_or(false)
}

/// The consoles ui.com lets `key` reach, or the saved key when `key` is
/// empty. A typed key is saved only once ui.com accepts it.
#[tauri::command]
pub async fn camera_cloud_connect(key: Option<String>) -> Result<Vec<ConsoleChoice>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _turn = KEY_STORE.lock().unwrap_or_else(PoisonError::into_inner);
        let typed = key
            .map(|key| key.trim().to_owned())
            .filter(|key| !key.is_empty());
        let key = match &typed {
            Some(key) => key.clone(),
            None => credentials::read(UI_KEY).ok_or("keyNeeded")?,
        };
        let consoles = Client::consoles(&key).map_err(|e| code(&e))?;
        if let Some(key) = typed
            && let Err(error) = credentials::write(UI_KEY, &key)
        {
            muelle_shell::log::line(&format!("settings: guardar la clave de ui.com: {error}"));
            return Err("keyStore".to_owned());
        }
        Ok(consoles
            .into_iter()
            .map(|console| ConsoleChoice {
                id: console.id,
                name: console.name,
                protect: console.protect,
            })
            .collect())
    })
    .await
    .map_err(|_| "unexpected".to_owned())?
}

/// Protect's version and the cameras on `host`, a console reached through
/// ui.com with the saved key. Asking for its version first tells a console
/// without Protect, or one that's off, from one without cameras.
#[tauri::command]
pub async fn camera_cloud_list(host: String) -> Result<CloudCameras, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let key = credentials::read(UI_KEY).ok_or("keyNeeded")?;
        let client = Client::cloud(&host, &key).map_err(|e| code(&e))?;
        let info = client.info().map_err(|e| code(&e))?;
        let cameras = client.cameras().map_err(|e| code(&e))?;
        Ok(CloudCameras {
            version: info.application_version,
            cameras: choices(cameras),
        })
    })
    .await
    .map_err(|_| "unexpected".to_owned())?
}

/// Forgets the saved ui.com key. The window clears the console and camera.
#[tauri::command]
pub async fn camera_cloud_forget() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let _turn = KEY_STORE.lock().unwrap_or_else(PoisonError::into_inner);
        credentials::delete(UI_KEY).map_err(|error| {
            muelle_shell::log::line(&format!("settings: borrar la clave de ui.com: {error}"));
            "keyStore".to_owned()
        })
    })
    .await
    .map_err(|_| "unexpected".to_owned())?
}
