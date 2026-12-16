# VIDAA test protocol

Run `pnpm --filter @movirune/vidaa dev` for local browser testing. For a device, serve the built dist folder at the root of an approved test origin. Provide authorized files at /media/test.mp4 and /media/test.m3u8 with correct MIME types and local segments. Only use reviewed playlists with same-origin resources. No samples ship.

Use arrows to select, Enter to start or pause, Back to restore focus. Record model, generation, firmware, key codes, codec hints, observed playback and errors without identifiers. Legacy JavaScript targets Chromium 53 as a baseline. Remote codes, older engines, autoplay and native HLS vary. No physical TV certification or testing yet.
