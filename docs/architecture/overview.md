# System boundaries

movirune-core holds media and device values. movirune-player owns the asynchronous backend contract. movirune-media inspects an already authorized open file. movirune-streaming plans a selection without launching conversion jobs.
The Tauri process exposes system diagnostics. Browser and TV clients ask their HTML video element for hints. No bridge currently feeds those hints to the planner.

The mpv, server, discovery, storage, metadata, subtitles, addons and transcoder crates reserve ownership only. Keep native linkage in mpv and out of core and server builds. Shared TS packages supply UI and TV behavior, with early type contracts for the library API and add-ons.
