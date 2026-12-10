//! Secrets kept for the user in Windows Credential Manager, encrypted by
//! Windows for this account. Muelle's settings file never holds them.

use windows::{
    Win32::{
        Foundation::ERROR_NOT_FOUND,
        Security::Credentials::{
            CRED_MAX_CREDENTIAL_BLOB_SIZE, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
            CREDENTIALW, CredDeleteW, CredFree, CredReadW, CredWriteW,
        },
    },
    core::{HSTRING, PWSTR},
};

/// The UniFi Protect console's API key, for the Dock's camera on the local
/// network.
pub const PROTECT_KEY: &str = "Muelle/UniFi Protect";
/// A key from unifi.ui.com, for the Dock's camera through ui.com. Kept apart
/// from the console's, so switching routes loses neither.
pub const UI_KEY: &str = "Muelle/UniFi ui.com";

/// The secret saved under `target`, if there is one.
#[must_use]
pub fn read(target: &str) -> Option<String> {
    let name = HSTRING::from(target);
    let mut found: *mut CREDENTIALW = std::ptr::null_mut();
    // SAFETY: Windows allocates `found`, freed below once the blob is copied.
    unsafe {
        CredReadW(&name, CRED_TYPE_GENERIC, None, &mut found).ok()?;
        let credential = &*found;
        let blob = if credential.CredentialBlob.is_null() {
            &[][..]
        } else {
            std::slice::from_raw_parts(
                credential.CredentialBlob,
                credential.CredentialBlobSize as usize,
            )
        };
        let secret = String::from_utf8(blob.to_vec()).ok();
        CredFree(found.cast());
        secret.filter(|secret| !secret.is_empty())
    }
}

/// Saves `secret` under `target` for this Windows account on this PC (it
/// does not roam), replacing any saved before.
pub fn write(target: &str, secret: &str) -> windows::core::Result<()> {
    if secret.is_empty() || secret.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
        return Err(windows::core::Error::from(
            windows::Win32::Foundation::E_INVALIDARG,
        ));
    }
    let mut name: Vec<u16> = target.encode_utf16().chain([0]).collect();
    let mut blob = secret.as_bytes().to_vec();
    let credential = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(name.as_mut_ptr()),
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    // SAFETY: `name` and `blob` outlive the call, which copies them.
    let result = unsafe { CredWriteW(&credential, 0) };
    blob.fill(0);
    result
}

/// Forgets the secret under `target`. Nothing saved is not an error.
pub fn delete(target: &str) -> windows::core::Result<()> {
    // SAFETY: Plain call with a name that lives through it.
    match unsafe { CredDeleteW(&HSTRING::from(target), CRED_TYPE_GENERIC, None) } {
        Err(error) if error.code() == ERROR_NOT_FOUND.to_hresult() => Ok(()),
        result => result,
    }
}
