// SPDX-License-Identifier: GPL-3.0-or-later
//! No provider-supplied tracker URLs, local discovery or inbound listener.
//! Resolve public v1 swarms separately so even metadata requests are restricted.
use super::*;
use futures_util::StreamExt;
use librqbit::{
    AddTorrentResponse,
    dht::{DhtBuilder, DhtConfig, Id20},
};
use std::path::Component;

const MAX_PEERS: usize = 32;
const LIMIT: u64 = 8 << 30;

fn choose(
    files: impl Iterator<Item = (std::path::PathBuf, u64)>,
    index: Option<usize>,
    budget: u64,
) -> Result<(usize, u64, &'static str)> {
    let mut selected = None;
    let mut total = 0u64;
    for (i, (path, len)) in files.enumerate() {
        total = total.checked_add(len).ok_or("storage")?;
        if i >= 4096
            || path.as_os_str().is_empty()
            || !path.components().all(|c| matches!(c, Component::Normal(_)))
            || path.to_string_lossy().contains('\\')
        {
            return Err("metadata");
        }
        if index.is_some_and(|n| n != i) || len < 12 {
            continue;
        }
        let ext = match path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "mp4" | "m4v" => "mp4",
            "mkv" => "mkv",
            "webm" => "webm",
            _ => continue,
        };
        // Never guess an episode in a pack.
        if selected.is_some() {
            return Err("index");
        }
        selected = Some((i, len, ext));
    }
    if total > budget.min(LIMIT) {
        return Err("storage");
    }
    selected.ok_or("index")
}

pub(crate) async fn open(
    base: &Path,
    hash: &str,
    index: Option<usize>,
    budget: u64,
) -> Result<String> {
    if hash.len() != 40 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("hash");
    }
    let id: Id20 = hash.parse().map_err(|_| "hash")?;
    reserve(Duration::from_secs(65), |token| async move {
        let dht = DhtBuilder::with_config(DhtConfig {
            cancellation_token: Some(token.child_token()),
            ..Default::default()
        })
        .await
        .map_err(|_| "discovery")?;
        let mut peers = Vec::new();
        let mut candidates = dht.get_peers(id, None);
        while peers.len() < MAX_PEERS {
            let wait = if peers.is_empty() { 25 } else { 2 };
            let Ok(Some(peer)) =
                tokio::time::timeout(Duration::from_secs(wait), candidates.next()).await
            else {
                break;
            };
            if movirune_mpv::public(peer.ip())
                && peer.is_ipv4()
                && peer.port() >= 1024
                && !peers.contains(&peer)
            {
                peers.push(peer);
            }
        }
        dht.cancellation_token().cancel();
        if peers.is_empty() {
            return Err("discovery");
        }
        receive(base, id, index, budget, peers, token).await
    })
    .await
}

