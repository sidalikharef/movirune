// SPDX-License-Identifier: GPL-3.0-or-later
//! Generic, per-user, non-roaming Windows Credential Manager entries.
use super::{Failure, Result, token};
use windows_sys::Win32::{
    Foundation::{ERROR_NOT_FOUND, GetLastError},
    Security::Credentials::*,
};

pub(super) async fn keyring(
    host: &str,
    action: &'static str,
    secret: Option<String>,
) -> Result<String> {
    let mut target: Vec<u16> = format!("org.movirune.desktop/{host}\0")
        .encode_utf16()
        .collect();
    tauri::async_runtime::spawn_blocking(move || {
        let unavailable = || Failure::new(503);
        // SAFETY: target is NUL-terminated, all input buffers outlive each synchronous
        // call. A successful CredRead owns one buffer, freed after copying the token.
        unsafe {
            match action {
                "store" => {
                    let mut bytes = secret
                        .filter(|s| token(s))
                        .ok_or_else(unavailable)?
                        .into_bytes();
                    let entry = CREDENTIALW {
                        Type: CRED_TYPE_GENERIC,
                        TargetName: target.as_mut_ptr(),
                        Persist: CRED_PERSIST_LOCAL_MACHINE,
                        CredentialBlobSize: bytes.len() as u32,
                        CredentialBlob: bytes.as_mut_ptr(),
                        ..Default::default()
                    };
                    if CredWriteW(&entry, 0) == 0 {
                        return Err(unavailable());
                    }
                }
                "lookup" => {
                    let mut entry = std::ptr::null_mut();
                    if CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut entry) == 0 {
                        return Err(if GetLastError() == ERROR_NOT_FOUND {
                            Failure::new(401)
                        } else {
                            unavailable()
                        });
                    }
                    let value = if (*entry).CredentialBlobSize == 43
                        && !(*entry).CredentialBlob.is_null()
                    {
                        std::str::from_utf8(std::slice::from_raw_parts((*entry).CredentialBlob, 43))
                            .ok()
                            .filter(|s| token(s))
                            .map(str::to_owned)
                    } else {
                        None
                    };
                    CredFree(entry.cast());
                    return value.ok_or_else(unavailable);
                }
                "clear" => {
                    if CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) == 0
                        && GetLastError() != ERROR_NOT_FOUND
                    {
                        return Err(unavailable());
                    }
                }
                _ => return Err(unavailable()),
            }
            Ok(String::new())
        }
    })
    .await
    .map_err(|_| Failure::new(503))?
}
