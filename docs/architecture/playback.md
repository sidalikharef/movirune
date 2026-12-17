# Playback decisions

Select one video and optional audio track from a descriptor. Supply the exact allowed format tuples for that model and runtime. Unknown inputs and missing targets are rejected. Direct playback preserves all three fields. Remux changes container. Audio conversion copies video. Video conversion may also change audio. Ties favor audio copy, container preservation and then device order.

These decisions describe required work only. Check decoder and encoder availability separately. FFprobe reports format families, so MOV and WebM aliases need finer detection before real playback. Profile, level, HDR, bandwidth, channel count, subtitle burn-in and DRM are outside this planner. Pipe input is non-seekable.

## External Linux player

Library invokes a no-argument Rust command. One blocking task at a time opens /usr/bin/zenity and passes an open regular file to /usr/bin/mpv via stdin and /proc/self/fd/0. The command rejects final symlinks, non-MP4 names and missing ftyp headers. This coarse check does not establish codec safety. Use trusted personal files and patched software. Avoid network mounts. The adapter disables scripts, user configuration, secondary references and automatic track discovery, forces the MOV demuxer and discards process output. No shell, remote URL or IPC-provided path is accepted.

The lazy Library view controls the separate Linux window using [mpv JSON IPC](https://mpv.io/manual/stable/#json-ipc). A private Unix socket pair passes one endpoint as descriptor 1 with terminal output disabled. No listening socket exists. Rust owns the process and accepts only typed playback actions. Seek is limited to one year, volume to 0–100 and speed to 0.25–3. Responses have a 16 KiB line budget, event count cap and socket timeouts. Initial startup allows five seconds, subsequent requests two. Stop and normal application exit kill and wait for the child. A background check reaps it after independent closure. The picker itself can outlive the application.

The Library polls only while visible and active. It shows position, duration, buffering, format and acceleration information, with transport, audio and subtitle cycling controls. Use mpv shortcuts inside its window. No media paths are sent to the frontend or account service.

Remote discovery playback can start an approved HTTPS stream in the external Linux player with a validated resume offset (`--start`). While that session is active, the desktop polls player status and checkpoints position/duration to profile progress sync; Continue Watching can reopen the same TMDB item and resume from the last checkpoint. Local Library files still have no stable account identity, and external subtitles and a process sandbox remain pending.

## Embedding boundary

The Fedora workstation runs Wayland with libmpv client API 2.5.0 installed. An X11 window ID strategy would require a dedicated X11 child window and would not cover native Wayland. The WebKit page does not own a native rendering surface. Integrating the libmpv render API needs a native graphics context, frame callbacks, scaling and teardown coordinated with Tauri. Windows needs separate HWND, focus, DPI and graphics lifecycle tests. No platform has verified embedding.

Headless generated MP4 tests exercise real mpv and the socket controls. A separate Fedora 640×360 H.264 25 fps probe reported vulkan-copy with null output. This does not identify the decoding GPU or validate visible video and audio. Reproduce with a trusted clip.

```sh
mpv --no-config --vo=null --ao=null --hwdec=auto-safe --frames=3 --term-playing-msg='hwdec=${hwdec-current} decoder=${video-codec} frame=${width}x${height} fps=${container-fps}' "$MOVIRUNE_TEST_MP4"
cargo test -p movirune-mpv native_mp4 -- --ignored
```
