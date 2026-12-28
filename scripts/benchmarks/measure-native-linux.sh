#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${MOVIRUNE_BIN:=target/release/movirune-desktop}"
cargo build --locked --release -p movirune-desktop --features custom-protocol
MOVIRUNE_BIN="$MOVIRUNE_BIN" python3 scripts/measure-desktop.py
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
bash scripts/native-fixture.sh "$fixture"
MOVIRUNE_BIN="$MOVIRUNE_BIN" python3 scripts/measure-playback.py "$fixture/tracks.mkv"
