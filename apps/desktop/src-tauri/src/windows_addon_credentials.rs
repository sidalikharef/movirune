// SPDX-License-Identifier: GPL-3.0-or-later
//! Per-user, non-roaming Windows Credential Manager for add-on credentials.
use super::{Result, valid_part};
use windows_sys::Win32::{
    Foundation::{ERROR_NOT_FOUND, GetLastError},
    Security::Credentials::*,
};

const MAX_SECRET_BYTES: usize = 5 * 512; // CRED_MAX_CREDENTIAL_BLOB_SIZE
fn target_name(scope: &str, key: &str) -> Option<Vec<u16>> {
    if !valid_part(scope) || !valid_part(key) {
        return None;
    }
    // Hex-encode each component to preserve case-sensitive identities even
    // when the operating system compares target names case-insensitively.
    fn hex(value: &str) -> String {
        use std::fmt::Write;
        let mut encoded = String::with_capacity(value.len() * 2);
        for byte in value.bytes() {
            write!(&mut encoded, "{byte:02x}").expect("writing to String cannot fail");
        }
        encoded
    }
    Some(
        format!("org.movirune.desktop/addon/{}/{}\0", hex(scope), hex(key))
            .encode_utf16()
            .collect(),
    )
}

pub(super) async fn keyring(
    scope: String,
    key: String,
    action: &'static str,
    secret: Option<String>,
) -> Result<String> {
    let mut target = target_name(&scope, &key).ok_or(400u16)?;
    if secret
        .as_ref()
        .is_some_and(|value| value.len() > MAX_SECRET_BYTES)
    {
        return Err(400);
    }
    tauri::async_runtime::spawn_blocking(move || {
        // SAFETY: the target is NUL-terminated and the store input buffers
        // stay alive for the synchronous call. CredRead supplies a buffer
        // owned by the OS which is copied before CredFree.
        unsafe {
            match action {
                "store" => {
                    let mut bytes = secret.filter(|s| !s.is_empty()).ok_or(400u16)?.into_bytes();
                    let entry = CREDENTIALW {
                        Type: CRED_TYPE_GENERIC,
                        TargetName: target.as_mut_ptr(),
                        Persist: CRED_PERSIST_LOCAL_MACHINE,
                        CredentialBlobSize: bytes.len() as u32,
                        CredentialBlob: bytes.as_mut_ptr(),
                        ..Default::default()
                    };
                    let stored = CredWriteW(&entry, 0) != 0;
                    bytes.fill(0);
                    if !stored {
                        return Err(503);
                    }
                }
                "lookup" => {
                    let mut entry = std::ptr::null_mut();
                    if CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut entry) == 0 {
                        return Err(if GetLastError() == ERROR_NOT_FOUND {
                            404
                        } else {
                            503
                        });
                    }
                    if entry.is_null() {
                        return Err(503);
                    }
                    let len = (*entry).CredentialBlobSize as usize;
                    let blob = (*entry).CredentialBlob;
                    let value = if !blob.is_null() && (1..=MAX_SECRET_BYTES).contains(&len) {
                        std::str::from_utf8(std::slice::from_raw_parts(blob, len))
                            .ok()
                            .map(str::to_owned)
                    } else {
                        None
                    };
                    CredFree(entry.cast());
                    return value.ok_or(503);
                }
                "clear" => {
                    if CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) == 0
                        && GetLastError() != ERROR_NOT_FOUND
                    {
                        return Err(503);
                    }
                }
                _ => return Err(400),
            }
            Ok(String::new())
        }
    })
    .await
    .map_err(|_| 503u16)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credential_names_are_bounded_and_unique() {
        assert!(target_name("guest:provider.example", "access-token").is_some());
        assert_ne!(
            target_name("guest:provider.example", "Token"),
            target_name("guest:provider.example", "token")
        );
        assert_ne!(target_name("a:b", "c"), target_name("a", "b:c"));
        assert!(target_name("a/b", "key").is_none());
        assert!(target_name("guest", "x".repeat(161).as_str()).is_none());
    }

    #[tokio::test]
    #[ignore = "requires an interactive Windows user with Credential Manager available"]
    async fn windows_addon_credential_roundtrip() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let scope = format!("test:{}:{nonce}", std::process::id());
        let key = "synthetic".to_string();
        let value = "synthetic-credential-\u{03bb}".to_string();
        let stored = keyring(scope.clone(), key.clone(), "store", Some(value.clone())).await;
        let loaded = keyring(scope.clone(), key.clone(), "lookup", None).await;
        let cleared = keyring(scope.clone(), key.clone(), "clear", None).await;
        let absent = keyring(scope, key, "lookup", None).await;
        assert_eq!(stored, Ok(String::new()));
        assert_eq!(loaded, Ok(value));
        assert_eq!(cleared, Ok(String::new()));
        assert_eq!(absent, Err(404));
    }
}
