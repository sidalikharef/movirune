// SPDX-License-Identifier: GPL-3.0-or-later
//! Mobile peer transport preview. The only exposed asset is the original
//! Movirune diagnostic clip, exchanged between two separate loopback-only
//! BitTorrent sessions. No public trackers, DHT, discovery, external add-ons,
//! account service relay, or user-supplied media identifiers.
use librqbit::{
    AddTorrent, AddTorrentOptions, CreateTorrentOptions, ListenerOptions, ManagedTorrent, Session,
    SessionOptions, create_torrent, spawn_utils::BlockingSpawner,
};
use std::{
    ffi::{CStr, CString, c_char},
    net::{Ipv4Addr, SocketAddr},
    path::Path,
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};
use tempfile::TempDir;
use tokio::{
    io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    runtime::Runtime,
    sync::Semaphore,
};
use tokio_util::sync::CancellationToken;

const CLIP: &[u8] = include_bytes!("../../../clients/android/assets/demo/player-test.mp4");
const MAX_REQUEST: usize = 8192;
const MAX_CLIENTS: usize = 4;
const MAX_CHUNK: usize = 32 * 1024;
const START_TIMEOUT: Duration = Duration::from_secs(15);
const IO_TIMEOUT: Duration = Duration::from_secs(8);
type Result<T> = std::result::Result<T, &'static str>;

static RUNTIME: OnceLock<Runtime> = OnceLock::new();
static SLOT: Mutex<Option<Active>> = Mutex::new(None);

struct Active {
    token: CancellationToken,
    session: Option<Diagnostic>,
}
struct Diagnostic {
    _dir: TempDir,
    seed: Arc<Session>,
    receiver: Arc<Session>,
    token: CancellationToken,
    url: String,
}

fn runtime() -> Result<&'static Runtime> {
    if let Some(rt) = RUNTIME.get() {
        return Ok(rt);
    }
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .map_err(|_| "Cannot initialize native transport")?;
    let _ = RUNTIME.set(rt);
    RUNTIME.get().ok_or("Cannot initialize native transport")
}
fn random_hex() -> Result<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "Cannot generate player capability")?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
fn options(listen: bool, token: CancellationToken) -> SessionOptions {
    SessionOptions {
        dht: None,
        disable_trackers: true,
        disable_local_service_discovery: true,
        fastresume: false,
        persistence: None,
        peer_limit: Some(2),
        cancellation_token: Some(token),
        listen: listen.then(|| ListenerOptions {
            listen_addr: SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
            enable_upnp_port_forwarding: false,
            ..Default::default()
        }),
        ..Default::default()
    }
}
impl Diagnostic {
    async fn start(base: &Path, token: CancellationToken) -> Result<Self> {
        std::fs::create_dir_all(base).map_err(|_| "Cannot create private transport cache")?;
        let dir = tempfile::Builder::new()
            .prefix("movirune-peer-test-")
            .tempdir_in(base)
            .map_err(|_| "Cannot allocate private transport cache")?;
        let share = dir.path().join("seed");
        let receive = dir.path().join("receive");
        std::fs::create_dir(&share).map_err(|_| "Cannot create diagnostic seed")?;
        std::fs::create_dir(&receive).map_err(|_| "Cannot create diagnostic receiver")?;
        let media = share.join("video.mp4");
        std::fs::write(&media, CLIP).map_err(|_| "Cannot write authorized test asset")?;

        let torrent = create_torrent(
            &media,
            CreateTorrentOptions {
                name: Some("video.mp4"),
                piece_length: Some(16 * 1024),
                ..Default::default()
            },
            &BlockingSpawner::new(1),
        )
        .await
        .map_err(|_| "Cannot create diagnostic torrent metadata")?;
        let metadata = torrent.as_bytes().map_err(|_| "Cannot encode metadata")?;
        let seed = Session::new_with_opts(share.clone(), options(true, token.child_token()))
            .await
            .map_err(|_| "Cannot start local seed")?;
        let seeded = seed
            .add_torrent(
                AddTorrent::from_bytes(metadata.clone()),
                Some(AddTorrentOptions {
                    output_folder: Some(share.to_string_lossy().into_owned()),
                    overwrite: true,
                    disable_trackers: true,
                    ..Default::default()
                }),
            )
            .await
            .map_err(|_| "Cannot load authorized seed")?
            .into_handle()
            .ok_or("Missing seed handle")?;
        seeded
            .wait_until_completed()
            .await
            .map_err(|_| "Seed verification failed")?;
        let peer = seed.listen_addr().ok_or("Missing local seed address")?;
        if !peer.ip().is_loopback() {
            return Err("Non-loopback seed refused");
        }
        let receiver = Session::new_with_opts(receive.clone(), options(false, token.child_token()))
            .await
            .map_err(|_| "Cannot initialize receiver")?;
        let received = receiver
            .add_torrent(
                AddTorrent::from_bytes(metadata),
                Some(AddTorrentOptions {
                    only_files: Some(vec![0]),
                    output_folder: Some(receive.to_string_lossy().into_owned()),
                    overwrite: false,
                    disable_trackers: true,
                    initial_peers: Some(vec![peer]),
                    peer_limit: Some(2),
                    ..Default::default()
                }),
            )
            .await
            .map_err(|_| "Cannot start BitTorrent receiver")?
            .into_handle()
            .ok_or("Missing receiver handle")?;

        // Prime the receiver by reading a verified piece, not the seed file.
        let mut reader = received
            .clone()
            .stream(0)
            .await
            .map_err(|_| "Cannot open receiver stream")?;
        let mut head = [0u8; 12];
        reader
            .read_exact(&mut head)
            .await
            .map_err(|_| "No verified peer media arrived")?;
        if head != CLIP[..12] || &head[4..8] != b"ftyp" {
            return Err("Received media header did not match diagnostic asset");
        }
        drop(reader);

        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| "Cannot bind local player transport")?;
        let address = listener
            .local_addr()
            .map_err(|_| "Missing local player address")?;
        let capability = random_hex()?;
        let url = format!("http://{address}/{capability}/video.mp4");
        tokio::spawn(serve(listener, capability, received, token.clone()));
        Ok(Self {
            _dir: dir,
            seed,
            receiver,
            token,
            url,
        })
    }
    async fn stop(self) {
        self.token.cancel();
        // Stop both clients before freeing the temporary private cache.
        self.receiver.stop().await;
        self.seed.stop().await;
    }
}
impl Drop for Diagnostic {
    fn drop(&mut self) {
        self.token.cancel();
    }
}

