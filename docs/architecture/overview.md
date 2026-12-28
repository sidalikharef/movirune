# System boundaries

The independently built Go API in apps/api persists account and profile state in PostgreSQL. See [ADR 001](decisions/001-lightweight.md).

movirune-core holds media and device values. movirune-player owns the asynchronous backend contract. movirune-media inspects an already authorized open file. movirune-streaming plans a selection without launching conversion jobs.
Tauri exposes diagnostics, guest SQLite storage and a Linux MP4 picker. See [playback](playback.md). Browser and TV clients ask their HTML video element for hints. No bridge currently feeds those hints to the planner.

The server, discovery, storage, metadata, subtitles, addons and transcoder crates reserve ownership only. Keep native linkage in mpv and out of core and server builds. Shared TS packages supply UI and TV behavior, with early type contracts for the library API and add-ons.

## Discovery boundary

The desktop app uses the TypeScript MetadataProvider and SourceProvider contracts in packages/api-client. The current in-process demo resolves offline, with fixed English metadata and empty source lists. The client imports legacy movirune:demo:v1 IDs and hidden rows into SQLite on Tauri or IndexedDB in the browser. Only a temporary guest write journal uses localStorage. Importing a guest watchlist into a profile requires explicit confirmation.

See [accounts and synchronization](accounts.md), [providers and playback](providers.md) and the [engineering backlog](../BACKLOG.md). These are design proposals unless explicitly marked implemented.
