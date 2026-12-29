// SPDX-License-Identifier: GPL-3.0-or-later
use super::*;
use jni::{
    EnvUnowned,
    errors::{Error, ThrowRuntimeExAndDefault},
    objects::{JObject, JString},
    sys::{jint, jlong},
};
use movirune_mpv::Stream;
static HTTPS: Mutex<Option<Stream>> = Mutex::new(None);

#[unsafe(no_mangle)]
pub extern "system" fn Java_expo_modules_movirunetransport_MoviruneTransportModule_nativeInit(
    mut env: EnvUnowned,
    _this: JObject,
    context: JObject,
) {
    env.with_env(|env| rustls_platform_verifier::android::init_with_env(env, context))
        .resolve::<ThrowRuntimeExAndDefault>()
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_expo_modules_movirunetransport_MoviruneTransportModule_nativeFetch<
    'a,
>(
    mut env: EnvUnowned<'a>,
    _this: JObject,
    target: JString,
) -> JString<'a> {
    env.with_env(|env| -> std::result::Result<_, Error> {
        let body = movirune_mpv::provider_json(&target.try_to_string(env)?)
            .unwrap_or_else(|error| {
                // Only forward known static reason codes, not URLs or response bodies.
                let code = error.to_string();
                if matches!(
                    code.as_str(),
                    "provider_address"
                        | "provider_client"
                        | "provider_timeout"
                        | "provider_connection"
                        | "provider_redirect"
                        | "provider_denied"
                        | "provider_not_found"
                        | "provider_rate_limited"
                        | "provider_server_error"
                        | "provider_http_error"
                        | "provider_encoding"
                        | "provider_response"
                        | "provider_too_large"
                ) {
                    format!("error:{code}")
                } else {
                    "error:provider_connection".to_owned()
                }
            });
        JString::from_str(env, body)
    })
    .resolve::<ThrowRuntimeExAndDefault>()
}

fn open(cache: &str, kind: &str, target: &str, index: i32, budget: i64) -> Result<String> {
    match kind {
        "diagnostic" => start_blocking(cache),
        "https" => {
            let stream = Stream::for_player(target).map_err(|_| "https")?;
            if !matches!(stream.ext, "mp4" | "mkv" | "adaptive") {
                return Err("container");
            }
            let url = stream.address.clone();
            *HTTPS.lock().map_err(|_| "session")? = Some(stream);
            Ok(url)
        }
        "torrent" if (-1..4096).contains(&index) => runtime()?.block_on(torrent::open(
            Path::new(cache),
            target,
            usize::try_from(index).ok(),
            budget.max(0) as u64,
        )),
        _ => Err("source"),
    }
}
#[unsafe(no_mangle)]
pub extern "system" fn Java_expo_modules_movirunetransport_MoviruneTransportModule_nativeStart<
    'a,
>(
    mut env: EnvUnowned<'a>,
    _this: JObject,
    cache: JString,
    kind: JString,
    target: JString,
    index: jint,
    budget: jlong,
) -> JString<'a> {
    env.with_env(|env| -> std::result::Result<_, Error> {
        let result = open(
            &cache.try_to_string(env)?,
            &kind.try_to_string(env)?,
            &target.try_to_string(env)?,
            index,
            budget,
        );
        JString::from_str(env, result.unwrap_or_else(String::from))
    })
    .resolve::<ThrowRuntimeExAndDefault>()
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_expo_modules_movirunetransport_MoviruneTransportModule_nativeStop(
    _env: EnvUnowned,
    _this: JObject,
) {
    if let Ok(mut stream) = HTTPS.lock() {
        stream.take();
    }
    movirune_peer_stop();
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_expo_modules_movirunetransport_MoviruneTransportModule_nativeCancel(
    _env: EnvUnowned,
    _this: JObject,
) {
    if let Ok(guard) = SLOT.lock()
        && let Some(active) = guard.as_ref()
    {
        active.token.cancel();
    }
}