async fn start(base: &Path) -> Result<String> {
    let token = CancellationToken::new();
    {
        let mut guard = SLOT.lock().map_err(|_| "Transport state unavailable")?;
        if guard.is_some() {
            return Err("Transport already active");
        }
        *guard = Some(Active {
            token: token.clone(),
            session: None,
        });
    }
    let result = tokio::select! {
        _ = token.cancelled() => Err("Transport cancelled"),
        result = tokio::time::timeout(START_TIMEOUT, Diagnostic::start(base, token.clone())) =>
            result.unwrap_or(Err("Peer media startup timed out")),
    };
    match result {
        Ok(session) => {
            let url = session.url.clone();
            let mut pending = Some(session);
            {
                let mut guard = SLOT.lock().map_err(|_| "Transport state unavailable")?;
                if let Some(active) = guard.as_mut()
                    && !token.is_cancelled()
                {
                    active.session = pending.take();
                }
            }
            if let Some(session) = pending {
                session.stop().await;
                // stop() keeps a pending reservation until startup exits.
                // If cancellation won immediately after readiness, release it here.
                if let Ok(mut guard) = SLOT.lock() {
                    *guard = None;
                }
                return Err("Transport cancelled");
            }
            Ok(url)
        }
        Err(error) => {
            token.cancel();
            if let Ok(mut guard) = SLOT.lock() {
                *guard = None;
            }
            Err(error)
        }
    }
}
async fn stop() {
    let active = SLOT.lock().ok().and_then(|mut guard| {
        if let Some(active) = guard.as_ref() {
            active.token.cancel();
        }
        // Keep a pending reservation until its startup future exits; otherwise
        // a new start could race the old start's error handling.
        if guard.as_ref().is_some_and(|a| a.session.is_some()) {
            guard.take()
        } else {
            None
        }
    });
    if let Some(mut active) = active
        && let Some(session) = active.session.take()
    {
        session.stop().await;
    }
}
fn range(value: &str, len: u64) -> Option<(u64, u64)> {
    let spec = value.strip_prefix("bytes=")?;
    if spec.contains(',') || len == 0 {
        return None;
    }
    let (start, end) = spec.split_once('-')?;
    if start.is_empty() {
        let suffix: u64 = end.parse().ok()?;
        return (suffix > 0).then_some((len.saturating_sub(suffix), len - 1));
    }
    let start: u64 = start.parse().ok()?;
    if start >= len {
        return None;
    }
    let end = if end.is_empty() {
        len - 1
    } else {
        end.parse::<u64>().ok()?.min(len - 1)
    };
    (end >= start).then_some((start, end))
}
async fn read_request(socket: &mut TcpStream) -> Option<String> {
    let mut data = vec![0; MAX_REQUEST];
    let mut used = 0;
    while used < data.len() {
        let n = socket.read(&mut data[used..]).await.ok()?;
        if n == 0 {
            return None;
        }
        used += n;
        if let Some(i) = data[..used].windows(4).position(|w| w == b"\r\n\r\n") {
            return String::from_utf8(data[..i].to_vec()).ok();
        }
    }
    None
}
fn response(status: &str, length: u64, extra: &str) -> String {
    format!(
        "HTTP/1.1 {status}\r\nContent-Length: {length}\r\nCache-Control: no-store\r\nConnection: close\r\n{extra}\r\n"
    )
}
async fn serve(
    listener: TcpListener,
    capability: String,
    handle: Arc<ManagedTorrent>,
    token: CancellationToken,
) {
    let permits = Arc::new(Semaphore::new(MAX_CLIENTS));
    loop {
        tokio::select! {
            _ = token.cancelled() => break,
            connection = listener.accept() => {
                let Ok((socket, peer)) = connection else { break; };
                if !peer.ip().is_loopback() { continue; }
                let Ok(permit) = permits.clone().try_acquire_owned() else { continue; };
                let expected = format!("/{capability}/video.mp4");
                let handle = handle.clone();
                let token = token.clone();
                tokio::spawn(async move {
                    let _permit = permit;
                    tokio::select! {
                        _ = token.cancelled() => {},
                        _ = tokio::time::timeout(IO_TIMEOUT, serve_one(socket, &expected, handle)) => {},
                    }
                });
            }
        }
    }
}
async fn serve_one(mut socket: TcpStream, expected: &str, handle: Arc<ManagedTorrent>) {
    let Some(request) = read_request(&mut socket).await else {
        return;
    };
    let mut lines = request.lines();
    let parts = lines
        .next()
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>();
    if parts.len() != 3
        || !matches!(parts[0], "GET" | "HEAD")
        || parts[1] != expected
        || !matches!(parts[2], "HTTP/1.1" | "HTTP/1.0")
    {
        let _ = socket
            .write_all(response("403 Forbidden", 0, "").as_bytes())
            .await;
        return;
    }
    let mut requested = None;
    for line in lines {
        if let Some((name, value)) = line.split_once(':')
            && name.eq_ignore_ascii_case("range")
        {
            if requested.is_some() {
                return;
            }
            requested = Some(value.trim());
        }
    }
    let len = CLIP.len() as u64;
    let (first, last, status, extra) = match requested {
        Some(value) => match range(value, len) {
            Some((a, b)) => (
                a,
                b,
                "206 Partial Content",
                format!("Content-Range: bytes {a}-{b}/{len}\r\n"),
            ),
            None => {
                let _ = socket
                    .write_all(
                        response(
                            "416 Range Not Satisfiable",
                            0,
                            &format!("Content-Range: bytes */{len}\r\n"),
                        )
                        .as_bytes(),
                    )
                    .await;
                return;
            }
        },
        None => (0, len - 1, "200 OK", String::new()),
    };
    let headers = response(
        status,
        last - first + 1,
        &format!("Content-Type: video/mp4\r\nAccept-Ranges: bytes\r\n{extra}"),
    );
    if socket.write_all(headers.as_bytes()).await.is_err() || parts[0] == "HEAD" {
        return;
    }
    let Ok(mut reader) = handle.clone().stream(0).await else {
        return;
    };
    if reader.seek(std::io::SeekFrom::Start(first)).await.is_err() {
        return;
    }
    let mut left = last - first + 1;
    let mut buf = vec![0; MAX_CHUNK];
    while left > 0 {
        let want = left.min(MAX_CHUNK as u64) as usize;
        let Ok(n) = reader.read(&mut buf[..want]).await else {
            return;
        };
        if n == 0 || socket.write_all(&buf[..n]).await.is_err() {
            return;
        }
        left -= n as u64;
    }
}

