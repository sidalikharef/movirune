# Benchmark methodology

## Build under test

- Build from a clean commit on `develop`/release candidate.
- Record `git rev-parse --short=12 HEAD` and package version.
- Use `cargo build --locked --release -p movirune-desktop --features custom-protocol` for native Linux measurements.
- Use `pnpm --filter @movirune/desktop build` and packaged/release artifacts for UI measurements.
- Do not use `pnpm dev`, `vite`, or debug binaries for release claims.

## Environment record

For every run record:

- CPU model/architecture
- RAM
- GPU model and driver version
- OS version/kernel
- Display server (Wayland/X11) and compositor
- Power profile / plugged-in state
- Network conditions (local/remote, bandwidth/latency if relevant)
- Media sample codec, resolution, bitrate, container
- Movirune revision and package type

## Metrics

| Metric | Method |
|---|---|
| Cold startup | first launch after reboot/cache drop policy documented; measure process start to usable Home/first interactive control |
| Warm startup | repeat launch with warm caches |
| Idle RAM | process-tree RSS/PSS after UI settles, no playback |
| Browsing RAM | process-tree RSS/PSS while navigating Home/Discover/details |
| Playback RAM | process-tree RSS/PSS during 1080p and 4K playback |
| Idle CPU | process-tree CPU over fixed settled window |
| Playback CPU | process-tree CPU during playback window |
| GPU utilization | vendor tool (`nvidia-smi`, `intel_gpu_top`, etc.) when available |
| Hardware decode | mpv/driver evidence (`hwdec-current`, VA-API/NVDEC/D3D11VA logs) |
| Playback startup latency | play action to first decoded/presented frame |
| Seek response time | seek action to resumed presentation |
| Dropped frames | mpv/player stats over fixed interval |
| Search response time | query submit to results rendered |
| Install/download size | package manager/file size of artifacts |
| Long playback resources | 30+ minute playback sample, resource trend |
| Repeated playback memory growth | run N play/stop cycles, compare settled RSS/PSS |

## Procedure

1. Build release artifact and record revision.
2. Verify package/install.
3. Run 3 warmup/measurement cycles where applicable; report median and p95.
4. For playback, use same local media files/checksums for every run.
5. Capture raw logs/CSV in `docs/performance/artifacts/<version>/` when available.
6. Mark metrics not executed as `Not measured` with reason.
