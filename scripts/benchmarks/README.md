# Benchmark scripts

Run from repository root on a machine that matches the target environment.

## Web/UI bundle and interaction metrics

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm exec playwright install chromium
node scripts/measure.mjs
```

## Native desktop startup / idle sample (Linux, graphical session)

```bash
cargo build --locked --release -p movirune-desktop --features custom-protocol
MOVIRUNE_BIN=target/release/movirune-desktop python3 scripts/measure-desktop.py
```

## Native playback sample (Linux, graphical session)

```bash
fixture=$(mktemp -d)
bash scripts/native-fixture.sh "$fixture"
MOVIRUNE_BIN=target/release/movirune-desktop python3 scripts/measure-playback.py "$fixture/tracks.mkv"
```

## API latency (disposable local stack only)

```bash
python3 scripts/api-latency.py
```

Record hardware, OS, display server, GPU/driver, codec/resolution/bitrate, network conditions, Movirune revision, and median/p95 across multiple runs. Do not publish fabricated results.
