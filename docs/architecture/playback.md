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

The Fedora mpv 0.41 binary rejects the earlier http-max-redirects flag. Initial DNS validation cannot constrain a second lookup, a redirect or HLS child resources. Native URL launches therefore fail before DNS, command-line construction or process startup. Browser discovery is independent. Restore native remote playback only with destination enforcement for every request. Avoid passing signed URLs on command lines. Local playlists, LAN sources and provider subtitles remain out of scope.

GTK controls occupy a separate strip. The native surface is outside the DOM. A Wayland port needs a graphics context and synchronization with libmpv rendering, scaling and teardown. Windows needs a separate HWND host, WebView2 focus and DPI tests, plus reviewed native binaries. No Windows media backend is shipped. The native picker can outlive an abnormal application exit. A sandbox and crash recovery are still pending.
