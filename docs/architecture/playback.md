# Playback decisions

Select one video and optional audio track from a descriptor. Supply the exact allowed format tuples for that model and runtime. Unknown inputs and missing targets are rejected. Direct playback preserves all three fields. Remux changes container. Audio conversion copies video. Video conversion may also change audio. Ties favor audio copy, container preservation and then device order.

These decisions describe required work only. Check decoder and encoder availability separately. FFprobe reports format families, so MOV and WebM aliases need finer detection before real playback. Profile, level, HDR, bandwidth, channel count, subtitle burn-in and DRM are outside this planner. Pipe input is non-seekable.