// C ABI for Apple and an Android JNI wrapper. The caller owns the returned
// C string and must free it exactly once. Errors never include paths or URLs.
fn start_blocking(cache: &str) -> Result<String> {
    runtime()?.block_on(start(Path::new(cache)))
}
fn stop_blocking() {
    if let Some(rt) = RUNTIME.get() {
        rt.block_on(stop());
    }
}
/// # Safety
/// cache must be a valid nul-terminated UTF-8 string for this call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn movirune_peer_start(cache: *const c_char) -> *mut c_char {
    if cache.is_null() {
        return std::ptr::null_mut();
    }
    let Ok(cache) = (unsafe { CStr::from_ptr(cache) }).to_str() else {
        return std::ptr::null_mut();
    };
    let result = std::panic::catch_unwind(|| start_blocking(cache))
        .ok()
        .and_then(|v| v.ok());
    result
        .and_then(|s| CString::new(s).ok())
        .map_or(std::ptr::null_mut(), CString::into_raw)
}
#[unsafe(no_mangle)]
pub extern "C" fn movirune_peer_stop() {
    let _ = std::panic::catch_unwind(stop_blocking);
}
/// # Safety
/// value must be a non-null pointer returned by movirune_peer_start, or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn movirune_peer_free(value: *mut c_char) {
    if !value.is_null() {
        drop(unsafe { CString::from_raw(value) });
    }
}

