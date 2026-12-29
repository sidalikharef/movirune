// SPDX-License-Identifier: GPL-3.0-or-later
//! Narrow iOS progressive HTTPS bridge. Native callers only receive a
//! randomized loopback capability and verified length, never the upstream URL.
use movirune_mpv::Stream;
use std::{
    ffi::{CStr, CString, c_char},
    panic::catch_unwind,
    ptr,
    sync::Mutex,
};

struct State {
    generation: u64,
    ticket: Option<u64>,
    stream: Option<Stream>,
}
static STATE: Mutex<State> = Mutex::new(State {
    generation: 0,
    ticket: None,
    stream: None,
});

fn active(ticket: u64) -> bool {
    ticket != 0 && STATE.lock().is_ok_and(|s| s.ticket == Some(ticket))
}
fn result(value: &str) -> *mut c_char {
    CString::new(value).map_or(ptr::null_mut(), CString::into_raw)
}

/// Reserve a new generation and close any existing capability. No long
/// network operation runs under this state lock.
#[unsafe(no_mangle)]
pub extern "C" fn movirune_ios_begin() -> u64 {
    let Ok(mut state) = STATE.lock() else {
        return 0;
    };
    let Some(ticket) = state.generation.checked_add(1) else {
        state.ticket = None;
        state.stream.take();
        return 0;
    };
    state.generation = ticket;
    state.ticket = Some(ticket);
    state.stream.take();
    ticket
}

/// Cancel only this generation. A stale view cannot close a newer session.
#[unsafe(no_mangle)]
pub extern "C" fn movirune_ios_cancel(ticket: u64) {
    if let Ok(mut state) = STATE.lock()
        && ticket != 0
        && state.ticket == Some(ticket)
    {
        state.ticket = None;
        state.stream.take();
    }
}

/// # Safety
/// target must be a valid NUL-terminated UTF-8 string, and length must point to
/// initialized writable u64 storage for the duration of this call. The
/// returned string is owned by the caller and freed exactly once with
/// movirune_ios_free. Failure strings contain no URL, path or credential.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn movirune_ios_open(
    ticket: u64,
    target: *const c_char,
    length: *mut u64,
) -> *mut c_char {
    if length.is_null() {
        return result("session");
    }
    unsafe { *length = 0 };
    if target.is_null() || !active(ticket) {
        return result("cancelled");
    }
    let Ok(raw) = (unsafe { CStr::from_ptr(target) }).to_str() else {
        return result("https");
    };
    let candidate = catch_unwind(|| Stream::for_ios_mp4(raw, || !active(ticket)));
    let Ok(Ok((stream, media_length))) = candidate else {
        return result(if active(ticket) { "https" } else { "cancelled" });
    };
    let Ok(mut state) = STATE.lock() else {
        return result("session");
    };
    if state.ticket != Some(ticket) || ticket == 0 || state.stream.is_some() {
        return result("cancelled");
    }
    let address = result(&stream.address);
    if address.is_null() {
        return result("session");
    }
    state.stream = Some(stream);
    unsafe { *length = media_length };
    address
}

/// # Safety
/// target must be a valid NUL-terminated UTF-8 string for this call. Returned
/// JSON is bounded by the shared pinned HTTPS provider fetcher; no cookies,
/// redirects, account headers, or response logging. Caller frees the result.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn movirune_ios_fetch(target: *const c_char) -> *mut c_char {
    if target.is_null() {
        return ptr::null_mut();
    }
    let Ok(raw) = (unsafe { CStr::from_ptr(target) }).to_str() else {
        return ptr::null_mut();
    };
    let body = catch_unwind(|| movirune_mpv::provider_json(raw));
    match body {
        Ok(Ok(body)) => result(&body),
        _ => ptr::null_mut(),
    }
}

/// # Safety
/// value is null or an owned pointer returned by one of these iOS functions.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn movirune_ios_free(value: *mut c_char) {
    if !value.is_null() {
        drop(unsafe { CString::from_raw(value) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancellation_and_replacement_are_generation_scoped() {
        let first = movirune_ios_begin();
        assert!(active(first));
        let second = movirune_ios_begin();
        assert!(!active(first));
        movirune_ios_cancel(first);
        assert!(active(second));
        let invalid = CString::new("http://127.0.0.1/original.mp4").unwrap();
        let mut length = 99;
        let value = unsafe { movirune_ios_open(first, invalid.as_ptr(), &mut length) };
        assert_eq!(
            unsafe { CStr::from_ptr(value) }.to_str().unwrap(),
            "cancelled"
        );
        assert_eq!(length, 0);
        unsafe { movirune_ios_free(value) };
        let value = unsafe { movirune_ios_open(second, invalid.as_ptr(), &mut length) };
        assert_eq!(unsafe { CStr::from_ptr(value) }.to_str().unwrap(), "https");
        assert_eq!(length, 0);
        unsafe { movirune_ios_free(value) };
        movirune_ios_cancel(second);
        assert!(!active(second));
    }
}
