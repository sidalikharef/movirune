# Playback decisions

Select one video and optional audio track from a descriptor. Supply the exact allowed format tuples for that model and runtime. Unknown inputs and missing targets are rejected. Direct playback preserves all three fields. Remux changes container. Audio conversion copies video. Video conversion may also change audio. Ties favor audio copy, container preservation and then device order.

These decisions describe required work only. Check decoder and encoder availability separately. FFprobe reports format families, so MOV and WebM aliases need finer detection before real playback. Profile, level, HDR, bandwidth, channel count, subtitle burn-in and DRM are outside this planner. Pipe input is non-seekable.

## Linux local playback

Library looks up an opaque ID in the native SQLite index. Rust opens a regular MP4, M4V, MKV or WebM, checks the header and passes the open file to system mpv through a descriptor. The coarse signature check does not establish file safety. Use patched software and trusted personal files. No scripts, config, file auto-discovery, secondary references or arbitrary webview options are enabled.

On GTK X11, Tauri's [native container](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewWindow.html#method.default_vbox) hosts a dedicated drawing area above WebKit. Rust alone obtains its native XID and passes it to [mpv --wid](https://mpv.io/manual/stable/#options-wid). The process owns a lease on that surface. Stop and normal application exit kill and reap the process. Independent window closure is checked every second. A GTK timer removes the area after the lease expires. The UI can request a separate window. Native Wayland has no XID and uses that fallback. On Fedora with XWayland use `GDK_BACKEND=x11 target/release/movirune-desktop` to exercise embedding. The GTK and GDK X11 crates are existing MIT-licensed Tauri dependencies pinned by Cargo.lock. This change adds no new resolved packages.

The controller uses a private socket pair with bounded timeouts and 128 KiB lines. Track IDs, delay ranges, volume, speed and seek are typed. External filenames and raw track objects stay outside the webview. Only selected properties cross IPC. The Library samples progress while mounted and checkpoints every ten seconds and on pause, seek or stop. Forced exits can lose the last interval. Guest history remains local. Audio and subtitle selections currently last for the player session.

To generate an offline fixture with two audio tracks and embedded subtitles, run:

```sh
fixture=$(mktemp -d)
bash scripts/native-fixture.sh "$fixture"
MOVIRUNE_TEST_TRACKS="$fixture/tracks.mkv" cargo test -p movirune-mpv native_tracks -- --ignored
```

## Security and portability limits

Linux discovery can play authorized progressive MP4 and Matroska-family files through the same controls as local files. Rust resolves the HTTPS host once, rejects the entire address set on any disallowed answer and pins the resulting addresses for TLS. Redirects, proxy discovery, HLS and DASH are disabled. The account API never handles video bytes.

The upstream must return exact 206 byte ranges with a consistent length and strong ETag. A 64 KiB probe identifies the container. A shared source state then pulls up to 512 KiB at a time with an eight-second request deadline, a 32 GiB file ceiling and 80,000 upstream requests per playback. Byte ranges accept bounded, open-ended and suffix forms with strict digit-only parsing; malformed or unsatisfiable ranges return 416. Multiple loopback connections can be served concurrently under a four-connection cap, with each upstream chunk serialized through the shared source guard so ETag, length and request budget remain consistent. Backpressure comes from the local socket. Seeking can abandon an in-flight read. Stopping signals cancellation, closes the listener and stops active loops between chunks; one pending upstream read can still run to its deadline. System DNS resolution follows the OS timeout.

The private loopback endpoint serves one fixed object under a random 256-bit path sent over the native IPC socket. It accepts only `GET /<capability> HTTP/1.1`, rejects query targets, duplicate Range headers, bodies and oversized headers, and exposes no URL parameter or open proxy. The upstream URL stays out of process arguments and history. Discovery still receives source URLs, so providers must keep private credentials out of these responses. The demuxer is fixed by the probe, external references are disabled and playlist resources are unsupported.

Run `bash scripts/stream/tls.sh` on Linux with Python 3, OpenSSL, FFmpeg with libx264 and mpv. Only the test injects a disposable CA and loopback address. It checks byte equality across blocks, rejects changed validators, ignored ranges, bad lengths, redirects, playlists, unauthorized paths, oversized headers, malformed ranges and malformed headers, exercises concurrent ranged reads against a 128 MiB virtual fixture beyond the old 64 MiB scale, and verifies resume, seek, playback and end-of-session disposal with null audio and video outputs. This test does not establish GPU decoding or visible rendering.

GTK controls occupy a separate strip. The native surface is outside the DOM. A Wayland port needs a graphics context and synchronization with libmpv rendering, scaling and teardown. Windows needs a separate HWND host, WebView2 focus and DPI tests, plus reviewed native binaries. No Windows media backend is shipped. The native picker can outlive an abnormal application exit. A sandbox and crash recovery are still pending.

## Desktop captions and picture

During playback open Captions to select a plain UTF-8 SubRip file using the Linux system picker. Up to four files per session, each up to 1 MiB, 20,000 cues and 4 KiB per cue. The importer requires numbered cues, comma milliseconds and plain text. It rejects final symlinks, non-regular files, tags and ASS overrides. Private 0600 snapshots in /tmp are removed on player teardown. A hard application crash can leave a snapshot until OS cleanup. External paths are never taken from the webview or returned in track titles. Remote subtitle URLs are unsupported.

Size, color, position and aspect buttons apply to the current playback session. They do not persist between sessions. Embedded subtitle styles and bitmap subtitles may ignore text settings. The native track test loads generated media plus an external SRT, switches tracks and checks cleanup. The browser fixture checks the exact typed actions separately.

## Playback lifecycle, sessions and diagnostics

Every native snapshot carries a session identifier and explicit lifecycle state. The pure state machine in `crates/movirune-mpv/src/lifecycle.rs` covers idle, resolving, connecting, initializing, ready, playing, paused, seeking, buffering, stalled, reconnecting, ended, failed, cancelled and disposed; seek observations resolve on the following snapshot. Failures, cancellation and disposal do not transition back to active states. `stopSession` is fenced by identifier so a stale asynchronous stop cannot terminate a newer session. See [ADR 002](decisions/002-playback-lifecycle.md).

Diagnostics report the desktop session, the selected rendering adapter (`native-x11-embedded`, `external-mpv-wayland-fallback` or `external-mpv-window`) and engine capabilities. HLS, DASH, chapter navigation, picture-in-picture and embedded native Wayland report unavailable until implemented and validated. Player settings expose `auto-safe` and software-only hardware decoding; snapshots report the actual `hwdec-current`, video codec, pixel format, color primaries/transfer/matrix, display frame rate, audio channel count/sample rate/layout and frame drop statistics when mpv supplies them.
