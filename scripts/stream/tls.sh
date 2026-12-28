#!/usr/bin/env bash
set -euo pipefail
export MOVIRUNE_TLS_FIXTURE
MOVIRUNE_TLS_FIXTURE=$(mktemp -d)
d=$MOVIRUNE_TLS_FIXTURE
trap 'if [[ -n ${pid:-} ]]; then kill "$pid" || true; wait "$pid" || true; fi; rm -rf "$d"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=TestCA -keyout "$d/ca.key" -out "$d/ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj /CN=media.test -keyout "$d/server.key" -out "$d/request" 2>/dev/null
echo subjectAltName=DNS:media.test > "$d/ext"
openssl x509 -req -in "$d/request" -CA "$d/ca.pem" -CAkey "$d/ca.key" -CAcreateserial -days 1 -extfile "$d/ext" -out "$d/server.pem"
ffmpeg -loglevel error -f lavfi -i testsrc2=size=640x360:rate=24 -t 12 -c:v libx264 -preset ultrafast -movflags +faststart "$d/video.mp4"
mkdir -p "$d/hls" "$d/dash"
ffmpeg -loglevel error -i "$d/video.mp4" -c copy -hls_time 3 -hls_playlist_type vod -hls_segment_filename "$d/hls/seg%d.ts" "$d/hls/master.m3u8"
ffmpeg -loglevel error -i "$d/video.mp4" -c copy -f dash -seg_duration 3 -init_seg_name 'init-$RepresentationID$.m4s' -media_seg_name 'chunk-$RepresentationID$-$Number%05d$.m4s' "$d/dash/manifest.mpd"
python3 "$(dirname "$0")/fixture.py" "$d" &
pid=$!
for _ in {1..50}; do [[ -s "$d/port" ]] && break; sleep .1; done
cargo test --locked -p movirune-mpv progressive_tls -- --ignored
cargo test --locked -p movirune-mpv adaptive_tls -- --ignored
cargo test --locked -p movirune-mpv subtitle_tls -- --ignored
cargo test --locked -p movirune-mpv remote_subtitle_playback_tls -- --ignored
