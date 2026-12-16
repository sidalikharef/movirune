# Playback decisions

Select one video and optional audio track from a descriptor. Supply the exact allowed format tuples for that model and runtime. Unknown inputs and missing targets are rejected. Direct playback preserves all three fields. Remux changes container. Audio conversion copies video. Video conversion may also change audio. Ties favor audio copy, container preservation and then device order.

These decisions describe required work only. Check decoder and encoder availability separately. FFprobe reports format families, so MOV and WebM aliases need finer detection before real playback. Profile, level, HDR, bandwidth, channel count, subtitle burn-in and DRM are outside this planner. Pipe input is non-seekable.

## External Linux player

Library invokes a no-argument Rust command. One blocking task at a time opens /usr/bin/zenity and passes an open regular file to /usr/bin/mpv via stdin and /proc/self/fd/0. The command rejects final symlinks, non-MP4 names and missing ftyp headers. This coarse check does not establish codec safety. Use trusted personal files and patched software. Avoid network mounts. The adapter disables scripts, user configuration, secondary references and automatic track discovery, forces the MOV demuxer and discards process output. No shell, remote URL or IPC-provided path is accepted.

This is an external window using mpv controls. It has no embedded libmpv surface, enforced process sandbox, history integration or child shutdown guarantee on app exit. Windows remains pending. Headless tests decode three frames without audio. Test interactive controls, display, audio and actual acceleration separately.