#[cfg(target_os = "android")]
mod android {
    use super::*;
    use jni::{
        JNIEnv,
        objects::{JObject, JString},
        sys::jstring,
    };
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_expo_modules_movirunetransport_MoviruneTransportModule_nativeStart(
        mut env: JNIEnv,
        _this: JObject,
        cache: JString,
    ) -> jstring {
        let Ok(cache) = env.get_string(&cache) else {
            return std::ptr::null_mut();
        };
        let Ok(Ok(url)) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            start_blocking(&cache.to_string_lossy())
        })) else {
            return std::ptr::null_mut();
        };
        env.new_string(url)
            .map_or(std::ptr::null_mut(), |s| s.into_raw())
    }
    #[unsafe(no_mangle)]
    pub extern "system" fn Java_expo_modules_movirunetransport_MoviruneTransportModule_nativeStop(
        _env: JNIEnv,
        _this: JObject,
    ) {
        movirune_peer_stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    async fn request(url: &str, suffix: &str, headers: &str) -> Vec<u8> {
        let rest = url.strip_prefix("http://").unwrap();
        let (address, path) = rest.split_once('/').unwrap();
        let mut socket = TcpStream::connect(address).await.unwrap();
        socket
            .write_all(
                format!("GET /{path}{suffix} HTTP/1.1\r\nHost: {address}\r\n{headers}\r\n")
                    .as_bytes(),
            )
            .await
            .unwrap();
        let mut bytes = Vec::new();
        socket.read_to_end(&mut bytes).await.unwrap();
        bytes
    }
    fn body(response: &[u8]) -> &[u8] {
        let i = response.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        &response[i + 4..]
    }
    #[test]
    fn validates_ranges() {
        assert_eq!(range("bytes=1-4", 12), Some((1, 4)));
        assert_eq!(range("bytes=-3", 12), Some((9, 11)));
        assert_eq!(range("bytes=4-", 12), Some((4, 11)));
        for invalid in [
            "bytes=12-",
            "bytes=1-0",
            "bytes=1-2,3-4",
            "bytes=-0",
            "x=1-2",
        ] {
            assert_eq!(range(invalid, 12), None);
        }
    }
    #[test]
    fn actual_loopback_peer_playback_and_cleanup() {
        let cache = tempfile::tempdir().unwrap();
        runtime().unwrap().block_on(async {
            let url = start(cache.path()).await.unwrap();
            assert!(url.starts_with("http://127.0.0.1:"));
            assert!(start(cache.path()).await.is_err());
            let complete = request(&url, "", "").await;
            assert!(complete.starts_with(b"HTTP/1.1 200"));
            assert_eq!(body(&complete), CLIP);
            let seek = request(&url, "", "Range: bytes=2048-3071\r\n").await;
            assert!(seek.starts_with(b"HTTP/1.1 206"));
            assert_eq!(body(&seek), &CLIP[2048..3072]);
            let (address, path) = url
                .strip_prefix("http://")
                .unwrap()
                .split_once('/')
                .unwrap();
            let mut head = TcpStream::connect(address).await.unwrap();
            head.write_all(format!("HEAD /{path} HTTP/1.1\r\nHost: {address}\r\n\r\n").as_bytes())
                .await
                .unwrap();
            let mut headers = Vec::new();
            head.read_to_end(&mut headers).await.unwrap();
            assert!(headers.starts_with(b"HTTP/1.1 200"));
            assert!(body(&headers).is_empty());
            assert!(
                String::from_utf8_lossy(&headers)
                    .contains(&format!("Content-Length: {}", CLIP.len()))
            );
            let invalid = request(&url, "", "Range: bytes=999999-\r\n").await;
            assert!(invalid.starts_with(b"HTTP/1.1 416"));
            let wrong = request(&url, "/not-authorized", "").await;
            assert!(wrong.starts_with(b"HTTP/1.1 403"));
            stop().await;
            assert_eq!(std::fs::read_dir(cache.path()).unwrap().count(), 0);
            let address = url
                .strip_prefix("http://")
                .unwrap()
                .split('/')
                .next()
                .unwrap();
            assert!(TcpStream::connect(address).await.is_err());
            let restarted = start(cache.path()).await.unwrap();
            assert_ne!(url, restarted);
            stop().await;
            assert_eq!(std::fs::read_dir(cache.path()).unwrap().count(), 0);
        });
    }
}
