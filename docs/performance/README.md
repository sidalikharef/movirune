# Movirune performance

This folder contains reproducible benchmark instructions and measured results for Movirune release candidates.

## Rules

- Use production/release builds only (no Vite dev server, no debug-only claims as release performance).
- Record hardware, OS, display server/compositor, GPU/driver, codec/resolution/bitrate, network conditions, and Movirune revision.
- Run multiple iterations and report median and p95 where appropriate.
- Do not fabricate results. Mark unavailable metrics as `Not measured`.

## Documents

- [Benchmark methodology](benchmark-methodology.md)
- [v0.1.0 measured results](v0.1.0-results.md)
- [Legacy measurement notes](../performance.md)
- [Desktop V3 performance note](../performance-v3.md)

## Scripts

- `scripts/measure.mjs` — web bundle/load/navigation/heap smoke in headless Chromium.
- `scripts/measure-desktop.py` — Linux desktop startup/accessibility-ready and idle process-tree sample.
- `scripts/measure-playback.py` — Linux native playback sample.
- `scripts/api-latency.py` — disposable local API latency sample.