async fn receive(
    base: &Path,
    id: Id20,
    index: Option<usize>,
    budget: u64,
    peers: Vec<SocketAddr>,
    token: CancellationToken,
) -> Result<PeerSession> {
    let dir = tempfile::Builder::new()
        .prefix("stream-")
        .tempdir_in(base)
        .map_err(|_| "storage")?;
    let allowed = dir.path().join("peers");
    let list = peers
        .iter()
        .map(|p| format!("peer:{0}-{0}\n", p.ip()))
        .collect::<String>();
    std::fs::write(&allowed, list).map_err(|_| "storage")?;
    let folder = dir.path().join("media");
    let opts = SessionOptions {
        allowlist_url: Some(
            url::Url::from_file_path(&allowed)
                .map_err(|_| "storage")?
                .into(),
        ),
        peer_limit: Some(MAX_PEERS),
        ipv4_only: true,
        ..options(false, token.child_token())
    };
    let receiver = Session::new_with_opts(folder.clone(), opts)
        .await
        .map_err(|_| "session")?;
    let add = || AddTorrentOptions {
        initial_peers: Some(peers.clone()),
        peer_limit: Some(MAX_PEERS),
        disable_trackers: true,
        ..Default::default()
    };
    let magnet = format!("magnet:?xt=urn:btih:{}", id.as_string());
    let AddTorrentResponse::ListOnly(listed) = receiver
        .add_torrent(
            AddTorrent::from_url(magnet),
            Some(AddTorrentOptions {
                list_only: true,
                ..add()
            }),
        )
        .await
        .map_err(|_| "metadata")?
    else {
        return Err("metadata");
    };
    if listed.info_hash != id || listed.info.info().private {
        return Err("metadata");
    }
    let (index, len, ext) = choose(
        listed
            .info
            .iter_file_details()
            .map(|f| (f.filename.to_pathbuf(), f.len)),
        index,
        budget,
    )?;
    let handle = receiver
        .add_torrent(
            AddTorrent::from_bytes(listed.torrent_bytes),
            Some(AddTorrentOptions {
                only_files: Some(vec![index]),
                output_folder: Some(folder.to_string_lossy().into_owned()),
                overwrite: false,
                ..add()
            }),
        )
        .await
        .map_err(|_| "session")?
        .into_handle()
        .ok_or("session")?;
    if handle.info_hash() != id {
        return Err("metadata");
    }
    let mut stream = handle.clone().stream(index).await.map_err(|_| "buffer")?;
    let mut header = [0; 12];
    stream.read_exact(&mut header).await.map_err(|_| "buffer")?;
    if (ext == "mp4" && &header[4..8] != b"ftyp")
        || (ext != "mp4" && header[..4] != [0x1a, 0x45, 0xdf, 0xa3])
    {
        return Err("container");
    }
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|_| "session")?;
    let capability = random_hex()?;
    let url = format!(
        "http://{}/{capability}/video.{ext}",
        listener.local_addr().map_err(|_| "session")?
    );
    tokio::spawn(serve(
        listener,
        capability,
        Media {
            handle,
            index,
            len,
            ext,
        },
        token.clone(),
    ));
    Ok(PeerSession {
        _dir: dir,
        seed: None,
        receiver,
        token,
        url,
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn authorized_swarm_uses_production_receiver() {
        let cache = tempfile::tempdir().unwrap();
        runtime().unwrap().block_on(async {
            let token = CancellationToken::new();
            let seed = PeerSession::start(cache.path(), token.child_token())
                .await
                .unwrap();
            let engine = seed.seed.as_ref().unwrap();
            let id = engine.with_torrents(|iter| iter.next().unwrap().1.info_hash());
            let peer = engine.listen_addr().unwrap();
            assert!(peer.ip().is_loopback());
            let session = tokio::time::timeout(
                Duration::from_secs(20),
                receive(
                    cache.path(),
                    id,
                    Some(0),
                    1 << 20,
                    vec![peer],
                    token.child_token(),
                ),
            )
            .await
            .unwrap()
            .unwrap();
            let response =
                crate::tests::request(&session.url, "", "Range: bytes=100-599\r\n").await;
            assert_eq!(crate::tests::body(&response), &CLIP[100..600]);
            session.stop().await;
            seed.stop().await;
            assert_eq!(std::fs::read_dir(cache.path()).unwrap().count(), 0);
        });
    }

    use super::*;
    #[test]
    fn pack_requires_correct_index_and_storage() {
        let files = || [("s01e01.mp4".into(), 500), ("s01e02.mkv".into(), 200)].into_iter();
        assert!(choose(files(), None, 800).is_err());
        assert_eq!(choose(files(), Some(1), 800), Ok((1, 200, "mkv")));
        assert!(choose(files(), Some(2), 800).is_err());
        assert!(choose(files(), Some(0), 600).is_err());
        assert!(choose([("../escape.mp4".into(), 200)].into_iter(), Some(0), 500).is_err());
    }
}
#[test]
fn invalid_hash_never_starts_discovery() {
    assert_eq!(
        runtime()
            .unwrap()
            .block_on(open(Path::new("."), "bad", None, 0)),
        Err("hash")
    );
}
